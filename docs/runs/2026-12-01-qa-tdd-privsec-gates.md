# qa-tdd 2026-12-01: privacy review PS-R1..R7 failing tests (HARD-22..38)

Start commit bbf3bd50a81c9028343a694d599150e63234a523. Pre-build run: tests/mvp-gates-privsec.test.mjs (24 tests, 19 red, 5 green guards/controls) registered in tests/check.sh. tools/ untouched.

QA-R1 | P1 | tools/mvp-gates.mjs scanFile url-password, jwt; tools/mvp-eval.mjs checkNoSecret; tools/secret-patterns.mjs jwt | quadratic regexes: 2 MB of a, 2.1 MB of eyJ hang the gate past the 15 s timeout; eval plan on a 900 KB line hangs; shared jwt pattern 19.5 s on 210 KB | tests/mvp-gates-privsec.test.mjs HARD-22, 23, 22b, 22e, 22f
QA-R2 | P1 | tools/mvp-gates.mjs gateSecrets | a long line must not hide a later real secret (fix by line cap would fail open): blob then token/url password/jwt must still fail | tests/mvp-gates-privsec.test.mjs HARD-22c, 22g
QA-R3 | P1 | tools/mvp-gates.mjs scanTree path detail | token-named file or folder (ghp_, AKIA...) printed in detail, stdout and --out; C1/bidi/U+2028 and `; (` pass through; 200-char path not capped | tests/mvp-gates-privsec.test.mjs HARD-25, 26, 27, 27b, 28
QA-R4 | P2 | tools/mvp-gates.mjs sweep | entry `0` or `00` makes kill(0) SIGKILL the tool's whole process group; the tool's parent pid is killed; FIFO environ hangs; symlinked environ followed; seam trusts any dir (app-writable, group/world-writable) | tests/mvp-gates-privsec.test.mjs HARD-29, 30, 31, 31b, 31c
QA-R5 | P2 | tools/mvp-gates.mjs startDistServer | no Host check: evil.example and 127.0.0.1.evil.example get 200 | tests/mvp-gates-privsec.test.mjs HARD-34
QA-R6 | P2 | tests/mvp-gates-privsec.test.mjs HARD-24 | review's 4 MB alternating-line case measured 4.5 s here, under the 5 s budget, so it was not a stable red; raised to 8 MB of 512-char lines (8 s today). The review's number for join-pair cost is lower than stated | none
QA-R7 | P2 | tests/mvp-gates-privsec.test.mjs | test bug found while writing: a killed child of a blocked (spawnSync) test process stays a zombie, so kill(pid,0) said alive and the HARD-30c control failed; alive() now treats a zombie as gone | none
QA-R8 | P2 | docs/reviews/2026-12-01-privacy-security-mvp-gates.md | untracked in this branch; agent-guard only-tests trips on it (not a test file). Needs committing with the PR or excluding | none
QA-R9 | P2 | spec gap | HARD-31's pid > 4194304 and pid 1 cases are not observable or safe to test (kill fails harmlessly; pid 1 would be init as root), so only 0/00 and the tool's parent are tested; HARD-37 loopback-address-in-output, HARD-32/33/35/36 skipped as scheduled | none

Pinned where the review is silent: 5 s budget; 80-char path cap and 8 KB detail cap; valid MVP_GATES_PROC = outside app, owned by us, not group/world-writable; a Host other than exactly 127.0.0.1:<port> gets a 4xx (localhost:<port> not tested).


## Post-build update (engineer's privacy fixes landed in tools/)

Three tests failed for test-side reasons; each verified before changing, none weakened:
QA-R10 | P2 | tests/mvp-gates-privsec.test.mjs HARD-27 | test bug: BAD_CHARS included \n, but pretty-printed --json legitimately contains newlines (the tool was right). \n now excluded; \r, \t and every other control, C1 and bidi stay banned | none
QA-R11 | P2 | tests/mvp-gates-privsec.test.mjs HARD-29 | test bug: the bystander `sleep 120 &` inherited the stdout pipe, so `close` never fired and the 30 s guard SIGKILLed the group, which looked like the tool killing it. Bystander stdio now /dev/null; the assertions (tool not signalled, exit 0, bystander alive) are unchanged | none
QA-R12 | P2 | tests/mvp-gates-privsec.test.mjs HARD-25 dist half | test bug: the fake token sat literally in package.json scripts, which the tool correctly flags (2 entries, not 1). The token-bearing build script now lives in the side dir, package.json only holds `node <path>` | none

Green 3x with qa-run3 (NODE_PATH=/opt/node-tools/node_modules, PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers): all 12 suites. No orphan sleep/node/http-server/chrome processes or listening ports after. only-tests guard trips on engineer's tools/ edits and the review doc (expected post-build; I edited only tests/mvp-gates-privsec.test.mjs and this log). tools/ untouched by me.

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for privacy review PS-R1, R2, R3, R6 (HARD-22..31, 34) plus the HARD-38 guard
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | failed | only-tests trips on engineer tools/ edits and the review doc, not on anything qa-tdd wrote
tool: agent-memory | ok | checked secret regex path, prior findings are mvp-gates hardening and split secrets
tool: log-agent-run | ok | qa-tdd
tool: qa-run3 | ok | 12 suites x3 green
verdict: green
findings: 12
p0: 0
artifact: tests/mvp-gates-privsec.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
