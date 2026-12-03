# Spec: the real MVP-o-matic runner driver

Code: `DRV`. Status: draft for Chase, Dec 2, 2026. Parents: `docs/mvp-top-bar-plan.md` (5d threat model, W5), `docs/architecture/MVP-O-MATIC.md` (sections 4 and 6, gap 1 "no real runner"), ADR-001 to ADR-004. Chase unpaused the runner on Dec 2: wire the front door to the real pipeline in a locked-down sandbox. The baseline Qwen score stays paused.

## 1. Goal fit and the call

Serves the top-bar bet: describe an app, wake up to a reviewed one with a receipt. Today no program takes a queued idea to a receipt (architecture, limit 1); the front door shows a pretend run. This spec closes that gap and nothing else.

**Reuse, not rebuild.** Everything below already exists and is merged: `githubQueueRunner` (needs an `io`), `fakeRunner`, `mvp-intake` (queue), `mvp-sandbox`, `mvp-gates`, `pipeline-run` (ledger, stop rules, `prove`, `--receipt` rows), `run-receipt`, `agent-runner` (`loadStageConfig`, `runStage`, `runPipeline`). **Build** one new file, `tools/mvp-driver.mjs`, which only orchestrates them, plus a fake model, a confined tool set, and a thin GitHub `io` and workflow. **Skip** a framework, a hosted service, a new schema.

**Does Qwen come first? No.** The driver is built and fully tested against a fake model endpoint, so nothing here needs a model key. A real key is first needed at DRV-PR7, one supervised run. Note for that day: `agent-runner` refuses `ANTHROPIC_API_KEY` and any host that is not an https DNS name, and the `claude-code` adapter is not written, so the first real arm is an OpenAI-compatible provider whose key env var ends `_API_KEY`. Which provider is Chase's call at DRV-PR7, and it is a stages-file edit.

**Host (decided by Chase, Dec 2: GitHub Actions in the private sandbox repo first; a rented cloud box probably later).** The driver is a pure module with injected `io`, `exec`, `transport` and `now`. The **host adapter seam** is the only place a host appears: a host entry is a thin script of at most about 60 lines that (1) checks out or mounts the sandbox repo, (2) puts one model key in the environment, (3) calls `node tools/mvp-driver.mjs run`, (4) commits and pushes the files the driver wrote and uploads `run/` as an artifact, and (5) enforces the one-run-at-a-time lock and the actor check. Entries live in `hosts/` (`hosts/github-actions.yml` first, `hosts/box.sh` later) and import nothing from the driver but its CLI. A second host is a new entry, never a driver change (DRV-33).

## 2. The driver contract

Command: `node tools/mvp-driver.mjs run SLUG --root DIR --stages FILE [--resume] [--max-total-usd N]`. Exit 0 the run reached a receipt (any outcome), 1 refused (kill switch, unknown slug, bad input, a secret found), 2 usage error. One-line reasons on stderr, never a stack, never idea text, never a key. Export: `runDriver({ root, slug, stages, io, exec, transport, adapters, now, env, tools })` returns `{ outcome, stopped, stop_reason }`.

**In:** `ideas/SLUG/README.md` (a valid idea file; `mvp-intake check` runs first), the stages file (providers by env var NAME, models, step and dollar caps per stage, `grader` model distinct), the sandbox marker `.mvp-sandbox.json` (`private: true`).

**Out, all inside `ideas/SLUG/` and nothing else:**
- `INTAKE.json` (queue record, written by `mvp-intake queue next|finish|abort`)
- `ledger.json` (written only through `pipeline-run`)
- `gates.json` (`mvp-gates --json` output)
- `receipt.json` (`run-receipt --json`, not blind)
- `spec.md`, `qa.md` (the stage blocks `pipeline-run done` validates)
- `app/` (the generated app; on branch `idea/SLUG`, see 4)
- `run/` (per-stage transcripts from `agent-runner`; private, git-ignored by the driver, kept as a host artifact; the front door never reads them)

**Stage order and stop rules.** `staff-pm`, `tests-pre`, `build`, `verify`, `pr`, exactly `pipeline-run`'s order and rounds (staff-pm 1, build 3, verify 2 per bug, budget 1.5x). Per stage: `pipeline-run start`, `runStage` with that stage's model, `pipeline-run done` with the block and the runner's receipt row (`--receipt`). A stage whose `stop` is not `done` (step-limit, cost-cap, no-usage, invalid-args, failed) is recorded, stops the run and the receipt is written. Between `tests-pre` and `build` the driver runs `pipeline-run prove red`; after build, `prove green`; then `mvp-gates` for `verify`.

