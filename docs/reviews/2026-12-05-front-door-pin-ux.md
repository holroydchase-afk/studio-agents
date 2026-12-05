# Front door pin review, round 4 (2026-12-05)

Hi Chase, I'm the ux-reviewer. I re-walked the front door on the new Building Blocks pin as a hiring manager (30 seconds, no Easy view), phone and laptop, light and dark.

Goal: "Re-walk the front door on the new Building Blocks pin 7563347 with the result in its own bubble and buttons under the headline (apps/front-door/src/split-result.ts)". Build reviewed: `fdx-pin-k1` @ 47e896c, fresh `expo export --platform web` (lockfile resolves building-blocks 7563347), served statically. Shots: `docs/evals/front-door-pin/` (49 files, `<step>-<WxH>-<theme>.png` plus `measures.json`) from `apps/front-door/scripts/polish-shots.cjs` (unchanged). Steps: 1-first, 2-typed, 3-vague, 4-toobig, 5-restate, 5b-question, 6-assumed, 7-settings, 8-running, 9-result, 9c-result-end, 9b-copied; 360x640 and 1280x800, light and dark. 0 console errors. Measured: newest card top against list top, button labels, clipboard, placeholders (`measures.json`). Opened and read: the 360 light and dark shots for first, vague, too-big, restate, question, settings, running, result, copied, and the 1280 shots for first, settings, result, result-end, copied. Estimated by eye: contrast, spacing. Not run: `ux-rules.mjs`, a real phone (keyboard: confirm on device), motion, the 6-assumed and 5b shots at 1280. Src not edited.
Agents: ux-reviewer.

## Verdict: Needs changes. Score 6/10 (bar is 8)

The phone no longer loses you: after every tap the new card is on screen, and the result opens on its headline with Copy visible. Three things still read as unfinished: the first screen, two warning cards whose button is cut, and Copy.

- Hiring manager, phone: 6/10. Taps now visibly do something at every step. First screen still opens mid-list with the title scrolled off.
- Hiring manager, laptop: 7/10. Newest card and its primary button on screen at every step; result reads headline, Copy, file, note. Clean frame, one accent.
- T1 five-second test: what it is, "Turn an idea into an app", passes. What to do, tap an example: passes on laptop; on a phone the card title "Tell me your idea in a few sentences." is not on screen and example 1 is cut at the top (`1-first-360x640-light.png`).

The critic's line: "Okay, it moves now. But the first thing I see is half a button, and when I copy my file it talks back as me. Did your nephew make this?"

## Round 3 fixes
| ID | Status | Evidence |
|---|---|---|
| UX-R23 (P0) newest card off screen | Fixed, with one edge case (UX-R29) | 360x640: newest card top is flush with the list top on vague, too-big, restate, assumed and result (gap 0), 119 px down on the question card and 31 to 43 px down on settings and running, so the card is on screen in every step (`measures.json`; `5-restate`, `7-settings`, `9-result` 360 light). Settings and Skip and Looks right are fully on screen. 1280x800: result gap 0 with headline and Copy on screen (`9-result-1280x800-light.png`); other steps sit lower because the history is short and fits, the card and its primary button are on screen (`7-settings-1280x800-light.png`). Note: "list top" gap 0 means flush, not the 8 px I asked for in AC-R23; the top border has no air. |
| UX-R24 (P1) result in four boxes, Copy echo | Partly. Order fixed, Copy not | Result is now its own bubble after the timeline bubble, with the buttons right under the headline (`9-result-360x640-light.png`: headline, "What next?", Copy idea file filled, Change the idea, Start over). Still three boxes (headline, Idea file, About this run), and Copy still posts a user bubble "Copy idea file" with an outline, drops itself from the button list, repeats "What next?" with two greyed buttons and shows Stop in the composer (`9b-copied-360x640-dark.png`, `9b-copied-1280x800-light.png`). measures: buttons after copy are only Change the idea and Start over. Carried as UX-R30. |
| UX-R25 (P1) first screen on a phone | Not fixed | `1-first-360x640-light.png`: list opens scrolled (first card top at -23 against list top 196), title and "A demo" line off screen, example 1 cut at the top (box 149 to 239 under a list edge at 196), New chat row still 44 px. |
| UX-R26 (P2) defaults line weight | Not fixed | `7-settings-1280x800-light.png`: "Full app or a quick web prototype?" and "Defaults: ..." are the same bold. |
| UX-R27 (P2) "Not said: ..." | Not fixed | `5-restate-360x640-light.png`: "Not said: Works when, Problem, Left out". |
| UX-R28 (P2) plain timeline, outlined bubble | Not fixed | `8-running-360x640-dark.png`: "Queued: Working / Specifying: Waiting" as text; user bubbles keep a 2 px accent outline (`7-settings-1280x800-light.png` "Run it now"). Later run states not shown by the script (FDP-10 still unconfirmed). |

