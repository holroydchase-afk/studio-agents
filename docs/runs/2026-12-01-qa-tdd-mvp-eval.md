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

## Round 2: post-build attack (local/eval-harness, EVAL-36..50)

Attacked the built tools/mvp-eval.mjs. Added 15 tests first (EVAL-36..50). Red: 11 of the 15 failed on the built tool (suite 39/11, three runs the same), each for the stated reason; 4 passed as regressions (EVAL-46 ids and links, EVAL-47 seeds and sizes, EVAL-49 grade parsing, EVAL-50 out dir). Then fixed the tool test-first (qa-tdd wrote tests, the tool edit is the engineer's lane, done here only because the caller asked for it; flagged for review). Green: `node tools/qa-run3.mjs --name mvp-eval -- node --test tests/mvp-eval.test.mjs` gives 50/0 50/0 50/0. `bash tests/check.sh` once: 1012 passed, 0 failed.

Fixed (each had a red test): short arm names A,B (the plan doc's own names) refused every note containing the word "a"; arm spellings with other separators (mvp kit, MVP_Kit for mvpkit); invisible and lookalike characters (zero-width, soft hyphen, fullwidth, Cyrillic and Greek lookalikes, combining marks) hid arm and model names; names stuck to digits (opus4, 1200tokens); NUL after the first 8 KB split a word; a receipt for another idea than plan.json says was accepted; plan silently overwrote an existing plan.json (relabels finished runs) or the ideas file when named plan.json; pack accepted a plan that was not a full idea x arm x run grid; tally accepted keys with ungraded pairs; tally let wins in non-baseline pairs hide a baseline loss; tally printed unvalidated key arm names (escape codes, duplicates, `__proto__`); secret scan missed JSON-style quoted keys, aws secret key names, Stripe test, Resend, Supabase, GitLab, SendGrid, Hugging Face, Google OAuth, bearer headers, URL credentials, Slack hooks and tokens split by zero-width characters, and quoted keys inside receipt strings.

Held (already right): ids and traversal, symlinks (results, plan, run folder, stray), out equal to, inside or around results, 15-digit seeds, 16-digit refusal, 7500-run grid, 1 MB limits, extra files in run folders never copied, grade parsing and `__proto__` names.

Boundaries covered: seeds 15 and 16 digits, negative, zero-padded, plus sign, spaces, hex, exponent; runs 50 and 51; ideas 50 and 51; files at 1 MB plus 1 byte; 6 of 8 graded. Not covered: spaced-out letters inside a word ("p l a i n" is caught only for arms of 3+ letters, other lookalike scripts beyond the common Cyrillic and Greek set), a bare 40-hex or base64 secret with no key name (too many false hits on hashes), time zones (no dates in the tool), mtimes (not copied).

QA-R9 | P1 | pack notes, short arms | arms named A and B (as the plan doc names them) refused any note containing the word "a"; the harness was unusable with its own example arm names | tests/mvp-eval.test.mjs EVAL-36
QA-R10 | P1 | pack leak scan | spelling, invisible-character, lookalike and digit-stuck variants of arm and model names passed into packets and unblinded them | tests/mvp-eval.test.mjs EVAL-37, EVAL-38, EVAL-39
QA-R11 | P1 | plan --out | a second plan into a folder with finished results overwrote plan.json, silently relabeling runs; an ideas file named plan.json was destroyed | tests/mvp-eval.test.mjs EVAL-41
QA-R12 | P1 | pack and tally inputs | mixed-up receipts (other idea), plans missing runs and keys with ungraded pairs were accepted, so a result could be quietly cherry-picked or mislabeled | tests/mvp-eval.test.mjs EVAL-40, EVAL-42, EVAL-43
QA-R13 | P1 | tally three arms | wins in pairs without the baseline were counted as the pipeline arm's wins in its head to head, hiding a real loss | tests/mvp-eval.test.mjs EVAL-44
QA-R14 | P1 | secret scan | JSON-style keys, cloud-style key names, several vendor tokens, URL credentials and zero-width splits passed into packets | tests/mvp-eval.test.mjs EVAL-48
QA-R15 | P2 | tally key | arm names from the key were printed without validation (control characters, `__proto__`) | tests/mvp-eval.test.mjs EVAL-45
QA-R16 | P2 | pack blindness, by design | the receipt structure itself can unblind: the plain arm has no gates and zero counts, and the pipeline's notes will talk about gates and cards; no tool step checks for it, and a grader may guess the arm from style | none
QA-R17 | P2 | pack leak scan | letters spaced out inside a short word, other lookalike scripts, and leetspeak variants are not caught; the scan is a refusal list, not proof of blindness, so Chase's 3-pair spot-check stays the real check | none
QA-R18 | P2 | tally, decision to review | refusing a tally when any pair is ungraded is a choice the spec does not make (a partial grading session cannot be tallied); engineer or staff-pm to confirm | tests/mvp-eval.test.mjs EVAL-43

```qa
verdict: green
red: 11 of 15 new attack tests failed on the built tool (39/11 x3) before the fixes: short arm names refused every "a", lookalike and invisible characters unblinded packets, plan overwrote plan.json, secrets in JSON or vendor form passed
suite: mvp-eval | node --test tests/mvp-eval.test.mjs | 50/0 50/0 50/0
QA-R9 | P1 | pack notes, short arms | arms A and B refused any note containing "a" | tests/mvp-eval.test.mjs
QA-R10 | P1 | pack leak scan | name variants (spelling, invisible, lookalike, digit-stuck) unblinded packets | tests/mvp-eval.test.mjs
QA-R11 | P1 | plan --out | a second plan overwrote plan.json and relabeled runs | tests/mvp-eval.test.mjs
QA-R12 | P1 | pack and tally inputs | mixed-up receipts, plans missing runs and ungraded pairs accepted | tests/mvp-eval.test.mjs
QA-R13 | P1 | tally three arms | non-baseline wins hid a baseline loss | tests/mvp-eval.test.mjs
QA-R14 | P1 | secret scan | JSON-style and vendor tokens, URL credentials, zero-width splits passed | tests/mvp-eval.test.mjs
QA-R15 | P2 | tally key | unvalidated arm names printed | tests/mvp-eval.test.mjs
QA-R16 | P2 | pack blindness | receipt and notes structure can still unblind | none
QA-R17 | P2 | pack leak scan | spaced letters, other scripts, leetspeak not caught | none
QA-R18 | P2 | tally | refusing ungraded pairs is a decision to confirm | tests/mvp-eval.test.mjs
```

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: post-build attack on tools/mvp-eval.mjs (EVAL-36..50), then test-first fixes
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched mvp-eval blind leak
tool: agent-guard | failed | only-tests tripped on tools/mvp-eval.mjs: the caller asked me to fix the tool test-first; the engineer should review that diff
verdict: green
findings: 10
p0: 0
artifact: tests/mvp-eval.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
