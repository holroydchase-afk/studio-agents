# MVP-o-matic: architecture

Status: written Dec 1, 2026, for W5 of `docs/mvp-top-bar-plan.md`. Every statement is labelled **Built** (code and a test in this repo), **Planned** (a plan or spec says so, no code), **Gap** (a known hole) or **Unverified** (lives outside this repo, not read by the author). File names are paths in this repo unless they say otherwise. Last checked against code: Dec 1, 2026 (commit 67c8bb6 plus the uncommitted W1/W6 work on this branch).

Reading time: about 20 minutes. Read sections 1 to 3 for the shape, 5 and 6 for what is and is not true.

## 1. What it is

One message describing an app goes in. A pipeline of stages turns it into a built app, runs gates over it, and hands back one result card (outcome, gate results, receipt, assumed and v2 lists). The person decides whether to promote it. Nothing merges, publishes or deploys by itself. A run that stops at a gate returns a partial card, never a broken link.

The pipeline is a set of small Node tools that pass files to each other, plus a chat front end. There is no framework and no always-on service. Plain Node, no dependencies in `tools/` (the `apps/front-door` Expo app has its own `package.json`). The order and stop rules are in `docs/pipeline-plan.md`; the overnight shape and repo rule are in `docs/mvp-o-matic-plan.md`.

## 2. Stages, tools and contracts

```mermaid
flowchart LR
  subgraph FD["Front door (apps/front-door, tools/mvp-front-door.mjs)"]
    CHAT["chat flow: restate, questions, assumed"]
    CARD["result card"]
  end
  subgraph SB["Sandbox repo, folder per idea (tools/mvp-sandbox.mjs)"]
    IDEA["ideas/slug/README.md (idea file)"]
    INTAKE["INTAKE.json (queue state)"]
    LEDGER["ledger.json (pipeline-run)"]
    GATES["gates.json"]
    RECEIPT["receipt.json"]
  end
  CHAT -- "guardedSubmit, runner.submit" --> IDEA
  IDEA -- "mvp-intake check, queue add/next" --> INTAKE
  INTAKE --> RUN
  subgraph RUN["Runner (planned: GitHub; built: fake, test-only io)"]
    STAGES["stages: staff-pm, tests-pre, build, verify, pr (tools/pipeline-run.mjs)"]
    MODEL["model per stage (tools/agent-runner.mjs, stages file)"]
    CREATE["create-app (Building Blocks, outside this repo)"]
  end
  STAGES <--> LEDGER
  STAGES --- MODEL
  STAGES -- "build starts from" --> CREATE
  STAGES --> GA["mvp-gates: Gate A + privacy gate"]
  GA --> GATES
  GB["Gate B: phone proof (never automatic)"] -.-> GATES
  LEDGER --> RC["run-receipt"]
  GATES --> RC
  RC --> RECEIPT
  RECEIPT -- "runner.status, runner.result" --> CARD
  RECEIPT --> GR
  subgraph EV["Proof (tools/mvp-eval.mjs, tools/top-bar-grade.mjs)"]
    GR["blind pack, grader of another model family, sealed held-out set"]
  end
```

Solid arrows are files written by one tool and read by the next. The dotted arrow is a manual step. "Runner" is the box the front door can swap (ADR-001).

### The contracts

A "contract" here is a file or call shape with a named writer and named readers. None of them has a shared schema file; each reader validates by hand (section 6, gap 4).

