# NOTE: front door stack (architect, answers SPEC-FRONT-DOOR-SCREENS section 6)

Dec 1, 2026. Architect. Verdict: OK with changes. Rung: an Expo app is above the ladder's no-build rungs, but the spec's "Reuse" call already settled it (the `/chat` block is the reason); nothing new to approve beyond the pin. Cost to undo: delete `apps/front-door/` and one workflow; nothing at the root changes. No STACK.md or STU-DEC entry needed (no new dependency or vendor; the app is one consumer of Building Blocks). I did not read pm-tools STACK.md or STEERING.md in this run (not in the container); re-check them if Chase's steer changed.

## 1. Pin
- `git ls-remote origin main` on building-blocks gave `c94ac595699e05d208bc22cfdef6dedfd1a933ed` (Dec 1, "Merge pull request #72 ... create-app-mvp-gates"). I fetched it and `git ls-tree` shows `src/chat/` (ChatScreen, builtins, controller, fake, types, tests, stories) is on that commit. `package.json` there is 0.2.0 and exports `./chat`.
- The remote has only the tag `v0.1.0` (`git ls-remote --tags`), so `v0.2.0` does not exist yet. Recommendation stands: ask the Building Blocks thread to cut `v0.2.0` now; until it exists, pin the full 40-character commit above. Never `main`, never a short sha.
- Form: `"@holroyd/building-blocks": "github:holroydchase-afk/building-blocks#c94ac595699e05d208bc22cfdef6dedfd1a933ed"`. The engineer re-runs `git ls-remote` on the day of M2.2 and pins whatever head still contains `src/chat/`. The package exports TypeScript source, so Metro transpiles it; expect to confirm that in the M2.2 export.

## 2. Versions (vendor pages, read Dec 1, 2026, by fetch)
- docs.expo.dev/versions/latest/ (shows SDK 58.0.0): row `58.0.0 | RN 0.88 | React 19.3.0 | react-native-web 0.21.0`.
- expo.dev/changelog: latest release is Expo SDK 58, dated Oct 15, 2026.
- reactnative.dev/versions: latest stable React Native is 0.88.
- registry.npmjs.org/expo/latest: `expo` 58.1.0 (peers: react, react-native `*`, react-native-web optional; `@expo/metro-config ~58.0.24`). registry.npmjs.org/react-native-web/latest: 0.21.4 (peers react and react-dom ^18 or ^19).
- The set `expo ~58.0.19`, `react 19.3.0`, `react-dom 19.3.0`, `react-native 0.88.0`, `react-native-web ~0.21.0`, `react-native-safe-area-context ~5.10.1` (all from Building Blocks' own peer list) matches the vendor's SDK 58 row. Two things to settle in M2.2 with `npx expo install --check`, not from memory: (a) `expo ~58.0.19` does not include the current `expo` 58.1.0, so the app takes a 58.0.x patch; (b) the npm registry lists `react-native` 0.88.1 as a dev dependency of `expo` 58.1.0, so the exact patch comes from `expo install`. I could not confirm from a page that SDK 58's web export works with this set; that is the M2.2 acceptance ("export loads"), not a claim made here.
- No host was blocked.

## 3. One package.json, own lockfile
- Yes: `apps/front-door/package.json` and `package-lock.json`, nothing added to the root (the root has no package.json today; keep it that way).
- Checks that scan the tree: `tests/check.sh` line 647 runs `grep -rnE ... '$root'` with only `--exclude-dir=.git`, so it would scan `apps/front-door/node_modules` and the export folder. Fix in the M2.2 PR with its own red test: add `--exclude-dir=node_modules --exclude-dir=dist` there. The git-based scanners (`.github/privacy-scan.py`, `tools/check-private.mjs`) use `git ls-files` plus untracked files minus ignored, so they are safe once `.gitignore` lists `apps/front-door/node_modules/` and `apps/front-door/dist/`. Also add `apps/front-door` to the ESLint ignores in `eslint.config.mjs` (the app has its own TypeScript config) and keep it out of gitleaks (it scans history, so no change).
- Install only in the app job: `npm ci --ignore-scripts` inside `apps/front-door`; the root `checks` job never installs it. The same trick the Playwright step already uses (install outside the checkout) is the fallback if any root grep still finds it.

## 4. tools/ import: watchFolders, no copy
- `metro.config.js` in the app: start from `expo/metro-config`'s default, then `config.watchFolders = [...config.watchFolders, path.resolve(__dirname, "../../tools")]`. No copy step, so `tools/mvp-front-door.mjs` and `tools/secret-patterns.mjs` stay the single source (`secret-patterns.mjs` is already pure; the front-door file imports it relatively, so both resolve from that one folder).
- Metro resolves the contract's own imports from `tools/`, which has no `node_modules`; the contract imports nothing else, so nothing breaks. Keep `.mjs` in `resolver.sourceExts` (Expo's default has it). Do not add `tools/` to the app's `nodeModulesPaths`. Import by relative path (`../../../tools/mvp-front-door.mjs`) or an alias in `babel.config.js`; the relative path is simpler.
- M2.1 must land first: the contract must have no `node:` import and no `Buffer` (`grep` on current `tools/mvp-front-door.mjs` finds neither; the red test in M2.1 should assert that on every file Metro will pull in). I did not edit `tools/` or any test.
- Not verified: I could not run `expo export` here; M2.2's export is the proof.

