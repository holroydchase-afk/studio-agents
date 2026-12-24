---
name: extract-to-shared
description: Move a product's generic code into the shared library (Building Blocks) and import it back, with the product's look and behavior unchanged or better. Use for "extract X", "move Y to Building Blocks", "nothing generic stays in the product".
---

# Extract to shared, then import back

The process used to move Hearth's storage, upload, media, messenger, visibility, theme and kit code into Building Blocks (BB). One slice at a time, test-first, one small PR per step. Rule (Chase, Nov 26): the product is the source of truth and nothing generic stays in it; the library takes the product's code, never the other way round, and the second-product rule does not apply to BB. Everything in BB is MIT (Nov 28), so licence is never a reason to write a thinner copy.

## Steps
1. **Inventory (staff-pm, architect).** List the slice's files and mark each one `move`, `move with changes` or `leave`. Run `node tools/extract-inventory.mjs --product <dir> --lib <dir> --words <product words>` to get lines, product-word lines, a same-named library twin and the differing-line count. Write the table in `docs/product/SPEC-BB-<NAME>.md` with a column for what must stay true. Judgment calls stay with a person: a rule that is the product's own (who may see a group name, nothing pre-picked) is `leave`; a mechanism with product words in it is `move with changes`. Add a "Not doing" list.
2. **Check what the library already has.** Read its export list and HANDOFF first. Often it already holds a hardened twin: then the work is a diff, not a move. Never rebuild a lighter copy.
3. **Move the real code (engineer).** Product words become options: names, key prefixes, database names, URI schemes, reporters, font, copy. Product-specific values stay in a thin wrapper in the product (`createX({ prefix: 'hk_' })`). Add SPDX headers. The library's grep test for product words must pass.
4. **Test it in the library (qa-tdd, red first).** Library suite 3x. Add a test per option showing the product's old value still works.
5. **Pin and import (engineer).** Pin the library by a full 40-character sha in the product (`github:owner/repo#sha`), allow-list it in jest `transformIgnorePatterns`, check `.web` file resolution in Metro, and confirm react, react-native and expo dedupe (one version, no nested copy). First PR is the mechanism plus identical-API files only.
6. **Swap and delete.** Replace the product's file with a re-export or a wrapper, then delete its copy. Product tests pass unchanged except import paths; never edit a test to fit.
7. **Prove it is the same or better.** Run the library's conformance gate against the product (`scripts/hearth-gate.sh`: clone, install, point at this checkout, product typecheck and tests). Before and after screenshots for any slice that draws (fresh and returning, small phone and wide). Write every spoken or visible change in a bump note (`docs/product/BB-BUMP-NOTES.md`: screen, before, after, why). A visible change is a bug unless it is listed and better.
8. **Stored data survives.** Any slice that touches storage, sessions or queues keeps the old key names, prefixes and database names, with a test that old values still open. Name the check for a returning visitor with a saved session and a queued upload.
9. **Docs and log.** Update the product's TRACKER, `docs/REUSE.md`, architecture section and "Last checked" footer if data storage, movement or encryption changed; HANDOFF in both repos; story-keeper for the call.

## Order of slices
Identical-API files first (platform, format), then wrappers with small option changes (save, session, upload), then the high-fan-out slice last (theme, tokens, kit touched 89 files). Each slice is its own spec and PRs. Do the library PRs before the product PRs they feed.

## Lessons from Hearth
- Merge order and numbering: parallel threads collide on DEC, R and B numbers; check main and open branches before picking.
- A key prefix or database name that changes logs every relative out or drops queued photos; pin them in a test (BBI-12, BBI-13).
- Similar-looking helpers can differ (the library's avatar letter is the last word's initial, the product's other helper is not): diff before swapping.
- Prettier on whole staged files can move eslint-disable comments and fail strict CI lint.
- Version bumps keep landing after the move: the library releases daily and a bump PR opens in the product (`bb-bump.yml`); each bump needs its note if anything visible changes.
- Spoken-label changes come from the library's rules (label in name, WCAG 2.5.3); list them, don't hide them.

## Limits
Does not decide what is generic (a person does, step 1). Does not publish to npm, deploy, or merge product `app/**` PRs without the owner's word. Says "verified" only for what ran; phone and screen-reader checks stay "confirm on device".
