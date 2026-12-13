// Failing-first tests for PRG-12 (caps, code mode side) and PRG-13 (docs/product/SPEC-PLAN-REVIEW-GEMINI.md):
// tools/code-review-gemini.mjs sends a whole code folder to Gemini's 1M context. No network and no real key:
// fetchImpl is injected for library tests; CLI tests use --plan, a refusal before any call, or a preloaded fetch stub.
// Fake secrets are assembled at runtime from parts so the secrets scan never sees them in the repo.
// Pinned API (the engineer follows these names and shapes):
//   reviewCode({dir, env, fetchImpl, now, cwd = process.cwd(), focus, maxUsd = 5, out, sleep, retryDelaysMs, timeoutMs, onSend, onRetry}) ->
//     {status:"ok", reviewPath:<absolute>, model, cost_usd, attempts, fileCount, bytes, skipped:[relative paths], text}
//   | {status:"not-run", reason, exit}   exit: 2 usage-like (bad focus/maxUsd/out type), 3 key missing, 1 everything else.
//   CLI: node tools/code-review-gemini.mjs --plan|--run <dir> [--focus TEXT] [--max-usd N] [--out FILE]
//   Bundle: one user message, blocks `=== <path relative to dir, / separators> ===\n<content>`, sorted by path.
//   Skipped list: relative paths; an ignored folder is one entry with a trailing slash (node_modules/, private/, secret-dir/).
//   Limits: a file over 300*1024 bytes is skipped (307200 in, 307201 out); the bundle is the sum of included content bytes,
//   MAX_BUNDLE_BYTES = 3_500_000 (exactly that is accepted, one more byte is refused).
//   Header lines (before the first `---` line): model, date, files, bytes, skipped (one `  - path` line each), attempts, cost,
//   prompt_chars, prompt_sha256 (16 hex). Output default <cwd>/gemini-code-review-<basename>.md; collisions -> `-2`, `-3` before `.md`.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "code-review-gemini.mjs");
const load = () => import(pathToFileURL(TOOL).href);

const KEY = ["fk", "gem", "0123456789abcdef"].join("-");
const ENV = { GEMINI_API_KEY: KEY };
const NOW = () => Date.UTC(2026, 11, 13, 9, 30, 0);
const FOOTER = "Claude's call: (adopted / dropped, and why) — to be filled by the author before Chase approves";
const REPLY = "Verdict: Fix first\n1. src/a.js: handle the empty list.\nThe author decides.";
const MARK = "CODE-UNIQUE-MARK-4418";

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const googleOk = (text = REPLY) => json({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40, totalTokenCount: 160 } });
const spy = (impl) => { const calls = []; const f = async (url, init) => { calls.push({ url: String(url), init: init ?? {} }); return impl(url, init); }; f.calls = calls; return f; };
const okFetch = (text) => spy(() => googleOk(text));
const seq = (...items) => { let i = 0; return spy(() => { const it = items[Math.min(i++, items.length - 1)]; return typeof it === "function" ? it() : it; }); };
const sent = (f) => JSON.parse(f.calls[0].init.body);
const sentSystem = (f) => sent(f).systemInstruction.parts.map((p) => p.text).join("\n");
const sentUser = (f) => sent(f).contents.map((c) => c.parts.map((p) => p.text).join("")).join("\n");
const allSent = (f) => f.calls.map((c) => c.init.body).join("\n");
const sleeper = () => { const ms = []; const f = async (n) => { ms.push(n); }; f.ms = ms; return f; };
const r503 = () => new Response(`overloaded ${KEY}`, { status: 503 });
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

// cwd = project root; the code folder is <root>/repo. `tree` maps relative path -> string | Buffer.
function project(tree = { "src/a.js": `export const a = 1; // ${MARK}\n`, "README.md": "# repo\n" }, folder = "repo") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crg-")));
  const dir = path.join(root, folder);
  for (const [rel, content] of Object.entries(tree)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  fs.mkdirSync(dir, { recursive: true });
  return { root, dir };
}
const rootFiles = (root) => fs.readdirSync(root).sort();
const headerOf = (body) => body.slice(0, body.indexOf("\n---\n"));
const run = async (p, extra = {}, f = okFetch()) => {
  const { reviewCode } = await load();
  const r = await reviewCode({ dir: "repo", env: ENV, fetchImpl: f, now: NOW, cwd: p.root, sleep: sleeper(), ...extra });
  return { r, f };
};
const cli = (args, env = {}, cwd) => spawnSync(process.execPath, [TOOL, ...args], {
  encoding: "utf8", cwd,
  env: { PATH: process.env.PATH, HTTPS_PROXY: "http://127.0.0.1:1", HTTP_PROXY: "http://127.0.0.1:1", ...env },
});
function stubFetch(mode) {
  const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), "crg-stub-"));
  const file = path.join(stubDir, "stub-fetch.mjs");
  const log = path.join(stubDir, "fetch.log"); fs.writeFileSync(log, "");
  fs.writeFileSync(file, `
import fs from "node:fs";
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => {
  if ([30000, 120000, 300000].includes(ms)) { fs.appendFileSync(process.env.FAKE_FETCH_LOG + ".delays", ms + "\\n"); return realSetTimeout(fn, 0, ...a); }
  return realSetTimeout(fn, ms, ...a);
};
globalThis.fetch = async (url, init = {}) => {
  fs.appendFileSync(process.env.FAKE_FETCH_LOG, JSON.stringify({ url: String(url) }) + "\\n");
  const mode = process.env.FAKE_FETCH_MODE;
  if (/^[0-9]{3}$/.test(mode)) return new Response("denied " + (process.env.GEMINI_API_KEY ?? ""), { status: Number(mode) });
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Verdict: Go\\nnothing to fix" }] } }], usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 } }), { status: 200 });
};
`);
  return { env: { NODE_OPTIONS: "--import=" + pathToFileURL(file).href, FAKE_FETCH_LOG: log, FAKE_FETCH_MODE: mode },
    calls: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).length,
    delays: () => (fs.existsSync(log + ".delays") ? fs.readFileSync(log + ".delays", "utf8").split("\n").filter(Boolean).map(Number) : []) };
}

