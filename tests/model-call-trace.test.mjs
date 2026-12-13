// Failing-first tests for tracing inside tools/model-call.mjs callModel (LLM observability). No network: fetchImpl is
// injected and routes by URL (provider host vs trace endpoint). Fake keys are built at runtime.
// Pinned: callModel({..., tracer?, private?}) records one span after a call that was sent (ok or not-run-after-send);
// the tracer is opts.tracer, else tracerFromEnv(env, {fetchImpl, now}); callModel awaits record(); a refusal before any
// send records nothing; the result object and its `seconds` are identical with tracing on or off.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = () => import(pathToFileURL(path.join(ROOT, "tools", "model-call.mjs")).href);
const fakeKey = (tag) => ["fk", tag, "0123456789abcdef"].join("-");
const GEM = fakeKey("gem"), PUB = fakeKey("lfpub"), SEC = fakeKey("lfsec");
const PROV = { GEMINI_API_KEY: GEM };
const LF = { LANGFUSE_PUBLIC_KEY: PUB, LANGFUSE_SECRET_KEY: SEC };
const PROMPT = "PROMPT-MARKER-zebra-9731", REPLY = "REPLY-MARKER-walrus-4417";
const isTrace = (u) => /\/v1\/traces$/.test(u);
const googleOk = (text = REPLY) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 5, totalTokenCount: 17 } }), { status: 200 });
const routed = (provider = async () => googleOk(), trace = async () => new Response("{}", { status: 200 })) => {
  const calls = [];
  const f = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return isTrace(String(url)) ? trace(url, init) : provider(url, init); };
  f.calls = calls; f.traces = () => calls.filter((c) => isTrace(c.url)); f.provider = () => calls.filter((c) => !isTrace(c.url));
  return f;
};
const ticker = () => { let t = 1000; return () => (t += 500); };
const span = (c) => { const b = JSON.parse(c.init.body); return b.resourceSpans[0].scopeSpans[0].spans[0]; };
const attr = (s, k) => { const a = s.attributes.find((x) => x.key === k); if (!a) return undefined; const v = a.value; return v.stringValue ?? (v.intValue !== undefined ? Number(v.intValue) : v.doubleValue); };
const call = (over = {}) => ({ alias: "gemini", prompt: PROMPT, now: ticker(), ...over });

test("MT-1 no tracing keys: zero extra fetch calls and the result is what it is today", async () => {
  const { callModel } = await load();
  const f = routed();
  const r = await callModel(call({ env: PROV, fetchImpl: f }));
  assert.equal(r.status, "ok");
  assert.equal(f.calls.length, 1);
  assert.equal(f.traces().length, 0);
  assert.deepEqual(Object.keys(r).sort(), ["cost_usd", "model", "provider", "route", "seconds", "status", "text", "usage"]);
});

test("MT-2 tracing on or off gives a deep-equal result, same seconds, same provider request", async () => {
  const { callModel } = await load();
  const off = routed(), on = routed(), inj = routed();
  const rOff = await callModel(call({ env: PROV, fetchImpl: off }));
  const rOn = await callModel(call({ env: { ...PROV, ...LF }, fetchImpl: on }));
  const rInj = await callModel(call({ env: PROV, fetchImpl: inj, tracer: { record: async () => {} } }));
  assert.deepEqual(rOn, rOff);
  assert.deepEqual(rInj, rOff);
  assert.equal(on.provider().length, 1);
  assert.equal(on.provider()[0].init.body, off.provider()[0].init.body);
  assert.deepEqual(on.provider()[0].init.headers, off.provider()[0].init.headers);
});

