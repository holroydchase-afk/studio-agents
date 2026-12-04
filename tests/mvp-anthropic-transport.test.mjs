// DRV-74..80 (ANT-PR1) for tools/agent-runner.mjs and tools/mvp-driver.mjs: the Anthropic Messages protocol branch, key handling, egress,
// the ANTHROPIC_API_KEY refusal and the price table. Spec: docs/product/SPEC-MVP-ANTHROPIC.md sections 2, 3.1, 3.2, 5. Offline: an injected fake
// Messages endpoint (tests/fixtures/anthropic-kit.mjs), no real network, no real key (the key is a fake built from parts).
// PINNED API: see the header of tests/fixtures/anthropic-kit.mjs. Run: node --test tests/mvp-anthropic-transport.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ct, driverModule } from "./fixtures/mvp-driver-kit.mjs";
import {
  AKEY, AKEY_ENV, AHOST, CLAUDE_IDS, anthStages, rewrite, scripted, msg, text, toolUse, hdr, aRig, rejects, allText, cliRun,
} from "./fixtures/anthropic-kit.mjs";

let strayFetch = 0;
globalThis.fetch = () => { strayFetch++; throw new Error("network is off in tests"); };
after(() => { assert.equal(strayFetch, 0, "the runner must reach models only through the injected transport, never global fetch"); });

const runnerUrl = pathToFileURL(join(import.meta.dirname, "..", "tools", "agent-runner.mjs")).href;
const runner = await import(runnerUrl);
const { loadStageConfig, runStage, ConfigError } = runner;

const noSleep = async () => {};
async function runBuild({ stagesOpts = {}, replies, tools = {}, task = "Build the counter.", env = { [AKEY_ENV]: AKEY }, system } = {}) {
  const { file } = anthStages(stagesOpts);
  if (system) rewrite(file, (c) => { c.stages.build.system_prompt = system; });
  const sc = loadStageConfig(file);
  const transport = scripted(replies);
  const r = await runStage({ stagesConfig: sc, stage: "build", task, tools, transport, sleep: noSleep, env });
  return { r, transport, sc };
}

// ---------- DRV-74 the request ----------
test("DRV-74 a Messages stage POSTs /v1/messages with x-api-key, anthropic-version and content-type, a Messages body, and no Authorization header", async () => {
  const { transport } = await runBuild({ replies: [msg([text("Built.")])], system: "You are the builder." });
  assert.equal(transport.requests.length, 1);
  const q = transport.requests[0];
  assert.equal(q.method, "POST");
  assert.equal(q.url, `https://${AHOST}/v1/messages`);
  assert.equal(hdr(q.headers, "x-api-key"), AKEY, "the key goes in x-api-key");
  assert.ok(String(hdr(q.headers, "anthropic-version") || "").length > 0, "anthropic-version is sent (its value is DRV-96, unverified)");
  assert.match(String(hdr(q.headers, "content-type")), /application\/json/i);
  assert.equal(hdr(q.headers, "authorization"), undefined, "no Authorization header on this protocol");
  assert.equal(q.body.model, "claude-qa-build");
  assert.equal(q.body.max_tokens, 8192, "max_tokens is required by the API: the default is 8192");
  assert.equal(q.body.system, "You are the builder.", "the system prompt is the top-level system field, not a message");
  assert.ok(Array.isArray(q.body.messages) && q.body.messages.length === 1 && q.body.messages[0].role === "user", "one user message with the task");
  const c = q.body.messages[0].content;
  assert.ok(c === "Build the counter." || (Array.isArray(c) && c.length === 1 && c[0].type === "text" && c[0].text === "Build the counter."), "the task is the user content");
  assert.ok(!q.body.messages.some((m) => m.role === "system"), "no system role message");
  assert.equal(q.body.tools.length, ct.TOOL_DEFS.length);
  for (const [i, t] of q.body.tools.entries()) {
    assert.deepEqual(Object.keys(t).sort(), ["description", "input_schema", "name"], "tools are {name, description, input_schema} only (no type:function wrapper, no parameters)");
    assert.equal(t.name, ct.TOOL_DEFS[i].name);
    assert.deepEqual(t.input_schema, ct.TOOL_DEFS[i].parameters);
  }
  assert.ok(!JSON.stringify(q.body).includes(AKEY), "the key is not in the body");
  assert.ok(!("api_key" in q.body));
});

