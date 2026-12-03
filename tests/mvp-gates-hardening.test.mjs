// Failing-first tests for docs/product/SPEC-MVP-GATES-HARDENING.md, HARD-1..20 (all three fixes, one PR).
//   (a) HARD-1..6   the real web-load path (no MVP_GATES_LOADER) under CI
//   (b) HARD-7..12  escaped grandchildren: MVP_GATES_RUN token sweep in runChild
//   (c) HARD-13..20 secrets split across lines, in tools/mvp-gates.mjs AND tools/mvp-intake.mjs
// Written by qa-tdd. Fake secrets are built by concatenation at runtime: no literal key header, token or `name = "value"` sits in this file.
//
// Pinned where the spec is silent (each is a QA-R in docs/runs/2026-12-01-qa-tdd-mvp-gates-hardening.md):
//   - HARD-11 needs an injection seam for "/proc unreadable": env MVP_GATES_PROC=<dir> replaces /proc for the sweep
//     (<dir>/<pid>/environ is read; a missing dir or an unreadable entry is skipped, never fatal).
//   - HARD-13 says intake exits 2; intake's contract (INTAKE-14, "secret is exit 1") says 1. These tests pin 1, the existing behavior.
//   - HARD-20 "existing per-file budget" is not a number anywhere; pinned here as 10 s for the whole run on a 4 MB clean file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATES = path.join(ROOT, "tools", "mvp-gates.mjs");
const INTAKE = path.join(ROOT, "tools", "mvp-intake.mjs");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mvp-hard-")));
const sleepers = new Set();
process.on("exit", () => {
  for (const p of sleepers) try { process.kill(p, "SIGKILL"); } catch { /* gone */ }
  fs.rmSync(tmp, { recursive: true, force: true });
});
let n = 0;
const q = (s) => JSON.stringify(s);
const node = (code) => `node -e ${q(code)}`;
const OKS = node("process.exit(0)");
const sleepMs = (ms) => spawnSync("sleep", [String(ms / 1000)]);

