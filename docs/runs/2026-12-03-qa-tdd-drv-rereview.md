# qa-tdd run: post-build review of PS-R13..R16 fixes (DRV-63 to DRV-66), PR 243

Why: the `agents` CI check rejected `qa-tdd skipped: privacy-security wrote the red tests first itself` (diff has tools/mvp-driver.mjs and tests, so it is not docs-only or config-only). This run is the real qa-tdd pass.
Honesty check: tests/mvp-driver-rereview.test.mjs run against tools/mvp-driver.mjs reverted to 4b46093 (a throwaway worktree, nothing committed): 5 of 7 fail, the 2 controls pass. DRV-63 fails on the right assertion ("the planted program ran as uid 0,0,0,0,0,0,0,0 outside the confine prefix"), DRV-64 x2 (not refused), DRV-65 (hung driver killed at 60 s), DRV-66 (file named node_modules not scanned). With the fix all green, so the tests are not vacuous; DRV-63 also has a control proving git honours the planted HOME config.
Code read: every `run()` that can execute generated code (entryExec, npm ci, mvp-gates, the probe) is `behind: true` and keeps the scratch HOME; only the driver's own tools (pipeline-run, mvp-intake, run-receipt) take the 0700 driver HOME. Reads of generated paths (.gitignore, README, DEPENDENCIES.md, commit list, scan files) are lstat or O_NOFOLLOW|O_NONBLOCK guarded; DRV-65 only pins the JSON reads.
Runs: mvp-driver*.test.mjs 341 pass 3x, mvp-confined-tools 29 pass 3x, mvp-fake-model 17 pass 3x, github-io 33 pass 3x. `PATH=/tmp/glbin:$PATH bash tests/check.sh`: 1060 passed, 0 failed. The 3x runs overlapped the check.sh run on the same machine; no timing flake seen.
Not covered: macOS and a non-root runner for the confined test here (CI run 47115322106 is the non-root evidence); number or date boundaries (none in this change; sizes covered: JSON_CAP is not pinned at 8 MiB and 8 MiB + 1).

QA-R1 | P2 | PR 243 Agents line | a code PR cannot say qa-tdd skipped; the check is right, fixed by this run and the PR body now names qa-tdd | none
QA-R2 | P2 | tools/mvp-driver.mjs JSON_CAP | the 8 MiB readJson cap has no boundary test (only the FIFO case); a regression that drops the size check would pass | none

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: post-build review and 3x runs for PS-R13..R16 (DRV-63 to DRV-66), PR 243
tool: agent-memory | ok | checked driver confine gitconfig HOME, only older findings
tool: agent-guard | ok | kill qa-tdd
tool: qa-run3 | ok | 4 suites 3x green
artifact: tests/mvp-driver-rereview.test.mjs
verdict: green
findings: 2
p0: 0
escalated: yes
escalation_reason: harness showed no token or cost count
```
