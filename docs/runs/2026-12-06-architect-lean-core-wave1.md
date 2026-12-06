# architect, lean-core Wave 1 (studio-agents PR #256), 2026-12-06

Findings (ARCH-R, each fixed with its own failing test first except R1):
- ARCH-R1 (P1): building-blocks `scripts/tests/lean-core-wave1.test.mjs` CL-2 runs agent-scorecard, which the sync now removes. Handled in the building-blocks sync PR: drop or rewrite that test.
- ARCH-R2 (P1): `feedback-guard` and `check-triage` are needed by `scripts/add-feedback.sh` and `docs/feedback-loop.md`; they keep shipping (managed entries restored, not retired, not ignored, not in `STUDIO_ONLY`). 13 stay retired. Tests: `tests/studio-only-tools.test.mjs` ARCH-R2.
- ARCH-R3 (P2): a never-recorded retired file printed "kept, edited locally", which is untrue; it now prints "kept (no recorded hash)". Tests: `tests/studio-sync-retired.test.mjs` ARCH-R3.
- ARCH-R4 (P1): a retired path whose parent folder is a symlink out of the target could delete a file outside the repo; it is now realpath-checked and kept. Test: ARCH-R4 in the same file.
