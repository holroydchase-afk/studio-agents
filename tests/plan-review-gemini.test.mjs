// Failing-first tests for PRG-1..PRG-8 (docs/product/SPEC-PLAN-REVIEW-GEMINI.md): a Gemini peer review of a plan file.
// No network and no real key: fetchImpl is injected for the library tests; CLI tests use --plan, a missing key,
// a refusal before any call, or a preloaded fetch stub (NODE_OPTIONS --import) that records calls and opens no socket.
// Fake keys are built at runtime. `now` returns milliseconds. Pinned API (the engineer follows these names and shapes):
//   resolveRoute("gemini-hydrogen", env) (tools/model-call.mjs) -> {ok:true, provider:"google", model:"gemini-4-hydrogen", verified:false}
//   reviewPlan({planPath, env, fetchImpl, now, cwd = process.cwd(), maxUsd}) ->
//       {status:"ok", reviewPath:<absolute>, model, cost_usd, text} | {status:"not-run", reason, exit}
//       exit: 2 usage-like refusal (not .md, empty plan), 3 key missing, 1 everything else.
//   CLI: node tools/plan-review-gemini.mjs --plan|--run <plan.md> [--max-usd N]; --run prints the result JSON on
//       stdout and the model-call privacy note on stderr; --plan prints text and makes no call.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL_CALL = path.join(ROOT, "tools", "model-call.mjs");
const TOOL = path.join(ROOT, "tools", "plan-review-gemini.mjs");
const loadMC = () => import(pathToFileURL(MODEL_CALL).href);
const load = () => import(pathToFileURL(TOOL).href);

const KEY = ["fk", "gem", "0123456789abcdef"].join("-");
const ENV = { GEMINI_API_KEY: KEY };
const NOW = () => Date.UTC(2026, 11, 12, 9, 30, 0); // 2026-12-12
const PLAN_MARK = "PLAN-UNIQUE-SENTENCE-7731";
const PLAN_TEXT = `# Plan: ship the thing\n\n${PLAN_MARK}\n\nStep 1: write failing tests first.\n`;
const FOOTER = "Claude's call: (adopted / dropped, and why) — to be filled by the author before Chase approves";
const REPLY = "Verdict: Fix first\n1. Add a rollback step.\nchallenge: users will read the plan.";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const googleOk = (text = REPLY) =>
  json({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40, totalTokenCount: 160 } });
const spy = (impl) => { const calls = []; const f = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return impl(url, init); }; f.calls = calls; return f; };
const okFetch = (text) => spy(() => googleOk(text));
const sent = (f) => JSON.parse(f.calls[0].init.body);
const sentSystem = (f) => sent(f).systemInstruction.parts.map((p) => p.text).join("\n");
const sentUser = (f) => sent(f).contents.map((c) => c.parts.map((p) => p.text).join("")).join("\n");

// A fresh project folder (the cwd for the tool) holding plan.md. Returns paths.
function project(planText = PLAN_TEXT, name = "plan.md") {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prg-")));
  const planPath = path.join(dir, name);
  fs.writeFileSync(planPath, planText);
  return { dir, planPath };
}
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const files = (dir) => fs.readdirSync(dir).sort();
const cli = (args, env = {}, cwd) => spawnSync(process.execPath, [TOOL, ...args], {
  encoding: "utf8", cwd,
  env: { PATH: process.env.PATH, HTTPS_PROXY: "http://127.0.0.1:1", HTTP_PROXY: "http://127.0.0.1:1", ...env },
});
function stubFetch(dir, mode) {
  const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), "prg-stub-"));
  const file = path.join(stubDir, "stub-fetch.mjs");
  const log = path.join(stubDir, "fetch.log"); fs.writeFileSync(log, "");
  fs.writeFileSync(file, `
import fs from "node:fs";
// Retry waits (PRG-9) would take minutes: run the three default delays at once, and record them. Other timers are untouched.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => {
  if ([30000, 120000, 300000].includes(ms)) { fs.appendFileSync(process.env.FAKE_FETCH_LOG + ".delays", ms + "\\n"); return realSetTimeout(fn, 0, ...a); }
  return realSetTimeout(fn, ms, ...a);
};
globalThis.fetch = async (url, init = {}) => {
  fs.appendFileSync(process.env.FAKE_FETCH_LOG, JSON.stringify({ url: String(url), headers: init.headers ?? {} }) + "\\n");
  const mode = process.env.FAKE_FETCH_MODE;
  const n = fs.readFileSync(process.env.FAKE_FETCH_LOG, "utf8").split("\\n").filter(Boolean).length; // this call's 1-based number
  if (/^[0-9]{3}$/.test(mode) && mode !== "500") return new Response("overloaded " + (process.env.GEMINI_API_KEY ?? ""), { status: Number(mode) });
  if (mode === "503x2" && n <= 2) return new Response("overloaded " + (process.env.GEMINI_API_KEY ?? ""), { status: 503 });
  if (process.env.FAKE_FETCH_MODE === "500") return new Response("upstream says " + (process.env.GEMINI_API_KEY ?? ""), { status: 500 });
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Verdict: Go\\nchallenge: " + (process.env.ECHO_KEY === "1" ? process.env.GEMINI_API_KEY : "none") }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 } }), { status: 200 });
};
`);
  return { env: { NODE_OPTIONS: "--import=" + pathToFileURL(file).href, FAKE_FETCH_LOG: log, FAKE_FETCH_MODE: mode }, calls: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length,
    delays: () => (fs.existsSync(log + ".delays") ? fs.readFileSync(log + ".delays", "utf8").split("\n").filter(Boolean).map(Number) : []) };
}

// ---------------------------------------------------------------- PRG-1 alias
// PRG-10: gemini-4-hydrogen was run live through generateContent on 2026-12-13 (free tier, one real review), so the alias is verified.
test("PRG-1 PRG-10 gemini-hydrogen resolves to google gemini-4-hydrogen and is verified (live check 2026-12-13)", async () => {
  const { resolveRoute } = await loadMC();
  const r = resolveRoute("gemini-hydrogen", ENV, {});
  assert.equal(r.ok, true);
  assert.equal(r.provider, "google");
  assert.equal(r.model, "gemini-4-hydrogen");
  assert.equal(r.keyEnv, "GEMINI_API_KEY");
  assert.equal(r.verified, true);
  assert.equal(r.free, true);
});

