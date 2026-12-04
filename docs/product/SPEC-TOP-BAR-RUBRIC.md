# Spec: the top-bar rubric (W1)

Code: `TBR`. Status: draft for the baseline run. Part of `docs/mvp-top-bar-plan.md`. Chase, Dec 1: staff PMs and engineers at Google, Apple, Anthropic and Figma should be impressed.

Rubric version: 1.0

## Why this exists
Past graders and agents ran mostly on Hearth, which had Easy view baked in (bigger controls, 17 pt text, grandparent wording), so they rewarded size over polish. Nine in ten MVP-o-matic products are for mainstream consumers. This rubric is the one bar every grader, review round and A/B shares. It is frozen before any scoring and changes only with a version bump and a note in `docs/eval-findings.md`.

## Two readers
- **Reader A, staff PM** (about 35, shipped consumer products, has seen the best apps daily). Holds a phone. Decides in 60 seconds whether people with taste made this. Cares about first impression, clarity of the story, restraint, states that never look broken.
- **Reader B, staff engineer** (Google, Apple, Anthropic or Figma). Spends 20 minutes in the repo and one run of the pipeline. Cares about contracts, tests, reproducibility, boundaries, honest limits, and whether the design system is enforced by tooling rather than by hope.

## Lanes, scored 1 to 10 each (anchors are fixed)
| Lane | Reader | 2 (amateur) | 5 (competent) | 8 (top bar) | 10 |
|---|---|---|---|---|---|
| Visual design | A | Default look, inconsistent spacing and type | Consistent but generic | Clear hierarchy, restrained palette, real type scale, dark mode correct, would pass as a shipped consumer app | Distinct, delightful, nothing to fix |
| Interaction and states | A | Blank or broken screens on empty, loading, error | States exist but plain | Every state designed, motion purposeful, no dead ends, partial results explained | Feels inevitable |
| Story of the run and product judgment | A | A result with no explanation; scope is whatever the model produced | Log of steps; scope is complete but unfocused | Timeline of stages, what was cut and why, receipts, screenshots, honest partial state; the MVP is one sharp job done well, with a visible point of view on what it refuses to build | Reads like a product launch note |
| Accessibility (mainstream) | A and B | Fails WCAG 2.2 AA basics | Mostly AA | AA met and checked by tooling; targets and contrast to the verified standards; text scales; labels present | Exceeds, with real-device checks |
| Architecture and contracts | B | Loose scripts, implicit formats | Modules with some tests | Typed contracts at stage boundaries, swappable runner, ADRs, one-command local run | Easy to extend by a stranger |
| Test and CI rigor | B | Few or no tests | Tests exist | Test-first receipts, suites 3x, gates in CI, no flaky tests, pinned reproducible builds | Mutation or property tests where it counts |
| Honesty and scale | A and B | Claims unbacked | Some limits stated | Every claim links to a log or score; limits up front; queue, sandbox, least privilege, cost per stage | Independent reproduction possible |

Bar for "top": on the 4 held-out ideas (scored once), at least 3 score 8 or more in every lane. The 2 dev ideas are reported, never counted. Absolute lane scores decide the bar; pairwise votes are used only for A/B comparisons and Chase's calibration marks. Each lane's score is the median of 3 grader runs, reported with min and max. Anchors for 2, 5 and 8 are fixed text; 10 is aspirational and never required.

