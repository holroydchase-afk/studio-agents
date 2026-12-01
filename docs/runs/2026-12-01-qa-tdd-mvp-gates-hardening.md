# qa-tdd run: MVP gates hardening red tests (HARD-1..20)

Start commit 297217b6. Wrote tests/mvp-gates-hardening.test.mjs (21 node:test cases; gates and intake split-secret cases live in the one file) and registered it in tests/check.sh before the FIRSTRUN line. No file under tools/ changed. Run with NODE_PATH=/opt/node-tools/node_modules and PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers (real chromium). 1 run before the build: 8 passed, 12 failed, 1 skipped (HARD-12 manual stub). tests/mvp-gates.test.mjs (68) and tests/mvp-intake.test.mjs (90) still green.

Red, each for the stated reason: HARD-2 real-path console.error gives "the page did not load cleanly", not "the page logged 1 error(s)"; HARD-7, 8, 9 the setsid sleeper survives timeout and normal exit; HARD-10 children get no MVP_GATES_RUN (saw undefined); HARD-11 the sweep does not read MVP_GATES_PROC; HARD-13..16 and 18 gates and intake both let split secrets through (each tool judged separately); HARD-17 dist splits not caught.
Already passing (lock-ins, expected): HARD-1 (real path pass works here), HARD-3, HARD-4/4b, HARD-5, HARD-6, HARD-19 (no new false positives), HARD-20 (single-line results, 4 MB clean file). HARD-12 is manual (skipped stub).
Not covered: Windows/macOS, hard-linked grandchildren, a 3-way concurrent run, CI=true branch of HARD-4 run live (only the assertion is written), real chromium on a machine without NODE_PATH. HARD-9 true concurrency is one pair only. Boundaries: --runs not re-tested (existing GATES-3).

tool: agent-memory | ok | searched secret split gates (earlier QA-R8 sandbox, QA-R9 intake, eval QA-R14 name the same single-line gap)
tool: agent-guard | ok | kill qa-tdd (exit 0)
tool: agent-guard | failed | only-tests --base 297217b6 trips on docs/product/SPEC-MVP-GATES-HARDENING.md and docs/runs/2026-12-01-staff-pm.md, both untracked files from staff-pm, not mine; my changes are tests/mvp-gates-hardening.test.mjs, tests/check.sh and this log
tool: check-qa-report | ok | node tools/check-qa-report.mjs

QA-R1 | P2 | SPEC HARD-13 | spec says intake refuses a split secret with exit 2, but intake's contract (INTAKE-14, secret is exit 1) says 1; tests pin 1, staff-pm to confirm | tests/mvp-gates-hardening.test.mjs HARD-13
QA-R2 | P2 | SPEC HARD-11 | no way to inject an unreadable /proc is specified; tests pin env MVP_GATES_PROC=<dir> replacing /proc for the sweep | tests/mvp-gates-hardening.test.mjs HARD-11
QA-R3 | P2 | SPEC HARD-20 | "existing per-file budget" is not a number anywhere in the tool; pinned as 10 s for the whole run on a 4 MB clean file | tests/mvp-gates-hardening.test.mjs HARD-20
QA-R4 | P1 | tools/mvp-gates.mjs web-load | real path returns ok:false with errors and the tool reports "did not load cleanly", so the "logged N error(s)" message is unreachable on the real path; tests pass the status but the reason a user reads is wrong | tests/mvp-gates-hardening.test.mjs HARD-2
QA-R5 | P1 | tools/mvp-gates.mjs, mvp-intake.mjs | split secrets pass both scans today (write path: a refused idea would be stored with the secret in INTAKE.json) | tests/mvp-gates-hardening.test.mjs HARD-13..18
QA-R6 | P2 | SPEC HARD-5 | the "unset gives pass" half depends on chromium in the default cache; here chromium lives only via PLAYWRIGHT_BROWSERS_PATH, so the test uses the caller's own env for the pass half | tests/mvp-gates-hardening.test.mjs HARD-5
QA-R7 | P2 | tools/mvp-sandbox.mjs, mvp-eval.mjs | same single-line SECRET_LINE gap, out of scope (spec follow-up) | none

## Post-build green 3x (engineer's tools/mvp-gates.mjs and tools/mvp-intake.mjs)

Env: NODE_PATH=/opt/node-tools/node_modules PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers. No tool or test edited. All runs identical, no flake.
suite: mvp-gates-hardening | node --test tests/mvp-gates-hardening.test.mjs | 20/0 20/0 20/0
suite: mvp-gates | node --test tests/mvp-gates.test.mjs | 68/0 68/0 68/0
suite: mvp-intake | node --test tests/mvp-intake.test.mjs | 90/0 90/0 90/0
suite: first-run-fixes | node --test tests/first-run-fixes.test.mjs | 34/0 34/0 34/0
suite: run-receipt | node --test tests/run-receipt.test.mjs | 58/0 58/0 58/0
suite: mvp-sandbox | node --test tests/mvp-sandbox.test.mjs | 86/0 86/0 86/0
suite: mvp-eval | node --test tests/mvp-eval.test.mjs | 50/0 50/0 50/0
tests/check.sh once: 1018 passed, 0 failed.
Orphans: process list before and after the runs shows only the harness shell (pid 106); no sleep, node or chromium left over. The earlier red HARD-7/8/9 orphan cases now pass.
Note: hardening shows 20 passed (21 cases, HARD-12 is the manual skipped stub). mvp-gates is slow (about 200 s per run); hardening about 95 s.
The earlier red findings QA-R4 and QA-R5 are now fixed by the build (HARD-2, HARD-13..18 green). QA-R1..3, QA-R6, QA-R7 remain open as P2 spec/follow-up items.

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: post-build run of HARD-1..20 and six related suites 3x each, plus tests/check.sh
tool: agent-guard | ok | kill qa-tdd (exit 0)
tool: agent-memory | ok | searched mvp-gates flaky
tool: check-qa-report | ok | node tools/check-qa-report.mjs
verdict: green
findings: 5
p0: 0
artifact: tests/mvp-gates-hardening.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
