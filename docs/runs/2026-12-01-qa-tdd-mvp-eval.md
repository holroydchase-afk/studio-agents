# qa-tdd run: mvp-eval red tests (EVAL-1..35)

Wrote tests/mvp-eval.test.mjs (35 node:test cases) for tools/mvp-eval.mjs (docs/mvp-o-matic-plan.md section 5): `plan`, `pack`, `tally`. Tool not built, as asked. Red: 35 of 35 fail, all because tools/mvp-eval.mjs does not exist (node exits 1 with module-not-found), the right reason. Three runs, same result: `node tools/qa-run3.mjs --name mvp-eval -- node --test tests/mvp-eval.test.mjs` gives 0/35 0/35 0/35. The green path is unverified: nothing exists to run the assertions against, so a test bug is possible; the engineer should report any assertion that looks wrong. Not wired into tests/check.sh (that would turn the whole check red); the engineer wires it with the build.

Boundaries covered: runs 0, -1, 1.5, text, empty, missing, and 1 (minimum); seed 0, text, 1.5, missing; arms 1, 2, 4, duplicates, empty, spaces, slash, case variants; zero graded pairs, exactly 5 and exactly 6 graded pairs. Not covered: very large runs or seed values, an upper cap on ideas, unicode slugs, time zones (not applicable), three-arm tally, a pair in the key that no grade covers.

Case and privacy coverage: arm names, model names and stage names are scanned in every case variant in packet paths and contents; fake secrets (built by concatenation) in an idea line and in notes.md; symlinked notes; out equal to input also through a symlink; results folder byte-identical after pack.

Assumptions the spec leaves open, pinned in the file header of the test:
- plan.json shape `{version, seed, arms, runs:[{id, idea, arm, run}]}`; packet layout `OUT/packets/<pair>/{X,Y}/{receipt.json,notes.md}`; key at `OUT/key.json` as `{version, arms, pairs:{<pair>:{X,Y}}}`, first arm is the baseline.
- tally treats the first arm in the key as the baseline and every other arm as the pipeline.

QA-R1 | P1 | docs/mvp-o-matic-plan.md section 5, pack | the brief gives pack only --results and --seed, so it cannot learn which arm made each id; tests assume RESULTS/plan.json. If the engineer picks another source the arm mapping could be wrong silently | tests/mvp-eval.test.mjs EVAL-11, EVAL-12
QA-R2 | P1 | pack leak contract | the blind receipt only strips structured fields; notes.md is free text written by the run and can name the arm, model, tokens or a secret. Tests require refuse-or-scrub, never copy; spec is silent on which | tests/mvp-eval.test.mjs EVAL-13, EVAL-18, EVAL-19
QA-R3 | P1 | tally "no" cards | spec says "no" cards are counted separately but never says how a grade line marks one; tests assume the grade value `no`, excluded from N | tests/mvp-eval.test.mjs EVAL-25, EVAL-27
QA-R4 | P2 | tally "pipeline arm loses" | with three arms (B and C) the spec does not say what loses means (against A only, or in every pair) or what N is; tests cover two arms only | tests/mvp-eval.test.mjs EVAL-28
QA-R5 | P2 | pack pairing | with three arms the spec does not say whether packets are A-B, A-C only or also B-C; tests assert only that each packet pairs two different arms of one idea and run | tests/mvp-eval.test.mjs EVAL-16
QA-R6 | P2 | pack --out | spec says only "out dir must not equal inputs"; tests also require refusing a non-empty out folder, so a stale key cannot mix with new packets | tests/mvp-eval.test.mjs EVAL-22
QA-R7 | P2 | plan, N<6 rule | the plan allows --runs 1 with a single idea (2 pairs) so an eval can be planned that can never pass the N>=6 bar; the spec does not say whether plan should warn | none
QA-R8 | P2 | docs/mvp-o-matic-plan.md section 5 | plan says spot-check 3 pairs as the answer key but no command prepares or records that spot-check, and the Opus grader step has no tool | none

```qa
verdict: red
red: all 35 EVAL tests fail first because tools/mvp-eval.mjs does not exist (exit 1, module not found); tool deliberately not built
suite: mvp-eval | node --test tests/mvp-eval.test.mjs | 0/35 0/35 0/35
QA-R1 | P1 | pack input contract | pack cannot learn each id's arm from its stated inputs; tests assume RESULTS/plan.json | tests/mvp-eval.test.mjs
QA-R2 | P1 | pack notes.md | free-text notes can leak arm, model, tokens or a secret; tests require refuse-or-scrub | tests/mvp-eval.test.mjs
QA-R3 | P1 | tally no cards | spec does not say how a "no" card appears in grades; tests assume grade `no` outside N | tests/mvp-eval.test.mjs
QA-R4 | P2 | tally three arms | what "pipeline loses" and N mean with arms B and C is unspecified; two arms tested | tests/mvp-eval.test.mjs
QA-R5 | P2 | pack three arms | pair set (A-B, A-C, B-C) unspecified | tests/mvp-eval.test.mjs
QA-R6 | P2 | pack --out | non-empty out folder must be refused; spec silent | tests/mvp-eval.test.mjs
QA-R7 | P2 | plan | a plan that can never reach N>=6 is allowed silently | none
QA-R8 | P2 | plan section 5 | no tool or step for the 3-pair spot-check or the grader hand-off | none
```

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for tools/mvp-eval.mjs (EVAL-1..35), blind-scored eval harness
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched eval blind harness, no prior finding covers it
tool: agent-guard | ok | only-tests below
verdict: red
findings: 8
p0: 0
artifact: tests/mvp-eval.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
