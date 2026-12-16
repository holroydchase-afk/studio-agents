#!/usr/bin/env node
// model-call: ask one model one question (text in, text out). Aliases gemini, qwen, grok (SPEC-MODEL-CALL, MC-1..MC-14).
// Pure Node, only node: imports. Keys come only from the environment and travel only in a header; they are never printed,
// stored or put in a URL. Hosts are fixed in this file and redirects are refused. One request per call, no retries.
// Usage: node tools/model-call.mjs --plan|--run --model ALIAS (--prompt TEXT | --prompt-file FILE) [--system TEXT]
//          [--max-tokens N] [--max-usd N] [--provider P] [--out DIR]
// Exit 0 ok; 1 refused or failed; 2 usage error; 3 key missing. A call that did not happen is always said out loud.
import { readFileSync, writeFileSync, mkdirSync, lstatSync, constants as fsc } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadRoster, KEY_ENVS } from "./roster-preset.mjs";

export const DEFAULT_MAX_TOKENS = 1024;
export const DEFAULT_MAX_USD = 0.05;
export const HARD_MAX_USD = 0.5;
export const DEFAULT_TIMEOUT_MS = 60_000;
// Seats, model ids, labels and the price ceilings live in hosts/roster.preset.json (D7), not in this file.

const PROVIDERS = {
  google: { keyEnv: "GEMINI_API_KEY", host: "generativelanguage.googleapis.com", free: true },
  openrouter: { keyEnv: "OPENROUTER_API_KEY", host: "openrouter.ai", free: false },
  dashscope: { keyEnv: "DASHSCOPE_API_KEY", host: "dashscope-intl.aliyuncs.com", free: false },
  xai: { keyEnv: "XAI_API_KEY", host: "api.x.ai", free: false },
  anthropic: { keyEnv: "ANTHROPIC_API_KEY", host: "api.anthropic.com", free: false },
};
const CHAT_URL = {
  openrouter: "https://openrouter.ai/api/v1/chat/completions",
  dashscope: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions",
  xai: "https://api.x.ai/v1/chat/completions",
  anthropic: "https://api.anthropic.com/v1/messages",
};
const labelsOf = (roster) => Object.fromEntries(Object.entries(roster.seats).map(([k, v]) => [k, v.label]));
// Whether a seat can be called through a provider route at all (claude/codex seats carry no routes).
const callable = (roster) => Object.entries(roster.seats).filter(([, v]) => Object.keys(v.routes).length > 0);
const MAX_REPLY_BYTES = 1_000_000;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export const PRIVACY_NOTE =
  "Privacy: the prompt leaves this machine and goes to the host named in the plan (generativelanguage.googleapis.com, openrouter.ai, dashscope-intl.aliyuncs.com, api.x.ai or api.anthropic.com). " +
  "Google may use free-tier prompts to improve its products. Send only synthetic or public text: no personal data, and no real recruiter, family or photo content. " +
  "If tracing is on (LANGFUSE_* keys, or OTEL_EXPORTER_OTLP_* with STUDIO_TRACE=1), call metadata (model, token counts, cost, prompt length and hash) also goes to that collector, never for a private call's hash or length; text only with TRACE_CONTENT=1. TRACE_FILE alone writes the same lines to a local file and sends nothing.";

export const byLabel = (alias) => {
  const l = labelsOf(loadRoster({}));
  return typeof alias === "string" && Object.hasOwn(l, alias) && ["gemini", "qwen", "grok", "claude", "codex"].includes(alias) ? l[alias] : null;
};

// The sibling tracer is loaded lazily and by URL, so the tool still has no import beyond node: builtins and a repo
// without otel-genai.mjs next to it simply runs untraced.
const loadOtel = async () => { try { return await import(new URL("./otel-genai.mjs", import.meta.url).href); } catch { return null; } };

// One env tracer per fetch and tracing setting, so its breaker lasts for the process rather than for one call.
const ENV_TRACERS = new WeakMap();
const TRACE_ENV = ["LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_BASE_URL", "LANGFUSE_HOST", "OTEL_EXPORTER_OTLP_ENDPOINT", "OTEL_EXPORTER_OTLP_HEADERS", "TRACE_CONTENT", "TRACE_FILE", "STUDIO_TRACE"];
function envTracer(otel, env, fetchImpl, now) {
  if (!otel) return null;
  if (typeof fetchImpl !== "function" && typeof fetchImpl !== "object") return otel.tracerFromEnv(env, { fetchImpl, now });
  const sig = JSON.stringify(TRACE_ENV.map((k) => env?.[k] ?? null));
  let m = ENV_TRACERS.get(fetchImpl);
  if (!m) ENV_TRACERS.set(fetchImpl, (m = new Map()));
  if (!m.has(sig)) m.set(sig, otel.tracerFromEnv(env, { fetchImpl, now }));
  return m.get(sig);
}

