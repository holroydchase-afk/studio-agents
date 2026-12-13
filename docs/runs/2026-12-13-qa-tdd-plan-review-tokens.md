# qa-tdd run: PRG-11 reasoning tokens use the output budget

Start commit 382f379984ca3cafba17566208191e9507e51475. Pre-build run: failing tests only, no product code edited.

QA-R1 | P1 | tools/plan-review-gemini.mjs MAX_TOKENS=2048 | hidden reasoning can use the whole cap, so a real review comes back empty | tests/plan-review-gemini.test.mjs
QA-R2 | P2 | tools/model-call.mjs parseResponse | finishReason is not exposed, so the cause of an empty reply is lost | tests/model-call.test.mjs
QA-R3 | P2 | tests/plan-review-gemini.test.mjs | the existing "empty reply" tests would also pass for the new MAX_TOKENS case, so they could not tell the causes apart | tests/plan-review-gemini.test.mjs

```agentrun
date: 2026-12-13
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: PRG-11 failing tests for the 8192 token cap and the MAX_TOKENS reason
tool: agent-memory | ok | searched gemini empty reply maxOutputTokens
tool: agent-guard | ok | kill qa-tdd, not tripped
tool: agent-guard | failed | only-tests tripped on docs/product/SPEC-PLAN-REVIEW-GEMINI.md, which the caller asked for
verdict: red
findings: 3
p0: 0
artifact: tests/plan-review-gemini.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