// ---- gates harness ----
function mk(o = {}) {
  const base = path.join(tmp, `case-${n++}`);
  const app = path.join(base, "app");
  fs.mkdirSync(path.join(app, "src"), { recursive: true });
  const side = path.join(base, "side");
  fs.mkdirSync(side);
  const page = o.page ?? "<html><body>ok</body></html>";
  fs.writeFileSync(path.join(app, "page.html"), page);
  const exportWeb = node("const f=require('fs');f.mkdirSync('dist',{recursive:true});f.copyFileSync('page.html','dist/index.html')");
  const scripts = { typecheck: OKS, test: OKS, "export:web": exportWeb, ...(o.scripts || {}) };
  for (const k of Object.keys(scripts)) if (scripts[k] === null) delete scripts[k];
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "stub", version: "1.0.0", scripts }));
  fs.writeFileSync(path.join(app, "src", "App.ts"), "export const x = 1;\n");
  return { base, app, side };
}
const rungates = (args, { env = {}, drop = [], timeout = 180000 } = {}) => {
  const e = { ...process.env, ...env };
  for (const k of ["MVP_GATES_LOADER", ...drop]) delete e[k];
  if (env.MVP_GATES_LOADER) e.MVP_GATES_LOADER = env.MVP_GATES_LOADER;
  const r = spawnSync(process.execPath, [GATES, ...args], { encoding: "utf8", timeout, env: e, cwd: tmp, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const jg = (app, extra = [], opt) => {
  const r = rungates(["--app", app, "--json", ...(extra.includes("--runs") ? [] : ["--runs", "1"]), ...extra], opt);
  assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`);
  return Object.fromEntries(JSON.parse(r.out).gates.map((x) => [x.name, x]));
};

// ---- (a) real web-load path ----
let pwResolvable = false;
try { createRequire(GATES).resolve("playwright"); pwResolvable = true; } catch { /* not resolvable */ }
const IS_CI = process.env.CI === "true";
const needPw = (t) => { if (!pwResolvable) { console.log("skip: playwright not resolvable"); t.skip("skip: playwright not resolvable"); return false; } return true; };

test("HARD-4 playwright must be resolvable when CI is true (a skip there hides a broken install); elsewhere the real-path tests skip with a printed reason", (t) => {
  if (IS_CI) assert.equal(pwResolvable, true, "CI=true but playwright is not resolvable (is NODE_PATH set and playwright installed?)");
  else if (!pwResolvable) { console.log("skip: playwright not resolvable"); t.skip("skip: playwright not resolvable"); }
});

test("HARD-4b with playwright unresolvable and no loader, the gate itself says pending with an install hint, never pass", () => {
  const c = mk();
  const j = jg(c.app, [], { env: { NODE_PATH: "" } });
  assert.equal(j["web-load"].status, "pending");
  assert.match(j["web-load"].detail, /playwright|loader/i);
});

test("HARD-1 real path (no MVP_GATES_LOADER): a stub app exporting one clean page gets `web-load | pass`", (t) => {
  if (!needPw(t)) return;
  const c = mk();
  const r = rungates(["--app", c.app, "--runs", "1"]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /^web-load \| pass$/m, r.out + r.err);
});

test("HARD-2 real path: a page that calls console.error on load fails web-load, counting 1 error", (t) => {
  if (!needPw(t)) return;
  const c = mk({ page: '<html><body><script>console.error("x")</script></body></html>' });
  const j = jg(c.app);
  assert.equal(j["web-load"].status, "fail");
  assert.match(j["web-load"].detail, /logged 1 error/);
});

test("HARD-3 real path: a page that throws an uncaught error on load fails web-load", (t) => {
  if (!needPw(t)) return;
  const c = mk({ page: '<html><body><script>throw new Error("boom")</script></body></html>' });
  const j = jg(c.app);
  assert.equal(j["web-load"].status, "fail");
});

test("HARD-5 real path: PLAYWRIGHT_BROWSERS_PATH pointing at an empty dir fails web-load (the variable reached the launch); unset gives the HARD-1 pass", (t) => {
  if (!needPw(t)) return;
  const empty = fs.mkdtempSync(path.join(tmp, "pwb-"));
  const c = mk();
  assert.equal(jg(c.app, [], { env: { PLAYWRIGHT_BROWSERS_PATH: empty } })["web-load"].status, "fail");
  const c2 = mk();
  // "unset" means the caller's own environment, untouched: where CI leaves it unset the default cache is used, here a preset path may be the only place chromium lives
  assert.equal(jg(c2.app)["web-load"].status, "pass");
});

// a loader that answers ok only when the child's PLAYWRIGHT_BROWSERS_PATH equals `want` (null = must be unset); also reports FAKE_SECRET
const envLoader = (side, want) => {
  const p = path.join(side, `loader-${n++}.mjs`);
  const cond = want === null ? "process.env.PLAYWRIGHT_BROWSERS_PATH === undefined" : `process.env.PLAYWRIGHT_BROWSERS_PATH === ${q(want)}`;
  fs.writeFileSync(p, `import fs from "node:fs";\nexport default async function load() {\n  fs.writeFileSync(${q(path.join(side, "seen-env"))}, JSON.stringify(process.env));\n  return { ok: ${cond} && process.env.FAKE_SECRET === undefined };\n}\n`);
  return p;
};

test("HARD-6 injected loader: it sees PLAYWRIGHT_BROWSERS_PATH exactly as set (pass); unset in the parent now means the explicit default <HOME>/.cache/ms-playwright in the child (GP2-10, reverses \"unset stays unset\"); a planted FAKE_SECRET never reaches it", () => {
  const val = path.join(tmp, "some-browsers-dir");
  const c = mk();
  const fake = "FAKE" + "_" + "SECRET";
  const j = jg(c.app, [], { env: { MVP_GATES_LOADER: envLoader(c.side, val), PLAYWRIGHT_BROWSERS_PATH: val, [fake]: "planted-" + "x".repeat(12) } });
  assert.equal(j["web-load"].status, "pass");
  assert.ok(!fs.readFileSync(path.join(c.side, "seen-env"), "utf8").includes("planted-"), "FAKE_SECRET reached the loader child");
  // GP2-10 (was: unset stays unset): the child no longer gets the real HOME, so the default browser cache path is passed explicitly
  const dflt = path.join(process.env.HOME, ".cache", "ms-playwright");
  const d = mk();
  assert.equal(jg(d.app, [], { env: { MVP_GATES_LOADER: envLoader(d.side, val) }, drop: ["PLAYWRIGHT_BROWSERS_PATH"] })["web-load"].status, "fail", "child must not see a value other than the parent's or the default");
  const e = mk();
  assert.equal(jg(e.app, [], { env: { MVP_GATES_LOADER: envLoader(e.side, dflt) }, drop: ["PLAYWRIGHT_BROWSERS_PATH"] })["web-load"].status, "pass", "unset in the parent: the child must see the explicit default <HOME>/.cache/ms-playwright");
});

// ---- (b) escaped grandchildren ----
const hasProc = fs.existsSync("/proc/self/environ");
const gone = (pid) => {
  try { process.kill(pid, 0); } catch { return true; }
  try { return /^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return true; }
};
const waitGone = (pid, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (gone(pid)) return true; sleepMs(50); } return gone(pid); };
const readPid = (f) => { try { return Number(fs.readFileSync(f, "utf8")); } catch { return NaN; } };
// a node script (run as `node file`) that starts `sleep 300` in its own session (what setsid does), records the pid, then hangs, exits, or waits for a release file
function sleeperScript(side, name, { after = "hang", extra = "" } = {}) {
  const f = path.join(side, `${name}.js`);
  const pidf = path.join(side, `${name}.pid`);
  const tail = after === "exit" ? "" : after.startsWith("release:")
    ? `const rel=${q(after.slice(8))};const t0=Date.now();while(!fs.existsSync(rel)&&Date.now()-t0<30000){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50)}`
    : "setTimeout(()=>{},300000);";
  fs.writeFileSync(f, `const fs=require('fs'),cp=require('child_process');\nconst s=cp.spawn('sleep',['300'],{detached:true,stdio:'ignore'});s.unref();\nfs.writeFileSync(${q(pidf)},String(s.pid));\n${extra}\n${tail}\n`);
  return { cmd: `node ${f}`, pidf, file: f };
}
const track = (pidf) => { const p = readPid(pidf); if (p) sleepers.add(p); return p; };
const tokenScript = (side, name, cmdTail = "") => {
  const f = path.join(side, `${name}.js`);
  fs.writeFileSync(f, `require('fs').appendFileSync(${q(path.join(side, name + ".tok"))},String(process.env.MVP_GATES_RUN)+'\\n');${cmdTail}`);
  return `node ${f}`;
};

test("HARD-7 a child that starts a setsid sleeper and hangs: after MVP_GATES_TIMEOUT_MS=1000 the sleeper is gone within 2 s", { skip: !hasProc && "needs /proc (Linux)" }, () => {
  const c = mk();
  const s = sleeperScript(c.side, "g7");
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: s.cmd, test: OKS, "export:web": OKS } }));
  const j = jg(c.app, [], { env: { MVP_GATES_TIMEOUT_MS: "1000" } });
  const pid = track(s.pidf);
  assert.ok(pid > 0, "the script never recorded a pid");
  assert.match(j.typecheck.detail, /time ?out/i);
  assert.equal(waitGone(pid, 2000), true, "the setsid sleeper outlived the timeout kill (group kill cannot reach it)");
});

test("HARD-8 a child that starts a setsid sleeper and exits 0: the sleeper is gone when the gate returns", { skip: !hasProc && "needs /proc (Linux)" }, () => {
  const c = mk();
  const s = sleeperScript(c.side, "g8", { after: "exit" });
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: s.cmd, test: OKS, "export:web": OKS } }));
  const j = jg(c.app);
  const pid = track(s.pidf);
  assert.ok(pid > 0, "the script never recorded a pid");
  assert.equal(j.typecheck.status, "pass");
  assert.equal(waitGone(pid, 1000), true, "the setsid sleeper outlived a normal exit");
});

test("HARD-9 two runs at once, one times out: its sleeper dies, the other run's sleeper stays alive until that run ends (tokens differ per child; no match by name)", { skip: !hasProc && "needs /proc (Linux)" }, async () => {
  const a = mk(), b = mk();
  const release = path.join(b.side, "release");
  const sb = sleeperScript(b.side, "g9b", { after: `release:${release}` });
  const sa = sleeperScript(a.side, "g9a");
  fs.writeFileSync(path.join(b.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: sb.cmd, test: OKS, "export:web": OKS } }));
  fs.writeFileSync(path.join(a.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: sa.cmd, test: OKS, "export:web": OKS } }));
  const env = { ...process.env, MVP_GATES_TIMEOUT_MS: "60000" }; delete env.MVP_GATES_LOADER;
  const childB = spawn(process.execPath, [GATES, "--app", b.app, "--runs", "1", "--json"], { env, cwd: tmp, stdio: "ignore" });
  const done = new Promise((res) => childB.on("close", res));
  try {
    for (let i = 0; i < 100 && !(readPid(sb.pidf) > 0); i++) await new Promise((r) => setTimeout(r, 100));
    const pb = track(sb.pidf);
    assert.ok(pb > 0, "run B never started its sleeper");
    const j = jg(a.app, [], { env: { MVP_GATES_TIMEOUT_MS: "1200" } }); // run A times out while B is mid-run
    const pa = track(sa.pidf);
    assert.match(j.typecheck.detail, /time ?out/i);
    assert.equal(waitGone(pa, 2000), true, "run A's own sleeper must be swept");
    assert.equal(gone(pb), false, "run B's sleeper was killed by run A's sweep");
  } finally {
    fs.writeFileSync(release, "x");
    await done;
  }
});

test("HARD-10 --json --out: every child gets its own MVP_GATES_RUN token, and the token appears in none of stdout, stderr or the --out file", () => {
  const c = mk();
  const scripts = { typecheck: tokenScript(c.side, "tc"), test: tokenScript(c.side, "ts"), "export:web": tokenScript(c.side, "ex", "const g=require('fs');g.mkdirSync('dist',{recursive:true});g.writeFileSync('dist/index.html','<html></html>')") };
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts }));
  const out = path.join(c.side, "o.json");
  const r = rungates(["--app", c.app, "--runs", "1", "--json", "--out", out]);
  assert.equal(r.code, 0, r.out + r.err);
  const toks = ["tc", "ts", "ex"].map((nm) => fs.readFileSync(path.join(c.side, nm + ".tok"), "utf8").trim());
  for (const t of toks) assert.match(t, /^[A-Za-z0-9_-]{16,}$/, `child did not get a random MVP_GATES_RUN token (saw ${JSON.stringify(t)})`);
  assert.equal(new Set(toks).size, 3, "tokens must differ per child");
  const written = fs.readFileSync(out, "utf8");
  for (const t of toks) for (const text of [r.out, r.err, written]) assert.ok(!text.includes(t), "the run token leaked into output");
});

test("HARD-11 /proc unreadable (MVP_GATES_PROC): a missing root or an unreadable entry never crashes the run; the group kill still runs, the gate says timeout, and a readable entry is still swept", { skip: !hasProc && "needs /proc (Linux)" }, () => {
  // positive control: a fake /proc entry for the sleeper carrying the child's own token proves the sweep reads MVP_GATES_PROC
  const fakeProc = path.join(tmp, `fakeproc-${n++}`);
  fs.mkdirSync(fakeProc);
  const bad = path.join(fakeProc, "999999"); fs.mkdirSync(path.join(bad, "environ"), { recursive: true }); // environ is a directory: unreadable
  const c = mk();
  const extra = `const d=${q(fakeProc)}+'/'+s.pid;fs.mkdirSync(d);fs.writeFileSync(d+'/environ','PATH=/bin\\0MVP_GATES_RUN='+process.env.MVP_GATES_RUN+'\\0');`;
  const s = sleeperScript(c.side, "g11", { extra });
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: s.cmd, test: OKS, "export:web": OKS } }));
  const j = jg(c.app, [], { env: { MVP_GATES_TIMEOUT_MS: "1000", MVP_GATES_PROC: fakeProc } });
  const pid = track(s.pidf);
  assert.match(j.typecheck.detail, /time ?out/i);
  assert.equal(waitGone(pid, 2000), true, "the sweep did not read MVP_GATES_PROC or died on the unreadable entry");
  // missing root: group kill still kills the hung child itself, no crash, gate still says timeout, exit 0
  const d = mk();
  const pidf = path.join(d.side, "hung.pid");
  const hang = node(`require('fs').writeFileSync(${q(pidf)},String(process.pid));setTimeout(()=>{},300000)`);
  fs.writeFileSync(path.join(d.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: hang, test: OKS, "export:web": OKS } }));
  const r = rungates(["--app", d.app, "--runs", "1", "--json"], { env: { MVP_GATES_TIMEOUT_MS: "1000", MVP_GATES_PROC: path.join(tmp, "no-such-proc") } });
  assert.equal(r.code, 0, r.out + r.err);
  assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/);
  assert.match(JSON.parse(r.out).gates.find((g) => g.name === "typecheck").detail, /time ?out/i);
  const hp = readPid(pidf); sleepers.add(hp);
  assert.equal(waitGone(hp, 2000), true, "group kill must still run when the sweep cannot");
});

test("HARD-12 (manual) after the change, `ps` on a CI run's host shows no leftover `sleep` from these tests", { skip: "manual: read the PR's CI log once and confirm 0 leftover sleep processes" }, () => {});

// ---- (c) secrets split across lines ----
const S = (...parts) => parts.join(""); // runtime concatenation
const GH = S("gh", "p_");
const F1 = S("a1B2c3D4e5", "a1B2c3D4e5"); // 20
const F2 = S("Zq9xLm4Rt7", "WvB2nK5pQ8");  // 20
const F3 = S("Hh3Jj5Kk7M", "m9Nn1Pp2Qq");  // 20
const PW = S("hunt", "er2", "hunt", "er2");
const TV = S("abcdefgh", "12345678");
const KEYWORDS = S("tok", "en"), PWORD = S("pass", "word"), SECR = S("sec", "ret");
const FRAGS = [F1, F2, F3, PW, TV, S("abcd", "efgh"), S("efghijkl")];
// each case: the lines as written to the file, and the fragments that must never be echoed
const CASES = {
  "2-part plus": { lines: [`const t = "${GH}" +`, `  "${F1}${F2}";`] },
  "2-part plus at start of next line": { lines: [`const t = "${GH}"`, `  + "${F1}${F2}";`] },
  "single quotes": { lines: [`const t = '${GH}' +`, `  '${F1}${F2}';`] },
  "backticks": { lines: ["const t = `" + GH + "` +", "  `" + F1 + F2 + "`;"] },
  "3-part": { lines: [`const t = "${GH}" +`, `  "${F1}" +`, `  "${F2}";`], three: true },
  "backslash continuation": { lines: [`${KEYWORDS}=${S("Zq9x")}\\`, `${S("Lm4Rt7WvB2nK")}`] },
  "key colon then value on next line": { lines: [`${PWORD}:`, `  "${PW}"`] },
  "key equals then value on next line": { lines: [`${KEYWORDS} =`, `  "${TV}"`] },
  "three-line keyword": { lines: [`${SECR} =`, `  "${S("abcd")}" +`, `  "${S("efghijkl")}";`] },
};
const ideaBody = (head = []) => [...head, "# Dog Walker Week View", "User: A solo dog walker who wants to see this week's bookings at a glance.", "Problem: Bookings live in text threads, so double bookings happen.", "Features:", "- See this week's bookings", "- Add a booking in two taps", "- Mark a walk done", "Not in v1: Payments, accounts, a backend, real client data.", "Success: She opens it Monday and sees the week without asking anyone."].join("\n") + "\n";
const ideaWithProblem = (extra) => ideaBody().replace("Problem: Bookings live in text threads, so double bookings happen.", `Problem: Bookings live in text threads.\n${extra.join("\n")}`);
const intake = (args) => { const r = spawnSync(process.execPath, [INTAKE, ...args], { encoding: "utf8", timeout: 30000, env: { ...process.env, PATH: process.env.PATH } }); return { code: r.status, out: r.stdout || "", err: r.stderr || "" }; };
const ideaFile = (text) => { const p = path.join(tmp, `idea-${n++}.txt`); fs.writeFileSync(p, text); return p; };
const noFrag = (s, why) => { for (const f of FRAGS) assert.ok(!s.includes(f), `${why}: a secret fragment was printed`); assert.ok(!s.includes(GH + F1), `${why}: joined secret printed`); };
const secretsOf = (app, runArgs = ["--runs", "1"], opt) => jg(app, runArgs, opt)["privacy-secrets"];
const srcApp = (file, text) => { const c = mk(); fs.mkdirSync(path.dirname(path.join(c.app, file)), { recursive: true }); fs.writeFileSync(path.join(c.app, file), text); return c; };

const misses = []; // each tool is judged on its own, so one tool being red never hides the other
function bothCatch(name, lines, { crlf = false } = {}) {
  const text = lines.join(crlf ? "\r\n" : "\n") + (crlf ? "\r\n" : "\n");
  const g = secretsOf(srcApp("src/secret.ts", text).app);
  if (g.status !== "fail") misses.push(`gates let the split secret through: ${name}`);
  const r = intake(["check", "--idea-file", ideaFile(ideaBody(lines))]);
  if (r.code !== 1 || !/line 1 looks like a secret \(value not shown\)/.test(r.err)) misses.push(`intake did not refuse at line 1 (exit ${r.code}): ${name}`);
}
const flush = () => { const m = misses.splice(0); assert.deepEqual(m, [], "split secrets the tools let through"); };

test("HARD-13 a key-prefixed literal split over 2 lines with + (all quote styles, + at end or start): gates fail privacy-secrets, intake refuses at line 1", () => {
  for (const k of ["2-part plus", "2-part plus at start of next line", "single quotes", "backticks"]) bothCatch(k, CASES[k].lines); flush();
});

test("HARD-14 a three-part split (prefix, filler, filler on three lines joined by +): both tools catch it", () => {
  bothCatch("3-part", CASES["3-part"].lines); flush();
});

test("HARD-15 backslash-newline continuation inside a token value: both tools catch it at line 1", () => {
  bothCatch("backslash", CASES["backslash continuation"].lines); flush();
});

test("HARD-16 `key:` or `key =` with the value on the next line, and a three-line `secret =` + two parts: both tools catch them", () => {
  for (const k of ["key colon then value on next line", "key equals then value on next line", "three-line keyword"]) bothCatch(k, CASES[k].lines); flush();
});

test("HARD-17 the same splits inside dist/ built output are caught and counted `in the built output`; a CRLF file and a split on the 4096-byte overlap are caught too", () => {
  const built = (text) => {
    const c = mk({ scripts: { typecheck: null, test: null } });
    const src = path.join(c.side, "bundle.txt"); fs.writeFileSync(src, text);
    fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { "export:web": node(`const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/index.html','<html></html>');f.copyFileSync(${q(src)},'dist/bundle.js')`) } }));
    return jg(c.app, ["--runs", "1"], { env: { MVP_GATES_LOADER: loaderOk(c.side) } })["privacy-secrets"];
  };
  const lf = (lines) => lines.join("\n") + "\n";
  for (const k of ["2-part plus", "3-part", "key colon then value on next line", "key equals then value on next line"]) {
    const g = built(lf(CASES[k].lines));
    assert.equal(g.status, "fail", `dist ${k}`);
    assert.match(g.detail, /in the built output/, `dist ${k}`);
  }
  assert.equal(built(CASES["2-part plus"].lines.join("\r\n") + "\r\n").status, "fail", "dist CRLF");
  const CHUNK = 4 * 1024 * 1024, OVERLAP = 4096;
  const pad = (bytes) => { const line = "var pad = 1;\n"; return line.repeat(Math.floor(bytes / line.length)) + "/".repeat(bytes % line.length) + "\n"; };
  for (const [label, start] of [["ending at the chunk edge", CHUNK - 20], ["inside the overlap", CHUNK + OVERLAP - 200]]) {
    const head = pad(start);
    const g = built(head + lf(CASES["2-part plus"].lines));
    assert.equal(g.status, "fail", `dist split ${label}`);
  }
});