const keyOf = (env, name) => String(env?.[name] ?? "").trim();
// The variable that holds a provider's key: the first set one of its list, else its main name (so a refusal names the main one).
const keyEnvFor = (p, env) => (KEY_ENVS[p] ?? [PROVIDERS[p].keyEnv]).find((n) => keyOf(env, n) !== "") ?? PROVIDERS[p].keyEnv;
const refuse = (reason, exit) => ({ ok: false, status: "not-run", reason, exit });

// requireKey:false is for --plan, which must work before any key exists.
export function resolveRoute(alias, env = {}, { provider, requireKey = true } = {}) {
  if (provider !== undefined && !Object.hasOwn(PROVIDERS, provider)) return refuse("unknown --provider; use google, openrouter, dashscope, xai or anthropic", 2);
  let roster;
  try { roster = loadRoster(env); } catch (e) { return refuse(`roster override refused: ${e.message}`, 2); }
  const seats = Object.fromEntries(callable(roster));
  let chosen, model, verified, routeCeiling;
  if (typeof alias === "string" && Object.hasOwn(seats, alias)) {
    const table = seats[alias].routes;
    if (provider !== undefined) {
      if (!Object.hasOwn(table, provider)) return refuse(`--provider ${provider} has no route for ${alias}`, 2);
      chosen = provider;
    } else {
      const prefer = seats[alias].prefer.filter((p) => Object.hasOwn(table, p));
      chosen = prefer.find((p) => keyOf(env, keyEnvFor(p, env))) ?? (seats[alias].home ?? prefer.at(-1)) ?? Object.keys(table)[0];
    }
    ({ model_id: model, verified, ceiling_usd_per_m: routeCeiling } = table[chosen]);
  } else if (typeof alias === "string" && alias.includes(":")) {
    const i = alias.indexOf(":");
    const p = alias.slice(0, i), m = alias.slice(i + 1);
    if (!Object.hasOwn(PROVIDERS, p)) return refuse("unknown provider in model; use gemini, qwen, grok or provider:model", 2);
    if (!MODEL_ID.test(m) || m.includes("..")) return refuse("bad model id after the provider", 2);
    if (provider !== undefined && provider !== p) return refuse("--provider disagrees with the provider in --model", 2);
    // PS-R1a/R2: a raw id must be one of the priced roster ids (exact, case-sensitive) so the cost cap stays honest.
    const hit = Object.values(seats).map((t) => t.routes[p]).find((r) => r?.model_id === m);
    const known = hit !== undefined;
    if (!known) return refuse(`${p}:${m} is not a priced model id; use an alias (gemini, qwen, grok) or a listed default id`, 2);
    chosen = p; model = m; verified = true; routeCeiling = hit.ceiling_usd_per_m;
  } else {
    return refuse("unknown model; use gemini, qwen, grok or provider:model", 2);
  }
  const { host, free } = PROVIDERS[chosen];
  const keyEnv = keyEnvFor(chosen, env);
  const keySet = keyOf(env, keyEnv) !== "";
  if (requireKey && !keySet) return refuse(`${keyEnv} not set`, 3);
  return { ok: true, provider: chosen, model, keyEnv, host, free, verified, keySet, ceiling: routeCeiling ?? roster.ceiling_usd_per_m };
}

export function buildRequest(route, { prompt, system, maxTokens = DEFAULT_MAX_TOKENS, env = {} } = {}) {
  const key = keyOf(env, route.keyEnv);
  if (route.provider === "google") {
    const body = { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: maxTokens } };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    return {
      url: `https://${PROVIDERS.google.host}/v1beta/models/${encodeURIComponent(route.model)}:generateContent`,
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
    };
  }
  if (route.provider === "anthropic") {
    const body = { model: route.model, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] };
    if (system) body.system = system;
    return { url: CHAT_URL.anthropic, method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" }, body: JSON.stringify(body) };
  }
  const messages = [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }];
  const body = { model: route.model, messages, max_tokens: maxTokens };
  if (route.provider === "openrouter") body.usage = { include: true };
  return { url: CHAT_URL[route.provider], method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(body) };
}

