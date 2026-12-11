// Failing-first tests for tools/gemini-visual-pass.mjs (GEMPASS-n): the non-Claude Gemini visual pass that runs
// beside ux-reviewer on screenshots. Same call shape as abundance-town evals/multi-model-dispatch/gemini_qa.py
// (OpenRouter chat/completions, data-URL images, usage include). No network: fetchImpl is injected and the CLI
// tests use --plan or a missing key. Fake keys are built at runtime. `now` is assumed to return milliseconds.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "gemini-visual-pass.mjs");
const load = () => import(pathToFileURL(TOOL).href);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "gempass-"));
const FAKE_KEY = ["sk", "or", "v1", "abcdef0123456789"].join("-");
const shot = (name, n = 100) => ({ name, bytes: Buffer.alloc(n, 7), mime: "image/png" });
const okResponse = (text = "GM-R1 | P1 | contrast | Home header | text reads \"Sign in\" in pale grey | darken") =>
  new Response(JSON.stringify({
    choices: [{ message: { content: text } }],
    usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280, cost: 0.0012 },
  }), { status: 200, headers: { "content-type": "application/json" } });
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const cli = (args, env = {}) => spawnSync(process.execPath, [TOOL, ...args], {
  encoding: "utf8", cwd: ROOT,
  env: { PATH: process.env.PATH, HTTPS_PROXY: "http://127.0.0.1:1", HTTP_PROXY: "http://127.0.0.1:1", ...env },
});

test("GEMPASS-1 buildRequest: OpenRouter body, default model, data-URL images, usage include", async () => {
  const { buildRequest } = await load();
  const body = buildRequest({ product: "Demo", shots: [shot("a.png"), { name: "b.jpg", bytes: Buffer.from("xyz"), mime: "image/jpeg" }], notes: "dark mode" });
  assert.equal(body.model, "google/gemini-3.8-flash");
  assert.deepEqual(body.usage, { include: true });
  assert.ok(Number.isInteger(body.max_tokens) && body.max_tokens > 0);
  const content = body.messages[0].content;
  assert.equal(content[0].type, "text");
  const imgs = content.filter((c) => c.type === "image_url");
  assert.equal(imgs.length, 2);
  assert.equal(imgs[0].image_url.url, "data:image/png;base64," + Buffer.alloc(100, 7).toString("base64"));
  assert.equal(imgs[1].image_url.url, "data:image/jpeg;base64," + Buffer.from("xyz").toString("base64"));
  assert.match(content[0].text, /Demo/);
  assert.match(content[0].text, /dark mode/);
  assert.equal(buildRequest({ model: "google/other", product: "D", shots: [shot("a.png")] }).model, "google/other");
});

test("GEMPASS-2 prompt: six-field GM-R lines, quote evidence for P0/P1, 'unclear', screenshots only", async () => {
  const { buildRequest } = await load();
  const text = buildRequest({ product: "Demo", shots: [shot("a.png")] }).messages[0].content[0].text;
  assert.match(text, /GM-R1 \| P0-P2 \| rule \| where \| problem \| fix/);
  assert.match(text, /quote/i);
  assert.match(text, /P0/);
  assert.match(text, /P1/);
  assert.match(text, /unclear/);
  assert.match(text, /screenshots? only|only the screenshots|not (the )?code/i);
});

test("GEMPASS-3 estimateCost: inputTokens and maxUsd grow with images and are numbers", async () => {
  const { buildRequest, estimateCost } = await load();
  const one = estimateCost(buildRequest({ product: "D", shots: [shot("a.png", 50_000)] }));
  const four = estimateCost(buildRequest({ product: "D", shots: [1, 2, 3, 4].map((i) => shot(`s${i}.png`, 50_000)) }));
  for (const e of [one, four]) {
    assert.ok(Number.isFinite(e.inputTokens) && e.inputTokens > 0);
    assert.ok(Number.isFinite(e.maxUsd) && e.maxUsd > 0);
  }
  assert.ok(four.inputTokens > one.inputTokens);
  assert.ok(four.maxUsd >= one.maxUsd);
  assert.ok(one.maxUsd < 0.10, "a normal single screenshot is well under the cap");
});

test("GEMPASS-4 runPass refuses more than 8 shots without calling the network", async () => {
  const { runPass } = await load();
  const out = tmp(); let calls = 0;
  const r = await runPass({ product: "D", shots: Array.from({ length: 9 }, (_, i) => shot(`s${i}.png`)), outDir: out,
    env: { OPENROUTER_API_KEY: FAKE_KEY }, fetchImpl: async () => { calls++; return okResponse(); }, now: () => 0 });
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /8/);
  assert.equal(calls, 0);
  assert.equal(fs.existsSync(path.join(out, "gemini-pass.json")), false);
});

