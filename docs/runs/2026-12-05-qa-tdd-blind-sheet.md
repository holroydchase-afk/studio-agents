# qa-tdd run: blind-sheet failing tests (BLS-1..21)

Pre-build run (red first), spec `docs/product/SPEC-BLIND-SHEET.md`. New `tests/blind-sheet.test.mjs`: 83 tests, 0 pass, 81 fail, 2 todo (BLS-22 and BLS-23, manual). 80 fail with `tools/blind-sheet.mjs must exist (BLS-1..21)`; the BLS-21 wiring test fails on the missing README row (check.sh line now present, manifest ignore line missing). Registered in `tests/check.sh` after SLINT-2. Runs: 3x identical failing set (same md5 of failing names), no flake. The test PNG writer and reader were round-tripped on RGB and RGBA with filters 0 to 4 and the 5-filter cycle before relying on them. Fixtures: every PNG generated with node:zlib into a temp dir, no binary committed, no secret-shaped text.

Covered: BLS-1..21 as written, plus boundaries. Diff threshold 8 and 9 both signs, alpha on white (zero alpha, half alpha), different dimensions, 19, 20 and 1 changed pixels, the largest-screen rule; all five filters on color types 2 and 6; 16-bit, palette and interlaced refusals; missing key, bad JSON key, one-sided packet, ungraded packet, empty grades list, --n 0 / negative / 1.5 / abc / empty / NaN, empty, blank and missing seed, no args and unknown command, corrupt and truncated PNG skipped, all-corrupt exit 2; determinism across out dirs and packet order, seeds a vs b; strata 6/2, 8/0, 7/1, 3/5, N 4 and N 20, fewer than N; verdict majority table; crop 34..76 by 44..86, edge clamp, union of two blocks; blindness both directions (arm names absent from sheet and sample, present in score.json); left X and right Y by decoding the embedded images; page behaviour (save once, reload, repeat tap, foreign sheet id ignored, fallback line XTY, throwing adapter, working adapter hides fallback, unmarked dot) in node:vm; picks from records, line, stdin, bad id, bad value, index past the sheet; kappa 0.6364, undefined, 0, -1, parity with kappaOf; offline (source scan plus thrower preload with marker); 110 packets of 3 screens at 390x844 under 20 s (46 auto-tie, 10 held back).
Not covered: time zones (not applicable), 25% tie share at exact .5 roundings (N 2, 6, 10: spec ambiguous), a real browser (BLS-22), real packets (BLS-23), a packet in grades.json but not on disk, a packet missing from key.json at build.

Memory: `agent-memory --agent qa-tdd blind sheet png` found only unrelated blind-receipt findings (QA-R2 mvp-eval, QA-R4 runbook, ledger-provider QA-R1); none covers this tool.

QA-R1 | P1 | spec, picks and score commands | the spec's `picks --sheet-id ID --from FILE|-` has no way to find sample.json or choose an output, and `score` has no input for the auto-tie and held-back counts it must report (BLS-19); tests pin `--sample`, `--out` and `score --report` | tests/blind-sheet.test.mjs
QA-R2 | P1 | spec BLS-11 vs BLS-15 | BLS-11 says sample.json holds no packet folder names, but `picks` unblinds from sample.json order and the sample "lists ids shown"; tests pin packet ids in sample.json (never in sheet.html) and no paths or arm names | tests/blind-sheet.test.mjs
QA-R3 | P2 | spec BLS-4 vs BLS-5 | an unsupported PNG is "exit 2" in BLS-4 but "one unreadable packet is skipped" in BLS-5; tests pin skip when others build and exit 2 when no packet is readable | tests/blind-sheet.test.mjs
QA-R4 | P2 | spec Sample | silent on zero eligible packets (all auto-tie or held back) and on the 25% tie share when N times 0.25 ends in .5 (N 2, 6, 10); the zero-eligible test only requires report.json and no rendered held-back image | tests/blind-sheet.test.mjs
QA-R5 | P2 | BLS-13 and BLS-14 | the spec gives no page hook, so the tests pin window.blindSheetDb and window.__blindSheet and run the script in node:vm with a stub document; real-browser behaviour is only BLS-22 (manual) | tests/blind-sheet.test.mjs
QA-R6 | P2 | spec Inputs | silent on a packet in grades.json or key.json that is not on disk, and on a packet on disk missing from key.json (key is read only at score); untested | none

## Post-build (Dec 5): BLS-9 fixture fix and green 3x

Engineer reported one failing test, BLS-9 "two separate diff blocks". Verified against the spec: SPEC-BLIND-SHEET.md holds back fractions above 0 and under 0.002, and the test changed two 5x5 blocks = 50 of 40000 pixels = 0.00125, so no sample was written. The spec's own Test note agrees. Test bug, not a product bug. Fixed the fixture only (no product file touched): two 10x10 blocks at (20,20) and (150,160) = 200 of 40000 = 0.005, expected crop now x 4..176, y 4..186 (union x 20..160, y 20..170 plus 16 px, clamped). Same intent: union of two separate blocks plus padding.

Runs after the fix: `node --test tests/blind-sheet.test.mjs` 83 tests, 81 pass, 0 fail, 2 todo (BLS-22 and BLS-23 manual stubs, not run), identical 3x. `bash tests/check.sh` 1083 passed, 0 failed, 3x (runs 1 and 2 in one batch; run 3 was cut off by the background time limit and re-run alone, same result). The engineer's one check.sh fail was the BLS-9 test through the new check.sh line; no other check fails, so SYNC-1 does not fail in this tree (not compared against a fresh origin/main checkout). No flake.

Not covered: real browser (BLS-22), real packets (BLS-23), a packet in grades.json or key.json not on disk, 25% tie share at exact .5 roundings is now decided by the spec's QA-R4 build decision (round half up) and only the tool's own tests cover it. Post-build attack tests beyond the engineer's diff were not written this run (scope was the fixture fix and the 3x runs).

QA-R7 | P2 | tests/blind-sheet.test.mjs BLS-9 union-box test | test bug: the fixture changed 0.00125 of the image, under the 0.002 hold-back, so the tool correctly wrote no sample; fixed with larger blocks (qa-tdd, no product change) | tests/blind-sheet.test.mjs

```agentrun
date: 2026-12-05
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for tools/blind-sheet.mjs (BLS-1..21)
tool: Bash | ok | ran blind-sheet tests 3x and tests/check.sh 3x after the fixture fix
tool: agent-memory | ok | checked past findings on blind sheet and png, none cover this tool
tool: agent-guard | ok | kill qa-tdd passed at start (start commit 6b9d287, both runs); only-tests not run post-build because the tree carries the engineer's uncommitted product files, nothing committed
verdict: green
findings: 7
p0: 0
artifact: tests/blind-sheet.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
