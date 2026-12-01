# staff-pm run: front-door screens spec (2026-12-01)

PM-R1 | P1 | tools/mvp-front-door.mjs | imports mvp-intake.mjs (node:fs) and calls Buffer.byteLength, so a web bundle fails or crashes | M2.1 browser-safe contract, FDS-22
PM-R2 | P1 | Building Blocks remote | only tag v0.1.0 exists; v0.2.0 (the one with /chat) is untagged | pin a full commit, ask its thread for the tag (M2.2)
PM-R3 | P1 | githubQueueRunner | needs a token; cannot run in a browser | screens ship on fakeRunner labeled demo; real runner is M3, needs architect and Chase
PM-R4 | P2 | Building Blocks 0.2.0 | Easy view set aside as a later opt-in preset; prop still exists | FDS-16 checks first

```agentrun
date: 2026-12-01
agent: staff-pm
product: studio-agents
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: scope front-door screens (SPEC-MVP-CHAT section 11)
tool: Read | ok | SPEC-MVP-CHAT.md, mvp-front-door.mjs, Building Blocks chat docs
verdict: needs-decision
findings: 4
p0: 0
escalated: yes
escalation_reason: harness showed no token or cost count
```
