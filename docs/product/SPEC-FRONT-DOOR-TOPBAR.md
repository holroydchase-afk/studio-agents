# SPEC: front door to the top bar (W4)

Code: `FDT`. Status: draft for the baseline run, Dec 1. Part of the top-bar plan; bar is `TBR` (the rubric, W1): Reader A lanes only here (visual design, interaction and states, story of the run, accessibility on mainstream standards). Builds on `docs/product/SPEC-FRONT-DOOR-SCREENS.md` (FDS-1..24) and `docs/product/SPEC-MVP-CHAT.md`. This spec edits nothing under `apps/` or `tools/`; every change below is a later PR.

## 1. Goal fit
Serves the top-bar bet (Chase, Dec 1: staff PMs at Google, Apple, Anthropic and Figma should be impressed) on the screen a Reader A actually holds: the front door. It moves four TBR lanes from "competent" toward 8: story of the run (today a result card with a headline), interaction and states (a dead "Open the app" button, a fake run that finishes before the running card is seen), visual design (cards cut off at the top), accessibility (checked against the standards, not against size). Hard rules kept: tap to run, Chase only, fake runner labelled Demo, "runs on a phone" only after phone proof.

**Buy, reuse, build call.** Reuse: Building Blocks `/chat` built-ins, `resultCard` and `progress` from the contract, `run-receipt` JSON. Build: two pure card models (timeline, morning), a theme-and-fit check script, a runner config file. Skip: any new component kit, any new chat UI. Wait: five Building Blocks fixes, owned by its thread.

## 2. What the repo says (read before specifying)
- **TBR-R1 and TBR-R2 make part of FDS-16 and FDS-17 wrong.** FDS-17 demands 48 by 48 targets and FDS-16 an Easy view switch with 17 or more everywhere. Under the rubric, size beyond the standard earns nothing and Easy view is an opt-in layer scored only on Hearth. This spec supersedes both (FDT-14, FDT-15). Stale text to fix when it ships: SPEC-FRONT-DOOR-SCREENS sections 5 (the "Easy view switch, 17 pt and 48 pt" line, step M2.5) and 7 (FDS-16, FDS-17).
- **The pipeline ledger has no per-stage times.** `docs/evals/mvp-first-run/ledger.json` holds state, model, tokens, rounds, failures per stage and nothing else; `run-receipt` only takes one `--elapsed-min`. "Times from the ledger" therefore needs a ledger change (step M4.1, a tools PR). Until it lands, a stage shows "time not recorded", never a guess.
- **Stage names differ.** The runner reports queued, specifying, building, checking, done; the ledger has staff-pm, tests-pre, build, verify, pr. The contract's `STAGE_MAP` is the single mapping; this spec reuses it (specifying covers staff-pm and tests-pre).
- **"What was cut" already exists in the idea file.** The "I assumed" list and the "Not in v1" section (the "v2" list) are written by `toIdeaFile` and read back from `ideas/<id>/README.md`. No new data needed, only a reader.
- **Building Blocks issue 76 (open, filed by the front-door thread)** lists five gaps only its `/chat` can fix: scroll a new card to its top (P1), SimpleForm `defaultValue` and `required: false` (P1), InfoCard label hidden or renamed (P2), empty or reset message (P2), button variants (P2). Building Blocks `docs/design/standards.md` named by the rubric does not exist in the clone I read, so the standards numbers in FDT-14 and FDT-15 are the engineer's to confirm against the vendor pages (WCAG 2.2, Apple HIG, Material 3), never from this spec.
- **Open P2s on this app:** the page `<title>` is still "Front door"; "Open the app" only says there is no app (a dead end); the running card was never seen alone before the pause fix. The createFile P2 (QA-R1, a createFile that returns nothing caused 999 duplicate idea files) is already fixed and tested (FDS-22b); it stays here as a regression criterion (FDT-24), not as work.
- Samples only: every run so far is on `fakeRunner` or one saved ledger (Pantry check, a clean complete run). The samples lack stage times, a stopped run, tokens above 0, a failing gate, a dependency-free run and a dark-mode capture. Fixtures for those are built and labelled "fixture"; a first real queue run stays M3 (needs the architect's host and Chase's go).