test("PRG-1 the raw id google:gemini-4-hydrogen is accepted like the defaults; other google ids stay refused", async () => {
  const { resolveRoute } = await loadMC();
  const ok = resolveRoute("google:gemini-4-hydrogen", ENV, {});
  assert.equal(ok.ok, true);
  assert.equal(ok.model, "gemini-4-hydrogen");
  for (const bad of ["google:gemini-4-Hydrogen", "google:gemini-4-hydrogen-pro", "openrouter:gemini-4-hydrogen"]) {
    const r = resolveRoute(bad, { ...ENV, OPENROUTER_API_KEY: "x".repeat(8) }, {});
    assert.equal(r.ok, false, bad);
    assert.equal(r.exit, 2, bad);
  }
});

test("PRG-1 strict lowercase and provider rules still apply to the new alias", async () => {
  const { resolveRoute } = await loadMC();
  for (const bad of ["Gemini-Hydrogen", "gemini-hydrogen ", "GEMINI-HYDROGEN", "gemini-hydrogen2"]) {
    const r = resolveRoute(bad, ENV, {});
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.equal(r.exit, 2, JSON.stringify(bad));
  }
  const forced = resolveRoute("gemini-hydrogen", { ...ENV, OPENROUTER_API_KEY: "y".repeat(8) }, { provider: "openrouter" });
  assert.equal(forced.ok, false);
  assert.equal(forced.exit, 2);
  const none = resolveRoute("gemini-hydrogen", {}, {});
  assert.equal(none.exit, 3);
  assert.equal(none.reason, "GEMINI_API_KEY not set");
});

test("PRG-1 existing aliases and byLabel are unchanged", async () => {
  const { resolveRoute, byLabel } = await loadMC();
  assert.equal(resolveRoute("gemini", ENV, {}).model, "gemini-3.5-flash-lite");
  assert.equal(resolveRoute("gemini", ENV, {}).verified, true);
  assert.equal(byLabel("gemini"), "by:gemini");
  assert.equal(byLabel("qwen"), "by:qwen");
  assert.equal(byLabel("gemini-hydrogen"), null);
});

test("PRG-1 PRG-10 model-call --plan for gemini-hydrogen no longer says UNVERIFIED and makes no network call", () => {
  const r = spawnSync(process.execPath, [MODEL_CALL, "--plan", "--model", "gemini-hydrogen", "--prompt", "hi"], {
    encoding: "utf8", env: { PATH: process.env.PATH, HTTPS_PROXY: "http://127.0.0.1:1" },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /gemini-4-hydrogen/);
  assert.doesNotMatch(r.stdout, /UNVERIFIED/i);
  assert.match(r.stdout, /no network call made/);
});

test("PRG-10 the alias flip is only for gemini-hydrogen: other unverified aliases still say UNVERIFIED, and the raw id behaves as before", async () => {
  const { resolveRoute } = await loadMC();
  assert.equal(resolveRoute("qwen", { DASHSCOPE_API_KEY: "q".repeat(8) }, {}).verified, false);
  const raw = resolveRoute("google:gemini-4-hydrogen", ENV, {});
  assert.equal(raw.ok, true);
  assert.equal(raw.model, "gemini-4-hydrogen");
  assert.equal(raw.verified, true);
  const r = spawnSync(process.execPath, [MODEL_CALL, "--plan", "--model", "qwen", "--prompt", "hi"], {
    encoding: "utf8", env: { PATH: process.env.PATH, DASHSCOPE_API_KEY: "q".repeat(8), HTTPS_PROXY: "http://127.0.0.1:1" },
  });
  assert.match(r.stdout, /UNVERIFIED/);
});

// ---------------------------------------------------------------- PRG-2 reviewer call
test("PRG-2 reviewPlan sends the plan through gemini-hydrogen: one request, google host, model in the URL, key only in a header", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = okFetch();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(f.calls.length, 1);
  const { url, init } = f.calls[0];
  assert.equal(new URL(url).host, "generativelanguage.googleapis.com");
  assert.match(url, /models\/gemini-4-hydrogen:generateContent/);
  assert.ok(!url.includes(KEY));
  assert.equal(init.headers["x-goog-api-key"], KEY);
  assert.ok(sentUser(f).includes(PLAN_MARK), "the plan text is the user message");
});

test("PRG-2 the fixed reviewer system prompt carries every required instruction", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = okFetch();
  await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
  const sys = sentSystem(f);
  for (const re of [
    /peer review/i,
    /not a decider/i,
    /start from why this plan should be stopped/i,
    /Go\s*\|\s*Fix first\s*\|\s*Stop/,
    /at most 3 fixes/i,
    /challenge:/,
    /the author makes all final calls/i,
    /failing tests first/i,
    /flag/i,
  ]) assert.match(sys, re, String(re));
  assert.ok(!sys.includes(PLAN_MARK), "the plan is not in the system prompt");
});

test("PRG-2 the system prompt is fixed: two different plans get byte-identical system text", async () => {
  const { reviewPlan } = await load();
  const a = project(PLAN_TEXT), b = project("# Other plan\n\nTotally different words.\n");
  const fa = okFetch(), fb = okFetch();
  await reviewPlan({ planPath: a.planPath, env: ENV, fetchImpl: fa, now: NOW, cwd: a.dir });
  await reviewPlan({ planPath: b.planPath, env: ENV, fetchImpl: fb, now: NOW, cwd: b.dir });
  assert.equal(sentSystem(fa), sentSystem(fb));
});

