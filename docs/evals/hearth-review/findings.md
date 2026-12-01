# Findings (HRV-F1..F6)

What each gate line means for Hearth, checked against run output. "Not verified" means I did not run or read it.

## Hearth (filed as hearth intake #252)
- **HRV-F1 (P1).** Jest: 3091 passed, 4 failed, same in 3 full direct runs. FLOW-5, FLOW-7, FLOW-11 in `shareFlow.test.tsx` fail with `Unable to find an element with testID: day-2026-11-28`; `TODAY` is faked to 2026-11-26 but the real date is 2026-12-01. Likely clock dependence; cause not proven. Matches the earlier review's QA-3 date-pinning warning.

## Not Hearth defects (setup or tool shape)
- **HRV-F2.** BBT-18 runs `git show HEAD:app/package.json`; my copy (git archive) has no history. Setup artifact.
- **HRV-F3 (tool, EF-MV candidate).** The gate runs `npm run typecheck`, and I installed with `--ignore-scripts`, so `patch-package` did not run. Result: typecheck "fail" (2 errors about `zoom` in `ViewerScreen.tsx`). After running `npx patch-package`, `tsc --noEmit` passed 3 of 3. The gate gave a false fail for an app that patches dependencies after install.
- **HRV-F4 (tool).** The gates assume the create-app shape: an `export:web` script, `DEPS.md` and `scripts/check-expo-go.sh`. Hearth has `export:web:fake` and `export:web:demo`, so web-load fails ("no export:web script") and privacy-deps fails (61 of 61 without a reason line). These say "not shaped like a generated app", not "Hearth is unsafe". The gates are not built for a mature app; a review-lane variant would need an app-specific config.
- **HRV-F5 (tool).** privacy-secrets says "11 file(s) look like they hold a secret (values not shown)" and names no file, so it cannot be triaged. A loose keyword grep of mine found matches in code and tests (for example `SupabaseApi.ts`, `InviteCard.tsx`, secure-session tests); I did not inspect values, so this is **not verified** either way. The tool should print file paths, never values.
- **HRV-F6 (tool).** The tests gate says only "0 of 3 runs passed"; it does not list the failing tests, so F1 needed a manual rerun.

## Not run
Phone proof, Expo Go check, Playwright e2e, backend SQL suites, the lint gate. Pending, not green.
