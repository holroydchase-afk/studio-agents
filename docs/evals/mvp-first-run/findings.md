# MVP-o-matic first supervised run: findings kept for the evals

Dec 1, 2026. One Claude played every stage (no sub-agents) on the sample idea "Pantry check" (`pantry-check.md`), from idea file to built app, gates and receipt, in about 8 minutes wall clock. Source: the run's own command output; nothing here is a claim beyond that. Files in this folder are the run's deliverables, so the blind eval harness can use them as the first "B arm" sample (`receipt-blind.md` is the `--blind` card).

## What the run showed
- Intake, sandbox, `create-app` v0.1.0, build, gates and receipt all ran; the idea's success check held (3 items marked low show on the shopping list; `shot.png`).
- Gates (`gates.txt`): typecheck, tests 3 of 3, web-load, privacy-secrets, privacy-deps and privacy-licences pass. `expo-go` and `phone-proof` stay pending (no `check-expo-go.sh` from `create-app`, no phone). Receipt outcome was `complete`.
- The gates passed only on the third run; the first two failed on the environment (see EF-MV-2 and EF-MV-5). That is a real cost the A/B must count.
- Not measured: tokens (recorded as 0), phone proof, the Expo SDK check.

## Findings
IDs follow `EF-MV-n`. Severity: P1 breaks a claim or a gate, P2 is friction. Each gets a failing test before its fix.

| ID | Sev | Where | Finding | Evidence |
|---|---|---|---|---|
| EF-MV-1 | P1 | `tools/run-receipt.mjs` | `--blind` card prints `- [object Object],[object Object],[object Object] added` for dependencies (the card path prints the array, the JSON path prints the count) | `receipt-blind.md` at the run |
| EF-MV-2 | P1 | `tools/mvp-gates.mjs` | The scrubbed env drops `PLAYWRIGHT_BROWSERS_PATH`, so the real web-load path fails ("the loader threw or timed out"; "Executable doesn't exist at /root/.cache/ms-playwright") unless the loader hard-codes the path (`gate-loader.mjs`) | gate run 1 and 2 |
| EF-MV-3 | P1 | receipt honesty | A run that cannot see tokens prints "0 tokens" and a model per stage as if measured; the card should say "not measured" (AGENT BAR: claim only what logs show) | `receipt.md` |
| EF-MV-4 | P2 | `mvp-gates --json --out` vs `run-receipt --gates` | `--out` with `--json` writes JSON, which `run-receipt --gates` cannot read; the line format is needed | run step 6 |
| EF-MV-5 | P2 | `privacy-deps` | Needs a `name \| reason` line for every dependency including devDependencies, read from `app/DEPS.md`; the first run failed with "30 of 30 dependencies have no name \| reason line" | gate run 1 |
| EF-MV-6 | P2 | `run-receipt --deps` | Rejects any line without a pipe (headings, comments) while `mvp-gates` accepts `#` comments and table rows; and it counts everything given as "added", so the added-only list had to be kept apart from DEPS.md | run step 7 |
| EF-MV-7 | P2 | `tools/mvp-sandbox.mjs init` | Fails with "the sandbox folder (--root) does not exist"; the root has to be created first | run step 2 |
| EF-MV-8 | P1 | Building Blocks `create-app` v0.1.0 (not ours) | No `npx` bin entry, no `export:web` script, no `check-expo-go.sh`, and three web dependencies had to be added (react-dom, react-native-web, @expo/metro-runtime). Goes to Building Blocks as an intake issue | run step 5 |
| EF-MV-9 | P2 | ledger | The `tests-pre` stage was a hand-written "red" note, not independently checked, so a green ledger does not prove test-first | ledger.json |

## How the evals use this
- `receipt-blind.md` plus the app (not copied here) is the first B-arm sample; arm A has no run yet.
- EF-MV-1, 2 and 3 become failing tests in studio-agents (first-run fixes PR). EF-MV-8 is filed against Building Blocks, not fixed here.
- Re-run the same idea after the fixes; the gate pass count on the first try is the number to watch.