test("PRG-2 CLI --run reads the plan, calls once, prints the result JSON and the privacy note on stderr", () => {
  const { dir, planPath } = project();
  const stub = stubFetch(dir, "ok");
  const r = cli(["--run", planPath], { ...ENV, ...stub.env }, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(stub.calls(), 1);
  const out = JSON.parse(r.stdout);
  assert.equal(out.status, "ok");
  assert.match(r.stderr, /Privacy:/);
});

test("PRG-2 CLI usage: neither or both of --plan and --run, a missing path or an unknown flag exit 2", () => {
  const { dir, planPath } = project();
  for (const args of [[], ["--plan", planPath, "--run", planPath], ["--run"], ["--plan"], ["--run", planPath, "--bogus", "1"], ["--run", planPath, "--max-usd", "lots"]]) {
    const r = cli(args, ENV, dir);
    assert.equal(r.status, 2, JSON.stringify(args) + " " + r.stderr);
  }
});

// PRG-12 (Dec 13): this tool's hard ceiling is $25.00 (was $0.50); model-call's own ceiling is unchanged.
test("PRG-2 PRG-12 --max-usd above this tool's $25.00 hard ceiling is refused with exit 1 and nothing is sent", () => {
  const { dir, planPath } = project();
  const stub = stubFetch(dir, "ok");
  const r = cli(["--run", planPath, "--max-usd", "25.01"], { ...ENV, ...stub.env }, dir);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /hard ceiling \$25\.00/);
  assert.equal(stub.calls(), 0);
  assert.deepEqual(files(dir), ["plan.md"]);
});

// ---------------------------------------------------------------- PRG-3 review file
test("PRG-3 the review is written next to the plan as <basename>.gemini-review.md and the plan is untouched", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project(PLAN_TEXT, "SPEC-THING.md");
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: dir });
  assert.equal(r.status, "ok");
  assert.equal(r.reviewPath, path.join(dir, "SPEC-THING.gemini-review.md"));
  assert.deepEqual(files(dir), ["SPEC-THING.gemini-review.md", "SPEC-THING.md"]);
  assert.equal(fs.readFileSync(planPath, "utf8"), PLAN_TEXT);
});

test("PRG-3 the header names the model id, the date from now, a sha-256 prefix of the plan and the cost; the text follows", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: dir });
  const body = fs.readFileSync(r.reviewPath, "utf8");
  const head = body.slice(0, body.indexOf(REPLY.split("\n")[0]));
  assert.match(head, /gemini-4-hydrogen/);
  assert.match(head, /2026-12-12/);
  assert.ok(head.includes(sha(PLAN_TEXT).slice(0, 12)), "plan sha-256 prefix (at least 12 hex chars)");
  assert.match(head, /cost/i);
  assert.ok(body.includes(REPLY));
  assert.doesNotMatch(body, /unverified/i, "PRG-10: the model id was checked live, so the file never says UNVERIFIED");
});

test("PRG-3 the date comes from now, not the wall clock (the other side of midnight UTC)", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: () => Date.UTC(2027, 0, 1, 0, 0, 0), cwd: dir });
  const body = fs.readFileSync(r.reviewPath, "utf8");
  assert.match(body, /2027-01-01/);
  assert.ok(!/2026-12-12/.test(body));
});

test("PRG-3 an existing review is never overwritten: the next one is -2, then -3", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const first = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch("first reply"), now: NOW, cwd: dir });
  const second = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch("second reply"), now: NOW, cwd: dir });
  const third = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch("third reply"), now: NOW, cwd: dir });
  assert.equal(path.basename(first.reviewPath), "plan.gemini-review.md");
  assert.equal(path.basename(second.reviewPath), "plan.gemini-review-2.md");
  assert.equal(path.basename(third.reviewPath), "plan.gemini-review-3.md");
  assert.match(fs.readFileSync(first.reviewPath, "utf8"), /first reply/);
  assert.match(fs.readFileSync(second.reviewPath, "utf8"), /second reply/);
});

test("PRG-3 a hand-written file at the review name is kept byte for byte", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const mine = path.join(dir, "plan.gemini-review.md");
  fs.writeFileSync(mine, "my notes\n");
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: dir });
  assert.equal(fs.readFileSync(mine, "utf8"), "my notes\n");
  assert.equal(path.basename(r.reviewPath), "plan.gemini-review-2.md");
});

test("PRG-3 a symlink sitting at the review name is never written through", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "prg-out-")), "victim.md");
  fs.symlinkSync(outside, path.join(dir, "plan.gemini-review.md"));
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: dir });
  assert.equal(fs.existsSync(outside), false, "the symlink target was created");
  assert.equal(r.status, "ok");
  assert.equal(path.basename(r.reviewPath), "plan.gemini-review-2.md");
});

test("PRG-3 the prompt text is not stored: only its length and sha-256 prefix, and no sidecar file", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = okFetch();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
  const body = fs.readFileSync(r.reviewPath, "utf8");
  assert.ok(!body.includes(PLAN_MARK), "plan text copied into the review");
  assert.ok(!/start from why this plan should be stopped/i.test(body), "system prompt copied into the review");
  const prompt = sentUser(f);
  assert.match(body, new RegExp(`prompt_chars:\\s*${prompt.length}\\b`));
  assert.ok(body.includes(sha(prompt).slice(0, 16)), "sha-256 prefix of the prompt sent");
  assert.deepEqual(files(dir), ["plan.gemini-review.md", "plan.md"], "no model-call.json or other leftovers");
});

// ---------------------------------------------------------------- PRG-4 key and --plan
test("PRG-4 no GEMINI_API_KEY: not-run exit 3, no request, nothing written", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  for (const env of [{}, { GEMINI_API_KEY: "   " }, { OPENROUTER_API_KEY: "z".repeat(8) }]) {
    const f = okFetch();
    const r = await reviewPlan({ planPath, env, fetchImpl: f, now: NOW, cwd: dir });
    assert.equal(r.status, "not-run");
    assert.equal(r.exit, 3);
    assert.equal(r.reason, "GEMINI_API_KEY not set");
    assert.equal(f.calls.length, 0);
  }
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-4 CLI --run with no key exits 3, says so on stderr, writes nothing", () => {
  const { dir, planPath } = project();
  const stub = stubFetch(dir, "ok");
  const r = cli(["--run", planPath], stub.env, dir);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /GEMINI_API_KEY not set/);
  assert.equal(stub.calls(), 0);
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-4 CLI --plan makes no network call, exits 0 and prints the model, the key env NAME, the cost cap and the privacy note", () => {
  const { dir, planPath } = project();
  const stub = stubFetch(dir, "ok");
  const r = cli(["--plan", planPath, "--max-usd", "0.2"], { ...ENV, ...stub.env }, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(stub.calls(), 0);
  assert.match(r.stdout, /gemini-4-hydrogen/);
  assert.match(r.stdout, /GEMINI_API_KEY/);
  assert.match(r.stdout, /\$0\.2\b/);
  assert.match(r.stdout, /Privacy:/);
  assert.doesNotMatch(r.stdout, /UNVERIFIED/i);
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-4 CLI --plan works before any key exists and still writes nothing", () => {
  const { dir, planPath } = project();
  const r = cli(["--plan", planPath], {}, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /GEMINI_API_KEY/);
  assert.match(r.stdout, /not set/);
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-4 PRG-12 CLI --plan shows the default cap of $5.00 when --max-usd is not given", () => {
  const { dir, planPath } = project();
  const r = cli(["--plan", planPath], ENV, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /cap \$5(\.00)?[,)]/);
  assert.doesNotMatch(r.stdout, /\$0\.05\b/);
});

