# SPEC: MVP gates hardening (HARD-1..n)

Owner: staff-pm. Code: `HARD`. Files: `tools/mvp-gates.mjs`, `tools/mvp-intake.mjs`, `tests/mvp-gates.test.mjs` (and the intake test file). Source: `docs/evals/mvp-first-run/findings.md` (EF-MV-2 showed the real web-load path breaking in a real run while every test passed, because tests only inject a loader).

**Goal fit:** the MVP-o-matic claim "gates tell the truth" (AGENT BAR: claim only what logs show). Each fix closes a place where a gate can say pass, or a run can hang or leak, without the real thing being checked. Not a new feature, so no buy/reuse call: reuse the existing tools and CI's playwright 1.63.0 + chromium (`.github/workflows/checks.yml`, sets `NODE_PATH`).

**Bet:** a first-try gate pass in the re-run of the Pantry check idea means the app is really clean; it worked when the real-path CI test, the process sweep and the split-secret cases are green 3x on CI and the re-run needs no gate retry for environment reasons.

lint-ok: SL-7 no README, landing or copy claim changes; two tool comments only
lint-ok: SL-6 no sign-in or owner-only behavior; the secret scan runs on files and idea text, with no accounts

## (a) Real web-load path under CI
Real path = no `MVP_GATES_LOADER`, in-process `resolvePlaywright` / `playwrightLoader`. Fixture: a tiny stub app whose `export:web` copies a static page into `dist/index.html` (fixtures built in a temp dir, nothing committed with secrets).

- HARD-1 (auto): Given a stub app exporting one clean page, when mvp-gates runs the web-load gate with no `MVP_GATES_LOADER`, then the line is `web-load | pass`.
- HARD-2 (auto): Given a page with `console.error("x")` on load, then "web-load: fail" ("the page logged 1 error(s)").
- HARD-3 (auto): Given a page that throws an uncaught error on load (pageerror), then "web-load: fail".
- HARD-4 (auto): Given playwright is not resolvable, then these tests skip and print the reason (`skip: playwright not resolvable`); the gate itself reports `pending`. When `CI=true` and playwright is not resolvable, then the test fails (CI installs it, so a skip there hides a broken install).
- HARD-5 (auto): Given `PLAYWRIGHT_BROWSERS_PATH` set to an empty temp dir, when the real path runs, then "web-load: fail" (the variable reached Chromium launch and was honored, not ignored). With it unset, then the HARD-1 pass holds.
- HARD-6 (auto): Given an injected loader that returns `{ok:true}` only if `process.env.PLAYWRIGHT_BROWSERS_PATH` equals the value set by the test, then `web-load | pass`; with the variable unset in the parent, then the loader child sees it unset (`{ok:false}` -> `fail`). Nothing else of the parent env (for example a planted `FAKE_SECRET`) reaches the child.

## (b) Escaped grandchildren
Today `runChild` kills only the process group (`detached` + `process.kill(-pid)`); a `setsid` grandchild survives. Decided design: every child gets a unique `MVP_GATES_RUN=<random>` in its env; on timeout and on normal exit, sweep `/proc/*/environ` (Linux) and SIGKILL every process carrying the token (never our own pid); keep the group kill as the fallback where `/proc` is absent.

- HARD-7 (auto): Given a child script that runs `setsid sleep 300 &`, records the sleeper pid in a temp file, then hangs, when the timeout fires (`MVP_GATES_TIMEOUT_MS=1000`), then within 2 s the sleeper pid is gone (kill 0 throws ESRCH, or `/proc/<pid>/stat` state is `Z`).
- HARD-8 (auto): Given the same script but the child exits 0 right after spawning the sleeper, when the gate returns, then the sleeper is also gone.
- HARD-9 (auto): Given two gate runs at once, when one times out, then the other's grandchild is still alive (tokens differ per child; the sweep never matches by name).
- HARD-10 (auto): Given a run with `--json` and `--out <file>`, when it finishes, then the token string (read by the test from the child's own `/proc` environ, or from a fake `/proc`-free probe) appears in none of stdout, stderr or the `--out` file.
- HARD-11 (auto): Given `/proc` unreadable (sweep function injected to throw), when a child times out, then the group kill still runs and the gate reports `timeout`, no crash. A process whose environ cannot be read is skipped, not fatal.
- HARD-12 (manual): after the change, `ps` on a CI run's host shows no leftover `sleep` from the test (check once in the PR's CI log).

## (c) Secrets split across lines
Scope: `SECRET_LINE` scan in mvp-gates (app source files and built `dist/` output, with the existing DIST rules) and `scanText` in mvp-intake (idea and reason text). Add a joined view of the text next to the per-line scan: join `"a" +\n "b"` concatenations (also `'`, backtick, `+` at line end or start of next line), join backslash-newline continuations, and join a line ending in a key then `:` or `=` with the next line; allow up to three parts. Run the existing rules over the joined view. Values are never printed; intake keeps its message shape (`line N looks like a secret (value not shown)`, N is the first line of the match).