test("HARD-18 on any hit: no fragment and no joined text appears in stdout, stderr, --out, the intake error or anything intake wrote", () => {
  for (const [name, cs] of Object.entries(CASES)) {
    const c = srcApp("src/secret.ts", cs.lines.join("\n") + "\n");
    const out = path.join(c.side, "o.txt");
    const r = rungates(["--app", c.app, "--runs", "1", "--json", "--out", out]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(JSON.parse(r.out).gates.find((g) => g.name === "privacy-secrets").status, "fail", `${name}: not caught`);
    for (const s of [r.out, r.err, fs.readFileSync(out, "utf8")]) noFrag(s, `gates ${name}`);
    const sb = path.join(tmp, `sb-${n++}`); fs.mkdirSync(sb);
    fs.writeFileSync(path.join(sb, ".mvp-sandbox.json"), JSON.stringify({ version: 1, private: true, created: "2026-12-01" }));
    const a = intake(["queue", "add", "--root", sb, "--idea-file", ideaFile(ideaBody(cs.lines))]);
    assert.equal(a.code, 1, `${name}: intake did not refuse (${a.out}${a.err})`);
    noFrag(a.out + a.err, `intake ${name}`);
    const written = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else written.push(fs.readFileSync(p, "utf8")); } };
    walk(sb);
    noFrag(written.join("\n"), `intake ledger ${name}`);
    const reason = intake(["check", "--idea-file", ideaFile(ideaBody(cs.lines))]);
    noFrag(reason.out + reason.err, `intake check ${name}`);
  }
});

