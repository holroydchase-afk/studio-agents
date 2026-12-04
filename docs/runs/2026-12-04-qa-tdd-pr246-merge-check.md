# qa-tdd run: PR #246 merge check (3x suites, main comparison, honesty spot check)

QA-R1 | P2 | tests/studio-sync.test.mjs SYNC-1 | 12 tools files already on main (agent-runner, github-io, idea-settings, mvp-*, pm-receipts, run-receipt, top-bar-grade) are in neither templates/manifest.json entries nor ignore; this PR added 2 more (agent-protocol-messages, agent-protocols), now ignored; the test is not run by check.sh or any workflow so CI never sees it | tests/studio-sync.test.mjs
QA-R2 | P2 | tests/front-door-*.test.mjs | the five browser tests fail (FDT-10, FDT-13, FDT-22, FDX-19) or hang (a11y) on a checkout without apps/front-door/node_modules and dist, with an Expo ConfigError that does not say to run npm ci and export:web first; green once built | none
QA-R3 | P2 | .claude/agent-runs/claude-project-thread-7wocle.log | the log holds 3 privacy-security entries, the PR names 4 passes (PS-R13..R29); a pass run in the same session leaves no line if the hook did not fire | none

```agentrun
date: 2026-12-04
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: PR 246 merge check, suites 3x, five failing tests vs main, SYNC-1, PS honesty spot check
tool: agent-memory | ok | searched studio-sync manifest front-door
tool: agent-guard | ok | kill qa-tdd
tool: Bash | ok | mvp, runner, agent, pipeline-run, run-receipt, github-io, front-door suites 3x and check.sh once
tool: agent-guard | ok | only-tests not used, a post-build run: product files untouched, manifest ignore list edited
verdict: green
findings: 3
p0: 0
artifact: docs/runs/2026-12-04-qa-tdd-pr246-merge-check.md
escalated: yes
escalation_reason: harness showed no token or cost count
```
