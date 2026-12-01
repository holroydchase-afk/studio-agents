# qa-tdd run: run receipt red tests (RECEIPT-1..32)

Wrote tests/run-receipt.test.mjs (32 node:test cases) and wired it into tests/check.sh after the RUNBOOK line. Red: 32 of 32 fail, all with `Cannot find module tools/run-receipt.mjs` (the tool does not exist yet), the right reason. Single red run, before the build. The green path is unverified: no tool exists to run the assertions against, so a test bug is possible and the engineer should report any assertion that looks wrong.

Boundaries covered for --elapsed-min: 0, decimal, missing (null), negative, NaN, Infinity, 1e999, text, empty, flag with no value. Not covered: time zones (not applicable), very large but finite values.

QA-R1 | P2 | docs/mvp-o-matic-plan.md step 1 | brief names no field for the plain-words outcome reason; tests assume `outcome_reason` | tests/run-receipt.test.mjs RECEIPT-3
QA-R2 | P2 | run-receipt contract | brief says "partial if any stage not done" but docs/config/review lanes skip stages; tests assume skipped counts as fine so a docs-lane run is complete | tests/run-receipt.test.mjs RECEIPT-6
QA-R3 | P2 | run-receipt contract | brief silent on gates failing vs outcome (tests assume a failed gate does not change outcome), on --blind of a stopped run (tests assume stop_reason dropped, outcome still partial), and on blind gates shape (names plus status kept) | tests/run-receipt.test.mjs RECEIPT-16, RECEIPT-27
QA-R4 | P2 | docs/mvp-o-matic-plan.md step 1 | plan lists "resumed yes/no" and "stage times" as receipt fields; the contract has neither, and the ledger records neither | none

## Post-build attack round (RECEIPT-33..43)

All 32 original tests pass against the built tool. Added 11 tests: 7 red (real bugs, tool not fixed), 4 pinned-behavior tests green (BOM/CRLF/tab/unicode deps and gates, symlinks, repeated flag, long names, blind keeps idea and gate names verbatim). Run 3x: `node --test tests/run-receipt.test.mjs` 36 pass / 7 fail each time (stable red). `bash tests/check.sh` 1006 passed, 2 failed each time: the RECEIPT suite (my 7 red) and "tool run-receipt: listed in the README" (QA-R12).

Boundaries covered: tokens/rounds negative and MAX_SAFE_INTEGER (total overflow). Not covered: time zones (n/a), directory as --out (existing RECEIPT-22 style, exits 2 by inspection), Windows paths.
Blind decision: --blind keeps --idea and gate names verbatim by contract; a name such as "sonnet" or "ledger" passes through and the caller must scrub names. Pinned in RECEIPT-40.

QA-R5 | P1 | tools/run-receipt.mjs atomicWrite | --out equal to the ledger (or a --deps/--gates file) silently replaces it: input data loss | tests/run-receipt.test.mjs RECEIPT-33
QA-R6 | P1 | readLedger | negative tokens or rounds pass Number.isSafeInteger and give negative totals | RECEIPT-34
QA-R7 | P2 | build totals | two large safe-integer token counts sum past 2^53 and print an inexact total | RECEIPT-35
QA-R8 | P1 | outcome() | verify done with verdict red, flaky, blocked or null still reports outcome complete with reason "the checks passed" (a false statement on the morning card; whether outcome should be partial is a PM call) | RECEIPT-36
QA-R9 | P2 | card() | newline or control characters in --idea or stop_reason forge a "## Gates" section and emit raw ESC/BEL codes, in the blind card too | RECEIPT-37
QA-R10 | P2 | readLedger | a ledger with a UTF-8 BOM is rejected as invalid JSON | RECEIPT-38
QA-R11 | P2 | parse() | `--idea --json` swallows the next flag as the value instead of "needs a value" | RECEIPT-39
QA-R12 | P2 | README.md | tests/check.sh fails "tool run-receipt: listed in the README" | tests/check.sh

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for tools/run-receipt.mjs (RECEIPT-1..32)
tool: agent-guard | ok | kill qa-tdd, only-tests --base 1e46982 (HEAD moved from 439a5b8 mid-run, another commit)
tool: agent-guard | ok | kill qa-tdd; only-tests below
tool: agent-memory | ok | searched receipt ledger, only pipeline-run ledger-validity findings
verdict: red
findings: 12
p0: 0
artifact: tests/run-receipt.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