const CLEAN = {
  prose: ["The token is explained below.", "A password is a secret you keep."],
  "prefix plus identifier": [`const k = "${S("sk", "-")}" +`, "  suffixValue;"],
  "hello world": ['const a = "hello" +', ' "world";'],
  "colon before a heading": ["Steps:", "  install the app"],
  "password then comment": [`${PWORD}:`, "  # ask the user"],
  "token then call": [`${KEYWORDS} =`, "  getToken()"],
};

test("HARD-19 must pass clean: prose, a bare prefix + identifier, \"hello\" + \"world\", `Steps:` + text, `password:` + a comment, `token =` + a call: privacy-secrets passes and intake accepts", () => {
  const bad = [];
  for (const [name, lines] of Object.entries(CLEAN)) {
    const g = secretsOf(srcApp("src/notes.ts", lines.join("\n") + "\n").app);
    if (g.status !== "pass") bad.push(`gates flagged ${name}`);
    const r = intake(["check", "--idea-file", ideaFile(ideaWithProblem(lines))]);
    if (r.code !== 0) bad.push(`intake refused ${name}: ${r.err.trim()}`);
  }
  assert.deepEqual(bad, [], "new false positives");
});

test("HARD-20 existing single-line cases keep their results, and a 4 MB file with no match (many lines ending in +, = and :) finishes inside the 10 s budget", () => {
  const single = { fail: [`${KEYWORDS} = ${S("Zq9xLm4Rt7Wv")}`, `${GH}${F1}${F2}`, `${S("AK", "IA")}${S("ABCDEFGH", "12345678")}`], pass: ["const x = 1;", `const ${KEYWORDS} = 'abc';`] };
  for (const l of single.fail) {
    assert.equal(secretsOf(srcApp("src/s.ts", l + "\n").app).status, "fail", "single-line gates regression");
    assert.equal(intake(["check", "--idea-file", ideaFile(ideaWithProblem([l]))]).code, 1, "single-line intake regression");
  }
  for (const l of single.pass) {
    assert.equal(secretsOf(srcApp("src/s.ts", l + "\n").app).status, "pass");
    assert.equal(intake(["check", "--idea-file", ideaFile(ideaWithProblem([l]))]).code, 0);
  }
  const unit = ["a +", "b =", "c:", "d \\", "x"];
  const block = unit.join("\n") + "\n";
  const big = block.repeat(Math.ceil((4 * 1024 * 1024) / block.length));
  const c = srcApp("src/big.ts", big);
  const t0 = Date.now();
  const g = secretsOf(c.app);
  const dt = Date.now() - t0;
  assert.equal(g.status, "pass", "4 MB of clean joined-looking lines must not match");
  assert.ok(dt < 10000, `scan took ${dt} ms`);
});

