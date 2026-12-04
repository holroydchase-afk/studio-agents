#!/usr/bin/env node
// agent-runner: runs ONE agent task on any hosted OpenAI-compatible chat-completions API, inside a dollar cap, and
// leaves a run log that tools/check-agent-run.mjs accepts. Zero dependencies. Spec: docs/product/SPEC-OPEN-WEIGHT-RUNNER.md.
//
// Usage: node tools/agent-runner.mjs --config FILE --task FILE --out DIR [--tools FILE.mjs] [--allow-repo-out]
//   What leaves the machine: see NOTE below (also printed by --help).
//   Writes DIR/transcript.jsonl (one JSON record per line) and DIR/run.md (one ```agentrun block). Nothing else is
//   written anywhere. Exit 0 the run finished (any stop reason except failed), 1 the run failed, 2 usage or config
//   error (no call made).
//
// Privacy: base_url must be https with no credentials and a real DNS host (no IP literal, localhost, .local or
//   private host); api_key_env must be a *_API_KEY name and never ANTHROPIC_API_KEY; the provider host and the env var
//   NAME (never the key) are printed to stderr before the first request; redirects are refused; each request times out
//   (config.timeout_ms, default 120000). --out inside a git work tree is refused unless --allow-repo-out, which writes
//   a .gitignore of "*" into --out.
// Config (JSON): agent (kebab name, NOT qa-tdd, staff-pm or ux-reviewer: their verdict lists are fixed; use e.g.
//   open-weight-staff-pm), product, provider, weights (open | closed-api), base_url, api_key_env (the NAME of an env
//   var; a literal api_key field is refused), model, prices_file, max_steps, max_cost_usd, system_prompt_file, tools
//   [{name, description, parameters}]. Relative paths resolve against the config file's folder.
// Prices (JSON, keyed by model id): {input_per_mtok, output_per_mtok, source, as_of}. Cost is provider-reported usage
//   times these prices, so it is not independent: stamp it (follow-up) before any cost claim.
// --tools FILE.mjs has a default export {toolName: async (args) => string}.
//
// Stages (loadStageConfig, runStage, runPipeline): one stages file assigns each pipeline stage its provider and model; a stage's
//   final text becomes the next stage's task; every stage leaves a receipt row. Spec: docs/product/SPEC-RUNNER-CONFORMANCE.md.
//
// Stop reasons: done, step-limit, cost-cap, no-usage, invalid-args, failed. Secrets: the key is read from the env at
// request time and goes only into the request header; error bodies and transport errors are never written anywhere.
import { readFileSync, writeFileSync, mkdirSync, lstatSync, existsSync, constants as fsc } from "node:fs";
import { dirname, resolve, isAbsolute } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { LEAKS } from "./check-story-entry.mjs";
import { VERDICTS, SLUG } from "./check-agent-run.mjs";

const NOTE = "What leaves the machine: the system prompt, the task, tool results and the message history are sent to the provider host named in base_url. The transcript and run.md stay local. Use only synthetic or public tasks until the vendor's terms are cited (with date and URL).";
const USAGE = `usage: agent-runner.mjs --config FILE --task FILE --out DIR [--tools FILE.mjs] [--allow-repo-out]\n${NOTE}`;
const DEFAULT_TIMEOUT_MS = 120000;
const MAX_TRANSPORT_RETRIES = 2;
const CLIP = 2000;
// ANT-PR1 (docs/product/SPEC-MVP-ANTHROPIC.md): a provider speaks one of two protocols. openai-chat (the default) is /chat/completions with a
// Bearer key; anthropic-messages is POST {base_url}/v1/messages with an x-api-key header. The version value is unverified (DRV-96).
export const PROTOCOLS = ["openai-chat", "anthropic-messages"];
export const ANTHROPIC_VERSION = "2023-06-01";
export const DEFAULT_MAX_TOKENS = 8192;
export const INTERIM_LABEL = "interim, same-family grader";
const FAMILY = /^[a-z0-9][a-z0-9-]{0,39}$/;
const INTERIM_KEY = "interim_same_family_grader";

// The name is set so a caller can tell a refusal that is safe to show (it never holds a key or a path) from any other error (QA-R1).
export class ConfigError extends Error {
  constructor(message) { super(message); this.name = "ConfigError"; }
}
const bad = (msg) => { throw new ConfigError(msg); };

