# Run log: qa-tdd 2026-12-02, DRV-PR1 failing tests

QA-R1 | P2 | docs/product/SPEC-MVP-DRIVER.md section 4 | spec names the double's misbehaviours but not its API (script shape, recorder fields), nor the file and API of the confined tools; the tests pin one (fakeModel({script, stage}), t.requests, confinedTools({dir}), TOOL_DEFS) and the engineer may rename with the tests | tests/mvp-fake-model.test.mjs
QA-R2 | P2 | docs/product/SPEC-MVP-DRIVER.md section 2 | spec says "no `..`" but not whether "a/../x" (stays inside) is allowed; tests refuse every `..` segment | tests/mvp-confined-tools.test.mjs
QA-R3 | P2 | tools/agent-runner.mjs | unknown-tool replies are sent back as "Invalid call" text and two in a row end the stage "invalid-args"; DRV-24 tests only the first | tests/mvp-confined-tools.test.mjs
Not covered: timezone and date boundaries (no date inputs in PR1); Windows path forms (backslash, drive letters); concurrent writes racing the 200-file cap; a symlink swapped between check and write (TOCTOU), which needs the implementation to use O_NOFOLLOW or realpath-after-open.

```agentrun
date: 2026-12-02
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR1 (fake model and confined tools)
tool: agent-memory | ok | searched fake model, confined tools, symlink
tool: agent-guard | ok | kill qa-tdd, not tripped
tool: agent-guard | failed | only-tests flagged only the pre-existing uncommitted spec files the caller said to leave; my files are tests and check.sh
tool: Bash | ok | ran both new suites once, all 46 fail on the missing modules
verdict: red
findings: 3
p0: 0
artifact: tests/mvp-fake-model.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
