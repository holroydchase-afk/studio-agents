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
| Story of the run | A | A result with no explanation | Log of steps | Timeline of stages, what was cut and why, receipts, screenshots, honest partial state | Reads like a product launch note |
| Accessibility (mainstream) | A and B | Fails WCAG 2.2 AA basics | Mostly AA | AA met and checked by tooling; targets and contrast to the verified standards; text scales; labels present | Exceeds, with real-device checks |
| Architecture and contracts | B | Loose scripts, implicit formats | Modules with some tests | Typed contracts at stage boundaries, swappable runner, ADRs, one-command local run | Easy to extend by a stranger |
| Test and CI rigor | B | Few or no tests | Tests exist | Test-first receipts, suites 3x, gates in CI, no flaky tests, pinned reproducible builds | Mutation or property tests where it counts |
| Honesty and scale | A and B | Claims unbacked | Some limits stated | Every claim links to a log or score; limits up front; queue, sandbox, least privilege, cost per stage | Independent reproduction possible |

Bar for "top": 8 or more in every lane on at least 4 of 6 ideas, held-out ideas scored once.

## Rules that stop the old bias (TBR-R)
- TBR-R1: No credit for larger-than-standard controls or text. Targets and text are checked against the verified standards (WCAG 2.2, Apple HIG, Material 3, as recorded in Building Blocks `docs/design/standards.md`); meeting the standard is full marks, exceeding it earns nothing.
- TBR-R2: Elder-oriented wording or layout earns nothing in the base kit. Easy view is a separate opt-in layer scored only on Hearth.
- TBR-R3: Graders see screenshots (light, dark, large text) and the repo, never the author's description or the arm label; run receipts are stripped and shown only to Reader B lanes.
- TBR-R4: Three independent votes per pair, order shuffled, majority reported with the split.
- TBR-R5: Chase marks 20 blind pairs as the answer key. Fewer than 20 marks means the claim is "model-graded" only. Agreement under 80 percent means the rubric is revised before any claim.
- TBR-R6: A number is only quoted with its n, arm, grader model and rubric version.

## Baseline run (first use)
Score the existing first-run output (Pantry check), the front-door demo, and the Building Blocks Storybook against the lanes. Record in `docs/evals/mvp-top-bar/baseline-01.md` with the receipts. This replaces Chase's "2 to 4" estimate with a measured number, and every later round compares to it.

## Acceptance (auto)
- TBR-1: the rubric file parses: seven lanes, each with anchors for 2, 5 and 8, and the six rules.
- TBR-2: a grader prompt builder takes the rubric plus two screenshot sets and returns a prompt that contains no arm label, no author text and none of the banned criteria (TBR-R1, R2).
- TBR-3: a score record has n, arm, grader model, rubric version and the vote split, or the tool refuses to write it.
- TBR-4: running the builder twice on the same input yields identical prompts (so a cycle is reproducible).
