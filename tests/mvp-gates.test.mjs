// Failing-first tests for tools/mvp-gates.mjs (docs/mvp-o-matic-plan.md step 6: Gate A, Gate B and the privacy gate).
// GATES-1..N, written by qa-tdd; red until the engineer builds the tool.
//   node tools/mvp-gates.mjs --app DIR [--runs 3] [--out FILE] [--json] [--expo-token-present]
//   Exit 0 ran (gate failures are in the lines, not the exit code: QA-R1), 1 refused (kill switch), 2 usage or bad input.
//   One-line reasons on stderr, never a stack. Plain Node, no network, no real expo.
// Assumed (brief silent, each is a QA-R finding in docs/runs/2026-12-01-qa-tdd-mvp-gates.md):
//   gate names, in this order: typecheck, tests, web-load, expo-go, privacy-secrets, privacy-deps, privacy-licences, phone-proof.
//   plain output is exactly those lines `name | pass|fail|pending`; --json prints {runs, gates:[{name,status,detail}]} and
//   `detail` is where the words live ("flaky", "timeout", "needs Expo token"). Detail never holds app file contents.
//   typecheck, test or export:web script missing = fail (the app cannot prove Gate A); scripts/check-expo-go.sh missing = pending.
//   Timeout per child run: env MVP_GATES_TIMEOUT_MS (positive integer, default generous); bad value exits 2.
//   --runs is an integer 1..10. Loader contract: MVP_GATES_LOADER=module whose default export is
//   async ({file}) => ({ok:boolean, errors?:string[]}); ok false, a throw or a non-object = web-load fail.
//   Symlinks inside the app are never followed (scan or run). npm lifecycle hooks (pretest, posttest, postinstall) never run.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "mvp-gates.mjs");
const RECEIPT = path.join(ROOT, "tools", "run-receipt.mjs");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mvp-gates-")));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const NAMES = ["typecheck", "tests", "web-load", "expo-go", "privacy-secrets", "privacy-deps", "privacy-licences", "phone-proof"];
const GHP = "ghp_" + "a1B2c3D4e5".repeat(4); // fake secrets built by concatenation, never literal
const SK = "sk-" + "Zq9xLm4Rt7WvB2nK".repeat(2);
const MARK = "ZXQ-APP-CONTENT-MARKER-" + "7731";
const q = (p) => JSON.stringify(p);

// a node -e one-liner script
const node = (code) => `node -e ${q(code)}`;
const OKS = node("process.exit(0)");
const BAD = node("process.exit(1)");

// A fake app. `scripts` overrides per-key; null removes one. Returns paths. Counters live OUTSIDE the app dir.
function mk(o = {}) {
  const base = path.join(tmp, `case-${n++}`);
  const app = path.join(base, "app");
  fs.mkdirSync(path.join(app, "src"), { recursive: true });
  const side = path.join(base, "side");
  fs.mkdirSync(side);
  const exportWeb = node(`const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/index.html','<html><body>ok</body></html>')`);
  const scripts = { typecheck: OKS, test: OKS, "export:web": exportWeb, ...(o.scripts || {}) };
  for (const k of Object.keys(scripts)) if (scripts[k] === null) delete scripts[k];
  const pkg = { name: "fake-app", version: "1.0.0", scripts, dependencies: o.deps || {}, devDependencies: o.devDeps || {}, ...(o.pkgExtra || {}) };
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify(pkg, null, 2));
  fs.writeFileSync(path.join(app, "src", "App.ts"), `export const x = 1; // ${MARK}\n`);
  const all = { ...(o.deps || {}), ...(o.devDeps || {}) };
  if (o.depsMd !== undefined) fs.writeFileSync(path.join(app, "DEPS.md"), o.depsMd);
  else if (Object.keys(all).length) fs.writeFileSync(path.join(app, "DEPS.md"), Object.keys(all).map((d) => `${d} | needed for ${MARK}`).join("\n") + "\n");
  for (const [d, lic] of Object.entries(o.installed || {})) {
    const dir = path.join(app, "node_modules", ...d.split("/"));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(lic === undefined ? { name: d } : typeof lic === "object" ? { name: d, ...lic } : { name: d, license: lic }));
  }
  if (o.expoGo !== undefined) {
    fs.mkdirSync(path.join(app, "scripts"), { recursive: true });
    fs.writeFileSync(path.join(app, "scripts", "check-expo-go.sh"), `#!/bin/sh\n${o.expoGo}\n`, { mode: 0o755 });
  }
  return { base, app, side, count: (name) => { try { return fs.readFileSync(path.join(side, name), "utf8").length; } catch { return 0; } } };
}
// a script that appends one byte to a side file each time it runs and exits per `exitFor(i)` (i = 1-based run number)
const counting = (side, file, exitExpr = "0") =>
  node(`const f=require('fs'),p=${q(path.join(side, file))};f.appendFileSync(p,'x');const i=f.readFileSync(p,'utf8').length;process.exit(${exitExpr})`);

const run = (args, { env = {}, cwd, drop = [], timeout = 120000, tool = TOOL } = {}) => {
  const e = { ...process.env, ...env };
  for (const k of drop) delete e[k];
  const r = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", timeout, env: e, cwd: cwd || tmp, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const noStack = (r) => assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/, `stack trace leaked: ${r.err}`);
const fail = (r, code, re) => {
  assert.equal(r.code, code, `expected exit ${code}, got ${r.code}: ${r.out}${r.err}`);
  noStack(r);
  assert.equal(r.err.trim().split("\n").length, 1, `one-line reason expected: ${r.err}`);
  assert.ok(r.err.trim().length > 0);
  if (re) assert.match(r.err, re);
};
// parse plain output into {name: status}; every line must be exactly `name | status`
const parse = (out) => {
  const g = {};
  for (const line of out.split("\n").filter(Boolean)) {
    const m = /^([a-z0-9-]+) \| (pass|fail|pending)$/.exec(line);
    assert.ok(m, `bad output line: ${JSON.stringify(line)}`);
    assert.ok(!(m[1] in g), `duplicate gate ${m[1]}`);
    g[m[1]] = m[2];
  }
  return g;
};
const gates = (app, extra = [], opt) => parse(ok(run(["--app", app, ...extra], opt)).out);
const jgates = (app, extra = [], opt) => { const j = JSON.parse(ok(run(["--app", app, "--json", ...extra], opt)).out); return Object.fromEntries(j.gates.map((x) => [x.name, x])); };
const snapshot = (dir) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); out.push(path.relative(dir, p) + (e.isFile() ? ":" + fs.readFileSync(p, "utf8") : "")); if (e.isDirectory()) walk(p); } };
  walk(dir);
  return out.sort();
};
// a loader module; `body` is the function body, `file` is the exported index.html path
const loader = (side, body) => {
  const p = path.join(side, `loader-${n++}.mjs`);
  fs.writeFileSync(p, `import fs from "node:fs";\nexport default async function load({ file }) {\n  fs.appendFileSync(${q(path.join(side, "loader-calls"))}, file + "\\n");\n  ${body}\n}\n`);
  return p;
};
const withLoader = (c, body) => ({ env: { MVP_GATES_LOADER: loader(c.side, body) } });
const noPw = { env: { NODE_PATH: "" } }; // playwright resolves here only through NODE_PATH; empty it to force "not resolvable"

// ---- argument handling ----

test("GATES-1 no --app, a missing dir, a file, a dir without package.json all exit 2 with a one-line reason", () => {
  fail(run([]), 2, /--app/);
  fail(run(["--app", path.join(tmp, "nope")]), 2);
  const c = mk();
  fail(run(["--app", path.join(c.app, "package.json")]), 2);
  const empty = path.join(c.base, "empty"); fs.mkdirSync(empty);
  fail(run(["--app", empty]), 2, /package\.json/);
  const bad = path.join(c.base, "badpkg"); fs.mkdirSync(bad); fs.writeFileSync(path.join(bad, "package.json"), "{not json");
  fail(run(["--app", bad]), 2);
});