Fake secrets in tests are built by concatenation at runtime (a known key prefix plus a repeated filler, joined at runtime), so no test file holds a real-looking token.

- HARD-13 (auto): Given source a key-prefixed literal split over two lines with `+` (joined length over 20), when gates scan the app, then `privacy-secrets | fail`; the intake of an idea containing the same two lines is refused (exit 2, line 1).
- HARD-14 (auto): Given a three-part split (a prefix, filler and filler on three lines joined by `+`), then both tools catch it.
- HARD-15 (auto): Given backslash continuation (`token=` value, backslash, newline, rest of value), then both tools catch it.
- HARD-16 (auto): Given `password:\n  "hunter2hunter2"` and `token =\n "abcdefgh12345678"`, then both tools catch it (and a three-line `secret =\n  "abcd" +\n  "efghijkl"`).
- HARD-17 (auto): Given the same splits inside `dist/` built output, then gates report the hit counted `in the built output`; a CRLF file and a split that straddles the 4096-byte overlap window are caught too.
- HARD-18 (auto): Given any hit, then no part of the secret value (neither fragment nor the joined text) appears in stdout, stderr, `--out`, the ledger or the error message.
- HARD-19 (auto): Must-pass-clean, no new false positive: (1) prose `The token is explained below.\nA password is a secret you keep.`; (2) a bare prefix literal `+` an identifier (second part is an identifier, joined text too short); (3) `const a = "hello" +\n "world";`; (4) a line ending in `:` before a heading, such as `Steps:\n  install the app`; (5) `password:\n  # ask the user` and `token =\n  getToken()`. Each -> `privacy-secrets | pass` and intake accepts.
- HARD-20 (auto): Given the existing single-line cases in the current tests, then they still give the same results (no regression); the scan of a 4 MB file with no match finishes within the existing per-file budget.

## (d) Name the flagged files
Today `privacy-secrets` fails with only "N file(s) look like they hold a secret (values not shown)", so nobody can triage (a Hearth review got 11 unnamed files). Give each `SECRET_LINE` / `DIST_LINE` rule a short stable kebab-case name (keyword-assign, private-key-block, github-token, github-pat, openai-style-key, aws-key, jwt, url-password, split-concat, and so on). The `--json` detail lists each flagged file as `path (rule[, rule])` joined by "; ", after the existing sentence. Paths are relative to the app root (never absolute), dist files shown as `dist/...`, sorted, capped at 50 with "+N more", control characters in file names shown as `?`. Never the value, a fragment or line content. The plain line `privacy-secrets | fail` is unchanged (`run-receipt --gates` reads it).

- HARD-21 (auto): Given flagged files (single-line, split, dist, over 50, a name with a newline), then the `--json` detail names each file and rule as above, and the value, its halves and the absolute app path appear in none of stdout, stderr or `--out`; plain output lines stay exactly `name | status`.

## Done means
- Merged is not done: three states, recorded in `HANDOFF.md`: merged (PR green 3x), synced (product repos re-synced with `sync-tools.sh`), re-run (Pantry check re-run, gate pass count on the first try noted in `docs/evals/mvp-first-run/findings.md`).
- Stale text to update in the same PR: the header comment in `tools/mvp-gates.mjs` (lines 9-11, "detached so a timeout kills the whole group"), the `SECRET_LINE` comment in both tools, and the findings table row EF-MV-2 (mark fixed with the test ID).

## What a sync changes
Product repos: nothing, unless they re-run `sync-tools.sh`; then they get the new `tools/mvp-gates.mjs` and `tools/mvp-intake.mjs` (stricter secret scan can newly fail an app that had a split secret; that is the point). Agents, templates and workflows: no change. Rollback: revert the PR and re-sync.

## Out of scope
- Front-door, receipt test-first (EF-MV-9), receipt honesty (EF-MV-1, 3), `--out` format (EF-MV-4), sandbox work: other threads.
- The same single-line `SECRET_LINE` copies in `tools/mvp-sandbox.mjs` and `tools/mvp-eval.mjs` (found while reading): same bug, not in this ask; follow-up row below.
- A shared secret-rules module, Windows/macOS sweep (group kill stays the fallback), entropy-based detection.

## Next step
qa-tdd, Dec 2 session: failing tests HARD-1..20 (red for the right reason), a/b/c as three separate PRs, one lane at a time; then engineer builds.

