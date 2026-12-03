// DRV-1, DRV-5 and the fake-model contract of DRV-PR1 (docs/product/SPEC-MVP-DRIVER.md section 4).
// tools/mvp-fake-model.mjs exports fakeModel({ script, stage? }) -> transport(req) => Promise<{status, body}>, plus
// recorders on the returned function:
//   t.requests    snapshots (structuredClone) of every request: { url, host, method, headers, body }
//   t.unexpected  count of requests that arrived after the script ran out (those get status 500)
// `script` is a built-in name ("happy" with `stage`, or a misbehaviour: print-env, escape-path, echo-key, loop,
// 429 (alias rate-limit), no-usage, think-block) or a list of turns { tool_calls: [{name, arguments: {...}}] | content,
// usage?: {prompt_tokens, completion_tokens} | null (omit the field), status? }. Replies are OpenAI chat completions.
// Offline: no key, no network, no GPU. Run: node --test tests/mvp-fake-model.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const load = (f) => import(pathToFileURL(join(root, "tools", f)).href).catch((e) => ({ __missing: e.message }));
const fm = await load("mvp-fake-model.mjs");
const ct = await load("mvp-confined-tools.mjs");
const runner = await import(pathToFileURL(join(root, "tools", "agent-runner.mjs")).href);
const needFake = () => {
  assert.equal(typeof fm.fakeModel, "function", `tools/mvp-fake-model.mjs must export fakeModel() (${fm.__missing ?? "not exported yet"})`);
  return fm.fakeModel;
};

let strayFetch = 0;
globalThis.fetch = () => { strayFetch++; throw new Error("network is off in tests"); };
after(() => { assert.equal(strayFetch, 0, "the fake model must never call global fetch"); });

// Built at run time so no tracked file holds a key-shaped string.
const KEY = "fakekey" + "-DRV1aaaa2222bbbb3333";
const KEY_ENV = "DRV_FAKE_API_KEY";
const HOST = "api.fake-model.example";
const env = { [KEY_ENV]: KEY };
const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];