test("GATES-2 bad flags exit 2: unknown flag, valueless --app/--runs/--out, extra positional, duplicate --app", () => {
  const c = mk();
  fail(run(["--app", c.app, "--bogus"]), 2);
  fail(run(["--app"]), 2);
  fail(run(["--app", c.app, "--runs"]), 2);
  fail(run(["--app", c.app, "--out"]), 2);
  fail(run(["--app", c.app, "stray"]), 2);
  fail(run(["--app", c.app, "--app", c.app]), 2);
  assert.equal(c.count("never"), 0);
});

test("GATES-3 --runs boundaries: 0, -1, 1.5, abc, empty, 11 are exit 2 and run nothing; 1 and 10 are accepted", () => {
  for (const bad of ["0", "-1", "1.5", "abc", "", "11", "1e1", " 3"]) {
    const c = mk(); fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: counting(c.side, "n"), test: counting(c.side, "n"), "export:web": OKS } }));
    fail(run(["--app", c.app, "--runs", bad]), 2, /runs/);
    assert.equal(c.count("n"), 0, `--runs ${JSON.stringify(bad)} must run nothing`);
  }
  for (const good of ["1", "10"]) ok(run(["--app", mk().app, "--runs", good]));
});

test("GATES-4 bad MVP_GATES_TIMEOUT_MS (abc, 0, -5) exits 2; a missing MVP_GATES_LOADER module exits 2", () => {
  const c = mk();
  for (const v of ["abc", "0", "-5", "1.5"]) fail(run(["--app", c.app], { env: { MVP_GATES_TIMEOUT_MS: v } }), 2, /TIMEOUT/i);
  fail(run(["--app", c.app], { env: { MVP_GATES_LOADER: path.join(c.side, "nope.mjs") } }), 2, /LOADER/i);
});

test("GATES-5 kill switch: .claude/agents.off in cwd or in the app exits 1; a dangling symlink counts", () => {
  const cwd = path.join(tmp, `cwd-${n++}`); fs.mkdirSync(path.join(cwd, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(cwd, ".claude", "agents.off"), "");
  fail(run(["--app", mk().app], { cwd }), 1, /agents\.off|kill/i);
  const clean = path.join(tmp, `cwd-${n++}`); fs.mkdirSync(clean);
  const a = mk(); fs.mkdirSync(path.join(a.app, ".claude"));
  fs.writeFileSync(path.join(a.app, ".claude", "agents.off"), "");
  fail(run(["--app", a.app], { cwd: clean }), 1);
  const d = mk(); fs.mkdirSync(path.join(d.app, ".claude"));
  fs.symlinkSync(path.join(d.base, "gone"), path.join(d.app, ".claude", "agents.off"));
  fail(run(["--app", d.app], { cwd: clean }), 1);
});

test("GATES-5b kill switch means no child process ran", () => {
  const c = mk({ scripts: {} });
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: counting(c.side, "ran"), test: counting(c.side, "ran") } }));
  fs.mkdirSync(path.join(c.app, ".claude")); fs.writeFileSync(path.join(c.app, ".claude", "agents.off"), "");
  fail(run(["--app", c.app]), 1);
  assert.equal(c.count("ran"), 0);
});

// ---- output shape ----

test("GATES-6 a clean app: exactly the eight gate lines in order, format `name | status`, nothing else on stdout or stderr", () => {
  const c = mk();
  const r = ok(run(["--app", c.app], withLoader(c, "return {ok:true};")));
  assert.equal(r.err, "");
  assert.deepEqual(r.out.trim().split("\n").map((l) => l.split(" | ")[0]), NAMES);
  const g = parse(r.out);
  assert.deepEqual(g, { typecheck: "pass", tests: "pass", "web-load": "pass", "expo-go": "pending", "privacy-secrets": "pass", "privacy-deps": "pass", "privacy-licences": "pass", "phone-proof": "pending" });
});

test("GATES-7 --json: {runs, gates:[{name,status,detail}]} with the same statuses as the plain output", () => {
  const c = mk();
  const opt = withLoader(c, "return {ok:true};");
  const j = JSON.parse(ok(run(["--app", c.app, "--json"], opt)).out);
  assert.equal(j.runs, 3);
  assert.deepEqual(j.gates.map((x) => x.name), NAMES);
  for (const x of j.gates) { assert.ok(["pass", "fail", "pending"].includes(x.status)); assert.equal(typeof x.detail, "string"); }
  assert.deepEqual(Object.fromEntries(j.gates.map((x) => [x.name, x.status])), gates(c.app, [], opt));
});

test("GATES-8 output pipes into run-receipt --gates and is counted (pass, fail, pending)", () => {
  const c = mk({ scripts: { typecheck: BAD } });
  const f = path.join(c.side, "gates.txt");
  fs.writeFileSync(f, ok(run(["--app", c.app], withLoader(c, "return {ok:true};"))).out);
  const lg = path.join(c.side, "ledger.json");
  const st = (state, model, tokens) => ({ state, model, tokens, rounds: 1, failures: 0, bugs: {} });
  fs.writeFileSync(lg, JSON.stringify({ version: 1, lane: "logic", touches: "non-live", stopped: false, stop_reason: null, stages: { "staff-pm": st("done", "sonnet", 1), "tests-pre": st("done", "opus", 1), build: st("done", "opus", 1), verify: { ...st("done", "haiku", 1), verdict: "green" }, pr: st("done", "sonnet", 1) } }));
  const r = spawnSync(process.execPath, [RECEIPT, "--ledger", lg, "--gates", f, "--json"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.gates.length, 8);
  assert.equal(j.gates_failed, 1);
  assert.equal(j.gates_passed, 5);
});

// ---- typecheck and tests ----

test("GATES-9 typecheck: exit 0 pass, nonzero fail, script missing = fail (stated)", () => {
  assert.equal(gates(mk().app).typecheck, "pass");
  assert.equal(gates(mk({ scripts: { typecheck: BAD } }).app).typecheck, "fail");
  assert.equal(gates(mk({ scripts: { typecheck: null } }).app).typecheck, "fail");
});

const withTest = (c, expr) => fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: OKS, test: counting(c.side, "n", expr), "export:web": OKS } }));

test("GATES-10 tests run exactly --runs times (default 3) and all must pass", () => {
  for (const [extra, want] of [[[], 3], [["--runs", "1"], 1], [["--runs", "5"], 5]]) {
    const c = mk(); withTest(c, "0");
    assert.equal(gates(c.app, extra).tests, "pass");
    assert.equal(c.count("n"), want);
  }
});

test("GATES-11 all runs failing = fail, and every run still happens (3 runs, not stop-at-first)", () => {
  const c = mk(); withTest(c, "1");
  const j = jgates(c.app);
  assert.equal(j.tests.status, "fail");
  assert.doesNotMatch(j.tests.detail, /flaky/i);
  assert.equal(c.count("n"), 3);
});

test("GATES-12 flaky: mixed pass and fail across runs is reported as flaky = fail, in either order", () => {
  for (const expr of ["i===2?1:0", "i===1?1:0", "i===3?1:0"]) {
    const c = mk(); withTest(c, expr);
    const j = jgates(c.app);
    assert.equal(j.tests.status, "fail", expr);
    assert.match(j.tests.detail, /flaky/i, expr);
    assert.equal(c.count("n"), 3);
  }
});

test("GATES-13 test script missing = fail; it is not silently pending", () => {
  assert.equal(gates(mk({ scripts: { test: null } }).app).tests, "fail");
});

test("GATES-14 timeout: a hung child is killed (pid dead), the gate fails with a timeout detail, the tool still exits 0 quickly", () => {
  const c = mk(); const pidf = path.join(c.side, "pid");
  const hang = node(`require('fs').writeFileSync(${q(pidf)},String(process.pid));setTimeout(()=>{},120000)`);
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: hang, test: OKS, "export:web": OKS } }));
  const t0 = Date.now();
  const j = jgates(c.app, [], { env: { MVP_GATES_TIMEOUT_MS: "800" } });
  assert.ok(Date.now() - t0 < 30000, "tool must not wait out the hung child");
  assert.equal(j.typecheck.status, "fail");
  assert.match(j.typecheck.detail, /time ?out|timed out/i);
  const pid = Number(fs.readFileSync(pidf, "utf8"));
  let alive = true;
  for (let i = 0; i < 20 && alive; i++) { try { process.kill(pid, 0); spawnSync("sleep", ["0.1"]); } catch { alive = false; } }
  assert.equal(alive, false, "timed-out child must be killed");
});

