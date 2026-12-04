# Front door polish (M6, FDP-1..11)

Owner: staff-pm, 2026-12-03. Source: `docs/reviews/2026-12-03-front-door-weak.md` (WEAK-R1..R14, score 4/10) and `docs/product/COPY-FRONT-DOOR.md` (COPY-n, exact strings). Scope: `apps/front-door` only. Building Blocks is a separate repo; `tools/mvp-front-door.mjs` and the driver files belong to the top-bar thread. Neither is edited here.

Goal fit: the top-bar bar ("Google, Apple, Anthropic, Figma staff PMs impressed", `docs/mvp-top-bar-plan.md`). A hiring manager on a laptop must see what it makes in 30 seconds. Chase's call "weak af" is right; the smallest in-app set is R1, R2, R4, R5, R6, R7. Buy, reuse, build: reuse the kit and the contract; build only the app glue. No new dependency.

FDX-12 check (Dec 3): `tests/front-door-settings-intake.test.mjs` runs 7 pass, 0 fail on this branch, so the three refusal tests that waited on request R2 are green (driver PR2 and PR 233). Nothing to do here.

## Decisions (staff-pm, all reversible)
- Vague trigger: the contract returns ok, but `user` is null and `features` is empty ("app", "a thing"). Checked in `flow.ts` at send. Confirms the positioning proposal. No tools change.
- Too-big trigger: `restate().tooBig` is set (two of sign-in, payments, server or database). Today it is read only after "Looks right". Change: check at send, so a too-big idea goes straight to the COPY-16..19 cards, no restate card first. The new strings and the sign-in / payments / "a server and a database" map live in `flow.ts` now; the contract keeps its own old strings until the top-bar thread takes request T1. "Video" is not a trigger word (stays cut).
- COPY-1, 7, 8, 9 ship only with the R4 step (M6.4). The subtitle changes in that same step, not before.
- Positioning doc adjustments: none. COPY-14 and COPY-18 are true as written.
- Settings card (no COPY ID exists): title "Full app or a quick web prototype?", defaults line "Defaults: Full app, Expo / React Native, hosted by us.". Positioning to approve before M6.5 ships.

## Build steps (one session each, qa-tdd red first, then engineer)
1. M6.1 Column: FDP-1.
2. M6.2 One primary per card, settings shortened: FDP-5, FDP-6.
3. M6.3 Vague and too-big cards, placeholders: FDP-7, FDP-8, FDP-3 (COPY-2, 3a to 3d only).
4. M6.4 First screen examples, result card with idea file, new subtitle: FDP-2, FDP-4, FDP-3 (COPY-1).
5. M6.5 Run lines: FDP-10. Then take after shots with `scripts/shots.cjs` and ux-reviewer round 3.
6. M6.6 When the kit lands its asks, bump the pin and check FDP-9 and FDP-11 (manual).

