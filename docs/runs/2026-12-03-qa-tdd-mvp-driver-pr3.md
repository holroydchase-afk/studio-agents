# Run log: qa-tdd 2026-12-03, DRV-PR3 failing tests

QA-R1 | P1 | tools/mvp-driver.mjs finalize | a staff-pm `verdict: cut` ends as outcome partial, so the front door shows "Built part of it" instead of the "I'd skip this one" no card (spec section 3 status rule 1 needs INTAKE outcome no) | tests/mvp-driver-receipt.test.mjs
QA-R2 | P1 | tools/mvp-driver.mjs postBuild | dependencies are never recorded: receipt dependencies_added is always [] and a package.json dependency with no reason does not stop the run (spec section 2 says record with a reason or stop); pinned app/DEPENDENCIES.md `name | reason` | tests/mvp-driver-receipt.test.mjs
QA-R3 | P1 | tools/mvp-driver.mjs postBuild | the gates check only counts eight entries: a gate with an unknown name or status passes through, so the card can show a bad or invented gate | tests/mvp-driver-receipt.test.mjs
QA-R4 | P2 | tools/mvp-driver.mjs postBuild | a gates tool that reports phone-proof pass is kept as pass; spec says phone-proof is always pending | tests/mvp-driver-receipt.test.mjs
QA-R5 | P2 | tools/mvp-driver.mjs finalize | a kill switch present at start writes a receipt but leaves INTAKE.json queued (never finished), so the idea is picked up again silently; spec silent, tests only pin the ledger path words | tests/mvp-driver-receipt.test.mjs
QA-R6 | P2 | docs/product/SPEC-MVP-DRIVER.md sections 2, 3 | silent on the "no" trigger, the dependency source, the INTAKE reason wording and the plan-limit stop (nothing in the driver sets it; only a hand ledger stop); pinned in the test header P1 to P5 | none
Not covered: a real plan-limit produced by the driver (no code path), real mvp-gates output, timezone and date edges (elapsed minutes only, clock injected), security DRV-20 to 28 (PR4), real GitHub io (PR5).

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR3 (gates, receipt, write order, front-door contract)
tool: agent-memory | ok | searched driver receipt gates
tool: agent-guard | ok | kill qa-tdd, not tripped; only-tests --base b8d8f09 passed
tool: Bash | ok | node --test tests/mvp-driver-receipt.test.mjs 3 times: 22 pass 9 fail each time (red for missing behaviour)
verdict: red
findings: 6
p0: 0
artifact: tests/mvp-driver-receipt.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
