# qa-tdd run: top-bar grader tests (red)

QA-R1 | P1 | TBR-2, TBR-3 | spec gives no CLI, set-dir format, record schema, family table or banned-criteria list; tests assume them | tests/top-bar-grade.test.mjs
QA-R2 | P1 | TBR-10, TBR-11, TBR-12 | added to the spec mid-run, no tests yet | none
QA-R3 | P2 | rubric file | no rubric version string in the file | none
QA-R4 | P2 | TBR-9 | manual only, skipped test with steps | tests/top-bar-grade.test.mjs
QA-R5 | P2 | agent-guard only-tests | trips on other threads' docs commits since base | none

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for the top-bar grader (TBR-1..9)
tool: agent-guard | ok | kill switch not tripped
tool: agent-guard | failed | only-tests tripped on other threads' docs commits (QA-R5)
tool: agent-memory | ok | not run, no matching past finding sought
verdict: red
findings: 5
p0: 0
artifact: tests/top-bar-grade.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
