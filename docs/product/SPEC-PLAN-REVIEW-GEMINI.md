# SPEC: Gemini peer review of a plan (`tools/plan-review-gemini.mjs`)

Chase's ask (Dec 12): every plan gets a second-model peer review before he approves it, and the new Gemini model (`gemini-4-hydrogen`) is the reviewer. Planning code PRG. Tests: `tests/plan-review-gemini.test.mjs`, one or more per PRG-n, red before the build.

## Buy, reuse, build or skip
- **Reuse** `tools/model-call.mjs` for routing, cost cap, key handling, scrubbing and the privacy note.
- **Build** one thin wrapper: read a plan, send it with a fixed reviewer prompt, write the answer next to the plan.
- **Skip** streaming, several reviewers, parsing the verdict (the tool does not decide; the author reads it).

## Behaviour (PRG-n, one failing test each)
- PRG-1 `model-call.mjs` gets the alias `gemini-hydrogen`: provider google, model `gemini-4-hydrogen`. It started `verified:false` (seen via `models.list` on Dec 12, not yet run through `generateContent`); PRG-10 flips it to verified. `google:gemini-4-hydrogen` is accepted as a raw id like the other defaults; existing aliases, the strict-lowercase rule, the provider rule and `byLabel` are unchanged.
- PRG-2 `reviewPlan({planPath, env, fetchImpl, now, cwd = process.cwd(), maxUsd})` and the CLI `node tools/plan-review-gemini.mjs --plan|--run <plan.md> [--max-usd N]` send the plan through `callModel` with alias `gemini-hydrogen`. The system prompt is fixed text containing: "peer review", "not a decider", "start from why this plan should be stopped", "Verdict: Go | Fix first | Stop", "at most 3 fixes", one untested assumption as `challenge:`, "The author makes all final calls", and an instruction to flag a plan that does not state failing tests first (TDD). The plan is the user message; it is never in the system prompt.
- PRG-3 The result is written next to the plan as `<plan-basename>.gemini-review.md`. It never overwrites anything: if the name exists (file or symlink) the tool writes `<basename>.gemini-review-2.md`, then `-3`, and so on, and it never writes through a symlink. The file has a header with the model id (and UNVERIFIED while unverified), the date from `now` (UTC, `YYYY-MM-DD`), a plan sha-256 prefix (at least 12 hex chars), the cost, `prompt_chars:` and `prompt_sha256:` (16 hex chars) of the prompt sent, then the reply. Prompt and plan text are not stored. No `model-call.json` sidecar.
- PRG-4 No `GEMINI_API_KEY` (missing or blank): `{status:"not-run", reason:"GEMINI_API_KEY not set", exit:3}`, no request, nothing written; CLI exit 3. `--plan` makes no network call, works with no key, exits 0 and prints the model (with UNVERIFIED), the key env NAME (never a value), the cost cap (default `$0.05`) and the privacy note. Free tier: cost is `$0`.
- PRG-5 The key value never appears in the review file, stdout, stderr, results or errors (reply echo, thrown error and HTTP body cases). A plan that itself contains the key value is refused before any request (exit 1), so a live key is not sent out inside a plan.
- PRG-6 Refused, nothing sent or written: a plan path outside the `cwd` tree (`..`, an absolute path, a sibling folder that merely shares a name prefix), a symlinked file or a symlinked folder that resolves outside, a plan over 200 KB (204800 bytes is accepted, 204801 is not), a missing file or a folder (exit 1), a name that does not end in `.md` (exit 2), an empty or whitespace-only plan (exit 2). `--max-usd` over 0.50 is refused exit 1 as in model-call; bad flags and bad numbers exit 2.
- PRG-7 HTTP error, redirect, bad JSON, thrown fetch, blocked or empty reply: `not-run`, exit 1, a reason of at most 120 characters that names the HTTP status but never the response body, one request only (no retry, except the transient 503 and 429 of PRG-9), no file written.
- PRG-8 The review file ends with the fixed footer line `Claude's call: (adopted / dropped, and why) — to be filled by the author before Chase approves`, added by code, exactly once (a copy inside the model's reply is removed), including on second and later reviews.
- PRG-9 Retry on transient failure (Dec 13, the user's ask: Google answers 503 when overloaded). `reviewPlan` retries only when the not-run reason is HTTP 503 or HTTP 429, up to 4 attempts in total, waiting between attempts with an injectable `sleep(ms)` option (default: a real timer) and `retryDelaysMs` (default `[30000, 120000, 300000]`; attempts = delays + 1, never above 4; no wait after the last attempt). Not retried: other HTTP statuses (400, 401, 403, 404, 500, 502, 504, redirects), empty or blocked reply, bad JSON, thrown fetch, timeout, missing key, bad plan or a plan holding the key. Each attempt is exactly one request with the same body; the key is only ever in the header and never appears in a wait, result, reason or file. The review file is written once, only on success, and its header has a line `attempts: N` (also `attempts: 1` on a first-try success); the ok result carries `attempts`. After the last failed attempt: not-run, exit 1, a reason (at most 120 characters) naming the HTTP status and `N attempts`, result `attempts: N`, nothing written. `reviewPlan` also accepts `timeoutMs` and passes it to `callModel` (so the timeout path can be tested). CLI exit codes are unchanged. This deliberately overrides MC-13 (no retries) for this tool only, because the user asked for it; `tools/model-call.mjs` stays retry-free and its MC-13 tests are untouched.
- PRG-10 Alias verified. `gemini-4-hydrogen` was run live through `generateContent` on 2026-12-13 (free tier, one real review), so the `gemini-hydrogen` alias is `verified:true`: `model-call --plan` no longer prints UNVERIFIED for it, `plan-review-gemini --plan` and the review header no longer say UNVERIFIED. The raw id `google:gemini-4-hydrogen` behaves as before; other unverified aliases (qwen on dashscope, grok on xai) still say UNVERIFIED. The PRG-1 and PRG-3/PRG-4 tests that asserted unverified now assert it is gone.
- PRG-11 Reasoning tokens eat the reply (Dec 13, live finding: `gemini-4-hydrogen` on Google's direct API sometimes returned an empty reply for a ~2.5 KB plan, because hidden reasoning used the whole `maxOutputTokens` of 2048). The tool asks for at least 8192 output tokens (`generationConfig.maxOutputTokens`); the free-tier cost estimate stays `$0`, so the cap logic and paid routes in `model-call` are unaffected. `parseResponse` for Google also returns `finishReason` (the candidate's string if it is 1 to 40 capital letters or underscores, else `null`; other providers `null`), and `callModel` uses it: an empty reply with `finishReason` `MAX_TOKENS` is not-run with the reason `token cap reached (reasoning used the budget)`; any other empty reply keeps `empty reply`. Neither is retried (retrying cannot help). A `MAX_TOKENS` reply that has text is still a success. Tests: PRG-11 in `tests/plan-review-gemini.test.mjs` and `tests/model-call.test.mjs`.

## Out of scope
Acting on the verdict, posting to a PR, reviewing non-markdown plans, a second reviewer model, a retry for any status other than 503 and 429, a jittered or longer backoff, retries inside `model-call.mjs`.

## Open points for the author
- Exit codes beyond model-call's are pinned in the tests (2 for extension and empty plan, 1 for the other refusals).
- PRG-9 reading pinned in tests: fewer delays means fewer attempts; a 503 then a 403 stops at the 403.
- A plan that contains other secret shapes (not just this run's key) is not scanned; see QA-R in the run note.

```spec
verdict: ready
bet: Chase approves plans faster and with fewer misses when a second model has argued against them first; proved when a review file lands next to a plan and the author's footer is filled in before approval
step: M1.1 | add the gemini-hydrogen alias | PRG-1 tests green | 0.5 session
step: M1.2 | build tools/plan-review-gemini.mjs | PRG-2 to PRG-8 tests green 3x | 1 session
criterion: PRG-1 | auto | Given the alias gemini-hydrogen, then the route is google gemini-4-hydrogen with verified false
criterion: PRG-3 | auto | Given a review already exists, then the next file is gemini-review-2.md and the first has 0 changed bytes
criterion: PRG-4 | auto | Given no key, then the exit is 3 and 0 files are written
criterion: PRG-5 | auto | Given a reply that echoes the key, then the review file contains 0 copies of the key
criterion: PRG-6 | auto | Given 204801 bytes, then the plan is refused with 0 requests sent
criterion: PRG-9 | auto | Given 503 on every try, then there are 4 requests, 3 waits of 30000, 120000 and 300000 ms, exit 1 and 0 files written; and given a 400 or an empty reply, 1 request and 0 waits
criterion: PRG-10 | auto | Given model-call --plan for gemini-hydrogen, then UNVERIFIED appears 0 times
criterion: PRG-11 | auto | Given Google answers MAX_TOKENS with no text, then the reason says token cap reached, there is 1 request and 0 files; and the request asks for 8192 or more output tokens
criterion: PRG-8 | auto | Given any reply, then the last line of the file is the fixed footer exactly 1 time
risk: model id may not work through generateContent | PRG-1
risk: a 503 storm makes the tool wait up to 450 seconds before giving up | PRG-9
risk: plan text carries a secret to Google's free tier | PRG-5
handoff: qa-tdd | failing tests for PRG-1 to PRG-11 | red for the right reason
```