test("DRV-74 max_tokens comes from the stage when set (config), and the openai-chat default path is unchanged (Bearer, /chat/completions)", async () => {
  const { transport } = await runBuild({ stagesOpts: { maxTokens: 1234 }, replies: [msg([text("ok")])] });
  assert.equal(transport.requests[0].body.max_tokens, 1234);
  // The default protocol: the existing stages (no protocol field) still talk the OpenAI shape.
  const { file } = anthStages({ protocol: undefined, base_url: "https://api.other-vendor.example/v1", key_env: "OTHER_VENDOR_API_KEY", mutate: (c) => { delete c.providers.anthropic.protocol; delete c.providers.anthropic.family; } });
  const sc = loadStageConfig(file);
  const t = scripted([{ status: 200, body: { choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } } }]);
  const r = await runStage({ stagesConfig: sc, stage: "build", task: "x", tools: {}, transport: t, sleep: noSleep, env: { OTHER_VENDOR_API_KEY: AKEY } });
  assert.equal(r.stop, "done");
  assert.equal(t.requests[0].url, "https://api.other-vendor.example/v1/chat/completions");
  assert.equal(hdr(t.requests[0].headers, "authorization"), `Bearer ${AKEY}`);
  assert.equal(hdr(t.requests[0].headers, "x-api-key"), undefined);
});

test("DRV-74 (QA-added) an unknown protocol value is refused at load, never silently treated as openai-chat (the key must not go out in the wrong shape)", () => {
  const { file } = anthStages({ protocol: "anthropic-message" });
  assert.throws(() => loadStageConfig(file), (e) => e instanceof ConfigError && /protocol/i.test(e.message));
});

// ---------- DRV-75 the reply ----------
test("DRV-75 text, tool_use, a tool_result round and a thinking block: final text has no thinking text, the tool runs once with the parsed input, the next request carries ONE user message of tool_result blocks, usage is recorded", async () => {
  const calls = [];
  const tools = { read_file: async (a) => { calls.push(a); return "FILE-CONTENTS-17"; } };
  const first = msg([{ type: "thinking", thinking: "SECRET-HIDDEN-REASONING", signature: "sig" }, text("Let me look."), toolUse("toolu_1", "read_file", { path: "a.txt" })], { stop: "tool_use", usage: { input_tokens: 100, output_tokens: 50 } });
  const second = msg([text("All done.")], { usage: { input_tokens: 100, output_tokens: 50 } });
  const { r, transport } = await runBuild({ replies: [first, second], tools });
  assert.equal(r.stop, "done");
  assert.equal(r.final, "All done.");
  assert.ok(!JSON.stringify(r).includes("SECRET-HIDDEN-REASONING"), "0 thinking text in the result, final or transcript");
  assert.deepEqual(calls, [{ path: "a.txt" }], "the tool ran once with the parsed input object");
  assert.equal(transport.requests.length, 2);
  const msgs = transport.requests[1].body.messages;
  assert.equal(msgs.at(-1).role, "user");
  assert.ok(Array.isArray(msgs.at(-1).content) && msgs.at(-1).content.length === 1, "ONE user message holding the tool_result blocks");
  const tr = msgs.at(-1).content[0];
  assert.equal(tr.type, "tool_result");
  assert.equal(tr.tool_use_id, "toolu_1");
  assert.ok(JSON.stringify(tr.content).includes("FILE-CONTENTS-17"), "the tool output is the tool_result content");
  const assistant = msgs.at(-2);
  assert.equal(assistant.role, "assistant");
  assert.ok(Array.isArray(assistant.content) && assistant.content.some((b) => b.type === "tool_use" && b.id === "toolu_1" && b.name === "read_file"), "the assistant turn is replayed with its tool_use block (the API requires it)");
  assert.equal(r.usage.input, 200);
  assert.equal(r.usage.output, 100);
  assert.deepEqual(r.transcript.filter((x) => x.kind === "response").map((x) => x.usage), [{ input: 100, output: 50 }, { input: 100, output: 50 }]);
});

test("DRV-75 two tool_use blocks in one reply: both run, and the next request has one user message with two tool_result blocks, one per id", async () => {
  const seen = [];
  const tools = { read_file: async (a) => { seen.push(a.path); return `C:${a.path}`; } };
  const first = msg([toolUse("toolu_a", "read_file", { path: "a" }), toolUse("toolu_b", "read_file", { path: "b" })], { stop: "tool_use" });
  const { transport } = await runBuild({ replies: [first, msg([text("ok")])], tools });
  assert.deepEqual(seen, ["a", "b"]);
  const last = transport.requests[1].body.messages.at(-1);
  assert.equal(last.role, "user");
  assert.deepEqual(last.content.map((b) => [b.type, b.tool_use_id]), [["tool_result", "toolu_a"], ["tool_result", "toolu_b"]]);
});

