# qa-tdd run: DRV-PR4 security tests (DRV-20 to DRV-28)

QA-R1 | P2 | SPEC-MVP-DRIVER section 5 DRV-23 | a request to a second host cannot be made through runDriver with a valid stages file, so the criterion is only testable on a pinned export egressGuard | tests/mvp-driver-security.test.mjs
QA-R2 | P2 | SPEC section 2 vs DRV-22 | spec says a secret found is exit 1 but a stop reaches a receipt with exit 0; tests pin "resolves partial, stop secret-in-output, commit []" and do not pin the CLI exit | none
QA-R3 | P1 | tools/mvp-driver.mjs run transcripts | run/*.jsonl are written unredacted and nothing scans files; a key echoed by the model is in the transcript today | tests/mvp-driver-security.test.mjs DRV-22
QA-R4 | P1 | tools/mvp-driver.mjs unexpected-failure path | the generic refusal appends String(e.code), so an error whose code holds a key leaks it to stderr | tests/mvp-driver-security.test.mjs DRV-28 clock test
QA-R5 | P2 | one-run lock | a lock left by a killed process (stale lock) is not specified or tested; memory shows the same gap in the intake lock | none
QA-R6 | P2 | tests-pre with no tests written (escape-path) | run ends complete with test_first unproven; not a security gap but the card reads as built | none
QA-R7 | P2 | DRV-27 | concurrent runs of different slugs in one sandbox share the queue (next picks oldest); spec only covers the same slug | none

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR4, DRV-20 to DRV-28
tool: agent-memory | ok | checked past findings on canary and lock
tool: agent-guard | ok | kill qa-tdd, only-tests --base 02915c3
verdict: red
findings: 7
p0: 0
artifact: tests/mvp-driver-security.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
