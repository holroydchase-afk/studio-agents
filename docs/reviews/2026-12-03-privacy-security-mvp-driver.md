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
