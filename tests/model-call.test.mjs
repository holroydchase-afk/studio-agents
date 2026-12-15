// Failing-first tests for tools/model-call.mjs (MC-1..MC-14, docs/product/SPEC-MODEL-CALL.md): one plain
// "ask model X one question" caller for Gemini, Qwen and Grok. No network: fetchImpl is injected for the library
// tests; CLI tests use --plan, a missing key, a refusal before any call, or a preloaded fetch stub
// (NODE_OPTIONS --import) that records the call and never touches a socket. Fake keys are built at runtime.
// `now` returns milliseconds. Pinned API (the engineer follows these names and shapes):
//   resolveRoute(alias, env, {provider})  -> {ok:true, provider, model, keyEnv, host, free, verified}
//                                          | {ok:false, status:"not-run", reason, exit}   (exit 2 usage, 3 key missing)
//   buildRequest(route, {prompt, system, maxTokens, env}) -> {url, method:"POST", headers, body:<JSON string>}
//   estimateCost(route, {prompt, system, maxTokens}) -> {inputTokens, outputTokens, maxUsd, free}
//   parseResponse(provider, json) -> {text, usage:{input,output,total}, cost_usd|null}   (empty reply: text "")
//   callModel({alias, prompt, system, maxTokens, maxUsd, provider, timeoutMs, outDir, env, fetchImpl, now}) -> result
//   byLabel(alias), PRIVACY_NOTE (string). CLI --run prints the result JSON on stdout, the note on stderr.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "model-call.mjs");
const load = () => import(pathToFileURL(TOOL).href);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "modelcall-"));
const fakeKey = (tag) => ["fk", tag, "0123456789abcdef"].join("-");
const KEYS = {
  GEMINI_API_KEY: fakeKey("gem"),
  OPENROUTER_API_KEY: fakeKey("orr"),
  DASHSCOPE_API_KEY: fakeKey("dsc"),
  XAI_API_KEY: fakeKey("xai"),
};
const only = (...names) => Object.fromEntries(names.map((n) => [n, KEYS[n]]));
const ALL = only(...Object.keys(KEYS));
const HOSTS = ["generativelanguage.googleapis.com", "openrouter.ai", "dashscope-intl.aliyuncs.com", "api.x.ai"];
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const oaiOk = (text = "hello back", extra = {}) =>
  json({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17, ...extra } });
const googleOk = (text = "hello back") =>
  json({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 5, totalTokenCount: 17 } });
