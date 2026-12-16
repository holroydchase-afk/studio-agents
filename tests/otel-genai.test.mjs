// Failing-first tests for tools/otel-genai.mjs (LLM observability: OpenTelemetry GenAI spans to Langfuse or any OTLP
// endpoint). No network: fetchImpl is injected. Fake keys are built at runtime. Pinned API (the engineer follows these):
//   buildSpan({traceId?, spanId?, name, provider, model, startMs, endMs, usage:{input,output,total}, costUsd,
//              status:'ok'|'error', errorKind?, promptChars, promptSha, content?:{prompt,response}})
//        -> ExportTraceServiceRequest JSON object: resourceSpans[0].scopeSpans[0].spans[0], attributes as
//           [{key, value:{stringValue|intValue|doubleValue}}], times as unix-nano strings, status.code 2 = error.
//   tracerFromEnv(env, {fetchImpl, now}) -> null | {record(callInfo): Promise<void>}   (callInfo = buildSpan args + {private?})
//   Env: LANGFUSE_PUBLIC_KEY+LANGFUSE_SECRET_KEY (+LANGFUSE_HOST) | OTEL_EXPORTER_OTLP_ENDPOINT (+_HEADERS, wins)
//        TRACE_CONTENT=1 (content opt-in), TRACE_FILE (one JSON line per span appended, O_NOFOLLOW).
//   record never throws or rejects; 3 consecutive export failures open the breaker for the process life.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "otel-genai.mjs");
const load = () => import(pathToFileURL(TOOL).href);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "otelgenai-"));
const fakeKey = (tag) => ["fk", tag, "0123456789abcdef"].join("-");
const PUB = fakeKey("lfpub"), SEC = fakeKey("lfsec");
const LF = { LANGFUSE_PUBLIC_KEY: PUB, LANGFUSE_SECRET_KEY: SEC };
const spy = (impl = async () => new Response("{}", { status: 200 })) => {
  const calls = [];
  const f = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return impl(url, init); };
  f.calls = calls; return f;
};
const header = (c, n) => { const k = Object.keys(c.init.headers ?? {}).find((h) => h.toLowerCase() === n.toLowerCase()); return k === undefined ? undefined : c.init.headers[k]; };
const base = (o = {}) => ({
  name: "chat gemini-x", provider: "google", model: "gemini-x", startMs: 1_700_000_000_000, endMs: 1_700_000_002_500,
  usage: { input: 12, output: 5, total: 17 }, costUsd: 0.0004, status: "ok", promptChars: 20, promptSha: "abcd1234abcd1234", ...o,
});
const spanOf = (req) => req.resourceSpans[0].scopeSpans[0].spans[0];
const attr = (span, key) => { const a = span.attributes.find((x) => x.key === key); if (!a) return undefined; const v = a.value; return v.stringValue ?? (v.intValue !== undefined ? Number(v.intValue) : v.doubleValue); };
const SECRET_PROMPT = "PROMPT-MARKER-zebra-9731", SECRET_REPLY = "REPLY-MARKER-walrus-4417";

// ---------------------------------------------------------------- OT-1 span shape
test("OT-1 buildSpan makes an OTLP ExportTraceServiceRequest with GenAI attributes", async () => {
  const { buildSpan } = await load();
  const req = buildSpan(base());
  const s = spanOf(req);
  assert.equal(s.name, "chat gemini-x");
  assert.match(s.traceId, /^[0-9a-f]{32}$/);
  assert.match(s.spanId, /^[0-9a-f]{16}$/);
  assert.equal(s.startTimeUnixNano, "1700000000000000000");
  assert.equal(s.endTimeUnixNano, "1700000002500000000");
  assert.equal(typeof s.startTimeUnixNano, "string");
  assert.equal(attr(s, "gen_ai.system"), "google");
  assert.equal(attr(s, "gen_ai.request.model"), "gemini-x");
  assert.equal(attr(s, "gen_ai.usage.input_tokens"), 12);
  assert.equal(attr(s, "gen_ai.usage.output_tokens"), 5);
  assert.equal(attr(s, "gen_ai.usage.cost"), 0.0004);
  assert.equal(attr(s, "studio.prompt.chars"), 20);
  assert.equal(attr(s, "studio.prompt.sha256"), "abcd1234abcd1234");
  assert.notEqual(s.status?.code, 2, "ok span is not an error");
});

