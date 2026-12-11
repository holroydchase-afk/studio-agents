Failing tests for PS-R1a, PS-R1b, PS-R2, PS-R3, PS-R4 in tests/model-call.test.mjs. 11 new tests red, 62 pass, same on 3 runs.

QA-R1 | P2 | tests/model-call.test.mjs MC-1 | the existing provider:model test (google:gemini-x-test, openrouter:vendor/some-model) asserts the behaviour PS-R1a and PS-R2 forbid, so it must be updated in the same engineer change | tests/model-call.test.mjs

```agentrun
date: 2026-12-11
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for privacy-security findings PS-R1a to PS-R4 in model-call
tool: agent-memory | ok | searched model-call privacy
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | failed | only-tests flagged pre-existing uncommitted tools, docs and README changes; not edited by this run
verdict: red
findings: 1
p0: 0
artifact: tests/model-call.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
