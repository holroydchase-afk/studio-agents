# ADR-001: Two runner seams, one for the front door and one for models

Status: accepted for the interfaces (built and tested); the real GitHub runner behind the first seam is not built.
Date: 2026-12-01

## Context
Chase will run the pipeline on Llama and Qwen after it reaches the bar, and a hosted runner may later replace the GitHub queue. If either change touched stage logic or chat code, it would be expensive and untested. Two different things vary: who starts and watches a run, and which model answers a stage.

## Decision
1. The front door talks to a runner through three calls only: `submit(ideaText) -> {id}`, `status(id) -> {state}`, `result(id) -> card | null`. Seven states: `queued specifying building checking done partial no`, plus `unreadable`. `runConversation` is the only code path through it (`tools/mvp-front-door.mjs`).
2. Each pipeline stage calls a model through `agent-runner.mjs`. One stages file assigns each stage a provider (base URL, key env var name, prices file) or an injected adapter, a model, and step and cost caps. A `grader` stage may not share a model id with any other stage. A model swap is a config edit.
3. Each stage's receipt row records stage, provider, model, weights, tokens, cost, retries and stop, with no URL, key or header.

## Consequences
- Tests run the same conversation on a fake, the GitHub queue and a hosted stub (FD-32), and the same task on two stub providers (RC-1..19). Both pass without a key or a GPU.
- Cost: provider-specific behaviour (tool calls written in reply text, `<think>` blocks, missing ids and token totals) is normalized inside `agent-runner.mjs`, which keeps stage prompts portable.
- Open: `run-receipt.mjs` accepts only `sonnet, opus, haiku` as stage models; the `claude-code` adapter is injected by the caller and real subagent spawning is not written; no open-weight endpoint has been called. Until those land, "swap to Qwen" is proven against stubs only.
- Rejected: one interface covering both (the two change for different reasons); a framework (adds a dependency and hides the contracts).

Evidence: `tools/mvp-front-door.mjs` (`checkRunner`, `fakeRunner`, `githubQueueRunner`), `tools/agent-runner.mjs` (`loadStageConfig`, `runStage`, `runPipeline`), `tests/mvp-front-door.test.mjs`, `tests/runner-conformance.test.mjs`.
