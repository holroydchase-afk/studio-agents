# SPEC-PLAN-REVIEW: the plan sanity check (PLN)

Chase, Dec 3: "we need a process where you look at our plans from the reviewer's seat or a mentor persona's seat"; "on any medium + build I want this to run or give me a command ... mainly a sanity check, maybe that should be the skill."

## Goal fit
North star (Chase, Dec 1): work that impresses staff PMs and principal engineers. Chase's last 10% is hard, so the review ends in a short verdict, never a critique to read. Serves: finish-support, top priority senior-PM role.

## Decision: buy, reuse, build or skip
Reuse reviewer personas (pm-tools docs/reviewers) and the `findings`-block pattern. Build one skill, one checker, two mentor persona docs. No new agent (agent-audit: skills for procedures with no autonomy).

## Learning week (Chase, Dec 3: "for the next week we will run this on most everything we do so I can fill gaps")
Dec 4 to Dec 11, staff-pm runs the sanity check on most plans and builds ("most" means every spec, plan or build proposal staff-pm writes that week; a skipped one gets a log row `skipped: <reason>`). Default is one seat (staff-pm-mentor for a plan or spec, principal-engineer-mentor for a build); use both only for a plan that spends money, touches a live site or a store, or changes data handling. Each review appends one row (date, plan, verdict, learn line, challenge) to `docs/product/PLAN-REVIEW-LOG.md` (no personal data, public repo). On Dec 11 staff-pm groups the rows into the recurring gaps and hands Chase one card: keep running it everywhere, or only on big plans.
Dec 11 signal: keep it everywhere only if (a) the canary passed (`docs/reviews/canary/README.md`, passed 2026-12-04), (b) at least 2 of the week's reviews changed a plan (Acted on = yes), and (c) median reading time is under 10 minutes of Chase's time. Otherwise restrict it to builds that touch a live site, store or money. Until then the standard says "during the Dec 4 to 11 learning week, on most plans"; staff-pm rewrites that line on Dec 11 to match the card.

## Independence (Chase, Dec 3: "you will get biased in a thread ... we can both be convincing. That equals an echo chamber")
The author of a plan never reviews it, and a reviewer inside the same thread is not independent. Rules:
- The reviewer runs as a fresh-context subagent (other-model is optional: when used, `<name>` must be the model that actually ran, and the Dec 11 card reports how many reviews used it; no quota) and is given only the plan text and the persona doc. No thread history, no author rationale, no Chase preferences, no earlier reviews of the same plan.
- Persona text is copied into the reviewer's prompt from pm-tools `docs/reviewers/<seat>.md`. If that file cannot be read, stop and say so; never improvise the persona.
- It starts from "why this should be Stopped", and must name one `challenge:`, an assumption the author and Chase both hold that nobody tested. A challenge that restates the plan's own risks section does not count.
- `reviewer:` must be `fresh-context` or `other-model <name>`; `self` or `same-thread` fails the checker.
- Chase's taste is not fed to the reviewer. After the reviewer returns, staff-pm adds one line below the block, outside it: `vs Chase: <agrees | disagrees with his stated preference on X>`. The block itself stays unsoftened.

## Scope
1. Skill `plan-sanity-check` (studio-agents `plugins/studio/skills/plan-sanity-check/SKILL.md`). Input: any plan, in any medium (doc, artifact, repo file, chat text). Two mentor seats: staff-PM mentor and principal-engineer mentor (default one seat; both only for money, a live site or store, or data handling). Runs the sanity questions, then ends with a ```plan-review block.
2. Block format (the only thing Chase reads):
   ```plan-review
   verdict: Go | Fix first | Stop
   seats: staff-pm-mentor, principal-engineer-mentor
   reviewer: fresh-context | other-model <name>
   challenge: <the assumption the author and Chase both hold that nobody has tested>
   good: <max 60 words: why this plan is a good move, with the reasoning, not just the claim>
   bad: <max 60 words: why it is a bad move, same standard>
   learn: <one line, max 30 words: the principle behind the verdict, so Chase learns as we go>
   run: <one command Chase can run, or "tap: <one tap>", or "none: <reason>">
   PLN-R1 | fix | done when
   ```
   - exactly one verdict, one seats line, one run line, one reviewer line, one challenge line, one good line, one bad line, one learn line (the receipt: why good, why bad, the principle; Chase wants to learn as we go (Dec 3), so good and bad may run to 60 words, learn to 30, no hedging like "could be" alone)
   - at most 3 fix lines; Go has none; Fix first has 1 to 3; Stop has 1 (the reason)
   - each fix line: `PLN-R<n> | fix (max 25 words) | done when (max 15 words)`; IDs unique
   - run line required and never empty: a plan with nothing runnable says `none: <reason>` (a build plan may not)
3. Checker `tools/check-plan-review.ts <review.md> [--json]`: validates the last plan-review block. Exit 0 valid; 1 with one reason per line on stderr; 2 on usage or unreadable file. Runs under Node 22 by type stripping.
4. Mentor persona docs in pm-tools `docs/reviewers/` (staff-pm-mentor.md, principal-engineer-mentor.md), README row.
5. `docs/product/PLAN-REVIEW-LOG.md` (the learning-week log, table header only to start); the skill says to append a row per review (or a `skipped: <reason>` row for a skipped plan).
   In chat, staff-pm shows the verdict, then the fix lines, then `run`, then `challenge`, and links the full block; the receipt (`good`, `bad`, `learn`) follows under a line "Why (to learn):". Lines wrap, no tables.
6. Standard section 4: a plan gets the sanity check before it reaches Chase or is built; staff-pm runs it.

## Acceptance (tests PLN-1..)
PLN-1 valid block passes. PLN-2 no block fails. PLN-3 4 fixes fails. PLN-4 Go with a fix fails. PLN-5 Fix first with none fails. PLN-6 missing or empty run fails. PLN-7 bad verdict fails. PLN-8 duplicate ID fails. PLN-9 last block counts. PLN-10 fix over 25 words fails. PLN-11 --json output. PLN-12 usage exit 2. PLN-13 skill exists with seats, 3-fix cap, run line and the independence rules. PLN-16 reviewer line missing or `self`/`same-thread` fails. PLN-17 missing or empty challenge fails. PLN-18 missing/empty `good:` or `bad:`, or either over 60 words, fails; missing/empty `learn:` or over 30 words fails. Fix lines stay capped at 25 words and 3 lines. PLN-14 standard section 4 mentions plan-sanity-check. PLN-15 README skills line and agent-audit row list it.

## Hand-offs
qa-tdd: tests then 3x runs. engineer: checker, skill, doc edits. positioning/ux-reviewer: n/a (internal tooling, no user-facing screens). Next step owner: Atlas, PR today; Chase needs nothing.

## Deferred (decide after learning week)
- SPM-R4: require a quoted 3 to 8 word span from the plan in `good:` and `bad:` (PLN-20). Until then the checker only rejects a hedge-only `learn:` line (a floor, not a tone check).
- SPM-R8: a `kind: plan | build` header so the checker can refuse `run: none:` on a build (PLN-21); until then that rule is manual.
- SPM-R10: rename the PLN-13 independence checks in `tests/check.sh` to say "mentions".
- QA-PLN-R8..R10: not built yet; decide with the Dec 11 card.
