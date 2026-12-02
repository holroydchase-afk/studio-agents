# qa-tdd run: receipt models (RCM-1..15, red only)

```agentrun
date: 2026-12-02
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests so run-receipt shows stages from any provider (QA-R7 of PR 213)
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | ok | only-tests --base aaf025a
tool: agent-memory | ok | checked receipt model provider; QA-R1 of runner-conformance is this gap
tool: Bash | ok | ran run-receipt-models tests 3x (red) and run-receipt tests (58 green)
verdict: green
findings: 1
p0: 0
artifact: tests/run-receipt-models.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```

QA-R1 | P2 | docs/product/SPEC-RECEIPT-MODELS.md | retries and stop from the runner receipt row are not carried into the ledger or card; needs a product call | none
