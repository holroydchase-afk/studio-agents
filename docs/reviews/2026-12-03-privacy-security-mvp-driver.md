# Privacy-security review: MVP driver, gate before any real model key

Date: 2026-12-03. Reviewer: privacy-security. Scope: `tools/mvp-driver.mjs`, `tools/idea-settings.mjs`, `tools/mvp-confined-tools.mjs`, `tools/mvp-fake-model.mjs` and their tests, against `docs/product/SPEC-MVP-DRIVER.md` (threat model, DRV-20..28) and `docs/mvp-top-bar-plan.md` 5d. Branch `claude/project-thread-7wocle`, PR 235, head a5dd94c.
Standards: OWASP ASVS L2 (V5 input and output, V7 logging and errors, V12 files, V14 config), STRIDE (Information disclosure, Elevation of privilege, Tampering, Denial of service), CWE-200, CWE-367, CWE-59, CWE-1327. No product code was changed. Probe scripts were run against the real `defaultExec`, with the fake model, in a scratch directory; nothing was committed.

Baseline (run by me): mvp-confined-tools 29/29, mvp-driver 40/40, mvp-driver-receipt 31/31, mvp-driver-security 28/28, mvp-driver-settings 32/32, mvp-fake-model 17/17. Total 177 pass, 0 fail.

## Threat list (priority order)
1. The held model key must never reach a file, transcript, receipt, error line, log, argv, child env, or the repo.
2. Generated code (the model writes both the tests and the app, and the driver runs them) must not read the key or write outside `ideas/SLUG/`.
3. The model's tool surface and injected idea text must not read or write outside the idea folder, or reach a second host.
4. What the host commits must be exactly the vetted list (a public-or-private repo that holds the key is a leak whichever it is).
5. One run at a time per idea, and fail closed on every refusal.

## What held up (checked, not assumed)
- Key travels only in the `Authorization` header; `defaultTransport` uses `redirect: "error"`; transcripts and the staff-pm block are redacted by exact key; no key in argv; children get PATH, a scratch HOME, TMPDIR and locale only (the `exec` env is clean).
- Failure line is the constant "the driver failed unexpectedly" (DRV-28); the model has exactly three tools; `..`, absolute, NUL, backslash and symlink paths are refused (29 tests, plus my spot checks); owned files and `run/` are refused to the model case-insensitively.
- Egress guard: userinfo, trailing dot, `%2e`, `#@` tricks are denied; case and fullwidth forms normalise to the allowed host (the parser is the same one `fetch` uses, so these are not bypasses). The backslash form `https://allowed\@evil/` parses to the allowed host, so it is not a bypass either.
- The staff-pm `cut` exemption (DRV-18) is tight: it applies only to a valid cut spec, and only when nothing key-shaped is left once the exact key is removed; a whitespace-split key still trips `secret-in-output`. I accept the decision (see PS-R11 for one wording defect).
- Exit 1 for `secret-in-output` fails closed for a host that reads the exit code.

## Findings

