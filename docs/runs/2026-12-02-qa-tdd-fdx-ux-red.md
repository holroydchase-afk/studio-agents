# qa-tdd run: front door settings, red tests for UX-R1, R2, R3, R4, R6 (2026-12-02)

Pre-fix run. Branch fdx-settings-spec, start commit a02654c52eed6c8df6ec8414515066113b0cdc56, test commit a3dfbce. No src or spec file edited.
Red once (not run 3x: pre-build). 19 of 177 fail: 11 old tests moved to the new wording plus the new apps/front-door/tests/settings-ux.test.mjs; all for the right reason (old title, old label, run-on prompt, settings line last, no defaults line). UX-R5 is manual and not tested.

Findings:
QA-R1 | P2 | tests/front-door-settings-layout.test.mjs | the FDX-19 browser test was re-anchored on the new buttons (Use defaults and run, Hosted by us) but needs expo export and chromium, and was not run here | tests/front-door-settings-layout.test.mjs
QA-R2 | P2 | FDX-UX-R4 flow card | the flow already puts the settings line first on the running card; the test for it is red only because it taps the new label, so the red is for the label, not the line. The adapter timelinePart test is the real R4 red | apps/front-door/tests/settings-ux.test.mjs
QA-R3 | P2 | UX-R5 | the sliced previous card is manual (a shot) and has no automated test | none

```agentrun
date: 2026-12-02
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for the front door settings UX review (UX-R1, R2, R3, R4, R6)
tool: agent-memory | ok | searched front door settings findings
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | ok | only-tests --base a02654c52eed6c8df6ec8414515066113b0cdc56
tool: Bash | ok | ran apps/front-door suite red once
verdict: red
findings: 3
p0: 0
artifact: apps/front-door/tests/settings-ux.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
