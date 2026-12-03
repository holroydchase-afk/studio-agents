// Failing-first tests for docs/reviews/2026-12-01-privacy-security-mvp-gates.md, HARD-22..38 (the part that is required or cheap).
//   PS-R1 (P1) HARD-22..24  a long hostile line must not hang the secret scan: gates (src and dist), eval (1 MB limit), the shared
//                           secret-patterns module, plus guards on intake / sandbox / front-door at their 20 KB limit;
//                           and every must-still-detect case so a fix by "skip long lines" cannot pass.
//   PS-R2 (P1) HARD-25..28  the privacy-secrets detail never echoes a token-shaped file name, never prints control / C1 / bidi /
//                           U+2028 characters, cannot be forged with `;` or `(`, and caps path and total length.
//   PS-R3 (P2) HARD-29..31  MVP_GATES_PROC is honoured only with a strict seam; pid 0 / 00 never signalled (group kill), the tool's
//                           parent never signalled, a FIFO or symlink named environ is ignored (no hang).
//   PS-R6 (P2) HARD-34      the loopback dist server answers 4xx to a Host that is not 127.0.0.1:<port>.
//   PS-R7 (P2) HARD-38      the run token is in none of stdout, stderr or --out (a regression guard: green today, kept green).
// Skipped on purpose (scheduled or accepted in the review): HARD-32 (pid re-read), 33 (setsid survivor, documents a limit),
// 35 (symlink swap race), 36 (FIFO swap in dist), 37 (no loopback address in output). PS-R5 is a comment wording fix: no test.
// Written by qa-tdd. Fake secrets are built by concatenation at runtime: no literal token, key header or `name = "value"` in this file.
//
// Pinned where the review is silent (each is a QA-R in the run log):
//   - Time budget: 5 s for the whole gates run (the review's number), measured around the spawned tool, 15 s hard timeout.
//   - A pathological line must not HIDE a real secret placed after it: the gate must say `fail` (found, or "scan budget exceeded").
//   - Listed paths are capped at 80 characters each and the whole detail at 8 KB (the review's "say 80" and "about 8 KB").
//   - A valid MVP_GATES_PROC is a directory outside the app, owned by the current user, not group- or world-writable
//     (the review's "cleaner fix"); anything else is ignored. HARD-11's fake dir (0755, outside the app) must keep working.
//   - Pid 1 is never planted here (as root in a container it would be the init process): "0" and "00" stand for the pid-0 rule.
//   - A Host other than exactly 127.0.0.1:<port> gets an HTTP 4xx. `localhost:<port>` is allowed by the review and not tested.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATES = path.join(ROOT, "tools", "mvp-gates.mjs");
const INTAKE = path.join(ROOT, "tools", "mvp-intake.mjs");
const SANDBOX = path.join(ROOT, "tools", "mvp-sandbox.mjs");
const EVAL = path.join(ROOT, "tools", "mvp-eval.mjs");
const PATTERNS = path.join(ROOT, "tools", "secret-patterns.mjs");
const FRONT = path.join(ROOT, "tools", "mvp-front-door.mjs");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mvp-ps-")));
const sleepers = new Set();
process.on("exit", () => {
  for (const p of sleepers) try { process.kill(p, "SIGKILL"); } catch { /* gone */ }
  fs.rmSync(tmp, { recursive: true, force: true });
});
let n = 0;
const q = (s) => JSON.stringify(s);
const node = (code) => `node -e ${q(code)}`;
const OKS = node("process.exit(0)");
const S = (...parts) => parts.join("");
// a killed child of this (blocked) test process stays a zombie until reaped, so a zombie counts as gone
const alive = (pid) => {
  try { process.kill(pid, 0); } catch { return false; }
  try { return !/^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return true; }
};
const waitGone = (pid, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (!alive(pid)) return true; spawnSync("sleep", ["0.05"]); } return !alive(pid); };
const sentinel = () => { const c = spawn("sleep", ["120"], { detached: true, stdio: "ignore" }); c.unref(); sleepers.add(c.pid); return c.pid; };

// secrets, by concatenation
const GH = S("gh", "p_");
const TOK36 = S("A1b2C3d4E5", "f6G7h8I9j0", "K1l2M3n4O5", "p6Q7r8"); // 36 alnum
const F1 = S("a1B2c3D4e5", "a1B2c3D4e5");
const F2 = S("Zq9xLm4Rt7", "WvB2nK5pQ8");
const GHTOKEN = `${GH}${F1}${F2}`;
const PW_LINE = `${S("pass", "word")} = "${S("hunter2", "hunter2")}"`;
const KEYBLOCK = `-----BEGIN ${S("RSA PRI", "VATE KEY")}-----`;
const URLPW = `${S("post", "gres")}://admin:${S("hunter2", "hunter2")}@db.example.com/app`;
const JWT = S("ey", "J") + [F1.slice(0, 12), F2.slice(0, 12), "Hh3Jj5Kk7Mm9"].join(".");

