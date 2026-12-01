# qa-tdd run: M4.1 red tests, per-stage times (FDT-1, FDT-2)

Wrote tests/pipeline-run-times.test.mjs (FDT-T1..22) and tests/run-receipt-times.test.mjs (FDT-R1..17), added both to tests/check.sh. No tools/ edits.
Red 3x for the right reason (missing started_at/finished_at, stage_times, PIPELINE_NOW, flag refusal). Existing pipeline-run 73, run-receipt 58, first-run-fixes 34 stay green 3x.
Not red on purpose (regression guards that pass today): FDT-T2, T13, T16, T19, T22, R2, R4, R7, R13, R14, R15, R17.

QA-R1 | P1 | docs/product/SPEC-FRONT-DOOR-TOPBAR.md FDT-2, tests/run-receipt.test.mjs:78 | spec says per-stage duration_min in the receipt JSON, but RECEIPT-3 and TFE (test-first-evidence.test.mjs:491) pin the stage row to exactly {state, model, tokens, rounds}; putting it there breaks existing tests that must not change | tests/run-receipt-times.test.mjs FDT-R2
QA-R2 | P2 | spec section 4 | spec silent on names: tests pin env PIPELINE_NOW, ledger stages.X.started_at/finished_at, status --json duration_min and duration_reason, receipt top-level stage_times | tests/pipeline-run-times.test.mjs
QA-R3 | P2 | pipeline-run | no command restarts a done stage; "restarted" is only reachable by stop/resume or a refused done, and spec is silent on whether a round on a done stage updates finished_at (tests say it does not) | tests/pipeline-run-times.test.mjs FDT-T14, T15, T22
QA-R4 | P2 | time parsing | a timestamp with no zone ("2026-12-01T23:58:00") depends on the reader's TZ; tests treat it as unreadable (null with reason) | tests/pipeline-run-times.test.mjs FDT-T21
QA-R5 | P2 | pipeline-run done | a finished-before-started stage is still recorded and the pipeline continues (never blocks); the spec says only "refuse to compute" | tests/pipeline-run-times.test.mjs FDT-T10

Boundaries covered: 0 s, 29 s, 31 s, 59 s, 5 min across midnight, a month end, 3 days 12 h, finished before started, clock backwards, one side missing, both missing, bad types, offset input, TZ env. Not covered: DST (all UTC), leap seconds, concurrent writers, microsecond precision.

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: M4.1 red tests for per-stage times (FDT-1, FDT-2)
tool: agent-memory | ok | checked stage times, receipt, ledger
tool: agent-guard | ok | kill qa-tdd, only-tests --base 5628ecd
tool: Bash | ok | ran new suites and existing suites 3x with qa-run3
verdict: red
findings: 5
p0: 0
artifact: tests/pipeline-run-times.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