// A connection that never got an answer (refused, reset, host not found, timed out) is worth retrying; any other thrown error is not.
const CONNECT_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH"]);
const connectFailed = (e) => [e, e && e.cause, ...((e && e.errors) || [])].some((x) => x && CONNECT_CODES.has(x.code));

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
// A thin wrapper over global fetch; the key only ever travels in req.headers.
export async function defaultTransport(req) {
  // redirect:"error" so the key is never re-sent to a redirect target; the timeout ends a hung provider.
  const res = await fetch(req.url, { method: req.method, headers: req.headers, body: JSON.stringify(req.body), redirect: "error", signal: AbortSignal.timeout(req.timeout_ms || DEFAULT_TIMEOUT_MS) });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  return { status: res.status, body };
}

// A real DNS name only: no IP literal, localhost, .local or .internal host, no credentials, https only. Never echoes the URL.
function checkBaseUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { bad("config.base_url must be a valid URL"); }
  if (u.protocol !== "https:") bad("config.base_url must use https");
  if (u.username || u.password) bad("config.base_url must not contain credentials");
  const h = u.hostname.toLowerCase().replace(/\.+$/, "");
  if (!h || h.startsWith("[") || /^[\d.]+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) bad("config.base_url must use a host name, not an IP address");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".")) bad("config.base_url must be a public host name (not localhost, .local or a private host)");
  return u.hostname;
}

function checkConfig(config, prices) {
  if (!config || typeof config !== "object") bad("config must be a JSON object");
  if ("api_key" in config) bad("config has an api_key field: put the NAME of an env var in api_key_env instead");
  const str = (k) => { if (typeof config[k] !== "string" || !config[k].trim()) bad(`config.${k} is required (a non-empty string)`); };
  for (const k of ["agent", "product", "provider", "base_url", "api_key_env", "model"]) str(k);
  for (const k of ["agent", "product", "provider", "base_url", "api_key_env", "model"]) if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(config[k])) bad(`config.${k} must not contain control characters or line breaks`);
  if (!SLUG.test(config.agent)) bad("config.agent must be a lowercase kebab-case name");
  if (Object.keys(VERDICTS).includes(config.agent)) bad(`config.agent "${config.agent}" has a fixed verdict list the runner's verdicts break: use a runner-named agent such as open-weight-${config.agent}`);
  if (/\s/.test(config.provider)) bad("config.provider must be one token");
  if (!["open", "closed-api"].includes(config.weights)) bad("config.weights must be open or closed-api");
  if (!/^[A-Z][A-Z0-9_]*_API_KEY$/.test(config.api_key_env)) bad("config.api_key_env must be the NAME of an environment variable ending in _API_KEY");
  if (config.api_key_env === "ANTHROPIC_API_KEY") bad("config.api_key_env must not be ANTHROPIC_API_KEY (other tools on a machine read that name): use a dedicated name such as ANTHROPIC_MVP_API_KEY");
  if (config.protocol !== undefined && !PROTOCOLS.includes(config.protocol)) bad(`config.protocol must be one of: ${PROTOCOLS.join(", ")}`);
  if (config.max_tokens !== undefined && (!Number.isInteger(config.max_tokens) || config.max_tokens < 1)) bad("config.max_tokens must be a positive whole number");
  checkBaseUrl(config.base_url);
  if (config.timeout_ms !== undefined && (!Number.isInteger(config.timeout_ms) || config.timeout_ms < 1)) bad("config.timeout_ms must be a positive integer (milliseconds)");
  if (!Number.isInteger(config.max_steps) || config.max_steps < 1) bad("config.max_steps must be a positive integer");
  if (typeof config.max_cost_usd !== "number" || !(config.max_cost_usd > 0)) bad("config.max_cost_usd must be a positive number");
  if (config.tools !== undefined && !Array.isArray(config.tools)) bad("config.tools must be a list");
  const p = prices && prices[config.model];
  if (!p || typeof p !== "object") bad(`prices have no entry for model "${config.model}"`);
  for (const k of ["input_per_mtok", "output_per_mtok"]) if (typeof p[k] !== "number" || !(p[k] >= 0)) bad(`prices for "${config.model}" need a numeric ${k}`);
  if (typeof p.source !== "string" || !p.source.trim()) bad(`prices for "${config.model}" need a source`);
  if (typeof p.as_of !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.as_of)) bad(`prices for "${config.model}" need an as_of date (YYYY-MM-DD)`);
  return p;
}

