# qa-tdd run: gates P2s (GP2-1..9), red only

Start commit c3226997. Added tests/mvp-gates-p2.test.mjs (9 tests) and docs/product/SPEC-GATES-P2.md. No file under tools/ touched.
Env: NODE_PATH=/usr/local/lib/node_modules_global PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers. 1 run before the build: 7 failed, 1 passed (GP2-7), 1 manual skipped (GP2-9). No leftover sleep or chromium processes, no leftover temp dirs.
Red for the right reason: GP2-1 the sweep SIGKILLed a bystander whose environ lacked the token on re-read; GP2-2 served body was the swapped page; GP2-3 both gates passed a swapped dist; GP2-4 and GP2-6 detail had no sha256; GP2-5 no copy under TMPDIR; GP2-8 chromium was seen carrying the canary.
Not covered: boundaries (no number or date inputs), Windows and macOS, a loader tampering with the copy (no seam), 3x green (pre-build).

tool: agent-guard | ok | kill qa-tdd (exit 0)
tool: agent-memory | ok | searched gates pid canary (nothing on these three P2s)
tool: agent-guard | failed | only-tests trips on docs/product/SPEC-GATES-P2.md, which the caller asked for; no tools/ file changed

QA-R1 | P2 | tools/mvp-gates.mjs sweep | no re-check of the pid before SIGKILL | tests/mvp-gates-p2.test.mjs GP2-1
QA-R2 | P2 | tools/mvp-gates.mjs gateWebLoad and playwrightLoader | dist served live, no hash; chromium launched with the full parent env | tests/mvp-gates-p2.test.mjs GP2-2..6, GP2-8
QA-R3 | P2 | tools/mvp-gates.mjs runLoader | the loader child gets the real HOME, so token files under ~/.config or ~/.npmrc are readable by it and its browser; a scratch HOME conflicts with HARD-6 so it needs a product call | none
QA-R4 | P2 | tools/mvp-gates.mjs runChild killAll | process.kill(-child.pid) after the child exited could hit a reused process group; no black-box seam | none (GP2-9 manual)
QA-R5 | P2 | SPEC GP2 | spec silent on the hash algorithm, the copy location and privacy-secrets failing on a changed dist; tests pin them | tests/mvp-gates-p2.test.mjs GP2-3..5
QA-R6 | P2 | GP2-7 | the canary already does not reach gate children (scrub is built); the test is a regression guard, not red. The real hole is chromium (GP2-8) | tests/mvp-gates-p2.test.mjs GP2-7

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for the three gates P2s (GP2-1..9)
tool: agent-guard | ok | kill qa-tdd (exit 0)
tool: agent-memory | ok | searched gates pid canary
verdict: red
findings: 6
p0: 0
artifact: tests/mvp-gates-p2.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
