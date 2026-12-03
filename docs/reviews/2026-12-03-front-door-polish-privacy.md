# Front door polish (fdx-polish): privacy and security review, 2026-12-03

Scope: `git diff origin/main -- apps/front-door` (App.tsx, flow.ts, front-door.adapter.ts, tests). Standards: OWASP ASVS L2 (V5 input, V8 data protection, V14 config), repo hard rules (public repo, no secrets, no network).

## Verdict
Safe to merge and to publish the static preview. No P0 or P1. Two P2 hardening items.

## What was checked and held
- Copy idea file: one `navigator.clipboard.writeText` on an explicit tap; failure and missing clipboard fall to a visible "select and copy it yourself" line. No auto-copy, no read of the clipboard, no storage (tests grep for localStorage, sessionStorage, AsyncStorage, indexedDB).
- SECRET_LINE: still imported from `tools/secret-patterns.mjs`, never copied. Idea text is checked at send (contract `restateOf`, line 78) and every typed answer at apply (line 157). Verified by a throwaway run (not committed): a `password=...` answer is refused, the flow stays on the question, and the secret appears in no card. The idea file is built only from those checked inputs.
- Example ideas: three generic sentences ("my wife", "my small crew"), no names, places, employers or contact details. They are constants; a tap sends the constant through the normal send path (so the same guards run).
- Custom chat kind `ExampleButtons`: payload validated (prompt string, 1 to 6 strings, each at most 200 chars), `fallbackText` is the prompt only, rendered as buttons not HTML.
- Storage, network, analytics: none added in app code. The only new global used is `navigator.clipboard`.
- Preview artifact: `dist/` is gitignored; CI runs `export:web` but does not publish it. `runner.config.json` holds only runner, label, kind; `runner-config.ts` rejects any URL, key-shaped value or secret-named field and does not echo the file. The bundle has no source maps, no absolute build paths and no token or key patterns.

## Findings
- PSEC-R1 (P2, ASVS V5.1 / V8.3): the guard runs on inputs, not on the assembled idea file. A secret split between the idea text and an answer (for example `password=` in one, the value in the other) would not match either part and could land in the file shown and copied. Fix, when next in flow.ts: run the shared secret scan (as `secretIn` does, whitespace-collapsed) over `fileOf(applied)` and omit `file`/Copy if it matches. Write the failing test first. Scheduled: next front-door PR, before any real (non-pretend) runner is wired. Not blocking, because the file never leaves the visitor's own page except by their own tap.
- PSEC-R2 (P2, ASVS V14.4 / MASVS-NETWORK n/a, web): the Expo web bundle contains framework code (`fetchAsync`, remote asset loading) that app code never calls. The "no network" promise holds in behaviour; it is not enforced. Fix: serve the preview with a CSP `connect-src 'none'` (or `'self'`) when it goes on chaseholroyd.com, and add a Playwright check that no request leaves the origin. Scheduled: with the first public publish of the preview; needs Chase's go to publish.
- Note (no ID): the `Copied` state and file text stay in React state only; closing the tab erases them.

## Required now: met. Scheduled: PSEC-R1, PSEC-R2. Needs Chase: the publish itself.