// ---- tiny JSON-schema check: returns a message naming the field, never the value ----
const TYPES = {
  string: (v) => typeof v === "string", number: (v) => typeof v === "number" && Number.isFinite(v),
  integer: (v) => Number.isInteger(v), boolean: (v) => typeof v === "boolean",
  array: (v) => Array.isArray(v), object: (v) => v !== null && typeof v === "object" && !Array.isArray(v),
};
const label = (s) => String(s).replace(/[^\w.-]/g, "?").slice(0, 40);
function checkValue(schema, v, name) {
  if (!schema || typeof schema !== "object") return null;
  if (schema.type && TYPES[schema.type] && !TYPES[schema.type](v)) return `field "${name}" must be a ${schema.type}`;
  if (Array.isArray(schema.enum) && !schema.enum.includes(v)) return `field "${name}" must be one of: ${schema.enum.map((e) => JSON.stringify(e)).join(", ")}`;
  if (schema.type === "object" || schema.properties) {
    const props = schema.properties || {};
    for (const r of schema.required || []) if (!(r in v)) return `field "${label(r)}" is required`;
    for (const k of Object.keys(v)) {
      if (k in props) { const e = checkValue(props[k], v[k], k); if (e) return e; }
      else if (schema.additionalProperties === false) return `field "${label(k)}" is not allowed`;
    }
  }
  if (schema.type === "array" && schema.items) for (const item of v) { const e = checkValue(schema.items, item, `${name}[]`); if (e) return e; }
  return null;
}
function parseArgs(def, raw) {
  let v;
  if (raw !== null && typeof raw === "object") v = raw; // some providers send the arguments as an object, not a string
  else { try { v = JSON.parse(raw || "{}"); } catch { return { error: "the arguments were not valid JSON" }; } }
  if (!TYPES.object(v)) return { error: "the arguments must be a JSON object" };
  const e = checkValue(def.parameters || { type: "object" }, v, "arguments");
  return e ? { error: e } : { value: v };
}

// An error text safe to hand back to the model: first line, no stack, no paths.
const safeError = (e) => {
  const first = String((e && e.message) || e).split("\n")[0];
  return first.replace(/(^|\s)(?:~?\/|[A-Za-z]:\\)\S*/g, "$1[path]").slice(0, 300) || "tool failed";
};

// ---- house-style differences between providers, normalized here ----
// Reasoning text some providers put inline is never kept: not in the history, the transcript or `final`.
const stripThink = (s) => {
  const out = s.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/<think>[\s\S]*$/i, "");
  return out === s ? s : out.trim();
};
const textOf = (c) => (c == null ? null : typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => (p && typeof p.text === "string" ? p.text : "")).join("") : String(c));
// A tool call written inside the reply text: a tagged block, or the whole reply (or one fenced block) as {name, arguments}.
// Only a configured tool name with an arguments field counts; anything else stays a plain answer.
function embeddedCall(raw, defs) {
  let v;
  try { v = JSON.parse(raw.trim()); } catch { return null; }
  if (!TYPES.object(v) || typeof v.name !== "string" || !defs.has(v.name) || !("arguments" in v)) return null;
  const a = v.arguments;
  if (!TYPES.object(a) && typeof a !== "string") return null;
  return { type: "function", function: { name: v.name, arguments: typeof a === "string" ? a : JSON.stringify(a) } };
}
function embeddedCalls(text, defs) {
  const calls = [];
  const rest = text.replace(/<tool_call>([\s\S]*?)<\/tool_call>/g, (m, inner) => { const c = embeddedCall(inner, defs); if (c) { calls.push(c); return ""; } return m; });
  if (calls.length) return { calls, text: rest.trim() };
  const t = text.trim();
  const fence = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const c = embeddedCall(fence ? fence[1] : t, defs);
  return c ? { calls: [c], text: "" } : { calls: [], text };
}
// Every call leaves here with a unique non-empty id and string arguments.
function normalizeCalls(calls, step) {
  const seen = new Set();
  return calls.map((c, i) => {
    let id = typeof c.id === "string" && c.id && !seen.has(c.id) ? c.id : `call_${step}_${i + 1}`;
    while (seen.has(id)) id += "_";
    seen.add(id);
    const fn = c.function;
    const args = fn && fn.arguments !== null && typeof fn.arguments === "object" ? JSON.stringify(fn.arguments) : fn && fn.arguments;
    return { ...c, id, function: { ...fn, arguments: args } };
  });
}

// Usage as { input, output } whole token counts from 0, or null (a reply with no usable usage is "no-usage", never a free call).
const count = (v) => Number.isInteger(v) && v >= 0;
function chatUsage(body) {
  const u = body && body.usage;
  return u && count(u.prompt_tokens) && count(u.completion_tokens) ? { input: u.prompt_tokens, output: u.completion_tokens } : null;
}
// Cache token counts, when present, are charged as plain input: with the price table ignoring caching that only overstates cost.
export function messagesUsage(body) {
  const u = body && body.usage;
  if (!u || !count(u.input_tokens) || !count(u.output_tokens)) return null;
  let input = u.input_tokens;
  for (const k of ["cache_creation_input_tokens", "cache_read_input_tokens"]) if (u[k] !== undefined && u[k] !== null) { if (!count(u[k])) return null; input += u[k]; }
  return { input, output: u.output_tokens };
}
const inputOf = (a) => { try { const v = typeof a === "string" ? JSON.parse(a || "{}") : a; return TYPES.object(v) ? v : {}; } catch { return {}; } };

