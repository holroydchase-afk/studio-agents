# qa-tdd run: front-door cards (FDT-3..9, M4.2, red only)

```agentrun
date: 2026-12-02
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for the timeline and morning card models (FDT-3 to FDT-9, M4.2)
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | ok | only-tests --base 79514ef
tool: agent-memory | ok | checked cards timeline morning; runner-conformance QA-R1 (MODELS) bears on the runner line
tool: Bash | ok | ran tests/front-door-cards.test.mjs once, 39 red (module not found)
verdict: red
findings: 5
p0: 0
artifact: tests/front-door-cards.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```

QA-R1 | P1 | docs/product/SPEC-FRONT-DOOR-TOPBAR.md FDT-7 | 3 assumed lines plus 7 Not-in-v1 items is 10 lines, so 5 shown leaves "and 5 more", not the criterion's "and 2 more"; staff-pm must say whether Left out is one combined list | tests/front-door-cards.test.mjs
QA-R2 | P2 | docs/product/SPEC-FRONT-DOOR-TOPBAR.md 3.1 | five rows Queued, Specifying, Building, Checking, Done do not map cleanly to the five ledger stages (STAGE_MAP sends tests-pre to building, 3.1 says specifying); tests pin row i to the i-th ledger stage | tests/front-door-cards.test.mjs
QA-R3 | P2 | docs/product/SPEC-FRONT-DOOR-TOPBAR.md 3.1 | silent on a skipped stage and on the duration of a running stage with no finish time; tests only require words, not "0 min" | tests/front-door-cards.test.mjs
QA-R4 | P2 | tools/run-receipt.mjs | the receipt has no screenshots or app_link field, so the morning card's shots and "Open the app" have no source; tests pin optional receipt.screenshots and receipt.app_link | tests/front-door-cards.test.mjs
QA-R5 | P2 | tools/mvp-front-door.mjs resultCard | says "time not measured" where the spec says "time not recorded"; the new cards use the spec wording, so the two cards can disagree on screen | tests/front-door-cards.test.mjs