// ---------- DRV-76 stop reasons and retries ----------
test("DRV-76 stop_reason max_tokens with no tool call ends the stage failed with a truncated note; end_turn ends done", async () => {
  const cut = await runBuild({ replies: [msg([text("half an ans")], { stop: "max_tokens" })] });
  assert.equal(cut.r.stop, "failed");
  assert.match(JSON.stringify(cut.r.transcript), /truncated/i);
  const ok = await runBuild({ replies: [msg([text("whole answer")], { stop: "end_turn" })] });
  assert.equal(ok.r.stop, "done");
  assert.equal(ok.r.final, "whole answer");
});

test("DRV-76 a 429, then a 529, then a 200: the stage is done and the retry count in the receipt row is 2", async () => {
  const err = (status, type) => ({ status, body: { type: "error", error: { type, message: "scripted" } } });
  const { r } = await runBuild({ replies: [err(429, "rate_limit_error"), err(529, "overloaded_error"), msg([text("fine")])] });
  assert.equal(r.stop, "done");
  assert.equal(r.receipt.retries, 2);
  assert.equal(r.retries, 2);
});

test("DRV-76 (QA-added) a reply with no usage object ends the stage no-usage on this protocol too (never a free call)", async () => {
  const control = await runBuild({ replies: [msg([text("hi")])] });
  assert.equal(control.r.stop, "done", "control: the same reply WITH usage is done (so the next assertion is not vacuous)");
  const { r } = await runBuild({ replies: [msg([text("hi")], { usage: null })] });
  assert.equal(r.stop, "no-usage");
});

test("DRV-76 (QA-added, boundaries) usage that is negative, fractional, a string or missing a field is no-usage, never a free or negative-cost call; zero tokens is a valid count", async () => {
  for (const u of [{ input_tokens: -1, output_tokens: 5 }, { input_tokens: 1.5, output_tokens: 5 }, { input_tokens: "100", output_tokens: 5 }, { input_tokens: 100 }, { output_tokens: 5 }]) {
    const { r } = await runBuild({ replies: [msg([text("hi")], { usage: u })] });
    assert.equal(r.stop, "no-usage", JSON.stringify(u));
  }
  const zero = await runBuild({ replies: [msg([text("hi")], { usage: { input_tokens: 0, output_tokens: 0 } })] });
  assert.equal(zero.r.stop, "done", "zero tokens is a number, not a missing one");
});

test("DRV-74 (QA-added, boundaries) a stage max_tokens of 0, a negative, a fraction, a string or null is refused at load (the API requires a positive integer)", () => {
  for (const bad of [0, -1, 1.5, "100", null]) {
    const { file } = anthStages({ mutate: (c) => { c.stages.build.max_tokens = bad; } });
    assert.throws(() => loadStageConfig(file), (e) => e instanceof ConfigError && /max_tokens/.test(e.message), String(bad));
  }
  assert.doesNotThrow(() => loadStageConfig(anthStages({ maxTokens: 1 }).file), "1 is the lowest valid value");
});

test("DRV-76 (QA-added) the receipt row names the provider, model and the Messages protocol", async () => {
  const { r } = await runBuild({ replies: [msg([text("hi")])] });
  assert.equal(r.receipt.model, "claude-qa-build");
  assert.equal(r.receipt.provider, "anthropic");
  assert.equal(r.receipt.protocol, "anthropic-messages", "SPEC 3.7: each stage row records protocol");
});

// ---------- DRV-77 the key ----------
test("DRV-77 the fake endpoint echoes the key in a reply: stop secret-in-output; the key is in 0 files, 0 spend-ledger entries, 0 receipt fields, 0 argv words, and only the x-api-key header carried it", async () => {
  const r = aRig({ scripts: { "staff-pm": "echo-key" } });
  const res = await r.run();
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, "secret-in-output");
  assert.ok(!allText(r.root).includes(AKEY), "0 files in the sandbox hold the key");
  assert.ok(existsSync(r.ledgerPath), "the spend ledger exists (ANT-PR2 writes it)");
  assert.ok(!readFileSync(r.ledgerPath, "utf8").includes(AKEY), "0 ledger entries hold the key");
  if (existsSync(join(r.root, "ideas", r.slug, "receipt.json"))) assert.ok(!r.receiptText().includes(AKEY), "0 receipt fields hold the key");
  for (const c of r.exec.calls) {
    assert.ok(![c.file, ...c.args].some((w) => String(w).includes(AKEY)), "0 argv words hold the key");
    assert.ok(!(AKEY_ENV in c.env) && !Object.values(c.env).some((v) => String(v).includes(AKEY)), "no child env holds the key or its name");
  }
  assert.ok(r.transport.log.length >= 1);
  for (const q of r.transport.log) {
    assert.equal(hdr(q.headers, "x-api-key"), AKEY);
    const others = Object.entries(q.headers).filter(([k]) => k.toLowerCase() !== "x-api-key");
    assert.ok(!others.some(([, v]) => String(v).includes(AKEY)), "no other header holds the key");
    assert.ok(!q.text.includes(AKEY), "the body never holds the key");
    assert.ok(!q.url.includes(AKEY), "the URL never holds the key");
  }
});

