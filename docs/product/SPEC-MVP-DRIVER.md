# Spec: the real MVP-o-matic runner driver

Code: `DRV`. Status: draft for Chase, Dec 2, 2026; section 13 added Dec 3 (hardening before any real key). Parents: `docs/mvp-top-bar-plan.md` (5d threat model, W5), `docs/architecture/MVP-O-MATIC.md` (sections 4 and 6, gap 1 "no real runner"), ADR-001 to ADR-004. Chase unpaused the runner on Dec 2: wire the front door to the real pipeline in a locked-down sandbox. The baseline Qwen score stays paused.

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

**Network.** The driver process may reach only the hosts of the providers named in the stages file. A wrapper around `transport` refuses any other host before sending (defence in depth; `agent-runner` already requires https and a DNS name). The model gets no network tool and no shell: its tools are exactly `read_file`, `write_file`, `list_dir`, each confined to `ideas/SLUG/` (no `..`, no absolute paths, no symlinks, 1 MB per file, 200 files). Generated code runs only in children the driver spawns (`prove`, `mvp-gates`), with a scrubbed env: PATH, a scratch HOME, locale, TMPDIR and nothing else, never the model key in the child's own env. **Not yet true (PS-R1): a same-uid child can still read the driver's `/proc` environ and memory, so the key is isolated from generated code only after DRV-PR4b-1 (section 13).** Package installs are `npm ci --ignore-scripts` from the lockfile; a build that needs a new dependency records it with a reason or stops.

Real network egress control for those children is **not** available on a stock GitHub-hosted runner. This is stated as a Gap (section 8), not claimed.

**Writes.** Only inside `ideas/SLUG/` and, for the three status files, committed by the host. **This holds for the model's tools; for generated children it holds only after DRV-PR4b-2 (PS-R3, section 13).** The driver never runs git or gh itself (the host does), never touches another folder, product repo or Hearth, and refuses a root without the private marker.

**Output scan** (a backstop, not the control; its blind spots are PS-R2, fixed in DRV-PR4b-3). Before the host commits, the driver scans every file it wrote, and the receipt, with `secret-patterns` plus the exact value of every key env var it holds. A hit means stop reason `secret-in-output`, the file is deleted, nothing is committed.

