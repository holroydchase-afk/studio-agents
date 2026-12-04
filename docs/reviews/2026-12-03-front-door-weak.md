# Front door review: "weak af" (2026-12-03)

Hi Chase, I'm the ux-reviewer. I walked the front door preview end to end as a hiring manager (staff PM or engineer at Google, Apple, Anthropic or Figma, 30 seconds, no Easy view), at 360x640 and 1280x800, light and dark, and judged it as a product.

Build reviewed: `origin/main` on branch `fdx-polish`, preview served from the local web export (`fd-preview`, same flow as `apps/front-door/src`: settings step and "Pretend run finished" copy present). Shots: `docs/evals/front-door-weak/` (40 PNGs, `<step>-<viewport>-<theme>.png`, steps 1-first, 2-typed, 3-restate, 4-assumed, 5-settings, 6-running, 7-result, 7b-result-full, 8-toobig, 9-vague). 0 console errors in all 4 runs. Measured with Playwright: sizes, boxes, fonts. Estimated by eye: contrast, spacing. I did not run `ux-rules.mjs` (the product has a prior run, 0 failures; this is a craft review). Motion is inferred from code and frame grabs, not watched. Real-phone keyboard behavior: confirm on device. Source not edited.

## Verdict: Needs changes. Score 4/10 (bar is 8)

You are right. It is a correct, honest, accessible chat transcript. It is not a product a designer made. Nothing on the first screen tells you who built it, what it makes, or why you should care, and on a laptop (where a hiring manager will open it) it is a 1280px-wide text stripe.

- Hiring manager, laptop: 3/10. Full-bleed single column, 1248px cards, two-line composer 1160px wide. First impression: a prototype.
- Hiring manager, phone: 5/10. Reads clean at first glance, then the top of every card is sliced off, the run is plain text, the finish says nothing was built.
- T1 five-second test: what it is passes ("Turn an idea into an app"); what to do passes (a composer); why it is impressive fails.

The critic's line: "So I type a paragraph into a blank chat and it tells me nothing was built? What am I supposed to be impressed by?"

## What I walked (numbered, 360x640)
1. Opens the page: back link, h1, subtitle, a hairline "New chat" row, one card, composer. Nothing to look at, no example. (1-first)
2. Has to invent an idea and type a paragraph. The composer is fixed at about 3 lines, so a pasted idea scrolls and its first line is cut off. (2-typed)
3. Send. Gets "Here is what I heard", five "Label: value" lines. The top of the card is sliced by the list edge. Both choices look the same. (3-restate)
4. Run it now, then the settings card: plain bold text wall with no card edge, a filled "Full app", an outline "Quick web prototype", a text link "Use defaults and run". Three button styles on one card. (5-settings)
5. Run: "Queued: Working / Specifying: Waiting ..." as plain text. User bubble above it has a thick red outline and its top is sliced. (6-running)
6. Finish: "Pretend run finished. No app was built." Two equal pills. Dead end. (7-result)
7. Failure: typing "app" gives "Not said: Works when, For, Does, Problem, Left out" and still offers "Looks right". (9-vague)

## Last round's open items (UX-R12 to R22 are the same screens)
Still present and counted again below because they are the weakness: R12 sliced cards (not fixed, 5 of 10 shots), R14 no primary (not fixed except on the settings card), R16 New chat row (not fixed), R17 back link (fixed: 44px tall, muted), R18 edges (not fixed), R19 timeline (not fixed), R20 composer (not fixed), R21 shot timing (fixed in `shots.cjs`). R13 honest result (verified: headline now "Pretend run finished. No app was built.").

## Changes