test("GEMPASS-5 runPass refuses when the estimate is over 0.10 USD (boundary: huge input)", async () => {
  const { runPass } = await load();
  const out = tmp(); let calls = 0;
  const r = await runPass({ product: "D", shots: [shot("a.png")], notes: "x".repeat(20_000_000), outDir: out,
    env: { OPENROUTER_API_KEY: FAKE_KEY }, fetchImpl: async () => { calls++; return okResponse(); }, now: () => 0 });
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /0\.10|cost|cap/i);
  assert.equal(calls, 0);
});

test("GEMPASS-6 runPass without OPENROUTER_API_KEY is not-run, names the variable, no call, no receipt", async () => {
  const { runPass } = await load();
  for (const env of [{}, { OPENROUTER_API_KEY: "" }, { OPENROUTER_API_KEY: "   " }]) {
    const out = tmp(); let calls = 0;
    const r = await runPass({ product: "D", shots: [shot("a.png")], outDir: out, env, fetchImpl: async () => { calls++; return okResponse(); }, now: () => 0 });
    assert.equal(r.status, "not-run");
    assert.match(r.reason, /OPENROUTER_API_KEY/);
    assert.equal(calls, 0);
    assert.equal(fs.existsSync(path.join(out, "gemini-pass.json")), false);
  }
});

test("GEMPASS-7 runPass ok: posts to OpenRouter with bearer key, writes a receipt with basenames only and no key", async () => {
  const { runPass } = await load();
  const out = tmp(); const seen = [];
  const ticks = [10_000, 12_500];
  const r = await runPass({
    product: "Demo", shots: [shot("/secret/home/user/a.png"), shot("C:\\Users\\me\\b.png")], outDir: out,
    env: { OPENROUTER_API_KEY: FAKE_KEY },
    fetchImpl: async (url, init) => { seen.push({ url: String(url), init }); return okResponse(); },
    now: () => ticks.shift(),
  });
  assert.equal(r.status, "ok");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.headers.Authorization, "Bearer " + FAKE_KEY);
  const raw = fs.readFileSync(path.join(out, "gemini-pass.json"), "utf8");
  const rec = JSON.parse(raw);
  assert.equal(rec.model, "google/gemini-3.8-flash");
  assert.equal(rec.seconds, 2.5);
  assert.equal(rec.usage.total_tokens, 1280);
  assert.equal(rec.cost_usd, 0.0012);
  assert.match(rec.text, /GM-R1/);
  assert.deepEqual(rec.inputs, ["a.png", "b.png"]);
  assert.ok(!raw.includes(FAKE_KEY), "key must never be in the receipt");
  assert.ok(!raw.includes("/secret") && !raw.includes("Users"), "no directory paths in the receipt");
  assert.ok(!raw.includes("base64"), "image data is not stored in the receipt");
});

test("GEMPASS-8 runPass: HTTP error, thrown fetch and empty reply are not-run with a reason, never ok", async () => {
  const { runPass } = await load();
  const cases = {
    "http 401": async () => new Response("no", { status: 401 }),
    "network throw": async () => { throw new Error("ECONNRESET"); },
    "no choices": async () => new Response(JSON.stringify({ choices: [] }), { status: 200 }),
  };
  for (const [name, fetchImpl] of Object.entries(cases)) {
    const out = tmp();
    const r = await runPass({ product: "D", shots: [shot("a.png")], outDir: out, env: { OPENROUTER_API_KEY: FAKE_KEY }, fetchImpl, now: () => 0 });
    assert.equal(r.status, "not-run", name);
    assert.ok(r.reason && r.reason.length > 0, name);
    assert.ok(!String(r.reason).includes(FAKE_KEY), name + ": reason must not leak the key");
  }
});

test("GEMPASS-9 runPass with zero shots is not-run (empty state)", async () => {
  const { runPass } = await load();
  const r = await runPass({ product: "D", shots: [], outDir: tmp(), env: { OPENROUTER_API_KEY: FAKE_KEY }, fetchImpl: async () => okResponse(), now: () => 0 });
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /shot|image|screenshot/i);
});

test("GEMPASS-10 parseFindings keeps full six-field GM-R rows and rejects short or empty-field rows", async () => {
  const { parseFindings } = await load();
  const rows = parseFindings([
    "Here are my findings:",
    "GM-R1 | P1 | contrast | Home header | reads \"Sign in\" in pale grey | darken it",
    "GM-R2 | P2 | spacing | Footer | cramped | add padding",
    "GM-R3 | P0 | tap target | Menu | only five fields |",
    "GM-R4 | P1 | rule | where | problem",
    "GM-R5 |  | rule | where | problem | fix",
    "R6 | P2 | rule | where | problem | fix",
    "GM-R7 | P3 | rule | where | problem | fix",
  ].join("\n"));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].id, "GM-R1");
  assert.equal(rows[0].priority, "P1");
  assert.equal(rows[0].rule, "contrast");
  assert.equal(rows[0].where, "Home header");
  assert.match(rows[0].problem, /Sign in/);
  assert.equal(rows[0].fix, "darken it");
  assert.equal(rows[1].id, "GM-R2");
  assert.deepEqual(parseFindings(""), []);
  assert.deepEqual(parseFindings("No issues. unclear"), []);
});

