# qa-tdd run 2026-12-11: model-call (MC-1..MC-14) failing tests

QA-R1 | P1 | SPEC-MODEL-CALL MC-7 | hard ceiling 0.50 is ambiguous (clamp or refuse) and no default --max-tokens or price table for DashScope/xAI is given | tests/model-call.test.mjs (MC-7 hard ceiling test passes either way)
QA-R2 | P2 | MC-1 | alias case and spacing ("Gemini", "gemini ") not stated; tests pin strict lowercase refusal | tests/model-call.test.mjs
QA-R3 | P2 | MC-2 | forced --provider for an alias with no such route (gemini on openrouter, qwen on xai) not specified; tests only pin invalid provider names as exit 2 | none
QA-R4 | P2 | MC-11 | spec silent on whether the privacy note prints when --run is refused or has no key; tests pin it only on a real call | none
QA-R5 | P2 | MC-12 | by:* labels are said to exist in studio-agents but are not defined in the repo; unverified | none
QA-R6 | P2 | MC-10 | default 60 s timeout not tested (only the timeoutMs seam) | none
QA-R7 | P2 | MC-5 | tests pin key scrubbing from reply text; spec says "every output is scrubbed" but not whether a short or partial key echo counts | none

```agentrun
date: 2026-12-11
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for tools/model-call.mjs MC-1..MC-14
tool: agent-guard | ok | kill switch qa-tdd
tool: agent-guard | ok | only-tests --base 78019be
tool: agent-memory | ok | model-call key words, no prior finding
tool: Bash | ok | qa-run3 on tests/model-call.test.mjs, 3 red runs
verdict: red
findings: 7
p0: 0
artifact: tests/model-call.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
