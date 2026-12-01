# The v1-to-v2 cycle

_One repeatable way to take any product, kit or pipeline from "today's state" to a measurably better "v2". Chase, Dec 1: "this should give us v1 state of product then v2 state of the product with a ton of evals in between", and "we are doing this a lot in ad hoc fashions". This page replaces the ad hoc versions. Owner: Product Studio. The skill `v1-to-v2` is how the chief of staff runs it._

No new framework: every step uses a tool or rule the studio already has. Where a piece is missing, it is listed under "Gaps" and the first cycle builds it, test first.

## Where it came from (what worked, kept; what hurt, fixed)

| Earlier run | What worked (kept) | What was ad hoc (fixed here) |
|---|---|---|
| Building Blocks component gaps, Nov 30 to Dec 1 (P1..P13, 30+ components) | One unit per branch: qa-tdd red, build, ux-reviewer, `UX-R<n>` fixes each with a failing test first, qa-tdd green 3x, a run record in `docs/runs/`, a HANDOFF line, one PR. Chase called it strong. | No v1 snapshot or score, so no lift. Some review records were left without verdict or score (they fail `check-findings`). Several PRs never opened. |
| Hearth factory assessment, Nov 26 (`audit/hearth/`) | A scope doc with lanes, a finding format with `observed / viewed / inferred` tags, caps per lane, a scorecard with a ranked "fix first" list and an intake list. | Read-only: it scored a baseline but nothing re-scored it after the fixes. |
| Nov 24 audit and amateur-code pass; repo checklist runs | Cheap greps and counts give hard numbers. | Run once, never repeated on the same rubric. |
| Staff PM, QA-TDD, UX and stakeholder evals (`evals/`, `docs/agent-training-plan.md`) | Frozen prompts and rubric, dev set to tune and a held-out set scored once, blind Opus graders, both-order votes, sign test, "not proven" under the minimum. | Built per agent, not available for a product or kit. |
| Energy Scanner `review-rounds` (ES-R1..R68) | Numbered rounds until nothing at P2 or above is left. | Stop rule only, no baseline. |
| MVP-o-matic first run and the blind eval harness (`tools/mvp-eval.mjs`, `tools/run-receipt.mjs`) | Run receipts, blind packets with a separate key, Chase's marks as the answer key. | Built for MVP runs only. |

## The cycle, in order

Each phase has an exit test. A phase that fails its exit test is not skipped; say so in the cycle file and stop or ask.

### 0. Scope (staff-pm)
- **Target:** one repo or system. **Units:** the things scored one by one (a component, a screen, a pipeline stage, a page). List them.
- **What "better" means:** a rubric of at most 8 lines, written before anything is measured. Each line is checkable by a command, a screenshot or a blind grader question. Start from the rules that already exist: `docs/factory-rulebook.md` (FAC), `docs/design-rules.md`, `docs/ux-agent-bar.md`, the product's own CLAUDE.md hard rules.
- **Splits:** each unit goes to `dev` (we tune on it) or `held-out` (scored once at the end, never tuned on). At least 6 units total for any pairwise claim; fewer means counts only.
- **Chase's key:** three pairs he can mark in a minute (see phase 5). Ask once, as a choice card, after v2 exists.
- Output: `docs/cycles/<target>/CYCLE.md` from the template below. Exit test: rubric, units and splits are in the file.

### 1. Freeze v1
- Tag the exact commit: `v1/<target>/<YYYY-MM-DD>` (a tag is read-only history; never force-push or delete it).
- `node tools/eval-protocol.mjs freeze --prompts <units/tasks file> --rubric <rubric file> --out docs/cycles/<target>/frozen.json`. From here, a change to the rubric or the task set must fail `verify`, so we cannot move the goalposts after seeing results.
- Exit test: `node tools/eval-protocol.mjs verify docs/cycles/<target>/frozen.json` exits 0.

### 2. Score v1 (baseline), observed only
Three kinds of evidence, each tagged `observed` (ran it), `viewed` (read it) or `inferred` (reasoned); inferred never ranks above P2 and never counts in a score.
1. **Hard counts** (qa-tdd, architect): tests pass 3x, typecheck, lint count, `eslint-disable` count, files over 400 lines, raw style or Pressable counts, accessibility checks per the repo's own contract, bundle size, CI jobs present. Save the commands and output in `docs/cycles/<target>/v1/`.
2. **Reviewer score** (ux-reviewer, per unit): the `findings` block with a verdict and a 0 to 10 score, validated by `node tools/check-findings.mjs`. A review without verdict and score does not count.
3. **Rule scorecard** (staff-pm): the FAC or product rules as Pass / Partial / Fail, worst lane wins, in the Hearth scorecard format (`audit/hearth/07-scorecard.md`).
- A run receipt per pipeline run (`node tools/run-receipt.mjs`) when the target is a pipeline.
- Exit test: every unit has a row with each kind of evidence or the words "not assessed" and why.

### 3. Review rounds (the pattern Chase liked)
Run the `review-rounds` skill, unit by unit, one lane at a time. The team and the order are fixed:
1. staff-pm ranks the units by what the person using it hits first and names the biggest risk.
2. Reviewers write findings with IDs that continue across rounds, never reused: ux-reviewer `UX-R<n>`, qa-tdd `QA-R<n>`, architect `ARC-R<n>`, privacy-security `PS-R<n>`. Format and priorities (P0 to P2) are in `plugins/studio/skills/review-rounds/SKILL.md`.
3. Per finding: qa-tdd writes the failing test with the ID in its title (red), the engineer fixes, qa-tdd runs all suites 3x (green). A finding that needs a real phone or person gets a manual acceptance check and stays "confirm on device".
4. One PR per unit or small batch, with the `Agents:` line and a HANDOFF line listing the IDs. Merge on green per the studio standard; live-product merges wait for Chase's go.
- **Stop rule:** stop when a round finds nothing at P2 or above, or when told to. Never stop with an unverified P0.
- **Parked:** ideas found on the way go to HANDOFF "Parked", not into the round (deep, not wide).

