# MVP kit rules (gluestack v5 on Building Blocks tokens) — PROVISIONAL

**Provisional:** Chase (Dec 1) said to come back to gluestack, so this file is a draft to revisit with him. Nothing is built on it yet, and `/chat` (Building Blocks' own block) does not use it.

The rules file the MVP-o-matic builder must follow. Draft Dec 1; it ships inside generated apps once `create-app --kit gluestack` exists (see `docs/mvp-o-matic-plan.md`, section 7). Chase's earlier call (Dec 1), now provisional: gluestack v5 (Uniwind) is the intended component base; Building Blocks supplies the tokens and themes; the Easy view contract is an opt-in layer.

Every rule has an ID so a finding or a `check-kit` failure can name it.

## Components
- **KIT-1** Build screens only from components in `components/ui/` (gluestack v5) and `@holroyd/building-blocks/native` helpers (`Screen`, `Txt` where a gluestack one doesn't exist). Never hand-roll a button, input, modal, select, tabs, card or list row.
- **KIT-2** To add a component, run the gluestack add command. Never copy markup from the web or paste a lookalike. A generated file that has a type error is fixed in place and noted in the PR, not worked around.
- **KIT-3** One component, one job: no component takes over another's role (a `Pressable` styled as a button is a `Button`).

## Colour, type and spacing
- **KIT-4** Colours, radii, spacing and type sizes come from Building Blocks tokens through the Uniwind theme. No raw hex, `rgb()` or pixel literals in a screen file; no inline `style` for colour or spacing.
- **KIT-5** Support light and dark from the first screen. Use the theme's semantic names (page, ink, accent), never a fixed colour.
- **KIT-6** Text is at least 14 pt by default and scales with the phone's text size. Never set `allowFontScaling={false}`.

## Touch and words
- **KIT-7** Every tappable control has an accessibility label, a visible word and a hit area of at least 48 pt. gluestack's defaults (32 to 40 pt, 14 pt text) are overridden in the theme, not per screen.
- **KIT-8** No gesture-only actions and no icon-only buttons except where Building Blocks allows it (the tab bar, with a spoken name).
- **KIT-9** Easy view is an opt-in layer: when a product turns it on, every text style is 17 or more and the first screen fits in two screens at 360 by 640. A product that doesn't opt in still follows KIT-6 and KIT-7.

## Structure and state
- **KIT-10** One screen per file in `src/screens/`; screens hold layout and wiring, logic lives in plain functions with tests.
- **KIT-11** Every list, form and fetch has a loading, empty and error state, built from kit components (`Loading`, `Notice`), not blank space.
- **KIT-12** Fake data only in v1: labeled "sample" on the screen, no network, no accounts, no analytics, no fonts fetched at runtime.

## Dependencies
- **KIT-13** No new runtime dependency without a one-line reason in the PR and the receipt (architect rule). Pin exact versions from the generated lockfile; check the licence.

## What `check-kit` fails on (planned, tested before it ships)
| Check | Rules |
|---|---|
| An import from `components/ui` or `@holroyd/building-blocks/native` that names something not exported | KIT-1, KIT-2 |
| A raw colour, an inline colour or spacing style, a pixel literal in a screen file | KIT-4 |
| `allowFontScaling={false}` | KIT-6 |
| A pressable control with no `accessibilityLabel` or visible text | KIT-7, KIT-8 |
| A screen over the line limit, or logic in a screen file | KIT-10 |
| `fetch`, a CDN URL, an analytics package, a font URL | KIT-12 |
| A dependency added with no reason line | KIT-13 |

## How the rules are measured
The A/B (plan, section 5) runs the same ideas with and without this kit. The receipt records which KIT rules a run broke, so a rule that never fires is cut and a rule that always fires becomes a gate.

## Known gaps in the spike (from its README)
Three dependencies were installed by hand (reanimated and gesture-handler, babel-preset-expo, react-dom); the generated Modal has a TypeScript error; default sizes are below KIT-7. The kit layer in plan step 10 closes these before the kit is the default.