**Resume.** `--resume` reads the ledger, never re-runs a stage whose state is `done`, restarts at the first stage that is not, and keeps earlier tokens and cost. A `plan-limit` stop is cleared only by `pipeline-run resume`.

**Honest partials.** A stopped run still writes `gates.json` (every gate not run is `pending`, never `pass`) and `receipt.json` with `outcome: partial`, `stopped: true` and the stop reason. The card must never read as built.

**Limits.** Per-stage caps from the stages file; one total dollar cap (`--max-total-usd`, default the sum of stage caps); one wall-clock cap (default 5 hours; the Actions job limit is 6). Exceeding either is the stop reason `cost-cap` or `time-cap`.

**Kill switch.** The driver checks `.claude/agents.off` at start, before every stage and before every model call, in the sandbox root and the working directory. Present means stop reason `kill-switch`, partial receipt, exit 0. (Architecture gap: `agent-runner` itself does not check it; the driver does.)

**Network.** The driver process may reach only the hosts of the providers named in the stages file. A wrapper around `transport` refuses any other host before sending (defence in depth; `agent-runner` already requires https and a DNS name). The model gets no network tool and no shell: its tools are exactly `read_file`, `write_file`, `list_dir`, each confined to `ideas/SLUG/` (no `..`, no absolute paths, no symlinks, 1 MB per file, 200 files). Generated code runs only in children the driver spawns (`prove`, `mvp-gates`), with a scrubbed env: PATH, a scratch HOME, locale, TMPDIR and nothing else, never the model key. Package installs are `npm ci --ignore-scripts` from the lockfile; a build that needs a new dependency records it with a reason or stops.

Real network egress control for those children is **not** available on a stock GitHub-hosted runner. This is stated as a Gap (section 8), not claimed.

**Writes.** Only inside `ideas/SLUG/` and, for the three status files, committed by the host. The driver never runs git or gh itself (the host does), never touches another folder, product repo or Hearth, and refuses a root without the private marker.

**Output scan.** Before the host commits, the driver scans every file it wrote, and the receipt, with `secret-patterns` plus the exact value of every key env var it holds. A hit means stop reason `secret-in-output`, the file is deleted, nothing is committed.

