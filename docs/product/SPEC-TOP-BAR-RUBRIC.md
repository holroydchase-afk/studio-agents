# Spec: the top-bar rubric (W1)

Code: `TBR`. Status: draft for the baseline run. Part of `docs/mvp-top-bar-plan.md`. Chase, Dec 1: staff PMs and engineers at Google, Apple, Anthropic and Figma should be impressed.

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
- TBR-R5: Chase marks 20 blind pairs as the answer key. Fewer than 20 marks means the claim is "model-graded" only. Agreement under 80 percent means the rubric is revised before any claim.
- TBR-R6: A number is only quoted with its n, arm, grader model and rubric version.
- TBR-R7: The grader model is pinned in config and is never the same family as the generator it grades in that comparison. The grader's own noise is measured first: one fixed input scored 5 times, spread per lane at most 1 point, or the prompt is revised.
- TBR-R8: 16 of 20 agreement is reported with its 95 percent interval and called "consistent with", never "proven".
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
- TBR-5: given 20 marks where 15 agree with the grader, then the report says 15 of 20, shows the interval and refuses the words "top bar" or "calibrated"; given 16 it says "consistent with".
- TBR-6: given a grader model whose family equals the arm's generator family, then the tool refuses to score.
- TBR-7: given five scorings of one fixed input with a lane spread of 2, then the noise check fails and names the lane.
- TBR-8: given a baseline target with a moved commit SHA, then the record is rejected as a new baseline.
- TBR-9 (manual): 3 outside reviewers give the 60-second and 20-minute reads on the hero app; notes are filed beside the scores and disagreements are listed.
- TBR-10: given an app whose web export has one serious axe violation and a grader score of 8 for accessibility, then the reported lane score is 5 with the raw 8 shown.
- TBR-11: given a held-out idea whose hash differs from the one committed before the dry run, then the record is rejected; given held-out scores read before a fix round, then the tool marks that set as spent and refuses to count it toward the claim.
- TBR-12: given Claude output and a Claude grader in the same record, then the tool refuses to score (extends TBR-6 to the family list in config).
