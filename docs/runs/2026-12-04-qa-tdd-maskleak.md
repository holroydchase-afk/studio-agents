```agentrun
date: 2026-12-04
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for the ::add-mask:: token leak into the public log issue (PS-R6b)
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | checked QA-R4 (2026-12-04) already covers add-mask and JWT redaction
tool: Bash | ok | ran repo-settings tests 3x, 2 new red plus 1 pinned test red, as expected
verdict: red
findings: 1
p0: 1
artifact: tests/repo-settings-maskleak.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
QA-R1 | P0 | tools/apply-repo-settings.mjs:347 | mask lines with raw token and App JWT go to stdout, which the workflow posts to a public issue | tests/repo-settings-maskleak.test.mjs