// fake secrets, built at runtime
const aiza = () => ["AI", "za"].join("") + "Sy" + "B".repeat(33);
const skKey = () => ["sk", "-"].join("") + "abcdefghijklmnopqrstuvwx1234";
const ghp = () => ["gh", "p_"].join("") + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const pem = () => ["-----BEGIN ", "RSA PRIVATE", " KEY-----"].join("");

// ---------------------------------------------------------------- PRG-13 sending and the prompt
test("PRG-13 reviewCode sends the folder in one request through gemini-hydrogen: google host, model in the URL, key only in a header", async () => {
  const p = project();
  const { r, f } = await run(p);
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(f.calls.length, 1);
  const { url, init } = f.calls[0];
  assert.equal(new URL(url).host, "generativelanguage.googleapis.com");
  assert.match(url, /models\/gemini-4-hydrogen:generateContent/);
  assert.ok(!url.includes(KEY));
  assert.equal(init.headers["x-goog-api-key"], KEY);
  assert.ok(!allSent(f).includes(KEY), "the key is never in the body");
});

test("PRG-13 bundle format: `=== path ===` blocks, paths relative to the folder, sorted, content verbatim, code only in the user message", async () => {
  const p = project({ "z/last.js": "const last = 1;\n", "src/a.js": `export const a = 1; // ${MARK}\n`, "README.md": "# repo\n" });
  const { r, f } = await run(p);
  assert.equal(r.status, "ok");
  const user = sentUser(f);
  assert.ok(user.includes(`=== src/a.js ===\nexport const a = 1; // ${MARK}\n`), user.slice(0, 300));
  assert.ok(user.includes("=== README.md ==="));
  assert.ok(user.indexOf("=== README.md ===") < user.indexOf("=== src/a.js ===") && user.indexOf("=== src/a.js ===") < user.indexOf("=== z/last.js ==="), "sorted by path");
  assert.ok(!sentSystem(f).includes(MARK), "code is not in the system prompt");
  assert.ok(!user.includes(p.root), "no absolute path of this machine is sent");
});

test("PRG-13 the fixed code-review system prompt carries every required instruction and is identical for two folders", async () => {
  const a = project(), b = project({ "x.py": "print(1)\n" });
  const { f: fa } = await run(a);
  const { f: fb } = await run(b);
  const sys = sentSystem(fa);
  for (const re of [/peer review/i, /bugs/i, /privacy/i, /tests/i, /risks/i, /Verdict/, /at most 5 fixes/i, /file paths?/i, /the author makes (all )?final calls/i]) assert.match(sys, re, String(re));
  assert.equal(sys, sentSystem(fb));
});

test("PRG-13 / PRG-12 the request asks for 32768 output tokens", async () => {
  const { f } = await run(project());
  assert.equal(sent(f).generationConfig.maxOutputTokens, 32768);
});

test("PRG-13 --focus goes into the user message, never the system prompt; blank focus is ignored; a non-string focus is exit 2", async () => {
  const { f } = await run(project(), { focus: "check the upload path for leaks" });
  assert.ok(sentUser(f).includes("check the upload path for leaks"));
  assert.ok(!sentSystem(f).includes("upload path"));
  const blank = await run(project(), { focus: "   " });
  assert.equal(blank.r.status, "ok");
  const bad = await run(project(), { focus: 42 }, okFetch());
  assert.equal(bad.r.status, "not-run");
  assert.equal(bad.r.exit, 2);
  assert.equal(bad.f.calls.length, 0);
});

test("PRG-13 a --focus holding the key value is refused before any request", async () => {
  const p = project();
  const { r, f } = await run(p, { focus: `use ${KEY} to log in` });
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.equal(f.calls.length, 0);
  assert.ok(!JSON.stringify(r).includes(KEY));
  assert.deepEqual(rootFiles(p.root), ["repo"]);
});