| ID | Pri | Rule | Where | Problem | Fix | Lives in |
|---|---|---|---|---|---|---|
| WEAK-R1 | P0 | V3, V4, T1, D6 | Desktop 1280x800, every screen (`1-first-1280x800-light.png`, `3-restate-1280x800-dark.png`, `7-result-1280x800-light.png`) | No max width: cards 1248px wide, composer 1160px, the back link's hit box is 1256px wide, "New chat" floats at x=1168, a 17px sentence runs the whole width. Header text sits at x=12, cards at x=16. A hiring manager on a laptop sees an unstyled column stretched across the screen. | One centered column, `maxWidth: 720`, `alignSelf: 'center'`, `width: '100%'`, containing the top bar, the chat and the composer. Page background fills the rest. Optional on 1280+: an 8px-radius outer panel on a slightly darker page tone. Test: at 1280 no element wider than 720 except the page background. | App: `Page` and `TopBar` in `App.tsx` (wrap children in a column View). If the composer and list ignore the parent width, kit: `ChatScreen` should respect `maxWidth` |
| WEAK-R2 | P0 | T1, V1, V9, C1 | First screen, both widths (`1-first-*`) | No impact in 30 seconds. One small card and a lot of empty page. The only way to see the product work is to author an idea first. Nothing shows the output. The subtitle undersells it ("Watch a pretend build"). No mark, no example, no proof of what comes out. Chase's "weak af" starts here. | Opening card gets three tappable examples, as `ChoiceButtons`: "A pantry list for my wife", "A habit tracker", "A crew timesheet". Tapping one sends that idea (a full one, like the one in `shots.cjs`) so a reader reaches the result in 4 taps and 0 typing. Composer placeholder becomes "Or describe your own idea". Subtitle: "Describe an app. It gets specified, built and checked, in a pretend run." Add the idea-to-card first line under the h1 only once. | App: `flow.ts` first card (buttons + idea texts), `App.tsx` subtitle and `composerPlaceholder`. Positioning agent to approve the words |
| WEAK-R3 | P0 | G10, V10 (regression of UX-R12, still unfixed) | 3-restate, 4-assumed (inferred), 6-running, 7-result, 8-toobig, 9-vague at 360x640 | The chat list slices the newest card at its top edge, with a hard clip at y about 174. The result headline "Pretend run finished. No app was built." shows only "was built." (7-result dark). User bubbles lose their top half. It reads as a bug on the first, last and every middle screen. | When a card arrives, scroll so its top sits 12px inside the list, and never leave a card cut within the first 24px. Failing test: Playwright asserts the newest card's top is at least 8px below the list top and its first line is visible, at 360x640 and 1280x800. In the app, keep `shots.cjs` from forcing `scrollTop = scrollHeight` (the same bug). | Building Blocks (`ChatScreen` scroll-to-new-card and end padding; cannot be changed here). App-side stopgap: make replies shorter so the newest card fits under 400px, which the restate card does not |
| WEAK-R4 | P1 | V1, V7, D6 | 7-result (all) | The payoff is "No app was built." with three lines of text and two grey pills. The product's real output is an idea file (`toIdeaFile` in `flow.ts`), and the pretend run never shows it. Hiring manager takeaway: a form that gives back what I typed. | The result card shows "What would be built" as a small spec card: the restated idea in the idea-file shape (title, for, does, left out, assumed, check list) in mono for the file text only, with a "Copy idea file" button. Keep the honest line "Pretend run: no app was built." as a quieter second line, not the headline. | App: `flow.ts` result step (`fileOf` is already imported) |
| WEAK-R5 | P1 | G1, V1, D3, CLEAN-5 | 3-restate, 4-assumed, 7-result vs 5-settings | One card (settings) has a filled primary, an outline and a text link. Every other card has identical tinted pills: "Looks right" and "Fix it" (3-restate), "Change the idea" and "Start over" (7-result). Same app, two button languages, and no happy path. | Set `primary` on one choice per card: "Looks right", "Run it now", "Change the idea". The others stay as the tinted style. Result card also gets a link-style "How the real build works" to the portfolio page (see WEAK-R12). | App: `primary` field already exists in `Card` (`flow.ts`); pass it through the adapter |
| WEAK-R6 | P1 | V1, V9, G12 | 5-settings | The settings question has no card edge and is four lines of 17px bold in one weight: the question, "Defaults: Full app, Expo / React Native, hosted by us.", and "Coming later: Prototype first, then full app." (which reads like a bug in a question). Also the primary "Full app" is a choice, while the text link "Use defaults and run" is the real primary action. | Title line bold ("Full app or a quick web prototype?"), the defaults line regular and muted. Drop "Coming later" from this card (keep the settings line on the later cards). Make "Use defaults and run" the filled primary, and the two options secondary. | App: `flow.ts` / `settings.ts` text, `primary` field |
| WEAK-R7 | P1 | G6, G12, heuristic: error prevention | 9-vague, 8-toobig | "app" gives "Here is what I heard: Not said: Works when, For, Does, Problem, Left out" and still offers "Looks right". That is the form's internal field list in the user's face. The too-big idea (a Facebook clone with payments and video) did not trigger the "no" card in my run; it got the same card. I could not reach the "no" and "refused" cards with ordinary input, so I did not judge them. | When nothing was understood: headline "I need a bit more.", body "Tell me who it is for and what it does, for example: A pantry list for my wife that lets her add and remove items." Buttons: "Add detail" (primary); remove "Looks right". Add a test that the too-big example reaches the "too big, here is a smaller version" card. | App: `flow.ts` restate step |
| WEAK-R8 | P1 | V6, V5, V9 | 6-running, 7-result, 8-toobig (user bubbles); all (identity) | Identity is system font plus one terracotta on warm grey. The user's own message is wrapped in a 2px accent outline that looks like a focus ring or an error. Cards are hairline boxes of equal weight. Nothing is memorable (V9 and V10 signature missing). | User bubble: filled neutral tint, no accent outline, no more than 1px if bordered. Give the product one signature in the app: a small wordmark "MVP-o-matic" in the bar and the step list from WEAK-R9. Keep one typeface. | Bubble: Building Blocks (`ChatScreen` user bubble style). Wordmark: App |
| WEAK-R9 | P1 | V7, G10 | 6-running | The run, the one moment of motion, is five plain lines: "Queued: Working". Queued as Working reads wrong, nothing moves, and after the run it collapses to "All 5 steps done" with no sense of what happened. | A five-row step list: check for done, spinner for working, hollow dot for waiting, current row weight 600, the word kept beside the glyph. Reduced-motion: no spinner, show a filled dot. Show "Queued" as Done once Specifying starts. | Building Blocks (step-list card). App: map states to rows in `cards.ts` `timelineCard` |
| WEAK-R10 | P1 | D1, G6, V8 | 2-typed (360x640) | The composer is fixed at about 3 lines. A pasted three-sentence idea scrolls inside it, and the first line is already cut off (the text shown starts "in v1: sharing. It works"). The person cannot reread what they are about to send. Placeholder also keeps saying "Describe your idea" during the run and after the result, when typing does nothing (UX-R20). | Composer grows to about 6 lines, then scrolls. Per-step placeholder: "Describe your idea" at first, "Tap a button above" while running and on the result, disabled with that hint. Confirm keyboard behavior on a real phone. | Building Blocks (`ChatScreen` composer auto-grow and disabled state). App: placeholder text per step |
| WEAK-R11 | P1 | C2, V3 | All 360x640 screens | The chrome takes 174px of 640 (27%) before the first card: back link, h1, subtitle, then a 44px "New chat" row that also says "Start over" elsewhere (UX-R16, not fixed); the composer takes another 84. The visible chat is about 380px, so every card is cut or scrolled. | One bar row: `‹ chaseholroyd.com` left, "Start over" right, then the h1 and subtitle. Remove the "New chat" row. Target: first card starts at or above y=150. | Building Blocks (hide or move the header action); App (`TopBar`) |
| WEAK-R12 | P2 | T1, showcase credibility | Subtitle, result | "Watch a pretend build" says the thing is fake and nothing says what the real one is. For a hiring manager the story is: a real pipeline exists, this is a replay. Honest demo is needed, but it should point to the real thing. | After the result: a muted link "How the real pipeline works" to the front door's page on the portfolio (Chase to give the URL; do not invent one). | App (copy), positioning |
| WEAK-R13 | P2 | V4, CLEAN-4 (UX-R18, not fixed) | 1-first at 360 | Three left edges, measured: title at x=12, cards at x=16, back text at x=27. At 1280 the same: 12, 16, 27. | One gutter token for bar and chat, 16px. Test: bar text left equals card left. | App for the bar; Building Blocks for the chat gutter |
| WEAK-R14 | P2 | V7, W4 | Card arrival, running | No evidence of any transition on a new card or on the timeline rows; the page jumps. Reduced-motion is not verified. Inferred from code and stills, not watched. | 180ms ease-out fade and 8px rise on a new card, off under reduced motion. Never shift the layout above the card. | Building Blocks |

