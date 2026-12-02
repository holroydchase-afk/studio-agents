// Failing-first tests: the pipeline ledger carries provider, weights, model, cost_usd, retries and stop
// (docs/product/SPEC-LEDGER-PROVIDER.md, LGP-1..20). Red until the engineer builds it.
// Writer: `pipeline-run done STAGE --receipt row.json` (a runner receipt row as is) or the flags
// --provider --weights --model --cost-usd --retries --stop. Reader: tools/run-receipt.mjs shows retries and stop.
// PIPE-n / FDT-n / RECEIPT-n / RCM-n are not repeated here. Secret-shaped fixtures are assembled from parts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PIPE = path.join(ROOT, "tools", "pipeline-run.mjs");
const RECEIPT = path.join(ROOT, "tools", "run-receipt.mjs");
const RUNNER = path.join(ROOT, "tools", "agent-runner.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-provider-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];

// ---------- writer helpers ----------
const spawn = (tool, args, env = {}) => { const r = spawnSync(process.execPath, [tool, ...args], { cwd: tmp, encoding: "utf8", timeout: 30000, env: { ...process.env, ...env } }); return { code: r.status, out: r.stdout || "", err: r.stderr || "" }; };
const pipe = (args, env) => spawn(PIPE, args, env);
const okr = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const SPEC = "```spec\nverdict: ready\nbet: A tiny ledger keeps the stages honest; the stop rules trip in tests\n" +
  "step: M1.1 | write the ledger | tests PIPE-1 pass | 1 session\ncriterion: PIPE-1 | auto | Given a fresh ledger, then status shows 5 stages\n" +
  "risk: Stages run out of order | PIPE-1\nhandoff: qa-tdd | failing tests for PIPE-1 | red for the right reason\n```\n";
const QA_GREEN = "```qa\nverdict: green\nsuite: unit | npm test | 42/0 42/0 42/0\n```\n";

function fresh(lane = "logic") {
  const dir = path.join(tmp, `w${n++}`);
  fs.mkdirSync(dir, { recursive: true });
  const e = { dir, ledger: path.join(dir, "ledger.json"), root: path.join(dir, "root") };
  okr(pipe(["init", "--ledger", e.ledger, "--lane", lane, "--touches", "non-live", "--root", e.root]));
  return e;
}
const blockFile = (e, stage) => { const p = path.join(e.dir, `${stage}.md`); fs.writeFileSync(p, stage === "staff-pm" ? SPEC : stage === "verify" ? QA_GREEN : `${stage} block\ntext\n`); return p; };
const start = (e, stage) => pipe(["start", stage, "--ledger", e.ledger, "--root", e.root]);
const done = (e, stage, extra = [], env) => pipe(["done", stage, "--ledger", e.ledger, "--block", blockFile(e, stage), ...extra], env);
const pass = (e, stage, extra = []) => { okr(start(e, stage)); okr(done(e, stage, extra)); };
// A ledger with every stage before `stage` done and `stage` started.
function readyFor(stage, lane = "logic") {
  const e = fresh(lane);
  for (const s of STAGES) { if (s === stage) break; if (lane !== "logic" && (s === "tests-pre" || s === "build")) continue; pass(e, s); }
  okr(start(e, stage));
  return e;
}
const rowFile = (e, row) => { const p = path.join(e.dir, `row${n++}.json`); fs.writeFileSync(p, typeof row === "string" ? row : JSON.stringify(row)); return p; };
const ledgerOf = (e) => JSON.parse(fs.readFileSync(e.ledger, "utf8"));
const bytes = (e) => fs.readFileSync(e.ledger, "utf8");
const status = (e) => { const r = okr(pipe(["status", "--ledger", e.ledger, "--json"])); return JSON.parse(r.out); };

const ROW = { stage: "build", provider: "host-b", model: "Qwen/Qwen3-32B", weights: "open", tokens: 1200, cost_usd: 0.25, retries: 2, stop: "done" };
const NEW_KEYS = ["provider", "weights", "cost_usd", "retries", "stop"];

// A refused done: exit 2, nothing on stdout, one reason, no stack, the value never echoed, ledger byte-for-byte unchanged.
function refusedDone(e, stage, args, secrets = []) {
  const before = bytes(e);
  const r = done(e, stage, args);
  assert.equal(r.code, 2, `expected exit 2, got ${r.code}: ${r.out}${r.err}`);
  assert.equal(r.out, "", "nothing on stdout");
  assert.doesNotMatch(r.err, /\n\s+at |node:internal/, "no stack");
  assert.ok(r.err.trim().length > 0, "a reason");
  for (const s of secrets) assert.ok(!(r.out + r.err).includes(s), "the refused value is never echoed");
  assert.equal(bytes(e), before, "the ledger is left byte-for-byte as it was");
}

// ---------- LGP-1..4 writer ----------
test("LGP-1 done --receipt records the runner row's provider, model, weights, tokens, cost, retries and stop", () => {
  const e = readyFor("build");
  okr(done(e, "build", ["--receipt", rowFile(e, ROW)]));
  const s = ledgerOf(e).stages.build;
  assert.equal(s.state, "done");
  assert.deepEqual([s.provider, s.model, s.weights, s.tokens, s.cost_usd, s.retries, s.stop], ["host-b", "Qwen/Qwen3-32B", "open", 1200, 0.25, 2, "done"]);
  for (const other of STAGES.filter((x) => x !== "build")) for (const k of NEW_KEYS) assert.ok(!(k in ledgerOf(e).stages[other]), `${other} has no ${k}`);
});

test("LGP-2 the flags record the same fields as a receipt row, and each flag works alone", () => {
  const e = readyFor("build");
  okr(done(e, "build", ["--provider", "host-b", "--weights", "open", "--model", "Qwen/Qwen3-32B", "--cost-usd", "0.25", "--retries", "2", "--stop", "done", "--tokens", "1200"]));
  const s = ledgerOf(e).stages.build;
  assert.deepEqual([s.provider, s.model, s.weights, s.tokens, s.cost_usd, s.retries, s.stop], ["host-b", "Qwen/Qwen3-32B", "open", 1200, 0.25, 2, "done"]);
  for (const [flag, val, key, want] of [["--provider", "host-b", "provider", "host-b"], ["--weights", "closed-api", "weights", "closed-api"], ["--model", "llama3.1:70b", "model", "llama3.1:70b"],
    ["--cost-usd", "0", "cost_usd", 0], ["--retries", "0", "retries", 0], ["--stop", "done", "stop", "done"]]) {
    const x = readyFor("build");
    okr(done(x, "build", [flag, val]));
    assert.equal(ledgerOf(x).stages.build[key], want, `${flag} alone`);
  }
});

test("LGP-3 a done with none of the new inputs writes the ledger byte-identical to today, with no new keys", () => {
  const e = fresh("docs");
  const env = { PIPELINE_NOW: "2026-12-01T10:00:00Z" };
  okr(pipe(["start", "staff-pm", "--ledger", e.ledger, "--root", e.root, "--model", "sonnet"], env));
  okr(done(e, "staff-pm", ["--tokens", "100"], env));
  const plain = { state: "pending", model: null, tokens: 0, rounds: 0, failures: 0, bugs: {} };
  const expected = {
    version: 1, lane: "docs", touches: "non-live", stopped: false, stop_reason: null,
    stages: {
      "staff-pm": { state: "done", model: "sonnet", tokens: 100, rounds: 0, failures: 0, bugs: {}, started_at: "2026-12-01T10:00:00.000Z", finished_at: "2026-12-01T10:00:00.000Z" },
      "tests-pre": { ...plain, state: "skipped" }, build: { ...plain, state: "skipped" },
      verify: { ...plain, verdict: null }, pr: { ...plain },
    },
  };
  assert.equal(bytes(e), JSON.stringify(expected, null, 2) + "\n");
});

test("LGP-4 a ledger holding an open-weight stage still works: status shows the keys on that stage only, and the next stage can start", () => {
  const e = readyFor("build");
  okr(done(e, "build", ["--receipt", rowFile(e, ROW)]));
  const s = status(e);
  assert.deepEqual([s.stages.build.provider, s.stages.build.model, s.stages.build.retries, s.stages.build.stop], ["host-b", "Qwen/Qwen3-32B", 2, "done"]);
  for (const other of STAGES.filter((x) => x !== "build")) for (const k of NEW_KEYS) assert.ok(!(k in s.stages[other]), `status ${other} has no ${k}`);
  okr(start(e, "verify"));
});

// ---------- LGP-5..7 runner rows, stop rules ----------
async function runnerRows() {
  const mod = await import(pathToFileURL(RUNNER).href);
  const cfgDir = path.join(tmp, `cfg${n++}`);
  fs.mkdirSync(cfgDir, { recursive: true });
  const file = path.join(cfgDir, "stages.json");
  fs.writeFileSync(file, JSON.stringify({
    product: "Example Product", providers: {},
    stages: {
      "staff-pm": { agent: "runner-staff-pm", adapter: "claude-code", model: "sonnet" },
      build: { agent: "runner-build", adapter: "host-b", model: "Qwen/Qwen3-32B", weights: "open" },
    },
  }));
  const sc = mod.loadStageConfig(file);
  const mk = (stop, retries) => ({ "claude-code": async () => ({ stop: "done", steps: 2, usage: { input: 70, output: 30 }, cost_usd: 0.0123, retries: 0, final: "ok" }),
    "host-b": async () => ({ stop, steps: 3, usage: { input: 900, output: 300 }, cost_usd: 0.25, retries, final: "built" }) });
  const common = { stagesConfig: sc, task: "t", env: {}, tools: {}, transport: async () => { throw new Error("no HTTP"); }, sleep: async () => {} };
  const pipeline = await mod.runPipeline({ ...common, order: ["staff-pm", "build"], adapters: mk("done", 1) });
  const stage = async (stop) => (await mod.runStage({ ...common, stage: "build", adapters: mk(stop, 0) })).receipt;
  return { pipeline, stage };
}

test("LGP-5 receipt rows from runStage and runPipeline go into done as returned, with no translation", async () => {
  const { pipeline } = await runnerRows();
  const [pm, build] = pipeline.receipt.stages;
  const e = fresh();
  okr(start(e, "staff-pm"));
  okr(done(e, "staff-pm", ["--receipt", rowFile(e, pm)]));
  pass(e, "tests-pre");
  okr(start(e, "build"));
  okr(done(e, "build", ["--receipt", rowFile(e, build)]));
  const l = ledgerOf(e).stages;
  assert.deepEqual([l["staff-pm"].provider, l["staff-pm"].model, l["staff-pm"].weights, l["staff-pm"].tokens, l["staff-pm"].stop], ["claude-code", "sonnet", "closed-api", 100, "done"]);
  assert.deepEqual([l.build.provider, l.build.model, l.build.weights, l.build.tokens, l.build.cost_usd, l.build.retries, l.build.stop], ["host-b", "Qwen/Qwen3-32B", "open", 1200, 0.25, 1, "done"]);
});

test("LGP-6 a row whose stop is cost-cap, step-limit or failed is recorded, trips the stop rules and blocks the next stage", async () => {
  const { stage } = await runnerRows();
  for (const stop of ["cost-cap", "step-limit", "failed"]) {
    const row = await stage(stop);
    assert.equal(row.stop, stop, "control: the runner reports this stop");
    const e = readyFor("build");
    const r = done(e, "build", ["--receipt", rowFile(e, row)]);
    assert.equal(r.code, 1, `${stop}: expected exit 1, got ${r.code}: ${r.out}${r.err}`);
    assert.match(r.err, new RegExp(`build.*${stop}|${stop}.*build`));
    const s = ledgerOf(e);
    assert.equal(s.stages.build.stop, stop);
    assert.equal(s.stages.build.provider, "host-b");
    assert.equal(s.stopped, true);
    assert.match(String(s.stop_reason), new RegExp(`build.*${stop}|${stop}.*build`));
    assert.equal(start(e, "verify").code, 1, "the next stage cannot start");
  }
});

test("LGP-7 stop done with retries above 0 is recorded and is not a trip", () => {
  const e = readyFor("build");
  okr(done(e, "build", ["--receipt", rowFile(e, { ...ROW, retries: 3, stop: "done" })]));
  const l = ledgerOf(e);
  assert.equal(l.stopped, false);
  assert.deepEqual([l.stages.build.retries, l.stages.build.stop], [3, "done"]);
  okr(start(e, "verify"));
});

// ---------- LGP-8..13 refusals ----------
const KEY = ["api", "key"].join("_") + "=" + "abcdefgh12345678";
const SECRETS = [["sk", "abcdefghijklmnopqrstuvwxyz123456"].join("-"), "hf_" + "a1B2c3D4e5".repeat(4), "Bearer abcdefghijklmnop12345678", KEY,
  ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "abcdefghijklmnopqrstuv"].join(".")];
