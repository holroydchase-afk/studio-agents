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

## Pinned decisions (QA-R, for staff-pm to confirm)
- The re-check is a second read of environ, not a start-time compare (GP2-1).
- The hash algorithm and the `(dist sha256 ...)` detail shape (GP2-4). The copy lives under the temp dir (GP2-5).
- `file` passed to the loader stays the `dist/index.html` path in the app (WLH-4 pins it); a loader that tampers with the copy itself cannot be tested without a new seam.
- `privacy-secrets` failing on a swapped dist (GP2-3) is new behavior.
- The loader child gets the real `HOME` today (for the browser cache) so a token file under `~/.config` or `~/.npmrc` is readable by it and its browser. Not tested: HARD-6 pins "unset stays unset", so a scratch HOME needs a product call. Filed as QA-R3.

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
cut: Scratch HOME for the loader child | conflicts with HARD-6, needs a product call; QA-R3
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