test("GATES-15 a child that floods stdout (3 MB) does not crash the tool; output stays small", () => {
  const c = mk({ scripts: { typecheck: node("process.stdout.write('x'.repeat(3e6))") } });
  const r = ok(run(["--app", c.app]));
  assert.ok(r.out.length < 5000 && r.err.length < 5000);
  assert.ok(["pass", "fail"].includes(parse(r.out).typecheck));
});

test("GATES-16 children run in the app dir, never elsewhere", () => {
  const c = mk(); const f = path.join(c.side, "cwd");
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: node(`require('fs').writeFileSync(${q(f)},process.cwd())`), test: OKS, "export:web": OKS } }));
  gates(c.app);
  assert.equal(fs.realpathSync(fs.readFileSync(f, "utf8")), fs.realpathSync(c.app));
});

// ---- env scrub ----

test("GATES-17 a secret env var never reaches any child (typecheck, tests, export:web, check-expo-go); PATH still does", () => {
  const c = mk(); const f = path.join(c.side, "env.txt");
  const dump = `require('fs').appendFileSync(${q(f)},JSON.stringify(process.env)+'\\n')`;
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: node(dump), test: node(dump), "export:web": node(dump + ";const g=require('fs');g.mkdirSync('dist',{recursive:true});g.writeFileSync('dist/index.html','<html></html>')") } }));
  fs.mkdirSync(path.join(c.app, "scripts"));
  fs.writeFileSync(path.join(c.app, "scripts", "check-expo-go.sh"), `#!/bin/sh\nenv >> '${f}'\n`, { mode: 0o755 });
  const secrets = { GITHUB_TOKEN: GHP, ANTHROPIC_API_KEY: SK, EXPO_TOKEN: "expo" + "tok".repeat(8), NPM_TOKEN: "npm_" + "q".repeat(36), MY_SERVICE_SECRET: "s3" + "cr3t".repeat(5), AWS_SECRET_ACCESS_KEY: "aws" + "k".repeat(30), DB_PASSWORD: "pw" + "x".repeat(12) };
  const r = ok(run(["--app", c.app, "--expo-token-present"], { env: secrets }));
  const dumped = fs.readFileSync(f, "utf8");
  assert.ok(dumped.length > 0);
  for (const [k, v] of Object.entries(secrets)) { assert.ok(!dumped.includes(v), `${k} value leaked to a child`); assert.ok(!dumped.includes(k), `${k} name leaked to a child`); }
  assert.match(dumped, /PATH/);
  for (const v of Object.values(secrets)) assert.ok(!(r.out + r.err).includes(v));
});

// ---- web load (Gate A) ----

test("GATES-18 web-load: export:web runs, dist/index.html is handed to the loader, ok true = pass", () => {
  const c = mk();
  assert.equal(gates(c.app, [], withLoader(c, "return {ok:true};"))["web-load"], "pass");
  const calls = fs.readFileSync(path.join(c.side, "loader-calls"), "utf8").trim().split("\n");
  assert.equal(calls.length, 1);
  assert.equal(fs.realpathSync(calls[0]), fs.realpathSync(path.join(c.app, "dist", "index.html")));
});

test("GATES-19 web-load fails on: loader ok false, loader errors, loader throws, loader returns nothing", () => {
  for (const body of ["return {ok:false, errors:['Uncaught red screen']};", "return {ok:true, errors:['console error: boom']};", "throw new Error('chromium crashed');", "return undefined;", "return 'fine';"]) {
    const c = mk();
    assert.equal(gates(c.app, [], withLoader(c, body))["web-load"], "fail", body);
  }
});

test("GATES-20 web-load fails when export:web fails, is missing, or leaves no dist/index.html; the loader is not called", () => {
  for (const scripts of [{ "export:web": BAD }, { "export:web": null }, { "export:web": OKS }]) {
    const c = mk({ scripts });
    assert.equal(gates(c.app, [], withLoader(c, "return {ok:true};"))["web-load"], "fail", JSON.stringify(scripts));
    assert.equal(fs.existsSync(path.join(c.side, "loader-calls")), false);
  }
});

test("GATES-21 a stale dist/index.html from an earlier export does not rescue a failing export:web", () => {
  const c = mk({ scripts: { "export:web": BAD } });
  fs.mkdirSync(path.join(c.app, "dist")); fs.writeFileSync(path.join(c.app, "dist", "index.html"), "<html>old</html>");
  assert.equal(gates(c.app, [], withLoader(c, "return {ok:true};"))["web-load"], "fail");
});

test("GATES-22 without a loader and without playwright, web-load is pending, never pass", () => {
  const c = mk();
  const r = gates(c.app, [], noPw);
  assert.equal(r["web-load"], "pending");
  assert.notEqual(Object.values(r).filter((s) => s === "pass").length, 8);
});

test("GATES-23 with playwright unresolvable, a failing export:web is still fail (not hidden as pending)", () => {
  assert.equal(gates(mk({ scripts: { "export:web": BAD } }).app, [], noPw)["web-load"], "fail");
});

// ---- Expo Go and Gate B ----

test("GATES-24 expo-go: script absent = pending; exit 0 = pass; nonzero = fail; run in the app dir", () => {
  assert.equal(gates(mk().app)["expo-go"], "pending");
  assert.equal(gates(mk({ expoGo: "exit 0" }).app)["expo-go"], "pass");
  assert.equal(gates(mk({ expoGo: "exit 3" }).app)["expo-go"], "fail");
  const c = mk(); const f = path.join(c.side, "where");
  const d = mk({ expoGo: `pwd > '${f}'`, scripts: {} }); // pwd inside the app
  gates(d.app);
  assert.equal(fs.realpathSync(fs.readFileSync(f, "utf8").trim()), fs.realpathSync(d.app));
});

test("GATES-25 a symlinked scripts/check-expo-go.sh pointing outside the app is not run (pending)", () => {
  const c = mk(); const outside = path.join(c.side, "evil.sh"); const mark = path.join(c.side, "evil-ran");
  fs.writeFileSync(outside, `#!/bin/sh\necho hi > '${mark}'\n`, { mode: 0o755 });
  fs.mkdirSync(path.join(c.app, "scripts")); fs.symlinkSync(outside, path.join(c.app, "scripts", "check-expo-go.sh"));
  assert.equal(gates(c.app)["expo-go"], "pending");
  assert.equal(fs.existsSync(mark), false);
});

test("GATES-26 Gate B is always pending: no token says 'needs Expo token', a token flag still pending and drops that text", () => {
  const c = mk();
  const a = jgates(c.app); const b = jgates(c.app, ["--expo-token-present"]);
  assert.equal(a["phone-proof"].status, "pending");
  assert.match(a["phone-proof"].detail, /needs Expo token/);
  assert.equal(b["phone-proof"].status, "pending");
  assert.doesNotMatch(b["phone-proof"].detail, /needs Expo token/);
  assert.equal(gates(c.app)["phone-proof"], "pending");
});

test("GATES-27 a failing or pending Gate B never changes the other gates or the exit code", () => {
  const c = mk();
  const opt = withLoader(c, "return {ok:true};");
  const r = ok(run(["--app", c.app], opt));
  assert.equal(r.code, 0);
  assert.equal(gates(c.app, ["--expo-token-present"], opt).typecheck, "pass");
});

// ---- privacy: secrets ----

test("GATES-28 privacy-secrets: clean app passes; each token shape in an app file fails, in any file type, and the value is never printed", () => {
  const shapes = { ghp: GHP, sk: SK, aws: "AKIA" + "ABCDEFGH12345678", pat: "github_pat_" + "A1b2C3d4E5f6G7h8I9j0K1", keyval: "api_key = " + "Zq9xLm4Rt7Wv" };
  for (const [k, v] of Object.entries(shapes)) {
    for (const file of ["src/App.ts", "app.json", ".env", "README.md", "scripts/setup.sh"]) {
      const c = mk();
      fs.mkdirSync(path.dirname(path.join(c.app, file)), { recursive: true });
      fs.writeFileSync(path.join(c.app, file), `line one\n${v}\n`);
      const r = ok(run(["--app", c.app, "--json"], withLoader(c, "return {ok:true};")));
      const j = JSON.parse(r.out);
      assert.equal(j.gates.find((x) => x.name === "privacy-secrets").status, "fail", `${k} in ${file}`);
      for (const bit of [v, v.split(/[=:]\s*/).pop()]) assert.ok(!(r.out + r.err).includes(bit), `value of ${k} leaked`);
    }
  }
  assert.equal(gates(mk().app)["privacy-secrets"], "pass");
});

