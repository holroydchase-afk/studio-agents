# ADR-005: Grader from another model family; held-out ideas sealed and read once

Status: accepted for the tools (built); no baseline, seal or calibration has been run yet.
Date: 2026-12-01

## Context
The earlier Building Blocks v1 to v2 comparison came out "not proven": controls shrank and the graders were biased toward Hearth's elder-oriented work. A model also tends to favour its own family's output, and tuning against scores spends the test set. A claim of "top bar" needs a measurement that survives a skeptical reader.

## Decision
- The grader model is config, pinned, and never in the generator's family for that comparison. Claude output is graded by a non-Claude model or a mixed panel with every member outside the family; open-weight arms are graded by a Claude grader. `top-bar-grade check-family` refuses a clash; in a stages file the `grader` stage may not share a model id with any other stage. Which family graded which arm is on every score record (TBR-R6, R12).
- The held-out ideas are chosen and hashed (SHA-256 of idea text) before the dry run and before any fix round. `read-held-out` marks a set read once; fixing after reading spends it, and the spent set is reported as development. The final claim uses a second sealed set (TBR-R11).
- Absolute 1 to 10 lane scores decide the bar; pairwise votes decide A/B and Chase's marks. Score = median of 3 grader runs, with min and max. Grader noise is measured first (one fixed input scored 5 times, lane spread at most 1 point) or the prompt is revised.
- Where a tool can check a lane, the tool caps the grader (for example a red or flaky suite caps Test and CI rigor at 5).
- The daily taste sheet (Yes / Not yet per screen) replaces the 20 blind pairs as the calibration key (Chase, Dec 2, intake #229); the "16 of 20" claim is retired. Agreement is reported with its 95 percent interval (Wilson). Agreement gate: pending: taste-sheet agreement, threshold to be set once there are enough marks. Until then copy says "model-graded only". The calibration set is locked and never trained on, and the grader family is recorded on every score.
- Graders get screenshots and the repo, never the author's description or the arm label; receipts reach only the engineer-reader lanes.

## Consequences
- The claim is harder to make and easier to defend. The cost is a grader that costs tokens and a second sealed set.
- The family rule needs a model-name prefix map (`--families`); an unknown model name is refused, not guessed.
- Not done: the baseline (`docs/evals/mvp-top-bar/` does not exist), Chase's 20 marks, the sealed sets, three outside human reviewers, and any run of a grader model. Until then every number in the plan labelled "2 to 4" is an estimate.
- Rejected: self-grading (bias); one set tuned and scored (spent); relying on pairwise votes alone (rewards bigger controls unless the rubric says otherwise).

Evidence: `tools/top-bar-grade.mjs`, `tools/mvp-eval.mjs`, `tools/agent-runner.mjs` (`GRADER`), `docs/product/SPEC-TOP-BAR-RUBRIC.md`, `tests/top-bar-grade.test.mjs`, `tests/mvp-eval.test.mjs`.
