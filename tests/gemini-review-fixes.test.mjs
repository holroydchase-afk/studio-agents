// Failing-first tests for PRG-14..PRG-17 (docs/product/SPEC-PLAN-REVIEW-GEMINI.md), the four fixes adopted from Gemini's live
// review of these tools (docs/reviews/gemini-code-review-tools.md). No network, no real key: fetchImpl is injected, CLI tests use
// a preloaded fetch stub. Fake secrets are assembled at runtime from parts.
// Pinned shapes (the engineer follows these):
//   PRG-14 not-run exit 1, reason names the source ("plan" or "--focus") and the pattern is never echoed.
//   PRG-15 callModel ok result carries finishReason; reviewPlan/reviewCode ok result carries truncated:true only for MAX_TOKENS;
//          header line `- truncated: yes (token cap reached)` (no truncated line otherwise); CLI stderr prints the same text.
//   PRG-16 reviewCode out: existing directory, missing parent or a parent that is not a writable directory -> not-run exit 2, 0 requests.
//   PRG-17 `--plan` validates --max-usd like `--run`; cost_usd null -> header `- cost: unmeasured`, result cost_usd null, CLI stderr `cost: unmeasured`.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLAN_TOOL = path.join(ROOT, "tools", "plan-review-gemini.mjs");
const CODE_TOOL = path.join(ROOT, "tools", "code-review-gemini.mjs");
const MC = path.join(ROOT, "tools", "model-call.mjs");
const loadPlan = () => import(pathToFileURL(PLAN_TOOL).href);
const loadCode = () => import(pathToFileURL(CODE_TOOL).href);
const loadMC = () => import(pathToFileURL(MC).href);

const KEY = ["fk", "gem", "0123456789abcdef"].join("-");
const ENV = { GEMINI_API_KEY: KEY };
const NOW = () => Date.UTC(2026, 11, 13, 9, 30, 0);
const aiza = () => ["AI", "za"].join("") + "Sy" + "B".repeat(33);
const skKey = () => ["sk", "-"].join("") + "abcdefghijklmnopqrstuvwx1234";
const REPLY = "Verdict: Go\nnothing to fix";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const googleOk = (text = REPLY, finishReason) =>
  json({ candidates: [{ content: { parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 10 } });
const spy = (impl) => { const calls = []; const f = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return impl(url, init); }; f.calls = calls; return f; };
const okFetch = (text, fr) => spy(() => googleOk(text, fr));
const headerOf = (body) => body.slice(0, body.indexOf("\n---\n"));

function planProject(text = "# Plan\n\nStep 1: failing tests first.\n") {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prgfix-")));
  const planPath = path.join(dir, "plan.md");
  fs.writeFileSync(planPath, text);
  return { dir, planPath };
}
function codeProject(tree = { "src/a.js": "export const a = 1;\n" }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "prgfixc-")));
  for (const [rel, c] of Object.entries(tree)) { const p = path.join(root, "repo", rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); }
  return { root };
}
const cli = (tool, args, env = {}, cwd) => spawnSync(process.execPath, [tool, ...args], {
  encoding: "utf8", cwd, env: { PATH: process.env.PATH, HTTPS_PROXY: "http://127.0.0.1:1", HTTP_PROXY: "http://127.0.0.1:1", ...env },
});
function stubFetch(mode) {
  const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), "prgfix-stub-"));
  const file = path.join(stubDir, "stub-fetch.mjs");
  const log = path.join(stubDir, "fetch.log"); fs.writeFileSync(log, "");
  fs.writeFileSync(file, `
import fs from "node:fs";
globalThis.fetch = async () => {
  fs.appendFileSync(process.env.FAKE_FETCH_LOG, "x\\n");
  const fr = process.env.FAKE_FETCH_MODE === "maxtokens" ? "MAX_TOKENS" : "STOP";
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Verdict: Go\\npartial" }] }, finishReason: fr }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 } }), { status: 200 });
};
`);
  return { env: { NODE_OPTIONS: "--import=" + pathToFileURL(file).href, FAKE_FETCH_LOG: log, FAKE_FETCH_MODE: mode },
    calls: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length };
}