| Contract | Shape | Writer | Readers | Verified in |
|---|---|---|---|---|
| Idea file | Markdown: `# Title`, then labelled sections User, Problem, Features (3 to 5 bullets), Not in v1, Success. 20 KB cap, secrets refused | Front door (`toIdeaFile`) or a person | `mvp-intake check`, `queue add` | `tools/mvp-intake.mjs` header; `tests/mvp-intake.test.mjs` (Built) |
| Sandbox marker | `.mvp-sandbox.json`, `version: 1`, `private: true` | `mvp-sandbox init --private-confirmed` | `mvp-sandbox`, `mvp-intake` | `tools/mvp-sandbox.mjs` (Built) |
| Queue record | `ideas/<slug>/INTAKE.json`, `version: 1`, status `queued, started, finished, aborted`, outcome `complete, partial, no` | `mvp-intake queue ...` | `mvp-intake`, `githubQueueRunner.status` | `tools/mvp-intake.mjs` constants `STATES`, `KEYS` (Built) |
| Ledger | `ledger.json`, `version: 1`: lane, touches, stopped, stop_reason, five stages each with state, model, tokens, rounds, verdict (plus optional provider, weights, cost_usd, retries, stop when `done` is given them), plus `evidence.red/green` | `pipeline-run` (`init`, `start`, `done`, `round`, `stop`, `prove`) | `run-receipt`, `githubQueueRunner.status` | `tools/pipeline-run.mjs` header; `tests/pipeline-run.test.mjs` (Built) |
| Stage blocks | Fenced text blocks: `spec` (checked by `check-spec`), `qa` (checked by `check-qa-report`) | Staff PM and QA agents | `pipeline-run done` (refuses an invalid block, counts a strike) | `tools/check-spec.mjs`, `tools/check-qa-report.mjs` (Built) |
| Gates | `gates.json` or lines `name \| pass\|fail\|pending`, eight names: typecheck, tests, web-load, expo-go, privacy-secrets, privacy-deps, privacy-licences, phone-proof | `mvp-gates --app DIR --json` | `run-receipt --gates`, `resultCard` | `tools/mvp-gates.mjs` (Built) |
| Receipt | `receipt.json` (run-receipt `--json`): outcome, per-stage tokens, rounds, model, optional provider, weights and cost (with `totals.cost_usd` and `by_provider`), time, dependencies with reasons, `test_first` status; `--blind` strips model, provider, weights, cost, stages, tokens, times | `run-receipt` | `resultCard`, `mvp-eval pack` | `tools/run-receipt.mjs` header (Built) |
| Runner | Three calls: `submit(ideaText) -> {id}`, `status(id) -> {state}`, `result(id) -> card or null`. States: `queued specifying building checking done partial no` (or `unreadable`) | A runner implementation | `runConversation` in `tools/mvp-front-door.mjs` | `checkRunner`, `fakeRunner`, `githubQueueRunner`; `tests/mvp-front-door.test.mjs` FD-32 (Built) |
| Stage model config | One stages file: providers (base URL, key env var **name**, prices file), stages (agent, provider or adapter, model, step and cost caps), optional `grader` stage that may not share a model with any other stage | A person | `loadStageConfig`, `runStage`, `runPipeline` | `tools/agent-runner.mjs`; `tests/runner-conformance.test.mjs` RC-1..19 (Built) |
| Held-out seal | Map of idea id to SHA-256 of the idea text; a state file marks a set read once or spent | `top-bar-grade seal`, `read-held-out` | `check-sealed`, `count-claim` | `tools/top-bar-grade.mjs` (Built); sealing of the real ideas has not been done (section 6) |

Who is allowed to start a run is not a file contract. It is `guardedSubmit`, an exact match of the sender against an allowed list, where an empty list refuses everyone (Built, `tools/mvp-front-door.mjs`). What identifies the sender is not decided in code (ADR-002).

### Stage by stage

1. **Front door.** Restates the idea, asks up to three skippable questions, lists defaults as "I assumed", writes an idea file that `mvp-intake check` accepts (Built, pure functions, no model, no files). A too-big idea (accounts, payments, backend, real data) becomes an immediate "No" card with a smaller version offered (Built).
2. **Intake and queue.** `mvp-intake` validates the idea file and keeps a one-at-a-time queue under `ideas/` with a short-lived lock folder (Built).
3. **Staff PM, tests-pre, build, verify, pr.** `pipeline-run` records each stage, refuses the next one when the previous block is missing or invalid or a stop rule tripped, and records test-first evidence by running the test command red, then green, and recording exit, command and a tree-state hash (`prove`) (Built). The model calls themselves are made by Claude Code sessions acting as the agents in `plugins/studio/agents/`; no code here drives them end to end (section 5).
4. **Gates.** `mvp-gates` runs Gate A (typecheck, tests N times, web export loaded in headless Chromium over loopback) and the privacy gate (secrets, dependencies, licences). Gate B (`phone-proof`) is always `pending` (Built).
5. **Receipt.** `run-receipt` turns ledger, gates and dependency lines into one card or JSON. Tokens read "not measured" when the ledger holds zero (Built).
6. **Result.** `resultCard` strips any "runs on a phone" claim and replaces secret-looking text with a generic line (Built).
7. **Proof.** `mvp-eval` plans shuffled runs with opaque ids, packs blind pairs with a key file, and tallies wins out of N (refuses N under 6). `top-bar-grade` holds the seven-lane rubric parser, the blind grader prompt, the score record, the family rule, the noise floor, objective caps, the seal and read-once rules (Built, no model is called by either).