test("OT-2 given traceId and spanId are kept; two spans without ids get different ids", async () => {
  const { buildSpan } = await load();
  const t = "a".repeat(32), sp = "b".repeat(16);
  const s = spanOf(buildSpan(base({ traceId: t, spanId: sp })));
  assert.equal(s.traceId, t); assert.equal(s.spanId, sp);
  const a = spanOf(buildSpan(base())), b = spanOf(buildSpan(base()));
  assert.notEqual(a.traceId, b.traceId); assert.notEqual(a.spanId, b.spanId);
});

test("OT-3 error status sets status code 2 and the error kind", async () => {
  const { buildSpan } = await load();
  const s = spanOf(buildSpan(base({ status: "error", errorKind: "http_500", usage: { input: null, output: null, total: null }, costUsd: null })));
  assert.equal(s.status.code, 2);
  assert.match(JSON.stringify(s), /http_500/);
});

test("OT-4 buildSpan is metadata only: no prompt or response text unless content is passed", async () => {
  const { buildSpan } = await load();
  const plain = JSON.stringify(buildSpan(base()));
  assert.ok(!plain.includes(SECRET_PROMPT) && !plain.includes(SECRET_REPLY));
  const withC = JSON.stringify(buildSpan(base({ content: { prompt: SECRET_PROMPT, response: SECRET_REPLY } })));
  assert.ok(withC.includes(SECRET_PROMPT) && withC.includes(SECRET_REPLY));
});

test("OT-5 boundaries: zero, null and missing usage and cost do not crash; 0 stays 0", async () => {
  const { buildSpan } = await load();
  const z = spanOf(buildSpan(base({ usage: { input: 0, output: 0, total: 0 }, costUsd: 0, startMs: 0, endMs: 0, promptChars: 0 })));
  assert.equal(attr(z, "gen_ai.usage.input_tokens"), 0);
  assert.equal(attr(z, "gen_ai.usage.cost"), 0);
  assert.equal(z.startTimeUnixNano, "0");
  assert.doesNotThrow(() => buildSpan(base({ usage: { input: null, output: null, total: null }, costUsd: null })));
  assert.doesNotThrow(() => buildSpan(base({ usage: undefined, costUsd: undefined })));
});

// ---------------------------------------------------------------- OT-6 tracerFromEnv selection
test("OT-6 no keys means a null tracer and no fetch; half a Langfuse pair or blank keys also null", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  for (const env of [{}, { LANGFUSE_PUBLIC_KEY: PUB }, { LANGFUSE_SECRET_KEY: SEC }, { LANGFUSE_PUBLIC_KEY: " ", LANGFUSE_SECRET_KEY: "" }, { OTEL_EXPORTER_OTLP_HEADERS: "a=b" }]) {
    assert.equal(tracerFromEnv(env, { fetchImpl: f, now: Date.now }), null, JSON.stringify(Object.keys(env)));
  }
  assert.equal(f.calls.length, 0);
});

