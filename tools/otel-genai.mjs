// otel-genai: one OpenTelemetry GenAI span per model call, sent as OTLP/HTTP JSON to Langfuse or any OTLP endpoint
// (SPEC-MODEL-CALL, "Tracing"; tests OT-1..20). Pure Node, only node: imports, silent: it never prints.
// Metadata only by default (names, token counts, cost, prompt length and hash). Prompt and reply text leave only with
// TRACE_CONTENT=1 and never for a private call (which also drops the prompt hash and length). OTLP needs STUDIO_TRACE=1. record() never throws or rejects; 3 failed exports in a row open a
// breaker for the life of the tracer. TRACE_FILE (optional) gets one JSON line per span, written without following symlinks.
import { appendFileSync, constants as fsc } from "node:fs";
import { randomBytes } from "node:crypto";

export const EXPORT_TIMEOUT_MS = 3000;
export const BREAKER_LIMIT = 3;
const LANGFUSE_DEFAULT_HOST = "https://us.cloud.langfuse.com";
const MIN_SECRET_LEN = 8;

const str = (key, v) => ({ key, value: { stringValue: String(v) } });
const int = (key, v) => ({ key, value: { intValue: String(Math.trunc(v)) } });
const dbl = (key, v) => ({ key, value: { doubleValue: v } });
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const nano = (ms) => (BigInt(Math.max(0, Math.round(isNum(ms) ? ms : 0))) * 1_000_000n).toString();
const hex = (n) => randomBytes(n).toString("hex");
const validHex = (v, len) => typeof v === "string" && v.length === len && /^[0-9a-f]+$/.test(v);

export function buildSpan(info = {}) {
  const { traceId, spanId, name, provider, model, startMs, endMs, usage, costUsd, status, errorKind, promptChars, promptSha, content } = info;
  const attributes = [str("gen_ai.operation.name", "chat")];
  if (provider !== undefined && provider !== null) attributes.push(str("gen_ai.system", provider));
  if (model !== undefined && model !== null) attributes.push(str("gen_ai.request.model", model));
  if (isNum(usage?.input)) attributes.push(int("gen_ai.usage.input_tokens", usage.input));
  if (isNum(usage?.output)) attributes.push(int("gen_ai.usage.output_tokens", usage.output));
  if (isNum(usage?.total)) attributes.push(int("llm.usage.total_tokens", usage.total));
  if (isNum(costUsd)) attributes.push(dbl("gen_ai.usage.cost", costUsd));
  if (isNum(promptChars)) attributes.push(int("studio.prompt.chars", promptChars));
  if (promptSha !== undefined && promptSha !== null) attributes.push(str("studio.prompt.sha256", promptSha));
  if (content && typeof content === "object") {
    if (typeof content.prompt === "string") attributes.push(str("gen_ai.prompt", content.prompt));
    if (typeof content.response === "string") attributes.push(str("gen_ai.completion", content.response));
  }
  const failed = status === "error";
  if (failed && errorKind !== undefined && errorKind !== null) attributes.push(str("error.type", errorKind));
  const span = {
    traceId: validHex(traceId, 32) ? traceId : hex(16),
    spanId: validHex(spanId, 16) ? spanId : hex(8),
    name: String(name ?? "chat"),
    kind: 3,
    startTimeUnixNano: nano(startMs),
    endTimeUnixNano: nano(endMs),
    attributes,
    status: failed ? { code: 2, message: String(errorKind ?? "error") } : { code: 1 },
  };
  return {
    resourceSpans: [{
      resource: { attributes: [str("service.name", "studio-agents")] },
      scopeSpans: [{ scope: { name: "studio-agents.model-call" }, spans: [span] }],
    }],
  };
}

const clean = (v) => String(v ?? "").trim();

function parseHeaders(raw) {
  const out = {};
  for (const part of clean(raw).split(",")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const k = part.slice(0, i).trim();
    let v = part.slice(i + 1).trim();
    try { v = decodeURIComponent(v); } catch { /* keep as is */ }
    if (k) out[k] = v;
  }
  return out;
}

