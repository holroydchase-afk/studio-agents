# Front door polish review, round 3 (2026-12-04)

Hi Chase, I'm the ux-reviewer. I re-walked the front door after the polish as a hiring manager (staff PM or engineer, 30 seconds, no Easy view), on phone and laptop, light and dark.

Goal: "Re-walk the front door after the polish (SPEC-FRONT-DOOR-POLISH, my 4/10 review)". Build reviewed: `fdx-polish` @ 3d334e9, fresh `expo export --platform web`, served statically. Shots: `docs/evals/front-door-polish/` (49 files: `<step>-<WxH>-<theme>.png` plus `measures.json`), made by `apps/front-door/scripts/polish-shots.cjs` (new, not src). Steps: 1-first, 2-typed, 3-vague, 4-toobig, 5-restate, 5b-question, 6-assumed, 7-settings, 8-running, 9-result, 9c-result-end, 9b-copied; at 360x640 and 1280x800, light and dark. 0 console errors. Measured: column widths and left edges, composer height, button labels, clipboard text, placeholders. Estimated by eye: contrast, spacing. Not run: `ux-rules.mjs`, a real phone (keyboard behavior: confirm on device), motion (not watched). Source not edited.
Agents: ux-reviewer.

## Verdict: Needs changes. Score 5/10 (bar is 8)

The desktop frame, examples, idea file and copy are real progress. But on a phone the screen still shows the previous card after you tap, and that one defect decides the first 30 seconds.

- Hiring manager, laptop: 6/10. Centered 720 column, three examples, a clear idea file with a working Copy. The result card is still cut by the list and splits into four boxes.
- Hiring manager, phone: 4/10. Tap an example and the screen does not change: the new card is below the fold (`5-restate-360x640-light.png`). Same after every step.
- T1 five-second test: what it is: "Turn an idea into an app" plus subtitle, passes. What to do: tap an example, passes on desktop; on a phone the first card's prompt is scrolled off and the first example is half cut.

The critic's line: "I tapped the pantry one and nothing happened. Then I scrolled and found it. Did your nephew make this?"

## Round 2 findings in scope (WEAK-R*)
| ID | Status | Evidence |
|---|---|---|
| WEAK-R1 column | Fixed | `1-first-1280x800-light.png`: h1 at x=292, cards x=296, width 688, no element over 724 px wide in any step (`measures.json` wideMax 0); 360 unchanged. |
| WEAK-R2 examples | Fixed on laptop, partly on phone | Three example buttons, placeholder "Or describe your own idea", subtitle "Describe an app. A pretend pipeline acts out the build and gives you an idea file." (`1-first-1280x800-light.png`). At 360 the card title is scrolled off and example 1 is cut at the top (`1-first-360x640-light.png`; box 155-243 under a list edge at 194). Tapping an example reaches the restate card (verified, exact sentence). |
| WEAK-R4 idea file | Fixed, with rough edges | `9-result-1280x800-light.png`: headline "Your idea file is ready", "Idea file", the file text, buttons Copy idea file, Change the idea, Start over in that order. Copy sets "Copied" and the clipboard holds "# A pantry list / User: my wife..." (measured, `measures.json`). No time, token or check line. Rough edges in UX-R24. |
| WEAK-R5 one primary | Fixed | Filled primary on vague (Add detail), too-big (Try the smaller version), settings (Use defaults and run), result (Copy idea file); restate and assumed outline the primary (`7-settings-1280x800-light.png`, `9c-result-end-360x640-light.png`). |
| WEAK-R6 settings | Partly | Title "Full app or a quick web prototype?", no "Coming later", Use defaults and run is the filled primary. The defaults line is the same bold weight as the title, not lighter (UX-R26). |
| WEAK-R7 vague, too big | Fixed | `3-vague-360x640-light.png`: "I need a bit more", the exact body and example sentence, Add detail primary, Start over, no "Looks right". `4-toobig-360x640-dark.png`: "This is too big for a first version", "It needs sign-in, payments and a server and a database...", Try the smaller version. Reached by ordinary input at send. |
| WEAK-R13 gutter | Partly | Card edges match at 16. The bar and h1 sit 4 px left of the cards at both widths (x=12 vs 16 at 360; 292 vs 296 at 1280). |
| WEAK-R3 clipped card | Not fixed, worse | See UX-R23. Kit ask K1. |

## Walk (phone, numbered)
1. Opens the page. Header, "New chat" row, first card cut at the top, three examples, composer. (`1-first-360x640-light.png`)
2. Taps the pantry example. The screen still shows the three examples, one outlined. The restate card is below the fold; placeholder says "Tap a button above". Stops here: nothing visibly happened. (`5-restate-360x640-light.png`)
3. Every later step is the same: after "Looks right" the screen shows the previous card; "Use defaults and run" is not on screen when the settings card arrives.

