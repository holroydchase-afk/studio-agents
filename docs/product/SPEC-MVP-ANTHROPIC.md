# Spec: power the MVP-o-matic runner with Claude models (Anthropic API)

Code: `DRV` (continues `docs/product/SPEC-MVP-DRIVER.md`, criteria DRV-74 and up). Status: draft for Chase, Dec 4, 2026, Staff PM. Parents: `SPEC-MVP-DRIVER.md` sections 1, 6 (DRV-PR7), 11, 12, 13; `SPEC-OPEN-WEIGHT-RUNNER.md`; `SPEC-RUNNER-CONFORMANCE.md`; `docs/reviews/2026-12-03-privacy-security-mvp-driver.md` (PS-R rules). PR #246 stays open and unmerged under the pause; nothing here is built, merged, deployed or checked.

## 1. Goal fit and the call

**Goal fit.** Serves the top-bar bet (describe an app, wake up to a reviewed one with a receipt) by making the first real run (DRV-PR7) use the models Chase already has credit for. Chase's call (Dec 3 evening, relayed): use his unused Anthropic API credit (about $100 a week), a hard weekly cap under $100, a non-Claude grader in the end, model and provider swappable per stage by config.

**Buy, reuse, build or skip.**
- **Reuse:** `loadStageConfig`/`runStage` (stages file, per-stage caps, receipt rows), `egressGuard`, the held-secret set and output scan, the confine prefix, `pipeline-run` ledger and stop rules, the host workflow's key slot.
- **Build (small):** one Anthropic Messages protocol branch in `tools/agent-runner.mjs` (request and response shape only), a spend ledger and gate in `tools/mvp-driver.mjs`, a same-family check, and the interim label. Config, not code, picks provider and model per stage.
- **Skip:** a Claude Code adapter, a proxy that holds the key, an SDK dependency (plain https `fetch`, zero dependencies as today), a hosted metering service.
- **Buy:** nothing. The API credit is already Chase's.

**Why the runner needs code, not only config.** The runner speaks only the OpenAI chat-completions shape (`/chat/completions`, `Authorization: Bearer`, `choices[0].message`, `prompt_tokens`). The Anthropic Messages API differs in all four (path, auth header, content blocks, usage names). So a per-provider `protocol` field is added: `openai-chat` (default, nothing changes for existing stages files) or `anthropic-messages`.

## 2. Verified and unverified facts (never from memory)

