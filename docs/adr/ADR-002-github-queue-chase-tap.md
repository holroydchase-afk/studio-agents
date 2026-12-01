# ADR-002: GitHub is the queue; a run starts only on Chase's tap

Status: proposed. The queue side is built against an injected `io`; the sender check is built as a function; the GitHub `io` and the identity of the sender are not built.
Date: 2026-12-01

## Context
The goal is "drop an idea, go to sleep, wake to a result" with no setup after the first tap. Needs: durable storage that survives a plan-limit stop, an audit trail, one idea at a time, and no new hosted service or cost. The plan also says each run is supervised, started by a tap, until the supervised dry run passes (`docs/product/SPEC-MVP-CHAT.md`, section 9; `docs/pipeline-plan.md`, decision 6).

## Decision
1. An idea is one file, `ideas/<id>/README.md`, in the private sandbox repo (ADR-003). Run state is read back from files beside it: `INTAKE.json`, `ledger.json`, `gates.json`, `receipt.json`. The queue is the folder listing plus `mvp-intake queue` (oldest first, one started at a time, a short-lived lock, `abort` for a crashed run).
2. Only the allowed sender may submit: `guardedSubmit` compares the sender to an allowed list by exact match; an empty list refuses everyone.
3. Starting the run is a separate tap by Chase (a Run button, planned as a GitHub-side trigger). It is not automatic while the supervised-first rule holds. The unattended nightly door stays off until Chase says resume.
4. The runner's credential is scoped to the sandbox repo only, never a product repo, never Hearth.

## Consequences
- No new service, no database, nothing to host. State is inspectable as plain files. A stopped run resumes at the stopped stage with the same receipt.
- Cost: GitHub is slow and coarse as a queue, and `createFile` (exclusive create) must be implemented in the real `io`, otherwise two processes can race on one id (documented in the spec addendum).
- Open: what identifies the sender (spec item M1.4) is undecided. This ADR proposes the GitHub identity that can push to the sandbox repo, with the Run tap as a `workflow_dispatch` or a label only Chase can apply. Not verified: the host, trigger API and token scope were left to the architect and none exists.
- Rejected: a hosted function with its own auth (cost and abuse surface before the bet is proven); public sign-up (adds auth and abuse); automatic start from the queue (conflicts with supervised-first).

Evidence: `tools/mvp-front-door.mjs` (`githubQueueRunner`, `guardedSubmit`), `tools/mvp-intake.mjs`, `docs/product/SPEC-MVP-CHAT.md`.
