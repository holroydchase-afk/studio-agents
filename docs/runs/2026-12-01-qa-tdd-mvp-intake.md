# qa-tdd run: mvp-intake red tests (INTAKE-1..55)

Start commit deefae2075a03b061718e0c30e9e4521f98bcbd1, local branch `local/intake`. Wrote `tests/mvp-intake.test.mjs` (55 node:test cases) for `tools/mvp-intake.mjs` (check, queue add, list, next, finish). The tool is not built, as asked. Not wired into `tests/check.sh` (red is expected; the line to add once the engineer lands the tool is below).

Red: `node tools/qa-run3.mjs --runs 1 --name mvp-intake -- node --test tests/mvp-intake.test.mjs` gave 0 passed, 55 failed. Every failure is `Cannot find module tools/mvp-intake.mjs` (or an exit code that follows from it), the right reason. INTAKE-55 and INTAKE-54 assert the tool file exists first, so no case is vacuously green. Green path unverified: a test bug is possible, and the engineer should report any assertion that looks wrong.

tool: agent-memory | ok | searched mvp intake sandbox queue; found only the sandbox, eval and gates findings (QA-R3/R6/R8 of the sandbox run), reused: secret patterns, README-list check, kill switch via lstat

Line for check.sh when the tool lands (not added now):
`check "INTAKE-1..55 mvp-intake tool: contract check, queue add/list/next/finish, one at a time, concurrency, safe paths" node --test "$root/tests/mvp-intake.test.mjs"`

## Pinned contract (the brief left the formats open; the tests fix them, change the tests if Chase decides differently)
- Idea file: `# Title`, then `User:`, `Problem:`, `Features:` (bullets `-`, `*` or `1.`), `Not in v1:`, `Success:`. Labels case-insensitive, text on the label line or below, CRLF ok. User must be one sentence.
- Exit codes: contract violation (empty, missing part, 2 or 6 features, secret, user not one sentence) is 1; over 20 KB (20481 bytes), missing, directory, symlink or binary idea file, bad flag, bad slug or outcome, `no` without reason, title with no usable slug is 2; kill switch, no marker, one already started, empty queue, finishing a non-started idea is 1.
- Features 3 to 5 pass; 0, 1, 2, 6, 9 refuse. Only the Features section counts.
- `check` prints a skeleton under 4000 bytes with `## I assumed` and `## v2` headings; needs no sandbox; writes nothing.
- `queue add` prints `ideas/<slug> on branch idea/<slug>` (same as sandbox `new`); creates exactly README.md, STATUS.md (`status: queued`, sandbox format, so `mvp-sandbox status` still reads it) and INTAKE.json `{version, slug, title, status, queued}` with `queued` an ISO UTC timestamp.
- Slug: lowercase, punctuation to single hyphens, trimmed, at most 40, no trailing hyphen, at least 3, not reserved; collisions (also with a folder made by `mvp-sandbox new`, or a symlink) get `-2`, `-3`, still at most 40.
- `queue list --json` is exactly `{"ideas":[{slug,title,status:"queued",queued,age_days}]}`, oldest first, ties by slug, empty is `{"ideas":[]}`, text empty is `none...`. `age_days` is whole elapsed 24 h periods (23 h is 0, 25 h is 1), future timestamp is null.
- `queue next` prints the bare slug, adds `started` (ISO) to INTAKE and `status: started` to STATUS. `queue finish` adds `finished`, `outcome`, optional `reason`, status `finished`.

## Covered
Boundaries: features 0/1/2/3/4/5/6/9; file 20480 vs 20481 bytes; slug 2/3/40/41 chars and a collision on a 40-char slug; age 23/25/47/49 h and a future date; empty and whitespace-only file; empty labels; reserved titles; traversal in title and slug argument (13 bad slugs). Concurrency: 6 parallel adds of one title (6 distinct slugs, no lost text), 8 parallel `next` over 4 rounds (exactly one starts, no leftover lock or temp file). Safety: symlinked ideas/, slug folder, INTAKE.json and idea file never followed, outside folder snapshot unchanged, kill switch (file and dangling link) blocks add and next without a change but not list, fake `gh` on PATH never run, static check of the tool source for network, child_process and model names. Secrets (keyword, api key, ghp_, sk-, AKIA, npm_, PEM, all built by concatenation) in problem, feature, title, success and `--reason`: exit 1, never printed, nothing written; ordinary words like "password" with no value pass. Both directions of the kill switch rule: blocked for add/next, allowed for list.

