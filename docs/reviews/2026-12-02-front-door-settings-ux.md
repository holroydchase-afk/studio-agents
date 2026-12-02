# Front door settings UX review (2026-12-02)

Hi Chase, I'm the ux-reviewer. I looked at the new settings step (three cards before a run) as a staff PM on a phone: 360x640, light and dark, standard 44 pt targets, no Easy view.

Goal: judge wording, default-first primary, "Use defaults" clarity, 6 taps vs 5, "coming later" honesty, card heights, dark mode and contrast. Build reviewed: `fdx-settings-spec @ b199db8`, exported to web and driven with Playwright. Files read: `apps/front-door/src/settings.ts`, `flow.ts`, `front-door.adapter.ts`, `docs/product/SPEC-FRONT-DOOR-SETTINGS.md`. I did not edit `src`. I extended `apps/front-door/scripts/shots.cjs` with a `--settings` mode (12 shots in `docs/evals/front-door-settings/`, named `s1..s6-<screen>-360x640-<theme>.png`); the default mode is unchanged. Not checked: a real phone (FDX-18 is manual), the direction-check card (M5.6, not built), `ux-rules.mjs` (the settings cards sit inside the same chat page the round-2 run covered, and I ran no new page rule check).
Agents: ux-reviewer only.

## Verdict: Needs changes. Visual score 7/10 (bar is 8)

The step is sound. All four cards have the default first and filled, Use defaults last and text-only, no card over 254 px, "coming later" choices are words and not buttons, and dark mode holds. Two wording defects stop it reaching the bar: the card that follows "Run it now" does not run anything, and the card prompts glue the notes into the question with no punctuation.

- Staff PM, phone, 90 s: finds the step easy to get through and honest about what is missing; stumbles on two sentences (R1, R2) and cannot tell what "Use defaults" will pick (R3).
- Harshest critic (Reader A, the hostile staff PM): "I tapped Run it now and it asked me three more questions. And that sentence has no full stop."

## Walk (numbered, staff PM, 360x640)
1. Types the pantry idea, taps Send. Sees the restate card. (tap 1)
2. Taps Looks right, then Run it now. (taps 2 and 3) Expects a run. Sees "What should I build? Prototype first, then full app: coming later" and three buttons. Hesitates: did it run? This is the first finding.
3. Fast path: taps Use defaults (tap 4). The timeline starts with "Settings: Full app, Expo / React Native, hosted by us." Works. Before this step the same idea took 3 taps, so the default path costs 1 extra.
4. Custom path: taps Full app (4), Expo / React Native (5), Hosted by us (6). The run starts. 6 taps, 3 more than before.
5. The headline pick "Full app" is filled, so the eye goes there, but it leads to two more cards. The shortest path is the quiet text button below it.