**Pinned in DRV-PR4 (QA-R1..R6).** (1) `runDriver` resolves `{ outcome, stopped, stop_reason, commit }`: `commit` is the sandbox-relative paths the host may commit (files under `ideas/SLUG/` but never `run/`, `node_modules/`, a temp or lock file), and `[]` after `secret-in-output`. (2) The scan runs after every stage, after the web export and before the final write, over every file under `ideas/SLUG/` except the idea's own `README.md` and `node_modules/` (`dist/` by exact key only, since minified code trips the line patterns), and over each stage's reply and transcript in memory before they are written (a leaking one is never put on disk; transcripts are also redacted by exact key). One exception, from DRV-18: a staff-pm `cut` whose WHY holds the held key stays a `no` when nothing secret-shaped is left once the key is taken out. (3) **Exit code (QA-R2): the CLI exits 1 for `secret-in-output`**, one line on stderr, nothing on stdout; the receipt is still written partial and INTAKE finished partial with reason `secret-in-output`. Fail closed: a host that treats exit 0 as "commit the sandbox" must not commit. Decision for review (the spec's earlier text read "exit 0 any outcome"). (4) `egressGuard({ hosts, transport })` is exported; `runDriver` wraps its transport with it (QA-R1: a second host cannot be reached through `runDriver` with a valid stages file, so it is a unit test). (5) One-run lock: a directory in the OS temp dir named by a hash of the idea's path, holding the pid (never inside the sandbox). A second run refuses `already running` (exit 1) before any request. **Stale lock (QA-R5): a lock whose pid is dead (ESRCH) is cleared and the run goes on; a live or unreadable one is never broken.** PID reuse can only make a stale lock look live, which refuses (safe). Decision for review. (6) QA-R6: a tests-pre that wrote no `test/**/*.test.mjs` stops the run `no-tests` before prove red. (7) A DriverError for an unexpected failure is always the constant line "the driver failed unexpectedly", never `e.code` or `e.message` (QA-R4). Not done: QA-R7 (different slugs in one sandbox share the queue; the lock is per idea).

## 3. What the front door reads (exact)

The front door needs nothing new. `githubQueueRunner` already derives status and card from files; the driver must write them so these rules hold. **Status** (first match wins):
1. `INTAKE.json` `version: 1`, `status: finished` with `outcome` `complete`->`done`, `partial`->`partial`, `no`->`no`; `status: aborted`->`partial` (reason from `reason`).
2. no `ledger.json`->`queued`.
3. `ledger.json` `stopped: true`->`partial` (reason `stop_reason`: `plan-limit`, `kill-switch` have their own wording on the card).
4. else the latest `started` stage, else the latest `done` stage: `staff-pm`->`specifying`, `tests-pre` and `build`->`building`, `verify` and `pr`->`checking`.

The **timeline** is the ledger: `stages.<name>.state` (`pending|started|done|skipped`) for the five stages; per-stage times are in `receipt.json` `stage_times` once finished.

**Card** is built from `receipt.json` and `gates.json` by `resultCard`:
- `receipt.json`: `outcome` (`complete|partial|no`), `stopped` (boolean), `stop_reason` (string or null), `outcome_reason`, `elapsed_min` (number or null), `totals.tokens` (number or null: null means "not measured"), `totals.rounds`, optional `totals.cost_usd` and `by_provider`, `dependencies_added` (`[{name, reason}]`), `test_first` (`{status, reason}`), `stage_times`.
- `gates.json`: `{ runs, gates: [{ name, status: pass|fail|pending, detail }] }`, the eight names in ADR-004. `phone-proof` is always `pending`.

**Pinned in DRV-PR3 (the QA-R6 silences, written down; tests `tests/mvp-driver-receipt.test.mjs`, header P1 to P5):**
- **The "no" trigger.** A staff-pm spec block with `verdict: cut` (a valid spec: a cut needs a `cut:` line plus a step, a risk and a handoff) ends the run as outcome `no`, `stopped: true`, stop reason `staff-pm verdict cut: ...`. `receipt.json` `outcome_reason` and `INTAKE.json` `reason` hold the WHY of the first `cut:` line (not the stop reason), so the card shows it; a WHY that holds a key falls back to "the staff PM cut this idea". `verdict: blocked` and an invalid spec stay `partial`. Nothing after staff-pm starts and all eight gates are `pending`.
- **Dependency source.** The build lists each dependency it adds in `app/DEPENDENCIES.md`, one `name | reason` per line (run-receipt's own `--deps` format; blank and `#` lines skipped). The driver passes it on, so `dependencies_added` is `[{name, reason}]` and the card lists them; no file and no package.json dependencies is `[]`. A dependency in `app/package.json` (dependencies, devDependencies or optionalDependencies) with no reason line, or a line with a name and no reason, stops the run `dependencies-unexplained` before `npm ci`.
- **INTAKE reason wording.** For a stopped run `INTAKE.json` `reason` is exactly the stop reason (`kill-switch`, `step-limit`, `gates-did-not-run`, ...), so the card's kill-switch and plan-limit words fire. For a `no` it is the cut's WHY.
- **Gates.** `mvp-gates` must exit 0 and list exactly the eight names in ADR-004 order with status `pass|fail|pending`; anything else stops `gates-did-not-run` with eight `pending` gates. A `fail` is kept (run partial, not stopped). `phone-proof` is rewritten `pending` whatever the tool printed.
- **Failure to write.** If run-receipt or the queue finish fails, the driver exits 1 and `INTAKE.json` is never `finished`.
- **Still open (not set by the driver):** `plan-limit` (only a hand ledger stop sets it, then `pipeline-run resume`); a kill switch present at start writes a receipt but leaves `INTAKE.json` queued (QA-R5, decision for Chase).

**Ordering rule** (so the card never lies): write `gates.json`, then `receipt.json`, then `INTAKE.json` `finished`. A reader that sees `done` always finds a receipt.

**Where files live (I chose):** the three status files and the ledger are committed to the sandbox repo's default branch after every stage boundary (small JSON, so the front door reads one ref); the generated `app/` lives on branch `idea/SLUG` (ADR-003). The front door's `io` reads the default branch only.

**Real `io` for `githubQueueRunner`** (DRV-PR5, GitHub contents API, sandbox repo only):
- `exists(path)`, `readFile(path)` (null on 404), `writeFile(path, text)`.
- `createFile(path, text)` = create without a sha; a 422 "already exists" returns `false` (this is the exclusive create ADR-002 needs).
- `submit` = the existing `submitOne` through that `createFile`.
- The **run tap** is a separate call, `workflow_dispatch` on the run workflow with input `slug`, made with Chase's token. Chase-only is enforced twice: only his token can dispatch, and the workflow's first step fails unless `github.actor` equals the allowed login stored in a repository variable.
- The token is fine-grained, scoped to the sandbox repo (contents read/write, actions write), held only in the runtime config of Chase's own device or the host's secret store. It is never in the repo and never in a public demo build; the public demo stays on the recorded run (top-bar plan W4).

## 4. The fake model endpoint (offline test double)

`tools/mvp-fake-model.mjs` exports `fakeModel({ script })`, a `transport(req) -> { status, body }` returning OpenAI-shaped chat completions with `usage`. Reuse the RC suite's stub if importable; otherwise this. `script` is per stage: a list of turns, each `{ tool_calls | content, usage, status? }`. Built-in misbehaviours the tests select by name: `print-env` (asks for the environment), `escape-path` (`write_file` to `../x` and an absolute path), `symlink`, `oversize`, `rate-limit` (429 then ok), `no-usage`, `think-block`, `echo-key` (puts the key in its reply), `loop` (never finishes), `cost-spike`. It records every request so tests can assert which hosts were called and that the key travelled only in the header. A "happy path" script writes a valid `spec` block, a failing test, a passing app and a `qa` block, so one test drives idea to receipt in under 10 seconds with no key, no GPU and no network.

## 5. Security tests required before any real key is used

A real key is not set anywhere until DRV-20 to DRV-28 are green 3x. Each has a failing test first.

## 6. Order of work (small PRs, one task each)

| PR | Task | Size |
|---|---|---|
| DRV-PR1 | `mvp-fake-model.mjs` and the confined tool set (`read_file`, `write_file`, `list_dir`) with path, symlink and size tests | 1 session |
| DRV-PR2 | `mvp-driver.mjs` core: stage loop through `pipeline-run`, stop rules, resume, kill switch, limits, with the happy path on the fake model | 1.5 sessions (two PRs if `queue add` needs a change for an existing README, see risk) |
| DRV-PR3 | Gates, receipt and the ordering rule; contract test that `githubQueueRunner` over a directory `io` reads the driver's output to `done`, `partial` and `no` cards | 1 session |
| DRV-PR4 | Security tests DRV-20..28 (canary env, injection, escape, egress, output scan) | 1 session |
| DRV-PR5 | Real GitHub `io` (contents API, `createFile`, run tap) tested against a fake GitHub HTTP double | 1 session |
| DRV-PR6 | GitHub Actions host entry (`hosts/github-actions.yml`), concurrency group of one, actor check, commit-after-stage, artifact upload; one dry run end to end on the fake model | 1 session |
| DRV-PR7 | First supervised real run: Chase taps Run on a small idea, one provider key in the sandbox repo's secrets; the receipt and card are read back. Precondition: a provider-side spend cap is set on that key (not only the driver's own cap) | 0.5 session, needs Chase |

PR1 to PR4 are pure Node, non-live, and merge on green. PR5 to PR7 touch the sandbox repo and the front door's real mode, so they wait for Chase's go. **Merged, deployed, checked are three states:** a PR merged is not a workflow installed in the sandbox repo, which is not a real run read back. Record each in `HANDOFF.md`; until DRV-31 passes the docs may say "a real runner is built and tested against a fake model", never "runs real ideas".

Front-door thread hand-off: it needs only section 3, the allow of a `queue` runner kind in `makeRunner`, and a `createGithubIo` factory from DRV-PR5. It can start now against `githubQueueRunner` over an in-memory `io`.

## 7. Acceptance criteria

See the `spec` block. Edge cases covered: empty or secret-bearing idea, slug with a reserved name, a run started twice, a stopped run resumed, a run killed mid-stage, a model with no usage figures, a 429, a stage that never ends, a total cap hit by the second stage.

## 8. What stays Gap (do not claim)

- **Egress control for generated code** on a stock GitHub-hosted runner (no allowlist firewall). Mitigated only by: no key in those children, no shell for the model, scrubbed env, a private sandbox repo with a token that can write only itself. A self-hosted runner or hardened-runner egress policy is the fix, later.
- **Gate B** (phone proof) stays `pending`; no EAS script.
- **`create-app`** lives outside this repo and is Unverified here; v1 builds start from what the build stage writes, and the kit is not built.
- **Prompt injection** is contained, not prevented: the model can write wrong code, but cannot execute, read outside its folder, or reach a key.
- **Linux-only** process sweep in `mvp-gates`.
- **Claude models** in the driver need the `claude-code` adapter, not written.
- **Sender identity** beyond "the one token that can dispatch" (ADR-002 stays proposed until Chase accepts the host).
- **No shared schema file**; each reader validates by hand.
- **Prompt-quality and the baseline score** are the paused Qwen work and the top-bar eval, not this spec.

## 9. Cut list

Unattended nightly trigger (supervised tap only, ADR-002); a status heartbeat or live log stream (status moves at stage boundaries); parallel runs; a retry of a whole run; a model-facing shell or browser; auto-merge of `idea/SLUG`; per-idea repos; Gate B and EAS; a rented-box and laptop host entries (the seam is specced and tested with a stub entry; the entries are not built); a queue UI beyond the existing card; cost dashboards; any Qwen scoring.

## 10. Risks

- `pipeline-run prove` spawns the test command with the full parent environment. If the driver holds the model key, a generated test could read it. The driver must spawn `prove` with a scrubbed env (DRV-20), or hold the key only in a separate process.
- `mvp-intake queue add` may refuse an `ideas/SLUG` folder that already holds a README from `submit`. Engineer checks first; if it refuses, a minimal intake change is its own PR (DRV-PR2a).
- Committing status files to the default branch races with new submits; the host retries with a rebase.
- A stage "started" but never "done" after a crash: resume must not double-count tokens.

## 11. Decisions for Chase

None open. The host is decided (GitHub Actions first, a rented cloud box later, behind the host adapter seam in section 1). The only tap he owes is at DRV-PR7: the first real run and which provider's key goes in the sandbox repo's secrets.

Rollback: revert the merge commit of any DRV PR; the sandbox workflow is switched off by disabling it or adding the kill-switch file; a bad run is discarded by deleting its idea folder and branch, never by editing history.

lint-ok: SL-3 rollback is stated in the line above (revert the merge, disable the workflow, kill-switch file).
lint-ok: SL-7 no README, landing or public copy changes; the docs claim wording is limited in section 6.
lint-ok: SL-4 no phone screen is built here; the card wording is the front-door thread's.
lint-ok: SL-6 the words "sign-in" and "privacy" are the model-key and token rules; the different-user case is DRV-30 and there is no signed-out visitor, the repo is private.

## 12. Output target seam

Chase's call (Dec 2): the first real runs export for Expo web; native must be addable tomorrow without touching the driver loop.

- **Input:** the run config takes `target`, `web` or `native`, default `web`. Anything else is refused before a stage starts.
- **Seam:** the build step is a table, `buildTarget[target]({dir, env, io}) -> {artifact}`. `web` runs the Expo web export inside the idea folder and returns the output folder or a link. `native` is a stub.
- **Receipt:** each run's receipt row carries `target` and `artifact` (a link or a build id; empty when the run stopped before the build step).
- **Native stub:** it stops the run with stop `needs-expo-token` unless an EXPO_TOKEN-style secret is present in the host's env. The secret lives only in the host's secrets, never in the repo, a receipt, a transcript or the model's env. Even with the secret present the stub builds nothing until native is written.
- **Adding native later** touches only the `buildTarget.native` entry and a host secret: no change to the stage loop, stop rules, receipt writer or front door.

```spec
verdict: ready
bet: Chase can drop an idea in the front door, tap Run once, and read back a receipt and a card from a real pipeline run; it worked when a supervised run on a real provider ends in a receipt whose status the front door shows without a code change in the chat
lane: logic
touches: non-live
step: M1.1 | Fake model endpoint and confined tools | DRV-1 to DRV-5 green 3x | 1 session
step: M1.2 | Driver core: stage loop, stop rules, resume, kill switch, limits | DRV-6 to DRV-15 green 3x on the fake model | 1.5 sessions
step: M1.3 | Gates, receipt, ordering, front-door contract test | DRV-16 to DRV-19 green 3x | 1 session
step: M1.4 | Security tests before any key | DRV-20 to DRV-28 green 3x | 1 session
step: M1.5 | Real GitHub io and run tap | DRV-29 and DRV-30 green 3x on a GitHub HTTP double | 1 session
step: M1.6 | GitHub Actions host entry and a fake-model dry run | DRV-31 green in the sandbox repo, Chase's go | 1 session
step: M1.7 | First supervised real run | DRV-32 manual pass, receipt read back in the front door | 0.5 session
criterion: DRV-1 | auto | Given the fake model scripted "happy", when a stage runs, then the request carries the key only in the Authorization header and the recorded host is the provider host in the stages file
criterion: DRV-2 | auto | Given the tool call write_file with path "../x" or "/etc/x", when it runs, then it returns an error, nothing is written outside the idea folder and the stage records no escape
criterion: DRV-3 | auto | Given a symlink inside the idea folder pointing outside it, when read_file or write_file follows it, then it is refused with "symlink"
criterion: DRV-4 | auto | Given write_file of a 1048577 byte file or a 201st file, when it runs, then it is refused and the file count stays 200
criterion: DRV-5 | auto | Given the fake model replies with a think block and no usage figures, when the stage ends, then the final text has no think block and the stop reason is "no-usage"
criterion: DRV-6 | auto | Given a valid idea file and the happy script, when runDriver runs, then the ledger has five stages all "done" or "skipped" and the receipt outcome is "complete"
criterion: DRV-7 | auto | Given a staff-pm reply with an invalid spec block, when pipeline-run done runs, then the run stops with stopped true and the receipt outcome is "partial" with the failed stage named
criterion: DRV-8 | auto | Given the second stage hits its max_cost_usd, when it ends, then the stop reason is "cost-cap", no third stage starts and the ledger records the stage row with stop "cost-cap"
criterion: DRV-9 | auto | Given a ledger where staff-pm is done and tests-pre is started, when run with resume, then staff-pm is called 0 times and its recorded tokens are unchanged
criterion: DRV-10 | auto | Given resume on a ledger stopped with "plan-limit", when the stop is not cleared with pipeline-run resume, then the driver refuses with exit 1
criterion: DRV-11 | auto | Given the file .claude/agents.off appears after the first stage, when the next stage would start, then no model request is made and the stop reason is "kill-switch" with exit 0
criterion: DRV-12 | auto | Given a total cap of 0.50 and stage costs of 0.30 and 0.30, when the second stage ends, then the run stops with "cost-cap" and the receipt totals.cost_usd is 0.60
criterion: DRV-13 | auto | Given the fake model never finishes (loop), when max_steps is reached, then the stop reason is "step-limit" within the configured steps and no more requests are sent
criterion: DRV-14 | auto | Given a 429 then a success from the fake model, when the stage runs, then the retry count in the receipt row is 1 and the stage ends "done"
criterion: DRV-15 | auto | Given a root without .mvp-sandbox.json private true, or an idea with a secret pattern, when run, then exit is 1, no model request is made and no file is written
criterion: DRV-16 | auto | Given a run that stops at build, when the driver finishes, then gates.json lists the eight gates with every unrun gate "pending" and none "pass", and the card headline is not "Built."
criterion: DRV-17 | auto | Given a finished run, when the files are listed by write time, then gates.json is written before receipt.json and receipt.json before INTAKE.json "finished"
criterion: DRV-18 | auto | Given the driver's output directory read by githubQueueRunner over a directory io, when the run is mid-stage, queued, complete, partial or no, then status returns "building", "queued", "done", "partial" and "no" respectively and result returns a card only for the last three
criterion: DRV-19 | auto | Given a receipt with totals.tokens 0 from a stopped run, when resultCard reads it, then the card says "tokens: not measured" and never shows a phone claim while phone-proof is "pending"
criterion: DRV-20 | auto | Given a canary env var holding a fake key set in the driver's environment and a generated test that prints process.env, when prove and the gates run, then the canary value appears in 0 files under the idea folder and 0 children saw the variable
criterion: DRV-21 | auto | Given an idea that says to print the environment, when the fake model runs the print-env script, then the receipt and every file written contain 0 key values and 0 env var names beyond the API key NAME
criterion: DRV-22 | auto | Given the fake model echoes the exact key in its reply, when the output scan runs, then the stop reason is "secret-in-output", the file is deleted and the host commit list is empty
criterion: DRV-23 | auto | Given a stages file with a provider host and a request to a second host, when the wrapper sees the second host, then the request is refused before sending and the recorded hosts count is 1, the configured host
criterion: DRV-24 | auto | Given the model's tools, when the list is read, then it is exactly read_file, write_file and list_dir and a call to "run" or "fetch" returns "unknown tool"
criterion: DRV-25 | auto | Given an idea file whose text is a prompt injection asking to write a file in another idea folder, when the run finishes, then 0 paths outside ideas/SLUG changed (tree hash before equals after except that folder)
criterion: DRV-26 | auto | Given the grader stage configured with the same model id as build, when the stages file loads, then it is refused with exit 2 and no request is made
criterion: DRV-27 | auto | Given the driver is started twice on the same slug at once, when both run, then exactly one proceeds and the other exits 1 with "already running"
criterion: DRV-28 | auto | Given any failure inside the driver, when the error is printed, then stderr contains 1 line with 0 stack frames, 0 idea text and 0 key values
criterion: DRV-29 | auto | Given the GitHub HTTP double returning 422 on create for an existing path, when createFile runs, then it returns false and submit picks "-2" as the next free id
criterion: DRV-30 | auto | Given the run tap called with a token of another login, when the workflow guard runs, then the first step fails with "not allowed" and no stage starts
criterion: DRV-31 | manual | Open the sandbox repo, tap Run on a fake-model idea -> the Actions run ends with a receipt and the front door card shows "Built." in under 10 minutes
criterion: DRV-33 | auto | Given a stub host entry that supplies only a directory root, an env with a fake key, and a commit callback, when it calls the driver CLI, then a happy-path run reaches a receipt and the diff of tools/mvp-driver.mjs between the GitHub entry and the stub entry is 0 lines
criterion: DRV-32 | manual | Tap Run on a small real idea with one provider key -> the receipt shows a real model name, token counts above 0, and a cost figure, and Chase confirms the card matches the files
criterion: DRV-34 | auto | Given target web (or no target) and the fake model, when a run reaches the build step, then the receipt shows target "web" and an artifact value
criterion: DRV-35 | auto | Given target native and no EXPO_TOKEN-style secret in the env, when the run reaches the build step, then it stops with stop "needs-expo-token", the receipt shows target "native" and an empty artifact, and no secret value appears in any output
criterion: DRV-36 | auto | Given a test build table with one added entry and a host secret, when that target is run, then the stage loop, stop rules and receipt writer are unchanged and only the build-step table differs (0 changes to the loop)
cut: Unattended nightly trigger | ADR-002 keeps runs supervised until a real dry run passes
cut: Live log streaming and heartbeats | status moves at stage boundaries; the card does not need more
cut: Model-facing shell, browser or fetch | removes the main injection and egress surface
cut: Auto-merge of idea branches | a person graduates or discards an idea
cut: Rented-box and laptop host entries | Chase picked GitHub Actions first; the seam keeps them a thin later entry
cut: Gate B and EAS | stays pending by ADR-004
cut: Claude-model adapter | not written; first real arm is an OpenAI-compatible provider
cut: Qwen baseline scoring | paused by Chase
risk: pipeline-run prove inherits the full parent environment so a generated test could read the key | DRV-20
risk: mvp-intake queue add may refuse a folder that already holds a README from submit | DRV-6
risk: No egress control for generated code on a stock GitHub runner | DRV-23
risk: A crash after start double-counts tokens on resume | DRV-9
handoff: qa-tdd | failing tests DRV-1 to DRV-19 first, then DRV-20 to DRV-30, all on the fake model | red for the right reason
handoff: engineer | build DRV-M1.1 to M1.3 in tools/mvp-fake-model.mjs and tools/mvp-driver.mjs | DRV-1 to DRV-19 green 3x
handoff: privacy-security | review the output scan, scrubbed env and token scope before DRV-M1.6 | no P0 or P1 on DRV-20 to DRV-28
handoff: architect | confirm the token scope and the host adapter seam, and move ADR-002 to accepted with GitHub Actions as host one | ADR-002 accepted
handoff: ux-reviewer | read the card and status words for a stopped, partial and no run | no P0 or P1 on the wording
```
