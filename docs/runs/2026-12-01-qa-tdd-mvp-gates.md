# qa-tdd run: mvp-gates red tests (GATES-1..47)

Wrote tests/mvp-gates.test.mjs (48 node:test cases) and wired it into tests/check.sh after the SANDBOX line. Red: 48 of 48 fail, all with `Cannot find module tools/mvp-gates.mjs` (the tool does not exist yet), the right reason. One red run, before the build. The green path is unverified, so a test bug is possible; the engineer should report any assertion that looks wrong. Not built: tools/mvp-gates.mjs.

Covered: no/missing/file/bad-JSON app; unknown, valueless, duplicate flags; --runs 0, -1, 1.5, abc, empty, 11, 1e1, " 3" (refused, nothing run) and 1, 10 (accepted); bad MVP_GATES_TIMEOUT_MS and missing loader module; kill switch in cwd, in the app, dangling symlink, nothing ran; eight gate lines in fixed order; --json shape; run-receipt pipe (counts 5 pass, 1 fail, 2 pending); typecheck pass/fail/missing; tests exactly N runs, all-fail vs flaky in three orders; timeout kills the child (pid dead); 3 MB flood; cwd is the app; env scrub for all four child kinds (seven secret vars, names and values); web-load pass, five fail shapes, export fails/missing/no index, stale dist, playwright-unresolvable pending (NODE_PATH emptied), export failure not hidden as pending; expo-go absent/0/nonzero/symlink-outside; Gate B pending with and without the token flag; secrets in five file types and five token shapes, node_modules/dist/.git skipped, short value ok, symlinks not followed, secret in DEPS.md; DEPS.md missing/empty/partial/pipe in reason/lookalike/comments; licences string/array/object/empty/absent/not installed/fail-beats-pending/scoped/malformed; app unchanged except dist and .expo; output never has app content, script output, DEPS reasons or secret values (plain, json, --out, stderr); --out equals stdout, atomic, no temp files, equal to inputs or a symlink to one, inside the app, missing dir, a directory; symlinked app; npm lifecycle hooks and other scripts never run; no shell (hostile path); fake gh/curl/git never called; deterministic output; broken scripts field.

Not covered: real playwright and a real Chromium (the pass path is only proven through MVP_GATES_LOADER; the default playwright resolution has no passing test, only the unresolvable one), real expo and real npm install, Windows paths, unreadable files (runs as root), a secret in the exported dist bundle, a token split over lines or encoded, hard links, time zones (no date input), duplicate gate names from odd package.json, process-group kill of a grandchild.

tool: agent-memory | ok | searched mvp gates; only mvp-eval and run-receipt findings returned (QA-R3 of run-receipt: brief silent on failed gates vs outcome, same theme as QA-R1 below)

QA-R1 | P2 | docs/mvp-o-matic-plan.md step 6 | brief silent on the exit code when a gate fails (tests assume exit 0, verdict in the lines), on gate names, and on where words like flaky, timeout and "needs Expo token" go given lines must be exactly `name | status` (tests assume --json `detail`) | tests/mvp-gates.test.mjs GATES-6, 7, 12, 26
QA-R2 | P1 | docs/mvp-o-matic-plan.md line 13 | Gate A's web load check is only tested with an injected loader; the real playwright path (red-screen detection, console errors) has no test, so "no red error screen" is unproven on a real export until a real-browser case exists | none (needs playwright and chromium in CI)
QA-R3 | P2 | brief | missing typecheck, test or export:web script assumed fail (not pending); a symlinked check-expo-go.sh is assumed pending and never run; symlinks inside the app are never followed, which also means a symlink can hide a secret from the scan; timeout env name MVP_GATES_TIMEOUT_MS and --runs range 1..10 are assumptions | GATES-9, 13, 20, 25, 30, 3, 4
QA-R4 | P1 | privacy gate scope | the secret scan skips dist/, so a token inlined into the exported bundle at build time (for example an EXPO_PUBLIC_ var) is not caught; and the env scrub means export:web builds without it, but a hard-coded fallback is still scanned only in source | none (needs a PM call)
QA-R5 | P2 | brief | npm lifecycle hooks (pretest, posttest) are assumed never run (npm run with --ignore-scripts); the app's own test script can still run arbitrary code, so the allowlist limits which scripts run, not what they do; a real sandbox or no-network is out of scope here | GATES-43
QA-R6 | P2 | tests/check.sh | when the tool lands, the README-list check will fail until README.md lists `mvp-gates` (same as SANDBOX QA-R6) | none

