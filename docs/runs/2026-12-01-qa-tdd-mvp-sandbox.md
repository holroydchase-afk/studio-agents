# qa-tdd run: mvp-sandbox red tests (SANDBOX-1..47)

Wrote tests/mvp-sandbox.test.mjs (47 node:test cases) and wired it into tests/check.sh after the RECEIPT line. Red: 47 of 47 fail, all with `Cannot find module tools/mvp-sandbox.mjs` (the tool does not exist yet), the right reason. Single red run, before the build. The green path is unverified, so a test bug is possible; the engineer should report any assertion that looks wrong.

Covered: slug lengths 2/3/40/41, leading digit, double and edge hyphens, uppercase, unicode, "..", "a/b", backslash, absolute, control characters, reserved names; idea file exactly 20 KB vs +1 byte, missing, directory, valueless; existing folder; DIR missing; two different slugs; same slug twice; symlinked ideas dir and symlinked slug folder; secret patterns (each keyword, 7 vs 8 char value, PEM header), value never in stdout or stderr; kill switch; graduate onto non-empty dir, file, empty dir, missing slug, missing --to, inside the sandbox; excludes (node_modules any depth, .git, .env*); symlinks skipped and listed; 5 MB exact vs +1; secret scan skips excluded files; fake `gh` on PATH proves it is never run. Not covered: Windows paths, case-insensitive filesystems (slug "Con" is already rejected by the uppercase rule), time zones around the created/age date (age uses UTC dates), unreadable files (permissions), idea file that is not valid UTF-8.

tool: agent-memory | ok | searched sandbox mvp; only run-receipt findings (QA-R1, QA-R4) came back, not relevant

QA-R1 | P2 | docs/mvp-o-matic-plan.md step 4 | brief silent on exit code for a bad slug (tests assume 2), for init over an existing marker (tests accept 1 or 2), and on missing DIR (1 or 2) | tests/mvp-sandbox.test.mjs SANDBOX-3, 5, 9
QA-R2 | P2 | graduate contract | brief silent on a NEWDIR inside the sandbox (tests assume exit 1), a NEWDIR under a missing parent (tests accept create or refuse, no partial copy) and on no partial copy when the secret guard trips (tests assume none) | SANDBOX-42, 45, 46
QA-R3 | P1 | docs/mvp-o-matic-plan.md section 2 item 3 | the secret regex only catches keyword=value lines; a bare token (ghp_..., sk-..., an Expo token) pasted alone in an idea or file passes the guard, and the plan's least-privilege rule says no token may reach the repo | none (needs a PM call on the extra patterns before a test)
QA-R4 | P2 | secret guard | binary or non-text files are copied unscanned (brief says text files only); how "text" is decided is unspecified | none
QA-R5 | P2 | status contract | `--json` shape is not specified; tests assume a list (or {ideas: [...]}) of {slug, status, created, age_days} | SANDBOX-27, 28

## Post-build review (same day)

Added SANDBOX-48..64 (39 cases after the token tables expand; suite is now 86). Red first: 19 of 86 failed on the built tool (QA-R3 pre-fix state: ghp_, sk-, AKIA, JWT, PEM, github_pat_ and xox were already caught by the engineer's patterns, so those rows were green on first run; the gaps were PGP key blocks, ASIA, sk_live_, npm_, AIza, and a token glued to a word character or underscore). Other reds: binary file with a token copied unscanned (QA-R4), future `created` date gave age -5, Windows device slugs (prn, com1, lpt1), extra positional arg accepted, dangling-symlink kill switch ignored, NEWDIR through a symlinked parent wrote inside the sandbox, a symlinked STATUS.md was written through at graduate (outside-the-sandbox write), `.env` directories copied.

Fixed in tools/mvp-sandbox.mjs, test-first: token patterns (lookbehind instead of \b, PGP, ASIA, sk_live_, npm_, AIza), binary files scanned as latin1 for token patterns (refused if one is found, else copied), future or impossible dates give age null, reserved prn/com1-9/lpt1-9, extra positional exits 2, kill switch uses lstat, graduate resolves NEWDIR parents with realpath before the inside-sandbox check, a non-regular STATUS.md is not annotated (listed as skipped), `.env*` directories excluded.

QA-R5 closed: SANDBOX-55 pins `{ideas:[{slug,status,created,age_days}]}`, sorted, stderr empty. QA-R3 closed by SANDBOX-48..52. QA-R4 closed by SANDBOX-53, 54.

Runs: `node tools/qa-run3.mjs --name mvp-sandbox -- node --test tests/mvp-sandbox.test.mjs` gave 86/0 three times. `bash tests/check.sh` once: 1009 passed, 1 failed: "tool mvp-sandbox: listed in the README" (README.md has no `mvp-sandbox` row; docs, handed to the engineer, not edited by qa-tdd).

Not covered: unreadable files (the sandbox ran as root, permission tests cannot fail), case-insensitive or Windows filesystems, hard links, a token split across two lines, UTF-16 encoded tokens inside binaries, `init` under the kill switch (brief silent), duplicate flags (`--root A --root B`, last wins), time zones (age uses UTC dates; first and last day of a month and a leap day not exercised).

QA-R6 | P2 | README.md | tool mvp-sandbox is not listed in the README, so tests/check.sh fails the README-list check | tests/check.sh line 217
QA-R7 | P2 | docs/mvp-o-matic-plan.md | brief silent on init under the kill switch, binary-file handling (tests accept refuse-or-skip-and-list, tool now scans and refuses), future-dated STATUS created (tool gives age null) and duplicate flags | tests/mvp-sandbox.test.mjs SANDBOX-53, 56
QA-R8 | P2 | secret guard | token split over two lines, base64/UTF-16 wrapped tokens and generic high-entropy strings are not caught (pattern guard only) | none

tool: agent-memory | ok | searched sandbox secret graduate; earlier QA-R1..R5 of this run record found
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
input: failing tests for tools/mvp-sandbox.mjs (SANDBOX-1..64) and test-first tool fixes
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched sandbox mvp
tool: agent-guard | failed | only-tests --base 801bfb2: tools/mvp-sandbox.mjs is not a test file; the caller asked qa-tdd to fix tool bugs test-first, so this is expected and the engineer should review that diff
verdict: red
findings: 8
p0: 0
artifact: tests/mvp-sandbox.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
