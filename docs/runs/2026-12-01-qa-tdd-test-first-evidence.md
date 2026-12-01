# qa-tdd run: test-first evidence (TFE-1..46, EF-MV-9)

Start commit 297217b60ec4ce0dfa58feb0f580f14fd6b07a51 on claude/project-thread-qfp42r. Product code not touched; only tests/test-first-evidence.test.mjs, the tests/check.sh line (after PIPE) and this note were added. `scripts/log-agent-run.sh` does not exist here, so nothing was appended (the hook logs).

## What the tests pin (from docs/product/SPEC-TEST-FIRST-EVIDENCE.md)
- TFE-1..4 prove red/green record {exit, passed, command, state, sha, at}; exit 0 even when red passed or green failed; version stays 1.
- TFE-5..12 stage preconditions (red needs tests-pre started or done with build not started; green needs build done), red refused after build started with the old red kept, docs lane refused, stopped run, kill switch; the command is never run when refused.
- TFE-13..18 usage exit 2, flags after `--` belong to the command, no shell (metacharacters literal), runs in --root, output never stored, unstartable command.
- TFE-19..21 sha null outside git; state stable, and changed by an edit, an untracked file and a commit (temp git repos).
- TFE-22..24 old ledgers load, evidence survives later stages, status shows one evidence line.
- TFE-25..44 receipt test_first: proven; unproven (no evidence, red passed, green failed, green or red missing, killed by cap, commands differ, state unchanged, red after or at green, malformed); missing; n/a on docs, config, review; card line; --json field; --blind omits it and stays identical; reason and output never contain command, paths, sha or times; outcome unchanged.
- TFE-45..46 end to end: prove writes what the receipt reads.

## Red result (3 runs, stable)
`node --test tests/test-first-evidence.test.mjs`: 46 tests, 5 pass, 41 fail, each of 3 runs. Failures are for the right reason: `prove` is an unknown pipeline-run command (exit 2 usage) and `test_first` is absent from the receipt.
Pass already, by design (guards the engineer must keep): TFE-13 and TFE-18 (pass vacuously today because `prove` exits 2 as an unknown command; they stay meaningful once built), TFE-22 (old ledgers load), TFE-41 (blind omits test_first), TFE-44 (no command text printed).

## Not covered
The 10 minute cap (exit null on kill) is only tested on the receipt side (TFE-29), not by really waiting 10 minutes. Very large or binary untracked files in state hashing. Windows paths. A real slow command.

QA-R1 | P2 | SPEC-TEST-FIRST-EVIDENCE.md | spec does not say where `evidence` lives in the ledger; tests assume top level `evidence.red` and `evidence.green` | tests/test-first-evidence.test.mjs TFE-1
QA-R2 | P2 | SPEC-TEST-FIRST-EVIDENCE.md | spec silent on a command that cannot start (not found) and on `prove green` twice; tests only require no crash and that a never-run command is not recorded as passed | tests/test-first-evidence.test.mjs TFE-18
QA-R3 | P1 | SPEC-TEST-FIRST-EVIDENCE.md | spec lets evidence be gamed: red can be any command that fails (even `false`) and green any passing command if the same argv is used, and the ledger is a plain file anyone can edit; "proven" means "ran and changed", not "tests are meaningful". Receipt wording must not overclaim. Not testable here | none
QA-R4 | P2 | SPEC-TEST-FIRST-EVIDENCE.md | status line wording and the receipt's unproven reason wording are unspecified; tests match loosely (one line containing "evidence"; reason keywords) | tests/test-first-evidence.test.mjs TFE-24, TFE-26..32
QA-R5 | P2 | SPEC-TEST-FIRST-EVIDENCE.md | malformed evidence in a hand-edited ledger: spec silent; tests assume "unproven", exit 0 | tests/test-first-evidence.test.mjs TFE-33
QA-R6 | P2 | SPEC-TEST-FIRST-EVIDENCE.md | spec says nothing on evidence plus tests-pre not done (receipt); tests assume missing wins | tests/test-first-evidence.test.mjs TFE-35

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for pipeline-run prove red|green and run-receipt test_first (TFE-1..46)
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | not run; no memory lookup needed for a fresh spec
verdict: red
findings: 6
p0: 0
artifact: tests/test-first-evidence.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