```spec
verdict: ready
bet: gate output is trusted on the first try; it worked when the real-path web-load test, the process sweep and the split-secret cases pass 3x on CI and the Pantry check re-run needs no gate retry for environment reasons
step: M1.1 | Real web-load path tests on a static export, skip with reason, env passthrough | HARD-1..6 green 3x on CI | 1 session
step: M1.2 | Env-token sweep of orphaned processes in runChild | HARD-7..12 green 3x | 1 session
step: M1.3 | Joined-view secret scan in mvp-gates and mvp-intake | HARD-13..20 green 3x | 1 session
step: M1.3b | Name the rules and list flagged files in the privacy-secrets detail | HARD-21 green 3x | 0.5 session
step: M1.4 | Update stale comments and findings row, re-run Pantry check, record merged, synced, re-run states in HANDOFF | gate pass count on first try recorded | 0.5 session
criterion: HARD-1 | auto | Given a stub app exporting one clean page and no MVP_GATES_LOADER, then the line is "web-load: pass"
criterion: HARD-2 | auto | Given a page with console.error on load, then "web-load: fail" with 1 error
criterion: HARD-3 | auto | Given a page that throws an uncaught error on load, then "web-load: fail"
criterion: HARD-4 | auto | Given playwright not resolvable, then the tests skip with a printed reason and the gate says "pending"; when CI is "true" the test fails instead of skipping
criterion: HARD-5 | auto | Given PLAYWRIGHT_BROWSERS_PATH set to an empty temp dir, then the real path gives "web-load: fail"; unset gives pass as in HARD-1
criterion: HARD-6 | auto | Given a loader that returns ok only when PLAYWRIGHT_BROWSERS_PATH equals the test value, then "web-load: pass"; unset in the parent then the child sees it unset and the gate fails
criterion: HARD-7 | auto | Given a child that setsid-spawns sleep 300 and hangs, when MVP_GATES_TIMEOUT_MS is 1000, then within 2 seconds the sleeper pid is gone
criterion: HARD-8 | auto | Given a child that setsid-spawns a sleeper and exits 0, then the sleeper is gone when the gate returns
criterion: HARD-9 | auto | Given two runs at once and one times out, then the other run's 1 grandchild is still alive
criterion: HARD-10 | auto | Given --json and --out, then the MVP_GATES_RUN token appears in 0 of stdout, stderr and the out file
criterion: HARD-11 | auto | Given an unreadable /proc, then the group kill still runs and the gate reports timeout with exit 0 of the sweep helper not crashing the run
criterion: HARD-12 | manual | Given the change is merged, when Chase or CI reads the log once, then it shows 0 leftover sleep processes on the host
criterion: HARD-13 | auto | Given a key-prefixed literal split over 2 lines with plus in source, then privacy-secrets fails and intake refuses the idea with exit 2 at line 1
criterion: HARD-14 | auto | Given a three-part split of a key-prefixed literal, then both tools catch it with 3 fragments joined
criterion: HARD-15 | auto | Given a backslash line continuation inside a token value, then both tools catch it at line 1
criterion: HARD-16 | auto | Given "password:\n  hunter2hunter2" style and "token =\n value" style splits, including a three-line secret, then both tools catch them
criterion: HARD-17 | auto | Given the same splits in dist output, a CRLF file and a split across the 4096-byte overlap, then each is caught and counted in the built output
criterion: HARD-18 | auto | Given any hit, then 0 fragments of the value appear in stdout, stderr, --out or the error message
criterion: HARD-19 | auto | Given the five must-pass-clean samples (plain prose, "sk-" + identifier, "hello" + "world", "Steps:" then text, "token =\n getToken()"), then privacy-secrets passes and intake accepts all 5
criterion: HARD-20 | auto | Given the existing single-line cases and a 4 MB file with no match, then results are unchanged and the scan stays inside the existing per-file budget
criterion: HARD-21 | auto | Given flagged files, then the --json detail of privacy-secrets lists each as path relative to the app root (dist/... for built output, sorted, capped at 50 with +N more, control characters shown as ?) plus the rule name, and the value, its halves and the absolute path appear in 0 of stdout, stderr and --out; plain lines stay name | status
cut: Shared secret-rules module across four tools | refactor, not needed to prove the bet; log in ideas
cut: Secret scan fixes in mvp-sandbox and mvp-eval | same single-line bug but not in this ask; follow-up after M1.3
cut: Windows and macOS orphan sweep | group kill stays the fallback; CI and cloud are Linux
cut: Entropy-based detection | new false-positive surface, not needed
cut: EF-MV-1, 3, 4, 9 and front-door and sandbox work | other threads
risk: A stricter joined scan flags a clean app and blocks a gate | HARD-19
risk: Sweep kills an unrelated process or a concurrent run | HARD-9
risk: Real-path test skips silently in CI and the break returns | HARD-4
decision: Fix the same single-line scan in mvp-sandbox and mvp-eval next | yes, as a follow-up PR right after M1.3, same cases
handoff: qa-tdd | failing tests HARD-1..20 in the gates and intake test files, fake secrets built by concatenation | red for the right reason, then green 3x on CI
handoff: engineer | build M1.1 to M1.3 as three PRs after the tests exist | HARD-1..20 green 3x
handoff: privacy-security | review the sweep (reads other processes' environ, kills by token) and the no-leak criteria | no P0 or P1 on HARD-9, 10, 18
lane: logic
touches: non-live
```
