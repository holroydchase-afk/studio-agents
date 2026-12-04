# Front door copy (final strings)

Owner: positioning. Date: 2026-12-03. Source of the asks: `docs/reviews/2026-12-03-front-door-weak.md` (WEAK-R2, R5, R6, R7; R4 and R12 where they touch these cards). Code read: `apps/front-door/src/{cards,flow,front-door.adapter}.ts`, `App.tsx`, and the contract in `tools/mvp-front-door.mjs`.

Rules for every string: plain words, no em-dashes, no hype, and it says "pretend" wherever a reader could think something real happened. Strings are exact; copy them as written. Square brackets are slots the code fills. Each string has an ID (COPY-n) for tests and review notes.

## What the demo really does (the only things copy may claim)

- It restates the idea in five fields (who it is for, what it does, what is hard today, how you will know it works, what is left out), asks up to three questions, and lists what it assumed. Rule-based, in `tools/mvp-front-door.mjs`.
- It acts out five steps (Queued, Specifying, Building, Checking, Done) from a scripted fake runner. No model call, no network, no app, no real timing, tokens or checks.
- It produces an idea file (`toIdeaFile`) from your words plus the assumptions. That file is the only real output.
- Dependency: COPY-1, COPY-7 to COPY-10 say "idea file" on screen. That is true only once WEAK-R4 ships (today the result card lists the idea lines but shows no file and no Copy button). Do not ship those strings before R4.

## 1. Subtitle and composer placeholder

COPY-1, subtitle under the h1 "Turn an idea into an app":

> Describe an app. A pretend pipeline acts out the build and gives you an idea file.

COPY-2, composer placeholder on the first card:

> Or describe your own idea

COPY-3, composer placeholder on the other steps (WEAK-R10):

| ID | Step | Placeholder |
|---|---|---|
| COPY-3a | vague, after Add detail | Say who it is for and what it does |
| COPY-3b | question | Type your answer, or tap Skip |
| COPY-3c | restate, assumed, settings, result | Tap a button above |
| COPY-3d | running | Running. Nothing to type yet |

The first card's own lines stay as shipped: "Tell me your idea in a few sentences.", "A demo: the build is pretend." and "Please do not paste keys or passwords."

## 2. Three example ideas (first screen)

Shown as three buttons under the first card's prompt. The button label is the whole sentence, and that same sentence is what gets sent. Each is one sentence of 12 to 25 words, a different kind of app. Checked by hand against `restate()`: none has a sign-in, payment, server or database word, so none triggers the too-big card. Each names a user ("for my ...") and three things it can do, so the restate card shows For and Does. The problem, works-when and left-out fields are not in one sentence, so up to three questions follow; Skip covers them and the assumed card says what was filled in.

COPY-4, a household list (20 words):

> A pantry list for my wife that can add items, check them off and show what we are low on.

COPY-5, a personal tracker (21 words):

> A habit tracker for my own mornings that can log a habit, show a weekly streak and remind me at night.

COPY-6, a work tool (20 words):

> A job-site timesheet for my small crew that can record start times, list hours per job and total each week.

Keep any future example free of "no", "not", "without", "skip" and "never": `restate()` reads them as a left-out line or a negation.

## 3. Result card, pretend run finished (no app built)

COPY-7, headline:

> Your idea file is ready

COPY-8, deliverable label (small heading above the file text; the file text itself is mono):

> Idea file

COPY-9, buttons, in this order, first one primary (WEAK-R5):

> Copy idea file
> Change the idea
> Start over

COPY-10, copy feedback. After a tap on Copy idea file the button reads `Copied` for two seconds, then goes back. If the clipboard is blocked, the line is:

> Could not copy. Select the text and copy it yourself.

COPY-11, the one honest note, quieter than the headline, directly under the file:

> Pretend run: the steps were acted out, so no app was built and no timing, token count or check is real.

COPY-12, optional link, only once Chase gives the URL (WEAK-R12; no URL is invented here): `How the real pipeline works`. Until then leave it out.