### 4. Evals in between
These run at fixed points, not "when someone remembers".
- **After every batch of units (dev units only):** re-run the phase 2 hard counts and a dev-set blind pairwise comparison, v1 against the current build. The question is the one in the rubric. Output goes in `docs/cycles/<target>/evals/<date>/`.
- **Regression check:** every earlier fixed finding's test must still pass (that is what the failing tests are for). A reappearing P1 is a regression and is listed as such.
- **Do not tune on held-out.** Held-out units are scored once, in phase 5, for the v2 tag.
- Model rules: agents on Sonnet, graders on Opus, graders blind to arm and to model, both orders, three votes (`docs/product/SPEC-EVAL-PROTOCOL.md`). The grading prompt never contains the arm name, a version tag or the words in the leak list.

### 5. Ship v2 and score it
- Tag `v2/<target>/<YYYY-MM-DD>` on the merged commit. Run the same phase 2 evidence on it with the same commands, then the blind pairwise comparison of every unit, v1 against v2:
  - For MVP runs and idea-to-app targets: `tools/mvp-eval.mjs plan | pack | tally` with arms `v1` and `v2` (the first arm is the baseline).
  - For other units (components, screens, pages, stages): `tools/eval-pipeline.mjs` with a suite in `evals/suites/`, the same way `tools/ux-build-eval.mjs` does it. See Gaps.
- `node tools/eval-pipeline.mjs calibrate` (or the protocol's `report`) with Chase's marks: below 20 marks or kappa under 0.6, no claim of any kind. With fewer marks, the card says "judged by model graders only".
- Held-out units are scored here, once. Spent held-out sets are not reused for this target until the agent or rubric changes under a new cycle id.

### 6. The v1 to v2 card
One page, `docs/cycles/<target>/V1-V2.md`, in this order:
1. **The answer in one line:** wins, ties and losses out of N units for v2 over v1, and the verdict word: Better, No difference, Worse or Not proven.
2. **Table, per unit:** hard counts v1 then v2, reviewer score v1 then v2, pair result.
3. **What got worse** (always shown, even when empty: "none found").
4. **Cost:** tokens and elapsed time per phase when measured, otherwise "not measured". Cost per win when there is a win.
5. **Limits:** who wrote the rubric, grader model, N, anything not run (phone, screen reader, real browser).
6. **Decisions to review** and **next step** (HANDOFF format).
- story-keeper logs the cycle. positioning may use only claims that appear on the card, with the dates.

## Claim rules (the agent bar)
- A number appears only if a log, a receipt or a score file in the repo shows it. Name the file.
- Not proven under 6 units (components) or under 10 prompts (agent evals); sign test p of 0.05 or more is "not proven".
- A pass from a grader is a model's opinion; say "model-graded" until Chase's marks reach the calibration bar.
- Never say "verified" for what was not run in this cycle. Phone and screen-reader checks are "confirm on device" until a person says so.
- If v2 loses, the card says so first.
- No multiplier or "x times better" claims.

## The cycle file template
Copy to `docs/cycles/<target>/CYCLE.md` and keep it current. HANDOFF links it.

```markdown
# Cycle: <target> (<YYYY-MM-DD>)
Status: scope | v1 frozen | scored | reviewing round <n> | v2 tagged | card done
Target: <repo, commit>. Owner thread: <link>. Cycle id: <target>-<n>.

## Rubric (frozen <date>, sha in frozen.json)
1. <checkable line>
...

## Units
| Unit | Split (dev/held-out) | v1 score | v2 score | Pair result |
|---|---|---|---|---|

## Tags
v1: <tag> @ <sha>. v2: <tag> @ <sha>.

## Evidence
v1 hard counts: <path>. Reviews: <paths>. Evals in between: <paths>. Chase's marks: <path or "none yet">.

## Rounds
| Round | Findings | Fixed | Open P0-P2 | PRs |
|---|---|---|---|---|

## Decisions to review / next step / blockers
```

## Gaps (the first cycle builds these, test first, and says so)
1. **A pairwise packet builder for non-run units** (a component's Storybook screenshots at 320, 390 and 1280 in light and dark, plus its public props, with arm and version stripped). `mvp-eval pack` reads MVP run receipts, not component packets. Until it exists, component cycles may use counts and reviewer scores only and must say "no blind pairwise yet".
2. **A per-unit v1/v2 scorecard print** (the Hearth scorecard was hand-written). Until it exists, the cycle file's table is filled by hand from the saved evidence.
3. **Review records with no verdict or score** fail `check-findings`; the cycle's exit tests catch them, but there is no CI job running `check-findings` over `docs/cycles/`.

## Where it runs
- Chase's go is needed only for what is already gated: live deploys, publishing, and any spend beyond the plan. A cycle itself needs no go.
- Order across targets, as Chase set it: one product at a time, serially. The first target is Building Blocks (its 30+ components, `/chat`, `create-app`), then the MVP-o-matic pipeline, then each storefront product.
- Reviews start after the current threads finish (Chase, Dec 1). This page does not start any.
