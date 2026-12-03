# qa-tdd run: DRV-PR4b-2 write safety tests (DRV-41 to DRV-44, DRV-57 to DRV-59)

Red first run of tests/mvp-driver-writes.test.mjs: 34 tests, 30 red, 4 green. The 4 green: the /proc scanner control (positive control, by design), DRV-41 REAL confined (already true after PR4b-1: the owned tree and the uid split make every attempt EACCES/EPERM; kept as a regression guard with the owned-tree mode checks), DRV-58 confined setsid daemon (the PID namespace of `unshare --kill-child` ends it; premise asserted by test/started.txt) and the hooks-inert regression test.

Red for the right reason: treeHash, safeWrite, acquireLock and lockPath are not exported (named in the failure); the escape tests end `web-export-failed` (the run went all the way on, nothing detected the swap or the outside write) instead of `escape-detected`; the empty and garbage lock cases fail on the current code with "already running" (PS-R6 reproduced); the SIGTERM, process-group and time-cap cases fail with the sleep and node children still alive, and --max-minutes 1 still running at 110 s; the DRV-59 cases fail on "hooks.afterCheck was never called" (the seam is pinned; without it the swap cannot be made, so the race of PS-R9 is not reproducible, as the review says).

QA-R1 | P1 | tools/mvp-driver.mjs defaultExec | children are not killed as a group: a background child of a generated test survives the stage, the SIGTERM and the time cap, and runs on past the final scan (PS-R7) | tests/mvp-driver-writes.test.mjs DRV-58
QA-R2 | P1 | tools/mvp-driver.mjs --max-minutes | a child can run 40 minutes whatever --max-minutes says; the cap is only read between stages | tests/mvp-driver-writes.test.mjs DRV-58 time-cap
QA-R3 | P1 | tools/mvp-driver.mjs writes | no lstat or O_NOFOLLOW on driver writes and no tree hash after a same-uid child: a swapped run/ or a write outside ideas/SLUG goes unnoticed (PS-R3 layer 2) | tests/mvp-driver-writes.test.mjs DRV-42, DRV-43, DRV-44
QA-R4 | P2 | one-run lock | an empty or garbage lock folder blocks forever, the realpath alias shares no lock, no SIGTERM cleanup (PS-R6); the two-process stale-break race may pass by luck on the old code because the window is tiny, it is deterministic only on the fixed code | tests/mvp-driver-writes.test.mjs DRV-57
QA-R5 | P2 | tools/mvp-confined-tools.mjs | check-then-use gap on intermediate folders (PS-R9); also list_dir can list the outside folder's names (not in the criterion, added) | tests/mvp-driver-writes.test.mjs DRV-59
QA-R6 | P2 | safeWrite | O_NOFOLLOW does not stop a hard link to a file outside (the child can `ln` it into run/ at the same uid); the test requires refusing nlink > 1, which the spec only implies by "refuses a link" | tests/mvp-driver-writes.test.mjs DRV-43 safeWrite
QA-R7 | P2 | spec DRV-43 | the spec says "the write is refused, escape-detected is the stop reason" but not whether a link found at the very start is a refusal (reject exit 1) or a stop (resolve); the tests pin the stop (resolve, commit []); the engineer or Chase may flip it | tests/mvp-driver-writes.test.mjs DRV-43 start
QA-R8 | P2 | DRV-58 setsid daemon, same uid, no confinement | a child that setsid's a daemon escapes a process-group kill and only the PID namespace ends it; no unconfined test is written because the spec accepts the namespace as the control; say so in the docs, not "sandboxed" | none
QA-R9 | P2 | this test file | takes about 2.5 minutes red and about 75 s green (time-cap test is real time by the criterion); the 10-round lock race and SIGTERM tests use real processes; run them 3x on a machine with passwordless sudo | tests/mvp-driver-writes.test.mjs

Boundaries: for the number inputs the tests cover --max-minutes 1 (the only value DRV-58 gives); zero, negative, not-a-number, and the day boundary were not covered here (--max-minutes parsing is DRV-6..15 territory). The lock age is tested at 61 s (stale) and 5 s (young); exactly 60 s is not.

```agentrun
date: 2026-12-03
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for DRV-PR4b-2, DRV-41 to DRV-44 and DRV-57 to DRV-59
tool: agent-memory | ok | checked past findings on lock, symlink and confinement
tool: agent-guard | ok | kill qa-tdd, only-tests --base 7c9bbbed9abab61def0b76eebab7e331734b32b4
verdict: red
findings: 9
p0: 0
artifact: tests/mvp-driver-writes.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
