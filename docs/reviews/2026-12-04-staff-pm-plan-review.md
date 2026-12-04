# Staff PM review: the plan sanity check (PLN), 2026-12-04

Scope: `docs/product/SPEC-PLAN-REVIEW.md`, the `plan-sanity-check` skill, the dogfood review, `tools/check-plan-review.ts`, `tests/check.sh` PLN-13..15. Read against Chase's constraints: phone reader, hard last 10%, wants an independent reviewer, wants a longer why-good/why-bad receipt, learning week Dec 4 to Dec 11.

## Done test

1. **Goal fit.** Serves the Dec 1 north star ("work that impresses staff PMs and principal engineers") and the finish-support goal. Fits, with one condition: it only counts if the reviewer is demonstrably independent. Today that is asserted, not shown.
2. **Buy, reuse, build or skip.** Reuse and build are right (personas, `findings` pattern, one skill, no new agent). Skip the "other-model on a third of reviews" mandate for now (SPM-R6): there is no other-model path wired, so it is a promise.
3. **Next step with owner and date.** The spec's next step ("Atlas, PR today") is already done by the merge. Missing: nothing is dated for the week. Added here: qa-tdd canary test Dec 5; staff-pm Dec 11 card. See the Next steps table.
4. **Hand-offs.** Spec names qa-tdd, engineer and "n/a" for UX. Missing: ux-reviewer for the phone read (the block is the only screen Chase sees). Added in SPM-R7.

## Findings

SPM-R1 | P0 | spec "Independence", skill "Independence", checker `reviewer:` | Independence exists only by instruction. `reviewer: fresh-context` is a typed word; the checker accepts it from any author, and PLN-13 only greps the skill for the words "fresh-context" and "same-thread". The dogfood challenge says the same thing and PLN-R1 (seeded flawed plan) is still "queued", so the gate is live with zero evidence it catches anything. Also the author (staff-pm) chooses what "plan text" the reviewer sees, so it can sanitize.
Fix wording, spec Independence, add as the last bullet: "- Evidence, not attestation: `reviewer:` is a claim, and the checker only checks its shape. Trust comes from a canary. Before the check is called working, one seeded flawed plan (a known P0 planted in it) must get Fix first or Stop from a fresh-context reviewer, and one sound plan must get Go. Until then every block carries `canary: untested` in its log row. The reviewer gets the plan file verbatim (path or full paste), never a summary written by its author."
Fix wording, add test: "PLN-19 (manual, qa-tdd, then rerun weekly): Given `docs/reviews/seeded/flawed-plan.md` with a planted unrunnable step and `sound-plan.md`, when each is reviewed fresh-context, then flawed gets verdict Stop or Fix first and sound gets Go; record both in the log."
Done when: both seeded results are in `docs/product/PLAN-REVIEW-LOG.md`.

SPM-R2 | P1 | spec "Independence" bullet 4 vs bullet 2 | Self-contradiction. The reviewer gets no Chase preferences, yet "where the verdict disagrees with Chase's stated preference, the fix line says so". A reviewer who never saw the preference cannot say so. Result: untestable and either ignored or leaked.
Fix wording: replace bullet 4 with "Chase's taste is not fed to the reviewer. After the reviewer returns, staff-pm adds one line below the block, outside it: `vs Chase: <agrees | disagrees with his stated preference on X>`. The block itself stays unsoftened." Delete "the fix line says so instead of softening it" from the skill and spec.
Done when: skill and spec carry the same text and the block format is unchanged.

SPM-R3 | P1 | spec learning week, standard section 4 | No stop or pivot condition, and the standard already made the check permanent ("a plan gets the sanity check before it reaches Chase or is built") while the spec says Dec 11 is the decision. The standard pre-empts the card. "Keep everywhere or only big plans" has no signal behind it.
Fix wording, spec "Learning week", add: "Dec 11 signal: keep it everywhere only if (a) the canary passed (PLN-19), (b) at least 2 of the week's reviews changed a plan (Acted on = yes), and (c) median review under 10 minutes of Chase's reading time. Otherwise restrict to builds that touch a live site, store or money. Until Dec 11 the standard line reads 'during the Dec 4 to 11 learning week, on most plans'; staff-pm rewrites it on Dec 11 to match the card."
Done when: standard section 4 text says "learning week" and the Dec 11 card lists (a), (b), (c) with numbers.

SPM-R4 | P1 | spec block, "no hedging like 'could be' alone" | Untestable: PLN-18 checks only word counts, and nothing in the checker catches hedging. A rule nobody can fail is decoration, and the longer good/bad receipt is where hedging will creep in. Make the receipt testable instead of policing tone.
Fix wording: replace the hedging clause with "`good:` and `bad:` must each quote 3 to 8 words from the plan in double quotes, so the reasoning points at the plan's own text." Checker: each of good and bad needs one double-quoted span of 3 to 8 words. Test: "PLN-20 (auto): good without a quoted span fails; bad with a 12-word quote fails; both with a 5-word quote pass."
Done when: PLN-20 red then green 3x, and the skill's format example shows the quotes.

