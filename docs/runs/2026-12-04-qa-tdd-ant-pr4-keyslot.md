# qa-tdd run: ANT-PR4 key-slot reconcile and QA-R3 tests

QA-R1 | P1 | tests/fixtures/host-rules.mjs | the checker pinned MODEL_API_KEY only, so the Anthropic host could not pass (fixed: one slot from the pair, strict for either name) | tests/mvp-driver-host.test.mjs
QA-R2 | P1 | hosts/github-actions.yml | still MODEL_API_KEY, ship suite red on 10 tests until the wip host text is copied in | tests/mvp-anthropic-ship.test.mjs
QA-R3 | P2 | tests/mvp-anthropic-ship.test.mjs | the sandbox-repo run on the real runner (ledger reaches the branch after a failed driver) is not text-provable; DRV-96 stays manual | none

```agentrun
date: 2026-12-04
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: reconcile the host key-slot checker with DRV-94 and add QA-R3 tests
tool: agent-memory | ok | searched key slot host findings
tool: agent-guard | ok | kill qa-tdd
tool: Bash | ok | host and ship suites 3x via qa-run3
verdict: red
findings: 3
p0: 0
artifact: tests/fixtures/host-rules.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