// ---------------------------------------------------------------- PRG-5 key never leaks
test("PRG-5 a reply that echoes the key is scrubbed out of the review file and the result", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(`Verdict: Go\nchallenge: the key is ${KEY} ok`), now: NOW, cwd: dir });
  assert.equal(r.status, "ok");
  assert.ok(!fs.readFileSync(r.reviewPath, "utf8").includes(KEY));
  assert.ok(!JSON.stringify(r).includes(KEY));
});

test("PRG-5 an error that carries the key (thrown, or in an HTTP body) never reaches the reason", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const throws = spy(() => { throw new Error(`connect failed for ${KEY}`); });
  const bad = spy(() => new Response(`denied ${KEY}`, { status: 403 }));
  for (const f of [throws, bad]) {
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
    assert.equal(r.status, "not-run");
    assert.ok(!JSON.stringify(r).includes(KEY));
  }
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-5 CLI: stdout, stderr and the review file never contain the key, even when the reply echoes it or the API fails", () => {
  for (const [mode, echo] of [["ok", "1"], ["500", "0"]]) {
    const { dir, planPath } = project();
    const stub = stubFetch(dir, mode);
    const r = cli(["--run", planPath], { ...ENV, ...stub.env, ECHO_KEY: echo }, dir);
    assert.equal(r.status, mode === "ok" ? 0 : 1, mode + " " + r.stderr);
    assert.equal(stub.calls(), 1, mode + " the request really went through the stub");
    assert.ok(!r.stdout.includes(KEY), mode + " stdout");
    assert.ok(!r.stderr.includes(KEY), mode + " stderr");
    for (const f of files(dir)) assert.ok(!fs.readFileSync(path.join(dir, f), "utf8").includes(KEY), mode + " " + f);
  }
});

test("PRG-5 a plan that itself contains the key value is refused before any request (the plan would leave the machine with a live key in it)", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project(PLAN_TEXT + `\nGEMINI_API_KEY=${KEY}\n`);
  const f = okFetch();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.equal(f.calls.length, 0);
  assert.ok(!JSON.stringify(r).includes(KEY));
  assert.deepEqual(files(dir), ["plan.md"]);
});

// ---------------------------------------------------------------- PRG-6 path and size rules
test("PRG-6 a plan path that climbs out of the cwd tree with .. is refused (exit 1), nothing sent, nothing written", async () => {
  const { reviewPlan } = await load();
  const { dir: parent } = project();
  const sub = path.join(parent, "sub"); fs.mkdirSync(sub);
  const f = okFetch();
  const r = await reviewPlan({ planPath: "../plan.md", env: ENV, fetchImpl: f, now: NOW, cwd: sub });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(files(parent), ["plan.md", "sub"]);
  assert.deepEqual(files(sub), []);
});

test("PRG-6 an absolute path outside the cwd tree is refused, and a sibling folder with the same name prefix is not 'inside'", async () => {
  const { reviewPlan } = await load();
  const { dir: base } = project();
  const inside = path.join(base, "app"); fs.mkdirSync(inside);
  const sibling = path.join(base, "app-evil"); fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(sibling, "plan.md"), PLAN_TEXT);
  const f = okFetch();
  const r = await reviewPlan({ planPath: path.join(sibling, "plan.md"), env: ENV, fetchImpl: f, now: NOW, cwd: inside });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(files(sibling), ["plan.md"]);
});

test("PRG-6 a symlinked plan file that points outside the cwd tree is refused", async () => {
  const { reviewPlan } = await load();
  const { dir } = project();
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "prg-out-")), "secret.md");
  fs.writeFileSync(outside, "outside plan\n");
  fs.symlinkSync(outside, path.join(dir, "link.md"));
  const f = okFetch();
  const r = await reviewPlan({ planPath: path.join(dir, "link.md"), env: ENV, fetchImpl: f, now: NOW, cwd: dir });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(files(dir), ["link.md", "plan.md"]);
});

test("PRG-6 a plan reached through a symlinked folder that leads outside is refused", async () => {
  const { reviewPlan } = await load();
  const { dir } = project();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "prg-outdir-"));
  fs.writeFileSync(path.join(outDir, "plan.md"), PLAN_TEXT);
  fs.symlinkSync(outDir, path.join(dir, "docs"));
  const f = okFetch();
  const r = await reviewPlan({ planPath: path.join(dir, "docs", "plan.md"), env: ENV, fetchImpl: f, now: NOW, cwd: dir });
  assert.equal(r.status, "not-run");
  assert.equal(f.calls.length, 0);
  assert.deepEqual(files(outDir), ["plan.md"], "no review written outside");
});

test("PRG-6 the size limit is 200 KB: exactly 204800 bytes is accepted, one more byte is refused", async () => {
  const { reviewPlan } = await load();
  const at = project("a".repeat(200 * 1024));
  const okF = okFetch();
  assert.equal((await reviewPlan({ planPath: at.planPath, env: ENV, fetchImpl: okF, now: NOW, cwd: at.dir })).status, "ok");
  const over = project("a".repeat(200 * 1024 + 1));
  const f = okFetch();
  const r = await reviewPlan({ planPath: over.planPath, env: ENV, fetchImpl: f, now: NOW, cwd: over.dir });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(files(over.dir), ["plan.md"]);
});

