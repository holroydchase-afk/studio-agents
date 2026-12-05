# SPEC: blind pair-marking sheet (`tools/blind-sheet.mjs`)

Intake issue #227 (Building Blocks thread, Chase's ask Dec 2): make the human blind-marking sheet a reusable studio tool. Scoped by staff-pm, Dec 5, 2026. Nothing built, merged or run on real data.

## Why
In the v1-to-v2 cycle, 46 of 110 packets were pixel-identical in every screenshot, and 8 of the 20 pairs Chase marked were among them. The images were mostly blank page with the piece tiny. A human mark on a pair that looks the same is noise, and it feeds the agreement number that gates a claim. Goal served: the eval method's rule that human marks calibrate the model grader (`SPEC-EVAL-PROTOCOL.md`, `eval-pipeline` `sheet`/`calibrate`), and Chase's "lazy path" rule (one tap per pair, zero paste).

## Buy, reuse, build or skip
- **Build** `tools/blind-sheet.mjs`, small. No tool does pixel-diff plus crop plus a sheet; the prototype exists only in a thread scratch.
- **Reuse** the kappa formula in `eval-pipeline` (`kappaOf`). The new tool carries its own pure copy so it imports nothing, and a test pins both to the same answers.
- **Skip** a PNG library, an image-diff package and any server. `node:zlib` and `node:fs` only.

## Inputs (layout is defined here; see Open item 1)
`node tools/blind-sheet.mjs build --packets DIR --key key.json --grades grades.json --n 20 --seed WORD --out DIR`
- `DIR/<packet-id>/x/<viewport>-<mode>.png` and `DIR/<packet-id>/y/<viewport>-<mode>.png`, for example `x/mobile-light.png`. `<viewport>` and `<mode>` contain no `-` or `/`.
- `key.json`: `{ "<packet-id>": { "X": "<arm>", "Y": "<arm>" } }`. Read only at the end (unblinding in `score`); never written to the sheet or to `picks.json` input.
- `grades.json`: `{ "<packet-id>": ["X","Y","tie", ...] }`, the model votes (an odd count is expected; any count of 1 or more is accepted).
- `--n` pairs to show (integer 1 or more), `--seed` any non-empty string.
- Outputs in `--out`: `sheet.html`, `sample.json` (ids shown, order, stratum, diff fraction, crop box; this holds no arm names), `report.json` (counts of auto-ties, held-back, eligible, shown).

## Pixel diff
- Supported PNG subset: 8-bit, color type 2 (RGB) or 6 (RGBA), non-interlaced, any of the five filter types. Anything else (16-bit, palette, grey, interlaced) is refused with a message naming the file and the unsupported field, exit 2. Alpha is composited on white before comparing.
- Changed pixel: any channel differs by more than 8 (a difference of exactly 8 is not changed; 9 is).
- Changed fraction = changed pixels / total pixels, per screen (one viewport and mode). A packet's fraction is the largest over its screens. A screen pair with different dimensions counts as fully changed.
- Auto-tie: 0 changed pixels in every screen. Held back: packet fraction above 0 and under 0.002 (0.2%; exactly 0.002 is eligible). Neither is ever rendered.

## Sample
- Eligible = packets with fraction at or above 0.002. Model verdict per packet = majority of `grades.json` (X, Y or tie; a tied count of X and Y counts as tie).
- Strata: decisive (majority X or Y) and model-tie. Target tie share = 25% of N, rounded to nearest, at least 1 when N is 4 or more and at least one tie is eligible; the rest are decisive. If a stratum is short, the shortfall goes to the other; if eligible is under N, show all eligible and say so in `report.json`.
- Seeded: a small seeded PRNG (mulberry32 over a string hash) picks within a stratum and shuffles the final order. Same inputs plus same seed give a byte-identical `sheet.html` and `sample.json`; a different seed changes the pick when more eligible than N.
- Each shown packet shows one screen: the one with the largest changed fraction (ties broken by sorted `<viewport>-<mode>` name).