// ------------------------------------------------------------------ PRG-14 scan the text we send
test("PRG-14 plan tool refuses a plan holding a token-shaped secret: exit 1, 0 requests, nothing written, reason names `plan` and never the secret", async () => {
  const { reviewPlan } = await loadPlan();
  for (const secret of [aiza(), skKey()]) {
    const { dir, planPath } = planProject(`# Plan\n\nuse ${secret} for the call\n`);
    const f = okFetch();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
    assert.equal(r.status, "not-run");
    assert.equal(r.exit, 1);
    assert.equal(f.calls.length, 0);
    assert.match(r.reason, /plan/i);
    assert.ok(!JSON.stringify(r).includes(secret), "the matched text is never echoed");
    assert.deepEqual(fs.readdirSync(dir), ["plan.md"]);
  }
});

test("PRG-14 plan tool also refuses a secret split over two lines (joinedViews) and a private key block", async () => {
  const { reviewPlan } = await loadPlan();
  const a = aiza();
  const split = `# Plan\n\nconst k = "${a.slice(0, 4)}" +\n  "${a.slice(4)}";\n`;
  const pem = ["-----BEGIN ", "RSA PRIVATE", " KEY-----"].join("");
  for (const text of [split, `# Plan\n${pem}\n`]) {
    const { dir, planPath } = planProject(text);
    const f = okFetch();
    const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
    assert.equal(r.status, "not-run", text);
    assert.equal(r.exit, 1);
    assert.equal(f.calls.length, 0);
    assert.ok(!JSON.stringify(r).includes(a.slice(4)));
  }
});

test("PRG-14 ordinary plan prose that says token or password is not refused (no false positive)", async () => {
  const { reviewPlan } = await loadPlan();
  const { dir, planPath } = planProject("# Plan\n\nRotate the token and the password policy. Step 1: failing tests first.\n");
  const f = okFetch();
  const r = await reviewPlan({ planPath, env: ENV, fetchImpl: f, now: NOW, cwd: dir });
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(f.calls.length, 1);
});

test("PRG-14 code tool refuses --focus text holding a secret shape or a split secret, naming `--focus` only; the run's own key too", async () => {
  const { reviewCode } = await loadCode();
  const a = aiza();
  for (const focus of [`look at ${a}`, `use ${skKey()}`, `k = "${a.slice(0, 4)}" +\n "${a.slice(4)}"`, `the key is ${KEY}`]) {
    const p = codeProject();
    const f = okFetch();
    const r = await reviewCode({ dir: "repo", env: ENV, fetchImpl: f, now: NOW, cwd: p.root, focus });
    assert.equal(r.status, "not-run", focus);
    assert.equal(r.exit, 1);
    assert.equal(f.calls.length, 0);
    assert.match(r.reason, /--focus/);
    assert.ok(![a, a.slice(4), skKey(), KEY].some((s) => r.reason.includes(s)), "reason never holds the matched text");
    assert.deepEqual(fs.readdirSync(p.root), ["repo"]);
  }
});

test("PRG-14 CLI: --focus with a secret exits 1 with 0 requests, and the secret is not on stdout or stderr", () => {
  const p = codeProject();
  const s = stubFetch("ok");
  const secret = aiza();
  const r = cli(CODE_TOOL, ["--run", "repo", "--focus", `see ${secret}`], { ...ENV, ...s.env }, p.root);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(s.calls(), 0);
  assert.match(r.stderr, /--focus/);
  assert.ok(!(r.stdout + r.stderr).includes(secret));
});

// ------------------------------------------------------------------ PRG-15 truncated replies
test("PRG-15 callModel carries finishReason on an ok result (MAX_TOKENS with text, STOP, and null for other providers)", async () => {
  const { callModel } = await loadMC();
  const a = await callModel({ alias: "gemini-hydrogen", prompt: "hi", env: ENV, fetchImpl: okFetch("partial", "MAX_TOKENS"), hardMaxUsd: 25 });
  assert.equal(a.status, "ok");
  assert.equal(a.finishReason, "MAX_TOKENS");
  const b = await callModel({ alias: "gemini-hydrogen", prompt: "hi", env: ENV, fetchImpl: okFetch("done", "STOP") });
  assert.equal(b.finishReason, "STOP");
  const c = await callModel({ alias: "gemini-hydrogen", prompt: "hi", env: ENV, fetchImpl: okFetch("done") });
  assert.equal(c.finishReason, null);
});