const header = (req, name) => {
  const k = Object.keys(req.headers ?? {}).find((h) => h.toLowerCase() === name.toLowerCase());
  return k === undefined ? undefined : req.headers[k];
};
const spy = (impl) => { const calls = []; const f = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return impl(url, init); }; f.calls = calls; return f; };
const ticker = () => { let t = 1000; return () => (t += 500); };
const cli = (args, env = {}, extra = {}) => spawnSync(process.execPath, [TOOL, ...args], {
  encoding: "utf8", cwd: ROOT,
  env: { PATH: process.env.PATH, HTTPS_PROXY: "http://127.0.0.1:1", HTTP_PROXY: "http://127.0.0.1:1", ...env },
  ...extra,
});
// A preload that replaces globalThis.fetch: records {url, headers, redirect} lines to FAKE_FETCH_LOG, replies from
// FAKE_FETCH_MODE (ok-oai | ok-google | 500). It never opens a socket.
function stubFetch(dir) {
  const file = path.join(dir, "stub-fetch.mjs");
  fs.writeFileSync(file, `
import fs from "node:fs";
globalThis.fetch = async (url, init = {}) => {
  fs.appendFileSync(process.env.FAKE_FETCH_LOG, JSON.stringify({ url: String(url), headers: init.headers ?? {}, redirect: init.redirect ?? null }) + "\\n");
  const mode = process.env.FAKE_FETCH_MODE;
  if (mode === "500") return new Response("upstream says " + (process.env.GEMINI_API_KEY ?? ""), { status: 500 });
  if (mode === "ok-google") return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "stub reply" }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 } }), { status: 200 });
  return new Response(JSON.stringify({ choices: [{ message: { content: "stub reply" } }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5, cost: 0.0004 } }), { status: 200 });
};
`);
  return ["--import=" + pathToFileURL(file).href];
}
const withStub = (dir, mode) => {
  const log = path.join(dir, "fetch.log"); fs.writeFileSync(log, "");
  return { env: { NODE_OPTIONS: stubFetch(dir).join(" "), FAKE_FETCH_LOG: log, FAKE_FETCH_MODE: mode }, log, lines: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
};

// ---------------------------------------------------------------- MC-1 aliases
test("MC-1 aliases gemini, qwen, grok resolve; anything else is refused with exit 2", async () => {
  const { resolveRoute } = await load();
  for (const a of ["gemini", "qwen", "grok"]) assert.equal(resolveRoute(a, ALL, {}).ok, true, a);
  for (const bad of ["gpt", "", "GROK-4", "gemini-pro", "../etc", undefined]) {
    const r = resolveRoute(bad, ALL, {});
    assert.equal(r.ok, false, String(bad));
    assert.equal(r.exit, 2, String(bad));
  }
});

test("MC-1 provider:model form works for a known provider and is refused for an unknown one", async () => {
  const { resolveRoute } = await load();
  const g = resolveRoute("google:gemini-3.5-flash-lite", ALL, {});
  assert.equal(g.ok, true);
  assert.equal(g.provider, "google");
  assert.equal(g.model, "gemini-3.5-flash-lite");
  const o = resolveRoute("openrouter:qwen/qwen3.8-27b", only("OPENROUTER_API_KEY"), {});
  assert.equal(o.ok, true);
  assert.equal(o.provider, "openrouter");
  assert.equal(o.model, "qwen/qwen3.8-27b");
  for (const bad of ["mistral:foo", "openrouter:", ":model", "google:a:b:c b", "openrouter:vendor/model\nX"]) {
    const r = resolveRoute(bad, ALL, {});
    assert.equal(r.ok, false, bad);
    assert.equal(r.exit, 2, bad);
  }
});

test("MC-1 CLI unknown alias exits 2 and names the allowed aliases", () => {
  const r = cli(["--plan", "--model", "llama", "--prompt", "hi"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /gemini/);
  assert.match(r.stderr, /qwen/);
  assert.match(r.stderr, /grok/);
});

// ---------------------------------------------------------------- MC-2 routing
test("MC-2 gemini is Google native with GEMINI_API_KEY; an OpenRouter key alone stands in for it (model agnostic, Dec 14)", async () => {
  const { resolveRoute } = await load();
  const r = resolveRoute("gemini", only("GEMINI_API_KEY"), {});
  assert.equal(r.provider, "google");
  assert.equal(r.keyEnv, "GEMINI_API_KEY");
  const viaOr = resolveRoute("gemini", only("OPENROUTER_API_KEY"), {});
  assert.equal(viaOr.provider, "openrouter");
  const none = resolveRoute("gemini", only("DASHSCOPE_API_KEY", "XAI_API_KEY"), {});
  assert.equal(none.ok, false);
  assert.equal(none.exit, 3);
  assert.equal(none.reason, "GEMINI_API_KEY not set");
});

test("MC-2 qwen prefers DashScope when its key is set, otherwise OpenRouter", async () => {
  const { resolveRoute } = await load();
  assert.equal(resolveRoute("qwen", only("DASHSCOPE_API_KEY"), {}).provider, "dashscope");
  assert.equal(resolveRoute("qwen", ALL, {}).provider, "dashscope");
  const or = resolveRoute("qwen", only("OPENROUTER_API_KEY", "XAI_API_KEY", "GEMINI_API_KEY"), {});
  assert.equal(or.provider, "openrouter");
  assert.equal(or.keyEnv, "OPENROUTER_API_KEY");
  const none = resolveRoute("qwen", {}, {});
  assert.equal(none.ok, false);
  assert.equal(none.exit, 3);
  assert.equal(none.reason, "OPENROUTER_API_KEY not set");
});

test("MC-2 grok prefers xAI when its key is set, otherwise OpenRouter", async () => {
  const { resolveRoute } = await load();
  assert.equal(resolveRoute("grok", only("XAI_API_KEY"), {}).provider, "xai");
  assert.equal(resolveRoute("grok", ALL, {}).provider, "xai");
  assert.equal(resolveRoute("grok", only("OPENROUTER_API_KEY", "DASHSCOPE_API_KEY"), {}).provider, "openrouter");
  const none = resolveRoute("grok", only("GEMINI_API_KEY", "DASHSCOPE_API_KEY"), {});
  assert.equal(none.reason, "OPENROUTER_API_KEY not set");
  assert.equal(none.exit, 3);
});

test("MC-2 --provider forces a route even when a cheaper key is set, and a forced route with no key is exit 3", async () => {
  const { resolveRoute } = await load();
  assert.equal(resolveRoute("qwen", ALL, { provider: "openrouter" }).provider, "openrouter");
  assert.equal(resolveRoute("grok", ALL, { provider: "openrouter" }).provider, "openrouter");
  assert.equal(resolveRoute("grok", ALL, { provider: "xai" }).provider, "xai");
  const miss = resolveRoute("grok", only("OPENROUTER_API_KEY"), { provider: "xai" });
  assert.equal(miss.ok, false);
  assert.equal(miss.exit, 3);
  assert.equal(miss.reason, "XAI_API_KEY not set");
  const bad = resolveRoute("grok", ALL, { provider: "nowhere" });
  assert.equal(bad.ok, false);
  assert.equal(bad.exit, 2);
});

test("MC-2 an empty or whitespace key counts as not set", async () => {
  const { resolveRoute } = await load();
  for (const v of ["", "   ", "\n"]) {
    const r = resolveRoute("gemini", { GEMINI_API_KEY: v }, {});
    assert.equal(r.ok, false, JSON.stringify(v));
    assert.equal(r.exit, 3);
  }
});

// ---------------------------------------------------------------- MC-3 defaults
test("MC-3 default model ids: gemini-3.5-flash-lite, qwen/qwen3.8-27b and x-ai/grok-4.7 on OpenRouter", async () => {
  const { resolveRoute } = await load();
  assert.equal(resolveRoute("gemini", ALL, {}).model, "gemini-3.5-flash-lite");
  assert.equal(resolveRoute("qwen", ALL, { provider: "openrouter" }).model, "qwen/qwen3.8-27b");
  assert.equal(resolveRoute("grok", ALL, { provider: "openrouter" }).model, "x-ai/grok-4.7");
});

test("MC-3 DashScope and xAI default ids are flagged unverified; the verified routes are not", async () => {
  const { resolveRoute } = await load();
  for (const [alias, provider] of [["qwen", "dashscope"], ["grok", "xai"]]) {
    const r = resolveRoute(alias, ALL, { provider });
    assert.equal(r.verified, false, provider);
    assert.ok(typeof r.model === "string" && r.model.length > 0, provider);
  }
  assert.equal(resolveRoute("qwen", ALL, { provider: "openrouter" }).verified, true);
  assert.equal(resolveRoute("grok", ALL, { provider: "openrouter" }).verified, true);
  assert.equal(resolveRoute("gemini", ALL, {}).verified, true);
});

test("MC-3 CLI --plan says UNVERIFIED for the DashScope default and not for Gemini", () => {
  const ds = cli(["--plan", "--model", "qwen", "--prompt", "hi"], only("DASHSCOPE_API_KEY"));
  assert.equal(ds.status, 0, ds.stderr);
  assert.match(ds.stdout + ds.stderr, /unverified/i);
  const g = cli(["--plan", "--model", "gemini", "--prompt", "hi"], only("GEMINI_API_KEY"));
  assert.equal(g.status, 0, g.stderr);
  assert.doesNotMatch(g.stdout + g.stderr, /unverified/i);
});

// ---------------------------------------------------------------- MC-4 fixed hosts, https, no redirects
test("MC-4 every route builds an https URL on one of the four fixed hosts, whatever the env says", async () => {
  const { resolveRoute, buildRequest } = await load();
  const evil = { ...ALL, OPENROUTER_BASE_URL: "http://evil.example", GEMINI_BASE_URL: "http://evil.example", BASE_URL: "http://evil.example",
    OPENAI_BASE_URL: "http://evil.example", XAI_BASE_URL: "http://evil.example", DASHSCOPE_BASE_URL: "http://evil.example" };
  const seen = new Set();
  for (const [alias, provider] of [["gemini", undefined], ["qwen", "dashscope"], ["qwen", "openrouter"], ["grok", "xai"], ["grok", "openrouter"]]) {
    const route = resolveRoute(alias, evil, { provider });
    const req = buildRequest(route, { prompt: "hi", maxTokens: 50, env: evil });
    const u = new URL(req.url);
    assert.equal(u.protocol, "https:", alias + provider);
    assert.ok(HOSTS.includes(u.hostname), `${alias}/${provider} -> ${u.hostname}`);
    assert.equal(u.port, "");
    assert.equal(u.username + u.password, "");
    seen.add(u.hostname);
  }
  assert.deepEqual([...seen].sort(), [...HOSTS].sort());
});

test("MC-4 CLI has no base-url flag (exit 2)", () => {
  for (const flag of ["--base-url", "--host", "--endpoint", "--url"]) {
    const r = cli(["--plan", "--model", "gemini", "--prompt", "hi", flag, "https://example.com"], only("GEMINI_API_KEY"));
    assert.equal(r.status, 2, flag);
  }
});

test("MC-4 fetch is asked not to follow redirects and a 3xx reply is not-run without a second request", async () => {
  const { callModel } = await load();
  const f = spy(async () => new Response("", { status: 302, headers: { location: "https://evil.example/steal" } }));
  const r = await callModel({ alias: "gemini", prompt: "hi", env: only("GEMINI_API_KEY"), fetchImpl: f, now: ticker() });
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /302|redirect/i);
  assert.equal(f.calls.length, 1);
  assert.ok(["error", "manual"].includes(f.calls[0].init.redirect), "init.redirect must be error or manual");
  assert.ok(!JSON.stringify(r).includes("evil.example"));
});

test("MC-4 a fetch that throws because redirects are refused is not-run too", async () => {
  const { callModel } = await load();
  const f = spy(async () => { throw new TypeError("fetch failed: unexpected redirect"); });
  const r = await callModel({ alias: "grok", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
  assert.equal(r.status, "not-run");
  assert.equal(f.calls.length, 1);
});

// ---------------------------------------------------------------- MC-5 key handling
test("MC-5 Google key travels in x-goog-api-key only: not in the URL, not in the body, no Authorization header", async () => {
  const { resolveRoute, buildRequest } = await load();
  const env = only("GEMINI_API_KEY");
  const req = buildRequest(resolveRoute("gemini", env, {}), { prompt: "hi", system: "be brief", maxTokens: 50, env });
  assert.equal(header(req, "x-goog-api-key"), env.GEMINI_API_KEY);
  assert.equal(header(req, "authorization"), undefined);
  assert.ok(!req.url.includes(env.GEMINI_API_KEY));
  assert.ok(!/[?&]key=/.test(req.url));
  assert.ok(!req.url.includes("?"), "no query string at all");
  assert.ok(!req.body.includes(env.GEMINI_API_KEY));
});

test("MC-5 every other provider sends Authorization: Bearer <key> in a header only", async () => {
  const { resolveRoute, buildRequest } = await load();
  for (const [alias, provider, keyEnv] of [["qwen", "dashscope", "DASHSCOPE_API_KEY"], ["qwen", "openrouter", "OPENROUTER_API_KEY"],
    ["grok", "xai", "XAI_API_KEY"], ["grok", "openrouter", "OPENROUTER_API_KEY"]]) {
    const req = buildRequest(resolveRoute(alias, ALL, { provider }), { prompt: "hi", maxTokens: 50, env: ALL });
    assert.equal(header(req, "authorization"), "Bearer " + ALL[keyEnv], provider);
    assert.equal(header(req, "x-goog-api-key"), undefined, provider);
    assert.ok(!req.url.includes(ALL[keyEnv]), provider);
    assert.ok(!req.body.includes(ALL[keyEnv]), provider);
    for (const other of Object.values(ALL)) if (other !== ALL[keyEnv]) assert.ok(!JSON.stringify(req).includes(other), "only the one key it needs");
  }
});

test("MC-5 the key never appears in a result, a thrown reason, a reply that echoes it, or anything logged", async () => {
  const { callModel } = await load();
  const key = KEYS.OPENROUTER_API_KEY;
  const logged = [];
  const origs = { log: console.log, error: console.error, warn: console.warn, info: console.info, out: process.stdout.write, err: process.stderr.write };
  const grab = (s) => { logged.push(String(s)); return true; };
  console.log = console.error = console.warn = console.info = grab;
  process.stderr.write = (s) => grab(s);
  const results = [];
  try {
    const cases = [
      async () => oaiOk("sure, your key is " + key),
      async () => { throw new Error("socket hang up, sent Bearer " + key); },
      async () => new Response("bad key " + key, { status: 401 }),
      async () => new Response("<html>" + key + "</html>", { status: 500 }),
      async () => new Response("not json " + key, { status: 200 }),
    ];
    for (const c of cases) results.push(await callModel({ alias: "qwen", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: spy(c), now: ticker() }));
  } finally {
    Object.assign(console, { log: origs.log, error: origs.error, warn: origs.warn, info: origs.info });
    process.stderr.write = origs.err;
  }
  for (const r of results) assert.ok(!JSON.stringify(r).includes(key), JSON.stringify(r));
  assert.ok(!logged.join("\n").includes(key));
});

test("MC-5 the key never lands in the --out file, and the key is scrubbed from the reply text", async () => {
  const { callModel } = await load();
  const out = tmp(); const key = KEYS.GEMINI_API_KEY;
  const r = await callModel({ alias: "gemini", prompt: "hi", env: only("GEMINI_API_KEY"), outDir: out, now: ticker(),
    fetchImpl: spy(async () => googleOk("the key is " + key)) });
  assert.equal(r.status, "ok");
  assert.ok(!r.text.includes(key));
  for (const f of fs.readdirSync(out)) assert.ok(!fs.readFileSync(path.join(out, f), "utf8").includes(key), f);
});

test("MC-5 CLI output (stdout and stderr, plan and run) never contains any key value", () => {
  const dir = tmp(); const stub = withStub(dir, "500");
  const env = { ...ALL, ...stub.env };
  for (const args of [["--plan", "--model", "gemini", "--prompt", "hi"], ["--plan", "--model", "qwen", "--prompt", "hi"],
    ["--run", "--model", "gemini", "--prompt", "hi"], ["--run", "--model", "grok", "--prompt", "hi"]]) {
    const r = cli(args, env);
    assert.ok(r.stdout.length + r.stderr.length > 0 && !/Cannot find module/.test(r.stderr), "the tool ran and said something: " + args.join(" "));
    if (args[0] === "--plan") assert.equal(r.status, 0, r.stderr);
    for (const v of Object.values(ALL)) {
      assert.ok(!r.stdout.includes(v) && !r.stderr.includes(v), args.join(" "));
    }
  }
});

// ---------------------------------------------------------------- MC-6 missing key
test("MC-6 missing key returns not-run with '<ENV NAME> not set', never throws, never calls fetch", async () => {
  const { callModel } = await load();
  for (const [alias, name] of [["gemini", "GEMINI_API_KEY"], ["qwen", "OPENROUTER_API_KEY"], ["grok", "OPENROUTER_API_KEY"]]) {
    const f = spy(async () => oaiOk());
    const r = await callModel({ alias, prompt: "hi", env: {}, fetchImpl: f, now: ticker() });
    assert.equal(r.status, "not-run", alias);
    assert.equal(r.reason, `${name} not set`, alias);
    assert.equal(f.calls.length, 0, alias);
  }
});

test("MC-6 CLI --run with a missing key exits 3, says which variable, and prints no key", () => {
  const r = cli(["--run", "--model", "gemini", "--prompt", "hi"], {});
  assert.equal(r.status, 3);
  assert.match(r.stdout + r.stderr, /GEMINI_API_KEY not set/);
  const q = cli(["--run", "--model", "qwen", "--prompt", "hi"], only("GEMINI_API_KEY", "XAI_API_KEY"));
  assert.equal(q.status, 3);
  assert.match(q.stdout + q.stderr, /OPENROUTER_API_KEY not set/);
});

// ---------------------------------------------------------------- MC-7 cost cap
test("MC-7 estimateCost: input is chars/4, output is max_tokens, paid routes cost more as either grows", async () => {
  const { resolveRoute, estimateCost } = await load();
  const route = resolveRoute("grok", only("OPENROUTER_API_KEY"), {});
  const small = estimateCost(route, { prompt: "x".repeat(400), system: "", maxTokens: 100 });
  assert.ok(small.inputTokens >= 100 && small.inputTokens <= 101, `got ${small.inputTokens}`);
  assert.equal(small.outputTokens, 100);
  assert.equal(small.free, false);
  assert.ok(Number.isFinite(small.maxUsd) && small.maxUsd > 0);
  const longer = estimateCost(route, { prompt: "x".repeat(40_000), system: "", maxTokens: 100 });
  const wider = estimateCost(route, { prompt: "x".repeat(400), system: "", maxTokens: 4000 });
  assert.ok(longer.maxUsd > small.maxUsd);
  assert.ok(wider.maxUsd > small.maxUsd);
  const withSystem = estimateCost(route, { prompt: "x".repeat(400), system: "y".repeat(4000), maxTokens: 100 });
  assert.ok(withSystem.inputTokens > small.inputTokens, "the system text counts as input");
});

test("MC-7 Gemini free tier estimates 0 and is labelled free", async () => {
  const { resolveRoute, estimateCost } = await load();
  const route = resolveRoute("gemini", only("GEMINI_API_KEY"), {});
  const e = estimateCost(route, { prompt: "x".repeat(40_000), system: "", maxTokens: 1000 });
  assert.equal(e.maxUsd, 0);
  assert.equal(e.free, true);
});

test("MC-7 over the cap is refused before fetch is called, and the reason names the cap", async () => {
  const { callModel } = await load();
  const f = spy(async () => oaiOk());
  const r = await callModel({ alias: "grok", prompt: "x".repeat(800_000), maxTokens: 4000, maxUsd: 0.001,
    env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /max-usd|cap|\$/i);
  assert.equal(f.calls.length, 0);
});

test("MC-7 the default cap is 0.05 USD: a modest paid call goes through, a 2M-token prompt does not", async () => {
  const { callModel } = await load();
  const f1 = spy(async () => oaiOk());
  const ok = await callModel({ alias: "grok", prompt: "hello", maxTokens: 200, env: only("OPENROUTER_API_KEY"), fetchImpl: f1, now: ticker() });
  assert.equal(ok.status, "ok", JSON.stringify(ok));
  assert.equal(f1.calls.length, 1);
  const f2 = spy(async () => oaiOk());
  const big = await callModel({ alias: "grok", prompt: "x".repeat(8_000_000), maxTokens: 200, env: only("OPENROUTER_API_KEY"), fetchImpl: f2, now: ticker() });
  assert.equal(big.status, "not-run");
  assert.equal(f2.calls.length, 0);
});

test("MC-7 hard ceiling 0.50: a worst case above it is never sent, even when maxUsd is set to 5", async () => {
  const { callModel } = await load();
  const f = spy(async () => oaiOk());
  const r = await callModel({ alias: "grok", prompt: "x".repeat(8_000_000), maxTokens: 200, maxUsd: 5,
    env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
  assert.equal(r.status, "not-run");
  assert.equal(f.calls.length, 0);
});

test("MC-7 boundary: an estimate exactly equal to the cap is allowed, one cent-fraction below is refused", async () => {
  const { resolveRoute, estimateCost, callModel } = await load();
  const env = only("OPENROUTER_API_KEY");
  const opts = { prompt: "x".repeat(2000), system: "", maxTokens: 300 };
  const est = estimateCost(resolveRoute("grok", env, {}), opts).maxUsd;
  assert.ok(est > 0 && est < 0.5);
  const at = spy(async () => oaiOk());
  assert.equal((await callModel({ alias: "grok", ...opts, maxUsd: est, env, fetchImpl: at, now: ticker() })).status, "ok");
  assert.equal(at.calls.length, 1);
  const below = spy(async () => oaiOk());
  assert.equal((await callModel({ alias: "grok", ...opts, maxUsd: est * 0.99, env, fetchImpl: below, now: ticker() })).status, "not-run");
  assert.equal(below.calls.length, 0);
});

test("MC-7 bad number inputs are refused before any call: zero cap on a paid route, negative, NaN, Infinity, zero or negative tokens", async () => {
  const { callModel } = await load();
  const env = only("OPENROUTER_API_KEY");
  const cases = [{ maxUsd: 0 }, { maxUsd: -1 }, { maxUsd: NaN }, { maxUsd: Infinity }, { maxUsd: "0.05abc" },
    { maxTokens: 0 }, { maxTokens: -5 }, { maxTokens: NaN }, { maxTokens: 1.5 }, { maxTokens: Infinity }];
  for (const c of cases) {
    const f = spy(async () => oaiOk());
    const r = await callModel({ alias: "grok", prompt: "hi", env, fetchImpl: f, now: ticker(), ...c });
    assert.equal(r.status, "not-run", JSON.stringify(c));
    assert.equal(f.calls.length, 0, JSON.stringify(c));
  }
});

test("MC-7 the reported cost is the vendor's usage.cost, or null when it is absent", async () => {
  const { callModel } = await load();
  const env = only("OPENROUTER_API_KEY");
  const a = await callModel({ alias: "qwen", prompt: "hi", env, fetchImpl: spy(async () => oaiOk("yo", { cost: 0.0012 })), now: ticker() });
  assert.equal(a.cost_usd, 0.0012);
  const b = await callModel({ alias: "qwen", prompt: "hi", env, fetchImpl: spy(async () => oaiOk("yo")), now: ticker() });
  assert.equal(b.cost_usd, null);
  const g = await callModel({ alias: "gemini", prompt: "hi", env: only("GEMINI_API_KEY"), fetchImpl: spy(async () => googleOk()), now: ticker() });
  assert.equal(g.cost_usd, null);
});

test("MC-7 CLI --run over the cap exits 1 before any network call (stub records zero calls)", () => {
  const dir = tmp(); const stub = withStub(dir, "ok-oai");
  const pf = path.join(dir, "big.txt"); fs.writeFileSync(pf, "x".repeat(8_000_000));
  const r = cli(["--run", "--model", "grok", "--prompt-file", pf, "--max-usd", "5"], { ...only("OPENROUTER_API_KEY"), ...stub.env });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout + r.stderr, /max-usd|cap|\$/i, "says why it refused");
  assert.doesNotMatch(r.stderr, /Cannot find module/);
  assert.equal(stub.lines().length, 0);
});

test("MC-7 CLI rejects a non-numeric, negative or NaN --max-usd and --max-tokens with exit 2", () => {
  const env = only("OPENROUTER_API_KEY");
  for (const [flag, v] of [["--max-usd", "abc"], ["--max-usd", "-1"], ["--max-usd", "NaN"], ["--max-tokens", "abc"],
    ["--max-tokens", "0"], ["--max-tokens", "-3"], ["--max-tokens", "1.5"]]) {
    const r = cli(["--plan", "--model", "grok", "--prompt", "hi", flag, v], env);
    assert.equal(r.status, 2, `${flag} ${v}`);
  }
});

// ---------------------------------------------------------------- MC-8 plan
test("MC-8 --plan prints route, model, key env NAME, max cost, free or paid and the privacy note; exit 0; no network", () => {
  const dir = tmp(); const stub = withStub(dir, "ok-oai");
  const env = { ...only("OPENROUTER_API_KEY"), ...stub.env };
  const r = cli(["--plan", "--model", "grok", "--prompt", "hello there", "--max-usd", "0.2"], env);
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout + r.stderr;
  assert.match(out, /openrouter/i);
  assert.match(out, /x-ai\/grok-4\.7/);
  assert.match(out, /OPENROUTER_API_KEY/);
  assert.match(out, /paid/i);
  assert.match(out, /0\.\d+/, "a max cost figure");
  assert.match(out, /leaves (this|the) machine/i);
  assert.ok(!out.includes(KEYS.OPENROUTER_API_KEY));
  assert.equal(stub.lines().length, 0, "plan makes no fetch call");
});

test("MC-8 --plan for Gemini says free and names GEMINI_API_KEY, even when the key is not set", () => {
  const r = cli(["--plan", "--model", "gemini", "--prompt", "hello"], {});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /free/i);
  assert.match(r.stdout + r.stderr, /GEMINI_API_KEY/);
});

test("MC-8 --plan does not print the prompt text back", () => {
  const secretish = ["UNIQUE", "PROMPT", "MARKER", "4471"].join(" ");
  const r = cli(["--plan", "--model", "gemini", "--prompt", secretish], only("GEMINI_API_KEY"));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!(r.stdout + r.stderr).includes(secretish));
});

// ---------------------------------------------------------------- MC-9 result shape and --out
test("MC-9 ok result has model, provider, route, text, usage{input,output,total}, cost_usd, seconds", async () => {
  const { callModel } = await load();
  const r = await callModel({ alias: "qwen", prompt: "hi", env: only("OPENROUTER_API_KEY"), now: ticker(),
    fetchImpl: spy(async () => oaiOk("pong", { cost: 0.0003 })) });
  assert.equal(r.status, "ok");
  assert.equal(r.model, "qwen/qwen3.8-27b");
  assert.equal(r.provider, "openrouter");
  assert.equal(typeof r.route, "string");
  assert.equal(r.text, "pong");
  assert.deepEqual(r.usage, { input: 12, output: 5, total: 17 });
  assert.equal(r.cost_usd, 0.0003);
  assert.equal(typeof r.seconds, "number");
  assert.ok(r.seconds >= 0);
});

test("MC-9 request bodies: Google generateContent shape and OpenAI-compatible chat shape with system, prompt, max tokens", async () => {
  const { resolveRoute, buildRequest } = await load();
  const g = buildRequest(resolveRoute("gemini", ALL, {}), { prompt: "PROMPT", system: "SYSTEM", maxTokens: 77, env: ALL });
  assert.match(g.url, /\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(g.method, "POST");
  const gb = JSON.parse(g.body);
  assert.equal(gb.contents[0].parts[0].text, "PROMPT");
  assert.equal(gb.systemInstruction.parts[0].text, "SYSTEM");
  assert.equal(gb.generationConfig.maxOutputTokens, 77);
  const o = buildRequest(resolveRoute("grok", ALL, { provider: "openrouter" }), { prompt: "PROMPT", system: "SYSTEM", maxTokens: 77, env: ALL });
  assert.match(o.url, /\/chat\/completions$/);
  const ob = JSON.parse(o.body);
  assert.equal(ob.model, "x-ai/grok-4.7");
  assert.equal(ob.max_tokens, 77);
  assert.deepEqual(ob.messages.map((m) => [m.role, m.content]), [["system", "SYSTEM"], ["user", "PROMPT"]]);
  const noSys = JSON.parse(buildRequest(resolveRoute("qwen", ALL, { provider: "dashscope" }), { prompt: "P", maxTokens: 10, env: ALL }).body);
  assert.deepEqual(noSys.messages.map((m) => m.role), ["user"], "no empty system message");
  assert.equal(JSON.parse(buildRequest(resolveRoute("gemini", ALL, {}), { prompt: "P", maxTokens: 10, env: ALL }).body).systemInstruction, undefined);
  const dflt = JSON.parse(buildRequest(resolveRoute("grok", ALL, { provider: "openrouter" }), { prompt: "P", env: ALL }).body);
  assert.ok(Number.isInteger(dflt.max_tokens) && dflt.max_tokens > 0, "a default max_tokens is always sent");
});

test("MC-9 prompt text with quotes, newlines and unicode survives the body round trip", async () => {
  const { resolveRoute, buildRequest } = await load();
  const prompt = 'line1\n"quoted" \\ back  \u{1F600} </script>';
  const b = JSON.parse(buildRequest(resolveRoute("grok", ALL, { provider: "openrouter" }), { prompt, maxTokens: 10, env: ALL }).body);
  assert.equal(b.messages.at(-1).content, prompt);
});

test("MC-9 parseResponse reads Google and OpenAI-compatible replies, and returns empty text for an empty or odd shape", async () => {
  const { parseResponse } = await load();
  const g = parseResponse("google", { candidates: [{ content: { parts: [{ text: "a" }, { text: "b" }] } }],
    usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 6, totalTokenCount: 10 } });
  assert.equal(g.text, "ab");
  assert.deepEqual(g.usage, { input: 4, output: 6, total: 10 });
  assert.equal(g.cost_usd, null);
  for (const p of ["openrouter", "dashscope", "xai"]) {
    const o = parseResponse(p, { choices: [{ message: { content: "hey" } }], usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3, cost: 0.5 } });
    assert.equal(o.text, "hey", p);
    assert.deepEqual(o.usage, { input: 1, output: 2, total: 3 }, p);
  }
  assert.equal(parseResponse("openrouter", { choices: [] }).text, "");
  assert.equal(parseResponse("google", { candidates: [] }).text, "");
  assert.equal(parseResponse("google", {}).text, "");
  assert.equal(parseResponse("xai", null).text, "");
  assert.equal(parseResponse("openrouter", { choices: [{ message: { content: null } }] }).text, "");
});

test("MC-9 missing usage numbers become null, not NaN or a crash", async () => {
  const { parseResponse } = await load();
  const r = parseResponse("openrouter", { choices: [{ message: { content: "x" } }] });
  assert.equal(r.text, "x");
  for (const k of ["input", "output", "total"]) assert.ok(r.usage[k] === null || r.usage[k] === 0, k);
  assert.equal(r.cost_usd, null);
});

test("MC-9 --out DIR writes model-call.json with prompt length and a sha-256 prefix, not the prompt or system text", async () => {
  const { callModel } = await load();
  const out = path.join(tmp(), "nested", "out");
  const prompt = "SECRET-PROMPT-WORDS " + "z".repeat(50); const system = "SYSTEM-WORDS-UNIQUE";
  const r = await callModel({ alias: "gemini", prompt, system, env: only("GEMINI_API_KEY"), outDir: out, now: ticker(), fetchImpl: spy(async () => googleOk("fine")) });
  assert.equal(r.status, "ok");
  const raw = fs.readFileSync(path.join(out, "model-call.json"), "utf8");
  const j = JSON.parse(raw);
  assert.equal(j.prompt_chars, prompt.length);
  assert.ok(typeof j.prompt_sha256 === "string" && j.prompt_sha256.length >= 8 && j.prompt_sha256.length <= 16);
  assert.equal(j.prompt_sha256, crypto.createHash("sha256").update(prompt).digest("hex").slice(0, j.prompt_sha256.length));
  assert.ok(!raw.includes("SECRET-PROMPT-WORDS") && !raw.includes("SYSTEM-WORDS-UNIQUE"));
  assert.equal(j.status, "ok");
  assert.deepEqual(fs.readdirSync(out), ["model-call.json"]);
});

test("MC-9 a not-run call does not write a half-made result as ok, and a refused call writes no prompt either", async () => {
  const { callModel } = await load();
  const out = tmp();
  const r = await callModel({ alias: "gemini", prompt: "PROMPT-NOT-STORED-XYZ", env: {}, outDir: out, now: ticker(), fetchImpl: spy(async () => googleOk()) });
  assert.equal(r.status, "not-run");
  for (const f of fs.readdirSync(out)) {
    const raw = fs.readFileSync(path.join(out, f), "utf8");
    assert.ok(!raw.includes("PROMPT-NOT-STORED-XYZ"));
    assert.notEqual(JSON.parse(raw).status, "ok");
  }
});

test("MC-9 --out refuses a path that is an existing file (not-run, no crash)", async () => {
  const { callModel } = await load();
  const file = path.join(tmp(), "afile"); fs.writeFileSync(file, "x");
  const r = await callModel({ alias: "gemini", prompt: "hi", env: only("GEMINI_API_KEY"), outDir: file, now: ticker(), fetchImpl: spy(async () => googleOk()) });
  assert.ok(["ok", "not-run"].includes(r.status));
  assert.equal(fs.readFileSync(file, "utf8"), "x", "the file was not overwritten");
});

test("MC-9 CLI --run prints the result JSON on stdout, exit 0, one request, key in header only (stub fetch)", () => {
  const dir = tmp(); const stub = withStub(dir, "ok-google"); const out = path.join(dir, "out");
  const r = cli(["--run", "--model", "gemini", "--prompt", "hi", "--out", out], { ...only("GEMINI_API_KEY"), ...stub.env });
  assert.equal(r.status, 0, r.stderr);
  const res = JSON.parse(r.stdout);
  assert.equal(res.status, "ok");
  assert.equal(res.text, "stub reply");
  assert.equal(res.provider, "google");
  const lines = stub.lines();
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].url.includes(KEYS.GEMINI_API_KEY));
  assert.ok(["error", "manual"].includes(lines[0].redirect));
  assert.ok(fs.existsSync(path.join(out, "model-call.json")));
});

