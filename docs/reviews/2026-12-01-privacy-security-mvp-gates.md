# privacy-security review: tools/mvp-gates.mjs (new risks only)

Date: 2026-12-01. Branch claude/project-thread-i1zv8e-privrev (main with PRs 208, 210, 212). Read-only review: no code changed, no tests added. Standards: CLI and local tools bar (least privilege, nothing sensitive in output), OWASP ASVS L2 (V5 input handling, V12 files, V13 API/local server), STRIDE for the sweep and server, LINDDUN for the receipt output.

Threat actors: (a) the app under test is untrusted generated code, so anything it runs as a child (export:web, test, typecheck, check-expo-go.sh) is hostile; (b) other local users and other processes on the box; (c) a web page in the operator's browser (DNS rebinding); (d) whoever controls the tool's environment variables.

Summary: no P0. Two P1 (PS-R1 quadratic regexes hang the gate; PS-R2 file names echo secrets into the receipt). Six P2.

## Findings

### PS-R1 (P1) Quadratic regex cost on one long line: a hostile app can hang the privacy gate (ASVS V5, CWE-1333)
`scanFile` runs every SECRET_LINE/DIST_LINE rule over each whole line, and a line can be up to a 4 MB window. Two rules backtrack quadratically; I measured them with the exact patterns on Node 22.23.5:
- `url-password` on a line of `a` x N: 50k = 1.5 s, 100k = 5.9 s, 200k = 23.6 s (about 4x per doubling). It starts at every letter and `[A-Za-z0-9+.-]*` runs to the end of the run each time. A 4 MB line is hours.
- `jwt` on `eyJ` x N/3: 50k = 1.0 s, 100k = 4.2 s, 200k = 17.6 s. Each `eyJ` start consumes the whole `[A-Za-z0-9_-]` run and then backtracks.
`gateSecrets` is synchronous and has no time budget (children get MVP_GATES_TIMEOUT_MS, the scan does not), so one 4 MB file in the app freezes the tool. Normal builds can also trip it: a long hex or base64url run, or a data URI inside minified output. The same quadratic cost applies inside the joined view, bounded by JOIN_SPAN to about 1.5k chars. That is about 0.5M steps per joined pair, and a file up to SCAN_MAX (512 MB) of alternating `...aaa"` / `+"aaa...` lines multiplies it. The tree walk also has no cap on total bytes or files.
Failing tests to write (tests/mvp-gates-hardening.test.mjs, next IDs HARD-22..24, each with a 20 s hard timeout on the spawned tool and an assertion on elapsed time):
1. HARD-22 `app/src/blob.txt` containing `"a".repeat(2_000_000)` (single line). Run the tool. Assert it exits 0 in under 5 s and privacy-secrets is `pass`.
2. HARD-23 same with `"eyJ".repeat(700_000)`: under 5 s, no false positive.
3. HARD-24 a 4 MB file of alternating `aaa(600 a)"` and `+"aaa(600 a)"` lines: under 5 s.
Fix direction (not done): anchor with a lookbehind `(?<![A-Za-z0-9+.-])` on the scheme start, cap scheme length with `{0,31}`, and bound the jwt segments (`{10,2000}`); add a per-scan byte and time budget that fails closed ("scan budget exceeded", status fail).

