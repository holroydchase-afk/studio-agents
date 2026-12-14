Red tests for OT-S1..S4, S8 (privacy-security review of otel-genai). Findings: QA-R1 P2 check-private has its own RULES, not shared with secret-patterns.

```agentrun
date: 2026-12-13
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for OT-S1..S4 and OT-S8
tool: agent-guard | ok | kill qa-tdd, only-tests
tool: agent-memory | ok | checked otel langfuse
verdict: red
findings: 1
p0: 0
artifact: tests/secret-patterns-langfuse.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
