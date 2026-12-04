# qa-tdd: independent QA of tools/check-plan-review.ts

QA-PLN-R1 | P1 | tools/check-plan-review.ts block regex | trailing unclosed plan-review block after a valid one passes | tests/check-plan-review.test.mjs
QA-PLN-R2 | P2 | block regex | an earlier unclosed block swallows a valid last block | tests/check-plan-review.test.mjs
QA-PLN-R3 | P2 | block regex | quadratic scan, 40000 unclosed fences take many seconds | tests/check-plan-review.test.mjs
QA-PLN-R4 | P2 | seats | any text accepted | tests/check-plan-review.test.mjs
QA-PLN-R5 | P2 | reviewer | other-model self accepted | tests/check-plan-review.test.mjs
QA-PLN-R6 | P2 | block regex | UTF-8 BOM before first fence hides the block | tests/check-plan-review.test.mjs
QA-PLN-R7 | P2 | learn | spec says no hedging alone, not checked | tests/check-plan-review.test.mjs

```agentrun
date: 2026-12-04
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: independent adversarial QA of check-plan-review
tool: agent-memory | ok | checked past plan review findings, none cover this
tool: agent-guard | ok | kill switch and only-tests
tool: Bash | ok | ran check-plan-review test file 3x
verdict: red
findings: 7
p0: 0
artifact: tests/check-plan-review.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