// ---- gates harness ----
function mk(o = {}) {
  const base = path.join(tmp, `case-${n++}`);
  const app = path.join(base, "app");
  fs.mkdirSync(path.join(app, "src"), { recursive: true });
  const side = path.join(base, "side");
  fs.mkdirSync(side);
  fs.writeFileSync(path.join(app, "page.html"), o.page ?? "<html><body>ok</body></html>");
  const exportWeb = node("const f=require('fs');f.mkdirSync('dist',{recursive:true});f.copyFileSync('page.html','dist/index.html')");
  const scripts = { typecheck: OKS, test: OKS, "export:web": exportWeb, ...(o.scripts || {}) };
  for (const k of Object.keys(scripts)) if (scripts[k] === null) delete scripts[k];
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "stub", version: "1.0.0", scripts }));
  fs.writeFileSync(path.join(app, "src", "App.ts"), "export const x = 1;\n");
  return { base, app, side };
}
// no loader and no playwright: web-load is pending, so these tests never need a browser
const run = (args, { env = {}, timeout = 20000 } = {}) => {
  const e = { ...process.env, NODE_PATH: "", ...env };
  if (!env.MVP_GATES_LOADER) delete e.MVP_GATES_LOADER;
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [GATES, ...args], { encoding: "utf8", timeout, env: e, cwd: tmp, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, signal: r.signal, out: r.stdout || "", err: r.stderr || "", ms: Date.now() - t0 };
};
const gatesJson = (c, extra = [], opt) => {
  const r = run(["--app", c.app, "--runs", "1", "--json", ...extra], opt);
  assert.equal(r.code, 0, `expected exit 0 (signal ${r.signal}, ${r.ms} ms): ${r.out.slice(0, 300)}${r.err.slice(0, 300)}`);
  return { r, g: Object.fromEntries(JSON.parse(r.out).gates.map((x) => [x.name, x])) };
};
const NOSCRIPTS = { typecheck: null, test: null, "export:web": null };
const srcApp = (file, text) => { const c = mk({ scripts: NOSCRIPTS }); fs.mkdirSync(path.dirname(path.join(c.app, file)), { recursive: true }); fs.writeFileSync(path.join(c.app, file), text); return c; };
const BUDGET = 5000;
const fast = (r, why) => assert.ok(r.code === 0 && r.ms < BUDGET, `${why}: exit ${r.code} signal ${r.signal} after ${r.ms} ms (budget ${BUDGET} ms; a hang is killed at the 20 s timeout)`);

// ======================= PS-R1: quadratic regexes =======================
test("HARD-22 PS-R1 one 2 MB line of `a` in src: the gate exits 0 in under 5 s and privacy-secrets is pass", () => {
  const c = srcApp("src/blob.txt", "a".repeat(2_000_000));
  const { r, g } = gatesJson(c, [], { timeout: 15000 });
  fast(r, "2 MB of a");
  assert.equal(g["privacy-secrets"].status, "pass", g["privacy-secrets"].detail);
});

test("HARD-23 PS-R1 one 2.1 MB line of repeated `eyJ` in src: under 5 s, no false positive", () => {
  const c = srcApp("src/blob.txt", "eyJ".repeat(700_000));
  const { r, g } = gatesJson(c, [], { timeout: 15000 });
  fast(r, "700k x eyJ");
  assert.equal(g["privacy-secrets"].status, "pass", g["privacy-secrets"].detail);
});

test("HARD-24 PS-R1 join-pair amplification: ~8 MB of alternating `(512 a)\"` and `+\"(512 a)\"` lines scans in under 5 s", () => {
  const a = "a".repeat(512), lines = []; // 512 = JOIN_SPAN, the worst case for the joined view; 8 MB because 4 MB measured 4.5 s, too close to the budget to be a stable red
  for (let i = 0, size = 0; size < 8_000_000; i++) { const l = i % 2 ? `+"${a}"` : `${a}"`; lines.push(l); size += l.length + 1; }
  const c = srcApp("src/pairs.txt", lines.join("\n") + "\n");
  const { r, g } = gatesJson(c, [], { timeout: 15000 });
  fast(r, "join pairs");
  assert.equal(g["privacy-secrets"].status, "pass", g["privacy-secrets"].detail);
});

test("HARD-22b PS-R1 the same long lines inside the built output (dist/index.html) are scanned in under 5 s too (DIST_LINE shares the regexes)", () => {
  for (const [name, blob] of [["a", "a".repeat(2_000_000)], ["eyJ", "eyJ".repeat(700_000)]]) {
    const c = mk({ page: blob, scripts: { typecheck: null, test: null } });
    const { r, g } = gatesJson(c, [], { timeout: 15000 });
    fast(r, `dist ${name}`);
    assert.equal(g["privacy-secrets"].status, "pass", `${name}: ${g["privacy-secrets"].detail}`);
  }
});