## Questions you asked
- **Wording.** Card titles are short and plain ("What should I build?", "Which stack?", "Where should it be hosted?"). Choice labels match the spec. Broken: how notes join the title (R2), and the lead-in after Run it now (R1).
- **Default-first primary.** Passes on all six shots: Full app, Expo / React Native, Hosted by us, and Plain HTML on the prototype path (`s6`). One filled button per card, Use defaults last and unfilled. Contrast measured from the pixels: filled button text 6.23:1 light (white on #AD371D) and 9.08:1 dark (black on #FF8A65); the quiet buttons' text 5.29:1 light and 5.96:1 dark on their own tint; Use defaults on the page 5.86:1 light and 8.09:1 dark. All above 4.5:1.
- **Use defaults clarity.** The label says neither what it picks nor that it runs (R3).
- **6 taps vs 5.** Counting from Send: default path 4 taps (was 3), full custom path 6. The spec counts the default path as 6 against 5 by a different start; the cost is the same, one more. Acceptable, but the quiet button hides the fast path (R3).
- **"Coming later" honesty.** Honest: "Rented box" and "Prototype first, then full app" are named and are not buttons, so nothing can be tapped by mistake. It reads as part of the question, though, so it is easy to skim past (R2).
- **Card heights (FDX-19).** Measured: output 224 px, stack 254 px, hosting 194 px, prototype stack 254 px, light and dark. All under the 480 px budget. Buttons measured 44 px high on every card (G8 pass).
- **Dark mode.** Page about #131210, off-white text, salmon accent, black text on the filled button. Designed, not inverted; the filled button reads clearly. Nothing to fix.

## Findings
IDs: the asked-for FDX-UX-R<n> appear here as UX-R<n> in the table and machine blocks, because `check-findings.mjs` takes one capital code before -R. FDX-UX-R1 = UX-R1 and so on. Table rows below use the checker form.
| ID | Pri | Where | Problem | Fix |
|---|---|---|---|---|
| UX-R1 | P1 | `s1-output` light and dark, `flow.ts` `settingsCard` "output" | The user taps "Run it now" and gets a question, "What should I build?", with a filled Full app button. Nothing has run. The idea was already restated; asking "what should I build" reads as if it forgot. A PM wonders whether the tap registered. | Card 1 title: "Before it runs: full app or a quick web prototype?" Keep the three buttons. Card 2 title "Which stack?" stays. Also tell people there are three questions: add "(1 of 3)" is a count of steps, not people, so G14 is fine, but only if Use defaults still skips them. |
| UX-R2 | P1 | `s3-hosting-note`, `s1-output`, `front-door.adapter.ts` `choices(card.buttons, [card.text, ...card.lines].join(' '))` | Notes are joined to the question with a space and no punctuation. On screen: "Where should it be hosted? a web app, not a phone app Rented box: coming later" and "What should I build? Prototype first, then full app: coming later". Lower-case start, no full stops, "coming later" reads as part of the question. | Make each line its own sentence: "Note: this is a web app, not a phone app." and "Coming later: Rented box." / "Coming later: Prototype first, then full app." Change `WEB_NOTE` to "Note: this is a web app, not a phone app." and the later lines to `Coming later: ${label}.` If the component keeps one prompt string, join with a newline, not a space. |
| UX-R3 | P2 | `s1-output`, `s2-stack`, `s3-hosting-note` | "Use defaults" does not say what it picks or that it runs. On card 2 it could mean "reset my Full app pick" (it does not; picks stick). On card 3 it does exactly what "Hosted by us" does, so two buttons give one result. It is also the lowest-emphasis control on the card yet the shortest path. | Card 1: add one line to the prompt, "Defaults: Full app, Expo / React Native, hosted by us." Cards 1 and 2 label: "Use defaults and run" (20 characters, under the 40 limit); on card 2 and 3 "Use defaults for the rest" is the alternative if you want to keep the label short of "run". Card 3: drop Use defaults (one real choice, one button). Needs a spec edit to FDX-9, which says Use defaults is last on every card. |
| UX-R4 | P2 | `s4-running` dark, `front-door.adapter.ts` `timelinePart` | The settings line is the last row of the timeline, under "Done: Waiting". It looks like a sixth stage: "Settings: Full app, Next.js, hosted by us." `flow.ts` `preLines` and spec section 5 say it leads. | Put it first, then a blank line, then the five stage rows. Or show it as the card's sub-line. |
| UX-R5 | P2 | `s1-output` and `s3-hosting-note`, all themes | The newest card is fine, but the card above it is sliced at the list's top edge: a pill sliver in `s1`, a stray grey "Use defaults" in `s3`. Reads as a stray label. This is UX-R12 from round 2, persisting. | Same fix as UX-R12: scroll so the whole previous bubble shows or none of it; older cards read-only and fully visible. |
| UX-R6 | P2 | `s2-stack`, `s6-stack-prototype` | Three stacks, no hint why one is the default. A PM sees "Plain HTML" on the prototype path and "Expo / React Native" on the full path with no reason. | Add one line to the stack prompt: "Expo is the default for a full app; plain HTML for a prototype." Pull the wording from the spec section 2. |

## Cut list (C5)
- Use defaults on the hosting card: cut (one real choice; saves a duplicate button). Needs the FDX-9 edit.
- "(1 of 3)" in the card 1 title: optional; skip it if "Use defaults and run" is used, it says enough.
- Nothing else to cut: three cards, no new kit, no free text.

## Evidence
Pairs are not needed yet (no fix round). Shots in `docs/evals/front-door-settings/`: `s1-output`, `s2-stack`, `s3-hosting-note`, `s4-running`, `s5-result` and `s6-stack-prototype`, each `-360x640-light.png` and `-dark.png`. Measured: card heights, button heights, page and button colors, contrast ratios (computed from pixels). Inferred: nothing else; real-phone behavior is FDX-18, manual. `s5-result` is cropped at the top by the same list-edge slicing as FDX-UX-R5, so I did not judge the result card's headline here.

## Acceptance criteria
- AC-R1: Given the first settings card, When it shows, Then the title does not ask what to build as if no idea was given, and it says the run has not started (auto).
- AC-R2: Given any settings card with notes, When its prompt is built, Then each note is its own sentence starting with a capital and ending with a full stop, and no prompt contains a lower-case word after a question mark (auto).
- AC-R3: Given the Use defaults button, When it shows, Then its label says it runs, and card 1 states the three defaults (auto); the hosting card has 1 button (auto).
- AC-R4: Given a running card with settings, Then the settings line is the first line and the stage rows follow (auto).
- AC-R5: Given a long chat, When a settings card is the newest, Then the previous card is not cut by the list's top edge (manual, with a shot).

## For Chase
1. Pick: do you want "Use defaults and run" on cards 1 and 2 (my recommendation), and Use defaults dropped on the hosting card? It changes FDX-9 in the spec.
2. Confirm on a real phone (FDX-18): the quiet Use defaults button as a tap target.
3. Gap: this repo has no `docs/design/` or `design-rules.md`, so I checked the screens against Layer 1 and V only, not product tokens (DS1 not checkable).

Hard rules checked: CLEAN-1 pass (cards 194 to 254 px, space between buttons), CLEAN-2 pass (1 family, Inter-style sans), CLEAN-3 pass (off-white neutrals, one terracotta accent; salmon in dark), CLEAN-4 pass (one left gutter on buttons and text), CLEAN-5 fail (FDX-UX-R2, notes formatted differently from the question; "Use defaults" means three things, FDX-UX-R3), CONTRAST-1 pass (lowest 5.29:1), CONTRAST-2 pass (filled button 3:1 or more against page, inferred from pixels), CONTRAST-3 pass ("coming later" is words, not color), DARK-4 pass (page #131210, text off-white, not pure black or white), DARK-6 pass (accent lighter salmon on dark), DARK-5 not verifiable (cards have no elevation difference to judge on these screens), DARK-1 not verifiable (needs the code: App.tsx reads prefers-color-scheme and the shots script confirmed dark and light by brightness).

```findings
verdict: Needs changes
score: 7/10
UX-R1 | P1 | G6+D6 | s1-output 360x640, first settings card | Run it now is followed by "What should I build?" so nothing seems to have run | Title it "Before it runs: full app or a quick web prototype?"
UX-R2 | P1 | G12+CLEAN-5 | s3-hosting-note, s1-output, adapter choices() | Notes glued to the question with no punctuation, "a web app, not a phone app Rented box: coming later" | Each note its own sentence: "Note: this is a web app, not a phone app." and "Coming later: Rented box."
UX-R3 | P2 | G2+V1 | s1-output, s2-stack, s3-hosting-note | Use defaults does not say what it picks or that it runs, and duplicates Hosted by us on card 3 | Label "Use defaults and run", list the defaults on card 1, drop it on the hosting card
UX-R4 | P2 | V1+G12 | s4-running dark, timelinePart | Settings line is last, under Done: Waiting, so it reads as a sixth stage | Show it first, then a blank line, then the stage rows
UX-R5 | P2 | G10+V10 | s1-output and s3-hosting-note | Previous card sliced at the list top edge, a stray grey Use defaults | Fully show or fully hide the previous card, as UX-R12
UX-R6 | P2 | G6+D6 | s2-stack, s6-stack-prototype | No hint why a stack is the default | Add one line: "Expo is the default for a full app; plain HTML for a prototype."
```

```uxrun
date: 2026-12-02
product: MVP-o-matic front door settings
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
flow: front-door-settings | phone | docs/evals/front-door-settings
finding: UX-R1 | P1 | G6+D6 | docs/evals/front-door-settings/s1-output-360x640-light.png | Run it now is followed by a what-to-build question | Title it Before it runs and say nothing has run
finding: UX-R2 | P1 | G12+CLEAN-5 | docs/evals/front-door-settings/s3-hosting-note-360x640-light.png | Notes glued to the question without punctuation | Each note its own sentence
finding: UX-R3 | P2 | G2+V1 | docs/evals/front-door-settings/s2-stack-360x640-dark.png | Use defaults unclear and duplicate on card 3 | Label Use defaults and run, show the defaults
finding: UX-R4 | P2 | V1+G12 | docs/evals/front-door-settings/s4-running-360x640-dark.png | Settings line reads as a sixth stage | Show it first
finding: UX-R5 | P2 | G10+V10 | docs/evals/front-door-settings/s3-hosting-note-360x640-light.png | Previous card sliced at the list top | Fully show or hide it
finding: UX-R6 | P2 | G6+D6 | docs/evals/front-door-settings/s6-stack-prototype-360x640-light.png | No hint why a stack is the default | One line saying why
verdict: Needs changes
rechecked: no
escalated: yes
escalation_reason: the harness showed no token or cost figures for this run, so tokens and cost_usd are 0 and not guessed
```

```agentrun
date: 2026-12-02
agent: ux-reviewer
product: MVP-o-matic front door settings
tier: advisory
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: Review of the front door settings step at 360x640, light and dark, 44 pt, no Easy view
tool: agent-guard | ok | kill ux-reviewer not tripped
tool: shots | ok | 12 screenshots via apps/front-door/scripts/shots.cjs --settings
verdict: Needs changes
findings: 6
p0: 0
escalated: yes
escalation_reason: the harness showed no token or cost figures for this run, so tokens and cost_usd are 0 and not guessed
```
