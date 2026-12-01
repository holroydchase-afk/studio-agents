# Run receipt: pantry-check

Outcome: **complete** (every stage finished and the checks passed)
Lane: ui, touches non-live, 7 min
Check verdict: green

## Stages
- staff-pm: done on sonnet, 0 tokens, 0 rounds
- tests-pre: done on sonnet, 0 tokens, 0 rounds
- build: done on sonnet, 0 tokens, 0 rounds
- verify: done on sonnet, 0 tokens, 0 rounds
- pr: done on sonnet, 0 tokens, 0 rounds

## Gates
- typecheck: pass
- tests: pass
- web-load: pass
- expo-go: pending
- privacy-secrets: pass
- privacy-deps: pass
- privacy-licences: pass
- phone-proof: pending

## Dependencies
- react-dom: web export needs it (React DOM renderer), version pinned by Expo SDK 58
- react-native-web: web export renders the React Native components in a browser
- @expo/metro-runtime: web export needs it for expo export --platform web

## Totals
- 0 tokens, 0 rounds