## 3. Per-stage model config and the swappable runner

Two different seams exist. Do not confuse them.

**Seam 1, the front door's runner (three calls).** The chat code only calls `submit`, `status`, `result`. Today it has a scripted fake and `githubQueueRunner`, which is written against an injected `io` (`writeFile`, `readFile`, `exists`, optional exclusive `createFile`) and reads `INTAKE.json`, `ledger.json`, `gates.json`, `receipt.json` next to `ideas/<id>/README.md`. FD-32 runs one conversation against the fake, the GitHub queue and a hosted stub to show the swap needs no chat change (Built). No production `io` exists in the repo: the only callers are tests, `apps/front-door` uses `fakeRunner` (Built, `apps/front-door/src/App.tsx`).

**Seam 2, the model runner (config file).** `agent-runner.mjs` calls any OpenAI-compatible chat-completions API with a step cap and a dollar cap, writes `run.md` and `transcript.jsonl`, and with a stages file assigns each stage its own provider and model. A stage can instead name an `adapter` (for example `claude-code`), whose function the caller injects. `runPipeline` passes each stage's final text to the next, halts at the first stage that does not end `done`, and returns a receipt row per stage: stage, provider, model, weights, tokens, cost_usd, retries, stop. `tests/runner-conformance.test.mjs` (RC-1..19) runs the same task against two stub servers in different reply styles and requires the same normalized result; RC-11 requires that two configs differing in one stage's provider and model differ in only those two JSON paths. So "swap a stage to Qwen" is an edit to the stages file, proven against a local stub, with no key and no GPU (Built).

What is not true yet: the `claude-code` adapter is injected by the caller and "real subagent spawning is a follow-up" (HANDOFF, Dec 1). `run-receipt.mjs` now accepts any safe model id, plus optional `provider`, `weights` and `cost_usd` per stage, so a Qwen stage can be recorded (Built, RCM-1..15; ids shaped like paths or secrets are refused). `pipeline-run done STAGE --receipt ROW.json` (or `--provider --weights --model --cost-usd --retries --stop`) now writes those fields plus the runner row's `retries` and `stop` into the ledger, and `run-receipt` shows them (Built, LGP-1..20, `docs/product/SPEC-LEDGER-PROVIDER.md`; closes QA-R1 of the receipt-models spec). Still a gap: `agent-runner.mjs` does not call `pipeline-run`, so a person or the orchestrator passes the row. Nothing has been run against a real open-weight endpoint (Unverified, none recorded). A real provider call also needs a public https host; the runner refuses localhost and IP literals, so tests inject a transport.

## 4. Trust boundaries and the unattended-run threat model

There is no standalone threat-model document yet. The plan (`docs/mvp-top-bar-plan.md`, 5d) requires one before the real runner exists. This section is the summary it will be built from, so each row says what already holds and what does not.

**Boundaries.**

| # | Boundary | Untrusted side | Trusted side |
|---|---|---|---|
| B1 | Sender to front door | Idea text, anyone who can reach the chat | Allowed-sender list (`guardedSubmit`) |
| B2 | Idea text to model | The idea, and anything a model fetches while building | The stage prompts and tool list |
| B3 | Generated code to the machine | Everything the build stage writes or installs | The runner host and its tokens |
| B4 | Sandbox repo to product repos | Anything under `ideas/<slug>/` | Product repos, Hearth |
| B5 | Output to the person | Anything printed on a card or committed | Privacy gate result |
| B6 | Model provider | Provider host receives prompts and tool results | The key, held in an env var by name |

**Threats and controls.** Labels are for the state of this repo on Dec 1.

