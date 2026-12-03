# Run log: qa-tdd 2026-12-03, DRV-PR2 failing tests

QA-R1 | P2 | docs/product/SPEC-MVP-DRIVER.md section 2 | spec names runDriver({ root, slug, stages, io, exec, transport, adapters, now, env, tools }) but not what stages is (the tests pin a file path), what exec is (pinned: async ({file,args,cwd,env}) -> {status,stdout,stderr}, the only way any child starts), how a refusal surfaces (pinned: reject with an Error carrying exitCode 1 or 2), the option names for the caps (maxTotalUsd, maxMinutes) or the role of io in the core; the engineer may rename with the tests; the API is documented at the top of tests/fixtures/mvp-driver-kit.mjs | tests/mvp-driver.test.mjs
QA-R2 | P1 | tools/mvp-intake.mjs `queue next` | it starts the OLDEST queued idea, not the slug the driver was given; a run for slug B with an older idea A queued would start and finish A's record; the test requires A to stay queued (the driver refuses or starts B another way) | tests/mvp-driver.test.mjs
QA-R3 | P1 | tools/mvp-intake.mjs `queue add` vs tools/mvp-front-door.mjs submit | CONFIRMED red: submit writes ideas/SLUG/README.md, then queue add finds the folder taken and makes ideas/SLUG-2, so the queue record and the front door's run id point at different folders and the card stays "queued" forever; the tests pin adopt-in-place when the README has no INTAKE.json and the same text, and -2 for a different text or an existing INTAKE.json. The spec also never says who runs queue add after submit | tests/mvp-driver-settings.test.mjs
QA-R4 | P2 | docs/product/SPEC-FRONT-DOOR-SETTINGS.md R1, R2 | spec says "3 labelled lines" and "recorded in the receipt" but not the key spelling, the value form (codes or display words) or whether partial sections are legal; pinned: lowercase keys output/stack/hosting, FDX-1 codes, partial legal and recorded as given, no section means no settings key, submit(text,{settings}) appends the section. The ledger cannot carry settings (it is written only through pipeline-run, which has no such flag), so only receipt.settings is pinned | tests/mvp-driver-settings.test.mjs
QA-R5 | P2 | docs/product/SPEC-MVP-DRIVER.md section 2 | pipeline-run done on an invalid staff-pm block records a strike but does NOT stop the run on the first one; the spec says the run stops (DRV-7), so the driver must stop it itself (staff-pm has 1 round); also pipeline-run words a runner stop as "<stage> ended with stop cost-cap", while the card keys on the exact words plan-limit and kill-switch; the tests pin the exact reason in the receipt and the driver's result | tests/mvp-driver.test.mjs
QA-R6 | P2 | docs/product/SPEC-MVP-DRIVER.md section 12 | silent on where the build step sits in the loop (pinned: after the build stage, before verify), what the table entry receives (pinned: dir inside ideas/SLUG, the host's env without any model key, io), the native secret's name (pinned: EXPO_TOKEN) and what happens when an entry throws (pinned: a one-line stop, thrown text never written); an unknown target is refused (exit 1) before any stage | tests/mvp-driver-settings.test.mjs
QA-R7 | P2 | docs/product/SPEC-MVP-DRIVER.md section 2 | the wall-clock default is 5 hours but the tests can only pin 299 minutes passes and 301 stops (the exact 300 boundary is not tested); total-cap exact equality (0.60 against 0.60) is not tested because of float sums
Not covered: timezone and date boundaries (the driver reads no calendar date; the clock is injected and only elapsed minutes matter); a real Expo web export (stubbed through exec); the real mvp-gates (stubbed through exec); DRV-17 write order, DRV-18 mid-stage status, DRV-19 tokens 0 card and DRV-20..30 (PR3, PR4, PR5); DRV-33 host seam (PR6); a symlinked ideas/SLUG folder; a crash between pipeline-run start and done beyond the resume case; the ledger carrying settings.

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR2 (driver core, settings R1/R2, target seam)
tool: agent-memory | ok | searched mvp driver queue add
tool: agent-guard | ok | kill qa-tdd, not tripped
tool: Bash | ok | ran both suites once: the core suite fails 40 of 40 on the missing tools/mvp-driver.mjs; the settings suite fails 27 of 32 (driver missing, plus FDX-12 intake and queue add adopt and submit settings fail for their own reasons), 5 guard tests pass
verdict: red
findings: 7
p0: 0
artifact: tests/mvp-driver.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