// OT-S1: https anywhere, plain http only to loopback; no userinfo; no link-local, metadata or v4-mapped hosts.
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const BLOCKED_HOST = /^(169\.254\.|\[fe[89ab][0-9a-f]?:|\[::ffff:)/i;
function endpointFor(base, path) {
  try {
    const u = new URL(base);
    if (u.username || u.password || BLOCKED_HOST.test(u.hostname)) return null;
    if (u.protocol === "http:" ? !LOOPBACK.has(u.hostname) : u.protocol !== "https:") return null;
    return u.origin + u.pathname.replace(/\/+$/, "") + path;
  } catch { return null; }
}

// Every secret a tracer knows about, for scrubbing span bodies. Longest first so a combined value goes before its parts.
export function tracingSecrets(env = {}) {
  const found = [];
  const pub = clean(env.LANGFUSE_PUBLIC_KEY), sec = clean(env.LANGFUSE_SECRET_KEY);
  if (pub && sec) found.push(Buffer.from(`${pub}:${sec}`).toString("base64"));
  found.push(pub, sec, ...Object.values(parseHeaders(env.OTEL_EXPORTER_OTLP_HEADERS)));
  return [...new Set(found.filter((s) => s.length >= MIN_SECRET_LEN))].sort((a, b) => b.length - a.length);
}

export function tracerFromEnv(env = {}, { fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  void now;
  let url, headers;
  const otlp = clean(env.OTEL_EXPORTER_OTLP_ENDPOINT);
  // OT-S2: a generic OTLP endpoint is often ambient, so it is used only with STUDIO_TRACE=1 (Langfuse keys are their own opt-in).
  if (otlp && env.STUDIO_TRACE === "1") {
    url = endpointFor(otlp, "/v1/traces");
    headers = parseHeaders(env.OTEL_EXPORTER_OTLP_HEADERS);
  } else {
    const pub = clean(env.LANGFUSE_PUBLIC_KEY), sec = clean(env.LANGFUSE_SECRET_KEY);
    if (pub && sec) url = endpointFor(clean(env.LANGFUSE_BASE_URL) || clean(env.LANGFUSE_HOST) || LANGFUSE_DEFAULT_HOST, "/api/public/otel/v1/traces");
    if (pub && sec) headers = { Authorization: "Basic " + Buffer.from(`${pub}:${sec}`).toString("base64") };
  }
  const traceFile = clean(env.TRACE_FILE);
  // No usable exporter is fine when a TRACE_FILE is set: local-only tracing, no account and no network.
  if (!url && !traceFile) return null;
  const secrets = tracingSecrets(env);
  const scrub = (s) => secrets.reduce((acc, k) => acc.split(k).join("[key]"), s);
  const contentOn = clean(env.TRACE_CONTENT) === "1" || env.TRACE_CONTENT === "1";
  let streak = 0;

  const writeLine = (line) => {
    try { appendFileSync(traceFile, line + "\n", { flag: fsc.O_WRONLY | fsc.O_CREAT | fsc.O_APPEND | (fsc.O_NOFOLLOW ?? 0), mode: 0o600 }); } catch { /* a trace file is best effort */ }
  };

  const send = async (body) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), EXPORT_TIMEOUT_MS);
    try {
      const r = await fetchImpl(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body, redirect: "error", signal: ctl.signal });
      return r && r.status >= 200 && r.status < 300;
    } catch { return false; } finally { clearTimeout(timer); }
  };

  return {
    async record(callInfo = {}) {
      try {
        const { private: isPrivate, content, ...rest } = callInfo ?? {};
        if (isPrivate === true) { delete rest.promptSha; delete rest.promptChars; } // OT-S3: a private prompt leaves no fingerprint
        const withContent = contentOn && isPrivate !== true && content ? { ...rest, content } : rest;
        const body = scrub(JSON.stringify(buildSpan(withContent)));
        if (traceFile) writeLine(body);
        if (!url || streak >= BREAKER_LIMIT) return;
        const ok = await send(body);
        streak = ok ? 0 : streak + 1;
      } catch { /* record never throws */ }
    },
  };
}