test("HARD-22c PS-R1 a pathological line must not hide a real secret after it: blob then a token or a url password still fails privacy-secrets, in under 5 s", () => {
  for (const [name, tail] of [["github token", GHTOKEN], ["url password", URLPW], ["jwt", JWT]]) {
    for (const blob of ["a".repeat(2_000_000), "eyJ".repeat(700_000)]) {
      const c = srcApp("src/hidden.txt", `${blob} ${tail}\n`);
      const { r, g } = gatesJson(c, [], { timeout: 15000 });
      fast(r, `${name} after ${blob.slice(0, 3)} blob`);
      assert.equal(g["privacy-secrets"].status, "fail", `${name} hidden behind a long line: ${g["privacy-secrets"].detail}`);
    }
  }
});

test("HARD-22d PS-R1 must still detect: normal-size url-password and jwt (long real-world segments), alone, mid-line and at the end of a 270 KB minified-looking line, in src and in dist", () => {
  const bigJwt = S("ey", "J") + ["x".repeat(900), "y".repeat(1500), "z".repeat(400)].join(".");
  const filler = "var a=function(){return 1};".repeat(10_000);
  const cases = {
    "url-password alone": URLPW,
    "jwt alone": JWT,
    "jwt with real-world 900/1500/400 char segments": bigJwt,
    "url-password mid-line": `${filler}${URLPW} ${filler}`,
    "jwt at the end of a long line": `${filler} ${bigJwt}`,
    "github token at the end of a long line": `${filler} ${GHTOKEN}`,
  };
  for (const [name, line] of Object.entries(cases)) {
    const g = gatesJson(srcApp("src/x.ts", `export const ok = 1;\n${line}\n`)).g["privacy-secrets"];
    assert.equal(g.status, "fail", `src, ${name}: ${g.detail}`);
    const d = gatesJson(mk({ page: `<html>${line}</html>`, scripts: { typecheck: null, test: null } })).g["privacy-secrets"];
    assert.equal(d.status, "fail", `dist, ${name}: ${d.detail}`);
  }
  const control = gatesJson(srcApp("src/x.ts", `${filler}\n`)).g["privacy-secrets"];
  assert.equal(control.status, "pass", `the filler alone must be clean: ${control.detail}`);
});

const PROBE = `import { SECRET_LINE } from ${q(pathToFileURL(PATTERNS).href)};
const out = [];
for (const [nm, s] of [["a", "a".repeat(200000)], ["eyJ", "eyJ".repeat(70000)]]) SECRET_LINE.forEach((re, i) => { const t = Date.now(); re.test(s); out.push([nm, i, Date.now() - t]); });
console.log(JSON.stringify(out));`;
test("HARD-22e PS-R1 secret-patterns.mjs (shared by intake and front-door): no pattern takes over 1 s on 200 KB of `a` or 210 KB of `eyJ`; normal secrets still match", () => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE], { encoding: "utf8", timeout: 40000 });
  assert.equal(r.status, 0, `probe did not finish (signal ${r.signal}): ${r.stderr.slice(0, 200)}`);
  const slow = JSON.parse(r.stdout).filter(([, , ms]) => ms > 1000);
  assert.deepEqual(slow, [], "pattern index and ms of each slow match: [input, pattern#, ms]");
  const hit = spawnSync(process.execPath, ["--input-type=module", "-e", `import { SECRET_LINE } from ${q(pathToFileURL(PATTERNS).href)};
const lines = ${q([URLPW, JWT, GHTOKEN, "x".repeat(5000) + " " + URLPW, "x".repeat(5000) + " " + JWT])};
console.log(JSON.stringify(lines.map((l) => SECRET_LINE.some((re) => re.test(l)))));`], { encoding: "utf8", timeout: 20000 });
  assert.deepEqual(JSON.parse(hit.stdout), [true, true, true, true, true], "a normal-size secret was missed");
});

const evRun = (text) => {
  const f = path.join(tmp, `ideas-${n++}.txt`); fs.writeFileSync(f, text);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [EVAL, "plan", "--ideas", f, "--arms", "plain,mvp", "--runs", "1", "--seed", "3", "--out", path.join(tmp, `plan-${n++}`)], { encoding: "utf8", timeout: 15000 });
  return { code: r.status, signal: r.signal, out: r.stdout || "", err: r.stderr || "", ms: Date.now() - t0 };
};
test("HARD-22f PS-R1 mvp-eval plan takes a 1 MB ideas file: one 900 KB line of `a` or `eyJ` is scanned in under 5 s and is not called a secret", () => {
  for (const [name, blob] of [["a", "a".repeat(900_000)], ["eyJ", "eyJ".repeat(300_000)]]) {
    const r = evRun(`big-idea | ${blob}\n`);
    assert.ok(r.signal === null && r.ms < BUDGET, `eval, ${name} blob: exit ${r.code} signal ${r.signal} after ${r.ms} ms`);
    assert.doesNotMatch(r.err, /looks like a secret/, `${name}: a false positive`);
  }
});
test("HARD-22g PS-R1 mvp-eval plan: a token after a 900 KB blob is still refused as a secret (exit 2), in under 5 s; a normal url password and jwt line too", () => {
  for (const [name, text] of [["after a blob", `big-idea | ${"a".repeat(900_000)} ${GHTOKEN}\n`], ["url password", `some-idea | uses ${URLPW}\n`], ["jwt", `some-idea | uses ${JWT}\n`]]) {
    const r = evRun(text);
    assert.ok(r.signal === null && r.ms < BUDGET, `eval, ${name}: exit ${r.code} signal ${r.signal} after ${r.ms} ms`);
    assert.equal(r.code, 2, `${name}: ${r.err}`);
    assert.match(r.err, /looks like a secret \(value not shown\)/, name);
  }
});

