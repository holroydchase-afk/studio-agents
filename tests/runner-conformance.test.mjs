// RC-1..RC-19 (RC-20 is manual): runner conformance suite, W6 of docs/mvp-top-bar-plan.md.
// Proves a pipeline stage can be switched between providers by config only, against a local stub OpenAI-compatible
// HTTP server on loopback (no GPU, no key, no outside network). Spec: docs/product/SPEC-RUNNER-CONFORMANCE.md.
// Run: node --test tests/runner-conformance.test.mjs
//
// OWR-1..21 (tests/agent-runner.test.mjs) are not repeated. New contract pinned here (see the spec):
//   runAgent result gains `final`; loadStageConfig(file); runStage({...}); runPipeline({...}); receipt rows.
// PS-R1 (https, public host only) stays: configs keep a public-looking base_url and the injected transport routes
// the host name to the loopback stub, so the bytes still travel over real HTTP to a real listening socket.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { createHash } from "node:crypto";
import { writeFileSync, mkdtempSync, readFileSync, readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const toolPath = join(root, "tools", "agent-runner.mjs");
const mod = await import(pathToFileURL(toolPath).href).catch((e) => ({ __missing: e.message }));
const need = (name) => {
  assert.equal(typeof mod[name], "function", `tools/agent-runner.mjs must export ${name}() (${mod.__missing ?? "not exported yet"})`);
  return mod[name];
};

// RC-18: a global fetch that throws; the stub traffic goes through node:http, so it must never be called.
let strayFetch = 0;
globalThis.fetch = () => { strayFetch++; throw new Error("network is off in tests"); };
after(() => { assert.equal(strayFetch, 0, "RC-18: nothing may call global fetch"); });

// Built at run time so no tracked file holds a key-shaped string.
const KEY_A = "fakekey" + "-AAAA1111bbbb2222cccc";
const KEY_B = "fakekey" + "-ZZZZ9999yyyy8888xxxx";
const ENV = { RC_CLAUDE_API_KEY: KEY_A, RC_QWEN_API_KEY: KEY_B };
const HOST = { "stub-claude": "api.stub-claude.example", "stub-qwen": "api.stub-qwen.example", "stub-down": "api.stub-down.example", "stub-dear": "api.stub-dear.example" };

// ---------- the loopback stub ----------
const stubs = [];
// replies: list of {status, body} or (parsedBody, headers) => {status, body}. Unscripted requests get a 500 and are counted.
function startStub(replies) {
  const queue = [...replies];
  const stub = { requests: [], unexpected: 0, port: 0, address: null };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body = null;
      try { body = JSON.parse(raw); } catch { /* keep null */ }
      stub.requests.push({ path: req.url, method: req.method, headers: req.headers, body });
      const next = queue.shift();
      let out;
      if (!next) { stub.unexpected++; out = { status: 500, body: { error: { message: "unscripted" } } }; }
      else out = typeof next === "function" ? next(body, req.headers) : next;
      res.writeHead(out.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out.body));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      stub.address = server.address();
      stub.port = stub.address.port;
      stub.close = () => new Promise((r) => server.close(r));
      stubs.push(stub);
      resolve(stub);
    });
  });
}
after(async () => { for (const s of stubs) await s.close(); });

// A port nothing listens on (listen, note the port, close).
async function closedPort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return port;
}

// Routes a request to the stub that owns its host name, over real HTTP on loopback.
const router = (portsByHost) => (req) => new Promise((resolve, reject) => {
  const u = new URL(req.url);
  const port = portsByHost[u.hostname];
  if (!port) return reject(new Error("no stub for host"));
  const data = JSON.stringify(req.body);
  const r = http.request({ host: "127.0.0.1", port, path: u.pathname, method: req.method, headers: { ...req.headers, host: u.host, "Content-Length": Buffer.byteLength(data) } }, (res) => {
    let raw = "";
    res.on("data", (c) => (raw += c));
    res.on("end", () => { let body = null; try { body = JSON.parse(raw); } catch { /* null */ } resolve({ status: res.statusCode, body }); });
  });
  r.on("error", reject);
  r.end(data);
});

