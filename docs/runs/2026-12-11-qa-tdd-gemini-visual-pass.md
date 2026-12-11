# qa-tdd run: gemini-visual-pass failing tests (pre-build)

QA-R1 | P2 | tests/gemini-visual-pass.test.mjs | spec silent on whether `now` returns ms or a Date; tests assume ms numbers | tests/gemini-visual-pass.test.mjs
QA-R2 | P2 | tools/gemini-visual-pass.mjs | spec silent on the max-cost price table and on max_tokens; GEMPASS-5 uses a 20 MB notes string to cross 0.10 USD under any sane price | tests/gemini-visual-pass.test.mjs
QA-R3 | P2 | tools/gemini-visual-pass.mjs | spec silent on a screenshot that is not an image or is too large per file; not tested | none

```agentrun
date: 2026-12-11
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for tools/gemini-visual-pass.mjs (GEMPASS-1..17)
tool: agent-guard | ok | kill qa-tdd
tool: agent-memory | ok | searched gemini visual pass, no prior finding
tool: Bash | ok | node --test showed 17 of 17 failing, ERR_MODULE_NOT_FOUND for the tool and missing doc mentions
verdict: red
findings: 3
p0: 0
artifact: tests/gemini-visual-pass.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