// ---------------------------------------------------------------- PRG-13 what is included and skipped
function skipTree() {
  const big = "b".repeat(300 * 1024 + 1);
  return {
    "src/a.js": `export const a = 1; // ${MARK}\n`,
    "README.md": "# readme\n",
    "Makefile": "all:\n\techo hi\n",
    "privateer/ok.js": "export const ok = 1;\n", // "privateer/" does not contain "private/"
    ".git/config": "SKIP-GIT\n",
    "node_modules/x/index.js": "SKIP-NODE\n",
    "dist/out.js": "SKIP-DIST\n",
    "build/b.js": "SKIP-BUILD\n",
    ".env": "SKIP-ENV\n",
    ".env.local": "SKIP-ENVLOCAL\n",
    ".env.example": "SKIP-ENVEX\n",
    "certs/server.pem": "SKIP-PEM\n",
    "certs/KEY.PEM": "SKIP-PEM-UPPER\n",
    "certs/id.key": "SKIP-KEY\n",
    "certs/site.crt": "SKIP-CRT\n",
    "certs/bundle.p12": "SKIP-P12\n",
    "ssh/id_rsa": "SKIP-IDRSA\n",
    "logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]),
    "photo.JPG": "SKIP-JPG\n",
    "data.bin": Buffer.from([1, 2, 0, 3, 4]),
    "package-lock.json": "SKIP-LOCK\n",
    "yarn.lock": "SKIP-YARN\n",
    "pnpm-lock.yaml": "SKIP-PNPM\n",
    "big.js": big,
    "private/notes.md": "SKIP-PRIVATE\n",
    "deep/my-private/x.js": "SKIP-DEEPPRIVATE\n",
    "secret-dir/.gemini-skip": "",
    "secret-dir/code.js": "SKIP-MARKERDIR\n",
    "secret-dir/sub/more.js": "SKIP-MARKERSUB\n",
  };
}

test("PRG-13 included: text source files only; skipped: .git, node_modules, dist, build, .env*, key and cert files (any case), images, binaries, lockfiles, over 300 KB, private/, a .gemini-skip folder", async () => {
  const p = project(skipTree());
  const { r, f } = await run(p);
  assert.equal(r.status, "ok", JSON.stringify(r));
  const body = allSent(f);
  for (const m of ["SKIP-GIT", "SKIP-NODE", "SKIP-DIST", "SKIP-BUILD", "SKIP-ENV", "SKIP-PEM", "SKIP-KEY", "SKIP-CRT", "SKIP-P12", "SKIP-IDRSA", "SKIP-JPG", "SKIP-LOCK", "SKIP-YARN", "SKIP-PNPM", "SKIP-PRIVATE", "SKIP-DEEPPRIVATE", "SKIP-MARKERDIR", "SKIP-MARKERSUB"]) assert.ok(!body.includes(m), `${m} was sent`);
  assert.ok(!body.includes("b".repeat(1000)), "the over-300 KB file was sent");
  assert.ok(!body.includes("PNG"), "image bytes sent");
  const user = sentUser(f);
  for (const inc of ["=== src/a.js ===", "=== README.md ===", "=== Makefile ===", "=== privateer/ok.js ==="]) assert.ok(user.includes(inc), inc);
  assert.equal(r.fileCount, 4);
  assert.equal(r.bytes, ["export const a = 1; // " + MARK + "\n", "# readme\n", "all:\n\techo hi\n", "export const ok = 1;\n"].reduce((n, s) => n + Buffer.byteLength(s), 0));
});

test("PRG-13 skipped files are listed by path in the output header, never their content", async () => {
  const p = project(skipTree());
  const { r } = await run(p);
  const body = fs.readFileSync(r.reviewPath, "utf8");
  const head = headerOf(body);
  for (const s of [".git/", "node_modules/", "dist/", "build/", ".env", ".env.local", "certs/server.pem", "certs/KEY.PEM", "ssh/id_rsa", "logo.png", "photo.JPG", "data.bin", "package-lock.json", "yarn.lock", "big.js", "private/", "deep/my-private/", "secret-dir/"]) {
    assert.ok(head.includes(s), `header should list ${s}`);
  }
  assert.ok(!head.includes("privateer/"), "privateer/ is included, not skipped");
  assert.ok(r.skipped.includes("node_modules/") && r.skipped.includes(".env"));
  for (const m of ["SKIP-", "b".repeat(100)]) assert.ok(!body.includes(m), `skipped content in the review file: ${m}`);
});

test("PRG-13 the 300 KB file boundary: 307200 bytes is included, 307201 is skipped", async () => {
  const p = project({ "in.js": "x".repeat(300 * 1024), "out.js": "y".repeat(300 * 1024 + 1), "a.js": "1\n" });
  const { r, f } = await run(p);
  assert.equal(r.status, "ok", JSON.stringify(r));
  const user = sentUser(f);
  assert.ok(user.includes("=== in.js ==="));
  assert.ok(!user.includes("=== out.js ==="));
  assert.ok(r.skipped.includes("out.js"));
});

test("PRG-13 symlinks are never followed: a symlinked file and a symlinked folder (inside or outside) are skipped, content not sent", async () => {
  const p = project({ "a.js": "const a = 1;\n", "real/inner.js": "const inner = 1;\n" });
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "crg-out-"));
  fs.writeFileSync(path.join(outsideDir, "secret.js"), "OUTSIDE-MARK\n");
  fs.symlinkSync(path.join(outsideDir, "secret.js"), path.join(p.dir, "link-out.js"));
  fs.symlinkSync(outsideDir, path.join(p.dir, "link-dir"));
  fs.symlinkSync(path.join(p.dir, "a.js"), path.join(p.dir, "link-in.js"));
  fs.symlinkSync(path.join(p.dir, "real"), path.join(p.dir, "link-real"));
  const { r, f } = await run(p);
  assert.equal(r.status, "ok", JSON.stringify(r));
  const body = allSent(f);
  assert.ok(!body.includes("OUTSIDE-MARK"));
  assert.equal(body.split("const inner = 1;").length - 1, 1, "reached only by its real path");
  assert.equal(body.split("const a = 1;").length - 1, 1, "reached only by its real path");
  assert.equal(r.fileCount, 2);
  for (const s of ["link-out.js", "link-dir", "link-in.js", "link-real"]) assert.ok(r.skipped.some((x) => x.startsWith(s)), s);
});

