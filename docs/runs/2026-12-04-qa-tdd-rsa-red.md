# qa-tdd RSA red run, 2026-12-04

Failing tests for RSA-1..27 and RSA-31 (RSA-28..30 manual). Pins and decisions are listed in the test headers.

QA-R1 | P2 | SPEC-REPO-SETTINGS config shape | spec says "`repo` edit" but repos[i] also needs the repo name; pinned owner, repo (name) and edit (block) | tests/repo-settings-config.test.mjs
QA-R2 | P2 | RSA-24, RSA-26 | spec says apply job has permissions contents read, but posting to the log issue needs issues write; tests allow issues write and forbid contents write | tests/repo-settings-app.test.mjs
QA-R3 | P2 | RSA-24 | spec does not name job ids; pinned plan and apply | tests/repo-settings-app.test.mjs
QA-R4 | P2 | RSA-25 | spec silent on --apply with GITHUB_REF unset (laptop); not tested, engineer decides | none
QA-R5 | P1 | RSA-31, RSA-17 | spec silent on how the tool gets a token (GH_TOKEN vs per-repo App mint); pinned both, GH_TOKEN wins | tests/repo-settings-plan.test.mjs
QA-R6 | P2 | RSA-15 | real GitHub returns reviewers inside protection_rules and wants {type,id} on PUT; fake mirrors that, still unproven until RSA-28 | tests/repo-settings-apply.test.mjs

```agentrun
date: 2026-12-04
agent: qa-tdd
product: Studio Agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for RSA-1 to RSA-27 and RSA-31
tool: agent-guard | ok | kill switch checked, only-tests --base start commit
tool: agent-memory | ok | searched repo settings github app, no prior finding
tool: Bash | ok | ran each repo-settings test file once, all red for missing module or file
verdict: red
findings: 6
p0: 0
artifact: tests/repo-settings-apply.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
