# qa-tdd run: run receipt red tests (RECEIPT-1..32)

Wrote tests/run-receipt.test.mjs (32 node:test cases) and wired it into tests/check.sh after the RUNBOOK line. Red: 32 of 32 fail, all with `Cannot find module tools/run-receipt.mjs` (the tool does not exist yet), the right reason. Single red run, before the build. The green path is unverified: no tool exists to run the assertions against, so a test bug is possible and the engineer should report any assertion that looks wrong.

Boundaries covered for --elapsed-min: 0, decimal, missing (null), negative, NaN, Infinity, 1e999, text, empty, flag with no value. Not covered: time zones (not applicable), very large but finite values.

QA-R1 | P2 | docs/mvp-o-matic-plan.md step 1 | brief names no field for the plain-words outcome reason; tests assume `outcome_reason` | tests/run-receipt.test.mjs RECEIPT-3
QA-R2 | P2 | run-receipt contract | brief says "partial if any stage not done" but docs/config/review lanes skip stages; tests assume skipped counts as fine so a docs-lane run is complete | tests/run-receipt.test.mjs RECEIPT-6
QA-R3 | P2 | run-receipt contract | brief silent on gates failing vs outcome (tests assume a failed gate does not change outcome), on --blind of a stopped run (tests assume stop_reason dropped, outcome still partial), and on blind gates shape (names plus status kept) | tests/run-receipt.test.mjs RECEIPT-16, RECEIPT-27
QA-R4 | P2 | docs/mvp-o-matic-plan.md step 1 | plan lists "resumed yes/no" and "stage times" as receipt fields; the contract has neither, and the ledger records neither | none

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
tool: agent-memory | ok | searched receipt ledger, only pipeline-run ledger-validity findings
verdict: red
findings: 4
p0: 0
artifact: tests/run-receipt.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