// Integer micro-dollars (1 USD per million tokens is exactly 1 micro-dollar per token): tokens times the price scaled by 1e6, summed as
// integers, rounded UP once per call. No floating point reaches the total.
const scaled = (p) => BigInt(Math.round(p * 1e6));
export function costMicro(input, output, price) {
  const n = BigInt(input) * scaled(price.input_per_mtok) + BigInt(output) * scaled(price.output_per_mtok);
  return Number((n + 999999n) / 1000000n);
}
// What one request could cost at most: the request's UTF-8 bytes over 3 (a deliberate overestimate of the input tokens) plus all of max_tokens.
export function worstCaseMicro(bytes, maxTokens, price) { return costMicro(Math.ceil(bytes / 3), maxTokens, price); }

export async function runAgent({ config, prices, task, tools = {}, transport = defaultTransport, sleep = defaultSleep, now = () => new Date(), env = process.env }) {
  const price = checkConfig(config, prices);
  const key = env[config.api_key_env];
  if (!key) bad(`environment variable ${config.api_key_env} is not set`);
  const redact = (s) => String(s).split(key).join("[redacted]");
  const defs = new Map((config.tools || []).map((t) => [t.name, t]));
  const isMsg = config.protocol === "anthropic-messages";
  const toolSpecs = (config.tools || []).map((t) => (isMsg ? { name: t.name, description: t.description, input_schema: t.parameters } : { type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const url = `${config.base_url.replace(/\/+$/, "")}${isMsg ? "/v1/messages" : "/chat/completions"}`;

  const messages = [];
  if (config.system_prompt && !isMsg) messages.push({ role: "system", content: config.system_prompt });
  messages.push({ role: "user", content: task });

  const transcript = [];
  const usage = { input: 0, output: 0 };
  let cost = 0, steps = 0, retries = 0, schemaRetried = false, stop = null, final = "";
  const log = (rec) => transcript.push(rec);
  const finish = (s) => { stop = s; log({ step: steps, kind: "stop", stop: s, cost_usd: cost }); };
  void now;

  while (!stop) {
    if (steps >= config.max_steps) { finish("step-limit"); break; }
    steps++;
    log({ step: steps, kind: "request", model: config.model, messages: messages.length });
    const body = isMsg
      ? { model: config.model, max_tokens: config.max_tokens ?? DEFAULT_MAX_TOKENS, ...(config.system_prompt ? { system: config.system_prompt } : {}), messages }
      : { model: config.model, messages };
    if (toolSpecs.length) body.tools = toolSpecs;
    const headers = isMsg ? { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION } : { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
    const req = { url, method: "POST", headers, body, timeout_ms: config.timeout_ms || DEFAULT_TIMEOUT_MS };

    let res;
    for (let attempt = 0; ; attempt++) {
      let thrown = false, again = false;
      try { res = await transport(req); } catch (e) { res = null; thrown = true; again = connectFailed(e); }
      const retryable = again || (res && (res.status === 429 || res.status >= 500));
      if (!retryable || attempt >= MAX_TRANSPORT_RETRIES) break;
      retries++;
      log({ step: steps, kind: "retry", retry_kind: "transport", ...(thrown ? {} : { status: res.status }) });
      await sleep(500 * 2 ** attempt);
    }
    if (!res) log({ step: steps, kind: "response", error: "transport error" });
    if (!res || res.status !== 200 || !res.body) {
      if (res) log({ step: steps, kind: "response", status: res.status, error: "http error" });
      finish("failed");
      break;
    }

    const u = isMsg ? messagesUsage(res.body) : chatUsage(res.body);
    if (!u) {
      log({ step: steps, kind: "response", error: "no usage" });
      finish("no-usage");
      break;
    }
    usage.input += u.input;
    usage.output += u.output;
    cost += (u.input * price.input_per_mtok + u.output * price.output_per_mtok) / 1e6;

    let calls, text, reason;
    if (isMsg) {
      const blocks = Array.isArray(res.body.content) ? res.body.content.filter((b) => b && typeof b === "object") : null;
      if (!blocks) { log({ step: steps, kind: "response", usage: { input: u.input, output: u.output }, cost_usd: cost, error: "no message" }); finish("failed"); break; }
      // thinking blocks are dropped like <think> text; only text and tool_use blocks are kept
      text = stripThink(blocks.filter((b) => b.type === "text" && typeof b.text === "string").map((b) => b.text).join(""));
      calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: b.input } }));
      reason = res.body.stop_reason;
    } else {
      const msg = res.body.choices && res.body.choices[0] && res.body.choices[0].message;
      if (!msg) { log({ step: steps, kind: "response", usage: { input: u.input, output: u.output }, cost_usd: cost, error: "no message" }); finish("failed"); break; }
      calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      if (calls.some((c) => !c || typeof c !== "object")) { log({ step: steps, kind: "response", usage: { input: u.input, output: u.output }, cost_usd: cost, error: "malformed tool call" }); finish("failed"); break; }
      text = textOf(msg.content);
      if (text !== null) text = stripThink(text);
      if (!calls.length && text && defs.size) { const e = embeddedCalls(text, defs); calls = e.calls; text = calls.length ? e.text : text; }
      reason = res.body.choices[0].finish_reason;
    }
    calls = normalizeCalls(calls, steps);
    final = text || "";
    log({
      step: steps, kind: "response", usage: { input: u.input, output: u.output }, cost_usd: cost,
      content: text === null || (text === "" && calls.length) ? null : redact(text).slice(0, CLIP), tool_calls: calls.map((c) => label(c.function && c.function.name)),
    });
    if (isMsg) messages.push({ role: "assistant", content: [...(text ? [{ type: "text", text }] : []), ...calls.map((c) => ({ type: "tool_use", id: c.id, name: c.function && c.function.name, input: inputOf(c.function && c.function.arguments) }))] });
    else messages.push({ role: "assistant", content: text === "" && calls.length ? null : text, ...(calls.length ? { tool_calls: calls } : {}) });

    if (cost > config.max_cost_usd) { finish("cost-cap"); break; }
    const cut = isMsg ? reason === "max_tokens" || reason === "refusal" : reason === "length" || reason === "content_filter";
    if (!calls.length && cut) { log({ step: steps, kind: "response", error: `reply cut off (truncated): ${isMsg ? "stop_reason" : "finish_reason"} ${label(reason)}` }); finish("failed"); break; }
    if (!calls.length) { finish("done"); break; }

    // Validate every call first: if any is invalid none run, and every call id still gets a reply.
    const checked = calls.map((c) => {
      const name = c.function && c.function.name;
      const def = defs.get(name);
      if (!def) return { c, error: `unknown tool "${label(name)}"` };
      const p = parseArgs(def, c.function.arguments);
      return p.error ? { c, error: p.error } : { c, name, args: p.value };
    });
    if (checked.some((x) => x.error)) {
      const said = (x) => (x.error ? `Invalid call, not run: ${x.error}. Send it again with valid arguments.` : "Not run: another call in this step was invalid. Send it again.");
      if (isMsg) messages.push({ role: "user", content: checked.map((x) => ({ type: "tool_result", tool_use_id: x.c.id, content: said(x), is_error: true })) });
      else for (const x of checked) messages.push({ role: "tool", tool_call_id: x.c.id, content: said(x) });
      if (schemaRetried) { finish("invalid-args"); break; }
      schemaRetried = true;
      retries++;
      log({ step: steps, kind: "retry", retry_kind: "schema" });
      continue;
    }
    schemaRetried = false;
    const results = []; // Messages: every tool_result of one step goes back in ONE user message
    for (const x of checked) {
      let out, failed = false;
      try {
        const fn = tools[x.name];
        if (typeof fn !== "function") throw new Error(`tool "${label(x.name)}" has no implementation`);
        out = String(await fn(x.args));
      } catch (e) { out = safeError(e); failed = true; }
      out = redact(out);
      if (isMsg) results.push({ type: "tool_result", tool_use_id: x.c.id, content: out, ...(failed ? { is_error: true } : {}) });
      else messages.push({ role: "tool", tool_call_id: x.c.id, content: out });
      log({ step: steps, kind: "tool_result", tool: label(x.name), error: failed, content: out.slice(0, CLIP) });
    }
    if (isMsg) messages.push({ role: "user", content: results });
  }
  return { stop, steps, usage, cost_usd: cost, retries, final, transcript };
}

