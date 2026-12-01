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
