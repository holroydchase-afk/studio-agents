---
name: pipeline
description: Run one task through the agent pipeline (staff-pm, tests-pre, build, verify, pr) with a ledger, stop rules and a merge class. Use for "run the pipeline", a build or review that should follow the studio gates, or resuming a stopped run.
---

# Pipeline runbook

The main session runs this as chief of staff. The plan is `docs/pipeline-plan.md`; the ledger CLI is `tools/pipeline-run.mjs` (plain Node, writes only the ledger file). Every stage change goes through it, so rounds, budgets and stops are counted by a tool, not remembered.

## Start
1. Check the kill switch first: if `.claude/agents.off` exists, stop. `pipeline-run start` also refuses.
2. Run staff-pm. Its ```spec block carries `lane:` (ui, logic, docs, config, review) and `touches:` (live, non-live, hearth).
3. `node tools/pipeline-run.mjs init --ledger L.json --spec spec.md` (or `--lane` and `--touches`).
   - docs and config skip tests-pre and build.
   - review is for reviewing a codebase whose suites cannot run: it skips tests-pre and build, and verify may end red, flaky or blocked (the verdict is recorded).

## Each stage
`pipeline-run start <stage> --ledger L.json [--model sonnet]`, do the work, then `pipeline-run done <stage> --ledger L.json --block file.md [--tokens N --budget M]`.
- **staff-pm:** spec block (checked by check-spec). Max 1 round. A `blocked` or `cut` verdict ends the run.
- **tests-pre:** qa-tdd writes red tests first. Block must be non-empty. Once the tests exist, run them through the tool so the failure is on record: `pipeline-run prove red --ledger L.json -- <the test command>` (runs without a shell, discards output, records exit, state and time; exit 0 means evidence was recorded, even if the run passed). Re-run it while build has not started to replace a red; it is refused after.
- **build:** plain Claude builds inside qa-tdd's gates (no engineer agent). Max 3 rounds: `pipeline-run round build --ledger L.json`. When build is done, run the same command: `pipeline-run prove green --ledger L.json -- <the same test command>` (a second green replaces the first). The receipt says `proven` only when red failed, then green passed, with the same command and a changed tree; a hand-written block alone reads `unproven`. That is evidence the tests failed first, not that they are meaningful.
- **verify:** qa-tdd post-build tests, bugs become red tests then fixes, all suites green 3x. Paste the ```qa block verbatim. Max 2 fix rounds per bug: `pipeline-run round verify --bug BUG-1 --ledger L.json`. Outside the review lane only green passes.
- **pr:** PR body has the `Agents:` line, the qa block, and HANDOFF.md updated in the same PR.

## Stop rules (the tool enforces these)
- Kill switch `.claude/agents.off`.
- Round limits above; the next round trips and stops the run.
- Over 1.5x a stage's token budget stops the run. No dollar caps: Chase is on Max, bounded by rounds, budgets and the kill switch.
- Two failed validations of the same stage stop the run.
- Plan limit: `pipeline-run stop --reason plan-limit --ledger L.json`, later `pipeline-run resume --ledger L.json` (only a plan-limit stop resumes).
- A stopped run is reported to Chase in one message with the reason. Never retry past a stop.

## Merge class
`pipeline-run class --ledger L.json --files a,b,c [--feedback]` (comma-separated changed paths) prints A, B or C. A: the thread merges on green, oldest first. B: scoped auto-merge, only when the feedback gate passes (see below). C: live, hearth, `.github/`, CLAUDE.md, manifests, auth, privacy or data paths. Class C waits for Chase's go and is never merged by the pipeline. 
Feedback gate for class B: `node tools/feedback-merge-check.mjs --repo NAME --lines N <files>` must exit 0. `class --feedback` already prints C for live-site, secret and manifest paths.

Merging is not deploying: say when a republish is still owed.

## MVP-o-matic runs (an idea dropped overnight)
Plan: `docs/mvp-o-matic-plan.md`. One idea at a time, in a private sandbox, with nothing waiting on a tap.
1. **Intake.** `node tools/mvp-intake.mjs check --idea-file F` checks the idea against the contract (user, problem, 3 to 5 features, not in v1, success check). `queue add --root SANDBOX --idea-file F` queues it; `queue next --root SANDBOX` starts the oldest idea and refuses when one is already started or the kill switch is on; `queue finish SLUG --root SANDBOX --outcome complete|partial|no` closes it (a `no` card needs a reason); `queue abort SLUG --root SANDBOX --reason TEXT` frees a queue stuck by a crashed run.
2. **Zero-tap start.** The run builds in the sandbox repo's `ideas/<slug>/` folder (`node tools/mvp-sandbox.mjs init|new|status`). A repo request never blocks a run: ask for a name only in a first reply, and carry on in the sandbox regardless. When an idea graduates, `mvp-sandbox graduate SLUG --root SANDBOX --to DIR` copies it out and writes the `gh repo create --private` command as text only into `GRADUATED.md` in DIR (it prints just the new folder); the run never creates a repo or runs git itself.
3. **Gates.** `node tools/mvp-gates.mjs --app DIR` runs Gate A (typecheck, tests 3x, web export loads, Expo SDK check) and the privacy gate, and prints `name | pass|fail|pending` lines. The app's `DEPS.md` must list every dependency, including development dependencies, one per line as `name | reason`; the privacy-deps gate fails on any without a reason. Gate B, the phone proof, is always pending and never blocks a run: the card says "runs on a phone" only after Chase opens it.
4. **Receipt.** Record test-first evidence first, as in the stages above: red after qa-tdd's tests exist, green after build. The card's `Test-first:` line reads that evidence (it is left out of the blind card).
   `node tools/run-receipt.mjs --ledger L.json --gates GATES.txt --deps DEPS.txt` writes the morning card. The outcome (complete or partial) comes from the ledger (stopped, unfinished stages or a non-green verify is partial); a failed gate makes a run that would be complete partial, with the reason '<n> gate(s) failed'. Pending gates, the phone proof included, never make a run partial. A stop or verdict reason wins over the gate reason; the count is still on the card. Say which gates failed rather than calling the run broken.
5. **Eval.** `node tools/mvp-eval.mjs plan|pack|tally` prepares and tallies the blind A/B (build each receipt with `run-receipt.mjs --ledger L.json --blind`; `pack` strips the rest). Never claim a lift from fewer than 6 pairs.

## Status
`pipeline-run status --ledger L.json [--json]` shows lane, touches, each stage's state, tokens and rounds, and the verify verdict, plus one `evidence:` line for the red and green runs. `--json` also gives each stage `started_at`, `finished_at`, `duration_min` (raw minutes) and `duration_reason`; times come from the clock, never a flag.

## Never
- Skip, delete or weaken a test to get green.
- Write to a product repo that the run only reviews (Hearth is review-only; fixes go to its intake issues).
- Summarize a qa verdict: paste the block as is.