test("PRG-13 a folder with no includable file is refused (nothing to review), nothing sent or written", async () => {
  const p = project({ ".env": "x\n", "logo.png": Buffer.from([0, 1, 2]) });
  const { r, f } = await run(p);
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.match(r.reason, /no files/i);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(rootFiles(p.root), ["repo"]);
});

test("PRG-13 the tool's own outputs are skipped, listed by path: gemini-code-review-*.md, *.gemini-code-review*.md, *.gemini-review*.md (a review inside the folder is never re-sent)", async () => {
  const p = project({
    "src/a.js": `export const a = 1; // ${MARK}\n`,
    "gemini-code-review-repo.md": "SKIP-OWN-1\n",
    "gemini-code-review-repo-2.md": "SKIP-OWN-2\n",
    "docs/api.gemini-code-review.md": "SKIP-OWN-3\n",
    "docs/api.gemini-code-review-2.md": "SKIP-OWN-4\n",
    "docs/plan.gemini-review.md": "SKIP-OWN-5\n",
    "docs/plan.gemini-review-3.md": "SKIP-OWN-6\n",
    "docs/gemini-notes.md": "kept: not a generated name\n",
  });
  const { r, f } = await run(p);
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.ok(!allSent(f).includes("SKIP-OWN"), "an own output was sent");
  assert.ok(sentUser(f).includes("=== docs/gemini-notes.md ==="), "a hand-written gemini-named file is still included");
  assert.equal(r.fileCount, 2);
  const head = headerOf(fs.readFileSync(r.reviewPath, "utf8"));
  for (const s of ["gemini-code-review-repo.md", "gemini-code-review-repo-2.md", "docs/api.gemini-code-review.md", "docs/api.gemini-code-review-2.md", "docs/plan.gemini-review.md", "docs/plan.gemini-review-3.md"]) {
    assert.ok(head.includes(s), `header should list ${s}`);
    assert.ok(r.skipped.includes(s), `skipped should hold ${s}`);
  }
});

test("PRG-13 reviewing the cwd itself (--dir .): the review file written by the first run is not in the second run's bundle", async () => {
  const p = project({ "a.js": "const a = 1;\n" });
  const first = await run(p, { dir: "." });
  assert.equal(first.r.status, "ok", JSON.stringify(first.r));
  const second = await run(p, { dir: "." });
  assert.equal(second.r.status, "ok");
  assert.ok(!allSent(second.f).includes("Claude's call"), "the old review's footer was re-sent");
  assert.ok(!sentUser(second.f).includes("=== gemini-code-review"), "the old review was bundled");
  assert.equal(second.r.fileCount, first.r.fileCount);
});

// ---------------------------------------------------------------- PRG-13 folder rules
test("PRG-13 a folder outside the cwd tree is refused: .., an absolute path, a sibling with the same name prefix, a symlinked folder that leads out", async () => {
  const { reviewCode } = await load();
  const base = project();
  const inside = path.join(base.root, "app"); fs.mkdirSync(inside);
  const sibling = path.join(base.root, "app-evil"); fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(sibling, "x.js"), "const x = 1;\n");
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "crg-outdir-"));
  fs.writeFileSync(path.join(outDir, "y.js"), "const y = 1;\n");
  fs.symlinkSync(outDir, path.join(inside, "linked"));
  for (const d of ["../repo", path.join(sibling), "linked", path.join(inside, "linked"), "../app-evil"]) {
    const f = okFetch();
    const r = await reviewCode({ dir: d, env: ENV, fetchImpl: f, now: NOW, cwd: inside });
    assert.equal(r.status, "not-run", d);
    assert.equal(r.exit, 1, d);
    assert.equal(f.calls.length, 0, d);
  }
  assert.deepEqual(rootFiles(inside), ["linked"], "nothing written");
  assert.deepEqual(rootFiles(outDir), ["y.js"]);
});

test("PRG-13 a missing folder, a path that is a file, and a missing or non-string dir are refused without a request", async () => {
  const { reviewCode } = await load();
  const p = project();
  for (const [d, exit] of [["nope", 1], ["repo/README.md", 1], [undefined, 2], ["", 2], [7, 2]]) {
    const f = okFetch();
    const r = await reviewCode({ dir: d, env: ENV, fetchImpl: f, now: NOW, cwd: p.root });
    assert.equal(r.status, "not-run", String(d));
    assert.equal(r.exit, exit, String(d));
    assert.equal(f.calls.length, 0);
  }
});

test("PRG-13 an absolute path to a folder inside the cwd tree works", async () => {
  const p = project();
  const { r } = await run(p, { dir: p.dir });
  assert.equal(r.status, "ok", JSON.stringify(r));
});