test("MC-9 CLI --prompt-file reads the file; an unreadable or missing file is exit 2 and the stub sees no call", () => {
  const dir = tmp(); const stub = withStub(dir, "ok-google");
  const pf = path.join(dir, "p.txt"); fs.writeFileSync(pf, "from a file");
  const ok = cli(["--run", "--model", "gemini", "--prompt-file", pf], { ...only("GEMINI_API_KEY"), ...stub.env });
  assert.equal(ok.status, 0, ok.stderr);
  const miss = cli(["--run", "--model", "gemini", "--prompt-file", path.join(dir, "nope.txt")], { ...only("GEMINI_API_KEY"), ...stub.env });
  assert.equal(miss.status, 2);
  assert.equal(stub.lines().length, 1);
});

// ---------------------------------------------------------------- MC-10 errors
test("MC-10 HTTP non-2xx becomes not-run naming the status and never the body", async () => {
  const { callModel } = await load();
  for (const status of [400, 401, 403, 404, 429, 500, 503]) {
    const f = spy(async () => new Response("RESPONSE-BODY-MARKER-9921 account jane@example.com", { status }));
    const r = await callModel({ alias: "qwen", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
    assert.equal(r.status, "not-run", String(status));
    assert.match(r.reason, new RegExp(String(status)));
    assert.ok(!JSON.stringify(r).includes("RESPONSE-BODY-MARKER-9921"), String(status));
    assert.ok(!JSON.stringify(r).includes("jane@example.com"), String(status));
    assert.ok(r.reason.length < 200);
  }
});

test("MC-10 bad JSON, an empty reply, a whitespace-only reply, no choices and a network throw are all not-run", async () => {
  const { callModel } = await load();
  const cases = {
    "bad json": async () => new Response("<html>oops", { status: 200 }),
    "empty text": async () => oaiOk(""),
    "blank text": async () => oaiOk("   \n"),
    "no choices": async () => json({ choices: [] }),
    "null body": async () => new Response("null", { status: 200 }),
    "network": async () => { throw new TypeError("fetch failed"); },
  };
  for (const [name, c] of Object.entries(cases)) {
    const f = spy(c);
    const r = await callModel({ alias: "grok", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
    assert.equal(r.status, "not-run", name);
    assert.ok(typeof r.reason === "string" && r.reason.length > 0 && r.reason.length < 200, name);
    assert.equal(f.calls.length, 1, name);
  }
  const g = await callModel({ alias: "gemini", prompt: "hi", env: only("GEMINI_API_KEY"), now: ticker(), fetchImpl: spy(async () => json({ candidates: [] })) });
  assert.equal(g.status, "not-run");
});

test("MC-10 a Google reply blocked by a safety filter (no candidates, promptFeedback) is not-run, not an empty ok", async () => {
  const { callModel } = await load();
  const r = await callModel({ alias: "gemini", prompt: "hi", env: only("GEMINI_API_KEY"), now: ticker(),
    fetchImpl: spy(async () => json({ promptFeedback: { blockReason: "SAFETY" } })) });
  assert.equal(r.status, "not-run");
});

test("MC-10 a call that never answers times out into not-run, using the abort signal, and does not hang", async () => {
  const { callModel } = await load();
  const f = spy((url, init) => new Promise((_, reject) => {
    init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
  }));
  const t0 = Date.now();
  const r = await callModel({ alias: "gemini", prompt: "hi", env: only("GEMINI_API_KEY"), fetchImpl: f, timeoutMs: 30 });
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /timeout|timed out/i);
  assert.ok(f.calls[0].init.signal, "an AbortSignal is passed to fetch");
});

// ---------------------------------------------------------------- MC-11 privacy note
test("MC-11 PRIVACY_NOTE says the prompt leaves the machine, names the hosts, warns about Gemini free tier, asks for synthetic or public text", async () => {
  const { PRIVACY_NOTE } = await load();
  assert.equal(typeof PRIVACY_NOTE, "string");
  assert.match(PRIVACY_NOTE, /leaves (this|the) machine/i);
  assert.match(PRIVACY_NOTE, /Google/);
  assert.match(PRIVACY_NOTE, /improve/i);
  assert.match(PRIVACY_NOTE, /synthetic or public/i);
  assert.match(PRIVACY_NOTE, /personal data|recruiter|family|photo/i);
});

test("MC-11 CLI --run prints the note on stderr (not stdout, so stdout stays pure JSON)", () => {
  const dir = tmp(); const stub = withStub(dir, "ok-oai");
  const r = cli(["--run", "--model", "qwen", "--prompt", "hi"], { ...only("OPENROUTER_API_KEY"), ...stub.env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /leaves (this|the) machine/i);
  assert.match(r.stderr, /openrouter\.ai/);
  JSON.parse(r.stdout);
  assert.doesNotMatch(r.stdout, /leaves (this|the) machine/i);
});

// ---------------------------------------------------------------- MC-12 labels
test("MC-12 byLabel maps the five model families to by:<family> and anything else to null", async () => {
  const { byLabel } = await load();
  for (const a of ["gemini", "qwen", "grok", "claude", "codex"]) assert.equal(byLabel(a), "by:" + a);
  for (const bad of ["gpt", "", "by:gemini", "GEMINI", undefined, null, 42, "gemini ", "toString", "__proto__", "constructor"]) {
    assert.equal(byLabel(bad), null, String(bad));
  }
});

// ---------------------------------------------------------------- MC-13 no retries
test("MC-13 no retries: one fetch per call on 500, 429, a throw and a timeout", async () => {
  const { callModel } = await load();
  const impls = [async () => new Response("x", { status: 500 }), async () => new Response("x", { status: 429, headers: { "retry-after": "0" } }),
    async () => { throw new Error("reset"); }];
  for (const impl of impls) {
    const f = spy(impl);
    const r = await callModel({ alias: "grok", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
    assert.equal(r.status, "not-run");
    assert.equal(f.calls.length, 1);
  }
  const slow = spy((u, init) => new Promise((_, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted")))));
  await callModel({ alias: "grok", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: slow, timeoutMs: 20 });
  assert.equal(slow.calls.length, 1);
});

test("MC-13 an ok call is exactly one request", async () => {
  const { callModel } = await load();
  const f = spy(async () => oaiOk());
  await callModel({ alias: "qwen", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
  assert.equal(f.calls.length, 1);
});

test("MC-13 CLI on a 500 makes one request, exits 1 and prints neither body nor key", () => {
  const dir = tmp(); const stub = withStub(dir, "500");
  const r = cli(["--run", "--model", "gemini", "--prompt", "hi"], { ...only("GEMINI_API_KEY"), ...stub.env });
  assert.equal(r.status, 1);
  assert.equal(stub.lines().length, 1);
  assert.match(r.stdout + r.stderr, /500/);
  assert.ok(!(r.stdout + r.stderr).includes("upstream says"));
});

// ---------------------------------------------------------------- MC-14 CLI
test("MC-14 CLI usage errors exit 2: no mode, both modes, no model, no prompt, both prompt sources, unknown flag, bad --provider", () => {
  const env = only("GEMINI_API_KEY");
  const pf = path.join(tmp(), "p.txt"); fs.writeFileSync(pf, "x");
  const cases = [
    ["--model", "gemini", "--prompt", "hi"],
    ["--plan", "--run", "--model", "gemini", "--prompt", "hi"],
    ["--plan", "--prompt", "hi"],
    ["--plan", "--model", "gemini"],
    ["--plan", "--model", "gemini", "--prompt", "hi", "--prompt-file", pf],
    ["--plan", "--model", "gemini", "--prompt", "hi", "--bogus"],
    ["--plan", "--model", "gemini", "--prompt", "hi", "--provider", "nowhere"],
    ["--plan", "--model", "gemini", "--prompt", ""],
    ["--plan", "--model", "gemini", "--prompt", "hi", "--max-tokens"],
  ];
  for (const c of cases) assert.equal(cli(c, env).status, 2, c.join(" "));
});

test("MC-14 CLI exit codes: 0 ok, 1 refused or failed, 2 usage, 3 key missing", () => {
  const dir = tmp(); const stub = withStub(dir, "ok-oai");
  assert.equal(cli(["--run", "--model", "qwen", "--prompt", "hi"], { ...only("OPENROUTER_API_KEY"), ...stub.env }).status, 0);
  assert.equal(cli(["--run", "--model", "qwen", "--prompt", "hi"], { ...only("OPENROUTER_API_KEY"), ...withStub(dir, "500").env }).status, 1);
  assert.equal(cli(["--run", "--model", "nope", "--prompt", "hi"], ALL).status, 2);
  assert.equal(cli(["--run", "--model", "qwen", "--prompt", "hi"], {}).status, 3);
});

test("MC-14 CLI --system and --provider are honoured (stub sees the forced host)", () => {
  const dir = tmp(); const stub = withStub(dir, "ok-oai");
  const r = cli(["--run", "--model", "grok", "--prompt", "hi", "--system", "be brief", "--provider", "openrouter"], { ...ALL, ...stub.env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(new URL(stub.lines()[0].url).hostname, "openrouter.ai");
});

test("MC-14 the tool has no runtime dependency: it imports only node: builtins and the sibling roster module (D7)", () => {
  const src = fs.readFileSync(TOOL, "utf8");
  const specs = [...src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
  for (const s of specs) assert.ok(s.startsWith("node:") || s === "./roster-preset.mjs", `non-builtin import: ${s}`);
});

test("MC-14 the tool source never reads a base-url or logs a key variable (static)", () => {
  const src = fs.readFileSync(TOOL, "utf8");
  assert.doesNotMatch(src, /(?<!LANGFUSE_)BASE_URL/); // a provider base-url could redirect keys; LANGFUSE_BASE_URL is only a tracing-cache env name (OT-8b)
  assert.doesNotMatch(src, /console\.(log|error|warn|info)\([^)]*(_API_KEY|\.key\b)/);
});

// ---------------------------------------------------------------- privacy-security findings PS-R1a..PS-R4
// Pinned: raw provider:model ids on paid routes need the tool's small priced allowlist (the alias defaults); a
// refusal is {status:"not-run", exit:2}, resolveRoute gives {ok:false, exit:2}, and fetchImpl is never called.
const PAID_ALLOWED = [["openrouter", "qwen/qwen3.8-27b", "OPENROUTER_API_KEY"], ["openrouter", "x-ai/grok-4.7", "OPENROUTER_API_KEY"],
  ["dashscope", "qwen3.8-27b", "DASHSCOPE_API_KEY"], ["xai", "grok-4.7", "XAI_API_KEY"]];
const PAID_UNPRICED = [["openrouter", "anthropic/claude-opus-5-5", "OPENROUTER_API_KEY"], ["openrouter", "vendor/some-model", "OPENROUTER_API_KEY"],
  ["dashscope", "qwen-max-latest", "DASHSCOPE_API_KEY"], ["xai", "grok-5-heavy", "XAI_API_KEY"], ["openrouter", "Qwen/qwen3.8-27b", "OPENROUTER_API_KEY"]];

test("PS-R1a raw provider:model on a paid route is refused (exit 2) unless the id is in the priced allowlist", async () => {
  const { resolveRoute } = await load();
  for (const [p, m, k] of PAID_UNPRICED) {
    const r = resolveRoute(`${p}:${m}`, only(k), {});
    assert.equal(r.ok, false, `${p}:${m} must be refused`);
    assert.equal(r.exit, 2, `${p}:${m}`);
  }
  for (const [p, m, k] of PAID_ALLOWED) {
    const r = resolveRoute(`${p}:${m}`, only(k), {});
    assert.equal(r.ok, true, `${p}:${m} is a priced default and stays allowed`);
    assert.equal(r.model, m);
  }
});

test("PS-R1a a refused paid raw id is not-run, exit 2, and fetchImpl is never called", async () => {
  const { callModel } = await load();
  for (const [p, m, k] of PAID_UNPRICED) {
    const f = spy(async () => oaiOk());
    const r = await callModel({ alias: `${p}:${m}`, prompt: "hi", env: only(k), fetchImpl: f, now: ticker() });
    assert.equal(r.status, "not-run", `${p}:${m}`);
    assert.equal(r.exit, 2, `${p}:${m}`);
    assert.equal(f.calls.length, 0, `${p}:${m} must not reach the network`);
  }
});

test("PS-R1a an allowlisted paid raw id still runs once", async () => {
  const { callModel } = await load();
  const f = spy(async () => oaiOk());
  const r = await callModel({ alias: "openrouter:x-ai/grok-4.7", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
  assert.equal(r.status, "ok");
  assert.equal(f.calls.length, 1);
});

test("PS-R1a CLI --run with an unpriced paid raw id exits 2 and makes no request", () => {
  const dir = tmp(); const stub = withStub(dir, "ok-oai");
  const r = cli(["--run", "--model", "openrouter:vendor/some-model", "--prompt", "hi"], { ...only("OPENROUTER_API_KEY"), ...stub.env });
  assert.equal(r.status, 2);
  assert.equal(stub.lines().length, 0);
});

test("PS-R1b estimateCost input tokens use the larger of chars/4 and UTF-8 bytes/3: 4000 CJK characters are at least 4000 tokens", async () => {
  const { resolveRoute, estimateCost } = await load();
  const route = resolveRoute("qwen", only("OPENROUTER_API_KEY"), {});
  const cjk = estimateCost(route, { prompt: "漢".repeat(4000), maxTokens: 10 });
  assert.ok(cjk.inputTokens >= 4000, `got ${cjk.inputTokens}`);
  const sys = estimateCost(route, { prompt: "hi", system: "漢".repeat(4000), maxTokens: 10 });
  assert.ok(sys.inputTokens >= 4000, `system text counts too, got ${sys.inputTokens}`);
  const ascii = estimateCost(route, { prompt: "a".repeat(400), maxTokens: 10 });
  assert.ok(ascii.inputTokens >= 100);
});

test("PS-R1b a CJK prompt that is cheap by characters but dear by bytes is refused under a tight cap", async () => {
  const { callModel } = await load();
  const f = spy(async () => oaiOk());
  // 4000 chars: chars/4 = 1000 tokens ($0.001005 worst case), bytes/3 = 4000 tokens ($0.004005). A $0.003 cap separates them.
  const r = await callModel({ alias: "qwen", prompt: "漢".repeat(4000), maxTokens: 1, maxUsd: 0.003, env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
  assert.equal(r.status, "not-run");
  assert.equal(f.calls.length, 0);
});

test("PS-R2 google:<id> is allowed only for the default free gemini id; any other google id is refused (exit 2, no fetch)", async () => {
  const { resolveRoute, callModel } = await load();
  assert.equal(resolveRoute("google:gemini-3.5-flash-lite", only("GEMINI_API_KEY"), {}).ok, true);
  for (const id of ["gemini-3.5-pro", "gemini-x-test", "gemini-3.5-flash-lite-preview", "tunedModels/anything"]) {
    const r = resolveRoute(`google:${id}`, only("GEMINI_API_KEY"), {});
    assert.equal(r.ok, false, id);
    assert.equal(r.exit, 2, id);
    const f = spy(async () => googleOk());
    const c = await callModel({ alias: `google:${id}`, prompt: "hi", env: only("GEMINI_API_KEY"), fetchImpl: f, now: ticker() });
    assert.equal(c.status, "not-run", id);
    assert.equal(c.exit, 2, id);
    assert.equal(f.calls.length, 0, id);
  }
});

test("PS-R3 CLI unknown flag with an inline value exits 2 and never echoes the value", () => {
  const secret = ["SECRET", "VALUE", "0123456789"].join("");
  for (const flag of ["--apikey", "--api-key", "--key", "--token", "--max-tokens-x"]) {
    const r = cli(["--plan", "--model", "gemini", "--prompt", "hi", `${flag}=${secret}`], only("GEMINI_API_KEY"));
    assert.equal(r.status, 2, flag);
    assert.ok(!r.stdout.includes(secret), `${flag}: stdout leaked the value`);
    assert.ok(!r.stderr.includes(secret), `${flag}: stderr leaked the value`);
  }
  const sep = cli(["--plan", "--model", "gemini", "--prompt", "hi", "--apikey", secret], only("GEMINI_API_KEY"));
  assert.equal(sep.status, 2);
  assert.ok(!(sep.stdout + sep.stderr).includes(secret), "separate-argument form leaked the value");
});

test("PS-R4 a reply body over 1 MB is not-run (reply too large), not a crash and not an ok result", async () => {
  const { callModel } = await load();
  const huge = "x".repeat(1_500_000);
  const f = spy(async () => oaiOk(huge));
  const r = await callModel({ alias: "qwen", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.equal(f.calls.length, 1);
  assert.ok(!JSON.stringify(r).includes(huge.slice(0, 1000)), "the oversized body must not be echoed");
});

test("PS-R4 a reply just under the cap still works", async () => {
  const { callModel } = await load();
  const f = spy(async () => oaiOk("y".repeat(10_000)));
  const r = await callModel({ alias: "qwen", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: f, now: ticker() });
  assert.equal(r.status, "ok");
});

test("PS-R4 --out refuses when model-call.json already exists as a symlink and leaves the target untouched", async () => {
  const { callModel } = await load();
  const dir = tmp(); const out = path.join(dir, "out"); fs.mkdirSync(out);
  const target = path.join(dir, "victim.txt"); fs.writeFileSync(target, "ORIGINAL");
  fs.symlinkSync(target, path.join(out, "model-call.json"));
  const f = spy(async () => oaiOk());
  const r = await callModel({ alias: "qwen", prompt: "hi", env: only("OPENROUTER_API_KEY"), fetchImpl: f, outDir: out, now: ticker() });
  assert.equal(r.status, "not-run");
  assert.equal(fs.readFileSync(target, "utf8"), "ORIGINAL");
  assert.equal(f.calls.length, 0, "refuse before sending anything");
});

test("PS-R4 CLI --out onto a symlinked model-call.json exits non-zero, sends nothing and leaves the target untouched", () => {
  const dir = tmp(); const out = path.join(dir, "out"); fs.mkdirSync(out);
  const target = path.join(dir, "victim.txt"); fs.writeFileSync(target, "ORIGINAL");
  fs.symlinkSync(target, path.join(out, "model-call.json"));
  const stub = withStub(dir, "ok-oai");
  const r = cli(["--run", "--model", "qwen", "--prompt", "hi", "--out", out], { ...only("OPENROUTER_API_KEY"), ...stub.env });
  assert.notEqual(r.status, 0);
  assert.equal(fs.readFileSync(target, "utf8"), "ORIGINAL");
  assert.equal(stub.lines().length, 0);
});

test("PS-R4 the file header and the usage text name tools/model-call.mjs, never scripts/", () => {
  const head = fs.readFileSync(TOOL, "utf8").split("\n").slice(0, 8).join("\n");
  assert.match(head, /tools\/model-call\.mjs/);
  assert.doesNotMatch(head, /scripts\/model-call\.mjs/);
  const r = cli(["--plan"], only("GEMINI_API_KEY"));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /tools\/model-call\.mjs/);
  assert.doesNotMatch(r.stderr, /scripts\/model-call\.mjs/);
});

test("PRG-11 parseResponse exposes a safe finishReason for Google and null when absent or odd", async () => {
  const { parseResponse } = await load();
  assert.equal(parseResponse("google", { candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }] }).finishReason, "MAX_TOKENS");
  assert.equal(parseResponse("google", { candidates: [{ content: { parts: [{ text: "a" }] } }] }).finishReason, null);
  assert.equal(parseResponse("google", { candidates: [{ finishReason: "bad reason <script>" }] }).finishReason, null);
  assert.equal(parseResponse("google", {}).finishReason, null);
  assert.equal(parseResponse("openrouter", { choices: [{ message: { content: "x" } }] }).finishReason, null);
});