const IDEA = (problem) => ["# Dog Walker Week View", "User: A solo dog walker who wants to see this week's bookings at a glance.", `Problem: ${problem}`, "Features:", "- See this week's bookings", "- Add a booking in two taps", "- Mark a walk done", "Not in v1: Payments, accounts, a backend, real client data.", "Success: She opens it Monday and sees the week without asking anyone."].join("\n") + "\n";
test("HARD-22h PS-R1 guard (green today): at their own 20 KB limit intake, sandbox and front-door scan a 19 KB line of `a` and of `eyJ` in under 3 s, and still refuse a secret after it", () => {
  const timed = (cmd, args, opt = {}) => { const t0 = Date.now(); const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 20000, ...opt }); return { code: r.status, signal: r.signal, err: r.stderr || "", out: r.stdout || "", ms: Date.now() - t0 }; };
  for (const blob of ["a".repeat(18_000), "eyJ".repeat(6_000)]) {
    const clean = path.join(tmp, `idea-${n++}.txt`); fs.writeFileSync(clean, IDEA(blob));
    const r1 = timed(process.execPath, [INTAKE, "check", "--idea-file", clean]);
    assert.ok(r1.signal === null && r1.ms < 3000, `intake ${r1.ms} ms`);
    assert.doesNotMatch(r1.err, /looks like a secret/);
    const root = path.join(tmp, `root-${n++}`);
    assert.equal(timed(process.execPath, [SANDBOX, "init", "--root", root, "--private-confirmed"]).code, 0);
    const r2 = timed(process.execPath, [SANDBOX, "new", "blob-" + n, "--root", root, "--idea-file", clean]);
    assert.ok(r2.signal === null && r2.ms < 3000, `sandbox ${r2.ms} ms`);
    assert.doesNotMatch(r2.err, /looks like a secret/);
    const hidden = path.join(tmp, `idea-${n++}.txt`); fs.writeFileSync(hidden, IDEA(`${blob.slice(0, 15_000)} ${URLPW}`));
    const r3 = timed(process.execPath, [INTAKE, "check", "--idea-file", hidden]);
    assert.ok(r3.signal === null && r3.ms < 3000, `intake hidden ${r3.ms} ms`);
    assert.equal(r3.code, 1, r3.err);
    const fd = timed(process.execPath, ["--input-type=module", "-e", `import { restate } from ${q(pathToFileURL(FRONT).href)}; const a = restate(${q("I want a small app. " + blob.slice(0, 15_000))}); const b = restate(${q("I want a small app. " + blob.slice(0, 15_000) + " " + URLPW)}); console.log(JSON.stringify([a.kind, b.kind]));`]);
    assert.ok(fd.signal === null && fd.ms < 3000, `front-door ${fd.ms} ms`);
    assert.equal(JSON.parse(fd.out)[1], "secret", "front-door must still refuse a secret after the blob");
    assert.notEqual(JSON.parse(fd.out)[0], "secret", "front-door false positive on a blob");
  }
});

// ======================= PS-R2: paths in the privacy-secrets detail =======================
const RULE_TAIL = /values not shown\)(?:, \d+ in the built output)?[:;]?\s*(.*)$/s;
const listOf = (detail) => (detail.match(RULE_TAIL) || [])[1] || "";
const entriesOf = (detail) => { const l = listOf(detail).trim(); return l ? l.split("; ").map((e) => e.trim()).filter(Boolean) : []; };
const parseEntry = (e) => { const m = e.match(/^(.*?) \(([^()]*)\)$/s); return m ? { path: m[1], rules: m[2].split(", ") } : null; };
// run with --json and --out; return every text the tool wrote
const withOut = (c, extra = []) => {
  const out = path.join(c.side, `o-${n++}.json`);
  const { r, g } = gatesJson(c, ["--out", out, ...extra]);
  return { g: g["privacy-secrets"], texts: [r.out, r.err, fs.readFileSync(out, "utf8")] };
};
const put = (c, rel, text) => { fs.mkdirSync(path.dirname(path.join(c.app, rel)), { recursive: true }); fs.writeFileSync(path.join(c.app, rel), text); };

