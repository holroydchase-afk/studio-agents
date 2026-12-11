# staff-pm run 2026-12-11: build, borrow, buy skill

PM-R1 | P1 | staff-pm.md preload | a preloaded skill adds prompt weight and may regress the staff-pm miss cases | BBB-9 regression round, 3 runs, same grader, fallback to on-demand
PM-R2 | P1 | eval notes | eval cases carry notes in the prompt, so live web research is untested | M3.1 first real web run, named step
PM-R3 | P2 | live cases | tornado and traffic asks could leak into scored cases | BBB-12 grep

```agentrun
date: 2026-12-11
agent: staff-pm
product: studio-agents
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: spec a build, borrow, buy specialty skill for staff-pm with 8 scored eval cases
tool: agent-guard | ok | kill switch staff-pm
tool: agent-memory | ok | build borrow buy open source vendor
tool: Read | ok | CLAUDE.md, HANDOFF.md, staff-pm.md, eval README, miss cases, sync.sh, tests/check.sh
verdict: ready
findings: 3
p0: 0
escalated: yes
escalation_reason: harness showed no token or cost count
```