Not covered: unreadable files (runs as root), Windows paths, case-insensitive filesystems, BOM, tabs or non-breaking spaces in labels, duplicate labels, nested bullets, non-ASCII titles beyond one slug rule (no test pins "Cafe" handling), a token split over two lines (known sandbox gap), time zones (all timestamps are UTC ISO; a hand-edited offset timestamp is not tested), `--reason` length and newlines, `finish` under the kill switch, a killed process leaving a stale lock, leap-second or DST edges (elapsed time, so none apply), the real 2am cron wrapper.

QA-R1 | P2 | docs/mvp-o-matic-plan.md step 2 | the plan names the intake contract but not the idea file format, label names, bullet styles or what "one sentence" means; tests pin one format and the one-sentence check is a heuristic (several sentence-ending periods) | tests/mvp-intake.test.mjs INTAKE-1, 5, 6, 9
QA-R2 | P1 | queue next / finish | a run that crashes or hits the plan limit leaves its idea `started`, so every later `next` is refused until someone edits INTAKE.json by hand; the spec has no abort, resume or timeout, so one bad night stops the whole queue (core loop of "wake up to an MVP") | none (needs a PM call: a `queue release SLUG` or a start-age limit, then a test)
QA-R3 | P2 | queue next | the spec is silent on an empty queue; tests pin exit 1, which a nightly wrapper cannot tell apart from the kill switch or "one already started" except by message text | tests/mvp-intake.test.mjs INTAKE-41
QA-R4 | P2 | exit codes | the brief does not say which failures are 1 and which are 2 for the contract (empty, feature count, size); tests copy the sandbox split (contract 1, size and bad input 2) | INTAKE-3, 10, 11, 12
QA-R5 | P2 | queue age and order | age is elapsed 24 h periods, while `mvp-sandbox status` uses calendar-date differences, so the same idea can show different ages in the two tools; ties by slug is assumed | INTAKE-32, 33
QA-R6 | P2 | tests/check.sh, README.md | check.sh line deliberately not added (red expected); when the tool lands the README-list check will fail until README.md lists `mvp-intake`, as it did for `mvp-sandbox` and `mvp-gates` | tests/check.sh (add the line above)
QA-R7 | P2 | `--reason` and title | no cap or newline rule is specified for `--reason` or the title, and `finish` and `list` under the kill switch are unspecified (tests only pin list allowed, add and next blocked) | none
QA-R8 | P2 | concurrency | a stale lock from a killed process is not tested because the lock mechanism is not specified; concurrent next is proven only for processes that finish | none
QA-R9 | P2 | secret guard | the intake guard is assumed to share the sandbox patterns (keyword value of 8 or more characters and bare tokens); a token split across two lines or base64-wrapped passes, same as the sandbox gap | tests/mvp-intake.test.mjs INTAKE-14 (covers only the known patterns)

tool: agent-guard | ok | kill qa-tdd
tool: log-agent-run | ok | hook mode, qa-tdd logged to .claude/agent-runs/local-intake.log
tool: agent-guard | ok | only-tests --base deefae2075a03b061718e0c30e9e4521f98bcbd1

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for tools/mvp-intake.mjs (INTAKE-1..55), tool not built
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched mvp intake sandbox queue
tool: log-agent-run | ok | hook mode
tool: agent-guard | ok | only-tests
verdict: red
findings: 9
p0: 0
artifact: tests/mvp-intake.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```

## Post-build attack (INTAKE-61..90)

Full write-up and QA-R10..QA-R22 are in docs/runs/2026-12-01-qa-tdd-mvp-intake-attack.md. Result: 70 passed, 20 failed on 3 runs; proposed fix patch passes 90/0 on a scratch copy.
