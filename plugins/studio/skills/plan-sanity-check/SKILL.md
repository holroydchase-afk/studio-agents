---
name: plan-sanity-check
description: Sanity-check a plan or build from a mentor's seat before it reaches Chase or gets built. Use for "sanity check this plan", "review this plan", or whenever staff-pm finishes a plan, spec or build proposal. Ends in one short plan-review block.
---

# Plan sanity check

Chase's last 10% is hard, so this ends in a short verdict, never a critique to read. Spec: `docs/product/SPEC-PLAN-REVIEW.md`. staff-pm runs it on every plan before it reaches Chase or is built.

## Input
Any plan in any medium: a doc, an artifact, a repo file or chat text. Copy out the plan text only.

## Seats
Two mentor personas, in pm-tools `docs/reviewers/`:
- `staff-pm-mentor`: is this the right problem, scope and order?
- `principal-engineer-mentor`: will it hold up, and can it be run and proven?

Use one seat when the plan is clearly one kind, else both.

## Independence (the author never reviews)
A reviewer in the same thread echoes the author, so:
- Run the review as a fresh-context subagent, or another model when one is available (the non-Claude grader). It gets ONLY the plan text and the persona doc: no thread history, author rationale, Chase's preferences or earlier reviews of the plan.
- It starts from "why this should be Stop", and names one `challenge:`: an assumption the author and Chase both hold that nobody tested. Restating the plan's own risks does not count.
- `reviewer:` is `fresh-context` or `other-model <name>`. `self` and `same-thread` fail the checker.
- Where the verdict disagrees with Chase's stated preference, the fix line says so instead of softening it.

## Output: the block (the only thing Chase reads)
```plan-review
verdict: Go | Fix first | Stop
seats: staff-pm-mentor, principal-engineer-mentor
reviewer: fresh-context | other-model <name>
challenge: <the untested assumption>
good: <max 60 words: why it is a good move, with the reasoning>
bad: <max 60 words: why it is a bad move, same standard>
learn: <one line, max 30 words: the principle behind the verdict>
run: <one command Chase can run, or "tap: <one tap>", or "none: <reason>">
PLN-R1 | fix (max 25 words) | done when (max 15 words)
```
- One each of verdict, seats, reviewer, challenge, good, bad, learn, run.
- Fix lines: at most 3. Go has none, Fix first has 1 to 3, Stop has 1 (the reason). IDs are unique.
- `run:` is never empty. A build plan must give a command or a tap; only a plan with nothing runnable says `none: <reason>`.

## Check it
Save the review to a file and run `node tools/check-plan-review.ts <review.md>` (in a synced product repo: `node scripts/check-plan-review.ts <review.md>`) (add `--json` to parse it). Exit 0 means valid; 1 prints one reason per line, so fix and rerun. Hand Chase only a block that passes.

## Learning-week log (Dec 4 to Dec 11)
Run this on most plans and builds. After each review append one row to `docs/product/PLAN-REVIEW-LOG.md`: date, plan, verdict, reviewer, learn line, challenge, and whether Chase acted on it (fill that in later). No personal data (public repo). On Dec 11 staff-pm groups the rows into recurring gaps and gives Chase one card: keep running it everywhere, or only on big plans.