// ---------- stages: one config file assigns every stage its provider and model ----------
// Stages file (JSON): {product, providers: {name: {base_url, api_key_env, weights, prices_file, timeout_ms?}},
//   stages: {stage: {agent, provider, model, max_steps, max_cost_usd, system_prompt_file?, tools?}}}. A stage run by
//   another adapter is {agent, adapter, model, weights?} with no provider; the adapter function is injected by the caller
//   (adapters[name]({stage, model, task}) -> {stop, steps, usage, cost_usd, retries, final}). The stage named "grader"
//   must not share a model id with any other stage. Swapping a model is an edit to this file and nothing else.
const GRADER = "grader";
function flatConfig(sc, name) {
  const st = sc.stages[name];
  const pv = sc.providers[st.provider];
  return {
    agent: st.agent, product: sc.product, provider: st.provider, weights: pv.weights, base_url: pv.base_url, api_key_env: pv.api_key_env,
    model: st.model, ...(pv.protocol !== undefined ? { protocol: pv.protocol } : {}), ...(st.max_tokens !== undefined ? { max_tokens: st.max_tokens } : {}), max_steps: st.max_steps, max_cost_usd: st.max_cost_usd, tools: st.tools,
    ...(st.system_prompt !== undefined ? { system_prompt: st.system_prompt } : {}), ...(pv.timeout_ms !== undefined ? { timeout_ms: pv.timeout_ms } : {}),
  };
}
function checkAdapterStage(name, st) {
  if (typeof st.adapter !== "string" || !st.adapter.trim()) bad(`stage "${label(name)}" needs a non-empty adapter name`);
  if ("provider" in st) bad(`stage "${label(name)}" names both an adapter and a provider`);
  if (typeof st.model !== "string" || !st.model.trim()) bad(`stage "${label(name)}" needs a model`);
  if (typeof st.agent !== "string" || !SLUG.test(st.agent) || Object.keys(VERDICTS).includes(st.agent)) bad(`stage "${label(name)}" needs a runner-style agent name (lowercase kebab-case, not one with a fixed verdict list)`);
  if (st.weights !== undefined && !["open", "closed-api"].includes(st.weights)) bad(`stage "${label(name)}" weights must be open or closed-api`);
}
export function loadStageConfig(file) {
  const path = resolve(file);
  const sc = readJson(path, "the stages file");
  const rel = (p) => (isAbsolute(p) ? p : resolve(dirname(path), p));
  if (!TYPES.object(sc)) bad("the stages file must be a JSON object");
  if ("api_key" in sc) bad("the stages file has an api_key field: put the NAME of an env var in api_key_env instead");
  if (typeof sc.product !== "string" || !sc.product.trim()) bad("product is required (a non-empty string)");
  // The interim same-family grader override (SPEC-MVP-ANTHROPIC 3.6): only the top-level value true opens it; any other value, or the key anywhere else, is refused.
  if (INTERIM_KEY in sc && sc[INTERIM_KEY] !== true) bad(`${INTERIM_KEY} must be exactly true at the top level of the stages file (or be removed)`);
  if (!TYPES.object(sc.providers)) bad("providers must be an object");
  if (!TYPES.object(sc.stages) || !Object.keys(sc.stages).length) bad("stages must be an object with at least one stage");
  for (const [pn, pv] of Object.entries(sc.providers)) {
    if (!TYPES.object(pv)) bad(`provider "${label(pn)}" must be an object`);
    if ("api_key" in pv) bad(`provider "${label(pn)}" has an api_key field: put the NAME of an env var in api_key_env instead`);
    if (INTERIM_KEY in pv) bad(`${INTERIM_KEY} belongs at the top level of the stages file, not in provider "${label(pn)}"`);
    if (pv.protocol !== undefined && !PROTOCOLS.includes(pv.protocol)) bad(`provider "${label(pn)}" protocol must be one of: ${PROTOCOLS.join(", ")}`);
    if (pv.family !== undefined && (typeof pv.family !== "string" || !FAMILY.test(pv.family))) bad(`provider "${label(pn)}" family must be a short lowercase name (lowercase letters, digits and hyphens)`);
    if (typeof pv.prices_file !== "string" || !pv.prices_file) bad(`provider "${label(pn)}" needs a prices_file`);
    pv.prices = readJson(rel(pv.prices_file), "a prices file");
  }
  for (const [name, st] of Object.entries(sc.stages)) {
    if (!TYPES.object(st)) bad(`stage "${label(name)}" must be an object`);
    if (INTERIM_KEY in st) bad(`${INTERIM_KEY} belongs at the top level of the stages file, not in stage "${label(name)}"`);
    if (st.adapter !== undefined) { checkAdapterStage(name, st); continue; }
    if (typeof st.provider !== "string" || !TYPES.object(sc.providers[st.provider])) bad(`stage "${label(name)}" names a provider that is not in providers`);
    if (st.system_prompt_file) {
      try { st.system_prompt = readFileSync(rel(st.system_prompt_file), "utf8"); } catch { bad(`stage "${label(name)}": can't read the system prompt file`); }
    }
    // A claude- model under any declared family but anthropic is a mislabel (DRV-93): refused, so the family check below can be trusted.
    const fam = sc.providers[st.provider].family;
    if (typeof st.model === "string" && st.model.startsWith("claude-") && fam !== undefined && fam !== "anthropic") bad(`stage "${label(name)}" uses a claude- model under provider family "${label(fam)}": a claude- model is family anthropic`);
    checkConfig(flatConfig(sc, name), sc.providers[st.provider].prices); // agent name, key env name, https host, caps, price entry
  }
  if (sc.stages[GRADER]) {
    for (const [name, st] of Object.entries(sc.stages)) {
      if (name !== GRADER && st.model === sc.stages[GRADER].model) bad(`the ${GRADER} stage shares its model with stage "${label(name)}": a grader must be a different model`);
    }
    // DRV-88: the grader may not be in the family of the agents that build (staff-pm, tests-pre, build) unless the top-level override is exactly true.
    const familyOf = (st) => (st && st.provider !== undefined ? sc.providers[st.provider].family : undefined);
    const gf = familyOf(sc.stages[GRADER]);
    if (gf !== undefined && sc[INTERIM_KEY] !== true) {
      for (const n of ["staff-pm", "tests-pre", "build"]) if (familyOf(sc.stages[n]) === gf) bad(`the ${GRADER} stage is in the same model family (${label(gf)}) as stage "${n}": use a grader from another family`);
    }
  }
  return sc;
}

