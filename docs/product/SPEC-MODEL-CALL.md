# SPEC: shared model-caller (`tools/model-call.mjs`)

Chase's ask (Dec 11, "Wire up Gemini, Qwen and Grok for agents"): agents call Gemini, Qwen and Grok directly so Chase stops copy-pasting between AI apps. Scoped by the chief of staff from the brief (staff-pm not run; docs only). Planning code MC.

## Buy, reuse, build or skip
- **Build** one small pure-Node tool, no dependencies. `tools/agent-runner.mjs` is a tool-loop runner for Claude-style agents and `tools/gemini-visual-pass.mjs` is a screenshot-only Gemini pass; neither is a plain "ask model X one question" caller.
- **Reuse** their conventions: key only from env, never printed; `--plan` makes no network call; a skipped call is said out loud (exit 3); injected transport for tests.
- **Skip** SDKs, retries, streaming, tool use, images. Text in, text out.

## Behaviour (MC-n, one failing test each)
- MC-1 Aliases `gemini`, `qwen`, `grok`. Anything else is refused (exit 2) unless written `provider:model` for a known provider.
- MC-2 Routing by which keys are set, free first. `gemini` is Google's native `generateContent` with `GEMINI_API_KEY` (free tier). `qwen` goes to Alibaba DashScope (OpenAI-compatible) when `DASHSCOPE_API_KEY` is set, otherwise OpenRouter. `grok` goes to xAI when `XAI_API_KEY` is set, otherwise OpenRouter. OpenRouter needs `OPENROUTER_API_KEY`. `--provider` forces a route.
- MC-3 Defaults: gemini `gemini-3.5-flash-lite`; qwen `qwen/qwen3.8-27b` on OpenRouter; grok `x-ai/grok-4.7` on OpenRouter (these two verified live Dec 11). DashScope and xAI default ids are UNVERIFIED until a key exists; the tool says so in `--plan`.
- MC-4 Hosts are fixed in the tool (generativelanguage.googleapis.com, openrouter.ai, dashscope-intl.aliyuncs.com, api.x.ai). No `base_url` flag. https only, redirects refused.
- MC-5 Key travels only in a header (`x-goog-api-key` for Google, `Authorization: Bearer` for the rest), never in a URL, a result, a log or an error. Every output is scrubbed of the key value.
- MC-6 Missing key: result `{status:"not-run", reason:"<ENV NAME> not set"}`, CLI exit 3. Never throws, never prints a key.
- MC-7 Cost: OpenRouter is paid from Chase's funded balance. `--max-usd` (default 0.05, hard ceiling 0.50) is compared to a worst-case estimate (chars/4 input + max_tokens output at ceiling prices) BEFORE any call; over the cap means not-run (exit 1). Free routes (Gemini free tier, DashScope with free quota only) estimate 0 and are labelled `free`. The reported cost is the vendor's `usage.cost` when present.
- MC-8 `--plan` prints route, model, key env NAME, max cost, free or paid, the privacy note; makes no network call; exit 0.
- MC-9 Result `{status:"ok", model, provider, route, text, usage:{input,output,total}, cost_usd|null, seconds}`; `--out DIR` also writes `model-call.json` (prompt text is NOT stored, only its length and sha-256 prefix).
- MC-10 Errors: HTTP non-2xx, bad JSON, empty reply, timeout (default 60 s) all become `not-run` with a short reason that names the HTTP status but never the response body.
- MC-11 Privacy note printed to stderr on `--run`: the prompt leaves the machine to the named host; Gemini's free tier may be used by Google to improve its products, so send only synthetic or public text. No personal data, no real recruiter, family or photo content.
- MC-12 `byLabel(alias)` returns `by:gemini`, `by:qwen`, `by:grok`, `by:claude`, `by:codex` (else null). Studio-agents has those PR labels so contributions show by model family.
- MC-13 No retries (the studio's no-bursts rule); one request per call.
- MC-14 CLI: `node tools/model-call.mjs --plan|--run --model ALIAS (--prompt TEXT | --prompt-file FILE) [--system TEXT] [--max-tokens N] [--max-usd N] [--provider P] [--out DIR]`. Exit 0 ok, 1 refused or failed, 2 usage, 3 key missing.

## Tracing
`tools/otel-genai.mjs` sends one OpenTelemetry GenAI span (OTLP/HTTP JSON) per model call that was really sent. Tests: OT-1..20, MT-1..13.
- Env: `LANGFUSE_PUBLIC_KEY` + `LANGFUSE_SECRET_KEY` (+ optional `LANGFUSE_BASE_URL`, falling back to `LANGFUSE_HOST`; default `https://us.cloud.langfuse.com`, the US region) are their own opt-in. `OTEL_EXPORTER_OTLP_ENDPOINT` (+ `OTEL_EXPORTER_OTLP_HEADERS`; posts to `<endpoint>/v1/traces`) is used only with `STUDIO_TRACE=1`, because that variable is often set ambiently (OT-S2); with it, the endpoint wins over Langfuse, and a rejected endpoint yields no tracer rather than a fallback. No keys, no tracing, no extra request. Keys come only from the environment.
- Endpoints (OT-S1): https only, except plain http to `localhost`, `127.0.0.1` and `[::1]`. No userinfo in the URL. Link-local, cloud-metadata (`169.254.x.x`, in any spelling), `fe80::/10` and v4-mapped IPv6 hosts are refused even over https. A refused host means no tracer and no request.
- Metadata only by default: provider, model, token counts, cost, prompt length and a sha-256 prefix. A call made with `private: true` drops the hash and length too (OT-S3). Prompt and reply text go out only with `TRACE_CONTENT=1` and never for a private call; `callModel` does not even hand text to an injected tracer otherwise, and prints one stderr line (`TRACE_CONTENT=1, prompt and reply text are sent ...`, never the text or keys) when it does (OT-S4).
- Vendor note: Langfuse Cloud's terms on training with submitted data are unconfirmed, so send synthetic or public text only until that is checked, and keep `TRACE_CONTENT` off for anything else.
- `TRACE_FILE=path` also appends one JSON line per span (same content gate, no symlink following, written even when the exporter is down). With no Langfuse keys and no active OTLP endpoint, `TRACE_FILE` alone is a local-only tracer: spans go to the file, nothing is sent, no vendor account needed (metadata on local disk; text too with `TRACE_CONTENT=1`, never for a private call). If Langfuse keys are set but their host is refused (not https, userinfo, link-local) and `TRACE_FILE` is set, the tracer is file-only rather than silent.
- Breaker: 3 failed exports in a row stop all further exports for that tracer (the process, for the env tracer). Export timeout 3 s, redirects refused. `callModel` awaits `record()`, which never throws, and the result is identical with tracing on or off. A refusal before any send records nothing.
- Scrub: provider keys, Langfuse keys, their Basic-auth value and OTEL header values are removed from span bodies, the trace file and `result.reason` (QA-R3).
- `opts.tracer` (`{record(info)}`) overrides the env tracer, for tests and for callers that share one tracer.
- `otel-genai.mjs` is loaded by URL beside `model-call.mjs` (so MC-14 still sees only `node:` imports); a copy of `model-call.mjs` without it runs untraced. Both are listed under `ignore` in `templates/manifest.json`.
- `PRIVACY_NOTE` gained one sentence saying metadata goes to the collector when tracing is on.

## Out of scope (later)
Slack bridge (separate spec), John's and Sam's access, Codex and Claude, switching `gemini-visual-pass` onto this tool.

## Build decisions
Chief of staff's calls on the gaps qa-tdd found (`docs/runs/2026-12-11-qa-tdd-model-call.md`), Dec 11.
- QA-R1: `--max-usd` above 0.50 is REFUSED (not clamped): not-run, exit 1, before any other work. Default `--max-tokens` is 1024. Estimate ceilings are $1 per million input tokens and $5 per million output tokens for every paid route (OpenRouter, DashScope, xAI). Only Gemini's free tier estimates 0; DashScope is treated as paid, because its free quota cannot be seen from here.
- QA-R2: aliases are strict lowercase; `Gemini`, `gemini ` and the like are refused (exit 2).
- QA-R3: `--provider` forcing a route the alias does not have (gemini on openrouter, qwen on xai) exits 2.
- QA-R4: the privacy note prints on stderr only when a request is really about to be sent (not on a refusal or a missing key). `--plan` always shows it.
- QA-R7: only the full key value is scrubbed from output (every key variable's value, not partial echoes).
- PS-R1a/R2: a raw `provider:model` id is accepted only if it is one of the alias default ids for that provider (exact, case-sensitive; for google only `gemini-3.5-flash-lite`). Anything else is refused, exit 2, before any request, so the cost estimate always applies to a priced model.
- PS-R1b: input tokens are estimated as the ASCII at chars/4 plus non-ASCII text at UTF-8 bytes/3, so CJK text cannot slip under the cap.
- PRG-1 (Dec 12): alias `gemini-hydrogen` (google, `gemini-4-hydrogen`, `verified:false`, UNVERIFIED in `--plan`) and the raw id `google:gemini-4-hydrogen` are allowed; used by `tools/plan-review-gemini.mjs` (`docs/product/SPEC-PLAN-REVIEW-GEMINI.md`).
- PS-R3: an unknown flag exits 2 with the fixed message "unknown flag"; the flag and any inline value are never echoed.
- PS-R4: a reply over 1 MB is not-run ("reply too large", exit 1); `--out` refuses (exit 1, nothing sent) when `model-call.json` is a symlink, and the write itself does not follow symlinks; the file header and usage text name `tools/model-call.mjs`.
- Registration: `templates/manifest.json` lists the tool under `ignore`, so `studio-sync` does not push it into product repos; `scripts/sync-tools.sh` still copies it on request and in an all-tools run.
- Not run live: no key was used in the build, so only the injected-fetch tests prove the request shapes. DashScope and xAI default ids (`qwen3.8-27b`, `grok-4.7`) are guesses, flagged UNVERIFIED in `--plan`.