## Acceptance (strings are exact)
- FDP-1 (auto, R1): at 1280x800, every step: no element except the page background is wider than 720 px, the column is centered (left gap equals right gap, within 1 px), and the back link, h1, chat and composer sit inside it. At 360 wide nothing changes.
- FDP-2 (auto, R2): the first card shows three buttons whose labels are COPY-4, COPY-5, COPY-6 word for word. Tapping each sends that same sentence and reaches the restate card showing "Who it is for" and "What it does", with no too-big and no vague card. Edge: a second tap in the same moment queues one idea.
- FDP-3 (auto, R2 and R10 stopgap): composer placeholder on the first card is "Or describe your own idea"; vague after Add detail "Say who it is for and what it does"; question "Type your answer, or tap Skip"; restate, assumed, settings and result "Tap a button above"; running "Running. Nothing to type yet". Subtitle is COPY-1 "Describe an app. A pretend pipeline acts out the build and gives you an idea file." and appears only once FDP-4 passes.
- FDP-4 (auto, R4): on the pretend result card the headline is "Your idea file is ready", a heading "Idea file", then the exact `toIdeaFile` text for that run, then buttons in this order: "Copy idea file", "Change the idea", "Start over". A tap on Copy sets the label "Copied" for 2000 ms (pinned clock), then back; with the clipboard blocked the line is "Could not copy. Select the text and copy it yourself." Under the file: "Pretend run: the steps were acted out, so no app was built and no timing, token count or check is real." No time, token or check line anywhere on this card. The old headline "Pretend run finished. No app was built." appears nowhere. Copying stores nothing (clipboard only).
- FDP-5 (auto, R5): every card with two or more buttons has exactly one primary: "Looks right", "Run it now", "Copy idea file", "Add detail", "Try the smaller version", "Skip", and the first option on a settings card. The adapter passes `primary` on every step, not only settings. A card with one button is not counted. A card with zero primaries or two fails.
- FDP-6 (auto, R6): the output settings card has the title "Full app or a quick web prototype?", the defaults line as a separate lighter line, no text containing "Coming later", and "Use defaults and run" is the primary, with "Full app" and "Quick web prototype" as the other two buttons. Tapping Use defaults and run queues one run. Tests that assert the old text or "Before it runs:" are edited by qa-tdd with a note.
- FDP-7 (auto, R7): input "app", and separately "a thing", gives a card with headline "I need a bit more", body "I could not tell who it is for or what it should do." and "Try one sentence, like: A pantry list for my wife that can add items, check them off and show what we are low on.", buttons "Add detail" (primary) and "Start over". The text contains none of "Not said", "Works when", "Looks right", "Fix it", "Run it now". Tap Add detail: placeholder is the vague one and the next typed text is read as a fresh idea. Counter-case: "A pantry list for my wife" (user, no features) is not vague and reaches the restate card.
- FDP-8 (auto, R7): input "A crew app with sign-in and payments and a database" gives, at send, a warning card "This is too big for a first version", body "It needs sign-in, payments and a server and a database, which is more than a first version can do.", then "I can write up a smaller first version that leaves out sign-in, payments, sharing and anything that needs the internet." with "Try the smaller version" (primary) and "Start over". Two reasons read "sign-in and payments". Tapping Try the smaller version queues one run. COPY-4 to COPY-6 never trigger it.
- FDP-9 (manual, kit ask K2): after the pin bump, the user's message bubble has no 2 px accent border (cause: `MessageList.tsx` style `mine` has `borderWidth: 2` in the kit). Check in a shot at 360 and 1280, light and dark.
- FDP-10 (auto, R9 app side): in the run timeline, the row for Queued reads "Done" once Specifying has started; the current row reads "Working"; later rows "Waiting". Never "Queued: Working" after the second state.
- FDP-11 (manual): R3 slice check on a real shot at 360x640 after the kit fix: the newest card's top is at least 8 px below the list top. Until then the app keeps replies short and does not claim it is fixed.

## Asks (not built here)
Building Blocks thread (or its owner), K1 to K6: K1 R3 scroll the newest card 12 px inside the list and never clip its top (P0; keeps the score under 8 until done); K2 R8 user bubble neutral fill, 1 px at most (FDP-9); K3 R10 composer grows to about 6 lines, disabled state with placeholder; K4 R11 hide or move the "New chat" row (the app then owns Start over); K5 R13 one 16 px chat gutter token; K6 R14 180 ms fade and 8 px rise, off under reduced motion; also R9 step-list component for a later round.
Top-bar thread (`tools/mvp-front-door.mjs`): T1 optional: use the COPY-16..19 headline and the sign-in / payments / "a server and a database" map in `noCard`, so the contract and the app agree; T2 optional: add "video" as a too-big word. The app does not wait for either.

