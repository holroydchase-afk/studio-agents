# SPEC: front door settings and prototype first (M5)

Code: `FDX`. Status: draft, Dec 2. Builds on `SPEC-FRONT-DOOR-SCREENS.md` (FDS), `SPEC-FRONT-DOOR-TOPBAR.md` (FDT) and `SPEC-RUNNER-CONFORMANCE.md`. `SPEC-MVP-DRIVER.md` is not on main, so every driver line below is a request, not a fact. This spec edits nothing under `tools/`; the front-door edits are later PRs.

## 1. Goal fit
Chase (Dec 2): let the user pick React Native, HTML or Next.js, the hosting, and full app versus a web prototype; "we may want the pipeline to build a prototype for direction". Serves the top-bar bet (a run that looks chosen, not canned) and "deep, not wide": three settings, each skippable in one tap, no new component kit.

**Buy, reuse, build.** Reuse: Building Blocks `ChoiceButtons` (1 to 6 choices, label 1 to 40 characters, `quiet` variant for Skip-like taps), the flow's card model, `toIdeaFile`. Build: one pure module, `apps/front-door/src/settings.ts`. Skip: a settings screen, a form, any second component kit.

## 2. Is React Native still the move?
Yes, for a full app; no, as the only answer. Keep Expo and React Native as the default for full apps: Hearth parity, one codebase for iPhone, Android and web export (Expo SDK 58, React Native 0.88, checked in `NOTE-FRONT-DOOR-STACK.md`), and Building Blocks and gluestack both target React Native with web export. gluestack v5 stays provisional (Chase: "come back to gluestack"). A web prototype for direction is cheaper (no phone build, no store, a link to share), but it proves the idea, not the app: it is throwaway and says nothing about phone fit or offline. So the pipeline offers both: prototype to decide, Expo to ship. Cost of being wrong is low: the stack is one setting. Not claimed: that Next.js or plain HTML builds pass the same gates; that is M5.6 evidence.

