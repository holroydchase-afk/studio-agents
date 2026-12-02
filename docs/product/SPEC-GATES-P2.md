# SPEC: gates P2s in the unattended-run threat model (GP2-1..9)

Owner: staff-pm (criteria drafted by qa-tdd for the red step). Code: `GP2`. Files: `tools/mvp-gates.mjs`, `tests/mvp-gates-p2.test.mjs`. Source: the three open P2s from the gates privacy review (studio-agents PR 215), folded into `docs/mvp-top-bar-plan.md` section 5d and `docs/architecture/MVP-O-MATIC.md` section 4 (rows "pid reuse", "Built web export swapped", "Gate children inherit secrets"). Each gets a failing test before the real runner is built (due before Dec 15).

**Goal fit:** the unattended runner builds apps overnight with nobody watching, so each gate must be hard to fool: it must not signal a process that is no longer the run's, must not vouch for a web export that changed after it was checked, and must not hand a token to anything it starts.

lint-ok: SL-7 no README, landing or copy claim changes; threat-model rows only
lint-ok: SL-6 no sign-in or owner-only behavior; no accounts
lint-ok: SL-2 the gates take one app folder and no lists; empty dist is covered by HARD tests (export left no dist/index.html)
lint-ok: SL-3 tool and docs change only, nothing live; rollback is reverting the merge commit, and product repos pick it up only on their next sync
lint-ok: SL-1 no dates or clocks; timeouts are fixed millisecond values set in the tests

## (a) pid reuse
Today `sweep(token)` reads `<proc>/<pid>/environ`, sees the run token, then signals. Between the read and the kill the pid can exit and be reused by an unrelated process. Contract: immediately before each SIGKILL the sweep reads that pid's environ again and signals only if the token is still there. A start-time check on `<proc>/<pid>/stat` may be added; the test pins the environ re-read. Seam: `MVP_GATES_PROC=<dir>` as in HARD-11.

- GP2-1 (auto): Given a candidate pid whose environ carries the run token on the first read and not on the next (the pid was reused), when the child times out and the sweep runs, then that pid is not signalled, the sweep reads its environ at least twice, and the gate still reports `timeout`.

## (b) dist swap race
Today `gateWebLoad` runs `export:web`, then serves the live `dist/`; `privacy-secrets` scans `dist/` later. Anything that rewrites `dist/` in between makes Gate A and the privacy gate describe different bytes. Contract: after the export, hash `dist/` (algorithm below), copy it to a fresh directory under the temp dir, verify the copy has the same hash, and serve only the copy. After the loader returns, re-hash `dist/` and the copy; any difference fails `web-load` with a detail naming the change (`changed`, `swapped`, `hash` or `tamper`), and `privacy-secrets` fails the same way instead of scanning a tree Gate A did not serve. The copy is removed on every exit path.

Hash: sha256 over, for each regular file under `dist/` sorted by relative posix path, the text `<rel>\0<sha256 hex of the file>\n`.

- GP2-2 (auto): Given a loader that rewrites `dist/index.html` in the app after the export and then fetches the served url, then the body it receives is the exported page, not the rewritten one.
- GP2-3 (auto): Given the same rewrite, when the gates finish, then `web-load` is `fail` with a detail saying dist changed, and `privacy-secrets` is `fail` with the same kind of detail.
- GP2-4 (auto): Given a clean export of two files, when the loader passes, then the `web-load` detail ends `(dist sha256 <64 hex>)` and the hex equals the hash computed by the test with the algorithm above.
- GP2-5 (auto): Given TMPDIR set to a test folder, when the loader runs, then a byte-identical `index.html` copy exists under TMPDIR and not inside the app, and after the run nothing is left under TMPDIR.
- GP2-6 (auto): Given a clean export and no `MVP_GATES_LOADER` (real playwright path), then `web-load` is `pass` and the detail carries the sha256. Skips with a printed reason when playwright is missing (fails when `CI=true`).

## (c) token canary
Contract: no secret in the parent env reaches any process the gates start, at any depth (gate children, their grandchildren, the loader child and its grandchildren, and the browser the in-process playwright path launches). Every spawn uses an explicit scrubbed env; none inherits `process.env`.

- GP2-7 (auto): Given `GITHUB_TOKEN`, `GH_TOKEN`, `EXPO_TOKEN`, `ANTHROPIC_API_KEY`, `NPM_TOKEN` and `GP2_CANARY` set to a canary value in the parent, when the gates run, then the canary is in the env of none of: typecheck, test and export children and one grandchild of each, the loader child and its grandchild, nor in stdout, stderr or `--out`. Characterization: this already passes, and stays as the regression guard.
- GP2-8 (auto): Given the same canary and the real playwright path, when chromium and its helper processes are running, then none of their `/proc/<pid>/environ` contains the canary (the probe must see at least one chromium process). Fix: pass a scrubbed `env` (with `PLAYWRIGHT_BROWSERS_PATH` when set) to `chromium.launch`.
- GP2-9 (manual): Given the group kill `process.kill(-child.pid)` runs after the child has exited, then the PR says how a reused process group cannot be hit (no black-box seam exists).