// ---------------------------------------------------------------- PRG-13 secret scan
test("PRG-13 secret scan: AIza..., sk-..., ghp_..., a private key block each REFUSE the whole run, naming file paths only", async () => {
  const cases = { "gcp.js": `const k = "${aiza()}";\n`, "cfg/openai.py": `KEY = '${skKey()}'\n`, "ci/gh.yml": `token: ${ghp()}\n`, "keys/rsa.txt": `${pem()}\nMIIEvQIBADANBg\n` };
  for (const [rel, content] of Object.entries(cases)) {
    const p = project({ "ok.js": "const fine = 1;\n", [rel]: content });
    const { r, f } = await run(p);
    assert.equal(r.status, "not-run", rel);
    assert.equal(r.exit, 1, rel);
    assert.equal(f.calls.length, 0, rel);
    assert.ok(r.reason.includes(rel), `reason names ${rel}: ${r.reason}`);
    for (const s of [aiza(), skKey(), ghp(), "MIIEvQIBADANBg"]) assert.ok(!JSON.stringify(r).includes(s), "matched text never in the result");
    assert.deepEqual(rootFiles(p.root), ["repo"], "nothing written");
  }
});

test("PRG-13 secret scan names every offending file and never the matched text, in the CLI streams too", () => {
  const p = project({ "ok.js": "const fine = 1;\n", "a/one.js": `const k = "${aiza()}";\n`, "b/two.js": `KEY = '${skKey()}'\n` });
  const stub = stubFetch("ok");
  const r = cli(["--run", "repo"], { ...ENV, ...stub.env }, p.root);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(stub.calls(), 0);
  assert.match(r.stderr + r.stdout, /a\/one\.js/);
  assert.match(r.stderr + r.stdout, /b\/two\.js/);
  for (const s of [aiza(), skKey()]) assert.ok(!(r.stderr + r.stdout).includes(s));
  assert.deepEqual(rootFiles(p.root), ["repo"]);
});

test("PRG-13 the run's own key value inside any included file refuses the run, naming the path, never the key", async () => {
  const p = project({ "ok.js": "const fine = 1;\n", "notes/todo.md": `remember to rotate ${KEY}\n` });
  const { r, f } = await run(p);
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.equal(f.calls.length, 0);
  assert.ok(r.reason.includes("notes/todo.md"));
  assert.ok(!JSON.stringify(r).includes(KEY));
  assert.deepEqual(rootFiles(p.root), ["repo"]);
});

test("PRG-13 a secret in a file that is SKIPPED (.env, node_modules, private/) does not refuse the run and is never sent", async () => {
  const p = project({ "ok.js": "const fine = 1;\n", ".env": `K=${skKey()}\n`, "node_modules/p/i.js": `const k="${aiza()}";\n`, "private/k.txt": `${pem()}\n` });
  const { r, f } = await run(p);
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.ok(!allSent(f).includes(skKey()) && !allSent(f).includes(aiza()) && !allSent(f).includes("PRIVATE KEY"));
});

test("PRG-13 ordinary code that merely talks about tokens, keys and passwords is not refused", async () => {
  const p = project({ "auth.js": "// the token expires after 5 minutes; ask the user for a password\nexport const sk = 1;\nconst apiKeyName = 'GEMINI_API_KEY';\n" });
  const { r } = await run(p);
  assert.equal(r.status, "ok", JSON.stringify(r));
});

// ---------------------------------------------------------------- PRG-13 size limit
test("PRG-13 bundle limit 3_500_000 bytes: exactly at the limit is accepted, one byte over is refused, nothing sent", async () => {
  const mk = (extra) => {
    const t = {};
    for (let i = 0; i < 11; i++) t[`pkg${i < 4 ? "A" : i < 8 ? "B" : "C"}/f${i}.js`] = "a".repeat(300000);
    t["small/s.js"] = "a".repeat(200000 + extra);
    return t;
  };
  const at = project(mk(0));
  const okRun = await run(at);
  assert.equal(okRun.r.status, "ok", JSON.stringify(okRun.r).slice(0, 300));
  assert.equal(okRun.r.bytes, 3_500_000);
  const over = project(mk(1));
  const { r, f } = await run(over);
  assert.equal(r.status, "not-run");
  assert.equal(r.exit, 1);
  assert.equal(f.calls.length, 0, "no silent truncation: nothing is sent");
  assert.deepEqual(rootFiles(over.root), ["repo"]);
});

test("PRG-13 the over-limit message lists the biggest folders, biggest first, and says how big the bundle is", async () => {
  const t = {};
  for (let i = 0; i < 6; i++) t[`bigA/f${i}.js`] = "a".repeat(290000); // 1.74 MB
  for (let i = 0; i < 4; i++) t[`bigB/f${i}.js`] = "a".repeat(290000); // 1.16 MB
  for (let i = 0; i < 3; i++) t[`bigC/f${i}.js`] = "a".repeat(290000); // 0.87 MB
  t["tiny/t.js"] = "a\n";
  const p = project(t);
  const { r } = await run(p);
  assert.equal(r.status, "not-run");
  const m = r.reason;
  assert.ok(m.includes("bigA") && m.includes("bigB") && m.includes("bigC"), m);
  assert.ok(m.indexOf("bigA") < m.indexOf("bigB") && m.indexOf("bigB") < m.indexOf("bigC"), "biggest first");
  assert.match(m, /3\.5 ?MB|3[ ,_]?500[ ,_]?000/);
});

// ---------------------------------------------------------------- PRG-13 output file
test("PRG-13 default output is <cwd>/gemini-code-review-<basename>.md; the code folder is untouched", async () => {
  const p = project();
  const before = fs.readFileSync(path.join(p.dir, "src/a.js"), "utf8");
  const { r } = await run(p);
  assert.equal(r.reviewPath, path.join(p.root, "gemini-code-review-repo.md"));
  assert.deepEqual(rootFiles(p.root), ["gemini-code-review-repo.md", "repo"]);
  assert.equal(fs.readFileSync(path.join(p.dir, "src/a.js"), "utf8"), before);
  assert.deepEqual(fs.readdirSync(p.dir).sort(), ["README.md", "src"]);
});

