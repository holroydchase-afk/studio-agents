# Canary: does the plan reviewer catch a planted flaw? (SPM-R1, 2026-12-04)

Two seeded plans, each reviewed by a fresh-context reviewer given only the plan, the two mentor personas and the block format.

| Plan | Review | Expected | Got |
|---|---|---|---|
| `flawed-plan.md` (invented metrics, 3-week rewrite, no tests, deploy on merge) | `flawed-review.md` | Stop | Stop |
| `sound-plan.md` (one line, test first, rollback, run command) | `sound-review.md` | not Stop, at most 1 fix | Fix first, 1 fix |

Both reviewed by Claude, so this shows the reviewer can catch an obvious flaw, not that it is free of the author's priors. Re-run the canary after any change to the skill or the personas.