export function estimateCost(route, { prompt = "", system = "", maxTokens = DEFAULT_MAX_TOKENS } = {}) {
  // PS-R1b: ASCII is chars/4; every non-ASCII character is charged at its UTF-8 bytes/3 (CJK is dear per character).
  const text = String(prompt) + String(system ?? "");
  const wide = text.replace(/\p{ASCII}/gu, "");
  const inputTokens = Math.ceil((text.length - wide.length) / 4 + Buffer.byteLength(wide) / 3);
  const outputTokens = maxTokens;
  const free = route.free === true;
  const rate = route.ceiling ?? loadRoster({}).ceiling_usd_per_m;
  const maxUsd = free ? 0 : (inputTokens * rate.in + outputTokens * rate.out) / 1e6;
  return { inputTokens, outputTokens, maxUsd, free };
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseResponse(provider, json) {
  if (provider === "google") {
    const parts = json?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join("") : "";
    const u = json?.usageMetadata;
    const blocked = typeof json?.promptFeedback?.blockReason === "string" && /^[A-Z_]{1,40}$/.test(json.promptFeedback.blockReason) ? json.promptFeedback.blockReason : null;
    const fr = json?.candidates?.[0]?.finishReason;
    const finishReason = typeof fr === "string" && /^[A-Z_]{1,40}$/.test(fr) ? fr : null;
    return { text, usage: { input: num(u?.promptTokenCount), output: num(u?.candidatesTokenCount), total: num(u?.totalTokenCount) }, cost_usd: null, blocked, finishReason };
  }
  if (provider === "anthropic") {
    const text = Array.isArray(json?.content) ? json.content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("") : "";
    const u = json?.usage;
    const input = num(u?.input_tokens), output = num(u?.output_tokens);
    return { text, usage: { input, output, total: input === null || output === null ? null : input + output }, cost_usd: null, blocked: null, finishReason: json?.stop_reason === "max_tokens" ? "MAX_TOKENS" : null };
  }
  const c = json?.choices?.[0]?.message?.content;
  const u = json?.usage;
  return { text: typeof c === "string" ? c : "", usage: { input: num(u?.prompt_tokens), output: num(u?.completion_tokens), total: num(u?.total_tokens) }, cost_usd: num(u?.cost), blocked: null, finishReason: null };
}

const notRun = (reason, exit = 1) => ({ status: "not-run", reason, exit });

export async function callModel({
  alias, prompt, system, maxTokens = DEFAULT_MAX_TOKENS, maxUsd = DEFAULT_MAX_USD, provider, timeoutMs = DEFAULT_TIMEOUT_MS,
  outDir, env = process.env, fetchImpl = globalThis.fetch, now = Date.now, onSend, tracer, private: isPrivate = false,
  hardMaxUsd = HARD_MAX_USD, // PRG-12: only the Gemini review tools pass a higher ceiling; every other caller keeps $0.50
} = {}) {
  const otel = await loadOtel();
  const secrets = [...Object.values(KEY_ENVS).flat().map((n) => keyOf(env, n)).filter(Boolean), ...(otel ? otel.tracingSecrets(env) : [])];
  const scrub = (s) => secrets.reduce((acc, k) => acc.split(k).join("[key]"), String(s));
  let meta = {};
  const record = (result) => {
    if (!outDir) return;
    const stored = { ...result, ...meta, prompt_chars: typeof prompt === "string" ? prompt.length : 0, prompt_sha256: createHash("sha256").update(String(prompt ?? "")).digest("hex").slice(0, 16) };
    try { mkdirSync(outDir, { recursive: true }); writeFileSync(join(outDir, "model-call.json"), JSON.stringify(stored, null, 2), { flag: fsc.O_WRONLY | fsc.O_CREAT | fsc.O_TRUNC | (fsc.O_NOFOLLOW ?? 0) }); } catch { /* a refusal stays a refusal */ }
  };
  const done = (r) => { record(r); return r; };
  // Tracing (SPEC-MODEL-CALL, Tracing): one span per call that was really sent; never changes or delays the result beyond
  // the awaited export, which never throws. A refusal before any send records nothing.
  let traceStart = null;
  const sent = async (r) => {
    clearTimeout(timer);
    try {
      if (traceStart === null) return r;
      const t = tracer ?? envTracer(otel, env, fetchImpl, now);
      if (!t || typeof t.record !== "function") return r;
      const ok = r.status === "ok";
      // OT-S4: content reaches a tracer only with TRACE_CONTENT=1 and never for a private call; say so once on stderr.
      const withText = keyOf(env, "TRACE_CONTENT") === "1" && isPrivate !== true;
      if (withText) process.stderr.write("model-call: TRACE_CONTENT=1, prompt and reply text are sent to the trace collector\n");
      await t.record({
        name: `chat ${route.model}`, provider: route.provider, model: route.model, startMs: traceStart, endMs: now(),
        usage: ok ? r.usage : { input: null, output: null, total: null }, costUsd: ok ? r.cost_usd : null,
        status: ok ? "ok" : "error", errorKind: ok ? undefined : scrub(r.reason ?? "error").slice(0, 200),
        promptChars: prompt.length, promptSha: createHash("sha256").update(prompt).digest("hex").slice(0, 16),
        ...(withText ? { content: { prompt: scrub(prompt), response: ok ? r.text : "" } } : {}), private: isPrivate === true,
        ...(isPrivate === true ? { promptChars: undefined, promptSha: undefined } : {}),
      });
    } catch { /* tracing must never change a result */ }
    return r;
  };

  if (typeof prompt !== "string" || prompt.trim() === "") return done(notRun("prompt is empty", 2));
  if (system !== undefined && system !== null && typeof system !== "string") return done(notRun("system text must be a string", 2));
  if (!Number.isInteger(maxTokens) || maxTokens <= 0) return done(notRun("max tokens must be a positive whole number", 2));
  if (typeof maxUsd !== "number" || !Number.isFinite(maxUsd) || maxUsd < 0) return done(notRun("max-usd must be a number of dollars, zero or more", 2));
  if (maxUsd > hardMaxUsd) return done(notRun(`max-usd $${maxUsd} is above the hard ceiling $${hardMaxUsd.toFixed(2)}`, 1));
  const route = resolveRoute(alias, env, { provider });
  if (!route.ok) return done(notRun(route.reason, route.exit));
  meta = { model: route.model, provider: route.provider, route: route.host };
  const est = estimateCost(route, { prompt, system, maxTokens });
  if (est.maxUsd > maxUsd) return done(notRun(`worst-case cost $${est.maxUsd.toFixed(4)} is over the max-usd cap of $${maxUsd}`, 1));
  if (outDir) {
    try { mkdirSync(outDir, { recursive: true }); } catch { return notRun("cannot create the --out folder", 1); }
    let linked = false;
    try { linked = lstatSync(join(outDir, "model-call.json")).isSymbolicLink(); } catch { /* absent is fine */ }
    if (linked) return notRun("model-call.json in --out is a symlink; refusing to write through it", 1);
  }
  const req = buildRequest(route, { prompt, system, maxTokens, env });
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS);
  const t0 = now();
  traceStart = t0;
  try {
    if (typeof onSend === "function") onSend(route);
    let r;
    try {
      r = await fetchImpl(req.url, { method: req.method, headers: req.headers, body: req.body, redirect: "error", signal: ctl.signal });
    } catch (e) {
      if (timedOut) return await sent(done(notRun(`timed out after ${Math.round(timeoutMs / 1000)}s`)));
      return await sent(done(notRun(scrub(`request failed (${e?.cause?.code || e?.code || e?.name || "network"})`))));
    }
    if (!(r.status >= 200 && r.status < 300)) {
      return await sent(done(notRun(`${route.provider} answered HTTP ${Number(r.status)}${r.status >= 300 && r.status < 400 ? " (redirect refused)" : ""}`)));
    }
    let json;
    try {
      const len = Number(r.headers?.get?.("content-length"));
      if (Number.isFinite(len) && len > MAX_REPLY_BYTES) return await sent(done(notRun("reply too large")));
      const raw = await r.text();
      if (Buffer.byteLength(raw) > MAX_REPLY_BYTES) return await sent(done(notRun("reply too large")));
      json = JSON.parse(raw);
    } catch (e) { return await sent(done(notRun(timedOut ? `timed out after ${Math.round(timeoutMs / 1000)}s` : "reply was not JSON"))); }
    const p = parseResponse(route.provider, json);
    const text = scrub(p.text);
    if (text.trim() === "") {
      if (p.blocked) return await sent(done(notRun(`reply blocked (${p.blocked})`)));
      if (p.finishReason === "MAX_TOKENS") return await sent(done(notRun("token cap reached (reasoning used the budget)")));
      return await sent(done(notRun("empty reply")));
    }
    return await sent(done({ status: "ok", model: route.model, provider: route.provider, route: route.host, text, usage: p.usage, cost_usd: p.cost_usd, finishReason: p.finishReason ?? null, seconds: Math.round(((now() - t0) / 1000) * 10) / 10 }));
  } finally {
    clearTimeout(timer);
  }
}