## Cut list (C5)
- Remove the "New chat" row (WEAK-R11): buys 44px on every phone screen and removes a second name for one action. Recommend: do it.
- Remove "Coming later: ..." from the settings question (WEAK-R6): one confusing line. Recommend: do it.
- Remove "Looks right" when nothing was understood (WEAK-R7). Recommend: do it.
- Fold the "Run timeline" card into one row-list that stays visible after the run (WEAK-R9) instead of collapsing to "All 5 steps done". Recommend: do it.

## Fixes by home
- In this repo, `apps/front-door`: R1 (column), R2 (examples, subtitle), R4 (idea file in result), R5 (primary flag), R6, R7, R12, R13 (bar side), R11 (bar side), the stopgap for R3, placeholders for R10.
- In Building Blocks (a separate repo; I could not change it from here, list for its thread): R3 (scroll-to-new-card and clip), R8 (user bubble), R9 (step-list), R10 (composer auto-grow, disabled state), R11 (hide the header action), R13 (chat gutter), R14 (motion).

Smallest set that moves 4 to 7 out of 10 without the kit: R1, R2, R5, R6, R7, R4. Do those first; R3 needs the kit and is the one thing that will keep it below 8.

## Evidence
Before shots only; no fixes made. The same-named after shots should be re-taken with the same script (`walk.cjs` in the run scratchpad, steps listed above) after the fix.
- R1: `1-first-1280x800-light.png`, `3-restate-1280x800-dark.png`, `7-result-1280x800-light.png`.
- R2: `1-first-360x640-light.png`, `1-first-1280x800-light.png`.
- R3: `3-restate-360x640-light.png`, `7-result-360x640-dark.png`, `6-running-360x640-light.png`.
- R4: `7-result-1280x800-light.png`. R5/R6: `5-settings-360x640-light.png`. R7: `9-vague-360x640-dark.png`, `8-toobig-360x640-light.png`. R10: `2-typed-360x640-light.png`.
Measured: back link box 336x44 at 360, 1256x44 at 1280; title 20px; card width 328 at 360 and 1248 at 1280; composer 240x64 at 360 and 1160x64 at 1280; one h1; no horizontal scroll; 0 console errors. Inferred: contrast, spacing, motion.

