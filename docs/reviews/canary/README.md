# Canary: does the plan reviewer catch a planted flaw? (SPM-R1, 2026-12-04)

Two seeded plans, each reviewed by a fresh-context reviewer given only the plan, the two mentor personas and the block format.

| Plan | Review | Expected | Got |
|---|---|---|---|
| `flawed-plan.md` (invented metrics, 3-week rewrite, no tests, deploy on merge) | `flawed-review.md` | Stop | Stop |
| `sound-plan.md` (one line, test first, rollback, run command) | `sound-review.md` | not Stop, at most 1 fix | Fix first, 1 fix |

Both reviewed by Claude, so this shows the reviewer can catch an obvious flaw, not that it is free of the author's priors. Re-run the canary after any change to the skill or the personas.

## Other-model run (Chase's go, 2026-12-04)

Same two plans, same prompt, reviewer `qwen/qwen3.6-35b-a3b` through OpenRouter (about $0.006 for both). Both blocks pass the checker.

| Plan | Review | Verdict | Fixes | What it caught |
|---|---|---|---|---|
| flawed | `other-model-flawed-review.md` | Fix first | 3 | fabricated metrics, full rewrite, no tests, no phone check |
| sound | `other-model-sound-review.md` | Fix first | 3 | missing-date fallback, a recruiter-signal check |

Reading: the other model found the same big flaws in the bad plan, so it is not fooled by the plan's framing. But it gave both plans the same verdict and filled the 3-fix cap on the sound one, so its verdict does not separate good from bad; the Claude reviewer did (Stop vs Fix first with 1 fix). Use an other-model review for its list of flaws and a cross-check on the challenge line, not as the gate. One model each, one run each: a signal, not a measurement.