### PS-R2 (P1) HARD-21 detail lists the file path, and a path can itself hold the secret (LINDDUN: disclosure; "values not shown" promise)
`scanTree` stores `relative(base, p)` and `gateSecrets` prints it in `detail` (visible with `--json` and in `--out`, which `run-receipt` can post to a public PR). The path is never run through the secret rules and has no length cap. Scenarios:
- a file or folder named `ghp_<36 chars>.txt`, `AKIA...`, `eyJ...` (token-named cache files, keys used as keys in a store directory) whose content also trips a rule: the secret is printed, contradicting "(values not shown)";
- a 4,000-char name times 50 entries makes a huge detail string;
- display and forgery: only `\x00-\x1f\x7f` are replaced. C1 controls (U+0085, U+009B CSI), bidi overrides (U+202E), U+2028/2029, and `;`, `(`, `)`, `+N more` pass through. A file named `a (jwt); b` or `x‮txt.exe` forges the list or spoofs it when a viewer renders the JSON to a terminal or markdown.
- absolute paths: not leaked today (relative to the app root, nested dist keeps `base`). Keep a test so it stays that way.
Failing tests (HARD-25..28, `--json`, then assert on the whole stdout and the `--out` file):
1. HARD-25 file `ghp_` + 36 alnum chars named `.txt` with `password = "hunter2hunter2"` inside: the output must not contain the 36-char string; expect the segment redacted (for example `[redacted-name]`).
2. HARD-26 folder named `AKIA` + 16 chars containing a file with a private-key header: AKIA string absent.
3. HARD-27 file name with U+202E, U+0085, U+009B, U+2028 and `; (jwt)`: none appear raw in `detail`; the list structure stays parseable (exactly one entry for one file).
4. HARD-28 200-char file name: each listed path is truncated to a fixed maximum (say 80) and the whole detail stays under about 8 KB; the absolute app path never appears.

### PS-R3 (P2) MVP_GATES_PROC is an unvalidated test seam in the shipping binary; pid 0 and arbitrary kills (STRIDE: tampering, elevation)
`sweep` trusts any directory in the tool's own environment and any all-digit entry name. If the operator's env points MVP_GATES_PROC at a directory the app child can write (a fixture dir, the app dir, /tmp, a CI workspace), the hostile child knows its token (it is in its environ) and plants `<dir>/<victim pid>/environ` containing `MVP_GATES_RUN=<token>`, so the sweep SIGKILLs any same-uid pid (every pid as root; `1` in a container). The name `0` passes `^[0-9]+$`: `process.kill(0, SIGKILL)` signals the tool's whole process group, which can take down the CI shell or pipeline. A FIFO named `environ` in a fake dir blocks `readFileSync` forever. It needs control over the tool's env, so P2. In CI that env is sometimes set from workflow inputs.
Failing tests:
1. HARD-29 fake dir with entry `0/environ` carrying the live token (as HARD-11 does). A wrapper script in the same process group records that it survived. Expect the wrapper still alive and the tool exit 0; today the whole group dies.
2. HARD-30 a fake proc dir located inside the app (or writable by it) is ignored: the tool must fall back to /proc or to the group kill only, and a planted `<pid>/environ` for a sentinel process must not kill it.
3. HARD-31 entries with pid over 4194304 or equal to the tool's parent pid are never signalled. The cleaner fix is to honour MVP_GATES_PROC only when it is a realpath outside the app and owned by the current user and not group/world-writable.