const PATHY = ["/home/someone/models/q.gguf", "../../etc/passwd", "~/m/x", "C:\\models\\llama.bin", "a/b/c", "./local", "a..b"];
const URLS = ["https://host-b.example/v1", "file:///m/x"];
const BAD_ID = [...PATHY, ...URLS, ...SECRETS, "has space", "line\nbreak", "ctl\u0007char", "x".repeat(101)];

test("LGP-8 an unsafe model or provider is refused by receipt and by flag: exit 2, value never echoed, ledger unchanged", () => {
  const ctl = readyFor("build");
  okr(done(ctl, "build", ["--receipt", rowFile(ctl, { ...ROW, model: "x".repeat(100) })])); // control: 100 characters is the limit
  for (const v of BAD_ID) {
    for (const field of ["model", "provider"]) {
      const e = readyFor("build");
      refusedDone(e, "build", ["--receipt", rowFile(e, { ...ROW, [field]: v })], [v, v.slice(0, 12)]);
      const f = readyFor("build");
      refusedDone(f, "build", [`--${field}`, v], [v, v.slice(0, 12)]);
    }
  }
  const sp = readyFor("build");
  refusedDone(sp, "build", ["--receipt", rowFile(sp, { ...ROW, provider: "host b" })]);
});

test("LGP-9 an unsafe stop is refused; an unknown but safe stop word is accepted and shown", () => {
  for (const v of [...PATHY, ...URLS, ...SECRETS, "", "two words", "x".repeat(41), "tab\there"]) {
    const e = readyFor("build");
    refusedDone(e, "build", ["--receipt", rowFile(e, { ...ROW, stop: v })], v ? [v, v.slice(0, 12)] : []);
    const f = readyFor("build");
    refusedDone(f, "build", ["--stop", v], v ? [v, v.slice(0, 12)] : []);
  }
  const e = readyFor("build");
  const r = done(e, "build", ["--receipt", rowFile(e, { ...ROW, stop: "quota-hit" })]);
  assert.equal(r.code, 1, "a stop other than done trips the stop rules");
  assert.equal(ledgerOf(e).stages.build.stop, "quota-hit");
});