## Crop and blind rendering
- Crop box = union of the changed-pixel bounding boxes of that screen's X and Y diff, plus 16 px padding, clamped to the image. The same box is cut from both images (symmetric).
- Left is X, right is Y, for every pair. Which arm sits in X is fixed by `key.json` as given and never swapped by the tool, so the sheet shows no arm name, model name, packet path or file name. Each pair is labelled only by viewport and mode, for example "mobile, light".
- Images are embedded as data URIs; `sheet.html` is one self-contained file with no external request, script src or font.

## Sheet and zero paste
- Each pair has three buttons: X, Y, Tie, large (48 px minimum) with words, one pick per pair, change allowed until submit. A counter shows "n of N marked".
- Results go through the artifact database capability, no paste. Minimal contract the page relies on: a key-value store reachable from the page, `db.set(key, value)` and `db.get(key)` (async), one record per pair at key `pick:<sheet-id>:<index>` with value `"X"`, `"Y"` or `"tie"`, written on each tap, read back on load so a reload keeps marks. `<sheet-id>` is a hash of `sample.json`. The exact capability name and call shape are confirmed with `describe_capabilities` at build time; the page treats the capability as a thin adapter (one function `save(key, value)`).
- Fallback only when the db is unavailable (adapter throws on first call or is absent): a visible note and one "Copy results" button that copies a single line `blind-sheet:v1:<sheet-id>:<picks as XYT string>`. Nothing is shown to paste when the db works.
- `node tools/blind-sheet.mjs picks --sheet-id ID --from FILE|-` turns the stored records (as JSON `{ "pick:ID:0": "X", ... }`) or the fallback line into `picks.json`: `{ "sheet_id", "seed", "picks": [{ "packet": "<id>", "pick": "X|Y|tie" }] }`. Unblinding uses `sample.json` order; missing marks are reported, not guessed.

## Agreement
- `node tools/blind-sheet.mjs score --picks picks.json --grades grades.json --key key.json` prints and writes `score.json`: per-pair human pick against model majority, then `n`, `agreement` (matches / n), and Cohen's kappa over the three labels X, Y, tie. Pure function `agreementKappa(pairs)` exported; kappa is the string `"undefined"` when expected agreement is 1 (all marks alike). Rounded to 4 decimals once at the end.
- `score.json` also lists the winning arm per pick (from `key.json`) and counts per arm; this is the only place arm names appear.
- Auto-ties and held-back packets are reported as counts, not added to the human agreement set.