## (d) scratch HOME and verified-copy scan (PS-R1, PS-R2; GP2-10..14)
Source: `docs/reviews/2026-12-01-privacy-security-gates-p2.md` PS-R1 and PS-R2, both decided by the coordinator on Dec 2. The generated app's page renders in a browser that runs as our uid, so a token file under the real HOME (`~/.config/gh/hosts.yml`, `~/.npmrc`) must be unreadable to the loader child and chromium; and the secrets gate must scan the tree web-load verified, not a live `dist/` that anything can rewrite between the hash check and the scan.

- GP2-10 (auto): Given a real HOME holding `.config/gh/hosts.yml` and `.npmrc`, when the loader child runs, then its `HOME` is not the real one, is a fresh empty directory under TMPDIR with mode 0700, the planted files are unreadable through it, and the directory is gone when the run ends.
- GP2-11 (auto): Given `PLAYWRIGHT_BROWSERS_PATH` set in the parent, when the loader child runs, then it sees that exact value; given it unset, then the child sees `<real HOME>/.cache/ms-playwright` (an explicit default, because HOME is no longer the real one).
- GP2-12 (auto): Given the real playwright path, a parent `HOME` that is a fake home and an explicit `PLAYWRIGHT_BROWSERS_PATH`, when chromium and its helpers run, then none has the real HOME as `HOME`, each has the explicit `PLAYWRIGHT_BROWSERS_PATH`, at least one chromium process was seen, and `web-load` is still `pass`. Skips with a printed reason when playwright is missing (fails when `CI=true`) or when `PLAYWRIGHT_BROWSERS_PATH` is not set in the test environment.
- GP2-13 (auto): Given a clean export, when `scripts/check-expo-go.sh` runs, then a byte-identical `index.html` copy still exists under TMPDIR (the secrets gate scans that verified copy, not live `dist/`), and after the run nothing is left under TMPDIR. Pinned seam: black-box, a swap during expo-go is already caught by the re-hash and the scan-after-hash gap is synchronous, so the only red observable is that the copy is kept until the scan. An implementation that scans inside `gateWebLoad` and stores the result would need this pin relaxed: ask staff-pm.
- GP2-14 (auto, characterization, already green): Given an export holding a token-shaped string that expo-go rewrites out of live `dist/`, then `privacy-secrets` is `fail` and the token text is in no output. Stays as the regression guard when the scan moves to the copy.

### Change to HARD-6 (tests/mvp-gates-hardening.test.mjs), the only edit to an existing test
HARD-6 pinned "PLAYWRIGHT_BROWSERS_PATH exactly as set; unset in the parent means unset in the child". The decision reverses the second half: the loader child no longer gets the real HOME, so with the variable unset it must be given the explicit default `<HOME>/.cache/ms-playwright`. Exactly what changed: the title; the "fail" assertion now says the child must not see any value other than the parent's or the default (still `fail` with the loader expecting a different path); and the former "unset stays unset" assertion (loader expects undefined, expects pass) now expects the default path and `pass`. The "exactly as set" assertion and the FAKE_SECRET check are untouched. HOME itself was never asserted by HARD-6, so that expectation moves entirely into GP2-10.

### Change to FIRSTRUN-24 (tests/first-run-fixes.test.mjs) and to GP2-12
FIRSTRUN-24 asserted the loader child gets no PLAYWRIGHT_BROWSERS_PATH when the parent has none. Same reversal as HARD-6 (GP2-11): it now asserts the child sees `<real HOME>/.cache/ms-playwright`, because the child's HOME is a scratch dir. Only that assertion and the title changed; FIRSTRUN-23 and 25 are untouched. GP2-12 now ignores chromium helper processes (zygote, renderer, gpu, utility) whose environ is empty, and checks PLAYWRIGHT_BROWSERS_PATH only on processes that show a HOME, since helpers rewrite their environ area; it still requires at least one process with a HOME, none with the real HOME, and the explicit browsers path on every process that has a HOME.

