# Plan: MVP Studio (running doc)

Status: draft v1, Dec 12 2026. **TDD, always: failing tests first, committed red, then green 3x.**
Review flow: draft, Gemini review (`tools/plan-review-gemini.mjs`), the author makes the final call and records it, Chase approves on a card.

## Goal
Drop an idea, wake up to an MVP: a brief becomes a working app on a fixed component kit, with a receipt for time, tokens and gates, and maximum automation after one-time setup.

## Current state
- Revised plan in `docs/mvp-o-matic-plan.md` (Dec 1): native Expo apps, Building Blocks `create-app` as step one, two gates (automated Gate A, phone proof Gate B that never blocks), sandbox repo, run receipts, blind-graded A/B against the old way.
- Runner uses a dedicated Claude API key with weekly caps; models are swappable (Claude plans and builds, Gemini grades visuals, Qwen and Grok do logic, data and tests).
- 3D front door in progress (`apps/mvp-hero` in Abundance Town); its look-target gate waits for Chase's approval.

## Next steps
1. Before any build: the idea-intake contract, the written "MVP done" gate list (same gates every run), and the harness tests, committed red.
2. Least privilege and per-run spend limits in place before any unattended run (write access to the sandbox repo only; no token printed or committed).
3. Baseline: build the harness and run the old-way arm, then the single-model pipeline arm against it. The 3D front door and multi-model routing do not gate this; they are separate surfaces and the swap hedge, and ship after the baseline loop works.
4. Price any Gemini model arm before relying on an intro rate (figures unverified).

## Decisions
- Native Expo is v1 stack; web export stays as fallback and Gate A load check.
- Whether the kit helps is measured, not assumed.

## Open questions
- Gate A uses a web export; does a web-passing build really run as a native Expo app? Until Gate B (phone proof) passes, no run claims "runs on a phone". Test: a native boot check added to Gate A if one exists headless.
- What the `/chat` block is (held for Chase).
- Maps pieces (place picker, store locator, travel times) for generated apps: each app gets its own key, never ours.

## Log
- Dec 13: Gemini review said Fix first; adopted fixes 1 and 2, partly dropped 3 (front door and model swap are not part of the pipeline's v1 gate, so they are marked non-gating instead of cut). Challenge became an open question.
- Dec 12: created from docs/mvp-o-matic-plan.md and the Google-first plan section 4.
