# qa-tdd M2.2 verify

QA-R1 | P2 | tests/check.sh | tests/studio-sync.test.mjs SYNC-1 fails on origin/main (9 tools missing from the sync manifest) and is not run by check.sh, so check.sh is green while a suite is red | tests/studio-sync.test.mjs

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: verify M2.2, argv-less process guard test (FDS-23), suites 3x, check.sh
tool: agent-memory | ok | searched process argv metro, no prior finding
tool: agent-guard | ok | kill qa-tdd, exit 0
tool: agent-guard | failed | only-tests trips on the engineer's uncommitted M2.2 changes; my only edit is tests/mvp-front-door-web.test.mjs
tool: Bash | ok | FDS-23 red on temp copy with process.argv[1], green on real module
tool: Bash | ok | qa-run3 on 7 suites, all 3x green
tool: Bash | ok | tests/check.sh 1026 passed 0 failed
verdict: green
findings: 1
p0: 0
artifact: tests/mvp-front-door-web.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