test("HARD-25 PS-R2 a file or folder named like a token (ghp_, npm_, sk-, xoxb-, jwt shape, embedded in a longer name) is never printed in stdout, stderr, detail or --out; the file is still listed once", () => {
  const names = {
    "github token name": `${GH}${TOK36}.txt`,
    "embedded in a name": `cache-${GH}${TOK36}.json`,
    "npm token folder": `${S("npm", "_")}${TOK36}/inner.txt`,
    "openai-style name": `${S("sk", "-")}${TOK36}${TOK36.slice(0, 8)}.txt`,
    "slack token name": `${S("xox", "b-")}1234567890-${TOK36.slice(0, 20)}.txt`,
    "jwt-shaped name": `${S("ey", "J")}${TOK36.slice(0, 20)}.${S("ey", "J")}${TOK36.slice(10, 30)}.${TOK36.slice(0, 24)}.txt`,
  };
  for (const [label, rel] of Object.entries(names)) {
    const c = mk({ scripts: NOSCRIPTS });
    put(c, `src/${rel}`, `${PW_LINE}\n`);
    const { g, texts } = withOut(c);
    assert.equal(g.status, "fail", label);
    const secretPart = TOK36.slice(0, 20); // 20 chars of the token are enough to prove the name was echoed
    for (const t of texts) assert.ok(!t.includes(secretPart), `${label}: the token-shaped name was printed: ${g.detail}`);
    assert.equal(entriesOf(g.detail).length, 1, `${label}: still exactly one entry: ${g.detail}`);
    assert.ok(parseEntry(entriesOf(g.detail)[0]), `${label}: entry keeps the "path (rule)" shape: ${g.detail}`);
  }
  // the same for a built file: dist/<token>.js holding a bare token
  const c = mk();
  // the token-bearing build script lives beside the app (not in package.json, which the tool correctly scans too)
  const mkDist = path.join(c.side, "mk-dist.js");
  fs.writeFileSync(mkDist, `const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/index.html','<html></html>');f.writeFileSync(${q(`dist/${GH}${TOK36}.js`)},${q(GHTOKEN + "\n")});\n`);
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: "true", test: "true", "export:web": `node ${q(mkDist)}` } }));
  const { g, texts } = withOut(c);
  assert.equal(g.status, "fail");
  for (const t of texts) assert.ok(!t.includes(TOK36.slice(0, 20)), `dist: the token-shaped name was printed: ${g.detail}`);
  assert.equal(entriesOf(g.detail).length, 1, g.detail);
});

test("HARD-26 PS-R2 a folder named like an AWS key id holding a file with a private-key header: the key id is absent from every output", () => {
  const akid = S("AK", "IA") + "ABCDEFGH12345678";
  const c = mk({ scripts: NOSCRIPTS });
  put(c, `src/${akid}/id.pem`, `${KEYBLOCK}\n`);
  const { g, texts } = withOut(c);
  assert.equal(g.status, "fail");
  for (const t of texts) assert.ok(!t.includes(akid) && !t.includes(akid.slice(4)), `the key id folder name was printed: ${g.detail}`);
  assert.equal(entriesOf(g.detail).length, 1, g.detail);
});

// \n is excluded on purpose: pretty-printed --json and the multi-line text report legitimately use it; every other control (incl. \r, \t) stays banned.
// eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
const BAD_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;
test("HARD-27 PS-R2 a file name with bidi override, C1 controls (U+0085, U+009B), U+2028, U+2029 and `; (jwt)`: none appear raw, and one file is exactly one entry", () => {
  const weird = `a${"\u202e\u0085\u009b\u2028\u2029"}; (jwt) b+5 more.txt`;
  const c = mk({ scripts: NOSCRIPTS });
  put(c, `src/${weird}`, `${GHTOKEN}\n`);
  const { g, texts } = withOut(c);
  assert.equal(g.status, "fail");
  assert.doesNotMatch(g.detail, BAD_CHARS, `a control or bidi character is in the detail: ${JSON.stringify(g.detail)}`);
  for (const t of texts) assert.doesNotMatch(t, BAD_CHARS, "a control or bidi character reached stdout, stderr or --out");
  const list = listOf(g.detail).trim();
  assert.match(list, /^[^;()]+ \([a-z0-9, -]+\)$/, `one file must be one clean "path (rule)" entry, no ; ( ) forged inside the path: ${JSON.stringify(list)}`);
  assert.doesNotMatch(list, /\+\d+ more/, "a file name must not forge the `+N more` marker");
});

test("HARD-27b PS-R2 a folder name cannot forge a second entry either: `; other.ts (aws-key)` in a name still lists one file", () => {
  const c = mk({ scripts: NOSCRIPTS });
  put(c, "src/ok; other.ts (aws-key)/real.ts", `${GHTOKEN}\n`);
  const { g } = withOut(c);
  assert.equal(g.status, "fail");
  assert.match(g.detail, /1 file\(s\) look like/);
  assert.match(listOf(g.detail).trim(), /^[^;()]+ \([a-z0-9, -]+\)$/, JSON.stringify(g.detail));
});

