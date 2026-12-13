Pre-build red run for LLM observability (tools/otel-genai.mjs, tracing in callModel).

QA-R1 | P2 | plan: TRACE_FILE | spec silent on whether TRACE_FILE works with no keys (tracerFromEnv returns null); tests pin: file only with a tracer, written for every span incl. breaker open | tests/otel-genai.test.mjs
QA-R2 | P1 | plan: private tag | how a caller marks a call private is unspecified; tests pin callModel opts.private and record callInfo.private | tests/model-call-trace.test.mjs MT-8
QA-R3 | P2 | tracer fetch | tracer shares callModel's fetchImpl; with no Langfuse-key scrub in callModel today, error text with Langfuse keys could reach result.reason (not span); tests only guard span payload | tests/model-call-trace.test.mjs MT-9

```agentrun
date: 2026-12-13
agent: qa-tdd
product: studio-agents
tier: supervised
model: claude-sonnet-5-5
tokens: 0
cost_usd: 0
input: failing tests for LLM observability (OTel GenAI spans)
tool: agent-memory | ok | checked model-call and trace past findings
tool: agent-guard | ok | kill qa-tdd
tool: agent-guard | ok | only-tests --base d2cd5cd
verdict: red
findings: 3
p0: 0
artifact: tests/otel-genai.test.mjs
escalated: yes
escalation_reason: harness showed no token or cost count
```