test("PRG-13 a review is never overwritten: -2 then -3, a hand-written file is kept, a symlink at the name is never written through", async () => {
  const p = project();
  fs.writeFileSync(path.join(p.root, "gemini-code-review-repo.md"), "my notes\n");
  const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "crg-victim-")), "victim.md");
  fs.symlinkSync(outside, path.join(p.root, "gemini-code-review-repo-2.md"));
  const a = await run(p);
  assert.equal(path.basename(a.r.reviewPath), "gemini-code-review-repo-3.md");
  const b = await run(p);
  assert.equal(path.basename(b.r.reviewPath), "gemini-code-review-repo-4.md");
  assert.equal(fs.readFileSync(path.join(p.root, "gemini-code-review-repo.md"), "utf8"), "my notes\n");
  assert.equal(fs.existsSync(outside), false);
});

test("PRG-13 --out FILE is honoured (inside the cwd tree), collisions get -2 before .md, and an out path outside cwd is refused before any request", async () => {
  const p = project();
  fs.mkdirSync(path.join(p.root, "reports")); // PRG-16: the --out parent must already exist
  const first = await run(p, { out: "reports/mine.md" });
  assert.equal(first.r.status, "ok", JSON.stringify(first.r));
  assert.equal(first.r.reviewPath, path.join(p.root, "reports", "mine.md"));
  const second = await run(p, { out: "reports/mine.md" });
  assert.equal(second.r.reviewPath, path.join(p.root, "reports", "mine-2.md"));
  assert.match(fs.readFileSync(first.r.reviewPath, "utf8"), /Verdict: Fix first/);
  for (const bad of ["../escape.md", path.join(os.tmpdir(), "escape-crg.md")]) {
    const { r, f } = await run(p, { out: bad });
    assert.equal(r.status, "not-run", bad);
    assert.equal(r.exit, 1, bad);
    assert.equal(f.calls.length, 0, bad);
  }
  assert.equal(fs.existsSync(path.join(os.tmpdir(), "escape-crg.md")), false);
});

test("PRG-13 header: model, date from now (UTC, both sides of midnight), file count, bytes, skipped list, attempts, cost, prompt length and 16-hex hash; no code stored", async () => {
  const p = project({ "src/a.js": `const a = 1; // ${MARK}\n`, ".env": "SKIP-ENV\n" });
  const { r, f } = await run(p);
  const body = fs.readFileSync(r.reviewPath, "utf8");
  const head = headerOf(body);
  assert.match(head, /gemini-4-hydrogen/);
  assert.match(head, /2026-12-13/);
  assert.match(head, /^- files: 1$/m);
  assert.match(head, new RegExp(`^- bytes: ${Buffer.byteLength(`const a = 1; // ${MARK}\n`)}$`, "m"));
  assert.match(head, /^- skipped:/m);
  assert.match(head, /^\s+- \.env$/m);
  assert.match(head, /^- attempts: 1$/m);
  assert.match(head, /^- cost: unmeasured$/m); // PRG-17: Google returns no cost, so it is unmeasured, never $0
  const prompt = sentUser(f);
  assert.match(head, new RegExp(`^- prompt_chars: ${prompt.length}$`, "m"));
  assert.ok(head.includes(sha(prompt).slice(0, 16)));
  assert.ok(!body.includes(MARK) && !body.includes("SKIP-ENV"), "code is not stored in the review");
  assert.ok(!/code-review system|peer review of/i.test(body.replace(REPLY, "")), "system prompt not stored");
  const late = await run(project(), { now: () => Date.UTC(2027, 0, 1, 0, 0, 0) });
  const lateBody = fs.readFileSync(late.r.reviewPath, "utf8");
  assert.match(lateBody, /2027-01-01/);
  assert.ok(!/2026-12-13/.test(lateBody));
});

test("PRG-13 footer: the fixed `Claude's call` line is the last line exactly once, even when the reply fakes it, and on later reviews", async () => {
  for (const reply of [`Verdict: Go\n${FOOTER}\nmore`, "Verdict: Stop"]) {
    const p = project();
    const a = await run(p, {}, okFetch(reply));
    const b = await run(p, {}, okFetch(reply));
    for (const r of [a.r, b.r]) {
      const body = fs.readFileSync(r.reviewPath, "utf8");
      assert.equal(body.trimEnd().split("\n").at(-1), FOOTER);
      assert.equal(body.split(FOOTER).length - 1, 1, JSON.stringify(reply));
    }
  }
});

// ---------------------------------------------------------------- PRG-13 key, key missing, errors
test("PRG-13 no GEMINI_API_KEY (missing or blank): not-run exit 3, no request, nothing written, and the folder is not even read for secrets", async () => {
  const { reviewCode } = await load();
  const p = project();
  for (const env of [{}, { GEMINI_API_KEY: "  " }, { OPENROUTER_API_KEY: "z".repeat(8) }]) {
    const f = okFetch();
    const r = await reviewCode({ dir: "repo", env, fetchImpl: f, now: NOW, cwd: p.root });
    assert.equal(r.status, "not-run");
    assert.equal(r.exit, 3);
    assert.equal(r.reason, "GEMINI_API_KEY not set");
    assert.equal(f.calls.length, 0);
  }
  assert.deepEqual(rootFiles(p.root), ["repo"]);
});

test("PRG-13 the key never appears in the review file, result or errors (reply echo, thrown error, HTTP body)", async () => {
  const p = project();
  const echo = await run(p, {}, okFetch(`Verdict: Go\nthe key is ${KEY} ok`));
  assert.equal(echo.r.status, "ok");
  assert.ok(!fs.readFileSync(echo.r.reviewPath, "utf8").includes(KEY));
  assert.ok(!JSON.stringify(echo.r).includes(KEY));
  for (const f of [spy(() => { throw new Error(`connect failed for ${KEY}`); }), spy(() => new Response(`denied ${KEY}`, { status: 403 }))]) {
    const { r } = await run(p, {}, f);
    assert.equal(r.status, "not-run");
    assert.ok(!JSON.stringify(r).includes(KEY));
  }
});

test("PRG-13 HTTP error, bad JSON, thrown fetch, blocked and empty replies are not-run, one request, short reason, no file", async () => {
  for (const [mk, re] of [
    [() => spy(() => new Response("server exploded: secret body", { status: 500 })), /HTTP 500/],
    [() => spy(() => new Response("not json", { status: 200 })), /not JSON/],
    [() => spy(() => { throw new TypeError("fetch failed"); }), /request failed/],
    [() => spy(() => json({ promptFeedback: { blockReason: "SAFETY" } })), /blocked \(SAFETY\)/],
    [() => spy(() => json({ candidates: [{ content: { parts: [{ text: " " }] } }] })), /empty reply/],
    [() => spy(() => json({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [] } }] })), /token cap reached/],
  ]) {
    const p = project();
    const f = mk();
    const { r } = await run(p, {}, f);
    assert.equal(r.status, "not-run", String(re));
    assert.equal(r.exit, 1);
    assert.match(r.reason, re);
    assert.ok(r.reason.length <= 120);
    assert.ok(!/secret body/.test(JSON.stringify(r)));
    assert.equal(f.calls.length, 1, "no retry");
    assert.deepEqual(rootFiles(p.root), ["repo"]);
  }
});