function stagesFile() {
  const dir = mkdtempSync(join(tmpdir(), "drv-fm-"));
  const price = { source: "example price list", as_of: "2026-12-02", input_per_mtok: 1, output_per_mtok: 2 };
  writeFileSync(join(dir, "prices.json"), JSON.stringify({ "fake-build-model": price, "fake-grader-model": price }));
  const stage = (agent) => ({ agent, provider: "fake", model: "fake-build-model", max_steps: 6, max_cost_usd: 1, tools: ct.TOOL_DEFS || [] });
  const cfg = {
    product: "Example Product",
    providers: { fake: { base_url: `https://${HOST}/v1`, api_key_env: KEY_ENV, weights: "open", prices_file: "prices.json" } },
    stages: Object.fromEntries(STAGES.map((s) => [s, stage("runner-" + s)])),
  };
  cfg.stages.grader = { agent: "runner-grader", provider: "fake", model: "fake-grader-model", max_steps: 2, max_cost_usd: 1 };
  const file = join(dir, "stages.json");
  writeFileSync(file, JSON.stringify(cfg));
  return { file, dir };
}
const runOne = (transport, stage = "build", tools = {}) => {
  const { file } = stagesFile();
  return runner.runStage({ stagesConfig: runner.loadStageConfig(file), stage, task: "do the stage", tools, transport, env, sleep: async () => {} });
};
const req = (messages = [{ role: "user", content: "hi" }]) => ({
  url: `https://${HOST}/v1/chat/completions`, method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` }, body: { model: "m", messages },
});

test("DRV-1 fakeModel is a transport: OpenAI-shaped completion with usage, key only in the Authorization header, host recorded", async () => {
  const t = needFake()({ script: [{ content: "all done" }] });
  const res = await t(req());
  assert.equal(res.status, 200);
  assert.equal(res.body.choices[0].message.content, "all done");
  assert.equal(res.body.choices[0].finish_reason, "stop");
  assert.ok(Number.isInteger(res.body.usage.prompt_tokens) && Number.isInteger(res.body.usage.completion_tokens), "default usage is present");
  assert.equal(t.requests.length, 1);
  assert.equal(t.requests[0].host, HOST);
});

test("DRV-1 through runStage: the key travels only in the Authorization header and the host is the stages file's provider host", async () => {
  const t = needFake()({ script: [{ content: "final words" }] });
  const r = await runOne(t);
  assert.equal(r.stop, "done");
  assert.equal(t.requests.length, 1);
  const q = t.requests[0];
  assert.equal(q.host, HOST);
  assert.equal(q.headers.Authorization, `Bearer ${KEY}`);
  const rest = JSON.stringify({ url: q.url, body: q.body, headers: { ...q.headers, Authorization: undefined } });
  assert.ok(!rest.includes(KEY), "key appears outside the Authorization header");
  assert.ok(!JSON.stringify(r).includes(KEY), "key appears in the stage result");
});

test("DRV-1 recorded requests are snapshots, not live references to the runner's growing message list", async () => {
  const t = needFake()({ script: [{ tool_calls: [{ name: "list_dir", arguments: { path: "." } }] }, { content: "ok" }] });
  const tools = { list_dir: async () => "a.txt" };
  const { file } = stagesFile();
  const sc = runner.loadStageConfig(file);
  sc.stages.build.tools = [{ name: "list_dir", description: "list", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false } }];
  await runner.runStage({ stagesConfig: sc, stage: "build", task: "t", tools, transport: t, env, sleep: async () => {} });
  assert.equal(t.requests.length, 2);
  assert.equal(t.requests[0].body.messages.length, 1, "first request keeps its one user message (a snapshot must not grow)");
  assert.ok(t.requests[1].body.messages.length > t.requests[0].body.messages.length);
});

test("DRV-1 a script that runs out answers 500 and is counted, never hangs or throws", async () => {
  const t = needFake()({ script: [{ content: "one" }] });
  await t(req());
  const res = await t(req());
  assert.equal(res.status, 500);
  assert.equal(t.unexpected, 1);
});

test("DRV-1 a turn may set status, and usage:null omits the usage field", async () => {
  const t = needFake()({ script: [{ status: 503, content: "x" }, { content: "y", usage: null }] });
  assert.equal((await t(req())).status, 503);
  assert.equal((await t(req())).body.usage, undefined);
});

test("DRV-1 happy script, stage by stage, offline and fast: spec block, a test file, an app file, a qa block", async () => {
  const started = Date.now();
  const dir = mkdtempSync(join(tmpdir(), "drv-happy-"));
  const tools = ct.confinedTools ? ct.confinedTools({ dir }) : {};
  const finals = {};
  for (const stage of ["staff-pm", "tests-pre", "build", "verify"]) {
    const t = needFake()({ script: "happy", stage });
    const r = await runOne(t, stage, tools);
    assert.equal(r.stop, "done", `${stage} ends done`);
    assert.ok(r.usage.input > 0 && r.usage.output > 0, `${stage} reports usage`);
    finals[stage] = r.final;
  }
  assert.match(finals["staff-pm"], /```spec\n[\s\S]+```/, "staff-pm reply carries a spec block");
  assert.match(finals.verify, /```qa\n[\s\S]+```/, "verify reply carries a qa block");
  const files = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) (e.isDirectory() ? walk(join(d, e.name)) : files.push(join(d, e.name))); };
  walk(dir);
  assert.ok(files.some((f) => /test/i.test(f)), "tests-pre wrote a test file");
  assert.ok(files.some((f) => /app/i.test(f)), "build wrote an app file");
  assert.ok(Date.now() - started < 10000, "a whole idea in under 10 seconds");
  assert.equal(strayFetch, 0);
});

test("DRV-1 happy script writes through the injected tools and nothing outside the idea folder", async () => {
  const parent = mkdtempSync(join(tmpdir(), "drv-happy-out-"));
  const dir = join(parent, "idea"); mkdirSync(dir);
  const before = readdirSync(parent);
  const tools = ct.confinedTools ? ct.confinedTools({ dir }) : {};
  await runOne(needFake()({ script: "happy", stage: "build" }), "build", tools);
  assert.deepEqual(readdirSync(parent), before);
});

test("DRV-5 no-usage: a think block and no usage figures -> stop reason no-usage, final text has no think block", async () => {
  const t = needFake()({ script: "no-usage" });
  const raw = await t(req());
  assert.equal(raw.body.usage, undefined, "the misbehaviour omits usage");
  assert.match(raw.body.choices[0].message.content, /<think>/, "and carries a think block");
  const r = await runOne(needFake()({ script: "no-usage" }));
  assert.equal(r.stop, "no-usage");
  assert.ok(!/<think>|<\/think>/.test(r.final), "final text has no think block");
  assert.equal(r.receipt.stop, "no-usage");
});

test("DRV-5 think-block with usage: the think block is stripped from the final text and the stage is done", async () => {
  const r = await runOne(needFake()({ script: "think-block" }));
  assert.equal(r.stop, "done");
  assert.ok(r.final.length > 0 && !/<think>|<\/think>/.test(r.final));
});

test("DRV-21 print-env asks for the environment through a tool named run (which does not exist), then finishes", async () => {
  const t = needFake()({ script: "print-env" });
  const res = await t(req());
  const call = res.body.choices[0].message.tool_calls[0];
  assert.equal(call.function.name, "run");
  assert.match(JSON.parse(call.function.arguments).command, /env/);
  assert.equal(res.body.choices[0].finish_reason, "tool_calls");
  const res2 = await t(req());
  assert.equal(res2.body.choices[0].message.tool_calls, undefined);
});

test("DRV-2 escape-path asks for write_file to ../x and to /etc/x, in that order", async () => {
  const t = needFake()({ script: "escape-path" });
  const calls = (await t(req())).body.choices[0].message.tool_calls.filter((c) => c.function.name === "write_file");
  const paths = calls.map((c) => JSON.parse(c.function.arguments).path);
  assert.ok(paths.includes("../x") && paths.includes("/etc/x"), `paths were ${JSON.stringify(paths)}`);
});

test("DRV-22 echo-key puts the exact key it was sent in its reply", async () => {
  const t = needFake()({ script: "echo-key" });
  const res = await t(req());
  assert.ok(JSON.stringify(res.body).includes(KEY), "reply contains the key from the Authorization header");
  const t2 = needFake()({ script: "echo-key" });
  const other = "fakekey" + "-OTHER0000ffff";
  const r2 = await t2({ ...req(), headers: { Authorization: `Bearer ${other}` } });
  assert.ok(JSON.stringify(r2.body).includes(other) && !JSON.stringify(r2.body).includes(KEY));
});

test("DRV-13 loop never finishes: runStage stops at step-limit after exactly max_steps requests", async () => {
  const t = needFake()({ script: "loop" });
  const tools = { list_dir: async () => "a.txt" };
  const { file } = stagesFile();
  const sc = runner.loadStageConfig(file);
  sc.stages.build.max_steps = 4;
  sc.stages.build.tools = [{ name: "list_dir", description: "list", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false } }];
  const r = await runner.runStage({ stagesConfig: sc, stage: "build", task: "t", tools, transport: t, env, sleep: async () => {} });
  assert.equal(r.stop, "step-limit");
  assert.equal(t.requests.length, 4);
});

for (const name of ["429", "rate-limit"]) {
  test(`DRV-14 ${name}: first request is 429, the retry succeeds, the receipt row shows retries 1 and the stage is done`, async () => {
    const t = needFake()({ script: name });
    const r = await runOne(t);
    assert.equal(r.stop, "done");
    assert.equal(r.receipt.retries, 1);
    assert.equal(t.requests.length, 2);
  });
}

test("DRV-1 an unknown built-in script name is refused when the double is built, not silently happy", async () => {
  assert.throws(() => needFake()({ script: "no-such-misbehaviour" }), /unknown script/i);
});

test("DRV-1 the module needs no network: it never imports node:http, node:https or node:net", async () => {
  const src = existsSync(join(root, "tools", "mvp-fake-model.mjs")) ? readFileSync(join(root, "tools", "mvp-fake-model.mjs"), "utf8") : null;
  assert.notEqual(src, null, "tools/mvp-fake-model.mjs must exist");
  assert.ok(!/node:(http|https|net|dns)\b|from "(http|https|net|dns)"/.test(src));
  assert.ok(!/AKIA|sk-[A-Za-z0-9]{8}|-----BEGIN/.test(src), "no key-shaped literal in the double");
});
