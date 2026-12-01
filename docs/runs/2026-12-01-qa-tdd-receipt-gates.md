# qa-tdd run: run-receipt gates make a run partial (RECEIPT-44..58, RUNBOOK-15)

Start commit 39499b3e1856a2a9d7a91480635e7e060bc61cc0 on claude/project-thread-z8jgqx; local branch local/receipt-gates, never pushed. Product code not touched (tools/run-receipt.mjs and plugins/studio/skills/pipeline/SKILL.md are unchanged).

New rule under test: any gate with status `fail` makes `outcome` partial with a reason naming the count ("1 gate failed", "2 gates failed"), even when every stage finished and the verdict is green. Pending gates (phone proof included) never do. Precedence: stopped, verify not done, pr not done, other stage not done, and a non-green or missing verdict keep their existing reasons; the gate reason is used only when the run would otherwise be complete. `--blind` keeps idea, outcome, gates, counts and dependency count and never shows reason text.

## Existing tests that pinned the old behaviour (changed explicitly, each with a CHANGED comment)
- RECEIPT-16 asserted a failed gate leaves outcome complete. Now asserts partial.
- RECEIPT-26 used blindRun, which contains `web load | fail`, and asserted outcome complete in JSON and "complete" in the card. Now partial.
- RUNBOOK-15 (tests/runbook-skill.test.mjs) asserted the skill must not say a failed gate makes a run partial. Rewritten: asserts the tool says partial for a fail and complete for a pending phone proof, and that the skill says so, says pending does not, and says a stop or verdict reason wins.
Checked and not affected: RECEIPT-14 (no outcome assertion), RECEIPT-17 (pass gates only), RECEIPT-24/25 (blind outputs for a now-partial run still match no forbidden word), RECEIPT-28/29, mvp-gates and mvp-eval tests (they build their own receipts).

## Red result (3 runs, stable)
`node --test tests/run-receipt.test.mjs tests/runbook-skill.test.mjs`: 64 pass, 11 fail, each of 3 runs.
Failing for the right reason (tool returns complete for a failed gate): RECEIPT-16, 26, 44, 45, 48, 53, 54, 55, 56, 58, and RUNBOOK-15 (the tool says complete and SKILL.md step 4 still says gates "do not change it").
Pass already, by design, as guards the engineer must not break: RECEIPT-46 (pending never partial), 47, 49 (gate name containing "fail" with status pass), 50, 51, 52 (existing reasons win), 57 (blind byte-identical).
Full `bash tests/check.sh` was started but not finished within the 120 s limit, so no whole-kit baseline is recorded; only the two suites above were run.

## Not done on purpose
SKILL.md step 4 (and the matching doc line) is not edited: it is shipped product text and the only-tests guard would trip. RUNBOOK-15 is red until the engineer changes it. Suggested line: "The outcome (complete or partial) comes from the ledger (stopped, unfinished stages or a non-green verify is partial); a run that would be complete becomes partial when any gate failed, with the reason '<n> gate(s) failed'. Pending gates, the phone proof included, never make a run partial. A stop or verdict reason wins over the gate reason; the count is still on the card."

Boundaries covered: zero failed gates, one, two, three, only pending, empty gates file, no gates file, hostile gate name with control characters, a gate named "fail..." that passed. Not covered: very large gate counts, a gates file with thousands of lines.

QA-R1 | P2 | docs/mvp-o-matic-plan.md step 1 and the request | spec silent on wording for the reason when stopped or red AND gates failed; tests assume the existing reason wins and the gate count is only in gates_failed | tests/run-receipt.test.mjs RECEIPT-50, RECEIPT-51
QA-R2 | P2 | tools/mvp-eval.mjs | spec silent on how the eval treats receipts whose outcome is now partial only because a gate failed (mvp-eval tests refuse non-complete outcomes in some paths); not exercised here | none
QA-R3 | P2 | plugins/studio/skills/pipeline/SKILL.md step 4 | doc line still says failed gates do not change the outcome, so the doc and the new tool contradict until the engineer edits it | tests/runbook-skill.test.mjs RUNBOOK-15

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for run-receipt gate failures making outcome partial (RECEIPT-44..58, RUNBOOK-15)
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched receipt gates outcome partial; found QA-R3 and runbook QA-R1 from earlier runs
verdict: red
findings: 3
p0: 0
artifact: tests/run-receipt.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
