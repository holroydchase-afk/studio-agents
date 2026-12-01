# Run log: qa-tdd 2026-12-01 (W6 runner conformance, red)

```agentrun
date: 2026-12-01
agent: qa-tdd
product: Studio Agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for W6 runner conformance (RC-1..RC-19)
tool: agent-guard | ok | kill
tool: agent-guard | failed | only-tests flagged docs/product/SPEC-RUNNER-CONFORMANCE.md (the requested spec, not product code)
tool: agent-memory | ok | runner conformance: no prior finding covers it
tool: Bash | ok | node --test tests/runner-conformance.test.mjs (3 pass, 17 fail, red) and tests/agent-runner.test.mjs (23 pass)
verdict: red
findings: 2
p0: 0
artifact: tests/runner-conformance.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```

QA-R1 | P2 | tools/run-receipt.mjs | MODELS is sonnet|opus|haiku only, so the morning card cannot show an open-weight stage | none (follow-up, noted in SPEC-RUNNER-CONFORMANCE)
QA-R2 | P1 | tools/agent-runner.mjs transport | a thrown transport error (connection refused, DNS failure) is not retried, so retries stay 0 on an unreachable provider | tests/runner-conformance.test.mjs (RC-12)