## Result order: headline, buttons, Idea file, note
The call is right for now, and I would not move buttons last. The result bubble is about 930 px against a 339 px list at 360; with buttons last, Copy sat off screen (the R24 shot). Headline then Copy gives the person the action and the proof at once (`9-result-360x640-light.png`). Costs: at 360 the file itself, the payoff, is below the fold, and the headline box carries a stray "Settings: Full app, Expo / React Native, hosted by us." line (the timeline bubble above already says it). A better end state is headline, a file block of about 160 px that scrolls inside itself, Copy under it, note last; that needs the kit to cap card height, so park it as UX-R31 (P2), not a blocker. Staff-pm should record the display order as a decision (the comment in `split-result.ts` says it is flagged).

## Changes
| ID | Pri | Rule | Where | Problem | Fix | Lives in |
|---|---|---|---|---|---|---|
| UX-R25 (persists) | P1 | T1, C2 | 1-first 360x640 | Title scrolled off, example 1 cut, New chat row takes 44 px of 640 | Open the list at its top on first load; remove the New chat row (Start over already exists). Target: card title and all of example 1 on screen at 360x640. | Building Blocks (initial scroll, hide row), K4 |
| UX-R29 | P1 | G10, V3 | 3-vague and 4-toobig at 360x640, light and dark | The new top-landing rule fits the card but not its button: the primary "Add detail" and "Try the smaller version" are cut in half at the list bottom (`3-vague-360x640-dark.png`, `4-toobig-360x640-light.png`). A person sees half a button and may not know to scroll. | Removing the New chat row frees 44 px, about the 36 px needed. Also drop the "What next?" label on these two cards. Test: the first button's bottom is at least 8 px above the list bottom at 360x640. | BB (row), app copy |
| UX-R30 | P1 | G12, V1, G10 | 9b-copied, both widths | Copy posts a user bubble in the person's voice, removes the Copy button, repeats "What next?" and flips the composer to Stop with two greyed buttons. The "Copied" confirmation is on a button now scrolled away. | Copy relabels its own button "Copied" for 2 s, posts no bubble, no new card, buttons stay live, composer stays Send. | App `flow.ts`; echo bubble may need a kit option |
| UX-R31 | P2 | V1, C4 | 9-result 360x640 | File is below the fold; headline box carries a "Settings: ..." line that repeats the timeline. | Drop the settings line from the result headline; later, a capped file block that scrolls inside itself. | App; kit later |
| UX-R32 | P2 | V3, V10 | 5-restate, 5b-question, 9-result 360x640; 9-result 1280 | The list has no bottom padding: "Fix it" and "Start over" are cut at the list edge; the idea file is clipped mid-line at the bottom at 1280; cards sit flush at the top edge (gap 0). | List padding 12 px top and bottom; tests use 8 px. | Building Blocks |
| UX-R26, R27, R28 | P2 | V1, G12, V7 | as above | Unchanged from round 3. | Defaults line regular and muted; "Still open: how you will know it works"; kit step list and neutral user bubble (K2). | App, App, BB |