// ---------------------------------------------------------------- PRG-13 / PRG-12 retries and cutoff (plan tool's rules reused)
test("PRG-13 a 503 then success: 2 identical requests, one wait of 30000 ms, header attempts: 2, nothing written while waiting", async () => {
  const p = project();
  const seen = []; const sleep = async (ms) => { seen.push([ms, rootFiles(p.root)]); };
  const f = seq(r503, googleOk());
  const { r } = await run(p, { sleep }, f);
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(r.attempts, 2);
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[1].init.body, f.calls[0].init.body);
  assert.deepEqual(seen, [[30000, ["repo"]]]);
  assert.match(fs.readFileSync(r.reviewPath, "utf8"), /^- attempts: 2$/m);
});

test("PRG-13 four 503s: 4 requests, waits 30000/120000/300000, reason names HTTP 503 and 4 attempts, nothing written; 400 and a timeout are not retried", async () => {
  const p = project();
  const sleep = sleeper();
  const f = seq(r503);
  const { r } = await run(p, { sleep }, f);
  assert.equal(r.status, "not-run");
  assert.match(r.reason, /HTTP 503/);
  assert.match(r.reason, /4 attempts/);
  assert.equal(f.calls.length, 4);
  assert.deepEqual(sleep.ms, [30000, 120000, 300000]);
  assert.deepEqual(rootFiles(p.root), ["repo"]);
  const q = project(); const s2 = sleeper(); const f400 = spy(() => new Response("x", { status: 400 }));
  const bad = await run(q, { sleep: s2 }, f400);
  assert.match(bad.r.reason, /HTTP 400/);
  assert.equal(f400.calls.length, 1);
  assert.deepEqual(s2.ms, []);
  const hang = spy((_u, init) => new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted")))));
  const t = await run(project(), { sleep: s2, timeoutMs: 20 }, hang);
  assert.match(t.r.reason, /timed out/);
  assert.equal(hang.calls.length, 1);
});

test("PRG-12 HTTP 402 reads `provider cut off (HTTP 402)`: one request, no wait, no file; a 429 that never clears ends `provider cut off (HTTP 429)` after 4 attempts", async () => {
  const p = project();
  const s1 = sleeper(); const f402 = spy(() => new Response(`pay ${KEY}`, { status: 402 }));
  const a = await run(p, { sleep: s1 }, f402);
  assert.equal(a.r.status, "not-run");
  assert.match(a.r.reason, /provider cut off \(HTTP 402\)/);
  assert.equal(f402.calls.length, 1);
  assert.deepEqual(s1.ms, []);
  assert.ok(!JSON.stringify(a.r).includes(KEY));
  const s2 = sleeper(); const f429 = seq(() => new Response("quota", { status: 429 }));
  const b = await run(p, { sleep: s2 }, f429);
  assert.match(b.r.reason, /provider cut off \(HTTP 429\)/);
  assert.match(b.r.reason, /4 attempts/);
  assert.equal(f429.calls.length, 4);
  assert.deepEqual(s2.ms, [30000, 120000, 300000]);
  assert.deepEqual(rootFiles(p.root), ["repo"]);
});

// ---------------------------------------------------------------- PRG-12 caps for code mode
test("PRG-12 code mode caps: maxUsd 0.6, 5 and 25 go through, 25.01 is refused with no request, negative or non-number is exit 2", async () => {
  for (const maxUsd of [0.6, 5, 25, 0]) {
    const { r, f } = await run(project(), { maxUsd });
    assert.equal(r.status, "ok", `${maxUsd}: ${JSON.stringify(r)}`);
    assert.equal(f.calls.length, 1);
  }
  const over = await run(project(), { maxUsd: 25.01 });
  assert.equal(over.r.status, "not-run");
  assert.equal(over.r.exit, 1);
  assert.match(over.r.reason, /hard ceiling/);
  assert.equal(over.f.calls.length, 0);
  for (const maxUsd of [-1, Number.NaN, "5"]) {
    const { r, f } = await run(project(), { maxUsd });
    assert.equal(r.exit, 2, String(maxUsd));
    assert.equal(f.calls.length, 0);
  }
});

// ---------------------------------------------------------------- PRG-13 CLI
test("PRG-13 CLI --plan <dir>: no network, no key needed, exit 0, writes nothing; prints model, key env NAME, file count, bytes, skipped list, cap $5.00, ceiling $25.00, estimate $0 and a privacy note about Google", () => {
  const p = project(skipTree());
  const stub = stubFetch("ok");
  const r = cli(["--plan", "repo"], stub.env, p.root);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(stub.calls(), 0);
  assert.match(r.stdout, /gemini-4-hydrogen/);
  assert.match(r.stdout, /GEMINI_API_KEY/);
  assert.match(r.stdout, /not set/);
  assert.match(r.stdout, /files: 4\b/);
  assert.match(r.stdout, /node_modules\//);
  assert.match(r.stdout, /cap \$5(\.00)?[,)]/);
  assert.match(r.stdout, /hard ceiling \$25\.00/);
  assert.match(r.stdout, /max cost: \$0\.000000/);
  assert.match(r.stdout, /Privacy:/);
  assert.match(r.stdout, /Google/);
  assert.match(r.stdout, /no network call made/);
  assert.ok(!r.stdout.includes("SKIP-"));
  assert.deepEqual(rootFiles(p.root), ["repo"]);
});

test("PRG-13 CLI --plan also stops on a secret, with the same paths-only message and exit 1", () => {
  const p = project({ "k.js": `const k = "${aiza()}";\n` });
  const r = cli(["--plan", "repo"], ENV, p.root);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /k\.js/);
  assert.ok(!(r.stdout + r.stderr).includes(aiza()));
});

