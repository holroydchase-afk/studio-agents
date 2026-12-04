# qa-tdd run, front door polish (M6) failing tests

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for FDP-1..8, 10, 12, 13, 14 from SPEC-FRONT-DOOR-POLISH and COPY-FRONT-DOOR
tool: agent-memory | ok | checked past front door findings (FDS-n QA-Rs, none cover FDP)
tool: agent-guard | ok | kill (no off file present)
tool: agent-guard | ok | only-tests --base a90d07e (tests and run log only)
tool: Bash | ok | node --test on apps/front-door and the three browser files, one red run each
verdict: red
findings: 5
p0: 0
artifact: apps/front-door/tests/polish.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```

QA-R1 | P2 | SPEC FDP-10 | the run-row rule (Done, Working, Waiting) already holds on the adapter, so its test is green on arrival; spec lists it as a build step | apps/front-door/tests/polish.test.mjs
QA-R2 | P2 | SPEC FDP-5 | the "exactly one primary" rule does not name the first card (three examples), the Fix it card, a stalled running card or a non-pretend result; pinned: first card has none, the others are not tested | apps/front-door/tests/polish.test.mjs
QA-R3 | P2 | SPEC FDP-5 vs FDP-6 | FDP-5 says the first option is primary on a settings card, FDP-6 says "Use defaults and run" is; pinned FDP-6 for the output card, first option on stack | apps/front-door/tests/polish.test.mjs
QA-R4 | P2 | SPEC FDP-2 vs adapter | FDP-2 says the restate card shows "Who it is for" and "What it does", but the shipped card (UX-R5) shows "For:" and "Does:"; flow fields are tested with the long labels, the page with the short ones | tests/front-door-polish-layout.test.mjs
QA-R5 | P2 | SPEC FDP-4 and 480 px cap | the idea file (about 550 characters) under a 600 character body cap and the 480 px card cap (FDT-10) may not both hold; the test insists the file is whole and uncut | apps/front-door/tests/polish.test.mjs