## Acceptance criteria
- BLS-1 (auto): `build` with a packets dir where packet `p1` has identical X and Y screens -> `report.json` lists `p1` as auto-tie and `sheet.html` contains no `p1` content.
- BLS-2 (auto): a pair with one pixel channel differing by exactly 8 -> 0 changed pixels; differing by 9 -> 1 changed pixel.
- BLS-3 (auto): a 100x100 pair with 19 changed pixels -> fraction 0.0019, held back; 20 changed pixels -> 0.002, eligible.
- BLS-4 (auto): a 16-bit PNG, a palette PNG and an interlaced PNG each -> exit 2 and a message containing the file name and the unsupported field; an 8-bit RGB and an 8-bit RGBA PNG decode with all five filter types (fixtures written by the test with `zlib`).
- BLS-5 (auto): a missing `key.json`, a packet with only an `x/` folder, a packet id absent from `grades.json`, `--n 0` or an empty `--seed` -> exit 2 naming the problem, no `sheet.html` written; one unreadable packet does not stop the run when the others are fine and is listed under `skipped` in `report.json` with its reason.
- BLS-6 (auto): the same inputs and seed run twice -> `sheet.html` and `sample.json` are byte-identical; seed "a" versus "b" with 30 eligible and N 5 -> different picks.
- BLS-7 (auto): 12 eligible decisive and 4 eligible tie packets with N 8 -> 6 decisive and 2 tie shown; with 0 eligible ties N 8 -> 8 decisive; with 5 eligible total and N 8 -> 5 shown and `report.json` says fewer than N.
- BLS-8 (auto): grades `["X","X","tie"]` -> model decisive (X); `["X","Y","tie"]` -> model tie; `["X","Y"]` -> model tie.
- BLS-9 (auto): X and Y differ only in a 10x10 block at (50,60) of a 200x200 image -> crop box x 34 to 76, y 44 to 86 (padding 16), same box cut from both images; a diff touching the image edge -> box clamped to 0 and the image size.
- BLS-10 (auto): the packet's screens `mobile-light` (0.5% changed) and `desktop-dark` (3% changed) -> only `desktop-dark` is shown, labelled "desktop, dark mode" (page text; `mobile` reads "phone"); a packet whose two screens both differ shows exactly one.
- BLS-11 (auto): `sheet.html` and `sample.json` contain none of the arm names from `key.json`, none of the packet folder names, no `http://` or `https://`, and each pair has left image from `x/` and right from `y/`.
- BLS-12 (auto): `sheet.html` has exactly N pairs, each with three buttons labelled "Pick X", "Pick Y" and "Can't tell" (data-pick stays X, Y, tie), a Clear button, and a counter reading "0 of N marked" (QA-R5). Tapping the active pick again clears it; "All N marked" shows when complete; Copy results shows "Copied" or a visible text field. PS-R3..R7 (P2) are open.
- BLS-13 (auto): with a fake db adapter injected into the page script (in-memory object), tapping Y on pair 2 calls `save("pick:<sheet-id>:1", "Y")` once; reloading with the same store shows pair 2 selected; tapping Y twice writes the same value twice with no error.
- BLS-14 (auto): with the adapter missing, the page shows the fallback note and "Copy results"; the copied line for picks X, tie, Y is `blind-sheet:v1:<sheet-id>:XTY`; with a working adapter neither the note nor the button is visible.
- BLS-15 (auto): `picks` from the records `{ "pick:S:0": "X", "pick:S:1": "tie" }` for a 3-pair sheet -> `picks.json` has 2 entries mapped to the right packet ids and reports pair index 2 as missing; the fallback line `...:XTY` gives the same picks as three records.
- BLS-16 (auto): `agreementKappa` on pairs human/model [X,X],[Y,Y],[tie,tie],[X,Y] -> agreement 0.75, kappa 0.6364 (rounded to 4 decimals once).
- BLS-17 (auto): `agreementKappa` on four pairs all [X,X] -> agreement 1 and kappa "undefined"; on an empty list -> n 0, agreement 0, kappa "undefined", no throw.
- BLS-18 (auto): `agreementKappa` agrees with `kappaOf` from `eval-pipeline` on the BLS-16 pairs and on a second 10-pair fixture.
- BLS-19 (auto): `score` output names arm winners from `key.json` only in `score.json`; the same names appear nowhere in `sheet.html` or `sample.json`; counts of auto-ties and held-back packets are in the output and not in `n`.
- BLS-20 (auto): the tool imports only `node:` modules, makes no network call (a test replaces `globalThis.fetch` and `node:http(s)` with throwers and runs all three commands), and `build` on a 110-packet synthetic set of 3 screens at 390x844 finishes in under 20 seconds on the CI runner.
- BLS-21 (auto): README has a `blind-sheet` row in the tools table, `tests/check.sh` runs the new test file, and `templates/manifest.json` lists `tools/blind-sheet.mjs` under `ignore` (it is not synced to product repos).
- BLS-22 (manual): open `sheet.html` on a phone-width window (390 px) -> each pair is one screen high or scrolls once, the changed piece fills most of the image, buttons are tappable with a thumb, and Chase can tell no arm.
- BLS-23 (manual): first real run on a real cycle's packets from a session that can read them (not the synthetic fixtures; see risk) -> `report.json` counts auto-ties and held-back, Chase sees no pair that looks identical, and the picks reach `picks.json` with no paste.

## Done means
- Merged: PR with tests green 3x, tool, README row, `check.sh` line, manifest ignore line. The README may say "built, tested on synthetic fixtures; no real cycle yet".
- Checked on real data: BLS-23 passed, recorded in HANDOFF with the cycle name and the counts. Only then may README drop the "synthetic only" note.
- Stale after this: `eval-pipeline`'s `sheet` stays as is for text pairs; its README row gains one line pointing to `blind-sheet` for screenshot pairs.

lint-ok: SL-7 the README row is a new tool row with no released package or quickstart to compare against
lint-ok: SL-3 nothing ships live: a tool in the studio repo, undone by reverting the merge commit
lint-ok: SL-6 no sign-in or owner-only behavior: a local file generator, the sheet has no accounts
lint-ok: SL-6 no second user exists: one marker, one local sheet