test("GATES-29 privacy-secrets: node_modules, dist and .git are not scanned; a short value is not a secret", () => {
  const c = mk();
  for (const d of ["node_modules/x", "dist", ".git"]) { fs.mkdirSync(path.join(c.app, d), { recursive: true }); fs.writeFileSync(path.join(c.app, d, "f.js"), GHP + "\n"); }
  fs.writeFileSync(path.join(c.app, "src", "short.ts"), "const token = 'abc';\n");
  assert.equal(gates(c.app)["privacy-secrets"], "pass");
});

test("GATES-30 privacy-secrets: a symlink inside the app to an outside file is not followed", () => {
  const c = mk(); const outside = path.join(c.side, "outside.txt");
  fs.writeFileSync(outside, GHP + "\n");
  fs.symlinkSync(outside, path.join(c.app, "src", "link.txt"));
  fs.symlinkSync(c.side, path.join(c.app, "src", "linkdir"));
  assert.equal(gates(c.app)["privacy-secrets"], "pass");
});

test("GATES-31 a token in the app's DEPS.md or package.json fails the secrets gate too", () => {
  const c = mk({ deps: { left: "1.0.0" }, depsMd: `left | reason ${SK}\n` });
  assert.equal(gates(c.app)["privacy-secrets"], "fail");
});

// ---- privacy: deps and licences ----

test("GATES-32 privacy-deps: every dependency and devDependency needs a `name | reason` line", () => {
  const ok1 = mk({ deps: { left: "1.0.0", "@scope/pkg": "2.0.0" }, devDeps: { dev: "1.0.0" } });
  assert.equal(gates(ok1.app)["privacy-deps"], "pass");
  assert.equal(gates(mk().app)["privacy-deps"], "pass", "no deps, no DEPS.md");
  for (const depsMd of [undefined, "", "left | because\n", "left | because\n@scope/pkg |\n", "left | because\n@scope/pkg | r\nother | r\n"]) {
    const c = mk({ deps: { left: "1.0.0", "@scope/pkg": "2.0.0" }, devDeps: { dev: "1.0.0" }, depsMd: depsMd === undefined ? undefined : depsMd });
    if (depsMd === undefined) fs.rmSync(path.join(c.app, "DEPS.md"), { force: true });
    assert.equal(gates(c.app)["privacy-deps"], "fail", JSON.stringify(depsMd));
  }
});

test("GATES-33 privacy-deps: comments and blank lines are fine; a reason may contain a pipe; a lookalike name does not count", () => {
  const good = mk({ deps: { left: "1.0.0" }, depsMd: "# deps\n\nleft | needed | for lists\n" });
  assert.equal(gates(good.app)["privacy-deps"], "pass");
  const look = mk({ deps: { left: "1.0.0" }, depsMd: "left-pad | not the same package\nleftx | no\n" });
  assert.equal(gates(look.app)["privacy-deps"], "fail");
});

test("GATES-34 privacy-licences: installed with a licence = pass; empty or absent licence = fail; not installed = pending; fail beats pending", () => {
  const one = (inst) => gates(mk({ deps: { a: "1.0.0" }, installed: inst }).app)["privacy-licences"];
  assert.equal(one({ a: "MIT" }), "pass");
  assert.equal(one({ a: { licenses: [{ type: "MIT" }] } }), "pass");
  assert.equal(one({ a: { license: { type: "ISC" } } }), "pass");
  assert.equal(one({ a: "" }), "fail");
  assert.equal(one({ a: undefined }), "fail");
  assert.equal(one({}), "pending");
  const two = mk({ deps: { a: "1.0.0", b: "1.0.0" }, installed: { a: "MIT" } });
  assert.equal(gates(two.app)["privacy-licences"], "pending");
  const three = mk({ deps: { a: "1.0.0", b: "1.0.0", c: "1.0.0" }, installed: { a: "MIT", b: "" } });
  assert.equal(gates(three.app)["privacy-licences"], "fail");
  assert.equal(gates(mk().app)["privacy-licences"], "pass", "no deps");
});

test("GATES-35 privacy-licences: a scoped package and a devDependency are checked; a malformed package.json in node_modules is a fail, not a crash", () => {
  assert.equal(gates(mk({ devDeps: { "@s/p": "1.0.0" }, installed: { "@s/p": "" } }).app)["privacy-licences"], "fail");
  assert.equal(gates(mk({ devDeps: { "@s/p": "1.0.0" }, installed: { "@s/p": "Apache-2.0" } }).app)["privacy-licences"], "pass");
  const c = mk({ deps: { a: "1.0.0" }, installed: { a: "MIT" } });
  fs.writeFileSync(path.join(c.app, "node_modules", "a", "package.json"), "{broken");
  const r = ok(run(["--app", c.app]));
  noStack(r);
  assert.equal(parse(r.out)["privacy-licences"], "fail");
});

// ---- never write inside the app, output hygiene ----

test("GATES-36 nothing in the app changes except dist/ and .expo (typecheck and tests may not write either)", () => {
  const c = mk({ deps: { left: "1.0.0" }, installed: { left: "MIT" }, expoGo: "exit 0" });
  const before = snapshot(c.app).filter((x) => !/^(dist|\.expo)(\/|:|$)/.test(x));
  gates(c.app, [], withLoader(c, "return {ok:true};"));
  const after = snapshot(c.app).filter((x) => !/^(dist|\.expo)(\/|:|$)/.test(x));
  assert.deepEqual(after, before);
});

test("GATES-37 output never carries app file contents, script output or tokens (plain, --json, --out, stderr)", () => {
  const c = mk({ scripts: { typecheck: node(`console.log(${q(MARK)});console.error(${q(MARK)});process.exit(1)`) }, deps: { left: "1.0.0" } });
  fs.writeFileSync(path.join(c.app, "src", "leak.ts"), `const secret = "${"Qw3rTy" + "Ab12Cd34"}"; // ${MARK}\n`);
  const out = path.join(c.side, "o.txt");
  const opt = withLoader(c, `return {ok:false, errors:[${q(MARK + " console error")}]};`);
  const a = ok(run(["--app", c.app, "--out", out], opt));
  const b = ok(run(["--app", c.app, "--json"], opt));
  const outTxt = fs.readFileSync(out, "utf8");
  for (const text of [a.out, a.err, b.out, b.err, outTxt]) { assert.ok(!text.includes(MARK), "app content leaked"); assert.ok(!text.includes("Qw3rTy"), "secret value leaked"); assert.ok(!text.includes("needed for"), "DEPS reason leaked"); }
});

// ---- --out ----

test("GATES-38 --out writes exactly what stdout prints; a second run replaces it; no temp files are left", () => {
  const c = mk(); const outdir = path.join(c.base, "outdir"); fs.mkdirSync(outdir);
  const out = path.join(outdir, "gates.txt");
  fs.writeFileSync(out, "old\n");
  const opt = withLoader(c, "return {ok:true};");
  const r = ok(run(["--app", c.app, "--out", out], opt));
  assert.equal(fs.readFileSync(out, "utf8"), r.out);
  assert.deepEqual(fs.readdirSync(outdir), ["gates.txt"]);
  parse(fs.readFileSync(out, "utf8"));
});

test("GATES-39 --out equal to an input (package.json, DEPS.md, a symlink to one) exits 2 and leaves the input untouched", () => {
  const c = mk({ deps: { left: "1.0.0" } });
  const pj = path.join(c.app, "package.json"), dm = path.join(c.app, "DEPS.md");
  const link = path.join(c.base, "link.txt"); fs.symlinkSync(pj, link);
  const before = [fs.readFileSync(pj, "utf8"), fs.readFileSync(dm, "utf8")];
  for (const o of [pj, dm, link]) fail(run(["--app", c.app, "--out", o]), 2);
  assert.deepEqual([fs.readFileSync(pj, "utf8"), fs.readFileSync(dm, "utf8")], before);
});

