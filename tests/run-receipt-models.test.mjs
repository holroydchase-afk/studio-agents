// Failing-first tests for tools/run-receipt.mjs showing stages from any provider (docs/product/SPEC-RECEIPT-MODELS.md, RCM-1..15).
// QA-R7 follow-up of PR 213. Red until the engineer builds it. RECEIPT-1..58 live in run-receipt.test.mjs and are not repeated.
// New optional ledger stage fields: provider, weights ("open" | "closed-api"), cost_usd (number | null); tokens may be null
// when the stage has a provider and returned no usage. Output keys appear only when the ledger supplied them.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "run-receipt.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "run-receipt-models-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const stage = (state, model, tokens, rounds, extra = {}) => ({ state, model, tokens, rounds, failures: 0, bugs: {}, ...extra });
function ledgerObj(over = {}) {
  return {
    version: 1, lane: "logic", touches: "non-live", stopped: false, stop_reason: null,
    stages: {
      "staff-pm": stage("done", "sonnet", 4000, 1),
      "tests-pre": stage("done", "opus", 3000, 0),
      build: stage("done", "opus", 20000, 2),
      verify: { ...stage("done", "haiku", 2500, 1), verdict: "green" },
      pr: stage("done", "sonnet", 1500, 0),
    },
    ...over,
  };
}
const withStage = (name, patch) => { const o = ledgerObj(); o.stages[name] = { ...o.stages[name], ...patch }; return o; };
const ledger = (obj) => { const p = path.join(tmp, `${n++}-ledger.json`); fs.writeFileSync(p, JSON.stringify(obj)); return p; };
const run = (args) => { const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", timeout: 30000 }); return { code: r.status, out: r.stdout || "", err: r.stderr || "" }; };
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const json = (obj, extra = []) => JSON.parse(ok(run(["--ledger", ledger(obj), ...extra, "--json"])).out);
const card = (obj, extra = []) => ok(run(["--ledger", ledger(obj), ...extra])).out;
const lineOf = (text, name) => text.split("\n").find((l) => l.startsWith(`- ${name}:`)) || "";
const refused = (obj, secret) => {
  const r = run(["--ledger", ledger(obj)]);
  assert.equal(r.code, 2, `expected exit 2, got ${r.code}: ${r.out}${r.err}`);
  assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/, "no stack");
  assert.equal(r.out, "", "nothing on stdout");
  assert.equal(r.err.trim().split("\n")[0].length > 0, true, "a reason");
  if (secret) assert.ok(!r.err.includes(secret), "the refused value is never echoed");
};

const QWEN = { model: "Qwen/Qwen3-32B", provider: "host-b", weights: "open", cost_usd: 0.25 };

test("RCM-1 a Qwen id with weights=open is accepted and shown with provider and weights", () => {
  const o = withStage("build", QWEN);
  const j = json(o);
  assert.deepEqual(j.stages.build, { state: "done", model: "Qwen/Qwen3-32B", provider: "host-b", weights: "open", cost_usd: 0.25, tokens: 20000, rounds: 2 });
  const line = lineOf(card(o), "build");
  assert.match(line, /Qwen\/Qwen3-32B/);
  assert.match(line, /provider host-b/);
  assert.match(line, /weights: open/);
});

test("RCM-2 Llama ids (an org/name id and an ollama colon id) are accepted verbatim; the Claude names still work", () => {
  for (const model of ["meta-llama/Llama-3.3-70B-Instruct", "llama3.1:70b", "qwen2.5-coder-32b"]) {
    const o = withStage("build", { model, provider: "host-b", weights: "open" });
    assert.equal(json(o).stages.build.model, model);
    assert.ok(lineOf(card(o), "build").includes(model), `card shows ${model}`);
  }
  for (const model of ["sonnet", "opus", "haiku"]) assert.equal(json(withStage("build", { model })).stages.build.model, model);
});