const receiptRow = (stage, provider, model, weights, r, protocol) => ({ stage, provider, model, weights, ...(protocol ? { protocol } : {}), tokens: r.usage.input + r.usage.output, cost_usd: r.cost_usd, retries: r.retries, stop: r.stop });

export async function runStage({ stagesConfig: sc, stage, task, tools = {}, transport, sleep, now, env = process.env, adapters = {} }) {
  const st = sc && sc.stages && sc.stages[stage];
  if (!st) bad(`no stage named "${label(stage)}"`);
  if (st.adapter !== undefined) {
    checkAdapterStage(stage, st);
    const fn = adapters && adapters[st.adapter];
    if (typeof fn !== "function") bad(`no adapter named "${label(st.adapter)}" was provided for stage "${label(stage)}"`);
    const o = (await fn({ stage, model: st.model, task })) || {};
    const r = {
      stop: typeof o.stop === "string" ? o.stop : "failed", steps: Number.isInteger(o.steps) ? o.steps : 0,
      usage: { input: (o.usage && o.usage.input) || 0, output: (o.usage && o.usage.output) || 0 },
      cost_usd: typeof o.cost_usd === "number" ? o.cost_usd : 0, retries: Number.isInteger(o.retries) ? o.retries : 0,
      final: typeof o.final === "string" ? o.final : "", transcript: [],
    };
    return { ...r, receipt: receiptRow(stage, st.adapter, st.model, st.weights || "closed-api", r) };
  }
  const pv = TYPES.object(sc.providers) ? sc.providers[st.provider] : null;
  if (!pv) bad(`stage "${label(stage)}" names a provider that is not in providers`);
  const r = await runAgent({ config: flatConfig(sc, stage), prices: pv.prices, task, tools, transport, sleep, now, env });
  return { ...r, receipt: receiptRow(stage, st.provider, st.model, pv.weights, r, pv.protocol) };
}