## Acceptance criteria (for qa-tdd)
- AC-WEAK-R1 (auto): Given 1280x800, When any step is shown, Then no content element is wider than 720px and the column is horizontally centered.
- AC-WEAK-R2 (auto): Given the first card, Then it offers at least 3 example ideas as buttons, and tapping one reaches the restate card with no typing.
- AC-WEAK-R3 (auto): Given each step at 360x640 and 1280x800, Then the newest card's top is at least 8px below the list top and its first line is visible.
- AC-WEAK-R4 (auto): Given the result card, Then it shows the idea file content and a "Copy idea file" button, and no invented time, tokens or checks.
- AC-WEAK-R5 (auto): Given any card with choices, Then exactly one choice is marked primary.
- AC-WEAK-R6 (auto): Given the settings card, Then it contains no "Coming later" line and "Use defaults and run" is the primary.
- AC-WEAK-R7 (auto): Given the input "app", Then the card does not list internal field names and offers no "Looks right"; given the too-big example, Then the "smaller version" card appears.
- AC-WEAK-R10 (manual, real phone): Given a pasted 3-sentence idea, Then all of it is readable in the composer with the keyboard open.

## For Chase
Need nothing to start. I need one URL later: the portfolio page that explains the real pipeline, for WEAK-R12.
Words in WEAK-R2 and R7 go through the positioning agent before they ship.
I could not reach the "no" (too big) or "refused" cards with normal input, so those are unreviewed.

