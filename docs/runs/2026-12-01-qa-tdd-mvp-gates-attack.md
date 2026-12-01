# qa-tdd run: mvp-gates post-build attack (GATES-50..68)

Full write-up and QA-R7..QA-R19 are appended to docs/runs/2026-12-01-qa-tdd-mvp-gates.md (section "Post-build attack").

tool: agent-memory | ok | searched mvp gates env scrub
tool: agent-guard | ok | kill qa-tdd
tool: log-agent-run | ok | hook mode

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: post-build attack on tools/mvp-gates.mjs (GATES-50..68)
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched mvp gates env scrub
tool: log-agent-run | ok | hook mode
verdict: red
findings: 13
p0: 0
artifact: tests/mvp-gates.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
