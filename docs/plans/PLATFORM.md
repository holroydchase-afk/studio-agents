# Plan: shared platform (running doc)

Status: draft v1, Dec 12 2026. **TDD, always: failing tests first, committed red, then green 3x, for every task.**
Review flow: draft, Gemini review (`tools/plan-review-gemini.mjs`), the author makes the final call and records it, Chase approves on a card.

## Goal
One spine under the separate lanes (Ask, Build, Simulate, Predict): one run record, one spend view, one console. Earned by shipping two lanes on the same ledger, not by designing it up front.

## Current state
- Release 1 plan decided Dec 11: a read-only showcase (forecast scoreboard with historical and live verdicts kept separate, a runs-and-spend view, a five-minute case study). No date: done when its gate passes.
- Gate: a stranger can explain historical vs live, verify a published forecast checkpoint, and trace one debate run and one forecast batch to recorded costs.
- Spend ledger lives in the Abundance Town repo (`evals/spend/`); others write by pull request or are imported read-only.
- Shared tools here: `tools/model-call.mjs` (one question to Gemini, Qwen or Grok) and `tools/plan-review-gemini.mjs` (plan critique saved next to the plan).

## Next steps
1. Finish Release 1 items in order; application work preempts all platform plumbing.
2. Extend `run-record/1` with optional fields only; every existing run must still validate.
3. Model swappability as the through line: every runner and arena can swap the model behind it.
4. Google Maps pieces behind the existing client interfaces, each with a registry entry `store_ok: false`.

## Decisions
- Recorded spend with coverage and "unknown cost" labels; no shared cap until reserve-and-reconcile exists.
- "Forecasts existed before outcomes" is claimed only after a head hash is published publicly with its own date; publishing waits for Chase's go.

## Open questions
- Where the shared door (P2) lands after Release 1.
- Whether plan review stays on every plan or only big ones (decide after a few weeks of Gemini reviews).

## Log
- Dec 12: created from Abundance Town docs/PLATFORM.md and the Google-first plan.
