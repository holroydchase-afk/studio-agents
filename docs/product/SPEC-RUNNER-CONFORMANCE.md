# Spec: runner conformance suite (W6, docs/mvp-top-bar-plan.md)

Code: `RC`. Builds on `docs/product/SPEC-OPEN-WEIGHT-RUNNER.md` (OWR-1..21 stay as they are; nothing here repeats them). Status: tests written first and red (`tests/runner-conformance.test.mjs`); nothing built yet.

## The bet
Chase will run MVP-o-matic on Llama and Qwen after it hits the bar, so "swap to Qwen" must be a config edit, proven now with no GPU and no key. The proof is a local stub OpenAI-compatible server on loopback that answers in two house styles (Claude-like structured replies, Qwen-like replies with tool calls inside the text), and a suite that runs one task against both and requires the same normalized result.

## Interface the tests pin (engineer may rename, then changes the test)
All new exports live in `tools/agent-runner.mjs`; `runAgent` keeps its current contract and gains one field.
- `runAgent(...)` result gains `final`: the last assistant text with `<think>...</think>` removed ("" if none).
- `loadStageConfig(file) -> stagesConfig` (sync, throws `ConfigError`): `{product, providers: {name: {base_url, api_key_env, weights, prices_file}}, stages: {stage: {agent, provider, model, max_steps, max_cost_usd, system_prompt_file?, tools?}}}`; or, for a Claude Code subagent stage, `{agent, adapter: "claude-code", model}` with no provider. Relative paths resolve against the file. The grader is just another stage.
- `runStage({stagesConfig, stage, task, tools, transport, sleep, now, env, adapters}) -> {...runAgent result, final, receipt}`.
- `runPipeline({stagesConfig, order, task, ...same}) -> {stop, failed_stage, stages: [...], receipt: {stages: [...]}}`: runs stages in order, each stage's `final` is the next stage's task, halts at the first stage whose stop is not `done`.
- Receipt row: `{stage, provider, model, weights, tokens, cost_usd, retries, stop}`; no URL, key, env value or header.
- `adapters["claude-code"]({stage, model, task}) -> {stop, steps, usage, cost_usd, retries, final}` is injected; real spawning is a follow-up.
- Loopback: PS-R1 (https, public host only) is unchanged. Tests keep a public-looking `base_url` in config and route it to the loopback stub through the injected `transport`.

## Acceptance criteria
Format: ID, type, Given/When/Then. All `auto` unless marked.

**One task, two provider styles**
- RC-1 (auto): Given the same task and tool, one stub answering with structured `tool_calls` and one with a `<tool_call>{"name","arguments"}</tool_call>` inside `content` (no `tool_calls`, no ids, finish `stop`, no `total_tokens`), then both runs give the same stop, steps, usage, cost, tool executions and `final`.
- RC-2 (auto): Given a reply whose whole content (or one fenced json block) is `{"name": <configured tool>, "arguments": {...}}`, then the tool runs once; given the same shape naming a tool that is not configured, or JSON with no `arguments`, then it is a plain final answer (`done`, tool not run).
- RC-3 (auto): Given a structured tool call whose `arguments` is a JSON object, not a string, then it is accepted and the tool runs.
- RC-4 (auto): Given tool calls with no `id`, then the runner assigns unique non-empty ids and the next request pairs each `tool` message with the id on the assistant message.
- RC-5 (auto): Given usage with no `total_tokens` and extra detail fields, then cost equals the hand sum from `prompt_tokens` and `completion_tokens` alone.
- RC-6 (auto): Given `finish_reason` `stop`, `eos`, `end_turn`, `null` or absent with text, then `done`; `tool_calls`, `stop` or `function_call` with calls present still runs the calls (the calls decide, not the label); `length` or `content_filter` on a final answer ends `failed` with the reason in the transcript, never `done`.
- RC-7 (auto): Given content `<think>...</think>answer`, then `final` is `answer` and the history sent back has no think text.

**Nothing Claude-only**
- RC-8 (auto): Given every request either stub receives, then the body keys are within `model, messages, tools, tool_choice, temperature, max_tokens, stream`; no `cache_control` or `thinking` anywhere; system content is a string, never an array; every message content is a string or null; headers carry only `Authorization: Bearer`, no `x-api-key` or `anthropic-*`.
- RC-17 (auto): Given `evals/runner/example-stages.json` (new, made-up numbers, labelled example), then it loads, has at least one `open` and one `closed-api` provider, a `grader` stage, and its stage tool schemas use only the portable JSON-schema subset (`type, properties, required, enum, items, description, additionalProperties`); its prompt files name no thinking block, `cache_control` or subagent tool.

**Config-only swap, per-stage assignment, receipt**
- RC-9 (auto): Given one stages file assigning `staff-pm` to the Claude-style provider and `build` to the Qwen-style one, then `runPipeline` sends each stage to its own stub with its own model id and key, and passes `final` along as the next task.
- RC-10 (auto): Given a finished pipeline, then the receipt has one row per stage with provider, model, weights, tokens, cost, retries and stop, matching the stub's traffic; the receipt contains no URL, key or header.
- RC-11 (auto): Given config A and config B that differ only in one stage's `provider` and `model`, then their JSON diff touches only those two paths, both run to the same normalized result, and the hash of every `tools/*.mjs` file is unchanged by running them. Also, the runner's executable code (comments removed) names no model or vendor (the one `ANTHROPIC_API_KEY` refusal excepted).

**Failure, cost, secrets**
- RC-12 (auto): Given a provider whose port refuses connections, then the stage ends `failed` (no throw) after 2 retries with the injected `sleep` called twice, each retry a `transport` record, `retries` 2, and no host, port or key in the result; and `runPipeline` halts there, `failed_stage` names it, and later stages make no request.
- RC-13 (auto): Given the same stage config and usage but two prices files (cheap and 1000x), and one cap, then the cheap one finishes `done` with the hand-computed cost and the dear one ends `cost-cap` after one request with its tool not run.
- RC-14 (auto): Given two providers with two `api_key_env` names, then each stub sees only its own key; neither key is in any transcript, result, receipt or error; an unset env var gives a `ConfigError` naming the variable (never a value) before any request; a literal `api_key` in a provider entry is refused.
- RC-19 (auto): Given a stages file with an unknown provider, a stage with no model, a model missing from its prices file, or a non-runner agent name, then `loadStageConfig` or `runStage` throws `ConfigError` before any request.

**Other adapter, grader, network**
- RC-15 (auto): Given a stage with `adapter: "claude-code"` and an injected adapter, then `runStage` returns the same normalized shape and a receipt row with provider `claude-code`, model and weights `closed-api`, with no HTTP request made.
- RC-16 (auto): Given a `grader` stage that shares a model id with any other stage, then `loadStageConfig` throws `ConfigError`; a different model on a different provider loads.
- RC-18 (auto): Given the suite, then every stub listens on 127.0.0.1 only and a global `fetch` that throws is never called.
- RC-20 (manual): Given Chase's go and a real key, one stage of the example pipeline is swapped from the Claude-style provider to a hosted Qwen endpoint by editing only the stages file; the run ends `done`, the receipt shows the new provider and model. Not run by CI.

## Out of scope
`run-receipt.mjs` still lists only `sonnet|opus|haiku` as models (QA-R finding, P2: follow-up so the morning card can show open-weight stages). Streaming, parallel calls and real subagent spawning stay follow-ups from the open-weight runner spec.