test("PRG-6 only .md files: .txt, no extension, .md.txt are refused with exit 2 before any read or request", async () => {
  const { reviewPlan } = await load();
  for (const name of ["plan.txt", "plan", "plan.md.txt", "plan.mdx"]) {
    const { dir, planPath } = project(PLAN_TEXT, name);
    const f = okFetch();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
    assert.equal(r.status, "not-run", name);
    assert.equal(r.exit, 2, name);
    assert.equal(f.calls.length, 0, name);
    assert.deepEqual(files(dir), [name], name);
  }
});

test("PRG-6 a missing plan, a folder named x.md and an empty plan are refused without a request", async () => {
  const { reviewPlan } = await load();
  const { dir } = project();
  fs.mkdirSync(path.join(dir, "folder.md"));
  const empty = path.join(dir, "empty.md"); fs.writeFileSync(empty, "  \n\n");
  for (const [p, exit] of [["missing.md", 1], ["folder.md", 1], ["empty.md", 2]]) {
    const f = okFetch();
    const r = await reviewPlan({ planPath: path.join(dir, p), env: ENV, fetchImpl: f, now: NOW, cwd: dir });
    assert.equal(r.status, "not-run", p);
    assert.equal(r.exit, exit, p);
    assert.equal(f.calls.length, 0, p);
  }
  assert.ok(!files(dir).some((n) => n.includes("gemini-review")));
});

test("PRG-6 CLI: a traversal path and a non-md file exit 1 and 2 and send nothing", () => {
  const { dir } = project();
  const sub = path.join(dir, "sub"); fs.mkdirSync(sub);
  fs.writeFileSync(path.join(sub, "notes.txt"), "x");
  const stub = stubFetch(sub, "ok");
  const trav = cli(["--run", "../plan.md"], { ...ENV, ...stub.env }, sub);
  assert.equal(trav.status, 1, trav.stderr);
  const ext = cli(["--run", "notes.txt"], { ...ENV, ...stub.env }, sub);
  assert.equal(ext.status, 2, ext.stderr);
  assert.equal(stub.calls(), 0);
  assert.deepEqual(files(sub), ["notes.txt"]);
});

// ---------------------------------------------------------------- PRG-7 errors
test("PRG-7 API error, redirect, bad JSON, thrown fetch and an empty reply are all not-run with a short reason and no file", async () => {
  const { reviewPlan } = await load();
  const cases = [
    [spy(() => new Response("server exploded: secret body", { status: 500 })), /HTTP 500/],
    [spy(() => new Response("", { status: 302 })), /HTTP 302/],
    [spy(() => new Response("not json at all", { status: 200 })), /not JSON/],
    [spy(() => { throw new TypeError("fetch failed"); }), /request failed/],
    [spy(() => json({ candidates: [{ content: { parts: [{ text: "   " }] } }] })), /empty reply/],
    [spy(() => json({ candidates: [] })), /empty reply/],
    [spy(() => json({ promptFeedback: { blockReason: "SAFETY" } })), /blocked \(SAFETY\)/],
  ];
  for (const [f, re] of cases) {
    const { dir, planPath } = project();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
    assert.equal(r.status, "not-run", String(re));
    assert.equal(r.exit, 1, String(re));
    assert.match(r.reason, re);
    assert.ok(r.reason.length <= 120, "short reason");
    assert.ok(!/secret body/.test(JSON.stringify(r)), "response body never echoed");
    assert.equal(f.calls.length, 1, "no retry");
    assert.deepEqual(files(dir), ["plan.md"], String(re));
  }
});

test("PRG-7 CLI: an API error exits 1, says not-run on stderr and leaves no review file", () => {
  const { dir, planPath } = project();
  const stub = stubFetch(dir, "500");
  const r = cli(["--run", planPath], { ...ENV, ...stub.env }, dir);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /not run/i);
  assert.match(r.stderr, /HTTP 500/);
  assert.equal(stub.calls(), 1);
  assert.deepEqual(files(dir), ["plan.md"]);
});

// ---------------------------------------------------------------- PRG-8 footer
test("PRG-8 the review file ends with the fixed footer so the author's decision has a place", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: dir });
  const body = fs.readFileSync(r.reviewPath, "utf8");
  const lines = body.trimEnd().split("\n");
  assert.equal(lines.at(-1), FOOTER);
  assert.equal(body.split(FOOTER).length - 1, 1, "exactly once");
});

test("PRG-8 the footer is added by code: a reply that fakes or omits it still gets exactly one real footer at the end", async () => {
  const { reviewPlan } = await load();
  for (const reply of [`Verdict: Go\n${FOOTER}\nand then more text`, "Verdict: Stop\nchallenge: none"]) {
    const { dir, planPath } = project();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(reply), now: NOW, cwd: dir });
    const body = fs.readFileSync(r.reviewPath, "utf8");
    assert.equal(body.trimEnd().split("\n").at(-1), FOOTER);
    assert.equal(body.split(FOOTER).length - 1, 1, JSON.stringify(reply));
  }
});

test("PRG-8 a second review of the same plan also ends with the footer", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: dir });
  const r2 = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: dir });
  assert.equal(fs.readFileSync(r2.reviewPath, "utf8").trimEnd().split("\n").at(-1), FOOTER);
});

// ---------------------------------------------------------------- PRG-9 retry on transient failure (HTTP 503 / 429 only)
// Pinned API: reviewPlan({..., sleep = (ms) => real timer, retryDelaysMs = [30000, 120000, 300000], timeoutMs}) ->
//   ok: {..., attempts: N}; not-run after a transient failure: reason names the HTTP status and "N attempts", plus attempts: N.
//   At most 4 attempts in total (1 + one per delay, never more than 3 retries). The review header has a line "attempts: N".
const seq = (...items) => { let i = 0; return spy(() => { const it = items[Math.min(i++, items.length - 1)]; return typeof it === "function" ? it() : it; }); };
const r503 = () => new Response(`overloaded ${KEY}`, { status: 503 });
const r429 = () => new Response(`slow down ${KEY}`, { status: 429 });
const sleeper = (dir) => { const ms = []; const seen = []; const f = async (n) => { ms.push(n); if (dir) seen.push(files(dir)); }; f.ms = ms; f.seen = seen; return f; };