test("LGP-10 bad weights, retries and cost_usd are refused; 0, 0 and null are valid", () => {
  const bad = [{ weights: "mostly-open" }, { weights: "" }, { weights: 1 }, { retries: -1 }, { retries: 1.5 }, { retries: "2" }, { retries: null },
    { cost_usd: -1 }, { cost_usd: "1" }, { cost_usd: {} }, { cost_usd: true }, { cost_usd: [] }, { tokens: -1 }, { tokens: 1.5 }, { tokens: "5" }];
  for (const patch of bad) { const e = readyFor("build"); refusedDone(e, "build", ["--receipt", rowFile(e, { ...ROW, ...patch })]); }
  const nan = readyFor("build");
  refusedDone(nan, "build", ["--receipt", rowFile(nan, JSON.stringify(ROW).replace('"cost_usd":0.25', '"cost_usd":NaN'))]);
  // JSON.stringify turns 1e999 into null (a valid cost), so write the raw text to keep the bad case distinct.
  for (const key of ["retries", "cost_usd"]) {
    const e = readyFor("build");
    refusedDone(e, "build", ["--receipt", rowFile(e, JSON.stringify({ ...ROW, [key]: "@@" }).replace('"@@"', "1e999"))]);
  }
  for (const [flag, v] of [["--retries", "-1"], ["--retries", "1.5"], ["--retries", "abc"], ["--retries", "1e999"], ["--cost-usd", "-1"], ["--cost-usd", "NaN"], ["--cost-usd", "abc"], ["--cost-usd", "1e999"], ["--weights", "mostly-open"], ["--weights", ""]]) {
    const e = readyFor("build");
    refusedDone(e, "build", [flag, v]);
  }
  const good = readyFor("build");
  okr(done(good, "build", ["--receipt", rowFile(good, { ...ROW, retries: 0, cost_usd: 0 })]));
  assert.deepEqual([ledgerOf(good).stages.build.retries, ledgerOf(good).stages.build.cost_usd], [0, 0]);
  const nul = readyFor("build");
  okr(done(nul, "build", ["--receipt", rowFile(nul, { ...ROW, cost_usd: null })]));
  assert.equal(ledgerOf(nul).stages.build.cost_usd, null);
});