## Changes
| ID | Pri | Rule | Where | Problem | Fix | Lives in |
|---|---|---|---|---|---|---|
| UX-R23 | P0 | G10, V10 (carries WEAK-R3) | 5-restate, 6-assumed, 7-settings at 360x640; 9-result at 1280x800 | The list does not bring the newest card into view. At 360 the newest card top is below the composer line (measured 650 on a 640-tall page after the example tap; 567 on the settings card) and the screen shows the previous card, still after 3 s. At 1280 the result opens with its file cut at "Success:" and the Copy button off screen. Where it does scroll, cards still lose their top line (`3-vague-360x640-light.png`). | Kit K1: on a new card, scroll so its top sits 12 px inside the list and never beyond; test at both widths that the newest card top is at least 8 px below the list top and that its first button is on screen. Until then do not claim the front door works on a phone. | Building Blocks `ChatScreen` |
| UX-R24 | P1 | G12, V1, G10 | 9-result, 9b-copied, both widths | The result is four boxes (timeline, "Your idea file is ready", the file, "About this run") and then "What next?". Tapping Copy adds a user bubble "Copy idea file", the "Copied" pill appears up in the file box, away from the tapped button, and Change the idea and Start over go grey with a Stop button showing (`9b-copied-360x640-light.png`). | One card: headline, idea file text in a mono block (V11 allows it for file text), the pretend note in a quiet line, then the buttons. Copy changes its own label to "Copied" for 2 s and posts no chat bubble. Keep the other two buttons live. | App `flow.ts` and card order; the echo bubble may be a kit ask |
| UX-R25 | P1 | T1, C2, FDP-13 | 1-first at 360x640 | First phone screen: the card's title "Tell me your idea in a few sentences." and the "A demo" line are scrolled off, example 1 is cut at its top, and the "New chat" row takes 44 px of the 640. A hiring manager sees fragments of buttons, not a start. | Open the list at its top on first load (K1); hide or move the New chat row (K4; the app already has Start over); target: card title visible and example 1 fully on screen at 360x640. | Building Blocks K1, K4 |
| UX-R26 | P2 | V1 | 7-settings, both widths | Title and defaults line are both 17 px bold. The spec asked for the defaults line lighter. | Defaults line regular weight and muted. | App |
| UX-R27 | P2 | G12 | 5-restate | A good example still prints "Not said: Works when, Problem, Left out" (field names as the product's list). | Say "Still open: how you will know it works" or leave the line off when the idea was reached through an example. | App `flow.ts` |
| UX-R28 | P2 | V7, V9 | 8-running, both widths | Run is still plain text "Queued: Working / Specifying: Waiting" (carries WEAK-R9) and the user bubble keeps a 2 px accent outline that reads like an error (WEAK-R8). I saw the first state only, so FDP-10 (Queued reads Done later) is not confirmed. | Kit step list and neutral bubble (K2); confirm FDP-10 with a later-state shot. | Building Blocks |

Still open, same ID as before: WEAK-R8 (bubble, K2), WEAK-R9 (step list), WEAK-R10 (composer is still 64 px: a 214 px idea scrolls inside it at 360, `2-typed-360x640-light.png`, K3), WEAK-R11 (New chat row, K4), WEAK-R12 (no pipeline link, needs Chase's URL), WEAK-R13 (bar gutter 4 px, app side), WEAK-R14 (motion not watched).

## What is a Building Blocks ask
K1 scroll slice (UX-R23, UX-R25, P0), K2 bubble outline (WEAK-R8), K3 composer growth (WEAK-R10), K4 New chat row (UX-R25), K5 chat gutter (WEAK-R13), K6 motion (WEAK-R14), step-list (WEAK-R9). The app side of this round is largely done; the 5/10 is the kit's.

## Cut list (C5)
- Cut the "Copy idea file" echo bubble and the three result boxes down to one card. Recommend: do it (UX-R24).
- Cut the "New chat" row. Recommend: do it once K4 lands.
- Cut "Not said: ..." on example-reached restate cards. Recommend: do it.

## Evidence
Before: `docs/evals/front-door-weak/` (4/10). After: `docs/evals/front-door-polish/` same step names, plus 5b, 9c and 9b. Pairs: R1 `1-first-1280x800-light` (before and after), R7 `9-vague-360x640-dark` (before) vs `3-vague-360x640-dark` (after), R4 `7-result-1280x800-light` vs `9-result-1280x800-light`. Measured: widths, left edges, placeholders, button order, clipboard, composer height. Inferred: contrast, spacing, motion.

## Acceptance criteria (qa-tdd)
- AC-R23 (auto): Given each step at 360x640 and 1280x800, When a card arrives, Then its top is at least 8 px below the list top and its first button is fully on screen.
- AC-R24 (auto): Given the result, Then there is one card with the file and the buttons, tapping Copy adds no chat bubble and shows "Copied" on the Copy button itself, and the other buttons stay live.
- AC-R25 (auto): Given 360x640 on first load, Then the card title is visible and example 1 is fully visible.
- AC-R26 (auto): Given the settings card, Then the defaults line has a lighter weight than the title.
- AC-R27 (auto): Given an example idea, Then no line starts "Not said".

## For Chase
Nothing needed from you. One URL later for WEAK-R12.
The 8 bar needs the kit's K1 fix; the app cannot reach it alone.

Hard rules checked: DARK-1 pass (dark shots follow prefers-color-scheme, page about #131210), DARK-4 pass (dark grey surface, off-white text, no pure black or white), DARK-5 pass (cards told apart by a hairline border, no shadow), CONTRAST-1 not verifiable (estimated by eye, not measured), CONTRAST-2 pass (outlines and composer border visible in shots; estimated), CONTRAST-3 pass (run state is words, not color alone), CLEAN-1 fail (UX-R25), CLEAN-2 pass (1 family), CLEAN-3 pass (warm neutral, one terracotta accent, green for success only), CLEAN-4 fail (WEAK-R13, UX-R23), CLEAN-5 pass (one filled primary per card)

```findings
verdict: Needs changes
score: 5/10
UX-R23 | P0 | G10+V10 | 360x640 restate, assumed, settings; 1280x800 result | Newest card is below the fold or cut; after tapping an example the screen shows the previous card, and the result's Copy button is off screen | Kit K1: scroll new card to 12px inside the list; test top 8px below list and first button on screen
UX-R24 | P1 | G12+V1+G10 | Result and copied, both widths | Result is four boxes; Copy adds a chat bubble, Copied shows away from the button, other buttons go grey | One card with mono file block and buttons; Copy relabels itself Copied for 2s with no bubble
UX-R25 | P1 | T1+C2 | 1-first 360x640 | Card title scrolled off, example 1 cut at the top, New chat row takes 44px | Open list at top, hide New chat row (K1, K4); title and example 1 fully visible
UX-R26 | P2 | V1 | Settings card | Defaults line same bold weight as the title | Regular weight, muted
UX-R27 | P2 | G12 | Restate card | Example idea prints "Not said: Works when, Problem, Left out" | Use "Still open: how you will know it works" or omit
UX-R28 | P2 | V7+V9 | Running card, user bubbles | Plain-text timeline and 2px accent bubble outline; FDP-10 later state not seen | Kit step list and neutral bubble; add a later-state shot
```

```uxrun
date: 2026-12-04
product: MVP-o-matic front door
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
flow: front-door | phone | docs/evals/front-door-polish
flow: front-door | laptop | docs/evals/front-door-polish
finding: UX-R23 | P0 | G10+V10 | docs/evals/front-door-polish/5-restate-360x640-light.png | Newest card below the fold or cut | Kit K1 scroll with a test
finding: UX-R24 | P1 | G12+V1+G10 | docs/evals/front-door-polish/9b-copied-360x640-light.png | Result split in four boxes, Copy echo bubble | One card, Copy relabels itself
finding: UX-R25 | P1 | T1+C2 | docs/evals/front-door-polish/1-first-360x640-light.png | Title scrolled off, example cut | Open at top, hide New chat row
finding: UX-R26 | P2 | V1 | docs/evals/front-door-polish/7-settings-1280x800-light.png | Defaults line same weight as title | Lighter weight
finding: UX-R27 | P2 | G12 | docs/evals/front-door-polish/5-restate-360x640-light.png | Not said line on a good idea | Still open wording
finding: UX-R28 | P2 | V7+V9 | docs/evals/front-door-polish/8-running-1280x800-dark.png | Plain timeline and outlined user bubble | Kit step list and neutral bubble
verdict: Needs changes
rechecked: yes
escalated: yes
escalation_reason: the subagent harness showed no token or cost figures, so tokens and cost_usd are 0 and unmeasured
```

```agentrun
date: 2026-12-04
agent: ux-reviewer
product: MVP-o-matic front door
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: Round 3 re-walk of the front door after the polish as a hiring manager, 360x640 and 1280x800, light and dark
tool: agent-guard | ok | kill ux-reviewer not tripped
tool: agent-guard | ok | cost: no token figure shown to this subagent, escalated
verdict: Needs changes
findings: 6
p0: 1
escalated: yes
escalation_reason: the subagent harness showed no token or cost figures, so tokens and cost_usd are 0 and unmeasured
```