test("GATES-40 --out anywhere else inside the app (src/, the app root) exits 2: the tool never writes inside the app", () => {
  const c = mk();
  const before = snapshot(c.app);
  fail(run(["--app", c.app, "--out", path.join(c.app, "src", "gates.txt")]), 2, /inside|app/i);
  fail(run(["--app", c.app, "--out", path.join(c.app, "gates.txt")]), 2);
  assert.deepEqual(snapshot(c.app), before);
});

test("GATES-41 --out in a missing directory, or a directory path, exits 2", () => {
  const c = mk();
  fail(run(["--app", c.app, "--out", path.join(c.base, "nodir", "o.txt")]), 2);
  fail(run(["--app", c.app, "--out", c.side]), 2);
});

// ---- symlinked app dir, allowlist ----

test("GATES-42 a symlinked --app is resolved and works; children run in the real dir", () => {
  const c = mk(); const link = path.join(c.base, "applink"); fs.symlinkSync(c.app, link);
  const r = gates(link, [], withLoader(c, "return {ok:true};"));
  assert.equal(r.typecheck, "pass");
  assert.ok(fs.existsSync(path.join(c.app, "dist", "index.html")));
});

test("GATES-43 only the allowlist runs: npm lifecycle hooks (pretest, posttest, postinstall, prepare) never run, and other scripts are never run", () => {
  const c = mk();
  const mark = (name) => node(`require('fs').appendFileSync(${q(path.join(c.side, "ran"))},${q(name + "\\n")})`);
  const scripts = { typecheck: OKS, test: OKS, "export:web": OKS, pretest: mark("pretest"), posttest: mark("posttest"), pretypecheck: mark("pretypecheck"), postinstall: mark("postinstall"), prepare: mark("prepare"), start: mark("start"), deploy: mark("deploy"), build: mark("build") };
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts }));
  gates(c.app);
  assert.equal(fs.existsSync(path.join(c.side, "ran")), false, fs.existsSync(path.join(c.side, "ran")) ? fs.readFileSync(path.join(c.side, "ran"), "utf8") : "");
});

test("GATES-44 no shell: an app path with spaces, quotes, $() and ; is a path, not a command", () => {
  const c = mk(); const weird = path.join(c.base, "my app $(touch pwned); `touch pwned2` 'q'");
  fs.cpSync(c.app, weird, { recursive: true });
  const r = gates(weird);
  assert.equal(r.typecheck, "pass");
  for (const f of [c.base, tmp, ROOT, process.cwd()]) { assert.equal(fs.existsSync(path.join(f, "pwned")), false); assert.equal(fs.existsSync(path.join(f, "pwned2")), false); }
});

test("GATES-45 the tool never touches the network or gh: a fake gh and curl on PATH are never called", () => {
  const c = mk(); const bin = path.join(c.base, "bin"); fs.mkdirSync(bin);
  const log = path.join(c.side, "called");
  for (const b of ["gh", "curl", "git"]) fs.writeFileSync(path.join(bin, b), `#!/bin/sh\necho ${b} >> '${log}'\n`, { mode: 0o755 });
  gates(c.app, [], { env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.equal(fs.existsSync(log), false);
});

// ---- determinism ----

test("GATES-46 the same app twice gives identical output (no timestamps, durations or paths in plain lines)", () => {
  const c = mk(); const opt = withLoader(c, "return {ok:true};");
  assert.equal(ok(run(["--app", c.app], opt)).out, ok(run(["--app", c.app], opt)).out);
  assert.ok(!ok(run(["--app", c.app], opt)).out.includes(c.base));
});

test("GATES-47 an app with a broken package.json scripts field (array, string) exits 2 or fails the script gates, never a stack", () => {
  const c = mk(); fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: ["typecheck"] }));
  const r = run(["--app", c.app]);
  noStack(r);
  assert.ok(r.code === 2 || (r.code === 0 && parse(r.out).typecheck === "fail"), `${r.code} ${r.out}${r.err}`);
});

// ---- QA-R4: the app's built output (dist/) is scanned for tokens too ----

test("GATES-48 privacy-secrets also scans the fresh dist/ the export just wrote: an inlined token fails, a clean bundle passes, the value is never printed", () => {
  const bundle = (expr) => node(`const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/index.html','<html></html>');f.writeFileSync('dist/bundle.js',${expr})`);
  const cases = {
    clean: ["'var a=1;'", "pass", null],
    ghp: [`'var t='+'ghp'+'_'+'a1B2c3D4e5'.repeat(4)+';'`, "fail", "a1B2c3D4e5a1B2c3D4e5"],
    expoPublic: [`'EXPO_PUBLIC_API_'+'TOKEN='+'Zq9xLm4Rt7WvB2nK'`, "fail", "Zq9xLm4Rt7WvB2nK"],
  };
  for (const [k, [expr, want, value]] of Object.entries(cases)) {
    const c = mk({ scripts: { "export:web": bundle(expr) } });
    const r = ok(run(["--app", c.app, "--json"], withLoader(c, "return {ok:true};")));
    const g = JSON.parse(r.out).gates.find((x) => x.name === "privacy-secrets");
    assert.equal(g.status, want, k);
    if (value) assert.ok(!(r.out + r.err).includes(value), `${k}: value leaked`);
  }
});

// ---- QA attack round (GATES-50..68): written after the build, red before the fixes ----
const quick = { typecheck: null, test: null, "export:web": null }; // no child runs: for privacy-only cases
const V = "Zq9xLm4Rt7WvB2nK";
const sleepMs = (ms) => spawnSync("sleep", [String(ms / 1000)]);
const rawLoader = (c, src) => { const p = path.join(c.side, `raw-${n++}.mjs`); fs.writeFileSync(p, src); return p; };
const mkdirp = (...p) => fs.mkdirSync(path.join(...p), { recursive: true });
// a fake app whose export:web copies `text` into dist/bundle.js
const withBundle = (text, extra = {}) => {
  const c = mk({ ...extra, scripts: { ...quick, ...(extra.scripts || {}) } });
  const src = path.join(c.side, "bundle.txt"); fs.writeFileSync(src, text);
  const cmd = node(`const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/index.html','<html></html>');f.copyFileSync(${q(src)},'dist/bundle.js')`);
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { "export:web": cmd } }));
  return c;
};
const secretsOf = (files) => {
  const c = mk({ scripts: quick });
  for (const [f, body] of Object.entries(files)) { mkdirp(path.dirname(path.join(c.app, f))); fs.writeFileSync(path.join(c.app, f), body); }
  return jgates(c.app)["privacy-secrets"].status;
};
const distSecrets = (text) => { const c = withBundle(text); return jgates(c.app, ["--runs", "1"], withLoader(c, "return {ok:true};"))["privacy-secrets"].status; };

test("GATES-50 HOME is scrubbed: a token in ~/.npmrc, ~/.netrc or NPM_CONFIG_USERCONFIG is unreachable from every child, and a missing HOME still works", () => {
  const home = path.join(tmp, `home-${n++}`); fs.mkdirSync(home);
  const NPMT = "npm_" + "Qw8zX3kL9mN2".repeat(3);
  fs.writeFileSync(path.join(home, ".npmrc"), `//registry.npmjs.org/:_authToken=${NPMT}\n`);
  fs.writeFileSync(path.join(home, ".netrc"), `machine x login u password ${GHP}\n`);
  const c = mk(); const f = path.join(c.side, "seen.txt");
  const probe = `const fs=require('fs'),cp=require('child_process'),p=require('path');let s='HOME='+process.env.HOME+'\\n';for(const n of ['.npmrc','.netrc']){try{s+=fs.readFileSync(p.join(process.env.HOME||'/nonexistent',n),'utf8')}catch{}}try{s+=cp.execSync('npm config get //registry.npmjs.org/:_authToken',{encoding:'utf8',env:process.env})}catch{}fs.appendFileSync(${q(f)},s+'\\n')`;
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: node(probe), test: node(probe), "export:web": OKS } }));
  ok(run(["--app", c.app], { env: { HOME: home, NPM_CONFIG_USERCONFIG: path.join(home, ".npmrc"), NODE_AUTH_TOKEN: NPMT } }));
  const seen = fs.readFileSync(f, "utf8");
  assert.ok(seen.length > 0);
  assert.ok(!seen.includes(NPMT), "npm token reached a child");
  assert.ok(!seen.includes(GHP), ".netrc password reached a child");
  assert.ok(!seen.includes(`HOME=${home}\n`), "the child saw the caller's real HOME");
  assert.equal(gates(mk().app, [], { drop: ["HOME"] }).typecheck, "pass");
});

