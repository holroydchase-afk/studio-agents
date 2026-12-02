# ADR-004: Done is two gates: A decides, B is a person

Status: accepted. Gate A and the privacy gate are built. Gate B is defined as always pending and has no script.
Date: 2026-12-01

## Context
"Runs on a phone" cannot be proven without someone opening the app, so a single "phone proof" gate would block every unattended run or be faked. Gate A has to be checkable with no person present.

## Decision
- **Gate A (automatic, decides done):** `typecheck`, `tests` (run N times, default 3), `web-load` (the web export loads in headless Chromium served from a loopback-only server with no cross-origin requests, no error screen), `expo-go` (SDK matches the store's Expo Go, via `scripts/check-expo-go.sh`).
- **Privacy gate (automatic):** `privacy-secrets`, `privacy-deps`, `privacy-licences`.
- **Gate B (`phone-proof`):** always `pending` from the tool. A person opens the preview; only then may the card say it runs on a phone. It never blocks a run.
- A failed gate makes the outcome `partial` with "n gate(s) failed". A pending gate never does. A partial result is a valid result: the card says what stopped, never a broken link.
- Test-first is reported, not gated: `proven` means a red run then a green run of the same command on a changed tree. It does not mean the tests are good.

## Consequences
- The overnight run can finish without a person, and the card cannot overclaim: `resultCard` rewrites "runs on a phone" until Gate B is passed.
- Gate A is only as strong as its loader. Without Playwright, `web-load` is `pending`, not `pass`. CI installs Playwright and the hardening tests fail there if it is missing.
- Known holes (threat model, `docs/architecture/MVP-O-MATIC.md`): the served `dist/` is not copied and hashed between check and serve; the process sweep reads `/proc` (Linux only); gate output on mature apps has shown tool-shape false failures (HRV-F3..F6).
- Rejected: one phone gate (blocks or lies); a score threshold as "done" (the score is for the eval, not the run).

Evidence: `tools/mvp-gates.mjs`, `tools/run-receipt.mjs`, `tools/mvp-front-door.mjs` (`resultCard`), `tests/mvp-gates.test.mjs`, `tests/mvp-gates-hardening.test.mjs`, `tests/mvp-web-load-http.test.mjs`.
