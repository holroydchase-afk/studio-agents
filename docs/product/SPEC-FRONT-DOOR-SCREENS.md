# SPEC: MVP-o-matic front door, the screens

Status: draft for Chase, Dec 1. Code PMT. Parent: `docs/product/SPEC-MVP-CHAT.md` section 11 (CHAT-11, CHAT-12, CHAT-14 are the screen criteria there; this spec makes them testable and adds FDS-1..FDS-24). Contract: `tools/mvp-front-door.mjs` (restate, questions, applyAnswers, toIdeaFile, resultCard, noCard, fakeRunner, githubQueueRunner, guardedSubmit, runConversation, stepActions). This spec edits nothing under `tools/`.

## 1. Goal fit
Serves the parent bet: Chase sends an idea from his phone without a terminal and sees a result card. It serves CHAT-11/12/14 and the studio rule "Hearth is the source of truth, nothing generic stays in the product" (a generic chat block already exists in Building Blocks, so the screens reuse it). Chase's calls, as given today: GitHub queue, Chase only, tap to run, runner swappable, screens on the Building Blocks `/chat` block, no gluestack, "runs on a phone" only after phone proof.

**Buy, reuse, build call.** Reuse: `/chat` (`ChatScreen`, built-in `InfoCard`, `ChoiceButtons`, `SimpleForm`, `createFakeChatAdapter`) and the finished contract. Build: one small Expo app and one `ChatAdapter` that wraps the contract. Skip: any new component kit, any new chat UI, any hosting.

## 2. What the repo says (read before specifying)
- Building Blocks `package.json` is 0.2.0 and `docs/chat/README.md` plus GETTING-STARTED list `/chat`, but **the remote has only the tag v0.1.0**. `docs/RELEASE-0.2.0.md` says to pin the tag v0.2.0; that tag does not exist on the remote. `/chat` is not in v0.1.0. So the pin is a full commit of main until the tag is cut (decision below). The commit I read is on main at the time of writing; the engineer re-reads the remote head before pinning.
- Peer pins from the vendor package: Expo `~58.0.19`, React `19.3.0`, React DOM `19.3.0`, React Native `0.88.0`, `react-native-web ~0.21.0`, `react-native-safe-area-context ~5.10.1`, plus the Expo modules it lists. Chat needs Expo, React, React Native, react-native-web and safe-area-context at least; the architect confirms the exact set from the vendor page, never from this spec ("Versions from the vendor").
- **Two real blockers in the contract for a browser build.** `tools/mvp-front-door.mjs` imports `SECRET_LINE` from `tools/mvp-intake.mjs`, which imports `node:fs`, `node:path` and `node:url` at the top; a web bundle fails or needs stubs. And `restate` calls `Buffer.byteLength`, and `Buffer` does not exist in a browser, so the first tap would crash. Both are one-line-class fixes in `tools/` (move the secret patterns to a pure file; use `TextEncoder`). This spec does not edit `tools/`; it makes the fix a separate step (M2.1) with its own red test.
- **`githubQueueRunner` cannot run in the browser.** It needs `io` that writes `ideas/<id>/README.md` and reads four JSON files from the private sandbox repo, and that needs a token. A token must never ship in a web export (parent spec section 9, option A: "one small server function that holds a single scoped token"). So until the architect picks the host, the screens run on `fakeRunner` only, labeled as a demo in the app, and the real runner is the last step behind a hosted `io`.
- Easy view: `docs/RELEASE-0.2.0.md` says Easy view is "set aside and comes back later as an opt-in preset"; `ThemeProvider` still takes `easyView`. FDS-16 depends on that prop still working in the pinned commit; the engineer checks first.
- The parent spec's CHAT-n IDs are taken (CHAT-1..14). New IDs here are FDS-n.
- Phone proof for the generated app is still pending (HANDOFF, CA-17). This app is not generated; its own phone proof is a named step, not a claim.

## 3. Screens (one conversation, built from the three built-ins)
The app is one `ChatScreen`. The adapter replays the contract; every card is an event of kind `InfoCard`, `ChoiceButtons` or `SimpleForm`. Nothing the app shows comes from a model.