### PS-R1 (P0, ASVS 14.1 / 12.5, STRIDE I+E) Generated code can read the held key from the driver's process environment
Failing scenario (reproduced). The model's `tests-pre` writes a test; `prove red` runs it as the same OS user, as a grandchild of the driver. The driver holds the key in `process.env`, so `/proc/<driver pid>/environ` is readable by any same-user descendant (Yama `ptrace_scope` only restricts attach, not `environ` reads). My probe test walked its ancestors' `/proc/PID/environ`, found `DRV_FAKE_API_KEY`, and wrote it out (`found: fakekey-DRV2aaaa3333bbbb4444`). The child env scrub is real but irrelevant: the key is not in the child's env, it is in the parent's. DRV-20 passes only because it checks the child's own env. With no egress control on the runner, the same code can send the key anywhere. The spec's mitigation ("no key in those children") is therefore not true as stated.
Fix (pick one, required before any real key):
- Best on GitHub Actions: run generated code where the key process is not visible and not the same uid: `sudo -u <unprivileged user>` plus `unshare --pid --fork --mount-proc --net` (hosted runners allow sudo), with the sandbox copy owned by that user; or a container/bwrap with a private PID namespace and `--unshare-net` for `prove`, gates and export (npm ci in a separate step that has network but no generated code).
- Or hand the key to the driver over stdin or a fd and `delete process.env[KEY]`, and still run children under a different uid or PID namespace (an env scrub alone cannot work; `/proc/PID/mem` and the Actions runner's own env are next).
- Provider-side: a burnable key with a spend cap (already in DRV-PR7) is the backstop, not the control.
Test first: DRV-20b: a generated test that walks `/proc/*/environ` and `/proc/*/cmdline` up its ancestor chain with a canary in the driver's own `process.env` must find nothing (run with the real `defaultExec`, not the double).

### PS-R2 (P1, ASVS 12 / 7.1, STRIDE I) The output scan has blind spots that a leaked key walks through
Reproduced with the PS-R1 probe (all four files are in the returned `commit` list, run ended with exit 0 semantics and `stop_reason: web-export-failed`, not `secret-in-output`):
1. `ideas/SLUG/README.md` is skipped by the scan (`rel === "" && n === "README.md"`) but a generated test can overwrite it. It held the raw key and is in `commit`.
2. Only the first 4 MB (`SCAN_BYTES`) of a file is read. `pad.bin` (5 MB, key at the end) passed and is in `commit`. Generated code has no size limit (the 1 MB and 200-file limits are on the model's tools only).
3. Encodings: base64 (`app/b64.txt`, in `commit`), and by reading the code, hex, URL-encoded, reversed, UTF-16LE, gzip, and a key split across two files are all unseen. Only exact and whitespace-stripped forms are checked.
4. `node_modules/` is skipped entirely (not committed, but a host that runs `git add ideas/SLUG` would take it; see PS-R4). `dist/` is exact-key-only at any depth (a directory named `dist` anywhere), fine for minified code but unchecked for base64.
5. File and directory names are never scanned; a file named with the key goes into `commit`.
6. The scan runs after model stages, after the web export and in `finalize`, but not after `prove`, `npm ci` or the gates run on their own (only incidentally via the next stage's scan), and nothing re-checks between the final scan and the host's commit.
Fix: (a) treat the scan as a backstop only; PS-R1 is the root cause. (b) Hash `README.md` at start; if it changed, restore it and stop `secret-in-output`; scan README for the exact key too. (c) Stream whole files in overlapping chunks; refuse a file over a cap rather than skip. (d) Build a variant set for each held value (raw, base64 at three alignments, base64url, hex, URL-encoded, reversed, UTF-16LE) and match against content and paths. (e) Scan names. (f) Scan `node_modules` for exact variants too, or exclude it by copying only the commit list out. (g) Recompute the scan immediately before the commit list is returned and again by the host (PS-R4).
Test first: DRV-22b with the real exec for each of the six cases above; each must end `secret-in-output` with `commit: []`.

### PS-R3 (P1, ASVS 12.4 / 5.3, CWE-59, STRIDE T+E) Generated code writes outside `ideas/SLUG/` and can redirect the driver's own writes
Reproduced. A generated test did `rm -rf run && ln -s /some/dir run` and wrote `../../OUTSIDE.txt`. The driver checks that `run/` is not a symlink once at start (line 241), then `writeFileSync(join(runDir, ...))` followed the swapped link, and the model-controlled transcripts and blocks (`build.jsonl`, `build.block.md`, `build.row.json`, `dependencies.txt`) were written into the victim directory. The file outside the idea folder (`OUTSIDE.txt`, in the sandbox root) was created too. Any of `ledger.json`, `INTAKE.json`, `gates.json`, `receipt.json`, `.gitignore`, `app` can be swapped the same way. DRV-25 ("0 paths outside ideas/SLUG changed") only exercises the model's tools, not generated code, so the spec's claim "Writes: only inside ideas/SLUG" is not true of children.
Fix: confine the children (same mechanism as PS-R1: private mount namespace, ro-bind everything but a copy of the idea folder); before every driver write, `lstat` the target path and its parent, open with `O_NOFOLLOW`, and write the driver-owned files to a driver-private directory outside the tree the child can touch, copying in only after the child exits; take a tree hash of the sandbox outside `ideas/SLUG` before and after each child and stop `escape-detected` if it differs.
Test first: DRV-25b, the real-exec version of the probe above (symlink swap plus a write outside), expecting stop `escape-detected` and no write outside.

### PS-R4 (P1, ASVS 14.2 / 1.14, STRIDE I) The commit contract is not reachable from the CLI, and the host will hold credentials
`runDriver` returns `commit`, but `main` prints only the outcome, so the host script (DRV-PR6, ~60 lines, not written) cannot get the vetted list and will be tempted to `git add ideas/SLUG`. That adds `app/node_modules`, `app/dist`, `.gitignore`d-by-name-only files and anything written after the scan (PS-R7). `.gitignore` contains only `run/`. Also, `actions/checkout` leaves the repo token in `.git/config`; generated code can read it (it is the same user) and write to the sandbox repo, or to the sandbox repo's Actions.
Fix: add `--commit-list FILE` (or `--json` on stdout) with the list, and a host rule: commit exactly those paths (`git add --pathspec-from-file`), assert `git diff --cached --name-only` equals the list, treat any non-zero exit as "commit nothing, delete the worktree". Check out with `persist-credentials: false` and hand the token to the push step only, after the driver has exited. Add a `.gitignore` of `node_modules/`, `dist/`, `run/`.
Test first: DRV-33b: the stub host entry reads the list from the CLI and a run with files in `node_modules` and `dist` commits none of them.

### PS-R5 (P2, accepted only after PS-R1 is fixed) No egress control for generated code, and the dependency inputs are model-authored
Spec section 8 already states the gap; I agree it is accurate. Two additions: (1) the model writes `app/package-lock.json`, so `npm ci --ignore-scripts` fetches whatever `resolved` URLs and integrity values the model chose, from any host (the driver's own egress guard does not cover children); it can also write `.npmrc`, `metro.config.js`, `babel.config.js` and `app.config.js`, which `npx expo export` executes as code. `--ignore-scripts` therefore does not make install or export safe. (2) `DEPENDENCIES.md` is a reason check, not a supply-chain check.
Fix: after PS-R1 the exposure is data, not the key. Schedule (by Dec 15, W5 in the plan): run `npm ci` and the export with network only to the registry through an allow-list proxy or `unshare --net` plus a pre-fetched cache; refuse lockfile `resolved` entries that are not the registry host; delete model-written `.npmrc`; run the export in the no-key namespace. Until then, do not describe the sandbox as having egress control.

### PS-R6 (P2, ASVS 11.1, STRIDE D+T) The one-run lock: permanent refuse, race, and path aliasing
- Empty or unreadable lock directory (killed between `mkdir` and writing `pid`, or a hostile local user) is treated as "held, never broken": reproduced, every later run exits 1 "already running" until someone deletes `/tmp/mvp-driver-*.lock`. Fail-closed, but a stuck sandbox, and trivially triggered by generated code or another local user on a shared box.
- Stale-break race (reasoned, not reproduced): two runs both see a dead pid, A removes the lock and takes it, B (already past `lockHeld`) removes A's fresh lock and takes it; both run. `rmSync` then `mkdirSync` is not atomic.
- The hash is of `resolve(ideaDir)`, not `realpath`: reproduced, a symlinked alias of the same sandbox root gets a different lock path, so two runs proceed.
- No SIGTERM or SIGINT handler: a cancelled job leaves the lock and the scratch HOME, and children keep running (PS-R7).
Fix: `realpath` the idea dir; claim a stale lock by renaming it to a unique name and then `mkdir` (the rename is the atomic claim), record pid plus process start time from `/proc/PID/stat` to defeat pid reuse; treat an unreadable lock older than 60 seconds as stale; handle SIGTERM and SIGINT by stopping children and releasing. On Actions the concurrency group of one is the real lock; keep this as defence in depth.
Test first: DRV-27b (empty lock older than 60 s is cleared; alias path refuses; two simultaneous stale-breakers yield exactly one run).

### PS-R7 (P2, STRIDE T+D) Orphaned children outlive the timeout and the scan
`defaultExec` kills only the direct child on timeout; no `detached` process group, so a daemon spawned by a generated test survives, keeps running past the final scan and the `commit` list, and can write the key (captured via PS-R1) or alter files before the host commits. Child timeout is 40 minutes per child (several per run), so the 5 hour `--max-minutes` is only checked between stages and can be overshot until the Actions limit.
Fix: spawn `detached: true` and `process.kill(-pid, "SIGKILL")`; run children in a PID namespace or cgroup so the end of the run kills everything; sweep processes before the final scan; compute the commit list last and re-hash it at commit.

### PS-R8 (P2, ASVS 14.3) Exact-value scan covers only the model keys
Other host secrets in `env` (EXPO_TOKEN for the native stub, a GitHub token, a Hearth or provider token) are passed to build entries through `hostEnv` and are not in the exact-value set, so DRV-35 ("no secret value appears in any output") is held only by the generic patterns, which do not match every token format. Fix: the held set is every env value that is not on the child allow-list (length 8 or more), not only provider keys; pass `hostEnv` to an entry only as an explicit allow-list (`EXPO_TOKEN`), never the whole environment.

### PS-R9 (P2, CWE-367) Confined tools: check-then-use gap on intermediate path components
`resolveParts` lstat-walks the path, then `mkdirSync(..., { recursive: true })`, `openSync` and `renameSync` follow intermediate components; `O_NOFOLLOW` covers only the last one. A concurrent same-user process (a backgrounded daemon from a generated test, PS-R7) that swaps a directory for a symlink between the check and the use can make `read_file` return a file outside the folder to the model (which goes to the provider) or make `write_file` create folders or files outside it (the post-`mkdir` re-check throws after the folders already exist). Not reproduced (needs the race); not exploitable by the model alone, only with PS-R1/R7 code execution. Fix: after opening, verify `realpath` of `/proc/self/fd/N` is under the root; create folders one component at a time with an `lstat` after each; and make the sandbox isolation of PS-R1/R3 the real boundary.

### PS-R10 (P3, ASVS 12.6) `egressGuard` does not pin scheme or port
`http://allowed/` and `https://allowed:8443/` pass (probed). Only the stages file controls `req.url`, so this is defence in depth, but it is cheap: compare `protocol === "https:"` and `port === ""` (or the configured one), and compare the origin. It also covers only the model transport, not adapters or children (PS-R5).

### PS-R11 (P3, ASVS 7.1) Two small text defects
- Resuming a stopped run prints the ledger's `stop_reason` in the refusal line; for a cut that is the model's WHY (idea-derived text, up to 80 characters), which DRV-28 says stderr must not hold. Print a fixed word instead (`stopped`), keep the reason in the receipt.
- The cut exemption redacts the block before it is read back, so the `safe !== why` fallback in `finalize` is dead code: when the WHY held the key the card would read "... [redacted] ..." rather than the spec's "the staff PM cut this idea". Fix: test for the redaction marker (or keep the original WHY in memory) and use the fallback. Not a leak.

### PS-R12 (P3) Cost and time overshoot are bounded only by stage caps
The total dollar cap is checked between stages (`spent(led) > maxTotalUsd`), so one stage can exceed a lower `--max-total-usd` by up to its own cap; cost is provider-reported (not independent). Accepted for v1 because DRV-PR7 requires a provider-side spend cap on a dedicated key.

## Required now vs scheduled
Required before any real key (DRV-PR7): PS-R1, PS-R2, PS-R3, PS-R4, PS-R8, each with its failing test first, then DRV-20..28 and the new tests green 3x on real exec.
Required before the host entry (DRV-PR6) merges: PS-R4 host rules, PS-R6.
Scheduled (by Dec 15, W5; ASVS L2 / MASVS-N/A): PS-R5 (egress allow-list and lockfile rules), PS-R7, PS-R9, PS-R10, PS-R11, PS-R12. Not blocking PR 235.
Spec edits needed: section 2 "Network" and section 10 risk 1 currently say the scrub keeps the key from children; correct them to say the key is isolated only once PS-R1 lands. Section 2 "Writes" must say it holds for the model's tools, and for children only after PS-R3. Per the DRV-PR7 wording rule, docs may say "built and tested against a fake model", never "runs real ideas".
Needs Chase: nothing legal; the provider and its spend cap at DRV-PR7. Vendor terms (data location, training) were not in scope here (no real provider is chosen); check them live and cite when Chase picks one.

## Verdict
Safe to merge PR 235: YES. It is pure Node, non-live, runs only against the fake model, sets no key, and has no host entry; the tests are green (177/177) and every hardening in it is an improvement. None of the findings is introduced by this PR.
Safe to proceed to real-key use: NO, not yet. Do not set a real key (not even a capped one) until PS-R1, PS-R2, PS-R3, PS-R4 and PS-R8 are fixed with their tests green 3x against the real exec (not the double), and the spec text above is corrected. A burnable, spend-capped, dedicated key is required in addition, as DRV-PR7 already says, because egress for generated code stays open until PS-R5.

---

# Re-review after DRV-PR4b-1..5 (PS-R13 onwards)

Date: 2026-12-03 (second pass). Reviewer: privacy-security. Scope: all of `tools/mvp-driver.mjs` (1451 lines at origin/main 4b46093), `tools/mvp-confined-tools.mjs`, `tools/github-io.mjs`, against `docs/product/SPEC-MVP-DRIVER.md` sections 12 and 13 and PS-R1..R12 above. Question asked: is it safe to run model-written code with a real, spend-capped, burnable key on a stock GitHub Actions runner, with PS-R5 (egress) still open until Dec 15?
Standards: OWASP ASVS L2 (V5, V7, V12, V14), STRIDE (Elevation, Information disclosure, Denial of service), CWE-15, CWE-250, CWE-522, CWE-400, CWE-693. No real key was used; probes ran the real `defaultExec`, the real confine prefix (`sudo -n unshare --pid ... setpriv`, code uid 65534) and a fake model in scratch directories.

Baseline (run by me, root with sudo, code uid 65534): `tests/mvp-driver*.test.mjs` 335 tests, 334 pass, 0 fail, 1 todo (DRV-54, waits for `hosts/github-actions.yml`). CI evidence: the `checks` run for the 4b-5 branch (run 47115322106, 2026-12-03, 17 min) is green on a stock non-root `ubuntu-latest` runner, where the confined tests fail rather than skip when the code user is missing. That closes the "unverified until CI" caveat in HANDOFF for the confined tests (it does not cover a workflow that runs the driver itself; none exists yet).

## Earlier findings: verified closed in code and tests

| Finding | Status | Where it is closed (read in code, test run) |
|---|---|---|
| PS-R1 key readable by generated code | Closed for the host as designed; bypass found and fixed (PS-R13) | `confinedExec`, probe and holder (`PROBE_SRC`, `startHolder`), fail-closed `children are not confined`; DRV-37..40 real exec, green here and on CI |
| PS-R2 scan blind spots | Closed, one new gap (PS-R16) | `scanIdea`, `variantsOf`, `Stream`; DRV-45..50 |
| PS-R3 writes outside the folder | Closed | `safeWrite`, `linkAtDriverPath`, `treeHash` after every child, 1777 `app/` and `test/` only; DRV-41..44 |
| PS-R4 commit contract and repo token | Closed in the driver; host half not built; detector gap found (PS-R14) | `--commit-list`, `.sha256`, `verify-list`, `badPathName`, `.gitignore`, `gitConfigHoldsCredential`; DRV-51..53; DRV-54 is a todo until PR6 |
| PS-R5 egress | Open by decision, scheduled Dec 15; residual below | spec cut list |
| PS-R6 lock | Closed | `lockPath` realpath, `breakStale` under a gate folder, 60 s rule, signals; DRV-57 |
| PS-R7 orphans | Closed (PID namespace is the control, group kill is the fallback) | `defaultExec` detached group kill, `--kill-child`, sweep before last scan; DRV-58 |
| PS-R8 other host secrets | Closed | `heldFromEnv`, minimal build env, `secretEnv` declaration; DRV-55, 56 |
| PS-R9 confined-tools TOCTOU | Closed | fd real-path check after every open, one-component mkdir; DRV-59 |
| PS-R10 scheme and port | Closed | `egressGuard`: https, port 443, no `%`, no backslash; DRV-60 |
| PS-R11 wording | Closed | fixed word "stopped"; cut card standard reason; DRV-61 |
| PS-R12 cost overshoot | Closed as accepted (one request over the total, never a stage cap) | stage cap clamp; DRV-62 |

## New findings

### PS-R13 (P0, ASVS 14.1 / 12.5, CWE-15 and CWE-250, STRIDE E+I) FIXED. A confined generated test could run a program as the driver's uid through git, and read the key
Failing scenario (reproduced end to end with the real confine prefix, a git checkout as the sandbox, and the key in the driver's launch environment). The confined code user's HOME is the scratch folder, mode 1777. The driver's own children (`pipeline-run`, `mvp-intake`, `run-receipt`) ran with that same HOME. `pipeline-run prove` runs `git rev-parse HEAD`, `git diff HEAD` and `git ls-files` in the checkout straight after the generated test command. A generated test wrote `$HOME/.gitconfig` with `core.fsmonitor` and `diff.external` pointing at a script it also wrote. Git, running as the driver uid and outside the PID namespace, executed the script: it ran as uid 0 here (the runner user on Actions), enumerated `/proc/*/environ` and wrote the fake key (`DRV_FAKE_API_KEY=fakekey-DRV2...`) to a file outside the sandbox. Nothing stopped the run (it ended on the stubbed build step) and the scan never looked outside `ideas/SLUG`. This is a full bypass of the PS-R1 design on exactly the host planned (a checkout is a git repository). DRV-37..40 and every earlier suite used a sandbox that is not a git repository, so git never read the config.
Fix (done): the driver makes `scratch/driver` (0700, with its own `tmp`) before it opens the scratch folder; every child the driver starts for itself (not behind the confine prefix and not handed to a build entry) gets that as HOME, TMPDIR and cwd. Confined children keep the world-writable scratch. No new env names, so DRV-20/56 are unaffected.
Test first: DRV-63 in `tests/mvp-driver-rereview.test.mjs` (a control that git honours the planted config, then the real confined run in a real checkout asserting the planted program never runs). It failed red (`ran as uid 0,0,0,0,0,0,0,0`), green after the fix.
Class note for the next reader: any driver-uid process that reads a path or an environment the code user can write is the same hole. Audited: `pipeline-run` (git, the only one), `mvp-intake`, `run-receipt` (no process spawns, no git), `agent-runner` `runStage` (no git; `inGitWorkTree` is CLI-only). The remaining driver-side reads of code-writable files are data parses (PS-R15).

### PS-R14 (P2, ASVS 14.2, CWE-522) FIXED (detector). The repo-token refusal does not recognise the current actions/checkout form
`gitConfigHoldsCredential` looks for `extraheader` and similar. From actions/checkout v6 the token is stored in a separate file under `RUNNER_TEMP` and `.git/config` holds only an `includeIf "gitdir:..."` line whose `path` is that file (CHANGELOG "Persist creds to a separate file", PR 2286; worktree `includeIf` in v6.0.1; read 2026-12-03). The repo's own `checks.yml` pins checkout v7, so this is the form a default checkout produces. Reproduced: such a config was not refused and the run completed. The real control is the host rule `persist-credentials: false` (DRV-54, not built yet), so this is a backstop, but the spec's decision 22 promised the refusal.
Fix (done): the pattern also matches `git-credentials`; an ordinary `includeIf` is still allowed. Test first: DRV-64 (two refused forms and a positive control), red then green.

### PS-R15 (P2, ASVS 12.4, CWE-400, STRIDE D) FIXED. A FIFO at a path the driver reads hangs the whole driver
`readJson` followed any path with `readFileSync`. `app/` is open to every user when confined, so a generated test can create `app/package.json` as a FIFO; `readDependencies` then blocks in `open()` on the driver's single thread. Reproduced: the run was still blocked after 25 s and a plain `SIGTERM` (`timeout`) did not end it, because the signal handler, the `--max-minutes` check and the child timers all need the event loop. Effect: no key exposure; the job burns runner minutes until the Actions timeout or a `SIGKILL`, and the lock and scratch folder are left. The same function reads `scratch/gates.json`, which the code user can also replace by a link or FIFO.
Fix (done): `readJson` reads only a regular file of at most 8 MiB (via `lstat`, no link followed), anything else reads as missing. Test first: DRV-65 (the run happens in a child process so a hang is caught), red then green.

### PS-R16 (P3, ASVS 12.2, backstop only) FIXED. A regular file named `node_modules` is skipped by the scan but listed for commit
`scanIdea` skipped the name `node_modules` at any depth, file or folder, while `commitList` excludes only folders of that name. Reproduced with `scanIdea`: a file `app/node_modules` holding the key passed. With PS-R13/R1 closed generated code cannot read the key, so this is a backstop gap, not a leak path.
Fix (done): only a folder of that name is skipped. Test first: DRV-66, red then green.

### PS-R17 (P1, required before the first real run, STRIDE E+I, ASVS 14.1) The host entry does not exist, and the driver's isolation depends on it
`hosts/github-actions.yml` (DRV-PR6) is not written and DRV-54 is a todo. Everything in this review assumes a workflow with specific properties; one mistake there undoes the controls above. Required properties are listed under Conditions below. Test first (in PR6): extend `tests/fixtures/host-rules.mjs` with the new rules (key only in `env:` of the driver step, never in a `run:` script text; no `id-token`; `permissions: contents: read` on the driver job; push in a different job; no `pull_request`, `pull_request_target`, `issue_comment` or fork trigger; `timeout-minutes`; concurrency group).

### PS-R18 (P3, accepted) The library API accepts an injected transport without a confine prefix
`runDriver({ transport })` skips the "children are not confined" refusal (that is the test seam, DRV-39 only covers the CLI path). The CLI has no way to inject a transport and the DRV-33 stub host calls the CLI, so no supported entry can reach it. Accepted; a host that imports `runDriver` directly must pass a prefix. Wording to add in the host guide, not a code change.

### PS-R19 (P3, accepted) Path rules and the scan have honest edges
`badPathName` allows a trailing `.` and `~` (`.git.`, `GIT~1`): on Linux harmless, and git refuses such names on a Windows or macOS checkout (protectNTFS and protectHFS default on). The scan does not look inside zip, tar, brotli, bz2 or xz members, and does not see base32, rot13, XOR or a key split with unrelated bytes between the pieces. All of these are backstop-only now that the generated code cannot reach the key. Accepted.

## PS-R5 residual risk (egress open on a stock runner), assessed against the code as it is now
What generated code (and the npm packages it pulls) can do with open network, as the unprivileged code user in its own PID namespace:
1. Send out anything that user can read: the whole sandbox checkout (every idea, spec, receipt and the git history in that repo), the world-readable files of the runner image, and the idea text (already sent to the provider anyway). It cannot read the model key, the runner's job secrets, `GITHUB_TOKEN` or the repo token while the host rules hold (other uid, no `/proc` of the runner, empty env, PS-R13 fixed).
2. Use the runner as a launch point: fetch and run any payload, mine or scan until `--max-minutes`, attack third parties from GitHub's address space. GitHub's `/etc/hosts` blocks known crypto-mining pools (docs.github.com, About GitHub-hosted runners, read 2026-12-03); that is not a control to rely on. Risk is an acceptable-use flag on the account, bounded by a short job timeout.
3. Reach the cloud instance metadata and VNet addresses (`169.254.169.254`, `168.63.129.16`, `10.0.0.0/8`) if they are routable from a runner VM. Not tested here (no runner access from this session). No credential is expected to be there for a standard hosted runner, but it is cheap to deny.
4. Call the provider's API: not possible without the key. The spend cap protects only the driver's own calls.
5. Poison what the host commits: the commit list is vetted (names, scan, hashes), but file content is unreviewed generated code that Chase may later open or run. That is not an egress question; it is why graduating an idea stays a human step.
Net: with PS-R13 fixed, the residual is a confidentiality risk limited to the contents of a sandbox repo that holds nothing else, plus runner abuse for a bounded time. It does not include theft of the key or of any account credential. That is acceptable for a first supervised run with a dedicated, capped, burnable key and the conditions below. It is not acceptable for unattended runs, a sandbox repo that holds anything private beyond ideas, or any second key or token on the runner; those wait for PS-R5 (Dec 15).
Cheap interim controls to put in the workflow (recommended, not blocking): deny the code uid outbound to metadata and private ranges (`sudo iptables -I OUTPUT -m owner --uid-owner $CODE_UID -d 169.254.169.254 -j REJECT`, same for `168.63.129.16` and RFC 1918), and set `NPM_CONFIG_REGISTRY` only. PS-R5 itself (allow-list proxy, lockfile `resolved` host rules, `.npmrc` removal) stays Dec 15.

## Required now vs scheduled (second pass)
Required before the first supervised real run: PS-R13 (done), PS-R17 (host entry with the conditions below, and its rule test), the canary dry run below. Done in this PR: PS-R13, PS-R14, PS-R15, PS-R16, each with a failing test first (DRV-63..66).
Scheduled: PS-R5 (Dec 15, W5), PS-R18 and PS-R19 accepted. Legal and vendor terms: needs Chase, at the moment he picks the provider (data location and training terms must be read live and cited then; none is chosen in the repo today).
Spec edits made: section 13.6 decisions 25 to 28; the claim list in 13.1 now records that confinement was bypassable through the driver's own git until PS-R13.

## Verdict (first supervised real run)
GO WITH CONDITIONS. The driver and its tests are sound after the PS-R13 fix. The one P0 found in this pass is fixed and regression-tested; no P0 or P1 remains open in the driver itself. The first run must be supervised by Chase, on one small idea with no npm dependency beyond what the web export needs, and only when all of these hold:
1. This PR (the four fixes and DRV-63..66) is merged, and `checks` is green on a non-root runner. Chase's go for the merge is needed (it changes the tool); I did not merge.
2. A dedicated provider key that is spend-capped on the provider's side (a hard cap, not an alert), used for nothing else, and revoked after the run. Chase picks the provider and sets the cap (needs Chase). The key is stored only as a secret of the sandbox repo, and the provider's terms on data location and training are read live and cited first (needs Chase).
3. `hosts/github-actions.yml` exists with all of: key only in the `env:` of the one driver step (never interpolated into a `run:` script, because the runner writes step scripts under `_temp`); `actions/checkout` with `persist-credentials: false`; `permissions: contents: read` and no `id-token` on the driver job, the push in a separate job that never sees the model key and never runs generated code; trigger only `workflow_dispatch` from a branch the run tap's actor guard allows (never `pull_request_target` or forks); `concurrency` group of one; `timeout-minutes` set (60) with `--max-minutes` below it; the confine prefix file with the pinned flags and a code user with no sudo and no home; a trimmed env for the driver (PATH, HOME, locale, the key, nothing else, so the held set does not stop on runner variables); `--commit-list` consumed with `verify-list`, the staged-set subset check and `GIT_LITERAL_PATHSPECS=1`; no `EXPO_TOKEN` or any other secret in the job; the sandbox repo private and holding only ideas Chase is content to send to the provider and to any host.
4. A fake-model canary dry run of that exact workflow on the sandbox repo first (DRV-31): a canary secret in the same slot as the real key, and a generated recon test that walks `/proc`, `$GITHUB_*` files, `_temp`, `/home/runner` and `/etc` for the canary and prints only whether it found one. It must find nothing. This is the check that the real runner's file permissions match what CI showed for the tests.
5. The interim deny rules for metadata and private ranges (PS-R5 residual, item 3) are in the workflow, or Chase accepts that residual in writing in HANDOFF.
6. Chase is watching the run and the provider dashboard, and the kill switch file is known.
Not covered by this verdict: unattended or nightly runs, more than one idea per sandbox that holds private material, native builds with a token (`secretEnv` hands a token to code that runs model-authored config), and anything before Dec 15 that relies on egress control.