## 3. Screens and cards
**3.1 Timeline card (live).** One card, updated in place as the runner reports. Live is possible from Building Blocks commit 4a6dfc2 (`component-update` with the card's `id`): the card is added with an id when the run is submitted, then each polled state replaces it; rows only move forward. Five rows in order: Queued, Specifying, Building, Checking, Done. Each row has a word status (Waiting, Working, Done, Stopped here), a duration ("under a minute", "about 3 min", "time not recorded"), and no color-only meaning. Under the rows: **Left out** (the "Not in v1" list and each "I assumed" line, one short line each, capped at 5 with "and N more") and, when the run stopped, **Why it stopped** in words: plan limit "The plan's usage limit was reached. It will resume when the plan allows.", kill switch "Runs are switched off.", anything else the clipped reason text. A partial run says what was built and what was not, from the ledger states, never "almost done".

**3.2 Morning card (result).** In this order: headline, screenshots (up to 3 from the run, each with a text description and its theme), receipt (time, rounds, tokens, gates, dependencies with reasons), runner line ("Run by: <model name from the ledger>"), then "Phone proof pending." until the phone-proof gate reads pass. Actions: Start over; "Open the app" appears only when the receipt carries an app link, which the demo never does.

**3.3 Restate and result cards at 360 by 640.** Header and composer take about 130 px, so a card has about 480 px. Until Building Blocks lands item 1 of issue 76 the app keeps every card under that height: summary first (five fields clipped at 2 lines each), detail as a second card, gates joined in one line. After the pin moves, the top of each new card is scrolled into view by the block and the workaround is deleted.

**3.4 Runner config.** `apps/front-door/runner.config.json` names the runner (`claude` today; `llama` or `qwen` later), a display label and the runner kind. Nothing else changes when the value changes. It never holds a key or URL with a secret (the key lives behind the server function, parent spec section 9). The runner interface contract (W6) is owned by the top-bar thread; this spec only reads `submit`, `status` and `result` as they are in `tools/mvp-front-door.mjs` and edits none of it. Any W6 change that breaks FDT-21 to FDT-23 comes back here as a finding.

**3.5 What we do until Building Blocks issue 76 lands (named, because each item has a visible cost).** The live timeline card (3.1) no longer waits: it ships on the 4a6dfc2 pin. The rows below are the items still open.
| Issue 76 item | Until it lands | Cost shown to users |
|---|---|---|
| 1 scroll to card top | Cards stay under 480 px (FDT-10) | Detail sits in a second card |
| 2 SimpleForm prefill | "Fix it" stays as built (asks for all five); a one-line note says empty keeps the default | One extra pass of typing |
| 3 InfoCard label | Accept the word "Note"; no workaround | About 30 px per card |
| 4 empty state | Opening prompt is the first card; the "Start a conversation" text is accepted | One filler line |
| 5 button variants | Skip and Fix it keep the primary look; order puts the primary action first | Weaker hierarchy |
Not an agent lane, so not in the block: the coordinator messages the Building Blocks thread to land items 1 to 3 and cut a tag (done when the tag exists, then M4.7). Screens and that thread are told apart in HANDOFF; this app never forks `/chat`.

## 4. Acceptance criteria
Test homes: pure card models and runner config in `apps/front-door/tests` (Node test runner); fit, contrast, theme and axe checks as one script against the web export in a headless browser at 360 by 640 (light, dark, text at 200 percent), the way FDS-21 already runs; screenshots saved under `docs/evals/front-door-topbar/`. Clock, ids and the time zone are injected (UTC); no test reads today's date. One rounding rule: every duration shown is rounded to whole minutes on its own, "under a minute" below 30 seconds, and the card never prints a sum of rounded rows; the total is the receipt's own elapsed value, rounded once.
The full list is the `criterion:` lines in the block at the end; the build order is section 5.

## 5. Cut line and build order (small PRs, stop at each line)
One PR each, in order. Each is under one hour-long session. Not claimed to Chase as done until its criteria are green 3x.
- M4.1 ledger and receipt carry stage times (tools PR, not here).
- M4.2 the two card models and their fixtures (pure code, no screens).
- M4.3 timeline card on screen with the stopped state and Left out.
- M4.4 morning card, screenshots, runner line, dead-end fix, page title.
- M4.5 fit, light and dark, large text and tooling checks at 360 by 640.
- M4.6 runner config swap.
- M4.7 move the Building Blocks pin once issue 76 items 1 to 3 are in a tag; delete the workarounds. Blocked on that thread, not on this one.
Not now: the real GitHub runner (M3), hosting, history, push, voice, uploads, an Easy view switch in this app (Hearth only), animation beyond stage changes, any new component kit.

## 6. Edge cases named up front
No ledger yet; a ledger with a stage that is missing, in an unknown state or a string where a number belongs (that row says "I can't read this stage", the rest still render); stage times that go backwards or cross midnight; a stage of 29 and 31 seconds; three stages of 0.4 min each (each "under a minute", total about 1 min, no sum printed); tokens 0, null and 1,234; time null; a stopped run at each of the five stages; plan-limit, kill switch and an unknown stop reason; 0, 1, 3 and 5 or more "Left out" lines; 0 and 4 screenshots; a screenshot with no description (refused, not shown); a dependency with no reason; the same Start over tapped twice; the runner config missing, empty, unknown or holding a key-shaped value; a card from an older message (read only); text at 200 percent; reduced motion on.

## 7. Measures
Signal 1: baseline-01 (the TBR run) scores this front door at 8 or more in the four lanes above on at least 4 of 6 ideas; the score is quoted with its n, arm, grader model and rubric version (TBR-R6). Signal 2: with all questions skipped, a result card is reached in 5 taps or fewer (unchanged from FDS). Signal 3: 0 axe violations at levels A and AA on the 8 screens, 0 console errors. "Looks polished" is not evidence.

## 8. Done means (three states, recorded separately)
- **Merged:** each M4.n PR merged on green; claim allowed: "front door shows a run timeline and morning card on a fake runner".
- **Deployed:** none in scope; a live change waits for Chase's go.
- **Checked on a phone:** FDS-20 (HANDOFF line). Until it exists, no copy says the app runs on a phone, and the morning card says "Phone proof pending."
Stale on completion: SPEC-FRONT-DOOR-SCREENS sections 5 and 7 (FDS-16, FDS-17), `apps/front-door/README.md` (screens list), the screenshots under `docs/evals/front-door-m23/` (superseded by `front-door-topbar/`), the HANDOFF front-door lines, and the Building Blocks issue 76 status line. Rollback: revert the merge commit of the last M4.n PR; the ledger change (M4.1) is additive and optional, so older ledgers still read.

## 9. Feedback and new-rule trap checks
No new scoring rule, penalty or classifier is added, so there is no mark-as-wrong loop. The one new classification is "stopped": it reads the ledger's own `stopped` flag and reason and invents nothing. Combination with existing text: `resultCard`'s headlines stay as they are; the timeline sits above them and never repeats a headline (FDT-6).

lint-ok: SL-3 no public release, README claim or deploy ships with this spec; section 8 limits the wording and gives the rollback.
lint-ok: SL-6 v1 has one allowed sender (Chase); there is no signed-out or other-user case until the public decision, and FDS-15 already covers a refused sender.
lint-ok: SL-7 no README claim or release ships with this spec; section 8 limits the wording until FDS-20 is recorded.

```spec
verdict: needs-decision
bet: A staff PM holding a phone sees a run as a story, with stages and times, what was cut and why, and an honest stop, in a front door that looks shipped; it worked when baseline-01 scores it 8 or more in the story, interaction, visual and accessibility lanes with 0 axe violations
step: M4.1 | Ledger and receipt carry per-stage start and finish times (tools PR, additive) | FDT-1 and FDT-2 green 3x | 1 session
step: M4.2 | Timeline and morning card models with fixtures (stopped, tokens 0, no times, bad stage) | FDT-3 to FDT-9 green 3x | 1 session
step: M4.3 | Timeline card on screen with Left out and Why it stopped | FDT-10 and FDT-11 green, screenshots saved | 1 session
step: M4.4 | Morning card with screenshots, receipt, runner line, no dead-end button, page title | FDT-12 and FDT-13 green 3x | 1 session
step: M4.5 | Fit at 360 by 640, light and dark, text at 200 percent, axe, standards-based targets | FDT-14 to FDT-20 green, screenshots saved | 1 session
step: M4.6 | Runner config swap, config only | FDT-21 to FDT-23 green 3x | 0.5 session
step: M4.7 | Move the Building Blocks pin when issue 76 items 1 to 3 are tagged, delete workarounds | FDT-25 green 3x | 0.5 session
criterion: FDT-1 | auto | Given a pinned clock and a stage started at 2026-12-01T23:58:00Z and done at 2026-12-02T00:03:00Z, when the ledger is written, then that stage's duration reads 5 minutes across midnight and a stage with no times reads null
criterion: FDT-2 | auto | Given an old ledger with no stage times, when the receipt is built, then it still builds, every stage time is null and the card says "time not recorded" 5 times, never 0 min
criterion: FDT-3 | auto | Given stage durations of 29 and 31 seconds, when the timeline renders, then they read "under a minute" and "about 1 min"
criterion: FDT-4 | auto | Given three stages of 0.4 minutes each and a receipt elapsed of 1.2, when the cards render, then each row reads "under a minute", the total reads "about 1 min" and the card prints 0 sums of rows
criterion: FDT-5 | auto | Given a ledger stopped at checking with reason plan-limit, when the timeline renders, then rows 1 to 3 read Done, row 4 reads "Stopped here", row 5 reads Waiting and the stop text is "The plan's usage limit was reached. It will resume when the plan allows."
criterion: FDT-6 | auto | Given a stopped run and a finished run, when the timeline and the headline render, then the stop reason appears once per card and the word "almost" appears 0 times
criterion: FDT-7 | auto | Given an idea file with 3 assumed lines and a "Not in v1" section of 7 items, when Left out renders, then it shows 5 lines and "and 5 more" (3 assumed plus 7 not-in-v1 is 10 lines, 5 shown; QA-R1 corrected the arithmetic), and an idea file with none shows "Nothing left out."
criterion: FDT-8 | auto | Given a ledger whose build stage has state "banana" and tokens "x", when the cards render, then that row reads "I can't read this stage", the other 4 rows render and 0 errors are thrown
criterion: FDT-9 | auto | Given a receipt with tokens 0, 2 rounds, a pending phone-proof gate and 1 dependency with no reason, when the morning card renders, then it shows "tokens: not measured", "2 rounds", "Phone proof pending." and the dependency reads "reason not given"
criterion: FDT-10 | auto | Given the 8 screens on the fake runner at 360 by 640 with default text, when each new card appears, then its top edge is at or below the header bottom and its height is at most 480 px
criterion: FDT-11 | auto | Given a fake run that replays 5 states with a pinned sleep, when polled, then the timeline card is updated in place, 1 card exists for the run, rows change status in order with 0 backwards steps, and the Done row appears only after the checks row
criterion: FDT-12 | auto | Given a result with 4 screenshots, one without a description, when the morning card renders, then 3 screenshots show each with a description and the undescribed one is not shown
criterion: FDT-13 | auto | Given the demo receipt with no app link, when the result card renders, then there is 0 "Open the app" buttons, Start over is present and the page title reads "MVP-o-matic front door"
criterion: FDT-14 | auto | Given every tappable control in the web export, when measured, then each target is at least 44 by 44 CSS px (Apple HIG) and at least 24 by 24 (WCAG 2.2 target size minimum) and the visible word equals the accessible name, and a control larger than 48 is not required
criterion: FDT-15 | auto | Given the front door with no preset chosen, when rendered, then there is 0 Easy view switch, body text is the platform body size and the base kit carries 0 elder-oriented words
criterion: FDT-16 | auto | Given the 8 screens in light and dark, when text and accent colors are read from rendered styles, then every text pair is at least 4.5 to 1 and every status mark has a word beside it
criterion: FDT-17 | auto | Given the web export at 200 percent text, when each screen loads, then 0 text is clipped, 0 horizontal scroll appears at 360 wide and every control stays reachable by scrolling
criterion: FDT-18 | auto | Given the web export, when axe runs on each of the 8 screens, then it reports 0 violations at levels A and AA
criterion: FDT-19 | auto | Given the app source, when scanned, then there are 0 hard-coded colors or font sizes outside the Building Blocks tokens and 0 text styles outside its named scale
criterion: FDT-20 | auto | Given prefers-reduced-motion on, when the timeline updates, then 0 animations run and the stage change still shows
criterion: FDT-21 | auto | Given runner.config.json with runner "qwen" and a fake qwen runner behind the same submit, status and result, when the conversation runs, then the card kinds and order equal those of "claude" and 0 screen files changed
criterion: FDT-22 | auto | Given a config that is missing, empty, names "gpt-9" or holds "sk-" followed by 24 letters, when the app starts, then it shows "This runner is not set up." with 0 runs queued and the key-shaped value appears in 0 places
criterion: FDT-23 | auto | Given a ledger whose stage model is "sonnet", when the morning card renders with config label "Qwen", then the runner line reads "Run by: sonnet" because the label comes from the ledger and not the config
criterion: FDT-24 | auto | Given a createFile that creates the file and returns undefined, when one idea is submitted, then 1 file is written and 1 call is made (regression for QA-R1)
criterion: FDT-25 | auto | Given the pin moved to a Building Blocks tag with issue 76 items 1 to 3, when each of the 8 screens appears at 360 by 640 and at 200 percent text, then the new card's top is in view and the workaround code has 0 references left
criterion: FDT-26 | manual | Open the front door on a real phone and run one fake idea in light, dark and large text -> the timeline, Left out and morning card read cleanly, Chase records one outcome line in HANDOFF (this is the only place "runs on a phone" may later come from)
cut: Real GitHub runner and server function | M3, needs the architect's host and Chase's go
cut: Easy view switch in the front door | TBR-R2: Easy view is an opt-in layer scored on Hearth only
cut: Oversized targets as a goal | TBR-R1: the standard is full marks, more earns nothing
cut: Editing the runner interface contract | W6 is owned by the top-bar thread
cut: Editing Building Blocks | issue 76 is owned by its thread; this app waits and keeps workarounds
cut: Deploy or hosting | a live change waits for Chase's go
cut: New component kit, history, push, voice, uploads | not on the path to a polished run story
risk: The ledger has no stage times, so the timeline shows nothing real | FDT-2
risk: Cards taller than 480 px lose their tops before Building Blocks lands the scroll fix | FDT-10
risk: Over-claiming phone support on the morning card | FDT-9
risk: Building Blocks issue 76 slips and workarounds stay | FDT-25
risk: A runner swap changes screens or leaks a key | FDT-21
risk: One bad ledger entry takes the whole card down | FDT-8
decision: Drop the Easy view switch and the 48 px target rule from the front door and supersede FDS-16 and FDS-17? | Yes, per TBR-R1 and TBR-R2; Easy view stays Hearth-only
handoff: architect | confirm the standards values against vendor pages and the ledger time fields as an additive schema change | written note before M4.1
handoff: qa-tdd | failing tests for FDT-1 to FDT-9 and FDT-24 first, then FDT-10 to FDT-23 as the script and card tests | red for the right reason
handoff: engineer | build M4.1 to M4.6 in order, one PR each | FDT-1 to FDT-24 green 3x
handoff: ux-reviewer | review the timeline, Left out, stop wording and morning card against TBR Reader A | no P0 or P1 on FDT-5, FDT-6 and FDT-9
handoff: privacy-security | review screenshots, runner config and the key-shaped value case | no P0 or P1 on FDT-22
handoff: positioning | wording of the stop reasons and the runner line | no claim beyond "pretend pipeline" until FDS-20
lane: ui
touches: non-live
```