## Done means (public side)
README or status line for the front door, `docs/evals/front-door-weak/` after shots, HANDOFF line, and the portfolio card copy (positioning) are checked after M6.5. States: merged, deployed (Pages, needs Chase's go) and seen on a phone (FDT-26) are recorded separately; claim only "front door shows examples and an idea file on a fake runner" until all three.

Rollback: revert the merge commit of the step and let Pages redeploy; each step is one PR so one revert undoes one step.
Claim parity: FDP-12 (auto) checks that every string the public page or README quotes from the front door equals the COPY doc.
FDP-13 (auto, phone budget): at 360x640 the first screen, with the three examples, is at most 2 screens tall and the first example button is visible without scrolling.
FDP-14 (auto, empty): empty or whitespace-only input sends nothing and shows no vague card; the vague card is only for non-empty text.
lint-ok: SL-7 nothing is released to a registry; FDP-12 checks the quoted strings against the COPY doc, which is the claim source here.
lint-ok: SL-2 the empty case is FDP-14 (whitespace-only input).
lint-ok: SL-6 no sign-in or owner-only behavior changes here; "sign-in" is only a word in a too-big test input.

## Not doing
R9 step-list component, R12 link (Chase supplies the URL), wordmark (R8, needs a decision), Open-the-app flow.

```spec
verdict: ready
bet: A hiring manager on a laptop sees what the front door makes in 30 seconds; it worked when a ux-reviewer round 3 scores 7 or more at 1280x800 and 360x640
step: M6.1 | Centered 720 px column | FDP-1 green 3x | 1 session
step: M6.2 | One primary per card, settings card shortened | FDP-5 and FDP-6 green 3x | 1 session
step: M6.3 | Vague and too-big cards, per-step placeholders | FDP-7, FDP-8 and FDP-3 green 3x | 1 session
step: M6.4 | Three examples, idea file on the result card, new subtitle | FDP-2, FDP-4 and FDP-3 green 3x | 1 session
step: M6.5 | Run rows read Done, Working, Waiting; after shots and ux-reviewer round 3 | FDP-10 green and the shots re-taken | 1 session
step: M6.6 | Pin bump after the kit asks land | FDP-9 and FDP-11 pass on shots | 0.5 session
criterion: FDP-1 | auto | Given 1280x800, when any step shows, then no element but the page background is wider than 720 px and the column is centered within 1 px
criterion: FDP-2 | auto | Given the first card, when "A habit tracker for my own mornings that can log a habit, show a weekly streak and remind me at night." is tapped, then the restate card shows 2 filled fields and no vague card
criterion: FDP-3 | auto | Given the first card, then the placeholder is "Or describe your own idea" and while running it is "Running. Nothing to type yet"
criterion: FDP-4 | auto | Given a finished pretend run, then the headline is "Your idea file is ready" and the buttons are "Copy idea file", "Change the idea", "Start over" in that order
criterion: FDP-5 | auto | Given any card with 2 or more buttons, then exactly 1 is primary
criterion: FDP-6 | auto | Given the output settings card, then no line contains "Coming later" and "Use defaults and run" is primary
criterion: FDP-7 | auto | Given the input "app", then the card reads "I need a bit more" with the buttons "Add detail" and "Start over" and no "Looks right"
criterion: FDP-8 | auto | Given "A crew app with sign-in and payments and a database", then the card reads "This is too big for a first version" at send
criterion: FDP-9 | manual | Given a shot at 360x640, then the user bubble has no 2 px accent border
criterion: FDP-10 | auto | Given states queued then specifying, then the Queued row reads "Done" and Specifying reads "Working"
criterion: FDP-11 | manual | Given each step at 360x640 after the kit fix, then the newest card top is at least 8 px below the list top
criterion: FDP-12 | auto | Given the front door strings quoted in the README, then each equals its COPY doc string and 0 differ
criterion: FDP-13 | auto | Given 360x640, then the first screen is at most 2 screens tall and the first example is visible
criterion: FDP-14 | auto | Given the input "   ", then no card is added and no vague card shows
cut: R9 step-list component and R8 wordmark | kit work and a naming call, not needed for the 4 to 7 move
cut: R12 pipeline link | Chase has not given the URL and none is invented
cut: Any edit to tools/mvp-front-door.mjs | owned by the top-bar thread; T1 and T2 are requests only
risk: The newest card is still clipped at 360x640 because R3 lives in the kit | FDP-11
risk: Idea-file strings ship before the file is shown and claim something untrue | FDP-4
risk: A too-big or vague trigger blocks a legitimate example idea | FDP-2
handoff: qa-tdd | failing tests FDP-1 to FDP-8 and FDP-10 per step, and note edits to old tests that assert "Coming later" | red for the right reason, then green 3x
handoff: engineer | build M6.1 to M6.5 in apps/front-door only | FDP tests green 3x
handoff: positioning | approve the settings card title and defaults line | words approved before M6.2 ships
handoff: ux-reviewer | round 3 with after shots | score and findings on the same 10 shots
lane: ui
touches: live
```