test("HARD-28 PS-R2 a 200-char name: each listed path is at most 80 chars, the whole detail stays under 8 KB (also for 50 such files), and no absolute app path appears", () => {
  const long = (i) => "x".repeat(190) + String(i).padStart(2, "0") + ".txt";
  const one = mk({ scripts: NOSCRIPTS });
  put(one, `src/${long(0)}`, `${GHTOKEN}\n`);
  const a = withOut(one);
  const e1 = entriesOf(a.g.detail).map(parseEntry);
  assert.equal(e1.length, 1, a.g.detail);
  assert.ok(e1[0] && e1[0].path.length <= 80, `listed path is ${e1[0]?.path.length} chars, cap is 80`);
  const many = mk({ scripts: NOSCRIPTS });
  const deep = "d".repeat(100);
  for (let i = 0; i < 50; i++) put(many, `src/${deep}/${deep}/${long(i)}`, `${GHTOKEN}\n`);
  const b = withOut(many);
  assert.ok(Buffer.byteLength(b.g.detail) < 8192, `detail is ${Buffer.byteLength(b.g.detail)} bytes, cap is about 8 KB`);
  for (const e of entriesOf(b.g.detail)) { const p = parseEntry(e); if (p) assert.ok(p.path.length <= 80, `path ${p.path.length} chars`); }
  for (const t of [...a.texts, ...b.texts]) assert.ok(!t.includes(one.app) && !t.includes(many.app) && !t.includes(tmp), "an absolute path was printed");
});

test("HARD-28b PS-R2 (guard, green today) short ordinary paths are listed in full, relative to the app, so the cap and the redaction do not eat normal names", () => {
  const c = mk({ scripts: NOSCRIPTS });
  put(c, "src/deep/leak-config.ts", `${GHTOKEN}\n`);
  const { g } = withOut(c);
  assert.equal(parseEntry(entriesOf(g.detail)[0])?.path, "src/deep/leak-config.ts", g.detail);
});

// ======================= PS-R3: MVP_GATES_PROC seam =======================
// the typecheck child plants <fake>/<name>/environ carrying its own live token (as HARD-11 does)
function plantScript(side, fake, nameExpr, kind = "file") {
  const f = path.join(side, `plant-${n++}.js`);
  const env = `'PATH=/bin\\0MVP_GATES_RUN='+process.env.MVP_GATES_RUN+'\\0'`;
  const body = kind === "symlink"
    ? `const real=${q(path.join(side, `real-environ-${n++}`))};fs.writeFileSync(real,${env});fs.symlinkSync(real,d+'/environ');`
    : `fs.writeFileSync(d+'/environ',${env});`;
  fs.writeFileSync(f, `const fs=require('fs');const d=${q(fake)}+'/'+(${nameExpr});fs.mkdirSync(d,{recursive:true});${body}\n`);
  return `node ${f}`;
}
const withTypecheck = (c, cmd) => fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: cmd, test: OKS } }));
const fakeDir = (mode = 0o755, parent = tmp) => { const d = path.join(parent, `fakeproc-${n++}`); fs.mkdirSync(d); fs.chmodSync(d, mode); return d; };

test("HARD-30c PS-R3 control (green today): a fake proc dir outside the app, 0755, owned by us, IS honoured: a planted entry for a sentinel carrying the token is swept", () => {
  const c = mk(); const fake = fakeDir(); const pid = sentinel();
  withTypecheck(c, plantScript(c.side, fake, String(pid)));
  gatesJson(c, [], { env: { MVP_GATES_PROC: fake } });
  assert.equal(waitGone(pid, 2000), true, "the seam must keep working for a safe directory (HARD-11 depends on it)");
});

test("HARD-30 PS-R3 a fake proc dir the app can write (inside the app, world-writable, group-writable, or a symlink into the app) is ignored: the planted entry's process survives", () => {
  const variants = {
    "inside the app": (c) => { const d = path.join(c.app, "fakeproc"); fs.mkdirSync(d); return d; },
    "world-writable": () => fakeDir(0o777),
    "group-writable": () => fakeDir(0o775),
    "symlink into the app": (c) => { const real = path.join(c.app, "realproc"); fs.mkdirSync(real); const ln = path.join(tmp, `fakelink-${n++}`); fs.symlinkSync(real, ln); return ln; },
  };
  const survivors = [];
  for (const [name, make] of Object.entries(variants)) {
    const c = mk(); const fake = make(c); const pid = sentinel();
    const planted = fs.realpathSync(fake); // the child plants through the real path
    withTypecheck(c, plantScript(c.side, planted, String(pid)));
    gatesJson(c, [], { env: { MVP_GATES_PROC: fake } });
    if (waitGone(pid, 1500)) survivors.push(`${name}: the sweep trusted it and killed the sentinel`);
  }
  assert.deepEqual(survivors, []);
});