test("OT-7 Langfuse: default host, Basic auth, JSON, redirect error, abort signal", async () => {
  const { tracerFromEnv, buildSpan } = await load();
  const f = spy();
  const t = tracerFromEnv(LF, { fetchImpl: f, now: Date.now });
  assert.ok(t && typeof t.record === "function");
  await t.record(base());
  assert.equal(f.calls.length, 1);
  const c = f.calls[0];
  assert.equal(c.url, "https://us.cloud.langfuse.com/api/public/otel/v1/traces");
  assert.equal(c.init.method, "POST");
  assert.equal(header(c, "authorization"), "Basic " + Buffer.from(`${PUB}:${SEC}`).toString("base64"));
  assert.match(header(c, "content-type"), /^application\/json/);
  assert.equal(c.init.redirect, "error");
  assert.ok(c.init.signal, "a timeout signal is attached");
  const body = JSON.parse(c.init.body);
  assert.equal(spanOf(body).name, "chat gemini-x");
  assert.deepEqual(Object.keys(body), Object.keys(buildSpan(base())));
});

test("OT-8 LANGFUSE_HOST overrides the default, trailing slash tolerated", async () => {
  const { tracerFromEnv } = await load();
  for (const host of ["https://lf.example.test", "https://lf.example.test/"]) {
    const f = spy();
    await tracerFromEnv({ ...LF, LANGFUSE_HOST: host }, { fetchImpl: f, now: Date.now }).record(base());
    assert.equal(f.calls[0].url, "https://lf.example.test/api/public/otel/v1/traces", host);
  }
});

test("OT-8b LANGFUSE_BASE_URL is the preferred name, LANGFUSE_HOST the fallback", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  await tracerFromEnv({ ...LF, LANGFUSE_BASE_URL: "https://base.example.test", LANGFUSE_HOST: "https://host.example.test" }, { fetchImpl: f, now: Date.now }).record(base());
  assert.equal(f.calls[0].url, "https://base.example.test/api/public/otel/v1/traces");
  const g = spy();
  await tracerFromEnv({ ...LF, LANGFUSE_BASE_URL: "  ", LANGFUSE_HOST: "https://host.example.test" }, { fetchImpl: g, now: Date.now }).record(base());
  assert.equal(g.calls[0].url, "https://host.example.test/api/public/otel/v1/traces");
  const h = spy();
  await tracerFromEnv({ ...LF, LANGFUSE_BASE_URL: "https://base.example.test/" }, { fetchImpl: h, now: Date.now }).record(base());
  assert.equal(h.calls[0].url, "https://base.example.test/api/public/otel/v1/traces");
});

test("OT-9 generic OTLP endpoint wins over Langfuse, uses /v1/traces and its own headers, no Langfuse Basic auth", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  const tok = fakeKey("otlp");
  const env = { ...LF, STUDIO_TRACE: "1", OTEL_EXPORTER_OTLP_ENDPOINT: "https://phoenix.example.test:4318", OTEL_EXPORTER_OTLP_HEADERS: `x-api-key=${tok},x-team=studio` };
  await tracerFromEnv(env, { fetchImpl: f, now: Date.now }).record(base());
  const c = f.calls[0];
  assert.equal(c.url, "https://phoenix.example.test:4318/v1/traces");
  assert.equal(header(c, "x-api-key"), tok);
  assert.equal(header(c, "x-team"), "studio");
  assert.ok(!JSON.stringify(c.init.headers).includes(Buffer.from(`${PUB}:${SEC}`).toString("base64")));
  assert.match(header(c, "content-type"), /^application\/json/);
});

