# qa-tdd 2026-12-01: split secrets in mvp-sandbox and mvp-eval (pre-build)

QA-R1 | P2 | tools/mvp-gates.mjs | still carries its own joinStep/joinedViews copy (a fourth); the brief names three tools, so SPLIT-8 does not cover it | none
QA-R2 | P1 | tools/mvp-sandbox.mjs scanText, tools/mvp-eval.mjs idea list and checkNoSecret | a secret split over 2-3 lines passes the one-line scan | tests/mvp-split-secrets.test.mjs
QA-R3 | P2 | tools/mvp-eval.mjs plan | a continuation line has no `slug |`, so the shape error hides the secret message; the split scan must run on the whole file before the per-line shape check | tests/mvp-split-secrets.test.mjs
QA-R4 | P2 | tools/mvp-sandbox.mjs | scanText also runs on graduated/copied files (lines ~272); the same joined scan applies there but no test feeds that path | none

Red: SPLIT-1, 2, 4, 5, 7, 8 fail (sandbox and eval let all 9 styles through, helper not exported, copies still local). SPLIT-3 and 6 (clean samples) pass now and must stay green.
Existing: sandbox 86, eval 50, intake 90, gates-hardening 27, front-door 40, qa 6, web 12 all pass.

## Post-build run (engineer's shared scanner)

Ran each suite 3x with qa-run3 (NODE_PATH=/opt/node-tools/node_modules, PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers). All green, no flakes. SPLIT-1..8 now pass (8/8). No orphan processes after the runs (0 chrome/node/http-server/playwright). Full check.sh skipped as asked (caller runs it). No tools or tests edited by me.

only-tests guard: trips by design on the engineer's uncommitted edits to tools/mvp-eval.mjs, mvp-intake.mjs, mvp-sandbox.mjs, secret-patterns.mjs (and tests/check.sh); none are mine. A post-build run uses qa-cycle verify once the engineer commits.

QA-R1 | P2 | tools/mvp-gates.mjs | still has its own joinStep copy (line 65) next to the shared one in secret-patterns.mjs; SPLIT-8 does not cover it, so the two can drift | none
QA-R2 | closed | split secrets over 2-3 lines now caught in sandbox and eval (SPLIT tests green)
QA-R3 | closed | covered by the SPLIT tests, now green
QA-R4 | P2 | tools/mvp-sandbox.mjs graduated/copied-file scanText path | no test feeds a split secret through it | none

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for split secrets in mvp-sandbox and mvp-eval, shared joinStep helper
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | failed | only-tests --base b51b2f8 trips on engineer tool edits, not mine
tool: agent-memory | ok | not run, scoped follow-up from HARD-13..19
tool: qa-run3 | ok | 9 suites 3x green
verdict: green
findings: 2
p0: 0
artifact: tests/mvp-split-secrets.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