test("LGP-11 a row that is not JSON, an array or missing is refused; extra fields are ignored and never stored or printed", () => {
  for (const content of ["{not json", "[1,2]", "null", "42", ""]) { const e = readyFor("build"); refusedDone(e, "build", ["--receipt", rowFile(e, content)]); }
  const m = readyFor("build");
  refusedDone(m, "build", ["--receipt", path.join(m.dir, "no-such-row.json")]);
  const e = readyFor("build");
  const extra = { ...ROW, base_url: "https://host-b.example/v1", api_key_env: "HOST_B_KEY", headers: { authorization: "Bearer zzzzzzzzzzzzzzzzzz" }, api_key: "zzzzzzzzzzzzzzzzzz" };
  const r = okr(done(e, "build", ["--receipt", rowFile(e, extra)]));
  const all = bytes(e) + r.out + r.err;
  for (const bad of ["host-b.example", "HOST_B_KEY", "zzzzzzzz", "authorization", "https://", "base_url", "api_key"]) assert.ok(!all.includes(bad), `${bad} was stored or printed`);
  assert.equal(ledgerOf(e).stages.build.provider, "host-b");
});

test("LGP-12 a row for another stage, or a row and a flag that disagree, are refused; agreeing values are fine", () => {
  const e = readyFor("build");
  refusedDone(e, "build", ["--receipt", rowFile(e, { ...ROW, stage: "verify" })]);
  const w = readyFor("verify");
  refusedDone(w, "verify", ["--receipt", rowFile(w, ROW)]);
  const a = readyFor("build");
  refusedDone(a, "build", ["--receipt", rowFile(a, { ...ROW, stop: "cost-cap" }), "--stop", "done"]);
  const b = readyFor("build");
  refusedDone(b, "build", ["--receipt", rowFile(b, ROW), "--tokens", "5"]);
  const c = readyFor("build");
  refusedDone(c, "build", ["--receipt", rowFile(c, ROW), "--provider", "other-host"]);
  const g = readyFor("build");
  okr(done(g, "build", ["--receipt", rowFile(g, ROW), "--stop", "done", "--tokens", "1200", "--provider", "host-b"]));
  assert.equal(ledgerOf(g).stages.build.tokens, 1200);
});

