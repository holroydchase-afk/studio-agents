# SPEC: test-first evidence in the run ledger and receipt (EF-MV-9)

Problem: the `tests-pre` stage only needs a non-empty hand-written block, so a green ledger and receipt cannot show tests really failed before the build. The studio rule is to claim only what run logs show.

## Contract

`pipeline-run prove red|green --ledger L [--root DIR] -- CMD [ARGS...]` runs CMD (no shell, in DIR, default `.`, 10 minute cap, output never stored) and records evidence in the ledger under `evidence.red` or `evidence.green`:
`{ exit, passed, command, state, sha, at }`
- `exit` is the process exit code (null if killed by the cap). `passed` is exit 0.
- `command` is the argv joined by spaces.
- `sha` is `git rev-parse HEAD` in DIR (null if not a git repo). `state` is a sha1 of the sha, `git diff HEAD` and the untracked file list, so uncommitted work changes it.
- `at` is an ISO time.
- `prove red` needs `tests-pre` started. `prove green` needs `build` done. Recording red twice replaces it only while `build` has not started; a run that records red after build started is refused.
- `prove` exits 0 when it recorded evidence (even if red passed or green failed; the result is the evidence). Exit 1 tripped (wrong stage, kill switch, stopped run), 2 usage.
- Ledger stays version 1; `evidence` is optional, so old ledgers still load.

`run-receipt` derives `test_first` from the ledger (`--json` field `test_first: {status, reason}`, card line `Test-first: <status> (<reason>)`):
- `n/a`: tests-pre is skipped (docs, config, review lanes).
- `proven`: red evidence exited non-zero, green evidence passed, both ran the same command, red `at` is before green `at`, and the two `state` values differ.
- `unproven`: tests-pre is done but evidence is incomplete or contradicts (no evidence at all, "hand-written note only"; red passed; green missing or failed; commands differ; state unchanged).
- `missing`: tests-pre is not done (and not skipped).
The reason is plain words and never includes the command, output or paths. `--blind` does not show test-first (it could identify the arm).
A receipt never says test-first without evidence. Outcome logic is unchanged (test-first status does not alter complete/partial).

`pipeline-run status` shows the evidence state in one line. The pipeline skill's tests-pre and MVP-o-matic steps call `prove red` after qa-tdd's tests exist and `prove green` after build.