Hard rules checked: DARK-1 pass (dark shots follow `prefers-color-scheme`, page about #131210 vs light #f7f7f2), DARK-4 pass (dark grey surface about #131210, off-white text, no pure black or white), DARK-5 pass (cards told apart from the page by a hairline border, no shadow), CONTRAST-1 not verifiable (contrast estimated by eye, not measured this round), CONTRAST-2 pass (accent outlines and composer border visible in shots; estimated), CONTRAST-3 fail (WEAK-R9: run state is words only, but the planned glyphs must keep the word; today pass by words, fail on proposed spinner-only), CLEAN-1 fail (WEAK-R11), CLEAN-2 pass (1 family, system font), CLEAN-3 pass (neutral warm grey, one terracotta accent, green only for success), CLEAN-4 fail (WEAK-R1, WEAK-R13), CLEAN-5 fail (WEAK-R5)

```findings
verdict: Needs changes
score: 4/10
WEAK-R1 | P0 | V3+V4+CLEAN-4 | Desktop 1280x800, all screens | No max width: cards 1248px, composer 1160px, back link hit box 1256px | Centered column maxWidth 720 around bar, chat and composer (App.tsx Page and TopBar)
WEAK-R2 | P0 | T1+V1+V9 | First screen, both widths | Blank card and empty page; nothing shows what comes out; subtitle undersells | Add 3 tappable example ideas, composer placeholder "Or describe your own idea", rewrite subtitle
WEAK-R3 | P0 | G10+V10 | 360x640 restate, running, result, failure cards | Chat list slices the newest card at its top edge; result headline cut to "was built." (regression of UX-R12) | Scroll new card 12px inside list; test asserts top 8px below list top (Building Blocks)
WEAK-R4 | P1 | V1+D6 | Result card | Payoff is "No app was built." and two pills; the idea file is never shown | Show the idea file spec card with Copy idea file; keep pretend line quieter
WEAK-R5 | P1 | G1+V1+CLEAN-5 | Restate, assumed, result vs settings cards | Settings has filled primary, other cards identical pills, no happy path | Set one primary per card via the existing primary field
WEAK-R6 | P1 | V1+G12 | Settings card | Four lines of bold text, "Coming later" line, real primary is a text link | Bold title only, drop Coming later, make Use defaults and run the primary
WEAK-R7 | P1 | G6+G12 | Vague and too-big input | "Not said: Works when, For, Does..." plus Looks right; too-big idea not flagged | Say "I need a bit more", example sentence, Add detail primary, remove Looks right
WEAK-R8 | P1 | V6+V5+V9 | User bubbles, identity | User bubble has a 2px accent outline like an error; no signature | Neutral filled bubble; add wordmark and step list as the one signature
WEAK-R9 | P1 | V7+CONTRAST-3 | Running timeline | Five plain lines "Queued: Working", no motion, collapses to "All 5 steps done" | Step list with check, spinner, dot plus words; reduced-motion safe
WEAK-R10 | P1 | D1+G6 | Composer 360x640 | Fixed 3-line composer cuts the pasted idea; placeholder stale during run | Auto-grow to 6 lines; per-step placeholder and disabled hint
WEAK-R11 | P1 | C2+CLEAN-1 | All 360x640 screens | Chrome takes 174px of 640 incl. a New chat row that duplicates Start over | One bar row with Start over right; remove New chat row
WEAK-R12 | P2 | T1 | Subtitle and result | Says pretend but never points to the real pipeline | Muted link "How the real pipeline works" (URL from Chase)
WEAK-R13 | P2 | V4+CLEAN-4 | Top bar vs chat 360 and 1280 | Left edges at x=12, 16, 27 | One 16px gutter token for bar and chat
WEAK-R14 | P2 | V7+W4 | Card arrival | No transition seen, reduced motion unverified (inferred) | 180ms ease-out fade and rise, off under reduced motion
```

```uxrun
date: 2026-12-03
product: MVP-o-matic front door
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
flow: front-door | phone | docs/evals/front-door-weak
flow: front-door | laptop | docs/evals/front-door-weak
finding: WEAK-R1 | P0 | V3+V4+CLEAN-4 | docs/evals/front-door-weak/1-first-1280x800-light.png | No max width on desktop | Centered column maxWidth 720
finding: WEAK-R2 | P0 | T1+V1+V9 | docs/evals/front-door-weak/1-first-360x640-light.png | No impact on first screen | Three example ideas and new subtitle
finding: WEAK-R3 | P0 | G10+V10 | docs/evals/front-door-weak/7-result-360x640-dark.png | Newest card sliced at the list top | Scroll new card fully into view with a test
finding: WEAK-R4 | P1 | V1+D6 | docs/evals/front-door-weak/7-result-1280x800-light.png | Result shows no deliverable | Show the idea file with Copy
finding: WEAK-R5 | P1 | G1+V1+CLEAN-5 | docs/evals/front-door-weak/3-restate-360x640-light.png | No primary, two button languages | One primary per card
finding: WEAK-R6 | P1 | V1+G12 | docs/evals/front-door-weak/5-settings-360x640-light.png | Settings card text wall, wrong primary | Bold title only, primary on Use defaults and run
finding: WEAK-R7 | P1 | G6+G12 | docs/evals/front-door-weak/9-vague-360x640-dark.png | Internal field names and Looks right on empty idea | I need a bit more copy, Add detail
finding: WEAK-R8 | P1 | V6+V5+V9 | docs/evals/front-door-weak/6-running-360x640-light.png | User bubble outlined like an error, no signature | Neutral bubble, wordmark
finding: WEAK-R9 | P1 | V7+CONTRAST-3 | docs/evals/front-door-weak/6-running-360x640-light.png | Plain text run timeline | Step list with glyph plus word
finding: WEAK-R10 | P1 | D1+G6 | docs/evals/front-door-weak/2-typed-360x640-light.png | Composer cuts pasted idea | Auto-grow and per-step placeholder
finding: WEAK-R11 | P1 | C2+CLEAN-1 | docs/evals/front-door-weak/1-first-360x640-light.png | Chrome 27% of phone height, duplicate New chat | One bar row, remove New chat row
finding: WEAK-R12 | P2 | T1 | docs/evals/front-door-weak/7-result-1280x800-light.png | No link to the real pipeline | Muted link, URL from Chase
finding: WEAK-R13 | P2 | V4+CLEAN-4 | docs/evals/front-door-weak/1-first-360x640-light.png | Three left edges | One 16px gutter
finding: WEAK-R14 | P2 | V7+W4 | docs/evals/front-door-weak/6-running-360x640-light.png | No transition, reduced motion unverified | 180ms fade, off under reduced motion
verdict: Needs changes
rechecked: no
escalated: yes
escalation_reason: the subagent harness showed no token or cost figures, so tokens and cost_usd are 0 and unmeasured
```

```agentrun
date: 2026-12-03
agent: ux-reviewer
product: MVP-o-matic front door
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: Showcase review of the front door preview as a hiring manager, 360x640 and 1280x800, light and dark
tool: agent-guard | ok | cost: harness showed no token count to this subagent, escalated: yes so Chase sees the cost is unmeasured
tool: agent-guard | ok | kill ux-reviewer not tripped
verdict: Needs changes
findings: 14
p0: 3
escalated: yes
escalation_reason: the subagent harness showed no token or cost figures, so tokens and cost_usd are 0 and unmeasured
```