## Pinned decisions (QA-R, for staff-pm to confirm)
- The re-check is a second read of environ, not a start-time compare (GP2-1).
- The hash algorithm and the `(dist sha256 ...)` detail shape (GP2-4). The copy lives under the temp dir (GP2-5).
- `file` passed to the loader stays the `dist/index.html` path in the app (WLH-4 pins it); a loader that tampers with the copy itself cannot be tested without a new seam.
- `privacy-secrets` failing on a swapped dist (GP2-3) is new behavior.
- The loader child gets the real `HOME` today (for the browser cache) so a token file under `~/.config` or `~/.npmrc` is readable by it and its browser. Now decided (Dec 2): scratch HOME for the loader child and chromium, see GP2-10..12 and the HARD-6 change.

## Done means
- GP2-1..8 green 3x; GP2-9 answered in the PR text. Update the three rows in `docs/architecture/MVP-O-MATIC.md` section 4 from Gap to Built, and the header comment in `tools/mvp-gates.mjs`.

## What a sync changes
Product repos that re-run `sync-tools.sh` get the new `tools/mvp-gates.mjs`: a web-load pass now includes the dist hash, and a dist that changes during the run fails both gates.

## Out of scope
The real runner, the egress allowlist, and Windows or macOS sweeps.

## Next step
Engineer builds against `tests/mvp-gates-p2.test.mjs` (7 red, GP2-7 and GP2-9 excepted); then qa-tdd runs all suites 3x.

```spec
verdict: ready
bet: the unattended runner's gates cannot be fooled by a reused pid, a swapped export or an inherited token; it worked when GP2-1..8 pass 3x on CI
step: M1.1 | Re-read environ right before each signal in sweep | GP2-1 green 3x | 0.5 session
step: M1.2 | Hash, copy, serve the copy, re-verify and clean up in gateWebLoad; secrets gate fails on a changed dist | GP2-2..6 green 3x | 1 session
step: M1.3 | Scrubbed env for the in-process chromium launch | GP2-8 green 3x | 0.5 session
criterion: GP2-1 | auto | Given a pid whose environ carries the run token on the first read and not on the next, then 0 signals are sent to it, its environ is read at least 2 times and the gate still reports timeout
criterion: GP2-2 | auto | Given a loader that rewrites dist/index.html after the export, then the served body equals the exported page, 0 bytes of the rewrite
criterion: GP2-3 | auto | Given the same rewrite, then 2 of 2 gates, web-load and privacy-secrets, are fail with a detail naming the change
criterion: GP2-4 | auto | Given a clean export of 2 files, then the web-load detail ends with the dist sha256 of 64 hex characters and it equals the test's own hash
criterion: GP2-5 | auto | Given TMPDIR set to a test folder, then 1 byte-identical copy exists under it during the load and 0 files remain after the run
criterion: GP2-6 | auto | Given a clean export on the real playwright path, then web-load is pass and the detail carries the sha256
criterion: GP2-7 | auto | Given 6 canary variables in the parent env, then the canary is in 0 of 8 child env dumps and 0 of stdout, stderr and the out file
criterion: GP2-8 | auto | Given the canary and the real playwright path, then 0 chromium processes carry the canary in their environ and at least 1 chromium process was seen
criterion: GP2-9 | manual | Given the group kill after the child exited, then the PR text states how 0 reused process groups can be hit
criterion: GP2-10 | auto | Given a real HOME with token files, then the loader child's HOME is a fresh empty 0700 dir under TMPDIR, 0 token files are readable, and the dir is gone after the run
criterion: GP2-11 | auto | Given PLAYWRIGHT_BROWSERS_PATH set or unset in the parent, then the loader child sees the parent value, or "HOME/.cache/ms-playwright" when unset, 2 of 2 cases
criterion: GP2-12 | auto | Given the real playwright path and a fake HOME, then 0 chromium processes have the real HOME, at least 1 was seen and web-load is pass
criterion: GP2-13 | auto | Given a clean export, then 1 byte-identical copy exists under TMPDIR while expo-go runs and 0 files remain after the run
criterion: GP2-14 | auto | Given a token-shaped string rewritten out of live dist during expo-go, then privacy-secrets is fail and 0 bytes of the token reach the output
cut: Start-time check on stat | optional extra, the re-read is the pinned contract
cut: Egress allowlist and the real runner | other workstream
risk: Re-hash after the load flags a legitimate app that rewrites dist while served | GP2-3
risk: The copy is left in the temp dir after a crash | GP2-5
decision: privacy-secrets fails when dist changed after the export | yes, pinned by GP2-3
handoff: qa-tdd | failing tests GP2-1..8 in tests/mvp-gates-p2.test.mjs | red for the right reason, then green 3x
handoff: engineer | build M1.1 to M1.3 | GP2-1..8 green 3x
handoff: privacy-security | review the re-check, the copy and the env scrub against the threat model rows | no P0 or P1
lane: logic
touches: non-live
```