test("RCM-3 an unknown model id is not rejected: shown verbatim, case kept, 'weights: not stated', no weights key in JSON", () => {
  const o = withStage("build", { model: "acme-frontier-9000.1_Beta" });
  const j = json(o);
  assert.equal(j.stages.build.model, "acme-frontier-9000.1_Beta");
  assert.ok(!("weights" in j.stages.build), "no weights key when none was given");
  const line = lineOf(card(o), "build");
  assert.ok(line.includes("acme-frontier-9000.1_Beta"));
  assert.match(line, /weights: not stated/);
});

test("RCM-4 closed-api is shown as such; a bad weights value is refused", () => {
  const o = withStage("build", { model: "vendor-x-max", provider: "vendor-x", weights: "closed-api" });
  const line = lineOf(card(o), "build");
  assert.match(line, /weights: closed-api/);
  assert.doesNotMatch(line, /not stated/);
  for (const w of ["mostly-open", "", 7, null, "OPEN"]) refused(withStage("build", { model: "m1", provider: "p1", weights: w }));
});

const MIXED = () => {
  const o = ledgerObj();
  o.stages["staff-pm"] = stage("done", "opus", 4000, 1, { provider: "vendor-a", weights: "closed-api", cost_usd: 0.5 });
  o.stages["tests-pre"] = stage("done", "Qwen/Qwen3-32B", 3000, 0, { provider: "host-b", weights: "open", cost_usd: 0.125 });
  o.stages.build = stage("done", "meta-llama/Llama-3.3-70B-Instruct", 20000, 2, { provider: "host-c", weights: "open", cost_usd: 0.0625 });
  o.stages.verify = { ...stage("done", "llama3.1:70b", 2500, 1, { provider: "host-c", weights: "open", cost_usd: 0.0625 }), verdict: "green" };
  o.stages.pr = stage("done", "sonnet", 1500, 0);
  return o;
};

test("RCM-5 --blind strips provider, model, weights, cost and the provider split; two arms are byte-identical", () => {
  const FORBID = [/qwen/i, /llama/i, /vendor-a/, /host-[bc]/, /weights/i, /closed-api/, /\bopen\b/i, /\$\s*\d/, /cost/i, /by_provider/, /provider/i, /sonnet|opus|haiku/i];
  const args = ["--blind", "--idea", "X", "--elapsed-min", "10"];
  const a = ledger(MIXED());
  for (const extra of [[], ["--json"]]) {
    const out = ok(run(["--ledger", a, ...args, ...extra])).out;
    for (const re of FORBID) assert.doesNotMatch(out, re, `blind output matched ${re} (${extra})`);
  }
  const j = JSON.parse(ok(run(["--ledger", a, ...args, "--json"])).out);
  for (const k of ["provider", "weights", "cost_usd", "by_provider", "model", "stages", "totals"]) assert.ok(!(k in j), `blind json has ${k}`);
  const o = path.join(tmp, `blind-${n++}.md`);
  ok(run(["--ledger", a, ...args, "--out", o]));
  for (const re of FORBID) assert.doesNotMatch(fs.readFileSync(o, "utf8"), re);
  const other = MIXED();
  other.stages.build = stage("done", "gpt-like-9", 1, 9, { provider: "host-z", weights: "closed-api", cost_usd: 9 });
  other.stages["tests-pre"].model = "acme-1";
  assert.equal(ok(run(["--ledger", ledger(other), ...args])).out, ok(run(["--ledger", a, ...args])).out);
});

test("RCM-6 mixed providers: totals and per-provider sums are exact, each stage keeps its own numbers, no provider counts as 'not stated'", () => {
  const j = json(MIXED());
  assert.equal(j.totals.tokens, 31000);
  assert.equal(j.totals.cost_usd, 0.75);
  assert.equal(j.stages["staff-pm"].cost_usd, 0.5);
  assert.equal(j.stages.build.cost_usd, 0.0625);
  assert.equal(j.stages.build.tokens, 20000);
  assert.deepEqual(j.by_provider, {
    "vendor-a": { tokens: 4000, cost_usd: 0.5 },
    "host-b": { tokens: 3000, cost_usd: 0.125 },
    "host-c": { tokens: 22500, cost_usd: 0.125 },
    "not stated": { tokens: 1500, cost_usd: null },
  });
  assert.match(card(MIXED()), /\$0\.75|0\.75 USD/, "the card shows the cost total");
});