// run the tool under its own process group (detached sh), with a bystander in that group. Resolves once the tool is done.
function groupRun(c, env) {
  return new Promise((resolve) => {
    const pidf = path.join(c.side, `by-${n++}.pid`);
    const tool = `${q(process.execPath)} ${q(GATES)} --app ${q(c.app)} --runs 1 --json`;
    const e = { ...process.env, NODE_PATH: "", ...env }; delete e.MVP_GATES_LOADER;
    const sh = spawn("sh", ["-c", `sleep 120 >/dev/null 2>&1 & echo $! > ${q(pidf)}; exec ${tool}`], { detached: true, stdio: ["ignore", "pipe", "pipe"], env: e, cwd: tmp });
    let out = ""; sh.stdout.on("data", (d) => (out += d));
    const guard = setTimeout(() => { try { process.kill(-sh.pid, "SIGKILL"); } catch { /* gone */ } }, 30000);
    sh.on("close", (code, signal) => {
      clearTimeout(guard);
      const by = fs.existsSync(pidf) ? Number(fs.readFileSync(pidf, "utf8")) : 0;
      if (by) sleepers.add(by);
      resolve({ code, signal, out, by });
    });
  });
}

test("HARD-29 PS-R3 a planted entry named `0` or `00` carrying the token never signals the tool's own process group: the tool exits 0 and a bystander in its group survives", { skip: process.platform !== "linux" && "needs /proc semantics (Linux)" }, async () => {
  for (const name of ["0", "00"]) {
    const c = mk(); const fake = fakeDir();
    withTypecheck(c, plantScript(c.side, fake, q(name)));
    const r = await groupRun(c, { MVP_GATES_PROC: fake });
    try {
      assert.equal(r.signal, null, `entry "${name}": the tool died of ${r.signal} (kill(0) took down its whole group)`);
      assert.equal(r.code, 0, `entry "${name}": exit ${r.code}`);
      assert.ok(r.by > 0 && alive(r.by), `entry "${name}": the bystander in the tool's process group was killed`);
      assert.ok(JSON.parse(r.out).gates, "the tool must still print its result");
    } finally { try { process.kill(r.by, "SIGKILL"); } catch { /* gone */ } }
  }
});

test("HARD-31 PS-R3 a planted entry equal to the tool's parent pid is never signalled: the parent shell survives and sees exit 0", { skip: process.platform !== "linux" && "needs /proc semantics (Linux)" }, async () => {
  const c = mk(); const fake = fakeDir();
  const shpid = path.join(c.side, "sh-parent.pid");
  // the planting child reads the parent's pid at run time (the shell writes it before starting the tool)
  const plant = path.join(c.side, "plant-parent.js");
  fs.writeFileSync(plant, `const fs=require('fs');const p=fs.readFileSync(${q(shpid)},'utf8').trim();const d=${q(fake)}+'/'+p;fs.mkdirSync(d,{recursive:true});fs.writeFileSync(d+'/environ','PATH=/bin\\0MVP_GATES_RUN='+process.env.MVP_GATES_RUN+'\\0');\n`);
  withTypecheck(c, `node ${plant}`);
  const rcf = path.join(c.side, "rc.txt");
  const tool = `${q(process.execPath)} ${q(GATES)} --app ${q(c.app)} --runs 1 --json > /dev/null 2>&1`;
  const e = { ...process.env, NODE_PATH: "", MVP_GATES_PROC: fake }; delete e.MVP_GATES_LOADER;
  const sh = spawn("sh", ["-c", `echo $$ > ${q(shpid)}; ${tool}; echo $? > ${q(rcf)}`], { detached: true, stdio: "ignore", env: e, cwd: tmp });
  const guard = setTimeout(() => { try { process.kill(-sh.pid, "SIGKILL"); } catch { /* gone */ } }, 30000);
  const [code, signal] = await new Promise((res) => sh.on("close", (cd, sg) => res([cd, sg])));
  clearTimeout(guard);
  assert.equal(signal, null, "the tool's parent shell was SIGKILLed by the sweep");
  assert.equal(fs.existsSync(rcf) && fs.readFileSync(rcf, "utf8").trim(), "0", "the parent shell never saw the tool exit 0");
  assert.equal(code, 0);
});

test("HARD-31b PS-R3 a FIFO named environ does not hang the sweep (the tool finishes in under 10 s, exit 0) and a valid planted entry beside it is still swept", { skip: !fs.existsSync("/usr/bin/mkfifo") && "needs mkfifo" }, () => {
  const c = mk(); const fake = fakeDir(); const pid = sentinel();
  fs.mkdirSync(path.join(fake, "999999"));
  assert.equal(spawnSync("mkfifo", [path.join(fake, "999999", "environ")]).status, 0);
  withTypecheck(c, plantScript(c.side, fake, String(pid)));
  const r = run(["--app", c.app, "--runs", "1", "--json"], { env: { MVP_GATES_PROC: fake }, timeout: 20000 });
  assert.ok(r.code === 0 && r.ms < 10000, `the tool hung on the FIFO: exit ${r.code} signal ${r.signal} after ${r.ms} ms`);
  assert.equal(waitGone(pid, 2000), true, "the sweep gave up after the FIFO instead of skipping it");
});

