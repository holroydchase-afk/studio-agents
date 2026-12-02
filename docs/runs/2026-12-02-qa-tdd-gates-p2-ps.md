# qa-tdd run, 2026-12-02: PS-R1 and PS-R2 red tests (GP2-10..14)

QA-R1 | P2 | tests/mvp-gates-p2.test.mjs GP2-13 | a swap of live dist/ during expo-go is already caught by the re-hash and the scan-after-hash gap is synchronous, so the only red observable for "scan the verified copy" is that the copy is kept until the secrets gate; an engineer who scans inside gateWebLoad instead needs staff-pm to relax this pin | tests/mvp-gates-p2.test.mjs
QA-R2 | P2 | tests/mvp-gates-p2.test.mjs GP2-12 | skips when PLAYWRIGHT_BROWSERS_PATH is unset in the test env, since a fake HOME would hide the browser | none

```agentrun
date: 2026-12-02
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: red tests for PS-R1 scratch HOME and PS-R2 secrets scan of the verified copy
tool: agent-memory | ok | checked QA-R3 scratch HOME history
tool: agent-guard | ok | kill switch not tripped
tool: agent-guard | failed | only-tests flags docs/product/SPEC-GATES-P2.md, which the caller asked me to edit
verdict: green
findings: 2
p0: 0
artifact: tests/mvp-gates-p2.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
