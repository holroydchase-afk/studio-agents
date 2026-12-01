# qa-tdd run: mvp-intake post-build attack (INTAKE-61..90)

Start commit 873178c111cbec01ca2fc2d5e4f49909b877b2a2, local branch `local/intake` (nothing pushed). Added 30 tests (INTAKE-61..90) to `tests/mvp-intake.test.mjs`; the tool is untouched. The line in `tests/check.sh` now reads INTAKE-1..90.

Red: `node tools/qa-run3.mjs --name mvp-intake -- node --test tests/mvp-intake.test.mjs` gave 70 passed, 20 failed on all 3 runs (same 20 each time, so red and stable, not flaky). `bash tests/check.sh` once: 1015 passed, 1 failed (only the mvp-intake line).
Fix proposal (not applied; my role does not edit product code): `/tmp/claude-0/-home-user/eec23435-6c87-5a64-a6d0-360d45a22714/scratchpad/mvp-intake-attack-fix.patch` (191 lines, `git apply -p1` checked). On a scratch copy it gives 90 passed, 0 failed, 3 runs. That is evidence the tests can go green, not a review of the patch.

Passing guards added (they close gaps that held): INTAKE-74 reason 300/301 and newline/tab, 79 record size 65536/65537 and 60,000 nested brackets, 81 lock as a symlink never followed, 82 finish vs abort race (4 rounds), 83 next vs finish race (4 rounds), 84 finish under kill switch, 86 STATUS.md symlink not written through, 88 leading-dash and non-Latin titles, 89 ideas/ as a file, 90 `--root` empty, `/` and `sb/../sb`.

Boundaries covered: reason 300/301; record 65536/65537; queued time Feb 31, Apr 31, Feb 29 (common year), hour 24; NUL at byte ~9000; slug at 40 and non-Latin; BOM. Not covered: Windows paths and case-insensitive filesystems, a NUL or BOM inside the middle of a line, a token split across two lines or base64-wrapped (known gap), real kill -9 of a holder (stale lock is simulated with an old mtime), a lock file that is a plain file, huge numbers of ideas, time zones (all timestamps are UTC), com0/lpt0/conin/conout names.

tool: agent-memory | ok | searched stale lock record forgery; found the first round's QA-R2 and QA-R8 (abort, stale lock), extended not repeated
tool: agent-guard | ok | kill qa-tdd
tool: log-agent-run | ok | hook mode, qa-tdd logged to .claude/agent-runs/local-intake.log

QA-R10 | P1 | queue next | a started idea whose INTAKE.json no longer reads (slug edited to another name, or garbage while STATUS.md still says started) is invisible, so `next` starts a second idea: the one-at-a-time rule is broken by one bad edit | tests/mvp-intake.test.mjs INTAKE-77
QA-R11 | P1 | lock folder | a lock left by a killed run (the plan-limit crash the queue exists for) blocks next, finish and abort for good, each call hangs 12 s then refuses, and abort, the recovery command, is blocked too; nothing reclaims a lock older than a few minutes | tests/mvp-intake.test.mjs INTAKE-80
QA-R12 | P1 | secret guard | JSON-style and quoted secrets ("api_key": "..."), prefixed names (aws_secret_access_key, secret_key, private_key, passwd, DB_PASSWORD), GitLab glpat-, Hugging Face hf_, SendGrid SG., Slack webhook URLs, Bearer headers and URLs with a password all pass into README.md, which later graduates to a repo | tests/mvp-intake.test.mjs INTAKE-68, 69, 70
QA-R13 | P2 | record forgery | `next`/`finish`/`abort` re-save the whole record, so forged keys (__proto__, admin, outcome on a queued idea) are carried forward and survive | tests/mvp-intake.test.mjs INTAKE-76
QA-R14 | P2 | list output | a forged title in INTAKE.json (builder agent or hand edit) prints raw escape codes, bells and fake extra lines, or 60 KB of text, in `queue list` | tests/mvp-intake.test.mjs INTAKE-75
QA-R15 | P2 | record validation | queued times that are not real dates (2026-02-31, 2026-04-31, 2026-02-29, hour 24) pass the ISO check and are listed with a rolled-over age | tests/mvp-intake.test.mjs INTAKE-78
QA-R16 | P2 | marker | a symlinked .mvp-sandbox.json is followed, so a link to any private:true file turns any folder into a sandbox, against the header's "never follows a symlink" | tests/mvp-intake.test.mjs INTAKE-85
QA-R17 | P2 | feature counting | nested bullets, bullets inside a code fence, a rule line (* * *) and a second Features: label all add to the count, so 2 real features pass as 3 to 5 | tests/mvp-intake.test.mjs INTAKE-62, 63, 64, 65
QA-R18 | P2 | idea file | a UTF-8 BOM (Notepad, Word) hides the title: "no title" on a valid idea; a NUL after the first 8 KB passes as text | tests/mvp-intake.test.mjs INTAKE-61, 71
QA-R19 | P2 | contract / skeleton | the skeleton `check` prints (## headings, numbered features) is refused as "no Features list" when fed back; "A U.S. veteran" or "Dr. Lee" or "e.g." is refused as several sentences | tests/mvp-intake.test.mjs INTAKE-66, 67
QA-R20 | P2 | flags | an unknown flag is reported as just "unknown flag" (so --root=DIR is a riddle) and a --reason that starts with two dashes is refused as a missing value | tests/mvp-intake.test.mjs INTAKE-72, 73
QA-R21 | P2 | slug | accents and full-width letters are dropped, not folded (Cafe Plan is caf-plan, Crème Brûlée is cr-me-br-l-e); a title with no Latin letters has no way to get a name because there is no --slug | tests/mvp-intake.test.mjs INTAKE-87
QA-R22 | P2 | slug reserved names | com0, lpt0, conin and conout (Windows device names) are not reserved; spec silent on Windows, not tested | none

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: post-build attack on tools/mvp-intake.mjs (INTAKE-61..90)
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched stale lock record forgery
tool: log-agent-run | ok | hook mode
tool: agent-guard | ok | only-tests
verdict: red
findings: 13
p0: 0
artifact: tests/mvp-intake.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
