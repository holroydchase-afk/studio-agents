# qa-tdd run: RSA-32..42 repo-settings showcase

QA-R1 | P2 | tools/apply-repo-settings.mjs doRuleset sameSet(liveChecks, required_checks) | duplicate names in required_checks never compare equal to GitHub's deduplicated list, so a rerun writes every time (or 422s) | tests/repo-settings-showcase-gaps.test.mjs
QA-R2 | P2 | tests/check-private-ref.test.mjs CL-8 | studio copy of check-private.mjs hash differs from the sibling building-blocks checkout; fails 3 of 3, unrelated to this change | tests/check-private-ref.test.mjs

```agentrun
date: 2026-12-15
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: verify repo-settings showcase change RSA-32..37 plus gap hunt
tool: agent-memory | ok | checked repo-settings past findings
tool: agent-guard | ok | kill qa-tdd
verdict: red
findings: 2
p0: 0
artifact: tests/repo-settings-showcase-gaps.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