test("MT-3 an ok call records one span with GenAI attributes, awaited before callModel returns", async () => {
  const { callModel } = await load();
  const f = routed();
  const r = await callModel(call({ env: { ...PROV, ...LF }, fetchImpl: f }));
  assert.equal(f.traces().length, 1);
  assert.equal(f.traces()[0].url, "https://cloud.langfuse.com/api/public/otel/v1/traces");
  const s = span(f.traces()[0]);
  assert.equal(s.name, `chat ${r.model}`);
  assert.equal(attr(s, "gen_ai.system"), "google");
  assert.equal(attr(s, "gen_ai.request.model"), r.model);
  assert.equal(attr(s, "gen_ai.usage.input_tokens"), 12);
  assert.equal(attr(s, "gen_ai.usage.output_tokens"), 5);
  assert.equal(attr(s, "studio.prompt.chars"), PROMPT.length);
  assert.match(attr(s, "studio.prompt.sha256"), /^[0-9a-f]{16,64}$/);
  assert.notEqual(s.status?.code, 2);
});

test("MT-4 an injected tracer receives the call info and wins over env keys", async () => {
  const { callModel } = await load();
  const got = [];
  const f = routed();
  await callModel(call({ env: { ...PROV, ...LF }, fetchImpl: f, tracer: { record: async (i) => { got.push(i); } } }));
  assert.equal(f.traces().length, 0, "env tracer not used when one is injected");
  assert.equal(got.length, 1);
  assert.equal(got[0].provider, "google");
  assert.equal(got[0].status, "ok");
  assert.equal(got[0].promptChars, PROMPT.length);
  assert.deepEqual(got[0].usage, { input: 12, output: 5, total: 17 });
  assert.ok(got[0].endMs >= got[0].startMs);
});

test("MT-5 a failed call (HTTP 500, thrown network error, empty reply) records an error span and keeps the same result", async () => {
  const { callModel } = await load();
  const cases = [
    async () => new Response("upstream " + GEM, { status: 500 }),
    async () => { throw new Error("socket " + GEM); },
    async () => googleOk(""),
  ];
  for (const provider of cases) {
    const off = routed(provider), on = routed(provider);
    const rOff = await callModel(call({ env: PROV, fetchImpl: off }));
    const rOn = await callModel(call({ env: { ...PROV, ...LF }, fetchImpl: on }));
    assert.equal(rOn.status, "not-run");
    assert.deepEqual(rOn, rOff);
    assert.equal(on.traces().length, 1);
    const s = span(on.traces()[0]);
    assert.equal(s.status.code, 2);
  }
});

test("MT-6 refusals before any send (empty prompt, over cap, key missing, bad alias) record no span", async () => {
  const { callModel } = await load();
  const tracer = (hits) => ({ record: async (i) => { hits.push(i); } });
  const cases = [
    call({ prompt: "  ", env: PROV }),
    call({ maxUsd: 0.5001, env: PROV }),
    call({ env: {} }),
    call({ alias: "gpt", env: PROV }),
    call({ alias: "qwen", env: PROV, maxUsd: 0 }),
  ];
  for (const c of cases) {
    const hits = [], f = routed();
    const r = await callModel({ ...c, fetchImpl: f, tracer: tracer(hits) });
    assert.equal(r.status, "not-run");
    assert.equal(hits.length, 0, JSON.stringify(r.reason));
    assert.equal(f.calls.length, 0);
  }
});

test("MT-7 metadata only by default: prompt and reply text never reach the trace endpoint", async () => {
  const { callModel } = await load();
  const f = routed();
  await callModel(call({ env: { ...PROV, ...LF }, fetchImpl: f, system: "SYSTEM-MARKER-otter" }));
  const body = f.traces()[0].init.body;
  for (const m of [PROMPT, REPLY, "SYSTEM-MARKER-otter"]) assert.ok(!body.includes(m), m);
});

test("MT-8 TRACE_CONTENT=1 exports prompt and reply; private:true withholds them", async () => {
  const { callModel } = await load();
  const f1 = routed();
  await callModel(call({ env: { ...PROV, ...LF, TRACE_CONTENT: "1" }, fetchImpl: f1 }));
  const b1 = f1.traces()[0].init.body;
  assert.ok(b1.includes(PROMPT) && b1.includes(REPLY));
  const f2 = routed();
  await callModel(call({ env: { ...PROV, ...LF, TRACE_CONTENT: "1" }, fetchImpl: f2, private: true }));
  const b2 = f2.traces()[0].init.body;
  assert.ok(!b2.includes(PROMPT) && !b2.includes(REPLY));
  assert.equal(f2.traces().length, 1, "private still traces metadata");
});