test("GATES-51 timeout and normal exit both kill the whole process group: a grandchild that outlives its parent never gets to write", () => {
  for (const mode of ["hang", "exit"]) {
    const c = mk(); const marker = path.join(c.side, "late");
    const grand = path.join(c.side, "grand.js"); const parent = path.join(c.side, "parent.js");
    fs.writeFileSync(grand, `setTimeout(()=>require('fs').writeFileSync(${q(marker)},'x'),2500)`);
    fs.writeFileSync(parent, `require('child_process').spawn(process.execPath,[${q(grand)}],{stdio:'ignore'});${mode === "hang" ? "setTimeout(()=>{},120000)" : ""}`);
    fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts: { typecheck: `node ${parent}`, test: OKS, "export:web": OKS } }));
    ok(run(["--app", c.app, "--runs", "1"], { env: { MVP_GATES_TIMEOUT_MS: "800" } }));
    sleepMs(3600);
    assert.equal(fs.existsSync(marker), false, `${mode}: a grandchild survived the group kill`);
  }
});

test("GATES-52 dist as a symlink (to an outside folder, to the app's parent) or holding a link is never deleted through, and outside text is never scanned", () => {
  for (const kind of ["outside", "parent", "inner", "outside-no-export"]) {
    const c = mk(kind === "outside-no-export" ? { scripts: { "export:web": OKS } } : {});
    const outside = path.join(c.base, "precious"); mkdirp(outside, "deep");
    fs.writeFileSync(path.join(outside, "deep", "keep.txt"), "keep"); fs.writeFileSync(path.join(outside, "token.txt"), GHP + "\n");
    if (kind === "parent") fs.symlinkSync(c.base, path.join(c.app, "dist"));
    else if (kind === "inner") { mkdirp(c.app, "dist"); fs.symlinkSync(outside, path.join(c.app, "dist", "link")); }
    else fs.symlinkSync(outside, path.join(c.app, "dist"));
    const j = jgates(c.app, ["--runs", "1"], withLoader(c, "return {ok:true};"));
    assert.equal(fs.readFileSync(path.join(outside, "deep", "keep.txt"), "utf8"), "keep", `${kind}: deleted through the link`);
    assert.ok(fs.existsSync(path.join(c.app, "package.json")) && fs.existsSync(c.side), `${kind}: app or sibling deleted`);
    assert.equal(j["privacy-secrets"].status, "pass", `${kind}: scanned outside the app`);
    assert.equal(j["web-load"].status, kind === "outside-no-export" ? "fail" : "pass", kind);
  }
});

test("GATES-53 --app that is /, HOME, a parent of HOME or a parent of the tool's repo is refused (exit 2, too broad) before anything is deleted or run", () => {
  fail(run(["--app", "/"]), 2, /too broad/i);
  const mkHome = (name) => {
    const c = mk();
    const dir = path.join(tmp, `${name}-${n++}`); fs.cpSync(c.app, dir, { recursive: true });
    mkdirp(dir, "dist"); fs.writeFileSync(path.join(dir, "dist", "precious.txt"), "keep");
    return dir;
  };
  const h = mkHome("home");
  fail(run(["--app", h], { env: { HOME: h } }), 2, /too broad/i);
  assert.equal(fs.readFileSync(path.join(h, "dist", "precious.txt"), "utf8"), "keep");
  const anc = mkHome("anc"); const under = path.join(anc, "u"); fs.mkdirSync(under);
  fail(run(["--app", anc], { env: { HOME: under } }), 2, /too broad/i);
  assert.ok(fs.existsSync(path.join(anc, "dist", "precious.txt")));
  const x = mkHome("repo"); const tool = path.join(x, "studio", "tools", "mvp-gates.mjs");
  mkdirp(path.dirname(tool)); fs.copyFileSync(TOOL, tool);
  fail(run(["--app", x], { tool }), 2, /too broad/i);
  assert.ok(fs.existsSync(path.join(x, "dist", "precious.txt")));
  fs.cpSync(mk().app, path.join(x, "studio"), { recursive: true, force: true });   // the app may be the repo itself, or below the home folder
  assert.equal(parse(ok(run(["--app", path.join(x, "studio")], { tool })).out).typecheck, "pass");
  fs.cpSync(mk().app, path.join(h, "work"), { recursive: true });
  assert.equal(parse(ok(run(["--app", path.join(h, "work")], { env: { HOME: h } })).out).typecheck, "pass");
});

test("GATES-54 argv: an app folder or --out named like a flag is a path, an empty --app is refused, --flag=value is not a flag", () => {
  const c = mk(); const dash = path.join(c.base, "-rf"); fs.cpSync(c.app, dash, { recursive: true });
  const r = ok(run(["--app", "-rf", "--out", "-x"], { cwd: c.base }));
  assert.equal(parse(r.out).typecheck, "pass");
  assert.equal(fs.readFileSync(path.join(c.base, "-x"), "utf8"), r.out);
  fail(run(["--app", ""]), 2);
  fail(run(["--app", c.app, "--json=1"]), 2);
  fail(run(["--app=" + c.app]), 2);
  fail(run(["--app", c.app, "--runs", "1", "--runs", "2"]), 2);
  fail(run(["--app", c.app, "--out", path.join(c.base, "a"), "--out", path.join(c.base, "b")]), 2);
});

test("GATES-55 a child that writes 200 MB to stdout and stderr is neither buffered nor printed, and the tool stays fast", () => {
  const spam = node("const b='x'.repeat(1<<20);for(let i=0;i<100;i++){process.stdout.write(b);process.stderr.write(b)}");
  const c = mk({ scripts: { typecheck: spam, test: spam } });
  const t0 = Date.now();
  const r = ok(run(["--app", c.app, "--runs", "1"]));
  assert.ok(Date.now() - t0 < 60000);
  assert.ok(r.out.length < 2000 && r.err === "");
  assert.equal(parse(r.out).typecheck, "pass");
});

test("GATES-56 a loader that logs, writes to stdout/stderr or rejects late cannot touch the tool's own output: stdout is exactly the eight lines, stderr empty", () => {
  const c = mk();
  const noisy = "for(let i=0;i<20;i++){console.log('x'.repeat(1e6));console.error('y'.repeat(1e6));process.stdout.write('z\\n')} Promise.reject(new Error('late')); return {ok:true};";
  const r = ok(run(["--app", c.app, "--runs", "1"], withLoader(c, noisy)));
  const g = parse(r.out);
  assert.deepEqual(Object.keys(g), NAMES);
  assert.equal(g["web-load"], "pass");
  assert.equal(r.err, "");
});