test("HARD-31c PS-R3 environ must be a regular file (lstat): a symlink named environ that points at a file carrying the token is ignored, the sentinel survives", () => {
  const c = mk(); const fake = fakeDir(); const pid = sentinel();
  withTypecheck(c, plantScript(c.side, fake, String(pid), "symlink"));
  gatesJson(c, [], { env: { MVP_GATES_PROC: fake } });
  assert.equal(waitGone(pid, 1500), false, "the sweep followed a symlinked environ and killed the sentinel");
});

// ======================= PS-R6: Host header =======================
test("HARD-34 PS-R6 the loopback dist server answers 4xx to a Host that is not 127.0.0.1:<port> (evil.example, 127.0.0.1.evil.example, evil.example:<port>, no port, wrong port) and 200 to the exact Host, before and after", () => {
  const c = mk();
  const res = path.join(c.side, "hosts.json");
  const loader = path.join(c.side, "loader.mjs");
  fs.writeFileSync(loader, `import http from "node:http"; import fs from "node:fs";
const get = (port, host) => new Promise((done) => {
  const r = http.request({ host: "127.0.0.1", port, path: "/", method: "GET", setHost: false, headers: { Host: host } }, (rs) => { rs.resume(); rs.on("end", () => done(rs.statusCode)); });
  r.on("error", () => done("error")); r.setTimeout(3000, () => { r.destroy(); done("timeout"); }); r.end();
});
export default async ({ file, url }) => {
  const port = Number(new URL(url).port); const out = { url };
  out.before = await get(port, "127.0.0.1:" + port);
  for (const [k, h] of Object.entries({ evil: "evil.example", suffix: "127.0.0.1.evil.example", evilPort: "evil.example:" + port, noPort: "127.0.0.1", wrongPort: "127.0.0.1:" + (port === 65535 ? 1 : port + 1) })) out[k] = await get(port, h);
  out.after = await get(port, "127.0.0.1:" + port);
  fs.writeFileSync(${q(res)}, JSON.stringify(out));
  return { ok: true, errors: [] };
};
`);
  gatesJson(c, [], { env: { MVP_GATES_LOADER: loader } });
  assert.ok(fs.existsSync(res), "the loader never ran");
  const o = JSON.parse(fs.readFileSync(res, "utf8"));
  assert.match(o.url, /^http:\/\/127\.0\.0\.1:\d+\//, "the loader is handed the 127.0.0.1:<port> url");
  assert.equal(o.before, 200, "the exact Host is served");
  assert.equal(o.after, 200, "the server still answers the right Host after refusing the others");
  const bad = Object.entries(o).filter(([k, v]) => ["evil", "suffix", "evilPort", "noPort", "wrongPort"].includes(k) && !(typeof v === "number" && v >= 400 && v < 500));
  assert.deepEqual(bad, [], "these Host headers were not answered with a 4xx [name, status]");
});

// ======================= PS-R7: token not in output (guard) =======================
test("HARD-38 PS-R7 guard (green today): the MVP_GATES_RUN token is in none of stdout, stderr or --out, on a normal exit and on a timeout, and its writers are gone", () => {
  for (const hang of [false, true]) {
    const c = mk();
    const tokf = path.join(c.side, "tok.txt"), pidf = path.join(c.side, "tok.pid");
    const s = path.join(c.side, "tok.js");
    fs.writeFileSync(s, `const fs=require('fs');fs.writeFileSync(${q(tokf)},String(process.env.MVP_GATES_RUN));fs.writeFileSync(${q(pidf)},String(process.pid));${hang ? "setTimeout(()=>{},300000);" : ""}\n`);
    withTypecheck(c, `node ${s}`);
    const out = path.join(c.side, "o.json");
    const r = run(["--app", c.app, "--runs", "1", "--json", "--out", out], { env: hang ? { MVP_GATES_TIMEOUT_MS: "1000" } : {} });
    assert.equal(r.code, 0, r.out + r.err);
    const tok = fs.readFileSync(tokf, "utf8").trim();
    assert.match(tok, /^[A-Za-z0-9_-]{16,}$/, "the child did not get a token");
    for (const t of [r.out, r.err, fs.readFileSync(out, "utf8")]) assert.ok(!t.includes(tok), `the run token leaked (hang=${hang})`);
    const pid = Number(fs.readFileSync(pidf, "utf8")); sleepers.add(pid);
    assert.equal(waitGone(pid, 2000), true, `the script that wrote the token is still alive (hang=${hang})`);
  }
});
