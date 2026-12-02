# qa-tdd run: front door settings, red tests FDX-1..13 and FDX-19 (2026-12-02)

Pre-build run. Branch fdx-settings-spec, start commit 6b85c8789c6e705a12fc6edd4d8e6ab58ef11385. No src, tools or driver file edited.

Findings:
QA-R1 | P2 | SPEC-FRONT-DOOR-SETTINGS.md section 7 | the spec says to update a stale FDS signal-2 test, but no test in the repo asserts the 5-tap path (only FDS-20 manual and the spec bet); nothing was edited, tests/settings-flow pins the 6-tap path (FDX-8) and the unchanged 5-tap path (FDX-13) | apps/front-door/tests/settings-flow.test.mjs
QA-R2 | P2 | FDX-8, FDX-9 | spec says "first is the primary" but Building Blocks ChoiceButtons has only a quiet variant, no primary variant; tests pin card.primary on the flow card and quiet on Use defaults, not a primary variant | apps/front-door/tests/settings-flow.test.mjs
QA-R3 | P2 | FDX-5, FDX-13 | spec does not say how settings and capabilities reach createFlow; tests pin createFlow({ settings: { capabilities } }) with absent settings meaning today's flow | apps/front-door/tests/settings-flow.test.mjs
QA-R4 | P1 | FDX-12 | mvp-intake today ignores unknown sections, so a Settings value of banana exits 0; a bad value would reach the runner unless R2 lands | tests/front-door-settings-intake.test.mjs
QA-R5 | P2 | FDX-19 | spec leaves the exact stack for large text, dark mode and the direction card unmeasured; only 360 by 640 default text settings cards are tested | tests/front-door-settings-layout.test.mjs

```agentrun
date: 2026-12-02
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for FDX-1..13 and FDX-19 (front door settings)
tool: agent-memory | ok | searched front-door settings findings
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | ok | only-tests --base 6b85c8789c6e705a12fc6edd4d8e6ab58ef11385
tool: Bash | ok | ran the new suites red once with qa-run3
verdict: red
findings: 5
p0: 0
artifact: apps/front-door/tests/settings.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