// ---------- scripted replies in two house styles ----------
const call = (id, name, args) => ({ ...(id ? { id } : {}), type: "function", function: { name, arguments: args } });
const reply = (message, finish, usage) => ({ status: 200, body: { id: "r", choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", ...message } }], ...(usage ? { usage } : {}) } });
const ARGS = { city: "Paris" };
const FINAL = "Paris is the capital.";
// Claude-like: structured tool_calls with ids, finish tool_calls, full usage.
const claudeStyle = () => [
  reply({ content: null, tool_calls: [call("c1", "lookup", JSON.stringify(ARGS))] }, "tool_calls", { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }),
  reply({ content: FINAL }, "stop", { prompt_tokens: 150, completion_tokens: 10, total_tokens: 160 }),
];
// Qwen-like: the tool call lives in content, no ids, finish stop, no total_tokens, think block on the last turn.
const qwenStyle = () => [
  reply({ content: `I will look it up.\n<tool_call>\n${JSON.stringify({ name: "lookup", arguments: ARGS })}\n</tool_call>` }, "stop", { prompt_tokens: 100, completion_tokens: 20 }),
  reply({ content: `<think>The tool said Paris.</think>${FINAL}` }, "stop", { prompt_tokens: 150, completion_tokens: 10 }),
];

const LOOKUP = { name: "lookup", description: "Look something up", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"], additionalProperties: false } };
const PRICE = (i, o) => ({ source: "example price list", as_of: "2026-11-25", input_per_mtok: i, output_per_mtok: o });

// Writes a stages file plus prices into a temp dir; returns {file, dir}. `over` can patch the object before writing.
function writeStages(over = (c) => c, { dear = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "rc-"));
  const prices = { "stub-claude-model": PRICE(1, 2), "stub-qwen-model": PRICE(1, 2), "stub-grader-model": PRICE(1, 2) };
  writeFileSync(join(dir, "prices-claude.json"), JSON.stringify(prices));
  writeFileSync(join(dir, "prices-qwen.json"), JSON.stringify(prices));
  writeFileSync(join(dir, "prices-dear.json"), JSON.stringify({ "stub-claude-model": PRICE(1000, 2000), "stub-qwen-model": PRICE(1000, 2000) }));
  writeFileSync(join(dir, "system.md"), "You are a careful stage agent. Answer in plain text.\n");
  const stage = (provider, model, agent) => ({ agent, provider, model, max_steps: 6, max_cost_usd: 1, system_prompt_file: "system.md", tools: [LOOKUP] });
  const cfg = {
    product: "Example Product",
    providers: {
      "stub-claude": { base_url: `https://${HOST["stub-claude"]}/v1`, api_key_env: "RC_CLAUDE_API_KEY", weights: "closed-api", prices_file: "prices-claude.json" },
      "stub-qwen": { base_url: `https://${HOST["stub-qwen"]}/v1`, api_key_env: "RC_QWEN_API_KEY", weights: "open", prices_file: "prices-qwen.json" },
      "stub-down": { base_url: `https://${HOST["stub-down"]}/v1`, api_key_env: "RC_QWEN_API_KEY", weights: "open", prices_file: "prices-qwen.json" },
      "stub-dear": { base_url: `https://${HOST["stub-dear"]}/v1`, api_key_env: "RC_CLAUDE_API_KEY", weights: "closed-api", prices_file: "prices-dear.json" },
    },
    stages: {
      "staff-pm": stage("stub-claude", "stub-claude-model", "runner-staff-pm"),
      build: stage("stub-qwen", "stub-qwen-model", "runner-build"),
      grader: { agent: "runner-grader", provider: "stub-claude", model: "stub-grader-model", max_steps: 2, max_cost_usd: 1 },
    },
  };
  const file = join(dir, "stages.json");
  writeFileSync(file, JSON.stringify(over(cfg), null, 2));
  void dear;
  return { file, dir };
}
const clone = (o) => JSON.parse(JSON.stringify(o));
const deepKeys = (v, out = []) => { if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.push(k); deepKeys(x, out); } return out; };

// One stage on one stub style. mode "agent" (default) calls the existing runAgent with a config flattened from the stages
// file, so RC-1..8 go red for the behaviour they pin, not for a missing export; mode "stage" goes through loadStageConfig
// and runStage. Returns {result, stub, ran, sleeps}.
async function runOne({ replies, stage = "staff-pm", over = (c) => c, task = "Find the capital of France", mode = "agent" }) {
  const stub = await startStub(replies);
  const { file, dir } = writeStages(over);
  const ran = [];
  const sleeps = [];
  const tools = { lookup: async (a) => { ran.push(a); return `found ${a.city}`; } };
  const common = { task, tools, sleep: async (ms) => { sleeps.push(ms); }, now: () => new Date("2026-11-25T12:00:00Z") };
  let result;
  if (mode === "stage") {
    const sc = need("loadStageConfig")(file);
    result = await need("runStage")({ ...common, stagesConfig: sc, stage, env: ENV, transport: router({ [HOST[sc.stages[stage].provider]]: stub.port }) });
  } else {
    const raw = JSON.parse(readFileSync(file, "utf8"));
    const st = raw.stages[stage];
    const pv = raw.providers[st.provider];
    const config = { agent: st.agent, product: raw.product, provider: st.provider, weights: pv.weights, base_url: pv.base_url, api_key_env: pv.api_key_env, model: st.model, max_steps: st.max_steps, max_cost_usd: st.max_cost_usd, system_prompt: readFileSync(join(dir, st.system_prompt_file), "utf8"), tools: st.tools };
    const prices = JSON.parse(readFileSync(join(dir, pv.prices_file), "utf8"));
    result = await need("runAgent")({ ...common, config, prices, env: ENV, transport: router({ [HOST[st.provider]]: stub.port }) });
  }
  return { result, stub, ran, sleeps };
}
const norm = (r, ran) => ({ stop: r.stop, steps: r.steps, usage: r.usage, cost: r.cost_usd.toFixed(6), final: r.final, ran });
const toolMsgs = (req) => req.body.messages.filter((m) => m.role === "tool");

// ---------- RC-1 .. RC-7: one task, two provider styles ----------
test("RC-1 same task and tool, structured tool_calls vs tool call inside content: same normalized result", async () => {
  const a = await runOne({ replies: claudeStyle(), stage: "staff-pm" });
  const b = await runOne({ replies: qwenStyle(), stage: "build" });
  assert.equal(a.result.stop, "done");
  assert.equal(b.result.stop, "done", "the content-embedded <tool_call> must be parsed and the run must finish");
  assert.deepEqual(norm(b.result, b.ran), norm(a.result, a.ran));
  assert.deepEqual(a.ran, [ARGS]);
  assert.equal(a.result.final, FINAL);
});

test("RC-2 content that is a bare or fenced JSON tool call runs the tool; JSON naming an unknown tool is a plain answer", async () => {
  const bare = await runOne({ replies: [
    reply({ content: JSON.stringify({ name: "lookup", arguments: ARGS }) }, "stop", { prompt_tokens: 10, completion_tokens: 5 }),
    reply({ content: FINAL }, "stop", { prompt_tokens: 10, completion_tokens: 5 }),
  ] });
  assert.deepEqual(bare.ran, [ARGS], "bare JSON tool call");
  const fenced = await runOne({ replies: [
    reply({ content: "```json\n" + JSON.stringify({ name: "lookup", arguments: ARGS }) + "\n```" }, "stop", { prompt_tokens: 10, completion_tokens: 5 }),
    reply({ content: FINAL }, "stop", { prompt_tokens: 10, completion_tokens: 5 }),
  ] });
  assert.deepEqual(fenced.ran, [ARGS], "fenced JSON tool call");
  const unknown = await runOne({ replies: [reply({ content: JSON.stringify({ name: "not_a_tool", arguments: ARGS }) }, "stop", { prompt_tokens: 10, completion_tokens: 5 })] });
  assert.equal(unknown.result.stop, "done");
  assert.equal(unknown.ran.length, 0);
  const noArgs = await runOne({ replies: [reply({ content: JSON.stringify({ name: "lookup" }) }, "stop", { prompt_tokens: 10, completion_tokens: 5 })] });
  assert.equal(noArgs.result.stop, "done");
  assert.equal(noArgs.ran.length, 0);
});

test("RC-3 structured tool call whose arguments is an object, not a string, is accepted", async () => {
  const r = await runOne({ replies: [
    reply({ content: null, tool_calls: [call("c1", "lookup", ARGS)] }, "tool_calls", { prompt_tokens: 10, completion_tokens: 5 }),
    reply({ content: FINAL }, "stop", { prompt_tokens: 10, completion_tokens: 5 }),
  ] });
  assert.deepEqual(r.ran, [ARGS]);
  assert.equal(r.result.stop, "done");
});

test("RC-4 tool calls with no id get unique non-empty ids, paired with their tool messages", async () => {
  const r = await runOne({ replies: [
    reply({ content: null, tool_calls: [call(null, "lookup", JSON.stringify({ city: "A" })), call(null, "lookup", JSON.stringify({ city: "B" }))] }, "tool_calls", { prompt_tokens: 10, completion_tokens: 5 }),
    reply({ content: FINAL }, "stop", { prompt_tokens: 10, completion_tokens: 5 }),
  ] });
  assert.equal(r.result.stop, "done");
  const second = r.stub.requests[1].body.messages;
  const assistant = second.find((m) => m.role === "assistant");
  const ids = assistant.tool_calls.map((c) => c.id);
  assert.ok(ids.every((i) => typeof i === "string" && i.length > 0), "assistant tool_calls carry ids");
  assert.equal(new Set(ids).size, 2, "ids are unique");
  assert.deepEqual(second.filter((m) => m.role === "tool").map((m) => m.tool_call_id), ids);
});

test("RC-5 usage without total_tokens and with extra detail fields prices from prompt and completion tokens alone", async () => {
  const r = await runOne({ replies: [
    reply({ content: FINAL }, "stop", { prompt_tokens: 1000, completion_tokens: 500, prompt_tokens_details: { cached_tokens: 900 }, completion_tokens_details: { reasoning_tokens: 300 } }),
  ] });
  assert.equal(r.result.stop, "done");
  assert.deepEqual(r.result.usage, { input: 1000, output: 500 });
  assert.ok(Math.abs(r.result.cost_usd - (1000 * 1 + 500 * 2) / 1e6) < 1e-9);
});

test("RC-6 finish_reason: labels for a finished answer are done, labels do not decide whether calls run, truncation is never done", async () => {
  for (const finish of ["stop", "eos", "end_turn", null, undefined]) {
    const r = await runOne({ replies: [reply({ content: FINAL }, finish, { prompt_tokens: 10, completion_tokens: 5 })] });
    assert.equal(r.result.stop, "done", `finish_reason ${String(finish)}`);
    assert.equal(r.result.final, FINAL);
  }
  for (const finish of ["stop", "function_call", "tool_calls"]) {
    const r = await runOne({ replies: [
      reply({ content: null, tool_calls: [call("c1", "lookup", JSON.stringify(ARGS))] }, finish, { prompt_tokens: 10, completion_tokens: 5 }),
      reply({ content: FINAL }, "stop", { prompt_tokens: 10, completion_tokens: 5 }),
    ] });
    assert.deepEqual(r.ran, [ARGS], `calls run with finish_reason ${finish}`);
  }
  for (const finish of ["length", "content_filter"]) {
    const r = await runOne({ replies: [reply({ content: "half an ans" }, finish, { prompt_tokens: 10, completion_tokens: 5 })] });
    assert.equal(r.result.stop, "failed", `finish_reason ${finish} must not be done`);
    assert.ok(r.result.transcript.some((t) => /truncat|length|filter/i.test(JSON.stringify(t))), "reason recorded in the transcript");
  }
});

test("RC-7 a <think> block is stripped from final and never sent back in the history", async () => {
  const r = await runOne({ replies: [
    reply({ content: `<think>secret reasoning R3AS0N</think>calling\n<tool_call>${JSON.stringify({ name: "lookup", arguments: ARGS })}</tool_call>` }, "stop", { prompt_tokens: 10, completion_tokens: 5 }),
    reply({ content: `<think>more R3AS0N</think>${FINAL}` }, "stop", { prompt_tokens: 10, completion_tokens: 5 }),
  ] });
  assert.equal(r.result.final, FINAL);
  assert.ok(!JSON.stringify(r.stub.requests[1].body).includes("R3AS0N"), "think text is not echoed to the provider");
  assert.ok(!JSON.stringify(r.result.transcript).includes("R3AS0N"), "think text is not in the transcript");
});

// ---------- RC-8: nothing Claude-only ----------
test("RC-8 every request body and header is plain OpenAI chat-completions, no Claude-only feature", async () => {
  const stubs2 = [];
  for (const [replies, stage] of [[claudeStyle(), "staff-pm"], [qwenStyle(), "build"]]) {
    const r = await runOne({ replies, stage });
    stubs2.push(r.stub);
  }
  const ALLOWED = new Set(["model", "messages", "tools", "tool_choice", "temperature", "max_tokens", "stream"]);
  let seen = 0;
  for (const s of stubs2) for (const q of s.requests) {
    seen++;
    for (const k of Object.keys(q.body)) assert.ok(ALLOWED.has(k), `unexpected top-level key ${k}`);
    const keys = deepKeys(q.body);
    for (const bad of ["cache_control", "thinking", "anthropic_version", "system"]) assert.ok(!keys.includes(bad), `no ${bad} anywhere in the body`);
    for (const m of q.body.messages) {
      assert.ok(m.content === null || typeof m.content === "string", "message content is a string or null, never blocks");
    }
    const sys = q.body.messages.find((m) => m.role === "system");
    assert.ok(sys && typeof sys.content === "string", "system prompt is a string message");
    for (const t of q.body.tools || []) assert.equal(t.type, "function");
    assert.match(q.headers.authorization, /^Bearer fakekey-/);
    for (const h of Object.keys(q.headers)) assert.ok(h !== "x-api-key" && !h.startsWith("anthropic-"), `no ${h} header`);
    assert.equal(q.path, "/v1/chat/completions");
  }
  assert.ok(seen >= 2, "the stubs saw traffic");
});

// ---------- RC-9, RC-10: per-stage assignment and receipt ----------
async function twoStagePipeline(over = (c) => c) {
  const loadStageConfig = need("loadStageConfig");
  const runPipeline = need("runPipeline");
  const claude = await startStub([reply({ content: "Plan: look up Paris." }, "stop", { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 })]);
  const qwen = await startStub(qwenStyle());
  const { file } = writeStages(over);
  const sc = loadStageConfig(file);
  const ran = [];
  const out = await runPipeline({
    stagesConfig: sc, order: ["staff-pm", "build"], task: "Find the capital of France", env: ENV,
    tools: { lookup: async (a) => { ran.push(a); return `found ${a.city}`; } },
    transport: router({ [HOST["stub-claude"]]: claude.port, [HOST["stub-qwen"]]: qwen.port }),
    sleep: async () => {}, now: () => new Date("2026-11-25T12:00:00Z"),
  });
  return { out, claude, qwen, ran };
}

test("RC-9 one stages file assigns each stage its own provider, model and key; final carries to the next stage", async () => {
  const { out, claude, qwen } = await twoStagePipeline();
  assert.equal(out.stop, "done");
  assert.equal(claude.requests.length, 1);
  assert.equal(qwen.requests.length, 2);
  assert.equal(claude.requests[0].body.model, "stub-claude-model");
  assert.equal(qwen.requests[0].body.model, "stub-qwen-model");
  assert.equal(claude.requests[0].headers.authorization, `Bearer ${KEY_A}`);
  assert.equal(qwen.requests[0].headers.authorization, `Bearer ${KEY_B}`);
  const userMsg = qwen.requests[0].body.messages.find((m) => m.role === "user");
  assert.equal(userMsg.content, "Plan: look up Paris.", "stage 2 task is stage 1's final");
});

test("RC-10 the receipt has one row per stage with provider, model and weights, and no URL, key or header", async () => {
  const { out, claude, qwen } = await twoStagePipeline();
  const rows = out.receipt.stages;
  assert.deepEqual(rows.map((r) => [r.stage, r.provider, r.model, r.weights]), [
    ["staff-pm", "stub-claude", "stub-claude-model", "closed-api"],
    ["build", "stub-qwen", "stub-qwen-model", "open"],
  ]);
  assert.equal(rows[0].tokens, 120);
  assert.equal(rows[1].tokens, 100 + 20 + 150 + 10);
  assert.equal(rows[0].retries, 0);
  assert.equal(rows[1].stop, "done");
  assert.ok(Math.abs(rows[1].cost_usd - (100 + 40 + 150 + 20) / 1e6) < 1e-9);
  assert.equal(claude.requests.length + qwen.requests.length, 3);
  const text = JSON.stringify(out.receipt);
  for (const leak of [KEY_A, KEY_B, "http", "Authorization", "api_key", "127.0.0.1"]) assert.ok(!text.includes(leak), `receipt must not contain ${leak}`);
});

// ---------- RC-11: a swap changes only config ----------
const leaves = (v, path = "", out = {}) => {
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) leaves(x, path ? `${path}.${k}` : k, out);
  else out[path] = v;
  return out;
};
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");

test("RC-11 swapping a stage's provider and model touches only those config paths, gives the same result, and edits no source", async () => {
  const toolsDir = join(root, "tools");
  const files = readdirSync(toolsDir).filter((f) => f.endsWith(".mjs")).map((f) => join(toolsDir, f));
  const before = files.map(sha);
  const swapped = (c) => { const d = clone(c); d.stages["staff-pm"].provider = "stub-qwen"; d.stages["staff-pm"].model = "stub-qwen-model"; return d; };
  const a = writeStages();
  const b = writeStages(swapped);
  const la = leaves(JSON.parse(readFileSync(a.file, "utf8")));
  const lb = leaves(JSON.parse(readFileSync(b.file, "utf8")));
  const changed = Object.keys({ ...la, ...lb }).filter((k) => la[k] !== lb[k]).sort();
  assert.deepEqual(changed, ["stages.staff-pm.model", "stages.staff-pm.provider"]);
  const claudeRun = await runOne({ replies: claudeStyle(), stage: "staff-pm", mode: "stage" });
  const qwenRun = await runOne({ replies: qwenStyle(), stage: "staff-pm", over: swapped, mode: "stage" });
  assert.equal(qwenRun.result.receipt.provider, "stub-qwen");
  assert.deepEqual(norm(qwenRun.result, qwenRun.ran), norm(claudeRun.result, claudeRun.ran));
  assert.deepEqual(files.map(sha), before, "no tools/*.mjs file changed");
});

test("RC-11 the runner's executable code names no model or vendor (model choice is config, never code)", () => {
  const src = readFileSync(toolPath, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1")
    .replace(/ANTHROPIC_API_KEY/g, "");
  const m = src.match(/\b(qwen\d*|llama\d*|maverick|opus|sonnet|haiku|claude|anthropic|gpt-?\d*|gemini|mistral|deepseek)\b/i);
  assert.equal(m, null, `executable code names ${m && m[0]}`);
  assert.ok(typeof mod.runStage === "function", "runStage exists, so this guard is checking the finished runner");
});

// ---------- RC-12: unreachable provider ----------
test("RC-12 an unreachable provider fails the stage cleanly after 2 counted retries, and the pipeline halts there", async () => {
  const loadStageConfig = need("loadStageConfig");
  const runStage = need("runStage");
  const runPipeline = need("runPipeline");
  const port = await closedPort();
  const { file } = writeStages();
  const sc = loadStageConfig(file);
  const sleeps = [];
  const args = { stagesConfig: sc, task: "Do the thing", env: ENV, tools: { lookup: async () => "x" }, transport: router({ [HOST["stub-down"]]: port }), sleep: async (ms) => { sleeps.push(ms); }, now: () => new Date("2026-11-25T12:00:00Z") };
  const down = clone(sc);
  down.stages.build.provider = "stub-down";
  const result = await runStage({ ...args, stagesConfig: down, stage: "build" });
  assert.equal(result.stop, "failed");
  assert.equal(result.retries, 2);
  assert.equal(sleeps.length, 2);
  assert.equal(result.transcript.filter((t) => t.kind === "retry" && t.retry_kind === "transport").length, 2);
  assert.equal(result.receipt.stop, "failed");
  assert.equal(result.receipt.retries, 2);
  const text = JSON.stringify(result);
  for (const leak of [KEY_B, "127.0.0.1", String(port)]) assert.ok(!text.includes(leak), `result must not contain ${leak}`);

  // pipeline: stage 1 is down, stage 2 must never make a request
  const later = await startStub(qwenStyle());
  const pipe = clone(sc);
  pipe.stages["staff-pm"].provider = "stub-down";
  const out = await runPipeline({ ...args, stagesConfig: pipe, order: ["staff-pm", "build"], transport: router({ [HOST["stub-down"]]: port, [HOST["stub-qwen"]]: later.port }) });
  assert.equal(out.stop, "failed");
  assert.equal(out.failed_stage, "staff-pm");
  assert.equal(later.requests.length, 0, "the next stage made no request");
  assert.equal(out.receipt.stages.length, 1);
});

// ---------- RC-13: cost cap with different price files ----------
test("RC-13 the same stage and usage under a cheap and a 1000x prices file: cheap finishes at the hand cost, dear hits cost-cap with its tool not run", async () => {
  const cap = (c) => { c.stages["staff-pm"].max_cost_usd = 0.05; return c; };
  const cheap = await runOne({ replies: claudeStyle(), over: cap, mode: "stage" });
  assert.equal(cheap.result.stop, "done");
  assert.ok(Math.abs(cheap.result.cost_usd - ((100 * 1 + 20 * 2) + (150 * 1 + 10 * 2)) / 1e6) < 1e-9);
  const dearOver = (c) => { cap(c); c.stages["staff-pm"].provider = "stub-dear"; return c; };
  const dear = await runOne({ replies: claudeStyle(), over: dearOver, mode: "stage" });
  assert.equal(dear.result.stop, "cost-cap");
  assert.equal(dear.stub.requests.length, 1, "no request after the cap");
  assert.equal(dear.ran.length, 0, "tool calls in the capping response are not run");
  assert.ok(Math.abs(dear.result.cost_usd - (100 * 1000 + 20 * 2000) / 1e6) < 1e-9);
  assert.equal(dear.result.receipt.stop, "cost-cap");
});

// ---------- RC-14: keys by env name only ----------
test("RC-14 each provider uses its own env var; no key reaches a transcript, result, receipt or error; unset var and literal key are refused", async () => {
  const { out, claude, qwen } = await twoStagePipeline();
  assert.ok(claude.requests.every((q) => q.headers.authorization === `Bearer ${KEY_A}`), "claude stub only sees key A");
  assert.ok(qwen.requests.every((q) => q.headers.authorization === `Bearer ${KEY_B}`), "qwen stub only sees key B");
  const all = JSON.stringify(out);
  for (const k of [KEY_A, KEY_B]) assert.ok(!all.includes(k), "no key in pipeline output");

  const loadStageConfig = need("loadStageConfig");
  const runStage = need("runStage");
  const { file } = writeStages();
  const sc = loadStageConfig(file);
  const probe = await startStub([]);
  await assert.rejects(
    () => runStage({ stagesConfig: sc, stage: "staff-pm", task: "t", env: { RC_QWEN_API_KEY: KEY_B }, tools: {}, transport: router({ [HOST["stub-claude"]]: probe.port }), sleep: async () => {} }),
    (e) => e instanceof mod.ConfigError && e.message.includes("RC_CLAUDE_API_KEY") && !e.message.includes(KEY_B),
  );
  assert.equal(probe.requests.length, 0, "no request before the env check");

  const lit = writeStages((c) => { c.providers["stub-claude"].api_key = KEY_A; return c; });
  assert.throws(() => loadStageConfig(lit.file), (e) => e instanceof mod.ConfigError && !e.message.includes(KEY_A));
});

// ---------- RC-19: validation before any request ----------
test("RC-19 an unknown provider, a stage with no model, a missing price or a non-runner agent name is refused before any request", () => {
  const loadStageConfig = need("loadStageConfig");
  const bad = {
    "unknown provider": (c) => { c.stages["staff-pm"].provider = "nowhere"; return c; },
    "no model": (c) => { delete c.stages["staff-pm"].model; return c; },
    "model missing from prices": (c) => { c.stages["staff-pm"].model = "model-with-no-price"; return c; },
    "fixed-verdict agent name": (c) => { c.stages["staff-pm"].agent = "qa-tdd"; return c; },
  };
  for (const [name, patch] of Object.entries(bad)) {
    const { file } = writeStages(patch);
    assert.throws(() => loadStageConfig(file), (e) => e instanceof mod.ConfigError, name);
  }
});

// ---------- RC-15: the other adapter ----------
test("RC-15 a claude-code stage runs through an injected adapter into the same result shape and receipt, with no HTTP request", async () => {
  const runStage = need("runStage");
  const loadStageConfig = need("loadStageConfig");
  const { file } = writeStages((c) => { c.stages["staff-pm"] = { agent: "runner-staff-pm", adapter: "claude-code", model: "sonnet" }; return c; });
  const sc = loadStageConfig(file);
  const seen = [];
  const result = await runStage({
    stagesConfig: sc, stage: "staff-pm", task: "Find the capital of France", env: {}, tools: {},
    transport: async () => { throw new Error("no HTTP for a subagent stage"); }, sleep: async () => {},
    adapters: { "claude-code": async (a) => { seen.push(a); return { stop: "done", steps: 3, usage: { input: 70, output: 30 }, cost_usd: 0.0123, retries: 0, final: FINAL }; } },
  });
  assert.deepEqual(seen.map((s) => [s.stage, s.model, s.task]), [["staff-pm", "sonnet", "Find the capital of France"]]);
  assert.equal(result.stop, "done");
  assert.equal(result.final, FINAL);
  assert.deepEqual(result.usage, { input: 70, output: 30 });
  assert.deepEqual([result.receipt.provider, result.receipt.model, result.receipt.weights, result.receipt.tokens], ["claude-code", "sonnet", "closed-api", 100]);
});

// ---------- RC-16: grader independence ----------
test("RC-16 a grader that shares a model id with another stage is refused; a different model on a different provider loads", () => {
  const loadStageConfig = need("loadStageConfig");
  const same = writeStages((c) => { c.stages.grader.model = c.stages["staff-pm"].model; return c; });
  assert.throws(() => loadStageConfig(same.file), (e) => e instanceof mod.ConfigError && /grader/i.test(e.message));
  const ok = writeStages((c) => { c.stages.grader.provider = "stub-qwen"; return c; });
  // stub-qwen prices include stub-grader-model, and no other stage uses it
  const sc = loadStageConfig(ok.file);
  assert.equal(sc.stages.grader.provider, "stub-qwen");
});

// ---------- RC-17: the shipped example is portable ----------
test("RC-17 evals/runner/example-stages.json loads, mixes open and closed-api, has a grader, and stays inside the portable schema subset", () => {
  const loadStageConfig = need("loadStageConfig");
  const file = join(root, "evals", "runner", "example-stages.json");
  assert.ok(existsSync(file), "evals/runner/example-stages.json must exist (made-up numbers, labelled example)");
  const sc = loadStageConfig(file);
  const weights = new Set(Object.values(sc.providers).map((p) => p.weights));
  assert.ok(weights.has("open") && weights.has("closed-api"));
  assert.ok(sc.stages.grader, "grader is a stage");
  const PORTABLE = new Set(["type", "properties", "required", "enum", "items", "description", "additionalProperties"]);
  const checkSchema = (s, where) => {
    if (!s || typeof s !== "object") return;
    for (const k of Object.keys(s)) {
      if (k === "properties") { for (const [pn, ps] of Object.entries(s.properties)) checkSchema(ps, `${where}.${pn}`); continue; }
      assert.ok(PORTABLE.has(k), `${where} uses non-portable schema keyword ${k}`);
    }
    if (s.items) checkSchema(s.items, `${where}[]`);
  };
  const base = dirname(file);
  const raw = JSON.parse(readFileSync(file, "utf8"));
  for (const [name, st] of Object.entries(raw.stages)) {
    for (const t of st.tools || []) checkSchema(t.parameters, `${name}.${t.name}`);
    if (st.system_prompt_file) {
      const p = readFileSync(join(base, st.system_prompt_file), "utf8");
      assert.ok(!/<thinking>|cache_control|subagent|Agent tool/i.test(p), `${name} prompt names a Claude-only feature`);
    }
  }
});

// ---------- RC-18: loopback only ----------
test("RC-18 every stub listens on 127.0.0.1 only", async () => {
  const s = await startStub([]);
  assert.equal(s.address.address, "127.0.0.1");
  assert.ok(stubs.every((x) => x.address.address === "127.0.0.1"));
});