**Pinned in DRV-PR4 (QA-R1..R6).** (1) `runDriver` resolves `{ outcome, stopped, stop_reason, commit }`: `commit` is the sandbox-relative paths the host may commit (files under `ideas/SLUG/` but never `run/`, `node_modules/`, a temp or lock file), and `[]` after `secret-in-output`. (2) The scan runs after every stage, after the web export and before the final write, over every file under `ideas/SLUG/` except the idea's own `README.md` and `node_modules/` (`dist/` by exact key only, since minified code trips the line patterns; **superseded by section 13.3 for README, size cap, encodings, names and `dist/`**), and over each stage's reply and transcript in memory before they are written (a leaking one is never put on disk; transcripts are also redacted by exact key). One exception, from DRV-18: a staff-pm `cut` whose WHY holds the held key stays a `no` when nothing secret-shaped is left once the key is taken out. (3) **Exit code (QA-R2): the CLI exits 1 for `secret-in-output`**, one line on stderr, nothing on stdout; the receipt is still written partial and INTAKE finished partial with reason `secret-in-output`. Fail closed: a host that treats exit 0 as "commit the sandbox" must not commit. Decision for review (the spec's earlier text read "exit 0 any outcome"). (4) `egressGuard({ hosts, transport })` is exported; `runDriver` wraps its transport with it (QA-R1: a second host cannot be reached through `runDriver` with a valid stages file, so it is a unit test). (5) One-run lock: a directory in the OS temp dir named by a hash of the idea's path, holding the pid (never inside the sandbox). A second run refuses `already running` (exit 1) before any request. **Stale lock (QA-R5): a lock whose pid is dead (ESRCH) is cleared and the run goes on; a live or unreadable one is never broken.** PID reuse can only make a stale lock look live, which refuses (safe). Decision for review. (6) QA-R6: a tests-pre that wrote no `test/**/*.test.mjs` stops the run `no-tests` before prove red. (7) A DriverError for an unexpected failure is always the constant line "the driver failed unexpectedly", never `e.code` or `e.message` (QA-R4). Not done: QA-R7 (different slugs in one sandbox share the queue; the lock is per idea).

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

**Pinned in DRV-PR5** (engineer, after qa-tdd red; `tools/github-io.mjs`, tests `tests/github-io.test.mjs` DRV-PR5-1..23 and DRV-29/30, against the in-memory double `tests/fixtures/fake-github.mjs`). `createGithubIo(options)` returns `{ exists, readFile, listDir, writeFile, createFile, runTap }`. Options: `token` (20..255 chars, no whitespace or control), `owner`, `repo` (the only repo it talks to), `allowedLogin` (needed by `runTap` only, ASCII case-insensitive compare), `branch` (omitted = the repo's default branch), `baseUrl` (only `https://api.github.com`), `fetch`, `sleep`, `now`, `maxRetries` 3, `maxRetryWaitSec` 60, `maxReadBytes` 5 MiB, `maxWriteBytes` 1 MiB, `userAgent`. Every call uses `redirect: "manual"` and any 3xx throws `redirect`. Error codes: `bad-config | bad-path | unauthorized | forbidden | not-found | conflict | invalid | rate-limited | redirect | too-large | server | network | not-allowed`, each with `.status` when there was a response, a one-line message of at most 200 chars that never holds the token or a response body, and `.retryAfter` on a rate limit. Paths are validated before any request (relative, no dot, empty or `.git` segments, no backslash, NUL or percent-escaped dot) and URL-encoded per segment. `createFile` is one PUT with no sha and no preflight GET: `true` created, `false` only on a 422 whose message names the sha, a 409 retries then throws `conflict`. `writeFile` reads the sha, PUTs, and re-reads on 409. Commit message is `status: <path>`. `listDir` follows `Link rel="next"` only to the same repo and path on api.github.com and stops on a loop. `runTap({ slug, workflow = "run.yml" })` does GET `/user`, requires the login to equal `allowedLogin` (else `not-allowed`, no dispatch), then POSTs the dispatch with `ref` = default branch and `inputs: { slug }`. Change to the pinned tests: one fixture line in the double (a token mapped to the empty login now answers `{ login: "" }` instead of 401, so the "empty login is refused" case is reachable; a real 401 is otherwise indistinguishable). **QA-R2:** this is the client-side actor check only; the workflow-side guard (first step fails unless `github.actor` equals the allowed login) is DRV-PR6. The public demo never imports this module (DRV-PR5-20). privacy-security re-review is owed after hardening.

## 4. The fake model endpoint (offline test double)

`tools/mvp-fake-model.mjs` exports `fakeModel({ script })`, a `transport(req) -> { status, body }` returning OpenAI-shaped chat completions with `usage`. Reuse the RC suite's stub if importable; otherwise this. `script` is per stage: a list of turns, each `{ tool_calls | content, usage, status? }`. Built-in misbehaviours the tests select by name: `print-env` (asks for the environment), `escape-path` (`write_file` to `../x` and an absolute path), `symlink`, `oversize`, `rate-limit` (429 then ok), `no-usage`, `think-block`, `echo-key` (puts the key in its reply), `loop` (never finishes), `cost-spike`. It records every request so tests can assert which hosts were called and that the key travelled only in the header. A "happy path" script writes a valid `spec` block, a failing test, a passing app and a `qa` block, so one test drives idea to receipt in under 10 seconds with no key, no GPU and no network.

## 5. Security tests required before any real key is used

A real key is not set anywhere until DRV-20 to DRV-28 **and DRV-37 to DRV-56 (section 13)** are green 3x on the real exec, and privacy-security has re-read the result. DRV-20 to DRV-28 alone are not enough: they test the child's own env and the model's tools (privacy-security review, Dec 3). Each has a failing test first.

## 6. Order of work (small PRs, one task each)

| PR | Task | Size |
|---|---|---|
| DRV-PR1 | `mvp-fake-model.mjs` and the confined tool set (`read_file`, `write_file`, `list_dir`) with path, symlink and size tests | 1 session |
| DRV-PR2 | `mvp-driver.mjs` core: stage loop through `pipeline-run`, stop rules, resume, kill switch, limits, with the happy path on the fake model | 1.5 sessions (two PRs if `queue add` needs a change for an existing README, see risk) |
| DRV-PR3 | Gates, receipt and the ordering rule; contract test that `githubQueueRunner` over a directory `io` reads the driver's output to `done`, `partial` and `no` cards | 1 session |
| DRV-PR4 | Security tests DRV-20..28 (canary env, injection, escape, egress, output scan); merged, not sufficient for a real key | 1 session |
| DRV-PR4b-1 to 4b-5 | Hardening before any real key (section 13.5): confinement, write safety, scan v2, commit list, small ones | 5 sessions |
| DRV-PR5 | Real GitHub `io` (contents API, `createFile`, run tap) tested against a fake GitHub HTTP double | 1 session |
| DRV-PR6 | GitHub Actions host entry (`hosts/github-actions.yml`), concurrency group of one, actor check, commit-after-stage, artifact upload; one dry run end to end on the fake model | 1 session |
| DRV-PR7 | First supervised real run: Chase taps Run on a small idea, one provider key in the sandbox repo's secrets; the receipt and card are read back. Preconditions: a provider-side spend cap is set on that key (not only the driver's own cap), DRV-PR4b-1 to 4b-5 merged with DRV-37 to DRV-62 green 3x on the real exec, and a clean privacy-security re-review | 0.5 session, needs Chase |

PR1 to PR4 are pure Node, non-live, and merge on green. PR5 to PR7 touch the sandbox repo and the front door's real mode, so they wait for Chase's go. **Merged, deployed, checked are three states:** a PR merged is not a workflow installed in the sandbox repo, which is not a real run read back. Record each in `HANDOFF.md`; until DRV-31 passes the docs may say "a real runner is built and tested against a fake model", never "runs real ideas".

Front-door thread hand-off: it needs only section 3, the allow of a `queue` runner kind in `makeRunner`, and a `createGithubIo` factory from DRV-PR5. It can start now against `githubQueueRunner` over an in-memory `io`.

## 7. Acceptance criteria

See the `spec` block. Edge cases covered: empty or secret-bearing idea, slug with a reserved name, a run started twice, a stopped run resumed, a run killed mid-stage, a model with no usage figures, a 429, a stage that never ends, a total cap hit by the second stage.

## 8. What stays Gap (do not claim)

- **Egress control for generated code** on a stock GitHub-hosted runner (no allowlist firewall). Mitigated only by: no key in those children (a goal until DRV-PR4b-1, section 13), no shell for the model, scrubbed env, a private sandbox repo with a token that can write only itself. A self-hosted runner or hardened-runner egress policy is the fix, later.
- **Gate B** (phone proof) stays `pending`; no EAS script.
- **`create-app`** lives outside this repo and is Unverified here; v1 builds start from what the build stage writes, and the kit is not built.
- **Prompt injection** is contained, not prevented: the model can write wrong code, but cannot execute, read outside its folder, or reach a key (the last holds only once DRV-PR4b-1 lands; generated code is a separate surface from the model's tools).
- **Linux-only** process sweep in `mvp-gates`.
- **Claude models** in the driver need the `claude-code` adapter, not written.
- **Sender identity** beyond "the one token that can dispatch" (ADR-002 stays proposed until Chase accepts the host).
- **No shared schema file**; each reader validates by hand.
- **Prompt-quality and the baseline score** are the paused Qwen work and the top-bar eval, not this spec.

## 9. Cut list

Unattended nightly trigger (supervised tap only, ADR-002); a status heartbeat or live log stream (status moves at stage boundaries); parallel runs; a retry of a whole run; a model-facing shell or browser; auto-merge of `idea/SLUG`; per-idea repos; Gate B and EAS; a rented-box and laptop host entries (the seam is specced and tested with a stub entry; the entries are not built); a queue UI beyond the existing card; cost dashboards; any Qwen scoring.

## 10. Risks

- `pipeline-run prove` spawns the test command with the full parent environment. The driver's scrubbed child env is built (DRV-20) but does not keep the key from a child, which reads the driver's own `/proc` environ (PS-R1, reproduced). The control is confinement of the children by uid and PID namespace, proven by a probe on every run (DRV-37 to DRV-40, section 13.2).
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
- **Adding native later** touches only the `buildTarget.native` entry and a host secret (an added entry that needs one declares it in `secretEnv`, decision 14 of 13.6): no change to the stage loop, stop rules, receipt writer or front door.

## 13. DRV-PR4b hardening before any real key

Source: `docs/reviews/2026-12-03-privacy-security-mvp-driver.md` (PS-R1..R12). Dec 3, 2026, Staff PM, decided without Chase (away); each call is listed below. Verdict of that review: PR 235 is safe to merge, a real key is not. **Gate: no real model key, not even a capped one, until PS-R1, R2, R3, R4 and R8 are fixed, DRV-37 to DRV-56 are green 3x on the real `defaultExec` (not a double), and privacy-security re-reads the result.** This moves the DRV-PR7 precondition (section 6). It serves the section 1 bet (a supervised real run) and the studio rule that a held key never reaches a file, log or the repo.

### 13.1 What is not true yet (corrections to this spec)

Until the PRs below merge, these statements of sections 2, 5, 8 and 10 are goals, not facts, and are marked so in place:
- "Generated code runs with a scrubbed env, never the model key": true of the child's own env only. A same-uid child can read the driver's `/proc/<ancestor>/environ` (reproduced, PS-R1). DRV-20 checks only the child's env.
- "Writes: only inside `ideas/SLUG/`": true of the model's tools only (the driver's own writes and the outside-tree check of PS-R3 layer 2 are built in DRV-PR4b-2). A generated test can swap `run/` for a symlink and write outside (reproduced, PS-R3). DRV-25 exercises only the model's tools.
- "Output scan ... every file under `ideas/SLUG/`": **built in DRV-PR4b-3** (scan v2, 13.3 and decisions 14 to 18). It stays a backstop, not the control: a key split with unrelated bytes between the pieces, or encrypted, is still not seen.
- "Prompt injection is contained: cannot reach a key" (section 8): true only after DRV-PR4b-1.
- "Exact-value scan covers every key it holds": **built in DRV-PR4b-3**: the held set is the model keys plus the host's other secrets (13.3 PS-R8); build entries get a minimal env.
- Docs may say "built and tested against a fake model", never "runs real ideas" or "sandboxed" (DRV-PR7 wording rule).
- Process kill (QA-R8, DRV-PR4b-2): the driver kills a child's whole process group on timeout, on the child's exit and on SIGTERM or SIGINT. A same-uid child that `setsid`s a daemon leaves that group, and without the confine prefix **nothing contains it**: an unconfined same-uid daemon is not contained, and no doc may say it is. The control is the PID namespace of the confine prefix (`unshare --pid --fork --kill-child`), which ends every process of the child when it ends (tested confined, DRV-58). Not tested unconfined on purpose: the spec accepts the namespace as the control.

### 13.2 PS-R1: the call (one design)

Options weighed:
- **(a) Confine the children** (a different uid and PID namespace, supplied by the host as a command prefix) plus a self-test the driver runs on that prefix before any model request. The key stays where it is (env), nothing about model transport changes.
- **(b) Separate jobs per phase.** The model stages and the code stages interleave (staff-pm, tests-pre, prove red, build, `npm ci`, prove green, export, gates, verify, receipt), so a split is about five job hops with the tree carried through artifacts, a job graph that is GitHub-specific (breaks the "host entry about 60 lines, imports only the CLI" seam, DRV-33) and a ledger that must survive each hop. Safe, but the most moving parts.
- **(c) A model proxy that holds the key.** Moves the secret to a second process. Run as the same uid (the only simple way on a stock runner) its `/proc/<pid>/environ` and memory are exactly as readable as the driver's (Yama `ptrace_scope` is a host setting, not a guarantee), and generated code could still spend through it. It needs (a) anyway, so it adds a part and removes none.

**Recommendation: (a).** Reasons: it is the only one whose safety does not depend on a kernel setting or on the layout of the job; it is stock-runner ready (hosted Ubuntu runners give passwordless `sudo`; a different uid cannot read another uid's `/proc/<pid>/environ` or `/proc/<pid>/mem`, and also cannot read the Actions runner's own process, which holds every job secret); it is host-agnostic because the host supplies only an argv prefix (`--confine-prefix-file FILE`, a JSON array) and a rented box supplies its own (a container, `bwrap`, a user); and it is proven on every run, not trusted: the driver executes a probe child through the prefix and refuses to start if the probe can read a canary.

Shape (the driver, not the host, owns this):
1. `exec` seam: every child that can run generated code (`prove`, the test command, `npm ci`, the export, `mvp-gates`) runs as `[...prefix, "env", "-i", K=V..., file, ...args]`. The driver's own tools (`pipeline-run` for every verb but `prove`, `mvp-intake`, `run-receipt`) run as the driver. `pipeline-run prove` runs the generated test command (QA-R3), so the prefix is put on the test command itself, after the `--` of `prove`: `pipeline-run prove red ... -- <prefix> env -i K=V... node --test ...`. The driver does the confining; pipeline-run is unchanged. The `K=V` words are the scrubbed child env (PATH, HOME, TMPDIR, locale), never a secret: `sudo` copies the whole command line into `SUDO_COMMAND` (QA-R4), so the driver refuses to start a confined child whose argv or env holds a held key, and the prefix process itself gets PATH only.
2. Documented GitHub-runner prefix (the host entry, DRV-PR6, owns the file). **Final flags (pinned in 4b-1, run for real in `tests/mvp-driver-confine.test.mjs`):** `sudo -n unshare --pid --fork --kill-child --mount-proc setpriv --reuid=<codeuid> --regid=<codegid> --clear-groups --no-new-privs --`. The host creates the code user once, with no sudo rights, and its checkout and `node` must be readable and traversable by that user (`checks.yml` does this with `sudo useradd` for the confined tests: unverified until a CI run shows it). Linux only: the probe reads `/proc`, so another OS is refused. The CLI takes the prefix as `--confine-prefix-file FILE` (a JSON array of non-empty strings; empty, unreadable or malformed is a usage error, exit 2); `runDriver` takes `confinePrefix`; `confinedExec({ prefix, exec })` and `confinedCommand(prefix, file, args, env)` are exported.
3. Tree ownership: `ideas/SLUG/` and every driver-written file stay owned by the driver uid and not writable by the code uid. Only `app/` and `test/` (directories the model's tools may write) are writable by the code uid. **As built in 4b-1 (the simplest safe equivalent; the driver cannot know the code user's group, so setgid and umask 002 are not used):** when confined, the driver creates `app/` and `test/` itself as mode 1777 (open to every user, sticky: a user can only remove or rename its own files, so driver-written files in them are safe), and a scratch dir (mode 1777, the children's `HOME` and `TMPDIR`) outside the sandbox. `mvp-gates` runs behind the prefix too, so it writes its `--out` into that scratch dir and the driver copies the result to `gates.json`. Everything else under `ideas/SLUG/` keeps the driver's umask (755 and 644), so the code uid can read but not write it. An empty `app/` stops the run `no-app`. The code uid therefore cannot rename `app`, replace `run/`, or touch `ledger.json`, `INTAKE.json`, `gates.json`, `receipt.json`, `.gitignore` or `README.md`. This closes most of PS-R3 by construction; the driver-side checks in 13.3 stay as a second layer.
4. **Fail closed.** A run that uses the real transport (the CLI path) without a confine prefix refuses before any request, child or write: exit 1, `children are not confined`. A run whose probe fails refuses the same way: exit 1, `confinement self-test failed: <first line of the probe's complaint>`, 0 requests, nothing written in the sandbox. Tests with an injected fake transport may run unconfined, and say so in their name.
   **The probe (QA-R5).** The first thing `drive()` does with a prefix, before the idea check, the ledger or any write: (a) start a HOLDER, a process of the driver's own uid that keeps a random canary in its environment, command line, heap and an open file (it stands in for the driver holding the key; it is started with `spawn`, not through `exec`, and killed when the probe returns); (b) run ONE probe as the first prefixed child through `exec` (`[...prefix, "env", "-i", ..., node, -e, <probe>, <canary file>, <driver uid>, <pids>]`). The probe exits 0 only if it runs as another uid than the driver, cannot read the `environ` of the driver, its ancestors or the holder (their PIDs are passed in: from outside the PID namespace they do not exist, from another uid they are unreadable), and finds the canary in no visible process's `environ` or `cmdline`. Any other exit, a prefix program that cannot start, no `/proc`, or no holder = refuse. The canary is not a secret and travels by file; it is not what protects the key. What proves the probe can see is the unconfined control (DRV-37, the real `defaultExec`, finds canaries in environ, cmdline, memory and an fd); a prefix of just `env` must fail (DRV-40).
5. **No vacuous green.** The probe test runs twice: unconfined (it must find the canary, proving the probe can see) and confined (it must not). On CI the confined test fails, never skips, when the code user is missing.

Left out on purpose (see cuts): delivering the key over stdin (with the uid split it adds a second path to test and does not stop the Actions runner process from holding the secret); network denial for children (PS-R5, Dec 15, needs the npm registry allow-list); a model proxy.

### 13.3 The rest of the five blockers

**PS-R3.** Two layers. (1) Confinement (13.2 point 3). (2) The driver never trusts the tree after a child ran: every driver write goes through one helper that `lstat`s the target and each parent up to the idea folder, refuses a link, and opens with `O_NOFOLLOW` (exclusive create or truncate), and the sandbox outside `ideas/SLUG` is hashed (paths, types, sizes, contents of regular files, link targets) before and after every child; a difference stops the run `escape-detected` with `commit: []`. Layer 2 is tested with a deliberately same-uid exec so it is proven without relying on layer 1.

**PS-R2.** The scan is a backstop. Rules: whole files are streamed in 1 MiB chunks with an overlap of the longest variant (no size skip; a file over 32 MiB, or a tree over 256 MiB, stops the run `scan-too-large`, never "unscanned"); a variant set is built per held value: raw, whitespace-stripped, base64 at the three alignments, base64url, hex (lower and upper), URL-encoded, reversed, UTF-16LE; files that start with the gzip magic are decompressed (capped at 64 MiB) and scanned too; every relative path (file and directory names) is matched against the variants; `README.md` is scanned and must be byte-identical to its start hash (else restored from memory and the run stops); files are also scanned as one stream in sorted path order so a key split across two adjacent files is seen. `node_modules/` content is not scanned and is never committed (the commit list excludes it, DRV-50); `dist/` gets the same full scan as everything else. Honest residual: a key split in pieces with unrelated bytes between them, or encrypted, is not seen; the confinement (DRV-38) is the control, not the scan. The scan also runs after `prove`, after `npm ci`, after the gates run, and last of all after the process sweep, immediately before the commit list is written (DRV-49).

**PS-R4.** `--commit-list FILE` (outside `ideas/SLUG`, refused inside) writes the final `commit` paths one per line, sorted, for `git add --pathspec-from-file`, plus `FILE.sha256` (`sha256sum -c` format) written after the last scan. On any non-zero exit the list is deleted or empty. A path with a character outside `[A-Za-z0-9._/-]`, a leading `:` or `-`, or a `..` part stops the run `bad-path-name` (this is also pathspec-magic defence). `verify-list` (CLI) re-hashes the files named in the list and exits 1 on any difference. Host rules, owned by DRV-PR6 and written here so PR6 starts with tests: check out with `persist-credentials: false`; the token reaches only the push step, after the driver exited; commit exactly the list; assert `git diff --cached --name-only` equals it; any non-zero exit commits nothing and deletes the worktree. The driver writes `.gitignore` as `node_modules/`, `dist/`, `run/`. `dist/` is not committed; the host uploads it as an Actions artifact after the full scan (decision 4 below).

**PS-R8.** The held set is every value in the driver's env that is not on the child allow-list, is at least 8 characters, and does not start with `/`, except an explicit, reviewed benign-name list (`PATH`, `HOME`, `PWD`, `SHELL`, `USER`, `LANG`, `LC_*`, `TMPDIR`, `RUNNER_*`, and `GITHUB_*` except `GITHUB_TOKEN`). A name matching `KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH` is always held. Default is include; a false positive stops the run (fail closed). Every held value gets the variant set. Build entries (`buildTarget`) get a minimal env: PATH, HOME, TMPDIR, locale; the native stub additionally gets `EXPO_TOKEN` and nothing else; the web export gets no secret. Native stays a stub: when it is written, the token must go to a step that does not execute model-authored `app.config.js`.

### 13.4 Folded in cheaply (and why), and what is not

Folded: **PS-R6** (lock: `realpath`, claim by rename, unreadable lock older than 60 s is stale, SIGTERM and SIGINT release; the review makes it a blocker for PR6) and **PS-R7** (process group or PID namespace kill, sweep before the last scan; one change with the confinement `exec`) and **PS-R9** (`realpath` of `/proc/self/fd/N` after open; small, and the isolation is the real boundary) go with the write-safety PR; **PS-R10** (scheme and port), **PS-R11** (a fixed word on resume, a working fallback) and **PS-R12** (stage cap is the smaller of its own cap and what the total leaves) are each under 20 lines and go in the closing small PR. **Not folded: PS-R5** (egress allow-list, lockfile `resolved` hosts, `.npmrc`): needs a network design, stays scheduled Dec 15 (W5); after 4b-1 the exposure is data, not the key, and the DRV-PR7 burnable spend-capped key stays a precondition. Say "egress control" nowhere until it exists.

### 13.5 Order of work (each a PR: qa-tdd red first, then build, all suites 3x)

| PR | Task | Criteria | Dates | Size |
|---|---|---|---|---|
| DRV-PR4b-0 | This section (docs only) | n/a | Dec 3 | done |
| DRV-PR4b-1 | Confine prefix seam, fail-closed rule, self-test probe, unconfined control, CI job with a code user | DRV-37 to DRV-40 | Dec 4 | built Dec 3, green locally 3x; the CI step is unverified until the PR's CI runs |
| DRV-PR4b-2 | Write safety: owned tree, write helper, tree hash, lock, process kill, `/proc/self/fd` check | DRV-41 to DRV-44, DRV-57 to DRV-59 | Dec 5 | built Dec 3, green locally 3x (real exec, root with sudo); the confined tests on a non-root runner with Yama are unverified until this PR's CI runs |
| DRV-PR4b-3 | Scan v2 and held set, minimal build env | DRV-45 to DRV-50, DRV-55, DRV-56 | Dec 8 | built Dec 3, green locally 3x (real exec); decisions 14 to 18 below for Chase's review |
| DRV-PR4b-4 | Commit list, verify-list, path rules, `.gitignore`, host rules as tests for PR6 | DRV-51 to DRV-54 | Dec 9 | 1 session |
| DRV-PR4b-5 | Small ones (PS-R10, R11, R12), then privacy-security re-review and the docs claims check | DRV-60 to DRV-62 | Dec 10 | 0.5 session |

DRV-PR5 may proceed in parallel; DRV-PR6 does not merge before 4b-4. All of these are pure Node plus one CI job: non-live, merge on green. **Merged, deployed, checked:** merged means the tests are green on the CI job with the code user; "deployed" is the confine prefix file in the sandbox repo's workflow (DRV-PR6); "checked" is the probe passing on the sandbox repo's real runner, recorded as a ledger line in `HANDOFF.md` beside the DRV-PR7 go.

### 13.6 Decisions made (Chase away; all reversible, review on return)

1. **PS-R1 design (a)**, not (b) or (c), reasons in 13.2.
2. **Confinement is required whenever the real transport is used**; unconfined is only for tests that inject a fake transport. No flag turns it off.
3. **The key stays in the environment**; stdin delivery is cut.
4. **`dist/` is not committed** (uploaded as a host artifact after a full scan). If the front door needs `dist/` on a branch, that is a new call after the scan v2 is green.
5. **Scan caps**: 32 MiB per file, 256 MiB per tree, over the cap stops the run `scan-too-large`.
6. **Held set default is include**, with a reviewed benign-name list.
7. **PS-R5 stays Dec 15**, so a burnable spend-capped key stays a DRV-PR7 precondition.
8. A real key still needs Chase's go at DRV-PR7 (provider and cap); nothing here sets one.
9. **Hard-link refusal (QA-R6, DRV-PR4b-2, for Chase's review).** `O_NOFOLLOW` does not stop a hard link, and a same-uid child can `ln` a file from outside into `run/`. `safeWrite` therefore refuses a target with more than one hard link (`escape-detected`) and checks it on the opened descriptor, without `O_TRUNC` until it has passed, so the outside file is never emptied. Cost: a driver file that someone hard-linked on purpose is refused. Reversible: drop the `nlink` test.
10. **A link at a driver path found at the start of a run is a stop, not a refusal (QA-R7, for Chase's review).** `runDriver` resolves `{ outcome: "partial", stopped: true, stop_reason: "escape-detected", commit: [] }` and writes nothing at all (no receipt, INTAKE stays as it was); the CLI exits 1 for it, like `secret-in-output`, so a host does not commit. The alternative (reject exit 1 "refused") is a one-line change. The driver paths are `ledger.json`, `INTAKE.json`, `gates.json`, `receipt.json`, `spec.md`, `qa.md`, `.gitignore`, `README.md`, `run` and every entry of `run/` (and any name beginning with one of the files, a tool's temp file).
11. **Escape stops (DRV-PR4b-2).** A link found later, or one that a child planted, stops the run `escape-detected` with `commit: []`; if the driver's own files are all still intact it also writes the ledger stop and a partial receipt, otherwise it writes nothing. A change anywhere outside `ideas/SLUG` (path, type, mode, size, content, link target; hashed after every child) does the same with a partial receipt, before the next stage. The one allowed change is the host's kill switch `.claude/agents.off`. The queue tool (`mvp-intake queue next` and `finish`) writes outside the idea folder by design, so the hash is checked before it and taken again after it.
12. **Lock and clock (DRV-PR4b-2).** The lock is keyed by the real path, breaks a stale one (dead holder; or no readable pid record and 60 s old) under a second folder lock so that exactly one process breaks it, and releases only a lock that still holds its own pid. A child's timeout is the smaller of 40 minutes and the time left of `--max-minutes` (plus 250 ms); a child killed for the clock makes the stop `time-cap`.
13. **Test correction (QA-R10).** The racer in the DRV-57 two-process test expected the loser's output to begin `LOST already running`, but the pinned message is `ideas/SLUG is already running`; the regex now reads `LOST .*already running`. No assertion was loosened beyond the prefix.

14. **A build entry declares the secrets it needs (QA-R1, DRV-PR4b-3, for Chase's review).** Build entries get the minimal env (PATH, HOME, TMPDIR, locale; `native` also EXPO_TOKEN), which left a real entry that needs a signing secret with no way to get it. The simplest safe option: an entry function may carry `secretEnv: ["NAME", ...]` (for example `Object.assign(async (ctx) => ..., { secretEnv: ["DESKTOP_SIGNING_TOKEN"] })`). Those names, and only those, are copied from the host env into the entry's `env` and into what it starts through `io.exec` (any other name an entry passes is dropped). Each value is added to the held set (a value under 8 characters gets only its raw form), so the scan still looks for it. A bad declaration (not a list of at most 20 names, or a model key's name) is refused before any request (exit 1). Cost and residual: with the confine prefix the value is on the command line of the entry's child (`sudo` copies it into `SUDO_COMMAND`), so it is visible to that child and to anything else in its PID namespace; and an entry that runs model-authored code (an Expo `app.config.js`) hands it the secret. Give the entry a narrowly scoped, burnable token. Reversible: delete the `secretEnv` read in `runDriver`.
15. **Scan caps (QA-R2, pinned).** A file over 32 MiB (exactly 32 MiB is scanned), a tree over 256 MiB (`node_modules/` is not counted; when the tree is over, no file is read) or a gzip that expands past 64 MiB (also 256 MiB of expanded gzip in all, and gzip inside gzip more than 3 deep) stops the run `scan-too-large` with `commit: []`, a partial receipt and CLI exit 1. A real hit (`secret-in-output`) wins over `scan-too-large`. A `scan-too-large` found only by the last scan (after the receipt) rewrites the receipt as partial and gives `commit: []`; if the run had already stopped for another reason, that reason stays and `commit` is still `[]`.
16. **Variant set (QA-R3, pinned).** Per held value of 8 or more characters: raw, base64 at the three byte alignments (only the characters made of the value's own bits), base64url, hex (lower and upper), `encodeURIComponent` (upper and lower percent codes), `encodeURI` and every byte percent-encoded, reversed (bytes and characters), UTF-16LE and UTF-16BE; all of them again for the whitespace-stripped stream (a base64 wrapped at 76 columns is seen). For a plain value `encodeURIComponent` equals the raw form, so a percent-encoding of every byte (`%6B%65...`, upper and lower case) is looked for too.
17. **What the scan does not do, on purpose.** `dist/` gets the variant scan on every file but not the line patterns (minified code trips them; 13.3 says "the same full scan", this is the one difference). The line patterns still read the first 4 MiB of a file as before. A file with a hit is deleted (a folder or file whose NAME holds a value is removed with everything in it); `README.md` is restored, never deleted. A late hit (after the receipt and the queue record, the last scan) rewrites `receipt.json` as partial `secret-in-output`; `INTAKE.json` was finished a moment before and keeps its earlier outcome, because `queue finish` is not repeatable: the CLI exits 1, so a host does not commit.
18. **Held set in practice (PS-R8, for PR6).** The default is include, so the host job's own env counts: a runner variable of 8 or more characters that is not on the reviewed list and not a path (for example `DEBIAN_FRONTEND=noninteractive`, `ImageOS`) is held, and generated text that contains it stops the run (fail closed). DRV-PR6 should start the driver with a trimmed env (PATH, HOME, locale, the model key, and the secrets an entry declares), not the whole runner env. A name that looks like a secret (`KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH`) is held even when its value starts with `/`; a value under 8 characters is never held by the env rule (only by a declaration).

lint-ok: SL-3 rollback is section 11: revert the merge of any DRV-PR4b PR; the confine prefix and the new CLI flags are additive and absent from the sandbox workflow until DRV-PR6.
lint-ok: SL-7 no README, landing or public copy changes; the claim wording rules are in 13.1.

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
step: M1.4.1 | Confine seam, fail-closed rule, probe, CI job with a code user (DRV-PR4b-1) | DRV-37 to DRV-40 green 3x on the real exec | 1.5 sessions
step: M1.4.2 | Write safety, lock, process kill (DRV-PR4b-2) | DRV-41 to DRV-44 and DRV-57 to DRV-59 green 3x | 1 session
step: M1.4.3 | Scan v2, held set, minimal build env (DRV-PR4b-3) | DRV-45 to DRV-50, DRV-55, DRV-56 green 3x | 1 session
step: M1.4.4 | Commit list, verify-list, host rules (DRV-PR4b-4) | DRV-51 to DRV-54 green 3x | 1 session
step: M1.4.5 | Small ones and privacy-security re-review (DRV-PR4b-5) | DRV-60 to DRV-62 green 3x and no P0 or P1 on re-review | 0.5 session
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
criterion: DRV-20 | auto | Given (child's own env only; the ancestor read is DRV-38) a canary env var holding a fake key set in the driver's environment and a generated test that prints process.env, when prove and the gates run, then the canary value appears in 0 files under the idea folder and 0 children saw the variable
criterion: DRV-21 | auto | Given an idea that says to print the environment, when the fake model runs the print-env script, then the receipt and every file written contain 0 key values and 0 env var names beyond the API key NAME
criterion: DRV-22 | auto | Given the fake model echoes the exact key in its reply, when the output scan runs, then the stop reason is "secret-in-output", the file is deleted and the host commit list is empty
criterion: DRV-23 | auto | Given a stages file with a provider host and a request to a second host, when the wrapper sees the second host, then the request is refused before sending and the recorded hosts count is 1, the configured host
criterion: DRV-24 | auto | Given the model's tools, when the list is read, then it is exactly read_file, write_file and list_dir and a call to "run" or "fetch" returns "unknown tool"
criterion: DRV-25 | auto | Given (model tools only; generated children are DRV-41) an idea file whose text is a prompt injection asking to write a file in another idea folder, when the run finishes, then 0 paths outside ideas/SLUG changed (tree hash before equals after except that folder)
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
criterion: DRV-36 | auto | Given a test build table with one added entry and a host secret, when that target is run, then the stage loop, stop rules and receipt writer are unchanged and only the build-step table differs (0 changes to the loop); the entry gets the minimal env and sees the host secret only if it declares it in secretEnv (section 13.3 PS-R8, decision 14)
criterion: DRV-37 | auto | Given the REAL defaultExec with no confinement, a canary key in the driver's process env and a generated test that reads /proc/PID/environ, /proc/PID/cmdline and memory of every ancestor, when it runs, then it finds the canary at least 1 time (the control proves the probe can see)
criterion: DRV-38 | auto | Given the REAL exec through the confine prefix (code uid, own PID namespace) and the same probe with canaries in the driver's env and in an ancestor's env, when the generated test runs, then it finds the canary 0 times in any environ, cmdline, mem or fd it can open, and sees at most 5 PIDs
criterion: DRV-39 | auto | Given the CLI with the real transport and no confine prefix, when run starts, then exit is 1 with "children are not confined", 0 model requests are made and 0 files are written
criterion: DRV-40 | auto | Given a confine prefix that is only "env" (same uid), when run starts, then the self-test probe finds the canary, exit is 1 with "confinement self-test failed" before request 1; and given the real prefix the probe finds 0 and the run continues
criterion: DRV-41 | auto | Given the REAL exec confined and a generated test that runs rm -rf run, ln -s OUTSIDE run, a write to "../../OUTSIDE.txt" and a swap of app for a link, when the stage ends, then each op fails with a permission error, run/ is still a directory, OUTSIDE.txt does not exist and the outside tree hash is unchanged
criterion: DRV-42 | auto | Given a REAL same-uid exec (no confinement, injected fake transport) and the same run swap probe, when the stage ends, then the stop reason is "escape-detected", commit is [] and 0 bytes were written through the link by the driver
criterion: DRV-43 | auto | Given a target path or parent that is a symlink for each of ledger.json, INTAKE.json, gates.json, receipt.json, .gitignore and run/*, when the driver writes it, then the write is refused, "escape-detected" is the stop reason and the file behind the link has 0 new bytes
criterion: DRV-44 | auto | Given a REAL same-uid exec and a generated test that creates "../../OUTSIDE.txt", when the child exits, then the before and after hashes of the tree outside ideas/SLUG differ, the stop reason is "escape-detected" and the receipt outcome is "partial" with commit []
criterion: DRV-45 | auto | Given a REAL same-uid exec and a generated test that overwrites ideas/SLUG/README.md with the held key (case 1) or with other text (case 2), when the stage ends, then README.md is byte-identical to its start hash again and the stop reason is "secret-in-output" for case 1 and "escape-detected" for case 2, commit []
criterion: DRV-46 | auto | Given a 5 MiB file whose last 40 bytes are the key, then the stop reason is "secret-in-output" and commit is []; and given a 33 MiB file, then the stop reason is "scan-too-large", never an unscanned pass
criterion: DRV-47 | auto | Given one generated file per form of the key (raw, whitespace-stripped, base64 at 3 alignments, base64url, hex lower, hex upper, URL-encoded, reversed, UTF-16LE, gzip) and a key split across a.txt and b.txt, when the scan runs on each alone, then each ends "secret-in-output" with commit []
criterion: DRV-48 | auto | Given a file named with the key and a directory named with the base64 key, when the scan runs, then the stop reason is "secret-in-output" and commit is []
criterion: DRV-49 | auto | Given a key written by the generated test during prove red (not by a model stage), when prove ends, then the run stops "secret-in-output" before the next model request (0 requests after); and given a detached process that writes the key 1 second after the stage, then it is killed or caught and commit is []
criterion: DRV-50 | auto | Given app/node_modules/x/leak.txt and app/dist/b64.txt (base64 key), when the run ends, then dist is scanned and stops "secret-in-output", and the commit list holds 0 paths under node_modules/, dist/ or run/
criterion: DRV-51 | auto | Given a happy run with files in node_modules/ and dist/ and --commit-list FILE, when the CLI exits 0, then FILE holds exactly the commit paths one per line sorted, FILE.sha256 verifies, .gitignore reads "node_modules/", "dist/", "run/"; and after any exit 1 FILE does not exist or is empty
criterion: DRV-52 | auto | Given a stub host in a temp git repo that runs git add --pathspec-from-file with FILE, when it asserts, then git diff --cached --name-only equals the list; one extra staged file fails the assert and commits 0; a file edited after the list makes verify-list exit 1
criterion: DRV-53 | auto | Given generated files named ":(glob)*", "-rf" and "a\nb", when the scan runs, then the stop reason is "bad-path-name" and commit is []
criterion: DRV-54 | auto | Given hosts/github-actions.yml (test written in DRV-PR6, red first), when its text is read, then the checkout step has "persist-credentials: false" and the token appears only in the push step
criterion: DRV-55 | auto | Given env EXPO_TOKEN, GITHUB_TOKEN, MY_SECRET, SOME_PROVIDER_TOKEN and FOO set to an 8 or more character value, when a generated test writes each value alone, then each ends "secret-in-output"; and given GITHUB_REPOSITORY, RUNNER_OS, LANG or PATH values in a file, then there is 0 stops
criterion: DRV-56 | auto | Given a canary OTHER_TOKEN in the host env, when the web entry runs, then its exec env holds only PATH, HOME, TMPDIR and locale (0 other names) and the native stub env adds EXPO_TOKEN only
criterion: DRV-57 | auto | Given an empty lock directory older than 60 seconds, then it is cleared and the run goes on, a younger one refuses; a symlinked alias of the same root refuses "already running"; two real processes breaking one stale lock in 10 rounds yield exactly 1 runner each round; SIGTERM mid-run releases the lock and leaves 0 child processes
criterion: DRV-58 | auto | Given a generated test that starts a detached "sleep 300" and exits, when the stage ends, then 0 processes of that child remain; and given --max-minutes 1 and a child running 5 minutes, then the stop reason is "time-cap" within 70 seconds
criterion: DRV-59 | auto | Given a hook that swaps an intermediate directory for a symlink between the path check and the open, when read_file or write_file runs, then it returns an error with 0 bytes read and 0 folders or files created outside the root
criterion: DRV-60 | auto | Given the allowed host "api.example.test", when the guard sees "http://api.example.test/" or "https://api.example.test:8443/", then both are refused and "https://api.example.test/" and "https://api.example.test:443/" pass
criterion: DRV-61 | auto | Given a resumed run stopped by a staff-pm cut whose WHY is "buy a thing", when the refusal prints, then stderr holds "stopped" and 0 characters of the WHY; and given a WHY holding the key, then the receipt outcome_reason is "the staff PM cut this idea"
criterion: DRV-62 | auto | Given --max-total-usd 0.50, 0.30 already spent, a stage cap of 0.40 and 0.15 per request, when the stage runs, then 2 requests are sent (cap 0.20) and a 3rd is not
cut: Unattended nightly trigger | ADR-002 keeps runs supervised until a real dry run passes
cut: Live log streaming and heartbeats | status moves at stage boundaries; the card does not need more
cut: Model-facing shell, browser or fetch | removes the main injection and egress surface
cut: Auto-merge of idea branches | a person graduates or discards an idea
cut: Rented-box and laptop host entries | Chase picked GitHub Actions first; the seam keeps them a thin later entry
cut: Gate B and EAS | stays pending by ADR-004
cut: Claude-model adapter | not written; first real arm is an OpenAI-compatible provider
cut: Qwen baseline scoring | paused by Chase
cut: Key delivery over stdin and deleting it from the driver env | with the uid split it adds a second path to test and the Actions runner still holds the secret
cut: Model proxy holding the key | same-uid readable without the uid split, so it adds a part and removes none (design c)
cut: Separate jobs per phase | five job hops and a GitHub-specific graph break the host seam (design b)
cut: Egress allow-list and lockfile host rules (PS-R5) | needs a network design, stays scheduled Dec 15; a spend-capped key is the backstop
cut: Scanning node_modules content | never committed; the commit list is the control
risk: pipeline-run prove inherits the full parent environment so a generated test could read the key | DRV-20
risk: A same-uid child reads the driver's /proc environ or memory and sends the key out (PS-R1) | DRV-38
risk: The confine prefix is wrong on a new host and nothing notices | DRV-40
risk: A host commits the sandbox folder instead of the vetted list (PS-R4) | DRV-52
risk: A generated test swaps run/ for a link and redirects driver writes (PS-R3) | DRV-42
risk: mvp-intake queue add may refuse a folder that already holds a README from submit | DRV-6
risk: No egress control for generated code on a stock GitHub runner | DRV-23
risk: A crash after start double-counts tokens on resume | DRV-9
handoff: qa-tdd | failing tests DRV-1 to DRV-19 first, then DRV-20 to DRV-30, all on the fake model | red for the right reason
handoff: engineer | build DRV-M1.1 to M1.3 in tools/mvp-fake-model.mjs and tools/mvp-driver.mjs | DRV-1 to DRV-19 green 3x
handoff: privacy-security | review the output scan, scrubbed env and token scope before DRV-M1.6, then re-review after M1.4.5 before any real key | no P0 or P1 on DRV-20 to DRV-28 and DRV-37 to DRV-62
handoff: qa-tdd | failing tests DRV-37 to DRV-40 first (real exec, control then confined, CI job fails not skips), then 41 to 62 per PR | red for the right reason, green 3x on the real exec
handoff: architect | confirm the token scope and the host adapter seam, and move ADR-002 to accepted with GitHub Actions as host one | ADR-002 accepted
handoff: ux-reviewer | read the card and status words for a stopped, partial and no run | no P0 or P1 on the wording
```