test("RCM-7 a provider that returned no usage stays 'not measured', never 0 and never summed as 0", () => {
  const o = MIXED();
  o.stages.build.tokens = null; o.stages.build.cost_usd = null;
  const j = json(o);
  assert.equal(j.stages.build.tokens, null);
  assert.equal(j.stages.build.cost_usd, null);
  assert.equal(j.totals.tokens, 11000, "only measured stages are added");
  assert.equal(j.totals.cost_usd, 0.6875);
  assert.deepEqual(j.totals.unmeasured_stages, ["build"]);
  assert.equal(j.tokens_measured, true);
  const text = card(o);
  const line = lineOf(text, "build");
  assert.match(line, /tokens not measured/);
  assert.match(line, /cost not measured/);
  assert.doesNotMatch(line, /\b0 tokens/);
  assert.match(text.split("## Totals")[1], /build/, "the total says which stage was not measured");
  const all = MIXED();
  for (const s of ["staff-pm", "tests-pre", "build", "verify"]) { all.stages[s].tokens = null; all.stages[s].cost_usd = null; }
  all.stages.pr = stage("done", "m", null, 0, { provider: "host-b" });
  const a = json(all);
  assert.equal(a.totals.tokens, null);
  assert.equal(a.tokens_measured, false);
  assert.equal(a.totals.cost_usd, null);
});

const rawCost = (raw, extra = {}) => {
  const p = path.join(tmp, `${n++}-raw.json`);
  fs.writeFileSync(p, JSON.stringify(withStage("build", { model: "m1", provider: "p1", cost_usd: "@@", ...extra })).replace('"@@"', raw));
  return run(["--ledger", p]);
};

test("RCM-8 tokens null is only for a provider stage; a bad cost_usd is refused", () => {
  assert.equal(ok(run(["--ledger", ledger(withStage("build", { model: "m1", provider: "p1", tokens: null }))])).code, 0, "control: a provider stage may report no usage");
  refused(withStage("build", { tokens: null }));
  assert.equal(rawCost("0").code, 0, "control: a free run (0) is a valid cost");
  assert.equal(rawCost("null").code, 0, "control: null means not measured");
  for (const raw of ["-1", '"0.5"', "1e999", "NaN", "{}", "true", "[]"]) assert.equal(rawCost(raw).code, 2, `cost ${raw} exits 2`);
});

test("RCM-9 path-shaped model ids are refused (exit 2, one line, no stack, value not echoed)", () => {
  assert.equal(json(withStage("build", { model: "Qwen/Qwen3-32B", provider: "host-b" })).stages.build.model, "Qwen/Qwen3-32B", "control: org/name is not a path");
  for (const model of ["/home/someone/models/q.gguf", "../../etc/passwd", "~/m/x", "C:\\models\\llama.bin", "file:///m/x", "a/b/c", "./local", "a..b"]) {
    refused(withStage("build", { model, provider: "host-b" }), model);
  }
});

test("RCM-10 secret-shaped model ids and providers are refused and never printed", () => {
  assert.equal(json(withStage("build", { model: "Qwen/Qwen3-32B", provider: "host-b" })).stages.build.provider, "host-b", "control: a plain name is fine");
  const secrets = [["sk", "abcdefghijklmnopqrstuvwxyz123456"].join("-"), "hf_" + "a1B2c3D4e5".repeat(4), "Bearer abcdefghijklmnop12345678", ["api", "key"].join("_") + "=" + "abcdefgh" + "12345678", "ghp_" + "A1b2C3d4E5".repeat(4)];
  for (const s of secrets) {
    refused(withStage("build", { model: s, provider: "host-b" }), s);
    refused(withStage("build", { model: "m1", provider: s }), s);
  }
});