test("DRV-77 the endpoint puts the key in an ERROR body: the key reaches 0 files, 0 ledger entries, 0 receipt fields, and no error text of the run", async () => {
  const r = aRig({ scripts: { "staff-pm": "error-echo-key" } });
  let res = null, err = null;
  try { res = await r.run(); } catch (e) { err = e; }
  assert.ok(res || err, "the run ended one way or the other");
  assert.ok(!allText(r.root).includes(AKEY), "0 files hold the key");
  assert.ok(!readFileSync(r.ledgerPath, "utf8").includes(AKEY), "the ledger does not hold the key");
  assert.ok(!String(err && (err.message + err.stack)).includes(AKEY), "no error text holds the key");
  assert.ok(!JSON.stringify(res || {}).includes(AKEY), "the result holds no key");
  assert.ok(r.transport.log.length >= 1, "the failing endpoint really was called (a vacuous pass would hide a leak)");
});

test("DRV-77 the key variable name ANTHROPIC_MVP_API_KEY is held: a missing value refuses the run (exit 2) with 0 requests", async () => {
  const r = aRig();
  await rejects(r.run({ env: { PATH: process.env.PATH } }), 2, "key not set");
  assert.equal(r.transport.log.length, 0);
});

// ---------- DRV-78 egress ----------
test("DRV-78 egressGuard on the Messages host: https on 443 passes; a port, http, userinfo and any other host are refused BEFORE sending", async () => {
  assert.equal(typeof driverModule.egressGuard, "function");
  const sent = [];
  const g = driverModule.egressGuard({ hosts: [AHOST], transport: async (q) => { sent.push(q.url); return { status: 200, body: {} }; } });
  const q = (url) => ({ url, method: "POST", headers: { "x-api-key": AKEY }, body: {} });
  for (const bad of [`https://${AHOST}:8443/v1/messages`, `http://${AHOST}/v1/messages`, `https://user:pw@${AHOST}/v1/messages`, `https://${AHOST}@evil.example.test/v1/messages`, "https://api.example.test/v1/messages"]) {
    await assert.rejects(() => g(q(bad)), (e) => !String(e.message).includes(AKEY) && !String(e.message).includes("\n"), bad);
  }
  assert.equal(sent.length, 0, "0 requests sent");
  await g(q(`https://${AHOST}/v1/messages`));
  await g(q(`https://${AHOST}:443/v1/messages`));
  assert.equal(sent.length, 2);
});

test("DRV-78 through the driver: a stages file whose base_url has a port, plain http or credentials sends 0 requests and does not complete", async () => {
  for (const base of ["https://api.anthropic.com:8443/", "http://api.anthropic.com/", `https://user:pw@${AHOST}/`]) {
    const r = aRig({ stagesOpts: { base_url: base } });
    let res = null;
    try { res = await r.run(); } catch { /* a refusal at load is fine */ }
    assert.equal(r.transport.log.length, 0, `${base}: 0 requests sent`);
    assert.notEqual(res && res.outcome, "complete", `${base}: the run does not complete`);
  }
});

test("DRV-78 through the driver: base_url https://api.anthropic.com/ (trailing slash) passes on 443 and every request goes to /v1/messages on that host only", async () => {
  const r = aRig({ stagesOpts: { base_url: `https://${AHOST}/` } });
  const res = await r.run();
  assert.equal(res.outcome, "complete");
  assert.ok(r.transport.log.length >= 5);
  for (const q of r.transport.log) { assert.equal(q.url, `https://${AHOST}/v1/messages`); assert.equal(q.method, "POST"); }
});

// ---------- DRV-79 the ANTHROPIC_API_KEY refusal stays, with a better message ----------
test("DRV-79 api_key_env ANTHROPIC_API_KEY is refused on either protocol with a message naming ANTHROPIC_MVP_API_KEY", () => {
  for (const protocol of ["anthropic-messages", "openai-chat"]) {
    const { file } = anthStages({ protocol, key_env: "ANTHROPIC_API_KEY" });
    assert.throws(() => loadStageConfig(file), (e) => e instanceof ConfigError && /ANTHROPIC_MVP_API_KEY/.test(e.message), protocol);
  }
});