function loaderOk(side) {
  const p = path.join(side, `ok-loader-${n++}.mjs`);
  fs.writeFileSync(p, "export default async function load() { return { ok: true }; }\n");
  return p;
}

// ---- (d) HARD-21: the privacy-secrets gate names each flagged file and the rule that matched ----
// Pinned where the spec is silent (QA-R in the run log): the list is in the --json `detail` string of privacy-secrets, after the
// existing sentence ("N file(s) look like they hold a secret (values not shown)[, M in the built output]"), as `path (rule[, rule])`
// entries joined by "; ". Paths are relative to the app root with "/" separators, dist files as dist/..., sorted; over 50 files the
// list stops at 50 and ends with "+N more"; a control character in a file name becomes "?". Rule names are short kebab-case.
const RULE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const entries = (detail) => {
  const m = detail.match(/values not shown\)(?:, \d+ in the built output)?[:;]?\s*(.*)$/s);
  return m && m[1].trim() ? m[1].split("; ").map((e) => e.trim()).filter(Boolean) : [];
};
const parseEntry = (e) => { const m = e.match(/^(.*?) \(([^()]*)\)$/s); return m ? { path: m[1], rules: m[2].split(", ") } : null; };
const SINGLE = {
  "keyword-assign": `${KEYWORDS} = ${S("Zq9xLm4Rt7Wv")}`,
  "private-key-block": `-----BEGIN ${S("RSA PRI", "VATE KEY")}-----`,
  "github-token": `${GH}${F1}${F2}`,
  "openai-style-key": `${S("sk", "-")}${F1}${F3}`,
  "aws-key": `${S("AK", "IA")}${S("ABCDEFGH", "12345678")}`,
  jwt: S("ey", "J") + [F1.slice(0, 12), F2.slice(0, 12), F3.slice(0, 12)].join("."),
  "url-password": `postgres://admin:${PW}@db.example.com/app`,
};