- Model ids given by Chase and used as written: `claude-fable-5-2`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`. No other id is used or invented. A stages file naming any other `claude-` id is allowed (it is config) but gets no default price, so it is refused until a price row exists (DRV-80).
- **Prices: UNVERIFIED.** The pricing page could not be fetched from this session (the docs host is not on the session's allowed network list), and a web search returned only partial and inconsistent figures: a cache-hit rate for the opus and sonnet ids, and a May 27, 2026 rate card whose highest listed rate was 5.50 dollars input and 27.50 output per million tokens (a US-only inference tier). No output price for the four ids was found. So the shipped price table (section 5) holds that highest seen rate as a **ceiling** for every model, marked `"verified": false`, until Chase or a session with the host allowed replaces it from the live page and sets `verified: true`. The ceiling can only overstate cost, so the caps err toward stopping early.
- Not verified here and to be checked on the live Anthropic docs before the first real call: the `anthropic-version` header value (the Messages API has used `2023-06-01`), the exact `usage` field names (`input_tokens`, `output_tokens`, plus cache fields), the stop reasons (`end_turn`, `tool_use`, `max_tokens`), and whether the console offers a per-workspace spend limit and at what period (see decision D3). Each is a manual criterion (DRV-96).

## 3. Design

### 3.1 Transport (DRV-74 to DRV-78)
- Request: POST `https://api.anthropic.com/v1/messages` (host from the stages file's `base_url`, never hard-coded in the driver), headers `x-api-key` (the key, only here), `anthropic-version`, `content-type`. Body: `model`, `max_tokens` (required by this API; the stage's `max_tokens` from config, default 8192), `system`, `messages`, `tools` as `{name, description, input_schema}`.
- Reply: content blocks; `text` joins to the final text; `tool_use` blocks become tool calls; tool results go back as a user message of `tool_result` blocks; `thinking` blocks are dropped like `<think>` today. `stop_reason` `max_tokens` with no tool call ends the stage `failed` (truncated), as `length` does today.
- Egress: every request goes through `egressGuard` (https, port 443, no userinfo, host in the stages file's provider hosts). Hosts the stages file may name for this protocol: any DNS name (the existing rule); the host workflow's allowed set is edited in the stages file, not in code. A request to any other host is refused before sending.
- The key is read from the env var named by `api_key_env` at request time, goes only into the `x-api-key` header, and is in the held set so the existing scan, redaction and DRV-20..22, 45..50 cover it. It is never in a log line, receipt, transcript, ledger, error text, argv or the committed tree. Error bodies are never written (existing rule).
- Retries: 429, 5xx and 529 (overloaded) retry as today (max 2); the retry count is in the receipt row.

### 3.2 The `ANTHROPIC_API_KEY` refusal: what changes and what does not
Why it refuses today: that name is what Claude Code and the Anthropic SDK read from any machine's environment, so an ambient key (Chase's own, or the session's) could be sent by accident, and a "key made for this provider" rule keeps the spend on a key that has a limit. **That reason still holds, so the refusal stays.** The deliberate change is smaller: a stage with `protocol: "anthropic-messages"` is allowed, and its key lives under a **dedicated name that ends `_API_KEY` and is not `ANTHROPIC_API_KEY`**, recommended `ANTHROPIC_MVP_API_KEY`, held in the sandbox repo's Actions secrets and mapped onto the workflow's existing key slot. The refusal message is extended to say so ("use a dedicated name such as ANTHROPIC_MVP_API_KEY"). The secret-held-set, confine prefix, `env -i` workflow step, and PS-R1, R2, R8 rules apply unchanged; the dedicated key is a console workspace key with its own spend limit (3.5), never Chase's main key.

### 3.3 Models per stage (config, not code) and the shipped default
The stages file assigns provider, protocol, model, `max_tokens` and `max_cost_usd` per stage. Shipped default (`stages.anthropic.json`, example in the sandbox repo root as `stages.json` once Chase picks it):

| Stage (role) | Model | Why | Stage cap |
|---|---|---|---|
| staff-pm (planning) | claude-opus-5-5 | planning and cut calls need the strongest reasoning | 1.50 |
| tests-pre (qa-tdd tests) | claude-sonnet-5-5 | bulk, well-specified writing | 3.00 |
| build (engineer) | claude-sonnet-5-5 | largest token use; cost matters most here | 7.00 |
| verify (reviews: ux, privacy) | claude-opus-5-5 | review quality | 2.50 |
| pr (write-up) | claude-sonnet-5-5 | short | 1.00 |
| grader (eval, interim) | claude-fable-5-2 | interim same-family grader, see 3.6 | 1.50 |

Stage caps sum to 16.50; the per-run cap (3.4) is 15.00 and wins. Swapping a role is one edit to its stage (model id and, for another provider, `provider`/`base_url`/`protocol`/`api_key_env`/price file); the haiku id is available for any stage the same way. No driver code names a model.

**Cost estimate per run (UNVERIFIED, derived, not measured).** Assumed token use for a small idea (my guess; the first supervised run replaces it): input/output in thousands: staff-pm 200/20, tests-pre 400/40, build 1200/120, verify 400/30, pr 100/10, grader 200/10; total about 2.5M input and 0.23M output. At the ceiling rate (5.50 in, 27.50 out per million) that is about 13.75 + 6.33 = **about $20 per run**; real rates are almost certainly lower, so the honest range is **roughly $4 to $20 per run**, and anything over the per-run cap stops the run `cost-cap` with a partial receipt. That is the reason for a measured first run (DRV-PR7) before trusting any figure, and the per-run cap is set below the ceiling estimate on purpose: at the default $15 and $60 a week, expect 3 to 4 runs in a week at worst-case prices, and more once measured.

### 3.4 Caps (DRV-81 to DRV-87)
- **Weekly cap default $60** (Chase's ceiling is under $100; $60 leaves headroom for one overshoot and for the price table being wrong). **Per-run cap default $15.** Both live in the stages file (`spend.weekly_usd`, `spend.per_run_usd`); the existing `--max-total-usd` may only lower the per-run cap. A weekly value of 100 or more, a missing value, or a non-number refuses the run (exit 2) with no request.
- **Week** = ISO week in UTC, Monday 00:00:00Z to the next Monday 00:00:00Z, from the injected clock.
- **Start gate:** refuse to start (stop `cost-cap`, exit 1, 0 requests) when `spent_this_week + per_run_cap > weekly_cap`. This also bounds the loss if a run is cancelled before its ledger is saved.
- **Per-call gate ("before a call that could exceed"):** before every request, worst case = estimated input tokens (UTF-8 bytes of the whole request divided by 3, rounded up, a deliberate overestimate) times the input price plus `max_tokens` times the output price. If `spent_this_week + spent_this_run + worst_case > weekly_cap`, or the run total plus worst case would exceed the per-run cap, no request is sent and the run stops `cost-cap`.
- **Accounting:** actual cost from the response's usage times the price row, in integer micro-dollars, rounded **up** per call; totals are sums of those integers; shown values are the total rounded half-up to the cent only at display. A reply with no usage ends the stage `no-usage` and is charged the call's worst case (so a missing figure can never be free).
- Provider-side limit (3.5) is the real limit; the driver cap is the second layer.

### 3.5 The spend ledger: where it lives
Decision: **a file on a dedicated branch of the sandbox repo, `spend-ledger`, one JSON file per ISO week (`YYYY-Www.json`), read at the start and appended after every model call to a copy outside the sandbox tree, and pushed by the host's push job with `if: always()`.** Why: the cap must survive runs and runners (a runner is destroyed after each run, so a local file or an artifact-only copy does not work); the sandbox repo is private (`.mvp-sandbox.json private`), the file holds only numbers and model names, no idea text, key or path; a branch keeps it out of idea commits and out of the PR; it is auditable by `git log`. Rejected: the results branch (it is committed per idea and merged or discarded by a person, so a discard would erase spend); an Actions artifact (retention-limited, not appendable); a repo variable (written only by a token the driver must not hold). The driver reads and writes the copy by path (`--spend-ledger FILE`, outside `ideas/SLUG` and outside the hashed tree like `--commit-list`); the host owns the fetch and push, so the driver never holds a repo token (PS-R4 unchanged). A missing or unreadable ledger file for the current week at the start means **refuse to run** (fail closed), except a new week's file that the host explicitly created as `{"week":"...","entries":[]}`. A ledger that is hand-edited down is not detectable by the driver; the console limit (3.5) is why that does not matter much.
Entry: `{ week, run (slug hash), stage, provider, model, protocol, cost_micro_usd, input_tokens, output_tokens, prices_as_of, prices_verified, interim_same_family_grader (bool) }`. No idea text, no key.
Cancellation: a run killed mid-stage loses at most the calls since the last push; the start gate keeps that loss inside the weekly cap, and the console limit covers the rest.

**Provider-side limit (the real limit, a belt).** Chase creates a dedicated workspace in the Anthropic console for the MVP runner, makes the key inside it, and sets that workspace's spend limit below the weekly figure. Whether the console limit is per week or per month, and whether a workspace limit exists on his plan, is UNVERIFIED here (D3). Recommendation: set it to the lowest period the console allows; if only monthly, set 250 dollars and rely on the driver's weekly cap for the week.

### 3.6 Grader family and the interim override (DRV-88 to DRV-93)
- Every provider in the stages file declares `family` (for example `anthropic`, `openai`, `qwen`). A model id starting `claude-` with any family other than `anthropic` is refused (a mislabel guard).
- **Default: refuse same family.** If the `grader` stage's provider family equals the family of any of `build`, `staff-pm` or `tests-pre` (the builder and agents), the stages file is refused (exit 2, 0 requests). This replaces DRV-26's same-model-id rule with a stricter one (same model id is still refused, and an override does not permit it).
- **Interim override (Chase, Dec 4):** the top-level key `interim_same_family_grader: true` is the only way past the check, and only when set exactly `true`. Tonight's config uses it with a claude-fable-5-2 grader and claude-opus-5-5 and claude-sonnet-5-5 builders. Any other value (`"true"`, 1, a stage-level copy) is refused. The override never relaxes the same-model rule.
- **Label.** With the override on, every receipt, spend-ledger entry, log line, ledger stage row and report carries the exact words `interim, same-family grader`, and each score shows with it. The receipt has `grader: { family, model, interim: true, public_claim: false }`. The front door result card and any receipt render show the label next to every score, and no score from an override run is allowed into public copy: `docs` and the front door never print such a score without the label, and a check refuses a receipt with `interim: true` and `public_claim: true`.
- **Swap path.** The OpenRouter non-Claude grader replaces the interim one by editing the stages file only: change the `grader` stage's provider, protocol, model and key env var, and delete `interim_same_family_grader`. Nothing else changes; DRV-91 proves it.
- The grader is not a builder: it gets only the finished artifact and rubric, never the build stages' key (existing runner behavior; unchanged).

### 3.7 Receipt
Each stage row records `provider`, `model`, `protocol`, `cost_usd`, tokens, `retries`; the receipt records `prices_as_of`, `prices_verified`, `spend: { run_usd, week_usd_after, weekly_cap_usd, per_run_cap_usd }` and the grader block. When `prices_verified` is false the card says "cost estimated from unverified prices".

## 4. What needs Chase (listed once; nothing else)
1. **The key as an Actions secret** (one step, with the console step). In the Anthropic console, make a workspace for this runner, set its spend limit, make a key in it. Then in the sandbox repo's Actions secrets add one named `ANTHROPIC_MVP_API_KEY`. Click path: sandbox repo, Settings, Secrets and variables, Actions, New repository secret. Never paste the key into chat, an issue or a file.
2. **Console workspace limit** (same sitting, D3).
3. **Approve the stages file and caps** (D1, D2) and the go for DRV-PR7 (still his: it is a live run).
Everything else (stages file, ledger branch creation, workflow edit) the engineer and host entry do through PRs.

**The one paste box** (Chase types nothing else; this is the secret value only, pasted into the GitHub secret form, never into a chat):
```
Name:  ANTHROPIC_MVP_API_KEY
Value: <the key from the console workspace you made for the MVP runner>
```

## 5. Shipped price table (config: `prices.anthropic.json`, keyed by model id)
Each row `{input_per_mtok, output_per_mtok, source, as_of, verified}`; all four rows hold the highest rate seen (5.50 and 27.50) as a ceiling, `source` "Anthropic rate card dated 2026-05-27, highest listed tier; live pricing page not reachable from the build session", `as_of` 2026-12-04, `verified` false. Replacing a row with the live-page figure and `verified: true` is a config edit with its own `source` and `as_of`.

## 6. Order of work (one PR each; qa-tdd red first, all suites 3x)
| PR | What | Criteria | Size |
|---|---|---|---|
| ANT-PR1 | Messages protocol branch in the runner, key-name rule, family field | DRV-74 to DRV-80 | 1 session |
| ANT-PR2 | Spend gate, accounting, ledger file and `--spend-ledger`, receipt fields | DRV-81 to DRV-87 | 1 session |
| ANT-PR3 | Same-family refusal, interim override, labels in receipt, ledger, log, front door | DRV-88 to DRV-93 | 1 session |
| ANT-PR4 | Host entry: ledger branch fetch and `if: always()` push, secret name, stages and price files shipped | DRV-94, DRV-95 | 0.5 session |
| DRV-PR7 | Supervised real run (Chase's go); measure real tokens and cost, replace the price rows, lower the per-run cap | DRV-96 | 0.5 session |
PR1 to PR3 are non-live. PR4 and PR7 touch the sandbox repo and wait for Chase's go. Merged, deployed, checked are three states (see HANDOFF); the docs may say "the runner can talk to the Anthropic API in tests" after PR3, never "runs real ideas" before DRV-96.

## 7. Risks
- The price table is wrong (unverified): caps then mis-count. Handled by the ceiling prices, a worst-case reservation per call, the console limit, and DRV-96 measuring the real bill.
- A cancelled run loses ledger entries: the start gate (spent plus per-run cap) and the console limit.
- A real key on a runner: unchanged PS-R1 design; DRV-74 and DRV-77 re-prove it for the Anthropic path.
- An interim same-family score is mistaken for a result: the label rule and the `public_claim` check (DRV-90 to DRV-92).

## 8. Not doing
Claude Code adapter; a model proxy; an Anthropic SDK; prompt caching and batch pricing (the price table ignores them, so cost is only overstated); automatic price scraping; a second spend store; a nightly trigger (still supervised, ADR-002); public publication of any interim score.

## 9. Decisions for Chase
- **D1 (recommend yes):** weekly cap 60 and per-run cap 15 as defaults (both lowerable by config, neither raisable to 100 or more).
- **D2 (recommend yes):** tonight's interim grader override (claude-fable-5-2 grading claude-opus-5-5 and claude-sonnet-5-5 builds), scores labeled and never public, until the OpenRouter grader is in the stages file. Reversible by one edit.
- **D3 (needs Chase, console):** set a workspace spend limit; I could not confirm the period or plan support. Recommend the lowest period offered, and 250 a month if only monthly.
- **D4 (recommend yes):** keep refusing `ANTHROPIC_API_KEY` and use a dedicated `ANTHROPIC_MVP_API_KEY`. The alternative (allow the ambient name) risks sending an unlimited key.
- **D5 (recommend the branch):** the spend ledger lives on a `spend-ledger` branch of the sandbox repo (section 3.5).

## 10. Built in ANT-PR1..3 (engineer, Dec 4): pinned shapes and decisions recorded
Green against the pinned tests: DRV-74 to DRV-93 (`tests/mvp-anthropic-transport`, `-spend`, `-grader`). Red on purpose, ANT-PR4: DRV-80's shipped-price-table test and `tests/mvp-anthropic-ship` (DRV-94, 95; `hosts/stages.anthropic.json`, `hosts/prices.anthropic.json` and the host workflow are not written yet). Nothing was run against a real endpoint or key.
- **Pinned shapes (QA's, kept as tests pin them):** provider `protocol` (`openai-chat` default, `anthropic-messages`) and `family`; stage `max_tokens`; top-level `spend` and `interim_same_family_grader`; `base_url` is an origin and the runner adds `/v1/messages`; `runDriver({ spendLedger })` and CLI `--spend-ledger FILE`; receipt `spend`, `prices_as_of`, `prices_verified`, `grader`; `resultCard().costLine` and `.graderLine`; CLI `verify-receipt FILE`. Header `anthropic-version` is sent as `2023-06-01` (UNVERIFIED, DRV-96).
- **QA-R1 (fixed):** `ConfigError` now sets `this.name`, so the driver shows the real refusal text (DRV-79's `ANTHROPIC_MVP_API_KEY` message, the family, override and price-row messages) instead of "the stages file could not be read". The text never holds a key or a path.
- **QA-R2 (decision, the tests pin it):** with the shipped caps the weekly side of the per-call gate cannot fire first (the start gate already keeps spent plus per-run cap within weekly), so DRV-84's own numbers (50 spent) are refused by the start gate (exit 1), not mid-run. The per-call gate still checks both sides and is proven through the per-run side. The spec text of DRV-84 stands as a description of the gate, not of a reachable path.
- **QA-R4 (decision, the tests pin it):** a ledger entry carries `interim_same_family_grader: true` and `label` only on an override run; the key is absent otherwise, so a swapped-in non-Claude grader leaves no output with the word "interim" (DRV-91). Section 3.5's "(bool)" is read as "present and true, or absent". The receipt's `grader` block follows the same rule (no `interim` key without the override).
- **QA-R6 (decision, the tests pin it):** the same-family rule checks `staff-pm`, `tests-pre` and `build` only, as the spec words it. A `verify` or `pr` stage in the grader's family loads with no label. If Chase wants Claude-reviewing-Claude marked too, that is a one-line change to the loader and a new test; flagged for staff-pm, not decided here.
- **QA-R3 (for ANT-PR4, P1, not built):** `hosts/github-actions.yml` has `needs: driver` on the push job, so a failed or cancelled driver job skips the push and that run's spend never reaches the `spend-ledger` branch: the weekly cap undercounts exactly when a run dies. ANT-PR4 must (1) upload the ledger copy from the driver job in an `if: always()` step, and (2) put `if: always()` on the push job itself (DRV-94 only asks for a step-level `always()`). `tests/mvp-anthropic-ship.test.mjs` should pin both before the engineer builds it.
- **QA-R5 (open):** two runs of different ideas in the same week share one ledger file and the driver's lock is per idea; only the host workflow's concurrency group of one prevents lost appends. ANT-PR4 must keep that group.
- **Per-run cap and `--max-total-usd`:** the effective per-run cap is the smaller of `spend.per_run_usd` and `--max-total-usd`; the start gate uses it, so a lowered cap also lowers what the start gate reserves. The older stage-cap sum still applies as before (the smaller of the two bounds each stage).
- **What is metered:** only stages whose provider has `protocol: "anthropic-messages"`. A stage on another provider in the same stages file (for example the OpenRouter grader later) is not counted in this ledger; the driver does not run the grader stage. If a non-Claude builder stage is ever added it needs its own decision (staff-pm).
- **Week stamp:** every entry of a run carries the ISO week read at the start of the run (the file is that week's file); a run that crosses Monday 00:00Z still writes to the file it started with.
- **Resume:** `spend.run_micro_usd` in the receipt counts the calls of this process only; the ledger file holds every call, so the week total stays right.
- **Cache tokens:** if a reply reports `cache_creation_input_tokens` or `cache_read_input_tokens` they are charged at the plain input price (only overstates); a non-integer value there is `no-usage`.
- **Label reach:** with the override on, the words `interim, same-family grader` are in the receipt's `grader` block, every spend-ledger entry, every stage row of the pipeline `ledger.json` (new optional field `label` in `tools/pipeline-run.mjs`, validated to exactly those words, written from the runner row) and the CLI's last line. Model transcripts under `run/` are model text and do not carry it. The driver does not run the grader stage, so no score is produced here; the card shows a score with the label when a receipt has one.
- **Not pinned by any test:** the exact wording of `costLine` beyond the amount and the "cost estimated from unverified prices" phrase (ux-reviewer's call); `stop_reason: "refusal"` ends a stage `failed` like `max_tokens` (an unverified API value, harmless if never sent); a ledger write that fails mid-run stops the run `spend-ledger-failed`; `weekly_usd` of exactly 0 refuses with exit 1 and a negative one with exit 2.
- **Module split (RC-11, decided by the chief of staff, built):** `tools/agent-runner.mjs` stays vendor-neutral (RC-11 green, untouched). It keeps the built-in `openai-chat` protocol and dispatches by the provider's `protocol` string through the registry `tools/agent-protocols.mjs`. Everything that names the vendor lives in `tools/agent-protocol-messages.mjs`: the Messages request and reply shape, the `anthropic-version` header, `DEFAULT_MAX_TOKENS` 8192, the usage reader, the `claude-` mislabel guard (family `anthropic`) and its message. This moves the spec's pin in 3.1 and section 6 ("one branch in `tools/agent-runner.mjs`") to that module; `tools/mvp-driver.mjs` imports `messagesUsage` and `DEFAULT_MAX_TOKENS` from it. Adding another protocol is a new module and one registry line. Unknown protocol values are refused at load with the list of known names.

Rollback: revert the merge of any ANT PR; set `spend.weekly_usd` to 0 (refuses every run) or add the kill-switch file; delete the Actions secret and the console key to cut spend at the source.

lint-ok: SL-3 rollback is stated in the line above (revert the merge, weekly cap 0, kill-switch file, delete the secret).
lint-ok: SL-4 no phone screen is built here; the front door card wording is the front-door thread's, only the label text is fixed.
lint-ok: SL-6 the words "sign-in" and "privacy" are the key and secret rules; there is no signed-out visitor, the sandbox repo is private.
lint-ok: SL-7 no README, landing or public copy changes; the claim rule is in 3.6 and the docs wording in section 6.

```spec
verdict: needs-decision
bet: Chase can run MVP-o-matic ideas on real Claude models inside a hard weekly dollar cap; it worked when one supervised run ends with a receipt that names each stage's model, a measured cost, and a ledger that blocks the next run before the cap
step: M2.1 | Anthropic Messages protocol branch, dedicated key name, family field | DRV-74 to DRV-80 green 3x on a fake Anthropic endpoint | 1 session
step: M2.2 | Spend gate, accounting, ledger file, receipt spend fields | DRV-81 to DRV-87 green 3x with a pinned clock | 1 session
step: M2.3 | Same-family refusal, interim override, labels everywhere a score shows | DRV-88 to DRV-93 green 3x | 1 session
step: M2.4 | Host entry: ledger branch fetch and always-push, secret name, shipped stages and price files | DRV-94 and DRV-95 green 3x on the host checker, Chase's go | 0.5 session
step: M2.5 | Supervised real run; measure cost; replace the price rows; lower the per-run cap | DRV-96 manual pass, receipt read back | 0.5 session
criterion: DRV-74 | auto | Given a stages file with protocol "anthropic-messages" and a fake endpoint, when a stage runs, then the request is a POST to path "/v1/messages" with headers x-api-key, anthropic-version and content-type, a body with model, max_tokens 8192, system, messages and tools as name, description and input_schema, and no Authorization header
criterion: DRV-75 | auto | Given a fake reply with a text block, a tool_use block, then a tool_result round and a thinking block, when the stage runs, then the final text has 0 thinking text, the tool runs once with the parsed input, the next request carries one user message of tool_result blocks, and usage input_tokens 100 and output_tokens 50 are recorded
criterion: DRV-76 | auto | Given stop_reason "max_tokens" with no tool call, then the stage ends "failed" with a truncated note; given stop_reason "end_turn", then it ends "done"; given a 429 then a 529 then a 200, then the retry count in the receipt row is 2
criterion: DRV-77 | auto | Given the canary key in ANTHROPIC_MVP_API_KEY and a fake endpoint that echoes it in a reply and in an error body, when the run ends, then the stop reason is "secret-in-output", and the key appears in 0 files, 0 log lines, 0 ledger entries, 0 receipt fields and 0 argv words, and the only place it was sent is the x-api-key header
criterion: DRV-78 | auto | Given base_url "https://api.anthropic.com:8443/", "http://api.anthropic.com/", "https://api.anthropic.com/" with credentials before the host or a second host not in the stages file, when a request is made, then egressGuard refuses it before sending with 0 requests sent; and given "https://api.anthropic.com/" it passes on port 443
criterion: DRV-79 | auto | Given api_key_env "ANTHROPIC_API_KEY" on any protocol, then the stages file is refused with exit 2 and a message naming "ANTHROPIC_MVP_API_KEY", 0 requests; given "ANTHROPIC_MVP_API_KEY" it loads; given "ANTHROPIC_KEY" (no _API_KEY ending) it is refused; and the existing OpenAI-compatible stages files still load unchanged
criterion: DRV-80 | auto | Given a stage whose model id has no price row, or a row missing source or as_of, or with a negative rate, when the stages file loads, then it is refused with exit 2 and 0 requests; given the four shipped ids "claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5" and "claude-haiku-5-5", then each has a row with "verified": false
criterion: DRV-81 | auto | Given a stages file with no spend.weekly_usd, a value of 100, 150 or "60", or a spend.per_run_usd above the weekly value, when run starts, then exit is 2 and 0 requests; given weekly 60 and per-run 15, then the run starts
criterion: DRV-82 | auto | Given a pinned clock of Sunday 2026-12-06 23:59:59Z with 10.00 spent in week 2026-W49 and a clock of Monday 2026-12-07 00:00:00Z, when run starts, then the first run reads week 2026-W49 spent 10.00 and the second reads week 2026-W50 spent 0.00
criterion: DRV-83 | auto | Given a clock of 2026-12-02 and weekly 60, per-run 15 and 46.00 spent this week, when run starts, then it stops "cost-cap" with exit 1 and 0 requests (46 plus 15 exceeds 60); given 45.00 spent, then the run starts
criterion: DRV-84 | auto | Given 50.00 spent, per-run 15 and a request whose worst case (bytes over 3 times the input price, plus max_tokens times the output price) is 6.00 at ceiling prices, when the call is about to be sent, then no request is made, the stop reason is "cost-cap", and the receipt is partial; given 40.00 spent, then the call is sent
criterion: DRV-85 | auto | Given three calls each costing 4000 micro-dollars, when the ledger and receipt are written, then the stored total is 12000 micro-dollars, each call is rounded up to a whole micro-dollar, and the card shows "0.01" (12000 micro-dollars rounded once at display), not "0.00" (the sum of three one-by-one roundings)
criterion: DRV-86 | auto | Given a clock of 2026-12-07 and a fake reply with no usage figures, when the stage ends, then the stop is "no-usage" and the ledger is charged the call's worst case, not 0; and given the ledger file missing, unreadable, a symlink or from another week, then the run refuses with exit 1 and 0 requests, except a host-created empty file for the current week
criterion: DRV-87 | auto | Given a run killed after its second call and the host's always-push step, when the next run starts, then the ledger holds both calls' entries (2 rows, no idea text, no key, no path); and given the ledger path inside ideas/SLUG or the hashed sandbox tree, then the CLI exits 2
criterion: DRV-88 | auto | Given a stages file whose grader is claude-fable-5-2 (family anthropic) and builders claude-opus-5-5 and claude-sonnet-5-5, and no override, when it loads, then it is refused with exit 2 and 0 requests; given a grader whose family is "openrouter-qwen", then it loads
criterion: DRV-89 | auto | Given the same stages file with top-level interim_same_family_grader true, then it loads, and given the value "true", 1, or the key inside a stage, then it is refused with exit 2; and given grader and builder with the same model id, then it is refused even with the override
criterion: DRV-90 | auto | Given a run with the override, when it ends, then the receipt has grader.interim true and grader.public_claim false, and each of the receipt, every ledger entry, every log line and the report contains the exact words "interim, same-family grader"; given a run without the override, then none of them does
criterion: DRV-91 | auto | Given the interim stages file, when only the grader stage is edited to a non-Claude provider and the override key is deleted, then the file loads, no output contains "interim", and no other stage line changed
criterion: DRV-92 | auto | Given a receipt with grader.interim true and a score of 82, when the front door result card and the receipt render, then both show "82" with "interim, same-family grader" beside it; and a receipt with interim true and public_claim true is refused by the check with exit 1
criterion: DRV-93 | auto | Given a model id "claude-opus-5-5" declared with family "openai", when the stages file loads, then it is refused with exit 2 and 0 requests
criterion: DRV-94 | auto | Given hosts/github-actions.yml, when the host checker reads it, then it fetches branch "spend-ledger" before the driver, passes the ledger path with --spend-ledger, pushes the ledger in a step with "if: always()" in the push job only, the driver job has no repo token, and the key slot maps the secret "ANTHROPIC_MVP_API_KEY"; and 54 existing mutations are still each flagged
criterion: DRV-95 | auto | Given the shipped stages.anthropic.json and prices.anthropic.json, when loaded with the real loader, then the defaults are staff-pm claude-opus-5-5, tests-pre claude-sonnet-5-5, build claude-sonnet-5-5, verify claude-opus-5-5, pr claude-sonnet-5-5, grader claude-fable-5-2 with the override, weekly 60 and per-run 15
criterion: DRV-96 | manual | Chase sets the workspace limit and the secret, then taps Run on a small idea -> the receipt shows a real model per stage, tokens above 0, a cost figure, the ledger branch holds that run's entries, the live pricing page and the four API facts in section 2 are checked, the price rows are set verified true with a source, and the console usage matches the receipt total within 5 percent
cut: Claude Code adapter | the Messages branch covers the need without a second code path
cut: Model proxy holding the key | same-uid readable, adds a part and removes none (design c, SPEC-MVP-DRIVER 13.2)
cut: Anthropic SDK dependency | plain https fetch keeps zero dependencies
cut: Prompt caching and batch pricing | the price table then only overstates cost
cut: Ledger on the results branch or in an artifact | a discard erases spend; artifacts expire and cannot be appended
cut: Nightly unattended trigger | supervised until DRV-96 passes (ADR-002)
risk: Prices are unverified so the caps may mis-count | DRV-84
risk: A cancelled run loses ledger entries | DRV-83
risk: The real key is read by generated code or sent to another host | DRV-77
risk: An interim same-family score is shown as a result | DRV-92
decision: Do you set the Anthropic console workspace limit (period and plan unverified) and add the ANTHROPIC_MVP_API_KEY secret? | yes, lowest period offered, 250 a month if only monthly
handoff: qa-tdd | failing tests DRV-74 to DRV-95 first against a fake Anthropic endpoint and a pinned clock | red for the right reason, then green 3x
handoff: engineer | build M2.1 to M2.4 in tools/agent-runner.mjs and tools/mvp-driver.mjs and hosts/github-actions.yml | DRV-74 to DRV-95 green 3x
handoff: privacy-security | re-read the Anthropic path, the dedicated key rule and the ledger contents before DRV-96 | no P0 or P1 open
handoff: ux-reviewer | check the front door card wording of the interim label and the unverified-cost line | no P0 or P1 against the personas
```