### PS-R4 (P2) pid reuse windows: file-read then kill, and group kill after reaping (STRIDE: tampering)
- `sweep` reads environ, then kills, with no re-check. A matching process that exits in between lets a new unrelated process get that pid. Needs pid wrap, so a tiny window. A hostile child can churn pids to wrap faster, but still has to win a microsecond race.
- `killAll` calls `process.kill(-child.pid)` from the `exit` handler. Node has reaped the leader by then, so if the group has no members the pgid can be reused by a new process-group leader; the second call after a timeout widens the gap. Same class, same small probability.
- Not a defect: matching is `includes(want)` on whole NUL-delimited entries, so there is no prefix match; the token is 144 bits, so there are no collisions; `process.pid` is skipped; our parents never carry the token because `scrubbedEnv` does not inherit MVP_GATES_RUN (nested runs get their own).
A deterministic failing test is not practical for the race. Write HARD-32 as a re-read test: the sweep re-reads environ immediately before the kill (spy via the fake proc dir: change the entry's environ between two reads and assert no kill). Accept the residual otherwise; document it.

### PS-R5 (P2) Sweep escapes and overclaim in the header comment ("cannot outlive it")
A grandchild that does `setsid` plus `env -i`/clears its environment, rewrites its environ memory, or drops the token via exec escapes both the group kill and the sweep. Nothing leaks, but the TOCTOU in PS-R6 depends on a survivor. Wording fix for positioning/docs: say "best effort on Linux". Test HARD-33 (documenting, expect today's behaviour): child runs `setsid env -i sleep 30 &` and exits; assert the receipt still completes; then record the survivor as a known limit.

### PS-R6 (P2) Loopback server: no Host check, any local user can connect, and a symlink/FIFO swap window (ASVS V12/V13)
- Bind is `127.0.0.1` port 0: good (IPv4 loopback only, not 0.0.0.0, URL and port never printed). Lifetime is limited to the loader run and closed in `finally` with `closeAllConnections`.
- No Host or Origin check: DNS rebinding from a web page in the operator's browser (random port, scannable) can read dist/ while the loader runs, up to MVP_GATES_TIMEOUT_MS (5 min) with a custom loader. Any other local user can also fetch it. dist is the built output, but it is exactly where an inlined secret would sit before the gate flags it. Low impact, cheap fix: reject when Host is not `127.0.0.1:<port>` or `localhost:<port>` with 421.
- TOCTOU: the loop lstat-checks each path component, then `createReadStream(..., O_NOFOLLOW)`. O_NOFOLLOW covers the last component only. A directory component swapped for a symlink after the lstat is followed, so a request can read outside dist (a same-origin page can then fetch it; a custom loader has no origin restriction). A file swapped for a FIFO makes `open` block a libuv thread (DoS, no O_NONBLOCK or post-open `fstat`). Content-Length comes from a second `lstatSync` and can disagree with what is streamed. Needs a surviving process that can write into dist (see PS-R5), so P2.
- Traversal checks hold: `..`, `.`, empty segments, encoded slash or backslash, NUL, absolute-form targets, and `//x` all give 400. Odd methods give 405 with Allow, CONNECT and Upgrade are closed by Node's default. Dotfiles inside dist are served (accepted: only dist, also scanned). No directory listing.
Failing tests:
1. HARD-34 raw `http.request` with `Host: evil.example` (and `Host: 127.0.0.1.evil.example`) gets 4xx while `Host: 127.0.0.1:<port>` gets 200. Observe the port via a loader that writes its url to a file.
2. HARD-35 stress race (probabilistic, label it so): dist/d toggled between a real folder and a symlink to a folder holding a canary file, 3,000 requests to `/d/canary.txt`; the canary text must never appear.
3. HARD-36 serving opens the descriptor, `fstat`s it, rejects non-regular files and compares dev/ino with the lstat (assert via a dist file replaced by a FIFO before the request: the response is 404 within 1 s and the server still answers the next request).
4. HARD-37 no output channel (stdout, stderr, `--out`, detail strings) matches `127\.0\.0\.1:\d+` or `localhost:\d+`.

### PS-R7 (P2) Token and environment exposure to unrelated tools
The token reaches every grandchild the app starts (npm, test runners, anything that dumps env or posts crash reports). It is per-run and random, and it only authorises killing processes that already carry it, so the value is low. The tool never prints or writes it (stdio ignored; details are fixed strings). Two adjacent points: `runLoader` passes the real `process.env.HOME` to the loader child on purpose, so ~/.npmrc and ~/.netrc are readable by the operator's loader (accepted, loader is operator-chosen); the in-process Playwright path launches chromium with the full `process.env` (CI secrets) and relies on page isolation (accepted for v1; note for the sandboxing story).
Failing test HARD-38: a test script that writes `process.env.MVP_GATES_RUN` to a file inside a temp dir; run the tool with `--json --out`; assert that token string appears in neither stdout, stderr nor the `--out` file, and the sweep did not leave the file's writer alive.

## Gate note (this tool, for the next people)
- Required now: PS-R1 and PS-R2 (both P1; one hostile or merely large file stalls the gate, and the receipt can republish a secret that the tool claims not to show).
- Scheduled: PS-R3..R7 (P2) in the next hardening PR, plus the header wording in PS-R5, by 2026-12-15. Standard: ASVS L2 V5/V12/V13.
- Not needed: no vendor or AI involved; no network beyond loopback.
- Safe to ship to the next people: yes for internal use on trusted apps; no for running it on untrusted apps in shared CI until PS-R1 and PS-R2 are fixed.
- Needs Chase: nothing.
