PM-R1 | P1 | SPEC-FRONT-DOOR-POLISH FDP-8 | the too-big card is read only after "Looks right" and the contract has no "video" rule | check restate().tooBig at send in flow.ts; T2 optional request
PM-R2 | P1 | SPEC-FRONT-DOOR-POLISH FDP-5 | the adapter sets primary only on settings cards, so R5 needs it on every step | pass primary on all steps in front-door.adapter.ts
PM-R3 | P2 | COPY-FRONT-DOOR COPY-1 | the subtitle says "idea file" before the result card shows one | ship COPY-1 only with M6.4

```agentrun
date: 2026-12-03
agent: staff-pm
product: studio-agents
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: spec front door polish FDP-1..14, apps/front-door only
tool: agent-guard | ok | kill (no off file present, run after the first attempt was blocked)
tool: agent-memory | ok | front door polish
tool: Read | ok | weak review, COPY doc, flow.ts, App.tsx, adapter
tool: Bash | ok | FDX-12 intake test file 7 pass 0 fail
verdict: ready
findings: 3
p0: 0
escalated: yes
escalation_reason: harness showed no token or cost count
```