test("OT-10 generic endpoint alone (no headers) is enough for a tracer", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  const t = tracerFromEnv({ STUDIO_TRACE: "1", OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.example.test" }, { fetchImpl: f, now: Date.now });
  assert.ok(t);
  await t.record(base());
  assert.equal(f.calls[0].url, "https://otel.example.test/v1/traces");
});

// ---------------------------------------------------------------- OT-11 content gating
test("OT-11 content exported only with TRACE_CONTENT=1 and a non-private call", async () => {
  const { tracerFromEnv } = await load();
  const content = { prompt: SECRET_PROMPT, response: SECRET_REPLY };
  const run = async (extraEnv, info) => {
    const f = spy();
    await tracerFromEnv({ ...LF, ...extraEnv }, { fetchImpl: f, now: Date.now }).record({ ...base(), content, ...info });
    return f.calls[0].init.body;
  };
  const has = (b) => b.includes(SECRET_PROMPT) || b.includes(SECRET_REPLY);
  assert.equal(has(await run({}, {})), false, "default is metadata only");
  assert.equal(has(await run({ TRACE_CONTENT: "0" }, {})), false);
  assert.equal(has(await run({ TRACE_CONTENT: "true" }, {})), false, "only the exact value 1 opts in");
  assert.equal(has(await run({ TRACE_CONTENT: "1" }, {})), true, "opt-in exports");
  assert.equal(has(await run({ TRACE_CONTENT: "1" }, { private: true })), false, "private beats opt-in");
});

// ---------------------------------------------------------------- OT-12 failure handling
test("OT-12 export failures never throw or reject: network error, HTTP 500, hang until timeout", async () => {
  const { tracerFromEnv } = await load();
  const mk = (impl) => tracerFromEnv(LF, { fetchImpl: spy(impl), now: Date.now });
  await assert.doesNotReject(mk(async () => { throw new Error("boom " + SEC); }).record(base()));
  await assert.doesNotReject(mk(async () => new Response("no", { status: 500 })).record(base()));
  await assert.doesNotReject(mk(() => { throw new Error("sync throw"); }).record(base()));
  await assert.doesNotReject(mk(async () => new Response("", { status: 302, headers: { location: "https://evil.example.test" } })).record(base()));
  assert.doesNotThrow(() => mk(async () => { throw 1; }).record(base()).catch(() => {}));
});

test("OT-13 a hung export is cut off at about 3 seconds", { timeout: 10_000 }, async () => {
  const { tracerFromEnv } = await load();
  let sawSignal = false;
  const f = (url, init) => new Promise((_, rej) => { sawSignal = !!init.signal; init.signal?.addEventListener("abort", () => rej(new Error("aborted"))); });
  const t0 = Date.now();
  await tracerFromEnv(LF, { fetchImpl: f, now: Date.now }).record(base());
  const took = Date.now() - t0;
  assert.ok(sawSignal);
  assert.ok(took >= 2500 && took < 5000, `timeout was ${took}ms`);
});

test("OT-14 circuit breaker: after 3 consecutive failures no further fetch; a success resets the count", async () => {
  const { tracerFromEnv } = await load();
  const f = spy(async () => new Response("no", { status: 503 }));
  const t = tracerFromEnv(LF, { fetchImpl: f, now: Date.now });
  for (let i = 0; i < 6; i++) await t.record(base());
  assert.equal(f.calls.length, 3, "stops after the third failure");
  // a fresh tracer shows the breaker is per process-life tracer state, and success resets the streak
  let n = 0;
  const g = spy(async () => (++n === 3 ? new Response("{}", { status: 200 }) : new Response("no", { status: 500 })));
  const t2 = tracerFromEnv(LF, { fetchImpl: g, now: Date.now });
  for (let i = 0; i < 5; i++) await t2.record(base()); // F F ok F F: never 3 in a row
  assert.equal(g.calls.length, 5);
  await t2.record(base()); // F -> third in a row now
  await t2.record(base());
  assert.equal(g.calls.length, 6, "open after a new streak of 3");
});

test("OT-14b a thrown fetch counts as a failure for the breaker", async () => {
  const { tracerFromEnv } = await load();
  const f = spy(async () => { throw new Error("down"); });
  const t = tracerFromEnv(LF, { fetchImpl: f, now: Date.now });
  for (let i = 0; i < 5; i++) await t.record(base());
  assert.equal(f.calls.length, 3);
});

// ---------------------------------------------------------------- OT-15 trace file
test("OT-15 TRACE_FILE appends one JSON line per span, also while the exporter is failing or the breaker is open", async () => {
  const { tracerFromEnv } = await load();
  const dir = tmp(), file = path.join(dir, "trace.jsonl");
  const f = spy(async () => new Response("no", { status: 500 }));
  const t = tracerFromEnv({ ...LF, TRACE_FILE: file }, { fetchImpl: f, now: Date.now });
  for (let i = 0; i < 5; i++) await t.record(base({ name: "chat n" + i }));
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(lines.length, 5);
  assert.equal(spanOf(lines[4]).name, "chat n4");
  assert.equal(f.calls.length, 3);
});

test("OT-15b TRACE_FILE alone (no keys, no endpoint) is a local-only tracer: lines are written, nothing is ever fetched", async () => {
  const { tracerFromEnv } = await load();
  const dir = tmp(), file = path.join(dir, "trace.jsonl");
  const f = spy();
  const t = tracerFromEnv({ TRACE_FILE: file }, { fetchImpl: f, now: Date.now });
  assert.ok(t, "a tracer exists");
  await t.record(base({ name: "chat local" }));
  await t.record(base({ name: "chat local 2", private: true }));
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(spanOf(lines[0]).name, "chat local");
  assert.equal(f.calls.length, 0);
  assert.equal(tracerFromEnv({ TRACE_FILE: "  " }, { fetchImpl: f, now: Date.now }), null);
});

test("OT-15c a generic OTLP endpoint without STUDIO_TRACE plus TRACE_FILE is still local-only", async () => {
  const { tracerFromEnv } = await load();
  const dir = tmp(), file = path.join(dir, "trace.jsonl");
  const f = spy();
  await tracerFromEnv({ OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.example.test", TRACE_FILE: file }, { fetchImpl: f, now: Date.now }).record(base());
  assert.equal(fs.readFileSync(file, "utf8").split("\n").filter(Boolean).length, 1);
  assert.equal(f.calls.length, 0);
});

test("OT-16 TRACE_FILE refuses to write through a symlink and still does not throw", async () => {
  const { tracerFromEnv } = await load();
  const dir = tmp(), target = path.join(dir, "victim.txt"), link = path.join(dir, "trace.jsonl");
  fs.writeFileSync(target, "keep\n");
  fs.symlinkSync(target, link);
  await assert.doesNotReject(tracerFromEnv({ ...LF, TRACE_FILE: link }, { fetchImpl: spy(), now: Date.now }).record(base()));
  assert.equal(fs.readFileSync(target, "utf8"), "keep\n");
});

test("OT-17 TRACE_FILE in an unwritable place does not throw; no TRACE_FILE writes no file", async () => {
  const { tracerFromEnv } = await load();
  await assert.doesNotReject(tracerFromEnv({ ...LF, TRACE_FILE: "/proc/nope/trace.jsonl" }, { fetchImpl: spy(), now: Date.now }).record(base()));
  const dir = tmp();
  await tracerFromEnv(LF, { fetchImpl: spy(), now: Date.now }).record(base());
  assert.deepEqual(fs.readdirSync(dir), []);
});

test("OT-18 trace file lines obey the same content gate", async () => {
  const { tracerFromEnv } = await load();
  const dir = tmp(), file = path.join(dir, "t.jsonl");
  const t = tracerFromEnv({ ...LF, TRACE_FILE: file }, { fetchImpl: spy(), now: Date.now });
  await t.record({ ...base(), content: { prompt: SECRET_PROMPT, response: SECRET_REPLY } });
  assert.ok(!fs.readFileSync(file, "utf8").includes(SECRET_PROMPT));
});

// ---------------------------------------------------------------- OT-19 secrets
test("OT-19 Langfuse keys never appear in the span body or the trace file, even if a caller passes them in error text", async () => {
  const { tracerFromEnv, buildSpan } = await load();
  const dir = tmp(), file = path.join(dir, "t.jsonl");
  const f = spy();
  const t = tracerFromEnv({ ...LF, TRACE_FILE: file }, { fetchImpl: f, now: Date.now });
  await t.record(base({ status: "error", errorKind: `request failed ${SEC} ${PUB}` }));
  const body = f.calls[0].init.body;
  for (const k of [PUB, SEC, Buffer.from(`${PUB}:${SEC}`).toString("base64")]) {
    assert.ok(!body.includes(k), "body");
    assert.ok(!fs.readFileSync(file, "utf8").includes(k), "file");
  }
  assert.ok(buildSpan(base()), "sanity");
});

test("OT-20 tools/otel-genai.mjs imports only node: modules and never prints", async () => {
  assert.ok(fs.existsSync(TOOL), "tools/otel-genai.mjs exists");
  const src = fs.readFileSync(TOOL, "utf8");
  const specs = [...src.matchAll(/(?:from\s+|import\s*\(\s*)["']([^"']+)["']/g)].map((m) => m[1]);
  for (const s of specs) assert.ok(s.startsWith("node:"), s);
  assert.ok(!/console\.(log|error|warn)|process\.std(out|err)/.test(src), "a tracer is silent");
});

// ---------------------------------------------------------------- privacy-security review (OT-S1..S4)
const OTLP = (endpoint, extra = {}) => ({ STUDIO_TRACE: "1", OTEL_EXPORTER_OTLP_ENDPOINT: endpoint, ...extra });
const LFH = (host) => ({ ...LF, LANGFUSE_HOST: host });

test("OT-S1 endpoint scheme and host: https anywhere; http only for localhost, 127.0.0.1 and ::1", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  const good = [["https://otel.example.test", "https://otel.example.test/v1/traces"], ["http://localhost:4318", "http://localhost:4318/v1/traces"],
    ["http://127.0.0.1:4318", "http://127.0.0.1:4318/v1/traces"], ["http://[::1]:4318", "http://[::1]:4318/v1/traces"]];
  for (const [base_, want] of good) {
    const g = spy();
    const t = tracerFromEnv(OTLP(base_), { fetchImpl: g, now: Date.now });
    assert.ok(t, base_);
    await t.record(base());
    assert.equal(g.calls[0].url, want, base_);
  }
  const bad = ["http://otel.example.test", "http://localhost.example.test", "http://127.0.0.1.example.test", "ftp://otel.example.test", "file:///etc/passwd", "not a url"];
  for (const b of bad) assert.equal(tracerFromEnv(OTLP(b), { fetchImpl: f, now: Date.now }), null, "otlp " + b);
  for (const b of ["http://lf.example.test", "ftp://lf.example.test"]) assert.equal(tracerFromEnv(LFH(b), { fetchImpl: f, now: Date.now }), null, "langfuse " + b);
  assert.equal(f.calls.length, 0);
});

test("OT-S1 link-local and metadata hosts are refused, even over https, in the OTLP and Langfuse hosts", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  const bad = ["http://169.254.169.254", "https://169.254.169.254", "https://169.254.169.254/latest/meta-data", "http://169.254.0.1:8080",
    "https://2852039166", "https://[fe80::1]", "http://[::ffff:169.254.169.254]"];
  for (const b of bad) {
    assert.equal(tracerFromEnv(OTLP(b), { fetchImpl: f, now: Date.now }), null, "otlp " + b);
    assert.equal(tracerFromEnv(LFH(b), { fetchImpl: f, now: Date.now }), null, "langfuse " + b);
  }
  assert.equal(f.calls.length, 0);
});

test("OT-S1 userinfo in an endpoint is refused (no credentials in the URL, no host confusion)", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  for (const b of [`https://user:${fakeKey("pw")}@otel.example.test`, "https://user@otel.example.test", "https://localhost@evil.example.test", "http://localhost:80@evil.example.test"]) {
    assert.equal(tracerFromEnv(OTLP(b), { fetchImpl: f, now: Date.now }), null, "otlp " + b);
    assert.equal(tracerFromEnv(LFH(b), { fetchImpl: f, now: Date.now }), null, "langfuse " + b);
  }
  assert.equal(f.calls.length, 0);
});

test("OT-S1 a rejected OTLP endpoint does not silently fall back to Langfuse keys (tracer is null)", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  assert.equal(tracerFromEnv({ ...LF, ...OTLP("http://otel.example.test") }, { fetchImpl: f, now: Date.now }), null);
  assert.equal(f.calls.length, 0);
});

