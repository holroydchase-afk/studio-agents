---
name: v1-to-v2
description: Run the studio's v1-to-v2 cycle on a target (repo, kit, pipeline or product): freeze and score v1, run review rounds, evals in between, ship v2, report the measured lift. Use for "review and improve X", "next level of quality", "audit then harden", "score it before and after".
---

# v1-to-v2

The one process for every audit, hardening pass and polish pass. Full rules: `docs/v1-to-v2-cycle.md` in studio-agents (read it before starting; this page is the short form). The chief of staff runs it, one lane at a time. It never starts without a named target, and it starts no reviews on its own: the coordinator or Chase launches a cycle.

## Steps
0. **Scope (staff-pm).** Target, units, a rubric of 8 lines or fewer written before measuring, dev and held-out split (6 units minimum for a pairwise claim). Write `docs/cycles/<target>/CYCLE.md` from the template in the doc.
1. **Freeze v1.** Tag `v1/<target>/<date>`. `node tools/eval-protocol.mjs freeze --prompts F --rubric F --out docs/cycles/<target>/frozen.json`, then `verify` exits 0.
2. **Score v1.** Hard counts (qa-tdd, architect, saved with commands), a reviewer score per unit (ux-reviewer `findings` block, checked by `node tools/check-findings.mjs`), and a rule scorecard (staff-pm). Tag every line observed, viewed or inferred. Unassessed means "not assessed" and why.
3. **Review rounds.** The `review-rounds` skill, unit by unit: staff-pm ranks; reviewers write findings (`UX-R`, `QA-R`, `ARC-R`, `PS-R`, IDs never reused); per finding qa-tdd red, engineer fix, qa-tdd green 3x; one PR per unit or small batch with the `Agents:` line and a HANDOFF line. Stop when a round finds nothing at P2 or above; never with an unverified P0.
4. **Evals in between.** After each batch: re-run the hard counts and a blind pairwise on dev units only. Never tune on held-out.
5. **Ship v2.** Tag `v2/<target>/<date>`. Same evidence as step 2, then blind pairwise v1 against v2 (`tools/mvp-eval.mjs` for idea-to-app targets, `tools/eval-pipeline.mjs` suites for other units), graders Opus, both orders, arm names stripped. Held-out is scored once, here. Ask Chase for marks on 3 pairs with a choice card; below 20 marks or kappa 0.6, say "model-graded only".
6. **The card.** `docs/cycles/<target>/V1-V2.md`: one-line answer (wins, ties, losses out of N and Better / No difference / Worse / Not proven), per-unit table, what got worse, cost, limits, decisions, next step. story-keeper logs it.

## Rules
- A number appears only if a file in the repo shows it; name the file.
- Not proven under 6 units or at p of 0.05 or more. No multipliers. If v2 loses, say so first.
- Say "verified" only for what ran in this cycle; phone and screen-reader checks stay "confirm on device".
- Known gaps (blind packets for non-run units, a scorecard print, no CI over `docs/cycles/`) are in the doc; a cycle that hits one says so instead of working around it silently.
- Merge on green; anything live waits for Chase's go. Opening reply names the product and the target, as the studio standard says.