test("HARD-21 each flagged file is named with the rule that matched: `path (rule)`, relative to the app root, no value, fragment or line content", () => {
  for (const [rule, line] of Object.entries(SINGLE)) {
    const c = srcApp("src/deep/leak.ts", `export const ok = 1;\n${line}\n`);
    const g = secretsOf(c.app);
    assert.equal(g.status, "fail", rule);
    assert.match(g.detail, /1 file\(s\) look like they hold a secret \(values not shown\)/, `${rule}: the existing sentence must stay`);
    const es = entries(g.detail).map(parseEntry);
    assert.equal(es.length, 1, `${rule}: expected one listed file in ${JSON.stringify(g.detail)}`);
    assert.ok(es[0], `${rule}: entry is not "path (rule)": ${JSON.stringify(g.detail)}`);
    assert.equal(es[0].path, "src/deep/leak.ts", rule);
    assert.ok(es[0].rules.every((r) => RULE_NAME.test(r)), `${rule}: rule names must be short kebab-case, got ${es[0].rules}`);
    assert.ok(es[0].rules.includes(rule), `${rule}: expected rule name "${rule}", got ${es[0].rules}`);
    assert.ok(!g.detail.includes(c.app) && !g.detail.includes(c.base), `${rule}: absolute path in detail`);
    assert.ok(!g.detail.includes(line) && !g.detail.includes("BEGIN") && !g.detail.includes("example.com"), `${rule}: line content in detail`);
    noFrag(g.detail, rule);
  }
});