test("GEMPASS-11 CLI --plan makes no network call and prints model, image count and max cost, exit 0", () => {
  const dir = tmp(); const a = path.join(dir, "a.png"); const b = path.join(dir, "b.png");
  fs.writeFileSync(a, Buffer.alloc(64, 1)); fs.writeFileSync(b, Buffer.alloc(64, 2));
  const r = cli(["--plan", "--product", "Demo", a, b]); // no key in env, proxy points nowhere
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /google\/gemini-3\.8-flash/);
  assert.match(r.stdout, /\b2\b.*(image|shot)|(image|shot).*\b2\b/i);
  assert.match(r.stdout, /max.*\$?\s?0\.\d+|\$\s?0\.\d+/i);
});

test("GEMPASS-12 CLI --run without OPENROUTER_API_KEY prints the exact message and exits 3", () => {
  const dir = tmp(); const a = path.join(dir, "a.png"); fs.writeFileSync(a, Buffer.alloc(64, 1));
  const r = cli(["--run", "--product", "Demo", "--out", path.join(dir, "out"), a]);
  assert.equal(r.status, 3);
  assert.ok((r.stdout + r.stderr).includes("gemini pass not run: OPENROUTER_API_KEY not set"));
  assert.equal(fs.existsSync(path.join(dir, "out", "gemini-pass.json")), false);
});

test("GEMPASS-13 CLI bad args exit 2: no mode, --run without --out, no shots, unknown flag, missing file", () => {
  const dir = tmp(); const a = path.join(dir, "a.png"); fs.writeFileSync(a, Buffer.alloc(64, 1));
  const env = { OPENROUTER_API_KEY: FAKE_KEY };
  assert.equal(cli([a], env).status, 2, "no --plan or --run");
  assert.equal(cli(["--run", "--product", "D", a], env).status, 2, "--run needs --out");
  assert.equal(cli(["--plan", "--product", "D"], env).status, 2, "no shots");
  assert.equal(cli(["--plan", "--bogus", "--product", "D", a], env).status, 2, "unknown flag");
  assert.equal(cli(["--plan", "--product", "D", path.join(dir, "nope.png")], env).status, 2, "missing file");
});

test("GEMPASS-14 CLI --plan with 9 shots refuses (cap of 8) and is not exit 0", () => {
  const dir = tmp(); const files = [];
  for (let i = 0; i < 9; i++) { const p = path.join(dir, `s${i}.png`); fs.writeFileSync(p, Buffer.alloc(64, i)); files.push(p); }
  const r = cli(["--plan", "--product", "D", ...files]);
  assert.notEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /8/);
});

test("GEMPASS-15 docs: ux-reviewer, ux-review skill and studio-standard section 4 name gemini-visual-pass", () => {
  assert.match(read("plugins/studio/agents/ux-reviewer.md"), /gemini-visual-pass/);
  assert.match(read("plugins/studio/skills/ux-review/SKILL.md"), /gemini-visual-pass/);
  const std = read("docs/studio-standard.md");
  const s4 = std.slice(std.indexOf("## 4. "), std.indexOf("## 5. "));
  assert.ok(s4.length > 100, "section 4 found");
  assert.match(s4, /gemini-visual-pass/);
});

test("GEMPASS-16 ux-reviewer names rule GEM-1: fix or rebut every GM-R finding before Ready", () => {
  const t = read("plugins/studio/agents/ux-reviewer.md");
  assert.match(t, /GEM-1/);
  assert.match(t, /GM-R/);
  assert.match(t, /rebut/i);
  assert.match(t, /Ready/);
});

test("GEMPASS-17 sync-tools.sh copies gemini-visual-pass by name and in the default all-tools run", () => {
  const named = tmp();
  let r = spawnSync("bash", [path.join(ROOT, "scripts", "sync-tools.sh"), named, "gemini-visual-pass"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(named, "scripts", "gemini-visual-pass.mjs")));
  const all = tmp();
  r = spawnSync("bash", [path.join(ROOT, "scripts", "sync-tools.sh"), all], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(all, "scripts", "gemini-visual-pass.mjs")), "default for every project, not studio-only");
});