function usage(msg) {
  process.stderr.write(`${msg}\nusage: node tools/model-call.mjs --plan|--run --model gemini|qwen|grok|provider:model (--prompt TEXT | --prompt-file FILE) [--system TEXT] [--max-tokens N] [--max-usd N] [--provider google|openrouter|dashscope|xai|anthropic] [--out DIR]\n`);
  process.exit(2);
}

async function main(argv) {
  const o = {};
  const valued = ["--model", "--prompt", "--prompt-file", "--system", "--max-tokens", "--max-usd", "--provider", "--out"];
  const modes = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--plan" || a === "--run") modes.push(a.slice(2));
    else if (valued.includes(a)) { if (argv[i + 1] === undefined) usage(`${a} needs a value`); o[a.slice(2)] = argv[++i]; }
    else usage(a.startsWith("--") ? "unknown flag" : "unexpected argument");
  }
  if (modes.length !== 1) usage("give exactly one of --plan or --run");
  if (o.model === undefined) usage("--model is required");
  if (o.prompt !== undefined && o["prompt-file"] !== undefined) usage("give --prompt or --prompt-file, not both");
  let prompt = o.prompt;
  if (o["prompt-file"] !== undefined) { try { prompt = readFileSync(o["prompt-file"], "utf8"); } catch { usage("cannot read the --prompt-file"); } }
  if (typeof prompt !== "string" || prompt.trim() === "") usage("a prompt is required");
  let maxTokens = DEFAULT_MAX_TOKENS, maxUsd = DEFAULT_MAX_USD;
  if (o["max-tokens"] !== undefined) { if (!/^\d+$/.test(o["max-tokens"]) || Number(o["max-tokens"]) <= 0) usage("--max-tokens must be a positive whole number"); maxTokens = Number(o["max-tokens"]); }
  if (o["max-usd"] !== undefined) { if (!/^\d+(\.\d+)?$/.test(o["max-usd"])) usage("--max-usd must be a number of dollars"); maxUsd = Number(o["max-usd"]); }
  const mode = modes[0];
  if (mode === "plan") {
    const route = resolveRoute(o.model, process.env, { provider: o.provider, requireKey: false });
    if (!route.ok) usage(route.reason);
    const est = estimateCost(route, { prompt, system: o.system, maxTokens });
    const lines = [
      `route: ${route.host} (${route.provider})`,
      `model: ${route.model}${route.verified ? "" : " (UNVERIFIED default id, no key has run it yet)"}`,
      `key: ${route.keyEnv} (${route.keySet ? "set" : "not set"})`,
      `tier: ${route.free ? "free" : "paid"}`,
      `max cost: $${est.maxUsd.toFixed(6)} for ${est.inputTokens} input and ${est.outputTokens} output tokens at worst case (cap $${maxUsd}, hard ceiling $${HARD_MAX_USD.toFixed(2)})`,
    ];
    if (maxUsd > HARD_MAX_USD || est.maxUsd > maxUsd) lines.push("a --run with these settings would be REFUSED");
    lines.push(PRIVACY_NOTE, "no network call made");
    process.stdout.write(lines.join("\n") + "\n");
    process.exit(0);
  }
  const r = await callModel({
    alias: o.model, prompt, system: o.system, maxTokens, maxUsd, provider: o.provider, outDir: o.out,
    onSend: () => process.stderr.write(PRIVACY_NOTE + "\n"),
  });
  process.stdout.write(JSON.stringify(r, null, 2) + "\n");
  if (r.status !== "ok") {
    process.stderr.write(`model-call not run: ${r.reason}\n`);
    process.exit(r.exit ?? 1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) await main(process.argv.slice(2));