test("LGP-13 tokens null is accepted only with a provider, stays null, and the receipt says not measured", () => {
  const e = readyFor("build");
  okr(done(e, "build", ["--receipt", rowFile(e, { ...ROW, tokens: null, cost_usd: null })]));
  assert.equal(ledgerOf(e).stages.build.tokens, null);
  assert.equal(status(e).stages.build.tokens, null);
  okr(start(e, "verify"));
  const { tokens: _t, provider: _p, ...noProvider } = { ...ROW, tokens: null };
  const x = readyFor("build");
  refusedDone(x, "build", ["--receipt", rowFile(x, { ...noProvider, tokens: null })]);
  const card = okr(spawn(RECEIPT, ["--ledger", e.ledger])).out;
  assert.match(card.split("\n").find((l) => l.startsWith("- build:")) || "", /tokens not measured/);
});

// ---------- receipt helpers ----------
const stg = (state, model, tokens, rounds, extra = {}) => ({ state, model, tokens, rounds, failures: 0, bugs: {}, ...extra });
const ledgerObj = () => ({
  version: 1, lane: "logic", touches: "non-live", stopped: false, stop_reason: null,
  stages: { "staff-pm": stg("done", "sonnet", 4000, 1), "tests-pre": stg("done", "opus", 3000, 0), build: stg("done", "opus", 20000, 2),
    verify: { ...stg("done", "haiku", 2500, 1), verdict: "green" }, pr: stg("done", "sonnet", 1500, 0) },
});
const withStage = (o, name, patch) => { o.stages[name] = { ...o.stages[name], ...patch }; return o; };
const lfile = (o) => { const p = path.join(tmp, `${n++}-r.json`); fs.writeFileSync(p, JSON.stringify(o)); return p; };
const rcpt = (o, extra = []) => spawn(RECEIPT, ["--ledger", lfile(o), ...extra]);
const rjson = (o, extra = []) => JSON.parse(okr(rcpt(o, [...extra, "--json"])).out);
const rcard = (o, extra = []) => okr(rcpt(o, extra)).out;
const line = (text, name) => text.split("\n").find((l) => l.startsWith(`- ${name}:`)) || "";
const rrefused = (o, secrets = []) => {
  const r = rcpt(o);
  assert.equal(r.code, 2, `expected exit 2, got ${r.code}: ${r.out}${r.err}`);
  assert.equal(r.out, "", "nothing on stdout");
  assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/, "no stack");
  for (const s of secrets) assert.ok(!r.err.includes(s), "the refused value is never echoed");
};

