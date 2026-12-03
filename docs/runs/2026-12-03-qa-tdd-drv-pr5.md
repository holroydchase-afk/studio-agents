# qa-tdd run: DRV-PR5 failing tests (real GitHub io)

QA-R1 | P1 | tools/github-io.mjs | module path, option names, error codes and limits are not in the spec; pinned in the header of tests/github-io.test.mjs | tests/github-io.test.mjs
QA-R2 | P1 | DRV-30 | the workflow-side actor guard (first step fails unless github.actor equals the repository variable) is only simulated by the double; the real check belongs to DRV-PR6 | tests/github-io.test.mjs
QA-R3 | P2 | spec section 3 | silent on listDir (added: the task asked for it), on pagination (the contents API caps a directory at 1000 and has no real paging; the double pages with Link as a defensive case), on retry and size limits | tests/github-io.test.mjs
QA-R4 | P2 | DRV-PR5-20 | the public-demo guard test passes before the build (a regression guard, not red first) | tests/github-io.test.mjs

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR5 createGithubIo against a fake GitHub HTTP double
tool: agent-guard | ok | kill qa-tdd, only-tests --base 68406e5
tool: agent-memory | ok | checked github io, no prior finding
verdict: red
findings: 4
p0: 0
artifact: tests/github-io.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
