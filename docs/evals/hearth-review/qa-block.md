```qa
verdict: red
red: shareFlow.test.tsx FLOW-5, FLOW-7, FLOW-11 fail (cannot find testID day-2026-11-28); bbTheme.test.tsx BBT-18 fails (needs git history, absent in the scratch copy)
suite: hearth-jest | npx jest --ci (app/, patches applied) | 3091/4 3091/4 3091/4
suite: hearth-tsc | npx tsc --noEmit (app/, patches applied) | 1/0 1/0 1/0
QA-R1 | P1 | app/src/screens/__tests__/shareFlow.test.tsx | FLOW-5, FLOW-7, FLOW-11 look for a calendar day 2026-11-28 and fail on 2026-12-01; the calendar window probably follows the real clock, not the faked TODAY (cause not proven) | app/src/screens/__tests__/shareFlow.test.tsx
QA-R2 | P2 | app/src/ui/__tests__/bbTheme.test.tsx | BBT-18 runs git show HEAD:app/package.json, so it fails in any copy without git history (the scratch copy here); the failure comes from this run's setup, not from a proven Hearth defect | app/src/ui/__tests__/bbTheme.test.tsx
```