## 3. What the repo says
- The run text is the only thing `submit(ideaText)` takes (`tools/mvp-front-door.mjs`). A typed `settings` object therefore travels in two places: as a `## Settings` section of the idea file today (works with the current runner), and as a `settings` field on submit once the driver accepts it (request R1).
- `tools/mvp-intake.mjs` pins the idea file layout (User, Problem, Features, Not in v1, Success) and refuses odd sections in some cases; whether it accepts `## Settings` is unknown, so FDX-12 tests it and R2 asks for the change.
- FDS signal 2 says "result in 5 taps or fewer with every question skipped". One settings card adds one tap (Use defaults and run), so the signal becomes 6 counting from the idea screen; counting from Send (the review's count) the default path is 4 taps (Looks right, Run it now, Use defaults and run, plus Send), against 3 before (FDX-8). SPEC-FRONT-DOOR-SCREENS section 7 is stale on that line when this ships.
- STATES in the contract are queued, specifying, building, checking, done, partial, no. There is no pause state, so prototype first cannot be built without the driver (R3).
- Samples only: the front door has run on `fakeRunner` only. Which stacks the real runner can build is unknown; availability is a parameter, not a guess (FDX-5).

## 4. Settings and defaults
| Setting | Choices | Default |
|---|---|---|
| Output | Full app; Quick web prototype; Prototype first, then full app (coming later until R3 lands, not selectable) | Full app |
| Stack | Expo / React Native; Plain HTML; Next.js | Full app: Expo. Prototype: Plain HTML |
| Hosting | Hosted by us; Rented box (coming later, not selectable) | Hosted by us |
Rules: explicit picks stick; unpicked settings are recomputed from the output type. Plain HTML or Next.js for a full app is allowed and gets one note line ("a web app, not a phone app"). Choices that are not built are named in the card text and are not buttons, so there is nothing to tap by mistake. Plain HTML is the prototype default (no build, fastest, one file to share); Next.js stays one tap away. Flipping the global default to prototype first is M5.7, after the path is proven.

## 5. Cards (all ChoiceButtons, standard 44 pt targets, no Easy view; FDT-14 applies)
After "Run it now" on the assumed card the flow shows up to three cards, one per setting, in order Output, Stack, Hosting. Each has at most 4 choices: the real options plus, on the output and stack cards only, "Use defaults and run" (quiet variant, last). The hosting card has one real choice, so it has one button and no Use defaults (FDX-UX-R3). Card 1 is titled "Before it runs: full app or a quick web prototype?" and lists "Defaults: Full app, Expo / React Native, hosted by us."; the stack card says "Expo is the default for a full app; plain HTML for a prototype." Each note is its own sentence ("Coming later: Rented box.", "Note: this is a web app, not a phone app.") and the chat prompt puts each on its own line (FDX-UX-R1, R2, R6). In the running timeline the settings line comes first, then a blank line, then the five stage rows (FDX-UX-R4). The default option is first and is the one primary. Use defaults and run on a card fills every setting not yet picked, then runs. Start over is typed, as on other cards with no spare button. The running card and the morning card show one line from `settingsLine`, e.g. "Settings: Full app, Expo / React Native, hosted by us."

## 6. Prototype first (request to the top-bar thread, which owns the runner interface and `tools/mvp-front-door.mjs`; I do not edit them)
The driver must support:
- R1 `submit(text, { settings })` and echo the settings in the receipt.
- R2 `mvp-intake check` accepts an optional `## Settings` section (3 labelled lines) and refuses unknown values.
- R3 A two-phase run: a prototype stage (web, small token cap), then a new state `awaiting-direction` that stops the queue slot, then `resume(id, "build" | "change")`. A new stage row "Prototype" in the ledger, with times.
- R4 The prototype result carries a text description and a screenshot or link, never a claim of phone proof.
- R5 Kill switch and plan limit stop either phase; a stop at the direction check is recorded as "stopped at direction check", not as a failure.
Front-door side: a direction-check card (ChoiceButtons, 2 choices: "Looks right, build the full app" primary, "Change direction"). Change direction reuses Fix it (FDS `changeIdea`), then a new prototype turn. Nobody answers: the card stays and the run stays paused; nothing builds until the tap.

## 7. Acceptance, edges and rounding
Test home: pure tests in `apps/front-door/tests` (Node test runner), card tests through the flow with an injected runner and clock. No clock reads today's date. No number is shown or summed here, so no rounding rule; the tap count is an integer. Edges: unknown value, missing key, null settings, the same choice twice, Use defaults on the last card, output changed after a stack pick, a runner with no capabilities, a key-shaped string in a value, an older settings card tapped (read only).
Merged, deployed, checked: merged = the M5.n PR on green; deployed = none, waits for Chase; checked on a phone = FDS-20. Until then the settings line says nothing about phones. Stale on completion: FDS section 7 (signal 2), `apps/front-door/README.md` (screens), the HANDOFF front-door lines. Rollback: revert the M5.n merge commit; with no `settings` the flow behaves as today (FDX-13).
New rule trap check: no scoring rule or classifier is added; the only combination rule is "explicit picks stick" (FDX-6).

lint-ok: SL-3 nothing public ships with this spec; section 7 limits the wording and gives the rollback.
lint-ok: SL-6 v1 has one allowed sender (Chase); FDS-15 covers a refused sender.
lint-ok: SL-7 no README claim or release ships with this spec.

```spec
verdict: ready
bet: Chase, then a staff PM, picks or skips three settings in at most 1 extra tap and sees the run follow the pick; it worked when the receipt line matches the pick and the all-defaults path reaches a result in 6 taps
step: M5.1 | Pure settings module: defaultSettings, applyChoice, validateSettings, settingsLine | FDX-1 to FDX-7 green 3x | 1 session
step: M5.2 | Settings cards in the flow before Run it now, with Use defaults | FDX-8 to FDX-10 and FDX-19 green 3x | 1 session
step: M5.3 | Settings into the idea file and the timeline and morning lines | FDX-11 to FDX-13 green 3x | 0.5 session
step: M5.4 | Send requests R1 to R5 to the top-bar thread and record its answer in HANDOFF | answer recorded | 0.5 session
step: M5.5 | Intake accepts the Settings section (top-bar thread or tools PR) | FDX-12 green 3x | 0.5 session
step: M5.6 | Prototype first with a fake two-phase driver and the direction-check card | FDX-14 to FDX-17 green 3x | 1 session
step: M5.7 | Phone check of the settings cards, then decide whether prototype first becomes the default | FDX-18 recorded in HANDOFF | 0.5 session
criterion: FDX-1 | auto | Given defaultSettings with no output, then it returns output "full-app", stack "expo", hosting "ours"; given output "web-prototype", then stack "html" and hosting "ours"
criterion: FDX-2 | auto | Given applyChoice of stack "nextjs" then output "web-prototype", then the stack stays "nextjs" because the pick was explicit; given only output "web-prototype", then the stack is "html"
criterion: FDX-3 | auto | Given validateSettings of { output: "banana", stack: "expo", hosting: "ours" }, null, and { stack: "nextjs" } with other keys missing, then the first two are refused with 0 throws and the third is filled from defaults and passes
criterion: FDX-4 | auto | Given a hosting value "rented-box" or output "prototype-first" with R3 not available, when validated, then it is refused with the reason "coming later" and the settings stay unchanged
criterion: FDX-5 | auto | Given capabilities that list only "expo", when stack "nextjs" is chosen, then it is refused and the stack card shows 1 real choice plus Use defaults and run, with "Coming later: Next.js." in the text and 0 buttons for it
criterion: FDX-6 | auto | Given applyChoice of the same value twice, then the second call returns an equal object and records 1 pick, and the input object is not changed
criterion: FDX-7 | auto | Given settings for a full app on Expo hosted by us, then settingsLine reads "Settings: Full app, Expo / React Native, hosted by us."; given a prototype on plain HTML, then "Settings: Quick web prototype, plain HTML, hosted by us."; given a key-shaped string as a value, then it is refused and appears in 0 places
criterion: FDX-8 | auto | Given the demo idea with every question skipped, when Use defaults and run is tapped on the first settings card, then the run starts with the defaults and a result card is reached in 6 taps or fewer
criterion: FDX-9 | auto | Given the settings cards, then each has 4 choices or fewer, the first is the primary, Use defaults and run is last with the quiet variant on the output and stack cards, the hosting card has 1 button and no Use defaults, and a second tap on an older card changes 0 state
criterion: FDX-10 | auto | Given output "Quick web prototype" picked on card 1, when card 2 appears, then its default is Plain HTML and picking Use defaults and run there sets stack "html" and hosting "ours"
criterion: FDX-11 | auto | Given settings of a prototype on Next.js, when the idea is submitted, then the idea file ends with a "## Settings" section of 3 lines and the submit text still passes toIdeaFile's other sections unchanged
criterion: FDX-12 | auto | Given an idea file with a "## Settings" section, when mvp-intake check reads it, then it exits 0; given a Settings value of "banana", then it exits 1 with a one-line reason
criterion: FDX-13 | auto | Given a run started with no settings object, then the flow, the idea file and the cards equal the current output byte for byte, so the diff has 0 changed lines
criterion: FDX-14 | auto | Given a fake two-phase driver and output "Prototype first, then full app", when the prototype stage finishes, then the run state is "awaiting-direction", the card has 2 choices and 0 build stages have started
criterion: FDX-15 | auto | Given the direction-check card, when "Looks right, build the full app" is tapped twice, then 1 resume call is made and the build starts once
criterion: FDX-16 | auto | Given "Change direction", then the Fix it card appears with the five fields as run, and after Save a new prototype turn starts and the old direction card is read only
criterion: FDX-17 | auto | Given a plan-limit stop during the prototype stage, then the timeline says "Stopped here" on the Prototype row, the stop text appears once, and 0 full-build stages are marked started
criterion: FDX-19 | auto | Given each settings card and the direction-check card at 360 by 640 with default text, then its height is at most 480 px, as in FDT-10
criterion: FDX-18 | manual | Open the front door on a real phone, pick Quick web prototype and Use defaults and run -> the settings line and result read cleanly in light and dark; Chase records 1 outcome line in HANDOFF
cut: Rented box hosting | not built and costs money; shown as coming later, not selectable
cut: A settings screen or free-text settings | three enum picks in the chat are enough and keep keys out
cut: Editing the runner interface or tools/mvp-front-door.mjs | owned by the top-bar thread; requests R1 to R5 only
cut: Prototype first as the default | needs proof first; decided in M5.7
cut: A new stack beyond Expo, plain HTML and Next.js | not asked for, adds test load
risk: The driver has no pause state, so prototype first cannot ship | M5.4
risk: The intake check refuses the Settings section and every run fails | FDX-12
risk: An unbuilt stack is selectable and a run fails silently | FDX-5
risk: The extra settings card breaks the 5-tap path and puts people off | FDX-8
handoff: qa-tdd | failing tests for FDX-1 to FDX-13 first, then FDX-14 to FDX-17 against a fake two-phase driver | red for the right reason
handoff: engineer | build M5.1 to M5.3, then M5.6 | FDX-1 to FDX-17 green 3x
handoff: architect | check the three stack options and the sandbox host's ability to build them | note before M5.6
handoff: ux-reviewer | review the settings cards and the direction-check card wording at 360 by 640 | no P0 or P1
handoff: positioning | wording for Rented box coming later and the settings line | no claim beyond a pretend run
handoff: architect | carry requests R1 to R5 to the top-bar thread, which owns the runner interface and intake | answer recorded in HANDOFF
lane: ui
touches: non-live
```