## Deferred (not in this build)
- Text and non-PNG packets, JPEG and WebP input, 16-bit and palette PNGs.
- More than one screen per pair, zoom, side-by-side swap or random X/Y flip (needs the key written per pair; the prototype kept arms fixed).
- Writing results into the cycle card automatically, and gating a claim on the kappa (the existing `calibrate` floor of 0.6 stays the rule).
- A hosted sheet, multiple markers, inter-human agreement.
- Auto-detecting the packet layout from `component-packet.mjs`.

## Build decisions (engineer, Dec 5; QA-R1..R6 from `docs/runs/2026-12-05-qa-tdd-blind-sheet.md`)
- QA-R1: `picks --sheet-id ID --sample sample.json --from FILE|- --out picks.json` (sheet id must be a sha256 prefix of the sample bytes, else exit 2); `score --picks F --grades F --key F [--report report.json] --out score.json` (auto-tie and held-back counts come from `--report`, `null` when not given). Flags as pinned in the test header.
- QA-R2: `sample.json` holds packet ids (picks needs them), never paths or arm names; `sheet.html` holds neither ids nor arms.
- QA-R3: an unreadable or unsupported PNG skips its packet with the reason (file name and field) in `report.json` `skipped` and on stderr; when no packet can be read the run exits 2 with every reason. Structural problems (missing key, one-sided packet, missing grades) exit 2 before anything is written.
- QA-R4: zero eligible packets: exit 0, only `report.json` is written (no sheet). Tie share = `Math.round(0.25 * N)` (half rounds up: N 2 gives 1), minimum 1 only when N is 4 or more and a tie is eligible.
- QA-R5: the page reads `window.blindSheetDb` and exposes `window.__blindSheet`; page behaviour is tested in `node:vm`, a real browser only by BLS-22. Open item 2 (the artifact's real db call shape) still stands. `state()` copies picks through `JSON` so a host-realm `deepEqual` passes.
- QA-R6: a packet on disk missing from `key.json` or `grades.json` exits 2 at build; a key or grades entry with no packet on disk is ignored.
- Model verdict: tie only when tie votes exceed both X and Y; otherwise the larger of X and Y; X equal to Y is a tie (so `Y,Y,X,tie,tie` is decisive Y, as BLS-8's table pins).
- `sheet_id` is the first 16 hex of the sha256 of the `sample.json` bytes.
- Test note: BLS-9 "two separate diff blocks" (`tests/blind-sheet.test.mjs` line 439) changes 50 of 40000 pixels (0.00125), which this spec holds back (under 0.002), so no sample is written and the test fails. Test bug for qa-tdd: use larger blocks.

## Open items
1. `component-packet.mjs` is not in this repo or the shared project files; the layout above is the intake's description made concrete. Before engineer builds, the Building Blocks thread posts the real layout; if it differs, only the loader (BLS-1, BLS-5) changes.
2. The artifact db capability's exact call shape is confirmed by the thread that publishes the sheet; the adapter keeps that to one function.

```spec
verdict: ready
bet: Chase marks only pairs that visibly differ, with one tap each and no paste; it worked when a real cycle's sheet has zero identical-looking pairs and agreement plus kappa come out in one command
step: M1.1 | Failing tests for pixel diff, PNG subset, sample and crop (BLS-1 to BLS-10) | red for the right reason, 3x | 1 session
step: M1.2 | Build diff, sample, crop and sheet html, README row, check.sh line, manifest ignore (BLS-1 to BLS-14, BLS-20, BLS-21) | green 3x | 1 session
step: M1.3 | picks and score commands with kappa (BLS-15 to BLS-19) | green 3x | 0.5 session
step: M1.4 | ux-reviewer on the sheet at 390 px, privacy-security light pass on blindness | BLS-22 passed, no P0 or P1 | 0.5 session
step: M1.5 | First real run on a real cycle's packets | BLS-23 passed and logged in HANDOFF | 0.5 session
criterion: BLS-1 | auto | Given packet p1 with identical X and Y screens, then report.json lists p1 as an auto-tie and the sheet has none of it
criterion: BLS-2 | auto | Given one channel differing by 8 then 0 pixels changed, by 9 then 1
criterion: BLS-3 | auto | Given a 100x100 pair, 19 changed pixels then 0.0019 held back, 20 then 0.002 eligible
criterion: BLS-4 | auto | Given 16-bit, palette or interlaced PNG then exit 2 with the file name and field; RGB and RGBA 8-bit decode with all five filters
criterion: BLS-5 | auto | Given a missing key, one-sided packet, ungraded packet, --n 0 or empty seed then exit 2 and no sheet; one bad packet is skipped and listed
criterion: BLS-6 | auto | Given the same inputs and seed run 2 times then the output is byte-identical; seed "a" versus "b" then different picks
criterion: BLS-7 | auto | Given 12 decisive and 4 tie eligible and N 8 then 6 and 2 shown; short strata and eligible under N handled
criterion: BLS-8 | auto | Given grades X,X,tie then verdict "X"; X,Y,tie then "tie"; X,Y then "tie"
criterion: BLS-9 | auto | Given a 10x10 diff at (50,60) in 200x200 then crop x 34 to 76, y 44 to 86, clamped at edges
criterion: BLS-10 | auto | Given screens at 0.5% and 3% then only the 3% screen is shown, labelled "desktop, dark"
criterion: BLS-11 | auto | Given a built sheet then 0 arm names, 0 packet folder names and 0 external URLs appear, X is left and Y is right
criterion: BLS-12 | auto | Given N 20 then 20 pairs each with Pick X, Pick Y and Can't tell buttons and the text "0 of 20 marked"
criterion: BLS-13 | auto | Given a fake db adapter, tapping Y on pair 2 then save called once with the pair 2 key and "Y"; reload shows it selected
criterion: BLS-14 | auto | Given no adapter then the fallback copy line is "blind-sheet:v1:ID:XTY" for X, tie, Y; with an adapter it is hidden
criterion: BLS-15 | auto | Given records for 2 of 3 pairs then picks.json has 2 entries and reports index 2 missing
criterion: BLS-16 | auto | Given pairs [X,X],[Y,Y],[tie,tie],[X,Y] then agreement 0.75 and kappa 0.6364
criterion: BLS-17 | auto | Given four [X,X] pairs then kappa "undefined"; empty list then n 0 and no throw
criterion: BLS-18 | auto | Given the BLS-16 pairs then the kappa equals eval-pipeline kappaOf
criterion: BLS-19 | auto | Given a score run then arm names appear only in score.json (0 in the sheet) and auto-ties are not counted in n
criterion: BLS-20 | auto | Given fetch and http replaced with throwers then all commands pass, and 110 packets build in under 20 seconds
criterion: BLS-21 | auto | Given the repo then README has 1 blind-sheet row, check.sh runs the test and the manifest ignore list has "tools/blind-sheet.mjs"
criterion: BLS-22 | manual | Open the sheet at 390 px -> the piece fills most of each image and no arm is guessable
criterion: BLS-23 | manual | Run on a real cycle -> 0 identical-looking pairs shown and picks reach picks.json with no paste
cut: Text and non-PNG packets | PNG screenshots are the failure that happened
cut: Random X/Y flip per pair | the intake keeps arms fixed; flip needs per-pair key handling
cut: Auto-writing the cycle card and claim gating | calibrate already owns the 0.6 floor
cut: Hosted sheet and multiple markers | one marker, one artifact is the use
risk: Sheet layout assumption: component-packet.mjs not available here, so the packet layout is inferred | BLS-5
risk: Only synthetic fixtures until a real cycle runs, so real screenshots may hit unsupported PNGs | BLS-23
risk: Arm names leaking into the sheet breaks blindness | BLS-11
handoff: qa-tdd | failing tests BLS-1 to BLS-21 with synthetic PNG fixtures built by zlib in the test | red for the right reason, 3x
handoff: engineer | build tools/blind-sheet.mjs, README row, check.sh line, manifest ignore | all tests green 3x
handoff: ux-reviewer | review sheet at 390 px against BLS-22 | no P0 or P1
handoff: privacy-security | confirm blindness and no network | no P0 or P1
lane: logic
touches: non-live
```