test("LGP-14 end to end: rows written through done show up in run-receipt with exact retries and cost totals", () => {
  const e = fresh();
  const rows = [
    { stage: "staff-pm", provider: "vendor-a", model: "sonnet", weights: "closed-api", tokens: 4000, cost_usd: 0.5, retries: 0, stop: "done" },
    { stage: "tests-pre", provider: "host-b", model: "Qwen/Qwen3-32B", weights: "open", tokens: 3000, cost_usd: 0.125, retries: 2, stop: "done" },
    { stage: "build", provider: "host-b", model: "Qwen/Qwen3-32B", weights: "open", tokens: 20000, cost_usd: 0.0625, retries: 1, stop: "done" },
    { stage: "verify", provider: "vendor-a", model: "haiku", weights: "closed-api", tokens: 2500, cost_usd: 0.0625, retries: 0, stop: "done" },
    { stage: "pr", provider: "vendor-a", model: "sonnet", weights: "closed-api", tokens: 1500, cost_usd: 0, retries: 0, stop: "done" },
  ];
  for (const row of rows) { okr(start(e, row.stage)); okr(done(e, row.stage, ["--receipt", rowFile(e, row)])); }
  const j = JSON.parse(okr(spawn(RECEIPT, ["--ledger", e.ledger, "--json"])).out);
  for (const row of rows) {
    const s = j.stages[row.stage];
    assert.deepEqual([s.provider, s.model, s.weights, s.cost_usd, s.retries, s.stop, s.tokens], [row.provider, row.model, row.weights, row.cost_usd, row.retries, row.stop, row.tokens], row.stage);
  }
  assert.equal(j.totals.retries, 3);
  assert.equal(j.totals.cost_usd, 0.75);
  assert.deepEqual(j.by_provider, { "vendor-a": { tokens: 8000, cost_usd: 0.5625 }, "host-b": { tokens: 23000, cost_usd: 0.1875 } });
  assert.equal(j.outcome, "complete");
});

test("LGP-15 the card's stage line shows retries and stop for a stage that has them, and nothing for one that does not", () => {
  const o = withStage(withStage(ledgerObj(), "build", { retries: 2, stop: "done" }), "verify", { retries: 0, stop: "done" });
  const text = rcard(o);
  assert.match(line(text, "build"), /retries 2/);
  assert.match(line(text, "build"), /stop: done/);
  assert.match(line(text, "verify"), /retries 0/);
  for (const s of ["staff-pm", "tests-pre", "pr"]) assert.doesNotMatch(line(text, s), /retries|stop:/, `${s} has neither`);
  const j = rjson(o);
  assert.deepEqual([j.stages.build.retries, j.stages.build.stop], [2, "done"]);
  assert.ok(!("retries" in j.stages["staff-pm"]) && !("stop" in j.stages["staff-pm"]));
});

test("LGP-16 a stage that stopped on a cap makes the outcome partial even when the run was not stopped; retries alone do not", () => {
  const capped = withStage(ledgerObj(), "build", { retries: 1, stop: "cost-cap" });
  const j = rjson(capped);
  assert.equal(j.outcome, "partial");
  assert.match(j.outcome_reason, /build/);
  assert.match(j.outcome_reason, /cost-cap/);
  assert.match(line(rcard(capped), "build"), /stop: cost-cap/);
  const retried = withStage(ledgerObj(), "build", { retries: 3, stop: "done" });
  assert.equal(rjson(retried).outcome, "complete");
  assert.equal(rjson(ledgerObj()).outcome, "complete", "control");
});