| Step | Contract call | Built-in | Buttons (`stepActions`) |
|---|---|---|---|
| first | none | `InfoCard` "Tell me the idea in a few sentences." (composer is the text box) | send |
| restate | `restate(text)` | `InfoCard` "Here's what I heard" with the five fields | Looks right, Fix it, Run it now |
| question (up to 3, one per card) | `questions(restated)` | `ChoiceButtons` (likely answers plus **Skip** chip) | answer, Skip, Run it now |
| fix it | none | `SimpleForm`, one text field per contract field | Save, Run it now |
| assumed | `applyAnswers` | `InfoCard` "I assumed" list | Run it now |
| running | `progress` | `InfoCard`, one line per state | none (read only) |
| result | `resultCard` | `InfoCard` plus gate lines | Open the app, Start over |
| no | `noCard` | `InfoCard` tone warning, then `ChoiceButtons` "Try the smaller version" | Try the smaller version, Start over |

Tap to run: the send is the tap. Nothing starts a run on its own; "Run it now" is on every screen after the first, and the run starts only from a tap (Chase's call, parent section 9 decision 3).

## 4. The adapter
`createFrontDoorAdapter({ runner, sender, allowedSenders, now })` implements `ChatAdapter.stream` and is the only file that knows both sides. Rules: it is rebuilt from the message list each call (no hidden state beyond the runner), it accepts only user text, button taps arrive as user text from `ctx.send`, and an unknown or empty tap re-shows the current card instead of failing. Runner is injected, so `fakeRunner`, `githubQueueRunner` (with an `io` behind the server function) or a hosted runner swap with no screen change; FD-32 in the contract tests already proves that on the Node side, and FDS-4 proves it on the adapter. The production build never imports `createFakeChatAdapter`; it is for tests and the Storybook-style harness only.

## 5. Cut line (build order, stop at each line)
In v1 of the screens: the eight screens above, Chase only, fake runner labeled as a demo, web export that loads, Easy view as an opt-in switch, 17 pt and 48 pt, 360 by 640 fit.
Not now: the real GitHub runner and any server function (needs architect and Chase's go), history, push, voice, uploads, sharing links, multiple queued ideas, native store builds, gluestack, a new theme, any analytics, hosting or deploy (Pages deploy waits for Chase).
Build order, one PR each: M2.1 contract is browser-safe; M2.2 app skeleton and pin, web export loads; M2.3 adapter and the first four steps (first, restate, questions with Skip, Run it now); M2.4 assumed list, running states, result card, No card; M2.5 Easy view switch and the size and fit checks; M2.6 phone proof by a person (named step). Real runner is M3, not scoped here.

## 6. Dependency question for architect (answer in one written note before M2.2)
1. Pin: a full commit of Building Blocks main versus asking its thread to cut v0.2.0 now. Recommend: ask for the tag and pin a commit until it exists; never `main`.
2. Expo 58, React 19.3.0, React Native 0.88.0 and `react-native-web ~0.21.0`: confirm against the vendor's live page (not memory) and that Expo's web export works with this set.
3. Confirm a single `package.json` in `apps/front-door` (own lockfile) with nothing added to the root, and that `tests/check.sh` and CI ignore `apps/front-door/node_modules` and the export folder (repo-wide greps scan the tree, e.g. the link and id check, so `node_modules` must be git-ignored and installed only in the app job or a separate workflow).
4. Importing `../../tools/mvp-front-door.mjs` from outside the app root: Metro `watchFolders` versus a prebuild copy. Recommend a Metro `watchFolders` entry and no copy, so the contract stays single source.
5. Any new runtime dependency needs a one-line reason; expect none beyond the vendor peers.
6. The CI job is new (a workflow): one separate job, path-filtered to `apps/front-door/**`, so tooling CI stays fast.

## 7. Acceptance criteria (each a test a qa-tdd test could assert)
Test homes: adapter and card logic in `apps/front-door/tests` (Node test runner on the adapter, plus React Native render tests for screens); web export check as a script; sizes read from rendered styles. Clock and ids are injected and pinned; no test reads today's date.

Cards and flow (auto):
- FDS-1 first screen shows the prompt "Tell me the idea in a few sentences." and a text box; send is enabled only when the trimmed text is non-empty.
- FDS-2 `restate` of "A pantry list app for my wife. She can add items, check them off and share the list. She keeps forgetting what we already have at home." renders one restatement card whose five fields match the contract output, with buttons "Looks right", "Fix it", "Run it now".
- FDS-3 a draft with all five fields filled shows 0 questions and goes straight to the "I assumed" card with 0 items.
- FDS-4 the same text run through `fakeRunner`, a `githubQueueRunner` over an in-memory `io`, and a hosted stub gives the same card kinds in the same order (the adapter has no runner-specific branch).
- FDS-5 at most 3 question cards appear for a draft missing 5 fields, one per card, ranked success, user, features.
- FDS-6 every question card has a "Skip" chip; tapping it on all 3 starts 0 further prompts and the assumed card lists 3 "I assumed" lines.
- FDS-7 "Run it now" is present on every card after the first (restate, each question, fix-it, assumed) and absent from the first card, the running card and the result card.
- FDS-8 "Run it now" with unanswered questions queues the idea once with defaults, the assumed list shows each default, and a second tap on "Run it now" queues 0 more ideas.
- FDS-9 "Fix it" opens a form with 5 fields prefilled; saving an empty success field -> the field keeps the contract default and the assumed list says so, never a blank.
- FDS-10 the running card shows only states in the order queued, specifying, building, checking, done with 0 repeats and 0 backwards steps when the fake runner replays the first-run script.
- FDS-11 an unreadable run shows "I can't see the run." and never a made-up stage; a plan-limit stop shows "Paused" and the word resume.
- FDS-12 the result card for a built run shows the headline, time in whole minutes (7.4 minutes shows "about 7 min", 0.4 shows "under a minute"), "tokens: not measured" when tokens is 0, each gate with pass, fail or pending, and "Phone proof pending." and never the phrase "runs on a phone" while the phone-proof gate is pending.
- FDS-13 an idea needing accounts and payments gives a No card with 1 reason and a smaller version, shows a "Try the smaller version" button, and 0 ideas are queued; tapping it re-submits the smaller text once.
- FDS-14 pasted text containing "sk-" followed by 24 letters is refused with "That looks like a key or password. Remove it and send again." and the value appears nowhere in the rendered tree, the message list or any stored record.
- FDS-15 a sender not on the allowed list gets "For now, only the person who set this up can send ideas." and 0 queue writes; an empty allowed list refuses everyone.

Accessibility and size:
- FDS-16 (auto) with Easy view on every text style renders at 17 or more; with it off, body and button text are 17 or more and only secondary words are smaller. Easy view is a switch, off by default for Chase, remembered only in the browser, and the switch itself has a word label.
- FDS-17 (auto) every tappable control reports a hit target of at least 48 by 48 and has an accessibility label equal to its visible word; no control is an icon alone.
- FDS-18 (auto) no gesture-only action: every action a swipe or long press could do is also a visible button.
- FDS-19 (manual) at 360 by 640 the first screen shows the prompt, the text box and the send button without scrolling; with the keyboard open the text box and send stay visible; the longest card (result with 8 gates) scrolls and its buttons are reachable. Record a screenshot at 360 by 640.
- FDS-20 (manual) on a real phone, run one idea from first screen to result card with Easy view on and off -> Chase writes the outcome line in HANDOFF; only then may any copy say the app runs on a phone.

Web export, privacy, honesty:
- FDS-21 (auto) `expo export --platform web` exits 0 and the exported page loads in a headless browser with 0 console errors and 0 network requests other than its own files (no analytics, no fonts from a CDN, no calls to a model).
- FDS-22 (auto) the bundle contains no import of `node:fs`, `node:path` or `Buffer`, and `restate` runs in the browser with a 20,481-byte input -> "That is too long. Keep it to a few sentences." and not a crash.
- FDS-23 (auto) the idea text is not written to localStorage, the console or any URL; after a finished run, reload -> the transcript is gone and only the Easy view setting remains.
- FDS-24 (auto) the demo build shows the words "Demo: this runs a pretend pipeline." on the first screen while the runner is `fakeRunner`, and the production adapter file never imports the fake chat adapter.

## 8. Edge cases named up front
Empty and whitespace-only text; text of exactly 20,480 bytes and one byte over; non-ASCII and emoji text (byte count, not characters); a secret split across lines; the same button tapped twice; a tap on a card from an older message (read only, via `readOnly`); a runner that throws on submit, on status, or on result; a result that never arrives within `maxPolls` ("Still running: not finished yet."); a ledger that goes backwards; phone-proof gate absent, pending, pass and fail; time null; more than 8 gates and more than 20 dependencies (capped by the contract); an offline browser when the runner is the real one (later). Rounding rule: times are shown in whole minutes from the receipt and never summed from rounded parts (FDS-12 uses 7.4 and 0.4, whose rounded sum 7 + 0 differs from the rounded total 8). Phone screen budget: first screen fits in 360 by 640; first meaningful paint of the exported page within 3 seconds on a mid phone over a normal connection, measured, and the number recorded.

## 9. Measures
Signal 1: Chase completes one fake run on his phone with Skip on every question, unaided (FDS-20). Signal 2: taps to a result card with all Skips is at most 5 (send, Run it now or 3 Skips, then Open). With the settings step on (SPEC-FRONT-DOOR-SETTINGS FDX-8) the default path is 4 taps counting from Send (Send, Looks right, Run it now, Use defaults and run), one more than before. Signal 3: 0 console errors on load (FDS-21). "Feels easy" is not evidence.

## 10. Done means (three states, recorded separately)
- **Merged:** each M2.n PR merged on green. Recorded in the PR and HANDOFF. Claim allowed: "front-door screens on a fake runner".
- **Deployed:** a web export hosted somewhere. Not in scope; needs Chase's go and an architect note. No hosting is claimed.
- **Checked on a phone:** FDS-20 line in HANDOFF. Until then the README and status may say "contract, fake pipeline and screens, phone proof pending" and never "chat works" or "runs on a phone".
Stale on completion: `docs/product/SPEC-MVP-CHAT.md` section 11 (screens line) and section 13; `docs/mvp-o-matic-plan.md` question 2; the pipeline SKILL "MVP-o-matic runs" intro; the HANDOFF status line; a new `apps/front-door/README.md` (new file, not a stale one). Rollback: revert the merge commit; the app is a separate folder with its own package, so reverting leaves tools and root CI untouched.

## 11. Feedback and new-rule trap checks
Hits on the secret scan are not reviewed or logged (text is never kept), so there is no mark-as-wrong loop; a false refusal shows the same sentence and the person can edit and resend. Pattern-only: the scan misses prose such as "my password is hunter2hunter2", so the first card keeps saying not to paste keys or passwords and no copy calls the check complete. Samples vs real source: every run in this spec is on a fake; the first run through the real GitHub queue is a named later step (M3.1, needs the architect's host and Chase's go) and must be isolated per item (a bad ledger file shows "I can't see the run" for that idea only).

lint-ok: SL-6 v1 has one allowed sender (Chase); there is no signed-out or other-user case until the public decision; FDS-15 covers the refused sender.
lint-ok: SL-7 no README claim or release ships with this spec; section 10 limits the wording until FDS-20 is recorded.

```spec
verdict: needs-decision
bet: Chase sends an idea from his phone through chat screens built on Building Blocks and sees a result card, with Skip on every question and Run it now on every screen after the first; it worked when one fake run goes from first screen to result card on his phone in at most 5 taps with 0 console errors
step: M2.1 | Make the front-door contract browser-safe (secret patterns in a pure file, no Buffer) | FDS-22 green 3x | 0.5 session
step: M2.2 | Architect note, then app skeleton at apps/front-door with its own package, the pin, web export loads | FDS-21 and FDS-24 green | 1 session
step: M2.3 | Adapter plus first four steps: prompt, restatement, up to 3 questions with Skip, Run it now | FDS-1 to FDS-9 green 3x | 1 session
step: M2.4 | Assumed list, running states, result card, No card with the smaller version | FDS-10 to FDS-15 green 3x | 1 session
step: M2.5 | Easy view switch, 17 pt and 48 pt checks, 360 by 640 fit | FDS-16 to FDS-19 and FDS-23 green, screenshot saved | 1 session
step: M2.6 | One fake run on Chase's phone with the outcome recorded in HANDOFF | FDS-20 recorded | 0.5 session
criterion: FDS-1 | auto | Given the first screen, when the text is whitespace only, then send is disabled and 0 messages are sent; with "a pantry list app" then send is enabled
criterion: FDS-2 | auto | Given a fixed clock of 2026-12-01 and the pantry idea text, when restate runs, then 1 restatement card shows 5 fields and the buttons "Looks right", "Fix it" and "Run it now"
criterion: FDS-3 | auto | Given a draft with all 5 fields filled, when questions run, then 0 question cards appear and the assumed card has 0 items
criterion: FDS-4 | auto | Given the same text on fakeRunner, githubQueueRunner over in-memory io and a hosted stub, when the conversation runs, then the card kinds come in the same order on all 3
criterion: FDS-5 | auto | Given a draft missing 5 fields, when questions run, then at most 3 question cards appear in the order success, user, features
criterion: FDS-6 | auto | Given 3 question cards, when Skip is tapped on each, then 0 further prompts appear and the assumed card lists 3 "I assumed" lines
criterion: FDS-7 | auto | Given a fixed clock of 2026-12-01 and every card after the first, when the buttons are listed, then "Run it now" is on each and absent from the first, running and result cards
criterion: FDS-8 | auto | Given a fixed clock of 2026-12-01 and 2 unanswered questions, when "Run it now" is tapped twice, then 1 idea is queued, the defaults are listed, and the second tap queues 0
criterion: FDS-9 | auto | Given the Fix it form with the success field emptied, when saved, then the field keeps its default and the assumed list says "I assumed success means" with that default
criterion: FDS-10 | auto | Given the fake runner script queued, specifying, building, checking, done, when polled, then the states shown are exactly those 5 with 0 repeats
criterion: FDS-11 | auto | Given an unreadable run and a plan-limit stop, when polled, then the screens show "I can't see the run." and "Paused" with the word resume, and no made-up stage
criterion: FDS-12 | auto | Given a receipt with 7.4 minutes, tokens 0 and a pending phone-proof gate, when the result card renders, then it shows "about 7 min", "tokens: not measured", "Phone proof pending." and never "runs on a phone"
criterion: FDS-13 | auto | Given an idea needing accounts and payments, when run, then a No card with 1 reason and a "Try the smaller version" button shows, 0 ideas are queued, and tapping the button queues 1
criterion: FDS-14 | auto | Given text with "sk-" followed by 24 letters, when sent, then "That looks like a key or password. Remove it and send again." shows and the value appears in 0 places in the tree, messages or storage
criterion: FDS-15 | auto | Given a fixed clock of 2026-12-01 and a sender not on the allowed list and an empty allowed list, when sending, then both show "For now, only the person who set this up can send ideas." with 0 queue writes
criterion: FDS-16 | auto | Given Easy view on and off, when text styles render, then every Easy style is 17 or more, body and buttons are 17 or more when off, and the switch is off by default with a word label
criterion: FDS-17 | auto | Given every tappable control, when measured, then each hit target is at least 48 by 48 and its accessibility label equals its visible word
criterion: FDS-18 | auto | Given every swipe or long-press action, when listed, then each also has a visible button and the count of gesture-only actions is 0
criterion: FDS-19 | manual | Open the first screen at 360 by 640 with the keyboard open -> the prompt, text box and send button are all visible in at most 1 screen tall with 0 scrolling and a screenshot is saved
criterion: FDS-20 | manual | Run one fake idea on Chase's phone from first screen to result card -> 1 result card shows in at most 5 taps and Chase records the outcome line in HANDOFF
criterion: FDS-21 | auto | Given the web export, when loaded in a headless browser, then the export exits 0 with 0 console errors and 0 requests outside its own files
criterion: FDS-22 | auto | Given a 20,481-byte idea in the web bundle, when restate runs, then "That is too long. Keep it to a few sentences." shows, 0 crashes, and the bundle has 0 imports of node:fs or Buffer
criterion: FDS-23 | auto | Given a finished run, when the page reloads, then 0 idea text remains in storage, console or URL and only the Easy view setting is kept
criterion: FDS-24 | auto | Given the demo build on fakeRunner, when the first screen shows, then "Demo: this runs a pretend pipeline." is visible and the production adapter imports 0 fake chat adapters
cut: Real GitHub runner and server function | needs the architect's host and Chase's go; screens prove on a fake first
cut: Deploy or hosting of the web export | a live change waits for Chase's go; no claim without it
cut: History, push, voice, uploads, sharing, queued ideas | not on the path to one idea working end to end
cut: gluestack and any new component kit | Chase's call; the chat block already has the built-ins
cut: Native store builds and any phone-runs claim | only after FDS-20
risk: The contract imports node:fs and uses Buffer, so the web bundle fails or crashes on the first tap | M2.1
risk: Building Blocks v0.2.0 tag does not exist on the remote, so a tag pin fails to install | M2.2
risk: A token for the real runner ends up in the web bundle | FDS-21
risk: Screens over-claim phone support before proof | FDS-12
risk: Easy view is set aside in 0.2.0 and the prop is changed or removed in the pinned commit | FDS-16
risk: A new app tree slows or breaks tooling CI | M2.2
decision: Pin Building Blocks by full commit until its thread cuts the v0.2.0 tag | Yes, pin the commit and ask that thread for the tag; never track main
handoff: architect | written note on the pin, vendor-checked Expo and React versions, Metro watchFolders and CI isolation | answers to the 6 questions in section 6
handoff: qa-tdd | failing tests for FDS-1 to FDS-18 and FDS-21 to FDS-24 in apps/front-door/tests, plus the red test for FDS-22 in tests/ for M2.1 | red for the right reason
handoff: engineer | build M2.1 to M2.5 in order, one PR each | FDS-1 to FDS-24 green 3x except the manual FDS-19 and FDS-20
handoff: ux-reviewer | review the eight screens, the Skip chips and the No card wording | no P0 or P1 on FDS-6, FDS-7 and FDS-13
handoff: privacy-security | review the secret scan limits, storage and the no-token rule | no P0 or P1 on FDS-14, FDS-21 and FDS-23
```