Still open from earlier: K3 composer (WEAK-R10): the 214-character idea scrolls inside a 64 px box and its first lines are clipped (`2-typed-360x640-light.png`); WEAK-R12 pipeline link (needs Chase's URL).

## Cut list (C5)
- Cut the New chat row. Recommend: do it; it fixes UX-R25 and UX-R29 together.
- Cut "What next?" on vague and too-big cards. Recommend: do it; the buttons say what next.
- Cut the "Settings: ..." line from the result headline. Recommend: do it.
- Cut the Copy echo bubble and repeat card. Recommend: do it (UX-R30).

## Next three fixes and owners
1. Kit: hide or remove the New chat row, and open the list at its top on first load (UX-R25, UX-R29). Owner: Building Blocks thread (K4 plus first-load scroll, pin bump).
2. App: Copy relabels in place, no bubble, no second "What next?" card (UX-R30). Owner: engineer on `apps/front-door/src/flow.ts`, qa-tdd test first.
3. Kit: K2 neutral user bubble, then K3 composer growth (UX-R28, WEAK-R10). Owner: Building Blocks thread. Small app copy fixes R26, R27, R31 ride along (engineer).

## Evidence
Before: `docs/evals/front-door-polish/` (5/10). After: `docs/evals/front-door-pin/`, same step names. Pairs: R23 `5-restate-360x640-light` (before: still the previous card; after: restate card with Looks right on screen), `7-settings-360x640-light`; R24 `9-result-1280x800-light` (before: file cut, Copy off screen; after: headline and Copy on screen); R25 `1-first-360x640-light` (unchanged). Measured: gaps, button labels, clipboard text. Inferred: contrast, spacing.

## Acceptance criteria (qa-tdd)
- AC-R25 (auto): Given 360x640 on first load, Then the card title and all of example 1 are on screen and no New chat row shows.
- AC-R29 (auto): Given the vague and too-big cards at 360x640, Then the first button is fully on screen, at least 8 px above the list bottom.
- AC-R30 (auto): Given the result, When Copy is tapped, Then the Copy button reads "Copied" for 2 s, no user bubble or new card is added, Change the idea and Start over stay live and the composer shows Send.
- AC-R31 (auto): Given the result, Then the headline box has no "Settings:" line.
- AC-R32 (auto): Given any card landing at the list top, Then it is at least 8 px below the list top and the list has 12 px bottom padding.
- AC-R26, R27, R28 as in round 3.

## For Chase
Nothing needed from you. Call to confirm: keep the result order (buttons under the headline) as a recorded decision; I say yes.
Score 6/10; the bar needs the New chat row gone, the first screen fixed, and Copy in place.

Hard rules checked: DARK-1 pass (dark shots follow prefers-color-scheme, page about #131210), DARK-4 pass (dark grey surface, off-white text, no pure black or white), DARK-5 pass (cards told apart by a hairline border, no shadow), CONTRAST-1 not verifiable (estimated by eye, not measured), CONTRAST-2 pass (outlines and composer border visible in shots; estimated), CONTRAST-3 pass (run state is words, not color alone), CLEAN-1 fail (UX-R25, UX-R29, UX-R32), CLEAN-2 pass (1 family), CLEAN-3 pass (warm neutral, one terracotta accent, green for the result headline only), CLEAN-4 pass (h1 and cards left edges at 12 and 16 px; 292 and 296 at 1280, 4 px bar offset is carried as WEAK-R13 and not re-measured as a regression), CLEAN-5 fail (UX-R30, UX-R28: the Copy echo bubble and outlined bubbles break one-pattern consistency)

```findings
verdict: Needs changes
score: 6/10
UX-R25 | P1 | T1+C2 | 1-first 360x640 | Card title scrolled off, example 1 cut at the top, New chat row takes 44px (persists from round 3) | Open the list at its top on first load and remove the New chat row; title and example 1 fully on screen
UX-R29 | P1 | G10+V3 | 3-vague and 4-toobig 360x640 | Top-landing card fits but its primary button (Add detail, Try the smaller version) is cut in half at the list bottom | Remove the New chat row (frees 44px), drop the What next label, test first button 8px above list bottom
UX-R30 | P1 | G12+V1+G10 | 9b-copied both widths | Copy posts a user bubble, removes the Copy button, repeats What next and shows Stop with greyed buttons | Copy relabels itself Copied for 2s, no bubble or new card, buttons stay live
UX-R31 | P2 | V1+C4 | 9-result 360x640 | Idea file below the fold and the headline box repeats the Settings line | Drop the Settings line; later a capped scrolling file block
UX-R32 | P2 | V3+V10 | restate, question, result 360x640 and result 1280 | No list padding: Fix it and Start over cut at the edge, cards flush at the top, file clipped mid-line | 12px list padding top and bottom, 8px minimum in tests
UX-R28 | P2 | V7+V9 | 8-running both widths | Plain-text timeline and outlined user bubble (persists) | Kit step list and neutral bubble K2
```

```uxrun
date: 2026-12-05
product: MVP-o-matic front door
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
flow: front-door | phone | docs/evals/front-door-pin
flow: front-door | laptop | docs/evals/front-door-pin
finding: UX-R25 | P1 | T1+C2 | docs/evals/front-door-pin/1-first-360x640-light.png | Title scrolled off, example cut, New chat row | Open at top, remove New chat row
finding: UX-R29 | P1 | G10+V3 | docs/evals/front-door-pin/4-toobig-360x640-light.png | Primary button cut in half on vague and too-big | Remove New chat row, test first button on screen
finding: UX-R30 | P1 | G12+V1+G10 | docs/evals/front-door-pin/9b-copied-360x640-dark.png | Copy echo bubble and repeated What next | Copy relabels itself, no bubble
finding: UX-R31 | P2 | V1+C4 | docs/evals/front-door-pin/9-result-360x640-light.png | File below the fold, Settings line repeated | Drop the line, later capped file block
finding: UX-R32 | P2 | V3+V10 | docs/evals/front-door-pin/5-restate-360x640-light.png | No list padding, buttons cut at the edge | 12px padding
finding: UX-R28 | P2 | V7+V9 | docs/evals/front-door-pin/8-running-360x640-dark.png | Plain timeline, outlined user bubble | Kit step list and neutral bubble
verdict: Needs changes
rechecked: yes
escalated: yes
escalation_reason: the subagent harness showed no token or cost figures, so tokens and cost_usd are 0 and unmeasured
```

```agentrun
date: 2026-12-05
agent: ux-reviewer
product: MVP-o-matic front door
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: Round 4 re-walk of the front door on Building Blocks pin 7563347, result in its own bubble, 360x640 and 1280x800, light and dark
tool: agent-guard | ok | kill ux-reviewer not tripped
tool: agent-guard | ok | cost: no token figure shown to this subagent, escalated
verdict: Needs changes
findings: 6
p0: 0
escalated: yes
escalation_reason: the subagent harness showed no token or cost figures, so tokens and cost_usd are 0 and unmeasured
```