export async function runPipeline({ stagesConfig: sc, order, task, env = process.env, adapters = {}, ...rest }) {
  if (!Array.isArray(order) || !order.length) bad("order must be a non-empty list of stage names");
  for (const name of order) {
    const st = sc && sc.stages && sc.stages[name];
    if (!st) bad(`no stage named "${label(name)}"`);
    if (st.adapter === undefined && !env[sc.providers[st.provider].api_key_env]) bad(`environment variable ${sc.providers[st.provider].api_key_env} is not set`);
  }
  const stages = [];
  let current = task;
  for (const name of order) {
    const r = await runStage({ ...rest, stagesConfig: sc, stage: name, task: current, env, adapters });
    stages.push({ stage: name, ...r });
    if (r.stop !== "done") return { stop: r.stop, failed_stage: name, final: r.final, stages, receipt: { stages: stages.map((x) => x.receipt) } };
    current = r.final;
  }
  return { stop: "done", failed_stage: null, final: current, stages, receipt: { stages: stages.map((x) => x.receipt) } };
}

// ---------- CLI ----------
function parseFlags(argv) {
  const f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--allow-repo-out") { f.allowRepoOut = true; continue; }
    if (!["--config", "--task", "--out", "--tools"].includes(a) || i + 1 >= argv.length || argv[i + 1].startsWith("--")) return null;
    f[a.slice(2)] = argv[++i];
  }
  return f.config && f.task && f.out ? f : null;
}
const readJson = (p, what) => {
  let t;
  try { t = readFileSync(p, "utf8"); } catch { bad(`can't read ${what}`); }
  try { return JSON.parse(t); } catch { bad(`${what} is not valid JSON`); }
};