test("PRG-15 plan review with text and MAX_TOKENS is saved, status ok, header says `truncated: yes (token cap reached)`; a STOP reply has no truncated line", async () => {
  const { reviewPlan } = await loadPlan();
  const cut = planProject();
  const r = await reviewPlan({ planPath: cut.planPath, env: ENV, fetchImpl: okFetch("Verdict: Fix first\nhalf a", "MAX_TOKENS"), now: NOW, cwd: cut.dir });
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(r.truncated, true);
  const body = fs.readFileSync(r.reviewPath, "utf8");
  assert.match(headerOf(body), /^- truncated: yes \(token cap reached\)$/m);
  assert.match(body, /half a/);
  const whole = planProject();
  const r2 = await reviewPlan({ planPath: whole.planPath, env: ENV, fetchImpl: okFetch(REPLY, "STOP"), now: NOW, cwd: whole.dir });
  assert.equal(r2.status, "ok");
  assert.ok(!r2.truncated);
  assert.doesNotMatch(fs.readFileSync(r2.reviewPath, "utf8"), /truncated/i);
});

test("PRG-15 code review: same header line and ok result for MAX_TOKENS with text", async () => {
  const { reviewCode } = await loadCode();
  const p = codeProject();
  const r = await reviewCode({ dir: "repo", env: ENV, fetchImpl: okFetch("Verdict: Fix first\nhalf a", "MAX_TOKENS"), now: NOW, cwd: p.root });
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(r.truncated, true);
  assert.match(headerOf(fs.readFileSync(r.reviewPath, "utf8")), /^- truncated: yes \(token cap reached\)$/m);
  const q = codeProject();
  const r2 = await reviewCode({ dir: "repo", env: ENV, fetchImpl: okFetch(REPLY, "STOP"), now: NOW, cwd: q.root });
  assert.doesNotMatch(fs.readFileSync(r2.reviewPath, "utf8"), /truncated/i);
});

test("PRG-15 CLI (both tools): a truncated reply prints `truncated: yes (token cap reached)` on stderr and still exits 0", () => {
  const { dir, planPath } = planProject();
  const s = stubFetch("maxtokens");
  const a = cli(PLAN_TOOL, ["--run", planPath], { ...ENV, ...s.env }, dir);
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stderr, /truncated: yes \(token cap reached\)/);
  const p = codeProject();
  const b = cli(CODE_TOOL, ["--run", "repo"], { ...ENV, ...stubFetch("maxtokens").env }, p.root);
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stderr, /truncated: yes \(token cap reached\)/);
  const c = cli(CODE_TOOL, ["--run", "repo"], { ...ENV, ...stubFetch("stop").env }, codeProject().root);
  assert.doesNotMatch(c.stderr, /truncated/);
});

// ------------------------------------------------------------------ PRG-16 --out checked before the request
test("PRG-16 --out pointing at an existing directory is refused before any request: exit 2, 0 fetch calls, nothing written", async () => {
  const { reviewCode } = await loadCode();
  const p = codeProject();
  fs.mkdirSync(path.join(p.root, "reports"));
  const f = okFetch();
  const r = await reviewCode({ dir: "repo", env: ENV, fetchImpl: f, now: NOW, cwd: p.root, out: "reports" });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 2);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(fs.readdirSync(p.root).sort(), ["repo", "reports"]);
  assert.deepEqual(fs.readdirSync(path.join(p.root, "reports")), []);
});

test("PRG-16 --out whose parent does not exist, or is a file (not a writable folder), is refused before any request and creates nothing", async () => {
  const { reviewCode } = await loadCode();
  const p = codeProject();
  fs.writeFileSync(path.join(p.root, "afile"), "x");
  for (const out of ["missing/dir/r.md", "afile/r.md"]) {
    const f = okFetch();
    const r = await reviewCode({ dir: "repo", env: ENV, fetchImpl: f, now: NOW, cwd: p.root, out });
    assert.equal(r.status, "not-run", out);
    assert.equal(r.exit, 2, out);
    assert.equal(f.calls.length, 0, out);
  }
  assert.deepEqual(fs.readdirSync(p.root).sort(), ["afile", "repo"], "no folder was created");
});

test("PRG-16 --out in a read-only parent is refused before any request (skipped when running as root, which ignores permissions)", async (t) => {
  if (process.getuid?.() === 0) return t.skip("running as root: chmod cannot make a folder unwritable; labeled stub, not run here");
  const { reviewCode } = await loadCode();
  const p = codeProject();
  const ro = path.join(p.root, "ro"); fs.mkdirSync(ro); fs.chmodSync(ro, 0o500);
  const f = okFetch();
  const r = await reviewCode({ dir: "repo", env: ENV, fetchImpl: f, now: NOW, cwd: p.root, out: "ro/r.md" });
  fs.chmodSync(ro, 0o700);
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 2);
  assert.equal(f.calls.length, 0);
});