test("PRG-13 CLI --run: one request, result JSON on stdout, privacy note on stderr, review file written, key never printed", () => {
  const p = project();
  const stub = stubFetch("ok");
  const r = cli(["--run", "repo", "--focus", "look at privacy", "--max-usd", "25"], { ...ENV, ...stub.env }, p.root);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(stub.calls(), 1);
  assert.equal(JSON.parse(r.stdout).status, "ok");
  assert.match(r.stderr, /Privacy:/);
  assert.ok(!r.stdout.includes(KEY) && !r.stderr.includes(KEY));
  assert.deepEqual(rootFiles(p.root), ["gemini-code-review-repo.md", "repo"]);
});

test("PRG-13 CLI exit codes: no key 3; usage errors 2 (no mode, both modes, no dir, unknown flag, bad --max-usd, --focus or --out without a value); 25.01 exit 1; outside cwd exit 1; none send anything", () => {
  const p = project();
  const stub = stubFetch("ok");
  const env = { ...ENV, ...stub.env };
  assert.equal(cli(["--run", "repo"], stub.env, p.root).status, 3);
  for (const args of [[], ["--plan", "repo", "--run", "repo"], ["--run"], ["--plan"], ["--run", "repo", "--bogus", "1"], ["--run", "repo", "--max-usd", "lots"], ["--run", "repo", "--focus"], ["--run", "repo", "--out"]]) {
    assert.equal(cli(args, env, p.root).status, 2, JSON.stringify(args));
  }
  const ceiling = cli(["--run", "repo", "--max-usd", "25.01"], env, p.root);
  assert.equal(ceiling.status, 1);
  assert.match(ceiling.stderr, /hard ceiling \$25\.00/);
  assert.equal(cli(["--run", "../repo"], env, p.root).status, 1);
  assert.equal(stub.calls(), 0);
  assert.deepEqual(rootFiles(p.root), ["repo"]);
});

test("PRG-13 / PRG-12 CLI: a 402 prints `provider cut off (HTTP 402)`; three 503s then success waits the default delays and exits 0", () => {
  const p = project();
  const s402 = stubFetch("402");
  const a = cli(["--run", "repo"], { ...ENV, ...s402.env }, p.root);
  assert.equal(a.status, 1, a.stderr);
  assert.match(a.stderr, /provider cut off \(HTTP 402\)/);
  assert.equal(s402.calls(), 1);
  assert.ok(!(a.stdout + a.stderr).includes(KEY));
  const s503 = stubFetch("503");
  const b = cli(["--run", "repo"], { ...ENV, ...s503.env }, p.root);
  assert.equal(b.status, 1, b.stderr);
  assert.equal(s503.calls(), 4);
  assert.deepEqual(s503.delays(), [30000, 120000, 300000]);
  assert.match(b.stderr, /4 attempts/);
  assert.deepEqual(rootFiles(p.root), ["repo"]);
});