test("RCM-11 a provider that is a URL or has spaces is refused; no URL, key, env value or header reaches any output", () => {
  assert.equal(json(withStage("build", { model: "m1", provider: "host-b" })).stages.build.provider, "host-b", "control");
  refused(withStage("build", { model: "m1", provider: "https://host-b.example/v1" }), "host-b.example");
  refused(withStage("build", { model: "m1", provider: "host b" }));
  const o = withStage("build", { ...QWEN, base_url: "https://host-b.example/v1", api_key_env: "HOST_B_KEY", headers: { authorization: "Bearer zzzzzzzzzzzzzzzzzz" }, api_key: "zzzzzzzzzzzzzzzzzz" });
  for (const extra of [[], ["--json"], ["--blind"], ["--blind", "--json"]]) {
    const out = ok(run(["--ledger", ledger(o), ...extra])).out;
    for (const bad of ["host-b.example", "HOST_B_KEY", "zzzzzzzz", "authorization", "https://"]) assert.ok(!out.includes(bad), `${bad} leaked with ${extra}`);
  }
});

test("RCM-12 control characters, empty and over-long model ids are refused; 100 characters is the limit", () => {
  assert.equal(json(withStage("build", { model: "m1", provider: "host-b" })).stages.build.model, "m1", "control");
  for (const model of ["m1\nforged: line", "m1\u001b[31m", "", "m 1"]) refused(withStage("build", { model, provider: "host-b" }));
  refused(withStage("build", { model: "m".repeat(101), provider: "host-b" }));
  assert.equal(json(withStage("build", { model: "m".repeat(100), provider: "host-b" })).stages.build.model.length, 100);
});

const LEGACY_KEYS = ["idea", "lane", "touches", "stopped", "stop_reason", "stage_times", "stages", "tokens_measured", "totals", "verify_verdict", "elapsed_min", "dependencies_added", "gates", "gates_passed", "gates_failed", "outcome", "outcome_reason", "test_first"];

test("RCM-13 a ledger with none of the new fields gives today's JSON and card exactly: no new keys, no null placeholders", () => {
  const j = json(ledgerObj());
  assert.deepEqual(Object.keys(j), LEGACY_KEYS);
  assert.deepEqual(j.totals, { tokens: 31000, rounds: 4 });
  for (const s of ["staff-pm", "tests-pre", "build", "verify", "pr"]) assert.deepEqual(Object.keys(j.stages[s]), ["state", "model", "tokens", "rounds"]);
  assert.equal(lineOf(card(ledgerObj()), "build"), "- build: done on opus, 20000 tokens, 2 rounds, time not recorded");
  assert.doesNotMatch(card(ledgerObj()), /weights|provider|cost/i);
});

test("RCM-14 with the new fields every existing key keeps its type and value; order, outcome and exit code are unchanged", () => {
  const base = json(ledgerObj());
  const mixed = json(MIXED());
  for (const k of LEGACY_KEYS) assert.ok(k in mixed, `missing ${k}`);
  assert.deepEqual(Object.keys(mixed).slice(0, LEGACY_KEYS.length), LEGACY_KEYS, "existing keys keep their order");
  assert.deepEqual(Object.keys(mixed.stages), ["staff-pm", "tests-pre", "build", "verify", "pr"]);
  for (const k of ["idea", "lane", "touches", "stopped", "stop_reason", "outcome", "outcome_reason", "verify_verdict", "tokens_measured", "elapsed_min", "test_first", "stage_times"]) assert.deepEqual(mixed[k], base[k], k);
  assert.equal(mixed.totals.rounds, base.totals.rounds);
  for (const s of Object.keys(base.stages)) for (const k of ["state", "rounds"]) assert.equal(mixed.stages[s][k], base.stages[s][k]);
  assert.equal(run(["--ledger", ledger(MIXED()), "--json"]).code, 0);
});

test("RCM-15 a stopped mixed-provider run still reports partial with the stop reason, and the full card still names the stage models", () => {
  const o = MIXED();
  o.stopped = true; o.stop_reason = "build failed twice"; o.stages.pr = stage("pending", null, 0, 0);
  const j = json(o);
  assert.equal(j.outcome, "partial");
  assert.equal(j.stop_reason, "build failed twice");
  assert.match(card(o), /host-b|Qwen/, "full card still shows the stage models");
});