test("PRG-16 CLI: --out at a directory exits 2 with 0 requests", () => {
  const p = codeProject();
  fs.mkdirSync(path.join(p.root, "reports"));
  const s = stubFetch("ok");
  const r = cli(CODE_TOOL, ["--run", "repo", "--out", "reports"], { ...ENV, ...s.env }, p.root);
  assert.equal(r.status, 2, r.stderr);
  assert.equal(s.calls(), 0);
});

// ------------------------------------------------------------------ PRG-17 ceiling in --plan, honest cost
test("PRG-17a plan tool --plan validates --max-usd like --run: 25.01 exits 1 naming the ceiling, 25 exits 0, still no network call", () => {
  const { dir, planPath } = planProject();
  const s = stubFetch("ok");
  const env = { ...ENV, ...s.env };
  const over = cli(PLAN_TOOL, ["--plan", planPath, "--max-usd", "25.01"], env, dir);
  const overRun = cli(PLAN_TOOL, ["--run", planPath, "--max-usd", "25.01"], env, dir);
  assert.equal(over.status, 1, over.stderr);
  assert.equal(over.status, overRun.status, "same exit code as --run");
  assert.match(over.stderr, /hard ceiling \$25\.00/);
  const ok = cli(PLAN_TOOL, ["--plan", planPath, "--max-usd", "25"], env, dir);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /no network call made/);
  assert.equal(s.calls(), 0);
});

test("PRG-17a code tool --plan refuses 25.01 the same way as --run (exit 1, ceiling named)", () => {
  const p = codeProject();
  const a = cli(CODE_TOOL, ["--plan", "repo", "--max-usd", "25.01"], ENV, p.root);
  const b = cli(CODE_TOOL, ["--run", "repo", "--max-usd", "25.01"], ENV, p.root);
  assert.equal(a.status, 1, a.stderr);
  assert.equal(a.status, b.status);
  assert.match(a.stderr, /hard ceiling \$25\.00/);
});

test("PRG-17b a result with cost_usd null prints `unmeasured`, never `$0`: header, result and CLI stderr (both tools)", async () => {
  const { reviewPlan } = await loadPlan();
  const { reviewCode } = await loadCode();
  const pp = planProject();
  const r = await reviewPlan({ planPath: pp.planPath, env: ENV, fetchImpl: okFetch(), now: NOW, cwd: pp.dir });
  assert.equal(r.status, "ok");
  assert.equal(r.cost_usd, null);
  const ph = headerOf(fs.readFileSync(r.reviewPath, "utf8"));
  assert.match(ph, /^- cost: unmeasured$/m);
  assert.doesNotMatch(ph, /\$0/);
  const cp = codeProject();
  const c = await reviewCode({ dir: "repo", env: ENV, fetchImpl: okFetch(), now: NOW, cwd: cp.root });
  assert.equal(c.cost_usd, null);
  const ch = headerOf(fs.readFileSync(c.reviewPath, "utf8"));
  assert.match(ch, /^- cost: unmeasured$/m);
  assert.doesNotMatch(ch, /\$0/);
});

test("PRG-17b guard (passes today, must stay green): --plan keeps its known-estimate wording `$0.000000 (free tier`", async () => {
  const { reviewPlan } = await loadPlan();
  const pp = planProject();
  const paid = spy(() => googleOk());
  // a numeric cost can only come from a provider that reports one; simulate by wrapping callModel's result is not possible here,
  // so pin the --plan wording only: the estimate is a known number and stays labeled.
  void reviewPlan; void paid;
  const out = cli(PLAN_TOOL, ["--plan", pp.planPath], ENV, pp.dir);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /max cost: \$0\.000000 \(free tier/);
  const p = codeProject();
  const o2 = cli(CODE_TOOL, ["--plan", "repo"], ENV, p.root);
  assert.match(o2.stdout, /max cost: \$0\.000000 \(free tier/);
});

test("PRG-17b CLI --run prints `cost: unmeasured` on stderr for a Google reply and never `cost: $0`", () => {
  const { dir, planPath } = planProject();
  const a = cli(PLAN_TOOL, ["--run", planPath], { ...ENV, ...stubFetch("ok").env }, dir);
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stderr, /cost: unmeasured/);
  assert.doesNotMatch(a.stderr + a.stdout, /"cost_usd": 0\b/);
  const p = codeProject();
  const b = cli(CODE_TOOL, ["--run", "repo"], { ...ENV, ...stubFetch("ok").env }, p.root);
  assert.match(b.stderr, /cost: unmeasured/);
  assert.doesNotMatch(b.stderr + b.stdout, /"cost_usd": 0\b/);
});