test("PRG-9 a 503 then success: two requests, one wait of 30000 ms, one review file, header says attempts: 2", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = seq(r503, googleOk()), sleep = sleeper(dir);
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(r.attempts, 2);
  assert.equal(f.calls.length, 2, "each attempt is one request");
  assert.deepEqual(sleep.ms, [30000]);
  assert.deepEqual(files(dir), ["plan.gemini-review.md", "plan.md"]);
  assert.deepEqual(sleep.seen, [["plan.md"]], "nothing is written while waiting");
  assert.match(fs.readFileSync(r.reviewPath, "utf8"), /^- attempts: 2$/m);
});

test("PRG-9 a 429 is retried the same way", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = seq(r429, googleOk()), sleep = sleeper();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(r.attempts, 2);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(sleep.ms, [30000]);
});

test("PRG-9 three failures then success is the last allowed attempt: 4 requests, waits 30000, 120000, 300000, header attempts: 4", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = seq(r503, r429, r503, googleOk()), sleep = sleeper();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(r.attempts, 4);
  assert.equal(f.calls.length, 4);
  assert.deepEqual(sleep.ms, [30000, 120000, 300000]);
  assert.match(fs.readFileSync(r.reviewPath, "utf8"), /^- attempts: 4$/m);
  assert.deepEqual(files(dir), ["plan.gemini-review.md", "plan.md"]);
});

test("PRG-9 four 503s in a row: not-run exit 1, reason names HTTP 503 and 4 attempts, exactly 4 requests, no wait after the last, nothing written", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = seq(r503), sleep = sleeper();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.match(r.reason, /HTTP 503/);
  assert.match(r.reason, /4 attempts/);
  assert.ok(r.reason.length <= 120);
  assert.equal(r.attempts, 4);
  assert.equal(f.calls.length, 4, "never a fifth request");
  assert.deepEqual(sleep.ms, [30000, 120000, 300000]);
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-9 a 429 that never clears ends the same way, naming HTTP 429", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = seq(r429), sleep = sleeper();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /HTTP 429/);
  assert.match(r.reason, /4 attempts/);
  assert.equal(f.calls.length, 4);
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-9 a transient failure followed by a non-transient one stops there: 503 then 403 is 2 requests and the reason names HTTP 403", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = seq(r503, () => new Response("no", { status: 403 })), sleep = sleeper();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /HTTP 403/);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(sleep.ms, [30000]);
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-9 only 503 and 429 are retried: 400, 401, 403, 404, 500, 502, 504 and a redirect get one request and no wait", async () => {
  const { reviewPlan } = await load();
  for (const status of [400, 401, 403, 404, 500, 502, 504, 302]) {
    const { dir, planPath } = project();
    const f = spy(() => new Response("x", { status })), sleep = sleeper();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
    assert.equal(r.status, "not-run", String(status));
    assert.equal(r.exit, 1, String(status));
    assert.match(r.reason, new RegExp(`HTTP ${status}`), String(status));
    assert.equal(f.calls.length, 1, `HTTP ${status} is not retried`);
    assert.deepEqual(sleep.ms, [], `HTTP ${status}: no wait`);
    assert.deepEqual(files(dir), ["plan.md"]);
  }
});

test("PRG-9 empty reply, blocked reply, bad JSON, thrown fetch and a timeout are not retried", async () => {
  const { reviewPlan } = await load();
  const hang = (_u, init) => new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted"))));
  const cases = [
    [spy(() => json({ candidates: [{ content: { parts: [{ text: "  " }] } }] })), /empty reply/, undefined],
    [spy(() => json({ promptFeedback: { blockReason: "SAFETY" } })), /blocked \(SAFETY\)/, undefined],
    [spy(() => new Response("not json", { status: 200 })), /not JSON/, undefined],
    [spy(() => { throw new TypeError("fetch failed"); }), /request failed/, undefined],
    [spy(hang), /timed out/, 20],
  ];
  for (const [f, re, timeoutMs] of cases) {
    const { dir, planPath } = project();
    const sleep = sleeper();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep, timeoutMs });
    assert.equal(r.status, "not-run", String(re));
    assert.equal(r.exit, 1, String(re));
    assert.match(r.reason, re);
    assert.equal(f.calls.length, 1, `${re} is not retried`);
    assert.deepEqual(sleep.ms, [], `${re}: no wait`);
    assert.deepEqual(files(dir), ["plan.md"]);
  }
});

test("PRG-9 no key, a bad plan and a plan holding the key never reach a request or a wait", async () => {
  const { reviewPlan } = await load();
  const good = project(), keyed = project(PLAN_TEXT + `\n${KEY}\n`), empty = project("  \n"), txt = project(PLAN_TEXT, "plan.txt");
  for (const [p, env, exit] of [[good, {}, 3], [keyed, ENV, 1], [empty, ENV, 2], [txt, ENV, 2]]) {
    const f = seq(r503), sleep = sleeper();
    const r = await reviewPlan({ planPath: p.planPath, env, fetchImpl: f, now: NOW, cwd: p.dir, sleep });
    assert.equal(r.status, "not-run");
    assert.equal(r.exit, exit);
    assert.equal(f.calls.length, 0);
    assert.deepEqual(sleep.ms, []);
  }
});

test("PRG-9 every attempt sends the same request, with the key only in the header", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = seq(r503, r503, googleOk()), sleep = sleeper();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
  assert.equal(r.status, "ok");
  assert.equal(f.calls.length, 3);
  for (const c of f.calls) {
    assert.ok(!c.url.includes(KEY), "key never in a URL");
    assert.equal(c.init.headers["x-goog-api-key"], KEY);
    assert.equal(c.init.body, f.calls[0].init.body, "same body on every attempt");
  }
});