SPM-R5 | P1 | spec "Learning week", skill, cost | Over-built for the budget. Two seats by default on "most everything" doubles subagent cost on a $20 plan, and "most" has no definition, so the log undercounts and the Dec 11 numbers cannot be trusted.
Fix wording: "Default is one seat (staff-pm-mentor for a plan or spec, principal-engineer-mentor for a build). Use both only for a plan that spends money, touches a live site or a store, or changes data handling. 'Most plans' means every spec, plan or build proposal staff-pm writes in the week; skipped ones get a one-line log row `skipped: <reason>`."
Done when: skill states the default and the log has a row or skip line per staff-pm plan that week.

SPM-R6 | P2 | spec "reviewer: other-model", PLN-R3 | The other-model path has no named model, no wiring and no owner; the checker accepts any `other-model <name>`. Do not promise a third of reviews.
Fix wording: "Other-model review is optional. When used, `<name>` must be the model that actually ran. Dec 11 card reports how many reviews used it; no quota." Delete "at least a third".
Done when: PLN-R3 in the dogfood review is reworded and no doc states a quota.

SPM-R7 | P2 | phone read, spec Scope 2 | Chase reads on a phone. The block is 8 header lines with up to 150 words of good/bad/learn, which is longer than he reads at once, and nothing orders it for a skim. The longer receipt is his own ask, so keep it, but put the decision first and the receipt second.
Fix wording: "In chat, staff-pm shows `verdict`, then the fix lines, then `run`, then `challenge`, and links the full block; `good`, `bad` and `learn` follow under a line 'Why (to learn):'. Lines wrap, no tables." Hand-off: ux-reviewer checks one real block at 390px wide.
Done when: ux-reviewer finds no P1 on a 390px render of the dogfood block.

SPM-R8 | P2 | spec "run: a build plan may not say none" | Untestable. The checker does not know whether a plan is a build plan, so `run: none: later` passes for a build. PLN-6 only covers empty.
Fix wording: add header `kind: plan | build`; checker fails `kind: build` with `run: none:`. Test: "PLN-21 (auto): kind build with run none: x fails; kind plan with the same passes." If Chase does not want a new key, instead mark this rule manual and have qa-tdd check it in the seeded review.
Done when: PLN-21 green 3x, or the rule is labeled manual.

SPM-R9 | P2 | skill "Seats", persona docs location | The persona docs live in pm-tools, but the skill says a reviewer gets "the persona doc" and the studio-agents repo has no `docs/reviewers/`. A cloud thread starting above the repo or any repo without pm-tools cannot load it, so the reviewer runs on nothing or on invented personas.
Fix wording: skill Seats: "Persona text is copied into the reviewer's prompt from pm-tools `docs/reviewers/<seat>.md`. If that file cannot be read, stop and say so; never improvise the persona." Test: "PLN-22 (manual): rename a persona file, then run; expect a stop, not a verdict."
Done when: the skill has that line.

SPM-R10 | P2 | PLN-13..15 | These tests grep for words, so the spec's rules about independence pass when someone merely mentions them. Honest label needed.
Fix wording: in `tests/check.sh`, prefix the PLN-13 independence check name with "mentions" ("PLN-13 skill mentions independence rules; behavior is covered by PLN-19"). No code change beyond the name.
Done when: check names say "mentions".

## Challenge the spec

- **Missing:** a stop condition (SPM-R3), evidence of catching a flaw (SPM-R1), and a cost cap (SPM-R5).
- **Over-built:** two seats by default, other-model quota, three personas worth of process for a one-person week.
- **Untestable:** the hedging rule (SPM-R4), "build plan may not say none" (SPM-R8), independence (SPM-R1).
- **Not wrong:** one short block, verdict first, 3-fix cap, log with an Acted-on column, buy/reuse call. Keep these.

## Next steps

| Step | Owner | Date |
|---|---|---|
| SPM-R1 canary plans and PLN-19 failing test, then run both | qa-tdd | Dec 5 |
| SPM-R2, R3, R5, R6, R9 wording edits in spec, skill, standard | engineer | Dec 5 |
| SPM-R4 and R8 checker changes (PLN-20, PLN-21) after red tests | qa-tdd then engineer | Dec 6 |
| SPM-R7 390px render check | ux-reviewer | Dec 6 |
| Dec 11 card: keep everywhere or only big plans, with (a), (b), (c) numbers | staff-pm | Dec 11 |

Chase needs to do nothing. No decision is his: all calls above are mine.

```findings
verdict: Needs changes
score: 6/10
SPM-R1 | P0 | independence | spec Independence, checker reviewer line | Independence is only by instruction; nothing shows the reviewer catches a flaw | Add a seeded flawed and a sound plan canary (PLN-19), give the reviewer the plan file verbatim; done when both results are logged
SPM-R3 | P1 | stop condition | spec Learning week, standard section 4 | No Dec 11 keep or restrict signal, and the standard already made the check permanent | Add signal (canary passed, 2 plans changed, review time) and make the standard say learning week until then; done when standard and card match
SPM-R4 | P1 | testable | spec block, hedging rule | The no-hedging rule cannot fail any test | Require a quoted 3 to 8 word span from the plan in good and bad (PLN-20); done when PLN-20 is green 3x
```