test("OT-S2 a generic OTLP endpoint alone does not enable tracing; STUDIO_TRACE=1 does; Langfuse keys alone still do", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  const ep = { OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.example.test", OTEL_EXPORTER_OTLP_HEADERS: `x-api-key=${fakeKey("otlp")}` };
  for (const v of [undefined, "", "0", "true", "yes", " "]) {
    const env = v === undefined ? ep : { ...ep, STUDIO_TRACE: v };
    assert.equal(tracerFromEnv(env, { fetchImpl: f, now: Date.now }), null, `STUDIO_TRACE=${JSON.stringify(v)}`);
  }
  assert.equal(f.calls.length, 0, "no export from an ambient endpoint");
  const on = tracerFromEnv({ ...ep, STUDIO_TRACE: "1" }, { fetchImpl: f, now: Date.now });
  assert.ok(on);
  await on.record(base());
  assert.equal(f.calls[0].url, "https://otel.example.test/v1/traces");
  const g = spy();
  const lf = tracerFromEnv(LF, { fetchImpl: g, now: Date.now });
  assert.ok(lf, "Langfuse keys alone are an explicit opt-in");
  await lf.record(base());
  assert.equal(g.calls.length, 1);
});

test("OT-S2 an ambient OTLP endpoint without STUDIO_TRACE is ignored, not used instead of Langfuse keys", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  const t = tracerFromEnv({ ...LF, OTEL_EXPORTER_OTLP_ENDPOINT: "https://ambient.example.test" }, { fetchImpl: f, now: Date.now });
  assert.ok(t);
  await t.record(base());
  assert.equal(f.calls.length, 1);
  assert.match(f.calls[0].url, /langfuse\.com\/api\/public\/otel\/v1\/traces$/);
  assert.ok(!f.calls[0].url.includes("ambient.example.test"));
});

