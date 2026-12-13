# SPEC: Gemini peer review of a plan (`tools/plan-review-gemini.mjs`)

Chase's ask (Dec 12): every plan gets a second-model peer review before he approves it, and the new Gemini model (`gemini-4-hydrogen`) is the reviewer. Planning code PRG. Tests: `tests/plan-review-gemini.test.mjs`, one or more per PRG-n, red before the build.

## Buy, reuse, build or skip
- **Reuse** `tools/model-call.mjs` for routing, cost cap, key handling, scrubbing and the privacy note.
- **Build** one thin wrapper: read a plan, send it with a fixed reviewer prompt, write the answer next to the plan.
- **Skip** retries, streaming, several reviewers, parsing the verdict (the tool does not decide; the author reads it).

## Behaviour (PRG-n, one failing test each)
- PRG-1 `model-call.mjs` gets the alias `gemini-hydrogen`: provider google, model `gemini-4-hydrogen`, `verified:false`. The id was seen via `models.list` on the direct API on Dec 12 but has not been run through `generateContent`; `--plan` output and the review header say UNVERIFIED until a live check flips it. `google:gemini-4-hydrogen` is accepted as a raw id like the other defaults; existing aliases, the strict-lowercase rule, the provider rule and `byLabel` are unchanged.
- PRG-2 `reviewPlan({planPath, env, fetchImpl, now, cwd = process.cwd(), maxUsd})` and the CLI `node tools/plan-review-gemini.mjs --plan|--run <plan.md> [--max-usd N]` send the plan through `callModel` with alias `gemini-hydrogen`. The system prompt is fixed text containing: "peer review", "not a decider", "start from why this plan should be stopped", "Verdict: Go | Fix first | Stop", "at most 3 fixes", one untested assumption as `challenge:`, "The author makes all final calls", and an instruction to flag a plan that does not state failing tests first (TDD). The plan is the user message; it is never in the system prompt.
- PRG-3 The result is written next to the plan as `<plan-basename>.gemini-review.md`. It never overwrites anything: if the name exists (file or symlink) the tool writes `<basename>.gemini-review-2.md`, then `-3`, and so on, and it never writes through a symlink. The file has a header with the model id (and UNVERIFIED while unverified), the date from `now` (UTC, `YYYY-MM-DD`), a plan sha-256 prefix (at least 12 hex chars), the cost, `prompt_chars:` and `prompt_sha256:` (16 hex chars) of the prompt sent, then the reply. Prompt and plan text are not stored. No `model-call.json` sidecar.
- PRG-4 No `GEMINI_API_KEY` (missing or blank): `{status:"not-run", reason:"GEMINI_API_KEY not set", exit:3}`, no request, nothing written; CLI exit 3. `--plan` makes no network call, works with no key, exits 0 and prints the model (with UNVERIFIED), the key env NAME (never a value), the cost cap (default `$0.05`) and the privacy note. Free tier: cost is `$0`.
- PRG-5 The key value never appears in the review file, stdout, stderr, results or errors (reply echo, thrown error and HTTP body cases). A plan that itself contains the key value is refused before any request (exit 1), so a live key is not sent out inside a plan.
- PRG-6 Refused, nothing sent or written: a plan path outside the `cwd` tree (`..`, an absolute path, a sibling folder that merely shares a name prefix), a symlinked file or a symlinked folder that resolves outside, a plan over 200 KB (204800 bytes is accepted, 204801 is not), a missing file or a folder (exit 1), a name that does not end in `.md` (exit 2), an empty or whitespace-only plan (exit 2). `--max-usd` over 0.50 is refused exit 1 as in model-call; bad flags and bad numbers exit 2.
- PRG-7 HTTP error, redirect, bad JSON, thrown fetch, blocked or empty reply: `not-run`, exit 1, a reason of at most 120 characters that names the HTTP status but never the response body, one request only (no retry), no file written.
- PRG-8 The review file ends with the fixed footer line `Claude's call: (adopted / dropped, and why) — to be filled by the author before Chase approves`, added by code, exactly once (a copy inside the model's reply is removed), including on second and later reviews.

## Out of scope
Acting on the verdict, posting to a PR, reviewing non-markdown plans, a second reviewer model, flipping `verified` after the live check (the owner of that check edits the alias table).

## Open points for the author
- Exit codes beyond model-call's are pinned in the tests (2 for extension and empty plan, 1 for the other refusals).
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
criterion: PRG-8 | auto | Given any reply, then the last line of the file is the fixed footer exactly 1 time
risk: model id may not work through generateContent | PRG-1
risk: plan text carries a secret to Google's free tier | PRG-5
handoff: qa-tdd | failing tests for PRG-1 to PRG-8 | red for the right reason
```