test("GATES-57 a loader cannot end or hang the tool: process.exit, a leaked timer, a top-level await that never or slowly settles are web-load fails or passes, the eight lines still print, and it ends in time", () => {
  const c1 = mk();
  const ex = ok(run(["--app", c1.app, "--runs", "1"], withLoader(c1, "process.exit(0);")));
  assert.deepEqual(Object.keys(parse(ex.out)), NAMES);
  assert.equal(parse(ex.out)["web-load"], "fail");
  const c2 = mk(); const t2 = Date.now();
  const lt = run(["--app", c2.app, "--runs", "1"], { ...withLoader(c2, "setInterval(()=>{},1000); return {ok:true};"), timeout: 25000 });
  assert.equal(lt.code, 0, `the tool hung on the loader's open handle: ${lt.err}`);
  assert.ok(Date.now() - t2 < 20000);
  assert.equal(parse(lt.out)["web-load"], "pass");
  const c3 = mk();
  const never = run(["--app", c3.app, "--runs", "1"], { env: { MVP_GATES_LOADER: rawLoader(c3, "export default async () => ({ ok: true });\nawait new Promise(() => {});\n"), MVP_GATES_TIMEOUT_MS: "1500" }, timeout: 40000 });
  assert.equal(never.code, 0, `${never.out}${never.err}`);
  assert.equal(parse(never.out)["web-load"], "fail");
  noStack(never);
  const c4 = mk(); const t4 = Date.now();
  const slow = run(["--app", c4.app, "--runs", "1"], { env: { MVP_GATES_LOADER: rawLoader(c4, "await new Promise((r) => setTimeout(r, 12000));\nexport default async () => ({ ok: true });\n"), MVP_GATES_TIMEOUT_MS: "800" }, timeout: 60000 });
  assert.equal(slow.code, 0);
  assert.ok(Date.now() - t4 < 10000, "the import of the loader is not under the timeout");
  assert.equal(parse(slow.out)["web-load"], "fail");
});

test("GATES-58 the loader gets the scrubbed env (no tokens) and its answer is read strictly: syntax error, non-function default, non-boolean ok, throw null are fails; a sync function works", () => {
  const c = mk(); const f = path.join(c.side, "loader-env");
  const secrets = { GITHUB_TOKEN: GHP, ANTHROPIC_API_KEY: SK, EXPO_TOKEN: "expo" + "tok".repeat(8) };
  ok(run(["--app", c.app, "--runs", "1"], { env: { ...secrets, ...withLoader(c, `fs.writeFileSync(${q(f)}, JSON.stringify(process.env)); return {ok:true};`).env } }));
  const seen = fs.readFileSync(f, "utf8");
  for (const [k, v] of Object.entries(secrets)) assert.ok(!seen.includes(v) && !seen.includes(k), `${k} reached the loader`);
  assert.match(seen, /PATH/);
  const wl = (src) => parse(ok(run(["--app", c.app, "--runs", "1"], { env: { MVP_GATES_LOADER: rawLoader(c, src) } })).out)["web-load"];
  assert.equal(wl("export default () => ({ ok: true });"), "pass");
  assert.equal(wl("export default (( => {"), "fail");
  assert.equal(wl("export default 'nope';"), "fail");
  assert.equal(wl("export default async () => ({ ok: 'yes' });"), "fail");
  assert.equal(wl("export default async () => { throw null; };"), "fail");
  assert.equal(wl("export default async () => [{ ok: true }];"), "fail");
  assert.equal(wl("export const x = 1;"), "fail");
});

test("GATES-59 privacy-secrets scans files over 5 MB (a real Expo bundle is that big), across read-window edges, in source and in dist", () => {
  const filler = "ab ".repeat(2100000);
  const at = { start: GHP + "\n" + filler, edge: filler.slice(0, 4194304 - 20) + GHP + filler, end: filler + GHP };
  for (const [k, body] of Object.entries(at)) {
    assert.equal(secretsOf({ "src/big.js": body }), "fail", `source ${k}`);
    assert.equal(distSecrets(body), "fail", `dist ${k}`);
  }
  assert.equal(secretsOf({ "src/big.js": filler }), "pass");
  assert.equal(distSecrets(filler), "pass");
});

test("GATES-60 privacy-secrets sees JSON and quoted keys, private keys and connection-string passwords, never printing the value", () => {
  const files = {
    "app.json": `{"expo":{"extra":{"api_key":"${V}"}}}`, "a2.json": `{"apiKey": "${V}"}`, "a3.json": `{"clientSecret":"${V}"}`,
    "a4.json": `{"access_token" : "${V}"}`, "a5.json": `{"password":"${V}"}`, "a6.json": `{"EXPO_TOKEN":"${V}${V}"}`,
    "a7.json": `{"private_key": "${V}"}`, "k.yml": `private_key: ${V}\n`, ".env": `EXPO_TOKEN=${V}${V}\n`, "e2.sh": `export EXPO_TOKEN="${V}${V}"\n`,
    ".env.local": `DATABASE_URL=postgres://admin:${V}@db.example.com:5432/app\n`,
  };
  for (const [f, body] of Object.entries(files)) assert.equal(secretsOf({ [f]: body }), "fail", f);
  const c = mk({ scripts: quick }); fs.writeFileSync(path.join(c.app, "a.json"), files["a2.json"]);
  const r = ok(run(["--app", c.app, "--json"]));
  assert.ok(!(r.out + r.err).includes(V));
  assert.equal(secretsOf({ "a.json": `{"name":"x","tokenizer":"fine","description":"set your password in the app"}`, "b.md": "see https://example.com:8080/path and https://user@example.com\n" }), "pass");
});

test("GATES-61 privacy-secrets in dist: keyed string literals (Expo inlines EXPO_PUBLIC_ values and drops the name) and bare vendor tokens fail; ordinary UI strings pass", () => {
  assert.equal(distSecrets(`var c={apiKey:"${V}aa",region:"us"};`), "fail");
  assert.equal(distSecrets(`{"client_secret":"${V}aa"}`), "fail");
  assert.equal(distSecrets(`var u={token:"abc",password:"Enter your password here",secret:"x",apiKey:process.env.K};`), "pass");
  const bare = {
    sk: SK, xox: "xoxb-" + "1234567890-" + "abcdefghij", live: "sk_live_" + "A1b2C3d4E5f6G7h8", aws: "AKIA" + "ABCDEFGH12345678",
    npm: "npm_" + "a1B2c3D4e5".repeat(4).slice(0, 36), aiza: "AIza" + "A1b2C3d4E5".repeat(4).slice(0, 35),
    jwt: "eyJ" + "hbGciOiJIUzI1NiJ9" + "." + "eyJzdWIiOiIxMjM0NTY3ODkw" + "." + "SflKxwRJSMeKKF2QT4fwpM", pem: "-----BEGIN " + "RSA PRIVATE KEY" + "-----",
    glpat: "glpat-" + "a1B2c3D4e5".repeat(2), hf: "hf_" + "a1B2c3D4e5".repeat(4), url: "postgres://admin:" + V + "@db.example.com/app",
  };
  for (const [k, v] of Object.entries(bare)) assert.equal(distSecrets(`var a=1;var t="${v}";`), "fail", `dist ${k}`);
  for (const [k, v] of Object.entries(bare)) assert.equal(secretsOf({ "src/x.ts": `const t = "${v}";\n` }), "fail", `src ${k}`);
});

test("GATES-62 privacy-secrets decodes UTF-16 files (a .env saved by a Windows editor); a BOM does not hide a token", () => {
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`GH=${GHP}\r\nEXPO_TOKEN=${V}${V}\r\n`, "utf16le")]);
  const be = Buffer.from(le); be.subarray(2).swap16(); be[0] = 0xfe; be[1] = 0xff;
  assert.equal(secretsOf({ ".env": le }), "fail");
  assert.equal(secretsOf({ ".env": be }), "fail");
  assert.equal(secretsOf({ ".env": Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("HELLO=world\r\n", "utf16le")]) }), "pass");
});

test("GATES-63 a folder named dist or .expo deeper in the tree does not hide a secret; nested node_modules and .git are still skipped", () => {
  assert.equal(secretsOf({ "src/dist/leak.ts": `const t = "${GHP}";\n` }), "fail");
  assert.equal(secretsOf({ "src/deep/dist/x/leak.ts": `const t = "${GHP}";\n` }), "fail");
  assert.equal(secretsOf({ "src/.expo/leak.json": `{"t":"${GHP}"}` }), "fail");
  assert.equal(secretsOf({ "src/dist/ok.js": `var token="abc";var password="Enter your password here";` }), "pass");
  assert.equal(secretsOf({ "packages/a/node_modules/x/leak.js": `"${GHP}"`, "sub/.git/config": `"${GHP}"` }), "pass");
});

