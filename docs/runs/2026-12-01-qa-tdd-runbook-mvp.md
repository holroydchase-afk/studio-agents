# qa-tdd run: post-build review of the MVP-o-matic section in the pipeline skill (RUNBOOK-14..17)

Read every command in the new section against the five tools' headers and behavior. Added 4 tests. Red first: 14, 15, 16 and 17 failed (14: three missing --root and a misplaced --blind; 15: receipt says complete for a failed gate while the skill said partial; 16: graduate prints only the folder and writes the gh command to GRADUATED.md; 17: --blind is a run-receipt flag). RUNBOOK-15's first red was a test bug (my ledger setup tripped on the spec-block check); fixed by writing the ledger state directly, then it failed for the right reason. Doc-only fixes applied in SKILL.md; all 17 pass, 3x green, check.sh 1016 passed 0 failed. RUNBOOK-10 still passes with the new lines.

Checked and true: queue next oldest-first, refusal when one is started, kill switch; finish `no` needs a reason; abort needs a reason; gates 8 lines, Gate B always pending, tests run 3x, never blocks (exit 0); the 6 graded pair rule (ties count, `no` cards do not). Not verifiable here: the claim the card says "runs on a phone" only after Chase opens it (no card text exists yet), and "ask for a name only in a first reply" (agent behavior, no tool).

QA-R1 | P2 | SKILL.md MVP step 4 | said a failed gate makes a run partial; run-receipt outcome ignores gates | tests/runbook-skill.test.mjs RUNBOOK-15
QA-R2 | P2 | SKILL.md MVP step 2 | said graduate prints the gh command; it writes GRADUATED.md and prints the folder | tests/runbook-skill.test.mjs RUNBOOK-16
QA-R3 | P2 | SKILL.md MVP steps 1,2 | finish, abort and graduate shown without required --root (exit 2 as written) | tests/runbook-skill.test.mjs RUNBOOK-14
QA-R4 | P2 | SKILL.md MVP step 5 | --blind attached to mvp-eval, where it is not a flag | tests/runbook-skill.test.mjs RUNBOOK-14, RUNBOOK-17
QA-R5 | P2 | SKILL.md MVP step 3 | "card says runs on a phone only after Chase opens it": no tool produces or enforces that wording | none

```agentrun
date: 2026-12-01
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: post-build review of the MVP-o-matic runs section against the tools (RUNBOOK-14..17)
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched runbook skill mvp, only the 2026-11-25 runbook findings
tool: log-agent-run | ok | hook mode, logged qa-tdd to .claude/agent-runs/local-runbook.log
verdict: green
findings: 5
p0: 0
artifact: tests/runbook-skill.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