## Rules that stop the old bias (TBR-R)
- TBR-R1: No credit for larger-than-standard controls or text. Targets and text are checked against the verified standards (WCAG 2.2, Apple HIG, Material 3, as recorded in Building Blocks `docs/design/standards.md`); meeting the standard is full marks, exceeding it earns nothing.
- TBR-R2: Elder-oriented wording or layout earns nothing in the base kit. Easy view is a separate opt-in layer scored only on Hearth.
- TBR-R3: Graders see screenshots (light, dark, large text) and the repo, never the author's description or the arm label; run receipts are stripped and shown only to Reader B lanes.
- TBR-R4: Three independent votes per pair, order shuffled, majority reported with the split.
- TBR-R5: the daily taste sheet (Yes / Not yet per screen) replaces the 20 blind pairs as the calibration key (Chase, Dec 2, intake #229); the old 20-pair bar is retired. Agreement gate: pending: taste-sheet agreement, threshold to be set once there are enough marks. Until then the claim is "model-graded" only. The calibration set is locked and never trained on.
- TBR-R6: A number is only quoted with its n, arm, grader model and rubric version.
- TBR-R7: The grader model is pinned in config and is never the same family as the generator it grades in that comparison. The grader's own noise is measured first: one fixed input scored 5 times, spread per lane at most 1 point, or the prompt is revised.
- TBR-R8: the "16 of 20" claim is retired. Agreement is reported with its 95 percent interval and the pending gate (pending: taste-sheet agreement, threshold to be set once there are enough marks); never "proven", "calibrated" or "top bar". The grader family is recorded on every score.
- TBR-R9: Baseline targets are pinned by commit SHA; a moved target is a new baseline.
- TBR-R10 (objective floor): where a tool can check a lane, the tool result caps the grader. Accessibility: any axe-style violation at serious or critical, or a contrast or target failure against the verified standards, caps the lane at 5. Test and CI rigor: a red or flaky suite in 3 runs caps it at 5. Architecture: a stage boundary without a schema validation caps it at 5. Lint count of off-token values above 0 caps visual design at 5. Caps are reported beside the raw grader score.
- TBR-R11 (sealed set): the held-out ideas are chosen and hashed (idea text, hash committed) before the dry run and before any fix round, by someone who has not seen the scores. Held-out scores are read once. Fixing after reading them spends the set: a new sealed set (v2) is drawn for the final claim, and the spent set is reported as development.
- TBR-R12 (grader independence in practice): Claude-generated output is graded by a non-Claude grader or by a mixed panel where each member is outside the generator's family; open-weight arms are graded by a Claude grader. Which family graded which arm is part of every score record (TBR-R6).
- TBR-R13: the hero app is chosen before the A/B by written criteria (mainstream consumer, 3 screens or fewer, no account, visual, a clear single job), not picked from the best-looking output; the gallery of all run outputs, including the weakest, sits beside it with scores.

## Baseline run (first use)
Freeze this file as rubric v1.0 first. Score the existing first-run output (Pantry check), the front-door demo, and the Building Blocks Storybook against the lanes. Record in `docs/evals/mvp-top-bar/baseline-01.md` with the receipts. This replaces Chase's "2 to 4" estimate with a measured number, and every later round compares to it.

## Acceptance (auto)
- TBR-1: the rubric file parses: seven lanes, each with anchors for 2, 5 and 8, and rules TBR-R1 to TBR-R13.
- TBR-2: a grader prompt builder takes the rubric plus two screenshot sets and returns a prompt that contains no arm label, no author text and none of the banned criteria (TBR-R1, R2).
- TBR-3: a score record has n, arm, grader model, rubric version and the vote split, or the tool refuses to write it.
- TBR-4: running the builder twice on the same input yields identical prompts (so a cycle is reproducible).
- TBR-5: given any agree/total, the report says "N of M", shows the interval, the claim "model-graded" and the pending gate line, and refuses "top bar", "calibrated" and "consistent with" (the old 16-of-20 pass is retired).
- TBR-6: given a grader model whose family equals the arm's generator family, then the tool refuses to score.
- TBR-7: given five scorings of one fixed input with a lane spread of 2, then the noise check fails and names the lane.
- TBR-8: given a baseline target with a moved commit SHA, then the record is rejected as a new baseline.
- TBR-9 (manual): 3 outside reviewers give the 60-second and 20-minute reads on the hero app; notes are filed beside the scores and disagreements are listed.
- TBR-10: given an app whose web export has one serious axe violation and a grader score of 8 for accessibility, then the reported lane score is 5 with the raw 8 shown.
- TBR-11: given a held-out idea whose hash differs from the one committed before the dry run, then the record is rejected; given held-out scores read before a fix round, then the tool marks that set as spent and refuses to count it toward the claim.
- TBR-12: given Claude output and a Claude grader in the same record, then the tool refuses to score (extends TBR-6 to the family list in config).

## CLI contract (`tools/top-bar-grade.mjs`, built to this; tests in `tests/top-bar-grade.test.mjs`)
Plain Node, zero dependencies (only `node:` imports), no network. Exit codes: 0 ok; 1 a verdict that says no (noise fails, family clash, moved SHA, spent set, hash mismatch); 2 bad or missing input, with one line on stderr and never a stack. Verdict words go on stdout. A refused write creates or changes no file. Author text, receipts and file contents never appear on stderr.

| Command | Does |
|---|---|
| `parse --rubric FILE [--json]` | Parses this file: `version` from the `Rubric version: X.Y` line, seven lanes in table order (name, reader A / B / A and B, anchors 2, 5, 8; the 10 column optional), rules `TBR-R1..R13`. Refuses fewer or more than seven lanes, a lane without anchor 2, 5 or 8 (names the lane), no rules, or no version line. |
| `prompt --rubric FILE --set-a DIR --set-b DIR [--lane NAME] [--seed S]` | Deterministic prompt: all lanes with anchors (or one lane), the two sets shown only as "Set A" and "Set B" with their shot modes. No arm label, author text, directory name, path, timestamp or banned criterion (grandparent, elder*, easy view, larger-than-standard, bigger controls; also stripped from rubric text). Receipts only for lanes whose reader includes B. Same input and seed give identical bytes; the default seed is fixed. |
| `record --rubric FILE --in FILE --out FILE [--families FILE]` | Validates and writes a score record; see schema. |
| `check-family --grader M --generator M [--families FILE]` | Exit 0 if the families differ, 1 if equal, 2 if either is unknown. |
| `noise --in FILE` | Input `{runs:[{lane: score} x5]}`. Per-lane spread (max minus min) of at most 1 passes; any lane above 1 is a stdout line with the lane name and `fail`; exit 1. Not exactly 5 runs, a missing lane or a score that is not an integer 1 to 10: exit 2. |
| `median --in FILE` | Input `{lane: [a,b,c]}`; prints JSON `{lane:{median,min,max}}`. Exactly 3 integers 1 to 10 per lane. |
| `agreement --agree N --total N [--json]` | Prints "N of M", the 95 percent interval (binomial, Wilson or Clopper-Pearson), the claim "model-graded" and "Agreement gate: pending: taste-sheet agreement, threshold to be set once there are enough marks." The old 80 percent line is retired. Never "proven", and never "top bar" or "calibrated". JSON: `{agree,total,low,high,claim,gate}`, low and high as fractions. |
| `check-baseline --pins FILE --target NAME --sha SHA` | `pins` is `{target: sha}`. Same SHA (40 hex, case-insensitive): exit 0. Moved: exit 1, "new baseline" and the target named. Unpinned target or bad SHA: exit 2. |
| `cap --in FILE` | TBR-R10. Input `{raw:{lane:score}, checks:{accessibility:{axe:[{impact}], contrast_failures, target_failures}, tests:{runs:["pass"|"fail" x3]}, architecture:{boundaries_without_schema}, lint:{off_token_count}}}`. Prints JSON `{lanes:{lane:{raw, reported, capped, reasons:[]}}}`. Caps at 5 (never raises a score): Accessibility on a serious or critical axe impact, a contrast failure or a target failure; Test and CI rigor on any failing run or runs that differ; Architecture and contracts on a boundary without schema validation; Visual design on an off-token count above 0. |
| `seal --ideas FILE --out FILE` | `ideas` is `{id: text}`; writes `{id: sha256 hex of the UTF-8 text}`. |
| `check-sealed --sealed FILE --ideas FILE` | Each idea must hash to its sealed value and every sealed id must be present; a mismatch or unknown id exits 1 naming the id ("rejected"). |
| `read-held-out --state FILE --set NAME` | Held-out scores are read once: the first read exits 0 and notes the read in the state file; a second read, or a read of a spent set, exits 1. |
| `fix-round --state FILE --set NAME` | A fix round after a read marks the set spent. |
| `count-claim --state FILE --set NAME` | Exit 1 with "spent" if the set is spent (it is reported as development); exit 0 otherwise. |

**Set dir.** `manifest.json` `{arm, author_text, receipt, shots:[{file, mode}]}` plus the image files. A dir without `manifest.json` is exit 2.

**Record schema (JSON).** `{n, arm, generator_model, rubric_version, votes, scores}` plus exactly one of `grader_model` (string) or `grader_models` (non-empty array, a mixed panel). `n` an integer of at least 1; `arm`, models and `rubric_version` non-blank strings; `votes` is three votes as `"3-0"`, `"2-1"`, `"1-2"` or `"0-3"`; `scores` has all seven lanes as integers 1 to 10 and no other key. `rubric_version` must equal the version in `--rubric` (a mismatch is exit 2 naming `rubric_version`). Every grader (each panel member) must be outside the generator's family (TBR-R7, R12), else exit 1 naming the family. The written record adds `generator_family` and `grader_families`.

**Family table.** The vendor prefix of the model name, case and a `vendor/` prefix ignored: claude (also anthropic/claude), gpt, qwen, llama (also meta-llama/), gemini, mistral. `--families FILE` replaces it with `{family: [prefix, ...]}`. An unknown model is exit 2, never guessed.