test("OT-S3 private:true drops studio.prompt.sha256 and studio.prompt.chars from the exported span and the trace file", async () => {
  const { tracerFromEnv } = await load();
  const dir = tmp(), file = path.join(dir, "t.jsonl");
  const f = spy();
  const t = tracerFromEnv({ ...LF, TRACE_FILE: file }, { fetchImpl: f, now: Date.now });
  await t.record({ ...base({ promptSha: "feedfacefeedface", promptChars: 777 }), private: true });
  const sent = spanOf(JSON.parse(f.calls[0].init.body));
  const filed = spanOf(JSON.parse(fs.readFileSync(file, "utf8").trim()));
  for (const s of [sent, filed]) {
    assert.equal(attr(s, "studio.prompt.sha256"), undefined);
    assert.equal(attr(s, "studio.prompt.chars"), undefined);
  }
  assert.ok(!f.calls[0].init.body.includes("feedfacefeedface"));
  assert.ok(!fs.readFileSync(file, "utf8").includes("feedfacefeedface"));
  assert.equal(attr(sent, "gen_ai.usage.input_tokens"), 12, "other metadata stays");
});

test("OT-S3 a non-private call keeps the hash and length (both directions)", async () => {
  const { tracerFromEnv } = await load();
  const f = spy();
  await tracerFromEnv(LF, { fetchImpl: f, now: Date.now }).record({ ...base({ promptSha: "feedfacefeedface", promptChars: 777 }), private: false });
  const s = spanOf(JSON.parse(f.calls[0].init.body));
  assert.equal(attr(s, "studio.prompt.sha256"), "feedfacefeedface");
  assert.equal(attr(s, "studio.prompt.chars"), 777);
});