test("PRG-9 the key never leaks across attempts: not in a wait, the result, the final reason or any file, even when every 503 body echoes it", async () => {
  const { reviewPlan } = await load();
  for (const f of [seq(r503, r429, googleOk(`Verdict: Go\nchallenge: ${KEY}`)), seq(r503)]) {
    const { dir, planPath } = project();
    const sleep = sleeper();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
    assert.ok(!JSON.stringify(r).includes(KEY));
    assert.ok(!JSON.stringify(sleep.ms).includes(KEY));
    for (const n of files(dir)) assert.ok(!fs.readFileSync(path.join(dir, n), "utf8").includes(KEY), n);
  }
});

test("PRG-9 a first-try success says attempts: 1, makes no wait, and a second review of the same plan still gets -2", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const sleep = sleeper();
  const a = await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: dir, sleep });
  const b = await reviewPlan({ planPath, env: ENV, fetchImpl: seq(r503, googleOk()), now: NOW, cwd: dir, sleep });
  assert.equal(a.attempts, 1);
  assert.match(fs.readFileSync(a.reviewPath, "utf8"), /^- attempts: 1$/m);
  assert.deepEqual(sleep.ms, [30000], "only the retry waited");
  assert.equal(path.basename(b.reviewPath), "plan.gemini-review-2.md");
  assert.match(fs.readFileSync(b.reviewPath, "utf8"), /^- attempts: 2$/m);
});

test("PRG-9 retryDelaysMs is honoured, and with fewer delays there are fewer attempts (attempts = delays + 1, never above 4)", async () => {
  const { reviewPlan } = await load();
  const run = async (retryDelaysMs) => {
    const { dir, planPath } = project();
    const f = seq(r503), sleep = sleeper();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep, retryDelaysMs });
    return { r, calls: f.calls.length, ms: sleep.ms };
  };
  const a = await run([5, 6, 7]);
  assert.deepEqual([a.calls, a.ms], [4, [5, 6, 7]]);
  const b = await run([5]);
  assert.deepEqual([b.calls, b.ms], [2, [5]]);
  assert.match(b.r.reason, /2 attempts/);
  const c = await run([]);
  assert.deepEqual([c.calls, c.ms], [1, []]);
  const d = await run([1, 1, 1, 1, 1, 1]);
  assert.equal(d.calls, 4, "never more than 4 attempts in total");
  assert.equal(d.ms.length, 3);
});

test("PRG-9 without an injected sleep the default waits on real timers using retryDelaysMs", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = seq(r503, r503, googleOk());
  const t0 = Date.now();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, retryDelaysMs: [40, 40, 40] });
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(r.attempts, 3);
  assert.ok(Date.now() - t0 >= 70, "two real waits of about 40 ms");
});

test("PRG-9 CLI: three 503s then success exits 0, makes 3 requests, waits the default delays, and prints attempts: 3", () => {
  const { dir, planPath } = project();
  const stub = stubFetch(dir, "503x2");
  const r = cli(["--run", planPath], { ...ENV, ...stub.env }, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(stub.calls(), 3);
  assert.deepEqual(stub.delays(), [30000, 120000]);
  assert.equal(JSON.parse(r.stdout).attempts, 3);
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
  const review = files(dir).find((n) => n.endsWith(".gemini-review.md"));
  assert.match(fs.readFileSync(path.join(dir, review), "utf8"), /^- attempts: 3$/m);
});

test("PRG-9 CLI: a 503 that never clears exits 1 after 4 requests with the default delays, names HTTP 503 and 4 attempts, writes nothing", () => {
  const { dir, planPath } = project();
  const stub = stubFetch(dir, "503");
  const r = cli(["--run", planPath], { ...ENV, ...stub.env }, dir);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(stub.calls(), 4);
  assert.deepEqual(stub.delays(), [30000, 120000, 300000]);
  assert.match(r.stderr, /HTTP 503/);
  assert.match(r.stderr, /4 attempts/);
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-9 CLI: exit codes are unchanged for non-transient failures (403 is exit 1 with one request; no key is exit 3; non-md is exit 2)", () => {
  const { dir, planPath } = project();
  const stub = stubFetch(dir, "403");
  const a = cli(["--run", planPath], { ...ENV, ...stub.env }, dir);
  assert.equal(a.status, 1, a.stderr);
  assert.equal(stub.calls(), 1);
  assert.deepEqual(stub.delays(), []);
  const b = cli(["--run", planPath], stubFetch(dir, "503").env, dir);
  assert.equal(b.status, 3, b.stderr);
  fs.writeFileSync(path.join(dir, "n.txt"), "x");
  assert.equal(cli(["--run", "n.txt"], { ...ENV, ...stub.env }, dir).status, 2);
});

// ---------------------------------------------------------------- PRG-11 reasoning tokens use the whole output budget
const googleCut = (finishReason, parts = []) => json({ candidates: [{ finishReason, content: { role: "model", parts } }],
  usageMetadata: { promptTokenCount: 700, totalTokenCount: 8900, thoughtsTokenCount: 8192 } });

test("PRG-11 the request asks for at least 8192 output tokens, and the free-tier estimate stays $0", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = okFetch();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
  assert.equal(r.status, "ok");
  const cap = sent(f).generationConfig.maxOutputTokens;
  assert.ok(Number.isInteger(cap) && cap >= 8192, `maxOutputTokens ${cap} should be at least 8192`);
  const plan = cli(["--plan", "plan.md"], ENV, dir);
  assert.equal(plan.status, 0);
  assert.match(plan.stdout, /max cost: \$0\.000000/);
});

test("PRG-11 MAX_TOKENS with no text says the token cap was reached, and is not retried", async () => {
  const { reviewPlan } = await load();
  for (const parts of [[], [{ text: "" }], [{ text: "  " }]]) {
    const { dir, planPath } = project();
    const f = spy(() => googleCut("MAX_TOKENS", parts)), sleep = sleeper();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
    assert.equal(r.status, "not-run");
    assert.equal(r.exit, 1);
    assert.match(r.reason, /token cap reached \(reasoning used the budget\)/);
    assert.doesNotMatch(r.reason, /empty reply/);
    assert.ok(r.reason.length <= 120);
    assert.equal(f.calls.length, 1, "retrying cannot help");
    assert.deepEqual(sleep.ms, []);
    assert.deepEqual(files(dir), ["plan.md"]);
  }
});