Retired: "Pretend run finished. No app was built." as the headline (its meaning moves to COPY-11). "All 5 steps done" stays as the collapsed timeline line.

## 4. Vague-idea card (too little to proceed)

Trigger (proposal for staff-pm to confirm): `restate()` returns ok but found neither a user nor any feature, for example "app" or "a thing". Today that reaches the restate card with "Not said: Works when, For, Does, Problem, Left out" and a "Looks right" button, which is the bug in WEAK-R7. This card replaces the restate card in that case. It is an InfoCard with the warning tone, so the tone does not rely on colour.

COPY-13, headline:

> I need a bit more

COPY-14, what is missing (body, two lines):

> I could not tell who it is for or what it should do.
> Try one sentence, like: A pantry list for my wife that can add items, check them off and show what we are low on.

COPY-15, buttons, first one primary. There is no "Looks right", no "Fix it" and no "Run it now" here, because there is not enough to proceed:

> Add detail
> Start over

Engineer note: `onSend` ignores a card that has buttons, so "Add detail" must hand control back to typing and show COPY-3a. The new text is read as a fresh idea, not an answer.

## 5. Too-big card and refused-idea card

### Too big (two or more of: sign-in, payments, a server or database)

Today the contract's headline is "I'd skip this one." and the reason can say "accounts and backend", which is jargon. Final wording below. The slot is filled from this map: accounts becomes "sign-in", payments stays "payments", backend becomes "a server and a database", joined with "and" for two, or commas and "and" for three. The map and the new headline live in `tools/mvp-front-door.mjs` (`noCard`, the `tooBig` reason), so the change goes through the contract, not only the app.

COPY-16, headline:

> This is too big for a first version

COPY-17, body (warning tone):

> It needs [sign-in and payments], which is more than a first version can do.

COPY-18, smaller-version line (the "no-choice" card text). Changed from the earlier draft: the demo does not build a one-screen app or sample data, it only writes the left-out list into the idea file, so the line says that:

> I can write up a smaller first version that leaves out sign-in, payments, sharing and anything that needs the internet.

COPY-19, buttons, first one primary:

> Try the smaller version
> Start over

Test note for WEAK-R7: "video" is not in the contract's word lists, so "a Facebook clone with payments and video" says payments only and will not reach this card. Use "sign-in, payments and a server" for the test, or add a rule (staff-pm call).

### Refused (nothing can be done with the text)

COPY-20, one InfoCard each, warning tone. These are the contract's own strings, kept as final:

| ID | Case | Text |
|---|---|---|
| COPY-20a | Empty or only symbols | Tell me a few sentences about the idea. |
| COPY-20b | Too long (over 20 KB) | That is too long. Keep it to a few sentences. |
| COPY-20c | Looks like a key or password | That looks like a key or password. Remove it and send again. |
| COPY-20d | Sender not allowed (not reachable in the public demo, kept) | For now, only the person who set this up can send ideas. |

## Claims register (this doc)

| Claim in copy | True today? | Notes |
|---|---|---|
| COPY-1 "A pretend pipeline acts out the build" | Yes | Scripted fake runner, five steps. |
| COPY-1, 7, 8, 9 "gives you an idea file", "Copy idea file" | Future | True when WEAK-R4 ships. `toIdeaFile` exists; the result card does not show it yet. |
| COPY-11 "no app was built, no timing, token count or check is real" | Yes | Receipt has `pretend: true`, no time, tokens or gates. |
| COPY-18 "write up a smaller first version that leaves out ..." | Yes | `trySmaller` sets the left-out text and runs the same pretend run. |
| COPY-14 "I could not tell who it is for or what it should do." | Yes, once the trigger is built | Needs the vague-idea branch in `flow.ts`. |
| COPY-12 "How the real pipeline works" link | Needs URL | Chase to supply. |

Needs review before ship: ux-reviewer (read by a non-technical visitor). privacy-security only if Copy changes what is stored; it should not (clipboard only, nothing saved).