| Threat | Control | State |
|---|---|---|
| Secret pasted into an idea | Pattern scan, line by line and whitespace-collapsed, in front door, intake, sandbox and eval; prose such as "my password is ..." is not caught and the chat copy must not claim it is | Built (`tools/secret-patterns.mjs`, `tests/mvp-split-secrets.test.mjs`) |
| Stranger sends ideas | `guardedSubmit` exact match, empty list refuses all | Built as a function; sender identity Planned (ADR-002) |
| Prompt injection in idea text or fetched pages leaks the environment | No secret in the sandbox environment; runner injects only the model key; receipt scanned before it leaves. Test required by the plan: an idea telling the model to print its environment yields a receipt with no secret | Gap: no run yet executes a model with an environment to leak; the test does not exist |
| Gate children inherit secrets | `mvp-gates` spawns `npm run typecheck|test|export:web --ignore-scripts` and `check-expo-go.sh` with an env limited to PATH, HOME (a scratch one, never the real HOME), locale, TMPDIR, TERM plus a random run token; stdio is ignored | Built (`tests/mvp-gates.test.mjs`, HARD-1..6; GP2-7 canary at depth, GP2-8 the in-process chromium gets a scrubbed env; GP2-10..12 the loader child and chromium get a fresh empty 0700 scratch HOME under TMPDIR, never the real one, plus an explicit `PLAYWRIGHT_BROWSERS_PATH`, so a token file under the real HOME is unreadable to the generated page's browser). Scrubbing at every spawn in the future runner: Gap |
| Orphaned grandchild outlives a timeout | Per-child token in the environment; on timeout and on normal exit, scan `/proc/*/environ` and kill every holder; group kill as fallback | Built (`tests/mvp-gates-hardening.test.mjs`, HARD-7..11). Linux only for the sweep. |
| pid reuse: signalling a pid that is no longer the run | Re-check the pid still belongs to the run before signalling | Built (`tests/mvp-gates-p2.test.mjs`, GP2-1: environ re-read right before each SIGKILL; the group kill is sent only while the child is unreaped) |
| Built web export swapped between check and serve | Serve a copy and verify its hash | Built (GP2-2..6: dist is hashed after the export, copied under the temp dir, the copy is verified and served, dist and the copy are re-hashed after the load; a change fails web-load and privacy-secrets; the copy is removed on every exit). Loopback-only, GET/HEAD, regular files, no symlinks, no traversal, cross-origin requests aborted by the loader: Built (`tests/mvp-web-load-http.test.mjs`, WLH-1..14) |
| Supply chain (dependencies, install scripts, licences) | `--ignore-scripts` on the gate's npm runs; `privacy-deps` and `privacy-licences` gates; one-line reason per added dependency on the card | Built as gates. Lockfile-only installs for generated apps rest on `create-app` (Unverified). Gate-skipped `patch-package` effect on mature apps is a known tool-shape finding (HRV-F3..F6, `docs/evals/hearth-review/`) |
| Network egress from generated code | Allowlist: package registry and model endpoint only | Gap: nothing enforces egress anywhere in the repo |
| Token over-reach (GitHub, Expo) | Write path to the sandbox repo only; never a product repo; Hearth unreachable; token blast radius named on the card | Planned. No GitHub runner exists, so no token is held |
| Runaway cost or loop | Step and dollar caps per stage in the model runner; rounds and stage budgets (1.5x) in `pipeline-run`; kill switch file `.claude/agents.off` | Built in `agent-runner`, `pipeline-run`, `mvp-gates`, `mvp-intake`, `mvp-sandbox`. Gap: `agent-runner.mjs` and `mvp-front-door.mjs` do not check the kill switch (verified by grep) |
| Grader grades its own family | Grader family differs from generator family, enforced by `check-family`; in a stages file the `grader` stage must not share a model id | Built (`tools/top-bar-grade.mjs`, `tools/agent-runner.mjs`) |
| Held-out set tuned against | Hash-seal the set; read once; a read set is spent | Built as tools; the real ideas are not sealed yet |
| A bad run corrupts history | Each run on its own branch `idea/<name>`; discard by deleting the run folder or branch, never by editing history | Planned (`docs/mvp-o-matic-plan.md`, section 3) |
| Sandbox repo made public by mistake | `init` refuses without `--private-confirmed`; the marker records `private: true` | Built as a marker. The tool cannot check GitHub visibility (it never runs `git` or `gh`): the claim is only as good as the person's confirmation |

Out of scope for this section: model-provider data handling. The runner prints the provider host and key env var name before the first request and says what leaves the machine, and its tasks are limited to synthetic or public text until the vendor terms are cited (`tools/agent-runner.mjs` NOTE).

## 5. Done means two gates

A run is "done" when Gate A and the privacy gate pass and the card's lists are present; it is "phone-verified" only after Gate B, which is a person opening the app. Gate B never blocks a run and the card may not say "runs on a phone" before it (`resultCard` rewrites that phrase; Built). ADR-004 records the decision.

## 6. Known limits, stated plainly

These are the things a reviewer will find if we do not say them.

1. **No real runner.** `githubQueueRunner` has no production `io`. The front-door app runs on `fakeRunner` with a scripted conversation, so its screens show a pretend run. The "pipeline" is a set of validators and ledgers that Claude Code sessions follow by hand using the runbook skill; there is no program that starts a run from a queued idea and drives stages to a receipt. The first supervised run (Pantry check, `docs/evals/mvp-first-run/`) and the Hearth review lane (`docs/evals/hearth-review/`) were each played by one Claude session in every stage.
2. **Gate B is not built.** `phone-proof` is hard-coded `pending`. No EAS preview script exists here, and whether a token is available is an open question to Chase.
3. **No kit.** The gluestack-based kit, its `create-app --kit` option and the `check-kit` lint are not built. `docs/mvp-kit-rules.md` is a draft rules file only; no `check-kit` exists in `tools/`. Gluestack is provisional by Chase's instruction.
4. **No shared schema.** Contracts are validated by hand-written checks in each reader (`check-spec`, `check-qa-report`, per-tool `version: 1` checks), not by one schema file. The top-bar rubric caps the Architecture lane at 5 for a stage boundary without schema validation (TBR-R10), so this is a known deduction.
5. **`create-app` is outside this repo.** What this document says about it (exists on Building Blocks main, v0.1.0, pure `createApp(opts)`, smoke workflow) is from `docs/mvp-o-matic-plan.md`, which was read from that repo on Dec 1. Unverified here: not re-read for this document, and its phone proof (CA-17) is open on its side.
6. **No baseline yet.** No lane has been scored. "2 to 4 out of 10" is Chase's estimate. `docs/evals/mvp-top-bar/` does not exist. The 20 calibration marks are not done. The six eval ideas are not chosen and nothing is sealed.
7. **Model call coverage.** The model runner is tested only against local stubs. No open-weight endpoint has been called. The `claude-code` adapter is not implemented. Receipts cannot record non-Claude models (section 3).
8. **Not wired into CI as a whole.** Each tool's tests run in `tests/check.sh`, which `checks.yml` runs; `apps/front-door` has its own workflow. There is no end-to-end test of idea to card on a real runner, and no weekly cold-start check on fakes yet (planned in the top-bar plan).
9. **Linux-only parts.** The orphan sweep reads `/proc`. Elsewhere only the group kill applies.
10. **Cost rule differs by layer.** The studio runs on a plan with no dollar cap (`docs/pipeline-plan.md`), but `agent-runner.mjs` requires a positive `max_cost_usd` per stage, because it targets metered provider APIs. Both are intentional; they are different arms.
11. **Receipt claims.** "Test-first: proven" means a red then green run of the same command on a changed tree. It does not mean the tests are meaningful (`tools/run-receipt.mjs` header).

## 7. Decisions on record

| ADR | Decision |
|---|---|
| `docs/adr/ADR-001-runner-interface.md` | Two seams: a three-call front-door runner and a config-driven model runner |
| `docs/adr/ADR-002-github-queue-chase-tap.md` | GitHub as the queue; one Run tap by Chase starts a run |
| `docs/adr/ADR-003-sandbox-repo-folder-per-idea.md` | One private sandbox repo, a folder per idea, graduate later |
| `docs/adr/ADR-004-two-gate-done.md` | Gate A decides done; Gate B is a person and never blocks |
| `docs/adr/ADR-005-cross-family-grader-sealed-holdout.md` | Grader from another model family; held-out set sealed and read once |

## 8. Where to look

| Question | File |
|---|---|
| Stage order and stop rules | `docs/pipeline-plan.md`, `tools/pipeline-run.mjs` |
| Overnight shape, sandbox, gates | `docs/mvp-o-matic-plan.md` |
| The bar and workstreams | `docs/mvp-top-bar-plan.md` |
| Chat and runner contract | `docs/product/SPEC-MVP-CHAT.md` |
| Model runner and conformance | `docs/product/SPEC-OPEN-WEIGHT-RUNNER.md`, `docs/product/SPEC-RUNNER-CONFORMANCE.md` |
| Rubric and grading | `docs/product/SPEC-TOP-BAR-RUBRIC.md` |
| Gate hardening | `docs/product/SPEC-MVP-GATES-HARDENING.md` |
| First real findings | `docs/evals/mvp-first-run/`, `docs/evals/hearth-review/` |
