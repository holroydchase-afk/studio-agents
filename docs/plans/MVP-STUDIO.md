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
1. Baseline first: build the harness and run the old-way arm before adding features.
2. Idea-intake contract and a written definition of "MVP done" (same gates every run).
3. Least-privilege for unattended runs: write access to the sandbox repo only.
4. Price a Gemini model arm before relying on any intro rate (figures unverified).

## Decisions
- Native Expo is v1 stack; web export stays as fallback and Gate A load check.
- Whether the kit helps is measured, not assumed.

## Open questions
- What the `/chat` block is (held for Chase).
- Maps pieces (place picker, store locator, travel times) for generated apps: each app gets its own key, never ours.

## Log
- Dec 12: created from docs/mvp-o-matic-plan.md and the Google-first plan section 4.