tool: agent-guard | ok | kill qa-tdd
tool: log-agent-run | ok | hook mode, qa-tdd logged

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for tools/mvp-gates.mjs (GATES-1..47)
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched mvp gates
tool: log-agent-run | ok | hook mode
verdict: red
findings: 6
p0: 0
artifact: tests/mvp-gates.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```

## Post-build attack (GATES-50..68, on local/gates)

Started from commit 7e1cd1ac. tool: agent-memory | ok | searched mvp gates env scrub (only the five earlier QA-R findings returned). tool: agent-guard | ok | kill qa-tdd (exit 0).

Wrote 19 tests (GATES-50..68; the file is now 68 tests) against tools/mvp-gates.mjs. Red on the committed tool: 15 of the 19 fail, each for the stated reason (53 passed, 15 failed in the full suite, 1 run). GATES-51 (grandchild kill on timeout and on exit), 52 (dist symlink to an outside folder or the app's parent is unlinked, never deleted through), 54 (a folder or --out named `-rf`, `--flag=value`) and 55 (200 MB child output) passed on the first run: the tool was already right there, and they stay as guards.

Red reasons: 50 an npm token in ~/.npmrc and `npm config get` reached the child (HOME was passed through). 53 `--app /` got "no package.json" instead of a refusal; an app equal to HOME, a parent of HOME or a parent of the tool's repo was accepted, and the export step deletes `<app>/dist`. 56 a loader that logs or rejects late wrote to the tool's stdout and crashed it (exit 1, stack). 57 a loader's process.exit(0) ended the tool with no output; a leaked setInterval hung it; a top-level await that never settles exited 13 with nothing printed; one that takes 12 s was not under the timeout. 58 the loader inherited GITHUB_TOKEN and friends. 59 files over 5 MB were skipped, so a token in a real Expo bundle passed. 60 JSON keys (`"api_key": "..."`), private_key and `user:password@host` URLs passed. 61 an inlined `apiKey:"..."` literal in dist, glpat-, hf_ and a URL password passed. 62 a UTF-16 `.env` hid its tokens. 63 `src/dist/` and `src/.expo/` hid secrets (skipped at any depth). 64 optional and peer deps were not counted, placeholder reasons (`-`, TODO, tbd) counted as reasons, markdown table rows, backticks and case were rejected. 65 UNLICENSED, NONE, UNKNOWN counted as a stated licence; SEE LICENSE IN was accepted without the file. 66 a symlinked node_modules, package folder or package.json was read through. 67 `--out` over a FIFO replaced it with a regular file (as root, `--out /dev/null` would replace the device node; not tried here). 68 MVP_GATES_TIMEOUT_MS above 2147483647 was accepted (Node turns it into 1 ms).

A fix was written and run test-first, then taken out again: this role does not change product code. The 19 tests passed 68 of 68, three times (198, 196, 193 s), with the fix applied (and tests/check.sh 1014 passed, 0 failed with it applied), then tools/mvp-gates.mjs was restored to the committed version. The proposed patch is a file outside the repo, for the engineer to read and apply: /tmp/claude-0/-home-user/eec23435-6c87-5a64-a6d0-360d45a22714/scratchpad/mvp-gates-proposed-fix.patch. So the tool on local/gates is still red on 15 tests and `bash tests/check.sh` is red until the engineer lands the fix. Running the patch also exposed one test bug of mine: GATES-68 first assumed an empty MVP_GATES_TIMEOUT_MS means unset; the tool (rightly, as before) exits 2 on it. Fixed in the test. Also removed a stray counter in GATES-53's fixture.

Boundaries covered: --runs (earlier), timeout 1 ms, 2147483647, 2147483648, 3000000000, 9007199254740993, -1, "", "05", "+5", "1e3", "0x10", " 5", "5 "; files of 0 / 4 MB edge / 6 MB with the token at the start, across a read-window edge and at the end; UTF-16 LE and BE. Not covered: unreadable files (runs as root), files over 512 MB, a real Chromium, hard links, a process that calls setsid to leave the group, a closed stdout pipe (EPIPE), two tool runs on one app at once, `--out /dev/null` (would damage this sandbox), Windows, time zones (no date input).

QA-R7 | P1 | privacy-secrets | files over 5 MB are skipped without a word, and a real Expo web bundle is that big, so a token in it passes | tests/mvp-gates.test.mjs GATES-59
QA-R8 | P1 | web-load loader | the loader runs inside the tool: process.exit, a leaked timer, a never-settling or slow top-level await, a late rejection, console output and the full env all reach or kill the tool | tests/mvp-gates.test.mjs GATES-56, GATES-57, GATES-58
QA-R9 | P1 | env scrub | HOME is passed to children, so ~/.npmrc and `npm config` tokens are readable by the app's scripts | tests/mvp-gates.test.mjs GATES-50
QA-R10 | P1 | web-load dist delete | --app of /, HOME, a parent of HOME or a parent of the tool's repo is accepted and `<app>/dist` is deleted | tests/mvp-gates.test.mjs GATES-53
QA-R11 | P1 | privacy-secrets | JSON-quoted keys, private_key, user:password@host URLs, glpat-, hf_, UTF-16 files and key-named literals in dist (Expo drops the EXPO_PUBLIC_ name) are missed | tests/mvp-gates.test.mjs GATES-60, GATES-61, GATES-62
QA-R12 | P1 | privacy-secrets | a folder named dist or .expo at any depth is skipped, so src/dist/ hides secrets | tests/mvp-gates.test.mjs GATES-63
QA-R13 | P1 | --out | an existing FIFO, device or other non-regular file is replaced by a regular file; as root that includes /dev/null | tests/mvp-gates.test.mjs GATES-67
QA-R14 | P2 | MVP_GATES_TIMEOUT_MS | above 2147483647 Node uses 1 ms, so every child is killed and a warning is printed | tests/mvp-gates.test.mjs GATES-68
QA-R15 | P2 | privacy-deps | optional and peer deps are not counted; placeholder reasons count; markdown table rows, backticks and case are rejected | tests/mvp-gates.test.mjs GATES-64
QA-R16 | P2 | privacy-licences | UNLICENSED, NONE, UNKNOWN count as a stated licence; SEE LICENSE IN is accepted without the file; symlinks under node_modules are followed (brief: never) | tests/mvp-gates.test.mjs GATES-65, GATES-66
QA-R17 | P2 | process kill | a grandchild that calls setsid (own process group) survives the group kill; there is no sandbox or cgroup, so the allowlist limits which scripts run, not what they do (see QA-R5) | none
QA-R18 | P2 | privacy-secrets | false positives: `token: ${{secrets.X}}` written without spaces and `token = process.env.SOME_LONG_NAME` match the keyword rule, and the failure says only a count | none
QA-R19 | P2 | tool | the Playwright loader path is still unverified (QA-R2); unreadable files and files over 512 MB are skipped silently; package.json is read without a size cap; there is no --help (exit 2 unknown flag) | none

tool: log-agent-run | ok | hook mode, qa-tdd logged on local/gates (the agentrun block for this run is in docs/runs/2026-12-01-qa-tdd-mvp-gates-attack.md: one block per file)