test("HARD-21 a split (joined-view) secret is also named: a rule name is listed for the file", () => {
  const c = srcApp("src/split.ts", CASES["2-part plus"].lines.join("\n") + "\n");
  const g = secretsOf(c.app);
  assert.equal(g.status, "fail");
  const es = entries(g.detail).map(parseEntry);
  assert.equal(es.length, 1, JSON.stringify(g.detail));
  assert.equal(es[0]?.path, "src/split.ts");
  assert.ok(es[0].rules.length >= 1 && es[0].rules.every((r) => RULE_NAME.test(r)), String(es[0].rules));
  noFrag(g.detail, "split");
});

test("HARD-21 several files: all listed, sorted, once each; dist files are shown as dist/..., counted in the built output; a nested src/dist keeps its full path", () => {
  const c = mk({ scripts: { typecheck: null, test: null } });
  const put = (f, l) => { fs.mkdirSync(path.dirname(path.join(c.app, f)), { recursive: true }); fs.writeFileSync(path.join(c.app, f), l + "\n"); };
  put("src/zeta.ts", SINGLE["github-token"]);
  put("src/alpha.ts", SINGLE["aws-key"]);
  put("config/b.env", SINGLE["keyword-assign"]);
  put("src/dist/inner.ts", SINGLE["github-token"]);
  const src = path.join(c.side, "bundle.txt"); fs.writeFileSync(src, SINGLE["github-token"] + "\n");
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { "export:web": node(`const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/index.html','<html></html>');f.copyFileSync(${q(src)},'dist/bundle.js')`) } }));
  const g = jg(c.app, ["--runs", "1"], { env: { MVP_GATES_LOADER: loaderOk(c.side) } })["privacy-secrets"];
  assert.equal(g.status, "fail");
  assert.match(g.detail, /5 file\(s\)/);
  assert.match(g.detail, /1 in the built output/);
  const paths = entries(g.detail).map((e) => parseEntry(e)?.path);
  assert.deepEqual(paths, ["config/b.env", "dist/bundle.js", "src/alpha.ts", "src/dist/inner.ts", "src/zeta.ts"], JSON.stringify(g.detail));
  assert.ok(!g.detail.includes(c.base));
});