test("DRV-79 the CLI-level refusal is exit 2 with 0 requests, and the dedicated name loads; ANTHROPIC_KEY (no _API_KEY ending) is refused", async () => {
  const a = aRig({ stagesOpts: { key_env: "ANTHROPIC_API_KEY" } });
  await rejects(a.run({ env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: AKEY } }), 2, "ambient name");
  assert.equal(a.transport.log.length, 0);
  assert.throws(() => loadStageConfig(anthStages({ key_env: "ANTHROPIC_KEY" }).file), (e) => e instanceof ConfigError);
  assert.doesNotThrow(() => loadStageConfig(anthStages({ key_env: "ANTHROPIC_MVP_API_KEY" }).file));
  const res = cliRun(["run", a.slug, "--root", a.root, "--stages", a.stages], { env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: AKEY } });
  assert.equal(res.code, 2, res.err);
  assert.match(res.err, /ANTHROPIC_MVP_API_KEY/);
  assert.ok(!res.err.includes(AKEY));
});

test("DRV-79 the existing OpenAI-compatible stages files (no protocol, no family, no spend) still load unchanged", async () => {
  const kit = await import("./fixtures/mvp-driver-kit.mjs");
  assert.doesNotThrow(() => loadStageConfig(kit.stagesFile()));
});

// ---------- DRV-80 the price table ----------
test("DRV-80 a stage whose model has no price row, a row missing source or as_of, or a negative rate is refused at load and by the driver (exit 2, 0 requests)", async () => {
  const cases = {
    "no row": (rows) => { delete rows["claude-qa-build"]; },
    "no source": (rows) => { delete rows["claude-qa-build"].source; },
    "no as_of": (rows) => { delete rows["claude-qa-build"].as_of; },
    "negative input": (rows) => { rows["claude-qa-build"].input_per_mtok = -1; },
    "negative output": (rows) => { rows["claude-qa-build"].output_per_mtok = -0.5; },
  };
  for (const [name, edit] of Object.entries(cases)) {
    const r = aRig();
    const pf = join(r.stagesDir, "prices.anthropic.json");
    const rows = JSON.parse(readFileSync(pf, "utf8"));
    edit(rows);
    writeFileSync(pf, JSON.stringify(rows));
    assert.throws(() => loadStageConfig(r.stages), (e) => e instanceof ConfigError, name);
    await rejects(r.run(), 2, name);
    assert.equal(r.transport.log.length, 0, `${name}: 0 requests`);
  }
});

test("DRV-80 a claude- id with no row is refused until a row exists (config only: adding the row makes it load)", () => {
  const { file, dir } = anthStages({ mutate: (c) => { c.stages.build.model = "claude-not-in-the-table-9"; } });
  assert.throws(() => loadStageConfig(file), (e) => e instanceof ConfigError && /claude-not-in-the-table-9/.test(e.message));
  const pf = join(dir, "prices.anthropic.json");
  const rows = JSON.parse(readFileSync(pf, "utf8"));
  rows["claude-not-in-the-table-9"] = { ...rows["claude-qa-build"] };
  writeFileSync(pf, JSON.stringify(rows));
  assert.doesNotThrow(() => loadStageConfig(file));
});

test("DRV-80 the shipped price table (hosts/prices.anthropic.json) has a row for each of the four ids, each verified false with a source and as_of (red until ANT-PR4 ships the file)", () => {
  const f = join(import.meta.dirname, "..", "hosts", "prices.anthropic.json");
  assert.ok(existsSync(f), "hosts/prices.anthropic.json must exist (SPEC-MVP-ANTHROPIC section 5)");
  const rows = JSON.parse(readFileSync(f, "utf8"));
  for (const id of CLAUDE_IDS) {
    const p = rows[id];
    assert.ok(p && typeof p === "object", `a row for ${id}`);
    assert.equal(p.verified, false, `${id} stays unverified until DRV-96`);
    assert.ok(typeof p.source === "string" && p.source.trim(), `${id} has a source`);
    assert.match(String(p.as_of), /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(typeof p.input_per_mtok === "number" && p.input_per_mtok >= 0 && typeof p.output_per_mtok === "number" && p.output_per_mtok >= 0);
  }
  assert.deepEqual(Object.keys(rows).filter((k) => k.startsWith("claude-")).sort(), [...CLAUDE_IDS].sort(), "no invented model id");
});