test("LGP-17 a bad retries or stop in the ledger makes it unusable (exit 2), and the value is never echoed", () => {
  for (const retries of [-1, 1.5, "2", true, null, {}]) rrefused(withStage(ledgerObj(), "build", { retries }));
  for (const stop of [...PATHY, ...URLS, ...SECRETS, "", "two words", "ctl\u0007x", "x".repeat(41), 7]) rrefused(withStage(ledgerObj(), "build", { stop }), typeof stop === "string" && stop ? [stop, stop.slice(0, 12)] : []);
  assert.equal(rcpt(withStage(ledgerObj(), "build", { retries: 0, stop: "quota-hit" })).code, 0, "control: a safe unknown word is fine");
});

test("LGP-18 a ledger with none of the new fields gives today's output; retries and stop alone do not switch on provider totals", () => {
  const legacy = rjson(ledgerObj());
  for (const k of ["retries", "stop"]) assert.ok(!(k in legacy.totals) && STAGES.every((s) => !(k in legacy.stages[s])), `legacy has no ${k}`);
  assert.deepEqual(Object.keys(legacy.totals), ["tokens", "rounds"]);
  assert.ok(!("by_provider" in legacy));
  assert.doesNotMatch(rcard(ledgerObj()), /retries|stop:/);
  const only = withStage(ledgerObj(), "build", { retries: 2, stop: "done" });
  const j = rjson(only);
  assert.ok(!("by_provider" in j), "no by_provider from retries/stop alone");
  assert.ok(!("cost_usd" in j.totals), "no totals.cost_usd from retries/stop alone");
  assert.equal(j.totals.retries, 2);
});

const BLIND_MIXED = (provider, model, weights, cost) => {
  let o = ledgerObj();
  o = withStage(o, "build", { provider, model, weights, cost_usd: cost, retries: 2, stop: "done" });
  o = withStage(o, "verify", { provider, model, weights, cost_usd: cost, retries: 0, stop: "cost-cap" });
  return o;
};
test("LGP-19 blind mode keeps two bare counts and nothing that names the arm", () => {
  const a = BLIND_MIXED("host-b", "Qwen/Qwen3-32B", "open", 0.25);
  const b = BLIND_MIXED("vendor-a", "sonnet", "closed-api", 4.5);
  for (const extra of [[], ["--json"]]) {
    const x = rcard(a, ["--blind", ...extra]), y = rcard(b, ["--blind", ...extra]);
    assert.equal(x, y, `byte-identical blind output with ${extra}`);
    for (const bad of ["host-b", "Qwen", "weights", "0.25", "$", "cost-cap", "build", "verify", "tests-pre"]) assert.ok(!x.includes(bad), `${bad} leaked in blind ${extra}`);
  }
  const j = rjson(a, ["--blind"]);
  assert.deepEqual([j.retried_stages, j.capped_stages], [1, 1]);
  const out = path.join(tmp, `${n++}-blind.json`);
  okr(spawn(RECEIPT, ["--ledger", lfile(a), "--blind", "--json", "--out", out]));
  assert.deepEqual([JSON.parse(fs.readFileSync(out, "utf8")).retried_stages, JSON.parse(fs.readFileSync(out, "utf8")).capped_stages], [1, 1]);
  const legacyBlind = rjson(ledgerObj(), ["--blind"]);
  assert.ok(!("retried_stages" in legacyBlind) && !("capped_stages" in legacyBlind), "no new keys when the ledger has neither field");
  const legacyCard = rcard(ledgerObj(), ["--blind"]);
  assert.doesNotMatch(legacyCard, /retried|capped/i);
});

test("LGP-20 a stage that finished clean (retries 0, stop done) is not marked: same outcome as without the fields, counts are 0", () => {
  const clean = withStage(ledgerObj(), "build", { retries: 0, stop: "done" });
  const base = rjson(ledgerObj());
  const j = rjson(clean);
  assert.equal(j.outcome, base.outcome);
  assert.equal(j.outcome_reason, base.outcome_reason);
  const b = rjson(clean, ["--blind"]);
  assert.deepEqual([b.retried_stages, b.capped_stages], [0, 0]);
});