export function runLog({ config, result, task, date, key }) {
  let input = (String(task).split(/\r?\n/).find((l) => l.trim()) || "task").replace(/\s+/g, " ").trim().slice(0, 120);
  if (key) input = input.split(key).join("[redacted]");
  if (LEAKS.some(([re]) => re.test(input))) input = "(task text withheld: it matched a privacy pattern)";
  return [
    `# Run log: ${config.agent} ${date}`, "", "```agentrun",
    `date: ${date}`, `agent: ${config.agent}`, `product: ${config.product}`, "tier: advisory", `model: ${config.model}`,
    `provider: ${config.provider}`, `weights: ${config.weights}`, `tokens: ${result.usage.input + result.usage.output}`,
    `cost_usd: ${result.cost_usd.toFixed(4)}`, `retries: ${result.retries}`, `input: ${input}`, `verdict: ${result.stop}`,
    "findings: 0", "p0: 0", "escalated: no", "```", "",
  ].join("\n");
}

// Is dir (or its nearest existing parent) inside a git work tree? No git, or an error, counts as no.
function inGitWorkTree(dir) {
  let d = dir;
  while (!existsSync(d)) { const up = dirname(d); if (up === d) return false; d = up; }
  const r = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: d, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return r.status === 0 && r.stdout.trim() === "true";
}

export async function main(argv, { transport, sleep, now = () => new Date(), env = process.env } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); return 0; }
  const flags = parseFlags(argv);
  if (!flags) { console.error(USAGE); return 2; }
  try {
    const cfgPath = resolve(flags.config);
    const config = readJson(cfgPath, "the config");
    if (config && typeof config === "object" && "api_key" in config) bad("config has an api_key field: put the NAME of an env var in api_key_env instead");
    const rel = (p) => (isAbsolute(p) ? p : resolve(dirname(cfgPath), p));
    if (typeof config.prices_file !== "string") bad("config.prices_file is required");
    const prices = readJson(rel(config.prices_file), "the prices file");
    if (config.system_prompt_file) {
      try { config.system_prompt = readFileSync(rel(config.system_prompt_file), "utf8"); } catch { bad("can't read the system prompt file"); }
    }
    let task;
    try { task = readFileSync(flags.task, "utf8"); } catch { bad("can't read the task file"); }
    let tools = {};
    if (flags.tools) {
      try { tools = (await import(pathToFileURL(resolve(flags.tools)).href)).default; } catch { bad("can't load the tools file"); }
      if (!tools || typeof tools !== "object") bad("the tools file needs a default export {name: fn}");
    }
    checkConfig(config, prices); // before the output folder exists and before any request
    if (!env[config.api_key_env]) bad(`environment variable ${config.api_key_env} is not set`);

    const out = resolve(flags.out);
    for (const f of ["run.md", "transcript.jsonl"]) { // never follow a planted symlink out of --out
      let st = null;
      try { st = lstatSync(resolve(out, f)); } catch { /* absent is fine */ }
      if (st && !st.isFile()) bad(`--out/${f} exists and is not a regular file`);
    }
    const repoOut = inGitWorkTree(out);
    if (repoOut && !flags.allowRepoOut) bad("--out is inside a git work tree: pick a folder outside it, or pass --allow-repo-out (a .gitignore of * is written into --out)");
    console.error(`agent-runner: sending to host ${new URL(config.base_url).hostname} using the key from env var ${config.api_key_env}. ${NOTE}`);
    const result = await runAgent({ config, prices, task, tools, transport, sleep, now, env });
    mkdirSync(out, { recursive: true });
    if (repoOut) writeFileSync(resolve(out, ".gitignore"), "*\n");
    const flag = fsc.O_WRONLY | fsc.O_CREAT | fsc.O_TRUNC | (fsc.O_NOFOLLOW || 0);
    writeFileSync(resolve(out, "transcript.jsonl"), result.transcript.map((r) => JSON.stringify(r)).join("\n") + "\n", { flag });
    writeFileSync(resolve(out, "run.md"), runLog({ config, result, task, date: now().toISOString().slice(0, 10), key: env[config.api_key_env] }), { flag });
    console.log(`${result.stop}: ${result.steps} steps, $${result.cost_usd.toFixed(4)}`);
    if (result.stop === "failed") { console.error("the run failed: see transcript.jsonl in --out"); return 1; }
    return 0;
  } catch (e) {
    if (e instanceof ConfigError) { console.error(e.message); return 2; }
    console.error("agent-runner failed unexpectedly");
    return 1;
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) process.exit(await main(process.argv.slice(2)));