test("MT-9 no API key (provider or Langfuse) in any span payload, even from error text", async () => {
  const { callModel } = await load();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mctrace-")), file = path.join(dir, "t.jsonl");
  const env = { ...PROV, ...LF, TRACE_FILE: file, TRACE_CONTENT: "1" };
  const provs = [
    async () => { throw new Error(`fail ${GEM} ${PUB} ${SEC}`); },
    async () => new Response(`bad ${GEM} ${SEC}`, { status: 500 }),
    async () => googleOk(`echo ${GEM} ${SEC}`),
  ];
  const secrets = [GEM, PUB, SEC, Buffer.from(`${PUB}:${SEC}`).toString("base64")];
  for (const p of provs) {
    const f = routed(p);
    await callModel(call({ env, fetchImpl: f, prompt: `${PROMPT} ${GEM}` }));
    for (const c of f.traces()) for (const k of secrets) assert.ok(!c.init.body.includes(k), "trace body");
  }
  const written = fs.readFileSync(file, "utf8");
  for (const k of secrets) assert.ok(!written.includes(k), "trace file");
});

test("MT-10 a tracer that throws, rejects or hangs-then-fails never changes the result", async () => {
  const { callModel } = await load();
  const ref = await callModel(call({ env: PROV, fetchImpl: routed() }));
  for (const rec of [() => { throw new Error("x"); }, async () => { throw new Error("y"); }]) {
    const r = await callModel(call({ env: PROV, fetchImpl: routed(), tracer: { record: rec } }));
    assert.deepEqual(r, ref);
  }
  const f = routed(undefined, async () => { throw new Error("collector down"); });
  assert.deepEqual(await callModel(call({ env: { ...PROV, ...LF }, fetchImpl: f })), ref);
});

test("MT-11 dead collector: the breaker caps trace fetches across calls sharing one env tracer", async () => {
  const { callModel } = await load();
  const { tracerFromEnv } = await import(pathToFileURL(path.join(ROOT, "tools", "otel-genai.mjs")).href);
  const f = routed(undefined, async () => new Response("no", { status: 500 }));
  const tracer = tracerFromEnv({ ...PROV, ...LF }, { fetchImpl: f, now: Date.now });
  for (let i = 0; i < 5; i++) await callModel(call({ env: PROV, fetchImpl: f, tracer }));
  assert.equal(f.traces().length, 3);
  assert.equal(f.provider().length, 5, "model calls are unaffected");
});

test("MT-12 outDir record and exit-relevant fields are unchanged by tracing", async () => {
  const { callModel } = await load();
  const d1 = fs.mkdtempSync(path.join(os.tmpdir(), "mct1-")), d2 = fs.mkdtempSync(path.join(os.tmpdir(), "mct2-"));
  await callModel(call({ env: PROV, fetchImpl: routed(), outDir: d1 }));
  await callModel(call({ env: { ...PROV, ...LF }, fetchImpl: routed(), outDir: d2 }));
  assert.equal(fs.readFileSync(path.join(d2, "model-call.json"), "utf8"), fs.readFileSync(path.join(d1, "model-call.json"), "utf8"));
});

test("MT-13 QA-R3 result.reason is scrubbed of Langfuse keys and OTEL header secrets, not just provider keys", async () => {
  const { callModel } = await load();
  const tok = fakeKey("otlphdr");
  const env = { ...PROV, ...LF, OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.example.test", OTEL_EXPORTER_OTLP_HEADERS: `x-api-key=${tok},x-team=studio` };
  for (const leak of [PUB, SEC, tok]) {
    const f = routed(async () => { const e = new Error("x"); e.code = `E-${leak}`; throw e; });
    const r = await callModel(call({ env, fetchImpl: f }));
    assert.equal(r.status, "not-run");
    assert.ok(!JSON.stringify(r).includes(leak), "reason leaks " + leak);
  }
});