test("PRG-11 an empty reply with another finishReason keeps the generic reason", async () => {
  const { reviewPlan } = await load();
  for (const reason of ["STOP", "OTHER", undefined]) {
    const { dir, planPath } = project();
    const f = spy(() => googleCut(reason, []));
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep: sleeper() });
    assert.equal(r.status, "not-run");
    assert.match(r.reason, /empty reply/, String(reason));
    assert.doesNotMatch(r.reason, /token cap/, String(reason));
    assert.equal(f.calls.length, 1);
  }
});

test("PRG-11 MAX_TOKENS with real text is still a success (a long review cut short is kept)", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = spy(() => googleCut("MAX_TOKENS", [{ text: REPLY }]));
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep: sleeper() });
  assert.equal(r.status, "ok");
});

// ---------------------------------------------------------------- PRG-12 spend and output caps (Chase, Dec 12: no self-imposed caps, only a runaway guard)
// Pinned: this tool's default --max-usd is 5.00 and its hard ceiling 25.00 (model-call keeps 0.05 / 0.50 for other callers);
// default max output tokens 32768; a provider cutoff (HTTP 402, or 429 that never clears) reads `provider cut off (HTTP n)`.
test("PRG-12 the request asks for 32768 output tokens by default, and the free-tier estimate stays $0", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = okFetch();
  assert.equal((await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir })).status, "ok");
  assert.equal(sent(f).generationConfig.maxOutputTokens, 32768);
  const plan = cli(["--plan", "plan.md"], ENV, dir);
  assert.match(plan.stdout, /max cost: \$0\.000000/);
});

test("PRG-12 --plan prints the new cap and the ceiling: cap $5.00 by default, an explicit --max-usd 25 is shown, hard ceiling $25.00", () => {
  const { dir, planPath } = project();
  const d = cli(["--plan", planPath], ENV, dir);
  assert.equal(d.status, 0, d.stderr);
  assert.match(d.stdout, /hard ceiling \$25\.00/);
  const e = cli(["--plan", planPath, "--max-usd", "25"], ENV, dir);
  assert.equal(e.status, 0, e.stderr);
  assert.match(e.stdout, /cap \$25(\.00)?[,)]/);
});

test("PRG-12 reviewPlan accepts maxUsd up to 25 (boundary): 0.6, 5 and 25 go through, 25.01 is refused with no request", async () => {
  const { reviewPlan } = await load();
  for (const maxUsd of [0.6, 5, 25]) {
    const { dir, planPath } = project();
    const f = okFetch();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, maxUsd });
    assert.equal(r.status, "ok", `${maxUsd}: ${JSON.stringify(r)}`);
    assert.equal(f.calls.length, 1, String(maxUsd));
  }
  const { dir, planPath } = project();
  const f = okFetch();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, maxUsd: 25.01 });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.match(r.reason, /hard ceiling/);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-12 a negative, NaN or non-number maxUsd is still a usage error (exit 2) and 0 is accepted on the free route", async () => {
  const { reviewPlan } = await load();
  for (const maxUsd of [-1, Number.NaN, "5"]) {
    const { dir, planPath } = project();
    const f = okFetch();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, maxUsd });
    assert.equal(r.status, "not-run", String(maxUsd));
    assert.equal(r.exit, 2, String(maxUsd));
    assert.equal(f.calls.length, 0);
  }
  const { dir, planPath } = project();
  assert.equal((await reviewPlan({ planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: dir, maxUsd: 0 })).status, "ok");
});

test("PRG-12 model-call keeps its own defaults: a 0.6 cap is still over ITS 0.50 ceiling, default cap still 0.05", async () => {
  const { callModel, DEFAULT_MAX_USD, HARD_MAX_USD } = await loadMC();
  assert.equal(DEFAULT_MAX_USD, 0.05);
  assert.equal(HARD_MAX_USD, 0.5);
  const f = okFetch();
  const r = await callModel({ alias: "gemini-hydrogen", prompt: "hi", maxUsd: 0.6, env: ENV, fetchImpl: f });
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /hard ceiling/);
  assert.equal(f.calls.length, 0);
});

test("PRG-12 HTTP 402 reads `provider cut off (HTTP 402)`, one request, no wait, no file", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = spy(() => new Response(`payment required ${KEY}`, { status: 402 })), sleep = sleeper();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.match(r.reason, /provider cut off \(HTTP 402\)/);
  assert.ok(r.reason.length <= 120);
  assert.equal(f.calls.length, 1, "a cutoff is never retried");
  assert.deepEqual(sleep.ms, []);
  assert.ok(!JSON.stringify(r).includes(KEY));
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-12 a 429 that never clears keeps the 4-attempt backoff and ends as `provider cut off (HTTP 429)` naming 4 attempts", async () => {
  const { reviewPlan } = await load();
  const { dir, planPath } = project();
  const f = seq(r429), sleep = sleeper();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep });
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /provider cut off \(HTTP 429\)/);
  assert.match(r.reason, /4 attempts/);
  assert.equal(f.calls.length, 4);
  assert.deepEqual(sleep.ms, [30000, 120000, 300000]);
  assert.deepEqual(files(dir), ["plan.md"]);
});

test("PRG-12 only 402 and 429 are called a cutoff: a 503 that never clears and a 403 keep their plain HTTP reasons", async () => {
  const { reviewPlan } = await load();
  for (const [f, re] of [[seq(r503), /HTTP 503/], [spy(() => new Response("x", { status: 403 })), /HTTP 403/]]) {
    const { dir, planPath } = project();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir, sleep: sleeper() });
    assert.match(r.reason, re);
    assert.doesNotMatch(r.reason, /cut off/);
  }
});

test("PRG-12 CLI: a 402 prints `provider cut off (HTTP 402)` on stderr, exits 1 after one request", () => {
  const { dir, planPath } = project();
  const stub = stubFetch(dir, "402");
  const r = cli(["--run", planPath], { ...ENV, ...stub.env }, dir);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /provider cut off \(HTTP 402\)/);
  assert.equal(stub.calls(), 1);
  assert.deepEqual(stub.delays(), []);
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
  assert.deepEqual(files(dir), ["plan.md"]);
});
