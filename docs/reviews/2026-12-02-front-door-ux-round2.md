# Front door UX review, round 2 (2026-12-02)

Hi Chase, I'm the ux-reviewer. I looked at the 8 front-door shots (360x640, light and dark) and `apps/front-door/src` as a hostile staff PM / design hiring manager (Reader A in `docs/product/SPEC-TOP-BAR-RUBRIC.md`) with 90 seconds on a phone.

Method. I read all 8 PNGs. I exported the current source to a fresh web build and ran `tools/ux-rules.mjs` on it (390, 1280 and 320 wide): 0 rule failures. I also probed the live DOM at 360x640 in light and dark for sizes, colors and target boxes. The committed `apps/front-door/dist/` is stale (it still shows the old "Front door · demo" header and no dark mode, and fails G9 with 0 h1), so I did not use it. Contrast ratios below are computed from the measured colors. Tap sizes in the shots are estimated by eye unless marked measured.

## Verdict: Needs changes. Visual score 6/10 (bar is 8)

Round 1 landed: the slim top bar with a way back and one line on what it is (S3), result-first finish, honest restate, dark mode that is dark (page about #141312, text 241,238,232). What is left is not layout debt. It is three things a staff PM sees in 10 seconds: cards sliced at the top edge, a finish that reports numbers the pretend run never had, and a look that is a competent chat transcript rather than a designed product.

- Reader A (staff PM, phone, 90 s): first screen passes T1 (what it is: "Turn an idea into an app / Describe an app. Watch a pretend build."; what to do: type an idea, Send). The middle and the finish do not hold the impression.
- Reader B (staff engineer, 20 min): not judged here beyond the checks above.

The critic's line: "Is this a chat log with a pretend ending? The card at the top of the screen is cut in half."

## Walk (numbered, Reader A)
1. Opens the page. Sees the back link, title, one line, an empty chat with one card. Knows what to do. Good.
2. Types an idea, taps Send. Sees "Looks right" and "Fix it". The card title "Here is what I heard" is cut off; the first visible line is "Works when: ...". Hesitates: what is this list of five lines?
3. Taps "Looks right", later "Run it now". Sees a plain-text timeline: "Queued: Working / Specifying: Waiting". A sliver of the previous button's orange outline sits clipped at the top edge. Reads as a bug.
4. Run ends. Headline "Built. 3 of 4 checks passed." is cut at the top. Body reads "about 5 min, 5 rounds, tokens: not measured / pass typecheck ... / Run by: model not recorded. Phone proof pending." The PM asks: what did it build, and why did 5 minutes pass in 10 seconds? Gives up trusting the numbers.

## Changes

| ID | Pri | Rule | Where | Problem | Fix | Lives in |
|---|---|---|---|---|---|---|
| UX-R12 | P1 | G10, V10 | shots 2, 3, 4, chat list top edge (y about 150 px) | The chat list's top edge slices the newest card. Shot 2 lost the title "Here is what I heard" and the card's top border (first line is "Works when:"). Shot 3 shows a clipped orange button ring above "Start over". Shot 4 cuts the headline "Built. 3 of 4 checks passed." in half. The one line a reader needs on the finish is the one that is cut. | When a card arrives, scroll so its top edge sits fully inside the list with 12 px above it, and never end a scroll with a card edge inside the first 24 px of the list. Add a failing test that takes the Playwright shot and asserts the new card's top is at least 8 px below the list top and its title is visible. Re-shoot 2 to 4 with that test green. | Building Blocks (chat list scroll-into-view and its end padding); app (`shots.cjs` forces `scrollTop = scrollHeight`, which causes the cut in shot 3, so use the same scroll-to-card-top) |
| UX-R13 | P1 | Showcase: honest demo, TBR honesty lane | Shot 4, result card; `App.tsx` RECEIPT | The finish says "Built." in a green success card, "about 5 min, 5 rounds", and three passing checks. The run was pretend and took seconds. The numbers are hard-coded (`elapsed_min: 5`, `rounds: 5`, gates `pass`/`detail: 'demo'`). "Pretend" appears only on the first card and the subtitle, not on the card that makes the claims. A hostile PM or engineer reads this as faking a receipt. | In the demo, the result headline starts with "Pretend run:" ("Pretend run finished. No app was built."), the success tone stays but the body drops the invented time, rounds and per-check passes. Show one line: "Demo: these steps are acted out, so there are no real timings, tokens or checks." Keep the real receipt layout for a real run. | App (`RECEIPT`, result copy); the pretend runner already marks `detail: 'demo'`, so pass that through |
| UX-R14 | P2 | G1, V1 | Shots 2 and 4, choice buttons | Choices are identical grey pills ("Looks right" and "Fix it"; "Change the idea" and "Start over" in the same terracotta tint). No primary. They hug their text, so widths are ragged (about 260 vs 150 px). A PM cannot tell the happy path from the escape hatch. | One filled primary per card (the accent fill with on-accent text, 44 px or more high) and secondary as plain text or outline. Pills share a width or sit side by side as a row on the restate card. | Building Blocks (`ChoiceButtons` needs a primary choice flag); app passes which choice is primary |
| UX-R15 | P2 | G12, V1, C3 | Shot 4, result card body | The body is raw log lines in one weight: "about 5 min, 5 rounds, tokens: not measured", "pass typecheck, pass tests, pass web-load, pending phone-proof", "Run by: model not recorded. Phone proof pending." Phone proof is said twice. Two lines state a null ("not measured", "not recorded") on the hero card. | Receipt rows, label left and value right, tabular figures: Time, Rounds, Checks (3 of 4 passed, one pending). One "Phone proof pending" only. Leave out a row whose value is unknown instead of printing "not recorded". Left out and assumed stay above, bold labels. | App (`flow.ts` `morningCards` lines); Building Blocks only if a receipt-rows card is wanted for other products |
| UX-R16 | P2 | D6, CLEAN-5, C2 | All shots, "New chat" row under the header | Two names for one action: "New chat" (top) and "Start over" (every card). The row costs about 44 px of 640 on every screen (7% of the height) for a control that is grey and inert during a run. | Keep "Start over" on the cards (the product's word). Remove the standalone row: move "New chat" into the header's title row, right aligned, labelled "Start over", or hide it until a conversation exists. | Building Blocks (`ChatScreen` header action slot or hide-when-empty); app picks the word |
| UX-R17 | P2 | G8, V1 | Top bar, back link | Measured box: 336 x 20 px at 360 wide. G8 asks 44 px on phones; `hitSlop` does not grow the DOM box on web. It is the first and most saturated element on screen (accent, underlined, 15 px) and outranks the h1, so the eye lands on the exit before the title. | `minHeight: 44` with vertical padding on the link; set it in muted text with a chevron, "‹ chaseholroyd.com", accent only on focus or hover. Keep the label "Back to chaseholroyd.com" as its accessible name (S3). Bar height stays under 80 px. | App (`TopBar`) |
| UX-R18 | P2 | V4, CLEAN-4 | All shots, left edges | Three left edges: header text at about 12 px, composer at about 16 px, cards and "Is that right?" at about 28 px (by eye from the 2x shots). | One gutter: the bar's `paddingHorizontal` equals the chat column's (28 px) or the chat's equals the bar's; composer too. Measure all three with a test. | App for the bar; Building Blocks for the chat gutter token |
| UX-R19 | P2 | V7, rubric lane "Story of the run" | Shot 3, run timeline | The run is five lines of "Label: Word" plain text, one weight, no glyph. "Queued: Working" reads oddly (queued work is working?). Nothing shows motion or progress; only the word changes. | A step list: a check for done, a spinner for working, a hollow dot for waiting, with the current row in weight 600 and the word kept beside the glyph (never color alone, CONTRAST-3). Label "Queued" shows "Done" as soon as "Specifying" starts. Respect reduced motion (W4). | Building Blocks (new step-list component); app maps runner states to it |
| UX-R20 | P2 | G6 | Shots 3 and 4, composer | During the run the composer still reads "Describe your idea" with a Stop button. After the result it still invites a new idea ("Send" greyed), but the flow only accepts typed text on the first and refused cards (`eventFor` returns `{}` elsewhere). Typing then likely re-shows the last card with no explanation. I did not run this: confirm with a real tap. | Per step placeholders: "Tap a button above" when only buttons are valid, "Type your answer" at a question, "Describe your idea" at first; disable the field with that hint when no typing is accepted. | Building Blocks (`ChatScreen` composer disabled and placeholder per state); app supplies the text per step |
| UX-R21 | P2 | Evidence, TBR-R3 | Shot 2 (both themes); `shots.cjs`; `apps/front-door/dist/` | Shot 2 was taken while the reply was still streaming (`?pace=1500` stretches the 100 ms beat to 1.5 s), so "Looks right" and "Fix it" and "New chat" are greyed and the composer shows Stop. The graders see disabled-looking primary buttons that real users never see. Also the committed `dist/` is an old build. | Wait for the Send button before shooting screen 2 (as screen 4 does). Rebuild or remove `dist/`. | App (`shots.cjs`, `dist/`) |
| UX-R22 | P2 | V9, V10 | Whole product | System font only (`-apple-system`), cards all the same weight and radius, one border color: nothing a person would remember. It scores 6, "consistent but generic", not 8. | One signature: the receipt. Give the result card a receipt look (mono tabular figures for the numbers only, a perforated rule above the rows), everything else stays quiet. No second typeface. | App (result card styling), after UX-R15 |

## Cut list (C5)
- Remove the "New chat" row (UX-R16): buys about 44 px on every screen. Recommend: do it.
- Drop "tokens: not measured" and "Run by: model not recorded" from the demo finish (UX-R15): two null lines on the hero card. Recommend: do it.
- Drop the second "Phone proof pending" (UX-R15). Recommend: do it.
- Drop the green 2 px result border once the headline carries "Pretend run" (UX-R13): one less accent. Optional.
- Nothing else to cut: the first screen is at 6 groups (bar, row, card, composer), within C2.

## Evidence
- Measured (fresh export, 360x640): back link 336 x 20 px; New chat 115 x 44; Send 80 x 44; composer 240 x 64; body 17 px, title 20 px / 600, link and sub-line 15 px; one family. Light: text 30,27,23, muted 92,86,78, accent 173,55,29 (about 5.8:1 on the page). Dark: text 241,238,232, muted 178,172,162, accent 255,138,101. Both pass 4.5:1.
- `ux-rules.mjs` on the fresh export: 0 failures at 390, 1280, 320.
- Inferred by eye: left-edge offsets (12/16/28), button widths, clip lines in shots 2 to 4.
- Before and after pairs: none yet; no fix has been shot. Findings are "claimed", not "verified".

## Acceptance criteria (for qa-tdd)
- UX-R12-AC1: after any new card, the card's top edge is at least 8 px below the list's top edge and its title is visible in the 360x640 shot, light and dark.
- UX-R13-AC1: the demo result card's headline contains "Pretend"; no "about N min", no "N rounds" and no "pass" per check appear unless the receipt came from a real run.
- UX-R14-AC1: each choice card has exactly one filled primary choice.
- UX-R15-AC1: the result card has no "not measured" or "not recorded" text and says "Phone proof pending" at most once.
- UX-R16-AC1: no control labelled "New chat" and another labelled "Start over" are visible together.
- UX-R17-AC1: the back link's box is at least 44 px high at 360 wide.
- UX-R18-AC1: the header text, composer and card left edges are equal within 1 px.
- UX-R19-AC1: each timeline row has a glyph and its word; reduced motion stops the spinner.
- UX-R20-AC1: when typing is not accepted, the field is disabled and says what to tap.
- UX-R21-AC1: the shot script waits until Send is enabled before shooting screen 2.

## For Chase
- Decide UX-R13: the finish should say "Pretend run" and drop the invented 5 minutes (my recommendation). Everything else I can hand straight to the engineer.
- UX-R12, R14, R16, R19, R20 are Building Blocks work (the shared chat), so they belong in that thread's queue, not this app's.
- Please try one real phone tap-through for UX-R20 (typing after the result) and for the keyboard covering the composer (D1); I could not run a device.

Hard rules checked: DARK-1 pass (the app reads the system setting through `useColorScheme`; the dark shots come from emulating `prefers-color-scheme`), DARK-4 pass (page about #141312, text 241,238,232, no pure black or white), DARK-5 pass (cards are told apart from the page by a 1 px border, no shadows), CONTRAST-1 pass (muted 5.8 to 8:1, accent 5.8:1 light), CONTRAST-2 pass (controls are identified by their labels; the pill fills are decoration), CONTRAST-3 pass (warning cards carry the word "Warning", timeline states are words), CLEAN-1 pass (about 28 px card gutters, roomy first screen), CLEAN-2 pass (1 family, -apple-system), CLEAN-3 pass (primary terracotta, secondary green for status only, warm neutral greys), CLEAN-4 fail (UX-R18), CLEAN-5 fail (UX-R14, UX-R16)

```findings
verdict: Needs changes
score: 6/10
UX-R12 | P1 | G10+V10 | shots 2-4, chat list top edge | Newest card is sliced at the top: "Here is what I heard" lost, "Built. 3 of 4 checks passed." cut in half, a button ring clipped | Scroll the new card fully into view with 12 px above it; test asserts card top 8 px or more below list top; fix in Building Blocks and shots.cjs
UX-R13 | P1 | Showcase honest demo | shot 4, result card, App.tsx RECEIPT | Pretend run reports "Built.", "about 5 min, 5 rounds" and passing checks from hard-coded numbers | Headline starts "Pretend run", drop invented time, rounds and passes, one line saying the steps are acted out
UX-R14 | P2 | G1+V1 | shots 2 and 4, choice buttons | Identical grey or tinted pills, no primary, ragged widths | One filled primary per card, secondary as outline or text, shared width
UX-R15 | P2 | G12+V1+C3 | shot 4, result body | Raw log lines in one weight, null values printed, "Phone proof pending" twice | Receipt rows (Time, Rounds, Checks), omit unknowns, say phone proof once
UX-R16 | P2 | D6+CLEAN-5+C2 | all shots, New chat row | "New chat" and "Start over" name one action; row costs 44 px and is inert during a run | Keep "Start over", move or hide the row (Building Blocks header slot)
UX-R17 | P2 | G8+V1 | top bar back link | Measured 336 x 20 px, accent underlined, outranks the h1 | minHeight 44, muted with chevron, keep accessible name
UX-R18 | P2 | V4+CLEAN-4 | all shots, left edges | Header 12 px, composer 16 px, cards 28 px (by eye) | One shared gutter, test within 1 px
UX-R19 | P2 | V7 | shot 3, run timeline | Five lines of "Label: Word" plain text, no glyph or progress, "Queued: Working" | Step list with check, spinner, dot plus the word; reduced motion honored
UX-R20 | P2 | G6 | shots 3 and 4, composer | Composer invites typing where input is ignored, likely silent (not run, confirm on device) | Per-step placeholder and disabled state with "Tap a button above"
UX-R21 | P2 | Evidence TBR-R3 | shot 2, shots.cjs, dist | Shot 2 taken mid-stream with greyed buttons and Stop; committed dist is stale | Wait for Send before shot 2; rebuild or remove dist
UX-R22 | P2 | V9+V10 | whole product | System font, uniform cards, no signature, scores "generic" | Receipt look on the result card, mono tabular figures for numbers only
```

```uxrun
date: 2026-12-02
product: MVP-o-matic front door
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
flow: front-door | phone | docs/evals/front-door-topbar
finding: UX-R12 | P1 | G10+V10 | docs/evals/front-door-topbar/4-morning-360x640-light.png | Newest card sliced at the list top edge | Scroll the card fully into view with a test
finding: UX-R13 | P1 | Showcase honest demo | docs/evals/front-door-topbar/4-morning-360x640-light.png | Pretend run reports invented time, rounds and passes | Headline says Pretend run and drops invented numbers
finding: UX-R14 | P2 | G1+V1 | docs/evals/front-door-topbar/2-restate-360x640-light.png | Identical choice pills, no primary | One filled primary per card
finding: UX-R15 | P2 | G12+V1+C3 | docs/evals/front-door-topbar/4-morning-360x640-light.png | Raw log lines, nulls printed, phone proof twice | Receipt rows, omit unknowns
finding: UX-R16 | P2 | D6+CLEAN-5+C2 | docs/evals/front-door-topbar/1-first-360x640-light.png | New chat and Start over name one action | Keep Start over, move or hide the row
finding: UX-R17 | P2 | G8+V1 | docs/evals/front-door-topbar/1-first-360x640-light.png | Back link 20 px high and loudest element | minHeight 44, muted
finding: UX-R18 | P2 | V4+CLEAN-4 | docs/evals/front-door-topbar/1-first-360x640-light.png | Three left edges | One shared gutter
finding: UX-R19 | P2 | V7 | docs/evals/front-door-topbar/3-running-360x640-light.png | Timeline is plain text lines | Step list with glyphs
finding: UX-R20 | P2 | G6 | docs/evals/front-door-topbar/4-morning-360x640-light.png | Composer invites input that is ignored | Per-step placeholder and disabled state
finding: UX-R21 | P2 | Evidence TBR-R3 | docs/evals/front-door-topbar/2-restate-360x640-light.png | Shot 2 taken mid-stream with greyed buttons | Wait for Send before the shot
finding: UX-R22 | P2 | V9+V10 | docs/evals/front-door-topbar/4-morning-360x640-dark.png | Generic look, no signature | Receipt look on the result card
verdict: Needs changes
rechecked: no
escalated: no
```

```agentrun
date: 2026-12-02
agent: ux-reviewer
product: MVP-o-matic front door
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: Round 2 review of the front door top bar and shots as a hostile staff PM
tool: agent-guard | ok | kill ux-reviewer not tripped
tool: ux-rules | ok | 0 failures on a fresh web export at 390, 1280 and 320
verdict: Needs changes
findings: 11
p0: 0
escalated: no
```