## 5. New runtime dependencies
None beyond the vendor peers. `react-native-safe-area-context` is a peer of the chat block and already in the list; add only the Building Blocks peers `/chat` actually imports (check `src/chat/*.tsx` imports in M2.2; the `expo-*` modules in its peer list are optional or belong to other layers, so do not install them "just in case"). Dev only: TypeScript, `@testing-library/react-native`, `jest-expo`, matching the versions Building Blocks pins.

## 6. CI job
- New file `.github/workflows/front-door.yml` (a CI workflow, so this note is the architect sign-off): triggers `pull_request` and `push` to main with `paths: ["apps/front-door/**", "tools/mvp-front-door.mjs", "tools/secret-patterns.mjs", ".github/workflows/front-door.yml"]`. The tools files are in the filter because the app imports them; the spec's `apps/front-door/**` alone would miss a contract change that breaks the export.
- One job: Node 22 (Expo SDK 58 needs Node >= 22.13 per the docs table), `npm ci --ignore-scripts` in the app, typecheck, tests, `expo export --platform web`. No deploy step; Pages deploy waits for Chase. Pin actions by full sha like the other workflows (`tools/check-actions-pinned.mjs` enforces it).
- Branch protection: a path-filtered required check never reports on other PRs, so do not make it required; the studio rule (merge on green) then relies on the check running when it applies.

## Needs from others
- Building Blocks thread: cut `v0.2.0` (INTAKE: the change is the tag; the reason is section 1; no files).
- Engineer in M2.2: the `check.sh` exclude, `.gitignore`, ESLint ignore, workflow, each with a failing test first (qa-tdd).

## 7. axe-core (devDependency, Dec 2, 2026, architect)
- Verdict: OK. `axe-core` 4.14.1 (exact pin), dev only in `apps/front-door`, so `tests/front-door-a11y.test.mjs` FDT-18 can run axe on the web export. Reason: WCAG A and AA is a spec signal and "axe was not run" must never read as green. Checked Dec 2, 2026 on registry.npmjs.org/axe-core: 4.14.1 published Nov 16, 2026 (16 days old), the `latest` tag, not deprecated, no dependencies, no install scripts. Licence MPL-2.0 (file-level copyleft; we only install it in tests, never modify, bundle or ship it, so it adds no obligation to the MIT code). No runtime or bundle impact (the export never imports it), no network or telemetry at test time (the test injects `axe.min.js` from disk). Cost to undo: delete one line and refresh the lockfile.