test("HARD-21 the list is capped at 50 files and ends with `+N more`; the count sentence still says the true total", () => {
  const c = mk();
  for (let i = 0; i < 53; i++) { const f = path.join(c.app, "src", `f${String(i).padStart(2, "0")}.ts`); fs.writeFileSync(f, SINGLE["github-token"] + "\n"); }
  const g = secretsOf(c.app);
  assert.equal(g.status, "fail");
  assert.match(g.detail, /53 file\(s\) look like they hold a secret/);
  assert.match(g.detail, /\+3 more/);
  const listed = entries(g.detail).filter((e) => !/^\+\d+ more$/.test(e)).map((e) => parseEntry(e)?.path);
  assert.equal(listed.length, 50, "exactly 50 listed");
  assert.deepEqual(listed, [...listed].sort(), "sorted");
  assert.equal(listed[0], "src/f00.ts");
  assert.equal(listed[49], "src/f49.ts");
  const exactly50 = mk();
  for (let i = 0; i < 50; i++) fs.writeFileSync(path.join(exactly50.app, "src", `g${String(i).padStart(2, "0")}.ts`), SINGLE["github-token"] + "\n");
  assert.doesNotMatch(secretsOf(exactly50.app).detail, /\+\d+ more/, "exactly 50 files: no '+N more'");
});

test("HARD-21 file names with newlines or other control characters are sanitised (control char -> ?), so the detail is one clean line", () => {
  const c = mk();
  const weird = "a" + String.fromCharCode(10) + "b" + String.fromCharCode(27) + "[31m" + String.fromCharCode(13) + "c.ts";
  fs.writeFileSync(path.join(c.app, "src", weird), SINGLE["github-token"] + "\n");
  const g = secretsOf(c.app);
  assert.equal(g.status, "fail");
  // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
  assert.doesNotMatch(g.detail, /[\x00-\x1f\x7f]/, "control character in detail");
  assert.ok(g.detail.includes("src/a?b?[31m?c.ts"), JSON.stringify(g.detail));
});

test("HARD-21 never leaks: the value, its halves and the absolute app path are in none of stdout, stderr or the --out file; plain output lines stay exactly `name | status`", () => {
  const val = SINGLE["github-token"];
  const c = srcApp("src/leak.ts", val + "\n");
  const out = path.join(c.side, "o.json");
  for (const args of [["--json", "--out", out], ["--out", out], []]) {
    const r = rungates(["--app", c.app, "--runs", "1", ...args]);
    assert.equal(r.code, 0, r.out + r.err);
    const texts = [r.out, r.err, ...(args.includes("--out") ? [fs.readFileSync(out, "utf8")] : [])];
    for (const s of texts) {
      assert.ok(!s.includes(val), "full value printed");
      assert.ok(!s.includes(GH + F1) && !s.includes(F1) && !s.includes(F2), "half of the value printed");
      assert.ok(!s.includes(c.app) && !s.includes(c.base) && !s.includes(tmp), "absolute path printed");
    }
    if (!args.includes("--json")) {
      const lines = r.out.split("\n").filter(Boolean);
      assert.deepEqual(lines.map((l) => l.split(" | ")[0]), ["typecheck", "tests", "web-load", "expo-go", "privacy-secrets", "privacy-deps", "privacy-licences", "phone-proof"]);
      for (const l of lines) assert.match(l, /^[a-z-]+ \| (pass|fail|pending)$/, `plain line changed: ${l}`);
      assert.ok(lines.includes("privacy-secrets | fail"));
      assert.ok(!r.out.includes("leak.ts") && !r.out.includes("github-token"), "plain output must not carry the list");
    }
  }
});

test("HARD-21 a clean app still says `privacy-secrets | pass` with no list", () => {
  const g = secretsOf(srcApp("src/ok.ts", "export const a = 1;\n").app);
  assert.equal(g.status, "pass");
  assert.doesNotMatch(g.detail, /\(.*\)$/);
});