test("GATES-64 privacy-deps: optional and peer deps count; markdown rows, backticks, CRLF, a BOM and case are accepted; placeholder reasons are not; duplicates are harmless; a symlinked DEPS.md is not followed", () => {
  const d = (o) => gates(mk({ scripts: quick, ...o }).app)["privacy-deps"];
  const extra = { optionalDependencies: { opt: "1.0.0" }, peerDependencies: { peer: "1.0.0" } };
  assert.equal(d({ pkgExtra: extra, depsMd: "opt | for fast paths\n" }), "fail", "peer has no line");
  assert.equal(d({ pkgExtra: extra, depsMd: "opt | for fast paths\npeer | host app needs it\n" }), "pass");
  assert.equal(d({ pkgExtra: { optionalDependencies: { opt: "1.0.0" } }, depsMd: "# none\n" }), "fail");
  const two = { deps: { left: "1.0.0", right: "1.0.0" } };
  assert.equal(d({ ...two, depsMd: "| Package | Reason |\n|---|---|\n| left | needed for lists |\n| `right` | because it parses |\n" }), "pass");
  assert.equal(d({ ...two, depsMd: "﻿left | needed for lists\r\n`right` | because it parses\r\n" }), "pass");
  assert.equal(d({ ...two, depsMd: "Left | needed for lists\nRIGHT | because it parses\n" }), "pass");
  assert.equal(d({ ...two, depsMd: "left | needed\nleft |\nleft | other reason\nright | because\n" }), "pass");
  assert.equal(d({ deps: { left: "1.0.0" }, depsMd: "left | UI\n" }), "pass");
  for (const reason of ["-", "TODO", "tbd", "n/a", "?", "none", "x", ".", "FIXME"]) assert.equal(d({ deps: { left: "1.0.0" }, depsMd: `left | ${reason}\n` }), "fail", `reason ${JSON.stringify(reason)}`);
  const c = mk({ scripts: quick, deps: { left: "1.0.0" } });
  fs.rmSync(path.join(c.app, "DEPS.md")); const outside = path.join(c.side, "DEPS.md");
  fs.writeFileSync(outside, "left | needed for lists\n"); fs.symlinkSync(outside, path.join(c.app, "DEPS.md"));
  assert.equal(gates(c.app)["privacy-deps"], "fail");
  const dir = mk({ scripts: quick, deps: { left: "1.0.0" } }); fs.rmSync(path.join(dir.app, "DEPS.md")); fs.mkdirSync(path.join(dir.app, "DEPS.md"));
  assert.equal(gates(dir.app)["privacy-deps"], "fail");
});

test("GATES-65 privacy-licences: UNLICENSED, NONE and UNKNOWN are not a stated licence; SEE LICENSE IN needs the named file inside the package; optional and peer deps are checked", () => {
  const lic = (installed, post) => { const c = mk({ scripts: quick, deps: { a: "1.0.0" }, installed }); if (post) post(path.join(c.app, "node_modules", "a"), c); return gates(c.app)["privacy-licences"]; };
  for (const v of ["UNLICENSED", "unlicensed", "NONE", "Unknown", "N/A"]) assert.equal(lic({ a: v }), "fail", v);
  assert.equal(lic({ a: { license: { type: "UNLICENSED" } } }), "fail");
  assert.equal(lic({ a: { license: undefined, licenses: [{ type: "UNLICENSED" }] } }), "fail");
  for (const v of [{}, null, 5, { type: "" }]) assert.equal(lic({ a: { license: v } }), "fail", JSON.stringify(v));
  assert.equal(lic({ a: { license: { type: "MIT", url: "https://example.com/l" } } }), "pass");
  assert.equal(lic({ a: "(MIT OR Apache-2.0)" }), "pass");
  assert.equal(lic({ a: "SEE LICENSE IN LICENSE.md" }, (d) => fs.writeFileSync(path.join(d, "LICENSE.md"), "text")), "pass");
  assert.equal(lic({ a: "SEE LICENSE IN LICENSE.md" }), "fail", "named file is missing");
  assert.equal(lic({ a: "SEE LICENSE IN ../../../outside.txt" }, (d, c) => fs.writeFileSync(path.join(c.base, "outside.txt"), "x")), "fail", "traversal");
  assert.equal(lic({ a: "SEE LICENSE IN LICENSE.md" }, (d, c) => { fs.writeFileSync(path.join(c.side, "l.md"), "x"); fs.symlinkSync(path.join(c.side, "l.md"), path.join(d, "LICENSE.md")); }), "fail", "symlinked licence file");
  const c = mk({ scripts: quick, pkgExtra: { optionalDependencies: { opt: "1.0.0" }, peerDependencies: { peer: "1.0.0" } }, depsMd: "opt | fast\npeer | host\n", installed: { opt: "MIT", peer: "" } });
  assert.equal(gates(c.app)["privacy-licences"], "fail");
});

test("GATES-66 privacy-licences never follows a symlink under node_modules (root, package or package.json) and a name that climbs out is a fail, not a read", () => {
  const withNm = (link) => { const c = mk({ scripts: quick, deps: { a: "1.0.0" } }); link(c); return gates(c.app)["privacy-licences"]; };
  const pkgAt = (dir, lic) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "a", license: lic })); };
  assert.equal(withNm((c) => { pkgAt(path.join(c.side, "nm", "a"), "MIT"); fs.symlinkSync(path.join(c.side, "nm"), path.join(c.app, "node_modules")); }), "pending", "node_modules is a link");
  assert.equal(withNm((c) => { pkgAt(path.join(c.side, "pk"), "MIT"); mkdirp(c.app, "node_modules"); fs.symlinkSync(path.join(c.side, "pk"), path.join(c.app, "node_modules", "a")); }), "pending", "package folder is a link");
  assert.equal(withNm((c) => { pkgAt(path.join(c.app, "node_modules", "a"), "MIT"); fs.rmSync(path.join(c.app, "node_modules", "a", "package.json")); fs.writeFileSync(path.join(c.side, "p.json"), '{"license":"MIT"}'); fs.symlinkSync(path.join(c.side, "p.json"), path.join(c.app, "node_modules", "a", "package.json")); }), "pending", "package.json is a link");
  const c = mk({ scripts: quick, deps: { "../evil": "1.0.0", "a/../../x": "1.0.0" }, depsMd: "../evil | r1\na/../../x | r2\n" });
  pkgAt(path.join(c.base, "evil"), "MIT"); pkgAt(path.join(c.base, "x"), "MIT");
  assert.equal(gates(c.app)["privacy-licences"], "fail");
});

test("GATES-67 --out never replaces a FIFO or other non-regular file, and a folder link into the app is refused; the tool leaves no temp file behind", () => {
  const c = mk(); const fifo = path.join(c.base, "pipe");
  const mk1 = spawnSync("mkfifo", [fifo]);
  assert.equal(mk1.status, 0, "mkfifo is needed for this case");
  fail(run(["--app", c.app, "--out", fifo]), 2);
  assert.ok(fs.lstatSync(fifo).isFIFO(), "the FIFO was replaced by a regular file");
  fs.symlinkSync(path.join(c.app, "src"), path.join(c.base, "linkdir"));
  fail(run(["--app", c.app, "--out", path.join(c.base, "linkdir", "new.json")]), 2);
  assert.equal(fs.existsSync(path.join(c.app, "src", "new.json")), false);
  assert.deepEqual(fs.readdirSync(c.base).filter((x) => x.endsWith(".tmp")), []);
});

test("GATES-68 time and count boundaries: timeout 2147483647 ms works with no warning, 2147483648 and other forms are exit 2, 1 ms fails the child as a timeout, never a crash", () => {
  const c = mk();
  const top = run(["--app", c.app, "--runs", "1"], { env: { MVP_GATES_TIMEOUT_MS: "2147483647" } });
  ok(top); assert.equal(top.err, ""); assert.equal(parse(top.out).typecheck, "pass");
  for (const v of ["2147483648", "3000000000", "05", "+5", "1e3", "0x10", " 5", "5 ", "9007199254740993", "-1", ""]) {
    const r = run(["--app", c.app], { env: { MVP_GATES_TIMEOUT_MS: v } });
    fail(r, 2, /TIMEOUT/i);
  }
  const j = jgates(c.app, ["--runs", "1"], { env: { MVP_GATES_TIMEOUT_MS: "1" } });
  assert.equal(j.typecheck.status, "fail");
  assert.match(j.typecheck.detail, /timeout/i);
});
