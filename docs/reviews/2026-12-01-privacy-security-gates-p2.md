# privacy-security review: gates P2s (GP2-1..9) in tools/mvp-gates.mjs

Date: 2026-12-01. Read-only review, no code changed. Prior review: `2026-12-01-privacy-security-mvp-gates.md`. Spec: `docs/product/SPEC-GATES-P2.md`. Standards: CLI and local tools bar (least privilege, nothing sensitive in output), OWASP ASVS L2 V12 (files), STRIDE (tampering, elevation) for the copy and the sweep. Actors as before: generated app code is hostile; other local processes; whoever sets the tool's env.

Summary: no P0, no P1. Two P2 (one a residual from the spec's own QA-R3), three P3. The three P2s from PR 215 are closed in code as specified.

## What I checked and found sound

- **Re-check before SIGKILL.** `sweep(token, read = readEnviron)` re-reads `environ` immediately before `process.kill` and skips on null or token gone. `read` is a default parameter only: the one internal caller (`runChild`) passes the token alone, `main` never forwards a reader, and no flag or env var maps to it. Import only runs `main` behind the `import.meta.url === argv[1]` guard, so importing the module for tests has no side effects. Only same-process code can supply a reader. `MVP_GATES_PROC` is still validated by `procDir` (outside the app, owned by us, not group/world-writable). The token is random per child and an app child cannot set the parent's env, so it cannot steer the sweep.
- **Copy and TOCTOU.** `distFiles` uses `Dirent.isFile()`, so symlinks and specials are neither hashed nor copied. A file swapped for a symlink between readdir and read is followed by `readFileSync` and `copyFileSync`, but the copy is re-hashed against the export hash, so any difference (including a followed link) fails with "changed while it was copied". The server serves only the copy (and never follows links). After the load, both `dist/` and the copy are re-hashed, so a loader or app child that tampers with the copy (same uid, it can) is caught. `mkdtempSync` gives a random name with mode 0700 under TMPDIR, so other users cannot read or race it. `finally` removes `copyDir` on every return and throw path, and the loader's result dir is removed likewise.
- **privacy-secrets.** `gateSecrets` fails when `dist/` no longer hashes to the web-load export hash, with a detail that names the change and does not scan. Detail strings contain only the hash and fixed text.
- **NODE_DISABLE_COMPILE_CACHE=1** is in every scrubbed env. This stops an app child from seeding a shared compile cache under TMPDIR that a later run's Node would trust. `NODE_COMPILE_CACHE` is not in `ENV_KEEP`, so it is not inherited. Harmless on Node versions that predate the variable.
- **Chromium env.** `chromium.launch({ env })` uses `scrubbedEnv`, so none of the six canary tokens reach chromium or its helpers. Token-bearing variables never pass through; only `PLAYWRIGHT_BROWSERS_PATH` (a path) is added.

## Findings

### PS-R1 (P2) Real HOME reaches the loader child and chromium (spec QA-R3, ASVS V12, least privilege)
The app's own children get an empty scratch HOME. The loader child and the in-process chromium get the real `HOME`. A token file there (`~/.config/gh/hosts.yml`, `~/.npmrc`, `~/.netrc`, cloud CLI credentials) is readable by that browser, which renders the hostile app's page. Env tokens are safe (GP2-7/8), file tokens are not. Playwright's `chromiumSandbox` defaults to off, and CI containers often run as root, so a renderer bug or a browser flaw would read those files as the same uid. Likelihood is low (needs a browser exploit); impact is the whole credential set. The page script alone cannot read files.
Fix direction: HOME is only needed to find the browser cache. If `PLAYWRIGHT_BROWSERS_PATH` is unset, resolve the default cache path (`$HOME/.cache/ms-playwright` on Linux, set explicitly), pass that, and give the loader and chromium the scratch HOME. HARD-6 ("unset stays unset") conflicts only for app children and is already handled by `childHome`; it needs the same product call QA-R3 asked for. Failing test: plant `HOME/.config/canary-token` and have the loader read it; expect it absent. Scheduled before the real runner goes unattended (due Dec 15).

### PS-R2 (P2) Hash does not cover what it does not serve, and the secrets scan has a check-then-scan gap (STRIDE: tampering)
`gateSecrets` hashes `dist/`, then `scanTree` reads it, with no lock. The hash ignores symlinks, empty directories and file modes; those are not served, so Gate A is unaffected, but `scanTree` ignores them too, so nothing unvouched is scanned. The remaining gap is time: the two steps are synchronous, but `gateExpoGo` runs between web-load and the secrets gate and a process that escaped the sweep (clears its environ) could rewrite `dist/` after the hash check. Also `exportHash` is falsy when web-load failed before hashing; then the secrets gate scans an unverified tree. In that case web-load is already `fail`, so the receipt cannot read as green.
Fix direction: scan the verified copy instead of live `dist/` (keep it until the secrets gate, or scan the copy inside `gateWebLoad` and store the result), or re-hash after the scan and fail on a difference. Test: a background process (token-clearing) rewrites `dist/index.html` during expo-go; expect secrets `fail`.

### PS-R3 (P3) Crash leaves copies and scratch dirs in TMPDIR
`main` cleans `mvp-gates-h-*`, and `gateWebLoad` cleans `mvp-gates-d-*`, in `finally`. SIGINT, SIGTERM and SIGKILL of the tool skip it (no signal handlers exist), leaving a copy of the built output (mode 0700, same uid only) in TMPDIR. Risk is small and local; GP2-5 only tests normal exits. Accept for now; add a startup note or a SIGINT/SIGTERM handler that removes the two dirs.

### PS-R4 (P3) Re-read narrows the pid-reuse window, it does not close it
Between the second read and `kill` a pid can still be reused (microseconds). A `stat` start-time compare (field 22) taken at the first read and checked at the second would remove the remaining case; the spec cut it as optional. Accept; schedule with the real runner. `pidfd_send_signal` is not reachable from Node.

### PS-R5 (P3) `haveProc()` reads raw `MVP_GATES_PROC` while `procDir` validates it
`haveProc` only decides whether the group kill is allowed after the leader is reaped. An unreadable or invalid `MVP_GATES_PROC` set by the operator makes it say "no /proc", which permits `kill(-pgid)` after the exit tick (the reused-pgid case GP2-9 asks about). Operator-controlled env only, so no attacker path; use `procDir()` there for consistency. GP2-9's PR text should state the leader-unreaped rule and this seam.

## Verdict

No P0 or P1: safe to merge as a tool-only change (non-live). The three PS P2s from PR 215 are fixed as built. Open: PS-R1 and PS-R2 (P2) should land before the unattended runner (Dec 15); PS-R3..R5 are accepted P3. Needs Chase: PS-R1 (scratch HOME for the loader and browser).
