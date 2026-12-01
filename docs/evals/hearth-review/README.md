# Hearth review (MVP-o-matic review lane), 2026-12-01

Eval material, not a product claim. One Claude played every stage (the staff-pm spec was written by the chief of staff, not a separate agent run; qa-tdd was not run as an agent, the suites were run directly). Hearth was reviewed read-only: a scratch copy of `origin/main` at `a2a0c3d`, nothing written to the hearth repo. Elapsed time is an estimate (about 25 min; gates started 14:57 UTC and ended 15:10 UTC).

## Files
- `spec.md` the review-lane spec (passes `check-spec`), `ledger.json` the pipeline ledger, `receipt.md` the card from `run-receipt`.
- `gates.json` and `gates.txt` raw gate output from `mvp-gates --runs 3`. Caution: `gates.txt` is typed by hand from the JSON (the tool's `--out` wrote JSON); the receipt reads the JSON.
- `qa-block.md` the verify block (verdict red, passes `check-qa-report`). `findings.md` what the run showed and what it did not.

## Result as logged
Receipt outcome **partial**, verify **red**. Gates: typecheck fail, tests fail, web-load fail, privacy-secrets fail, privacy-deps fail, privacy-licences pass, expo-go pending, phone-proof pending (never run; needs a phone).

Most gate failures are not Hearth defects; see `findings.md`. The one real Hearth finding is filed as hearth intake #252.
