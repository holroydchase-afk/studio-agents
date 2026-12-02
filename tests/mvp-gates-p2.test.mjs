// Failing-first tests for docs/product/SPEC-GATES-P2.md, GP2-1..9: the three open P2s from the gates privacy review
// (studio-agents PR 215) in the unattended-run threat model (docs/mvp-top-bar-plan.md 5d, docs/architecture/MVP-O-MATIC.md 4).
//   (a) GP2-1       pid reuse: re-check that a pid still belongs to the run before signalling it
//   (b) GP2-2..6    dist swap race: serve a verified copy, report and re-verify the hash
//   (c) GP2-7..9    token canary: a canary secret in the parent env reaches no child or grandchild
// Written by qa-tdd. Red-only: these are expected to fail until the engineer builds them. Fake secrets are built at runtime.
//
// Seams pinned where the spec is silent (each is a QA-R in the spec's "Pinned decisions"):
//   - GP2-1 reuses the HARD-11 seam: MVP_GATES_PROC=<dir> replaces /proc for the sweep. A pid-reuse race is simulated by an
//     environ that carries the run token on the first read only (a FIFO fed by a writer process).
//   - GP2-4 pins the dist tree hash: sha256 over, for each regular file under dist/ sorted by relative posix path,
//     `<rel>\0<sha256 hex of the file>\n`; the web-load pass detail ends `(dist sha256 <64 hex>)`.
//   - The copy lives under the tool's temp dir (TMPDIR) and is removed on every exit path.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATES = path.join(ROOT, "tools", "mvp-gates.mjs");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mvp-gp2-")));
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
const hasProc = fs.existsSync("/proc/self/environ");
let pwResolvable = false;
try { createRequire(GATES).resolve("playwright"); pwResolvable = true; } catch { /* not resolvable */ }
const IS_CI = process.env.CI === "true";
const needPw = (t) => { if (!pwResolvable) { assert.ok(!IS_CI, "CI=true but playwright is not resolvable"); t.skip("skip: playwright not resolvable"); return false; } return true; };

const PAGE = "<html><body>gp2 original page</body></html>";
const JS = "console.log('asset');\n";
function mk(o = {}) {
  const base = path.join(tmp, `case-${n++}`);
  const app = path.join(base, "app");
  fs.mkdirSync(path.join(app, "src"), { recursive: true });
  const side = path.join(base, "side");
  fs.mkdirSync(side);
  const tdir = path.join(base, "tmpdir");
  fs.mkdirSync(tdir);
  fs.writeFileSync(path.join(app, "page.html"), o.page ?? PAGE);
  fs.writeFileSync(path.join(app, "app.js"), JS);
  const exportWeb = node("const f=require('fs');f.mkdirSync('dist/assets',{recursive:true});f.copyFileSync('page.html','dist/index.html');f.copyFileSync('app.js','dist/assets/app.js')");
  const scripts = { typecheck: OKS, test: OKS, "export:web": exportWeb, ...(o.scripts || {}) };
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "stub", version: "1.0.0", scripts }));
  fs.writeFileSync(path.join(app, "src", "App.ts"), "export const x = 1;\n");
  return { base, app, side, tdir };
}
const gatesEnv = (env, drop = []) => { const e = { ...process.env, ...env }; for (const k of ["MVP_GATES_LOADER", ...drop]) delete e[k]; if (env.MVP_GATES_LOADER) e.MVP_GATES_LOADER = env.MVP_GATES_LOADER; return e; };
const rungates = (args, { env = {}, drop = [], timeout = 180000 } = {}) => {
  const r = spawnSync(process.execPath, [GATES, ...args], { encoding: "utf8", timeout, env: gatesEnv(env, drop), cwd: tmp, maxBuffer: 64 * 1024 * 1024 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const jg = (app, opt = {}, extra = []) => {
  const r = rungates(["--app", app, "--json", "--runs", "1", ...extra], opt);
  assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`);
  return Object.fromEntries(JSON.parse(r.out).gates.map((x) => [x.name, x]));
};
const loaderFile = (side, body) => {
  const p = path.join(side, `loader-${n++}.mjs`);
  fs.writeFileSync(p, `import fs from "node:fs";\nexport default async function load({ file, url }) {\n${body}\n}\n`);
  return p;
};
const gone = (pid) => {
  try { process.kill(pid, 0); } catch { return true; }
  try { return /^\d+ \(.*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return true; }
};
const sleepSync = (ms) => spawnSync("sleep", [String(ms / 1000)]);
const waitGone = (pid, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (gone(pid)) return true; sleepSync(50); } return gone(pid); };
const readPid = (f) => { try { return Number(fs.readFileSync(f, "utf8")); } catch { return NaN; } };
const walk = (dir, out = [], depth = 0) => {
  if (depth > 4) return out;
  let es; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of es) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out, depth + 1); else if (e.isFile()) out.push(p); }
  return out;
};
const treeHash = (dir) => {
  const rels = walk(dir).map((p) => path.relative(dir, p).split(path.sep).join("/")).sort();
  const h = crypto.createHash("sha256");
  for (const r of rels) h.update(`${r}\0${crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, r))).digest("hex")}\n`);
  return h.digest("hex");
};

// ---- (a) pid reuse ----
// Black-box simulation is impossible under the strict MVP_GATES_PROC seam (PS-R3: regular files only), so the sweep's reader is
// injected (sweep(token, read)). The sweep must read a candidate's environ again right before SIGKILL.
test("GP2-1 pid reuse: a pid whose environ carried the run token on the first read but not on the re-check (the pid was reused) is never signalled", { skip: !hasProc && "needs /proc (Linux)" }, async () => {
  const { sweep } = await import(GATES);
  const mkVictim = (name) => {
    const fakeProc = path.join(tmp, `fakeproc-${name}`);
    fs.mkdirSync(fakeProc);
    const v = spawn("sleep", ["300"], { detached: true, stdio: "ignore", env: { PATH: process.env.PATH } });
    v.unref();
    sleepers.add(v.pid);
    fs.mkdirSync(path.join(fakeProc, String(v.pid)));
    fs.writeFileSync(path.join(fakeProc, String(v.pid), "environ"), "x");
    return { fakeProc, pid: v.pid };
  };
  const run = (fakeProc, read) => {
    const old = process.env.MVP_GATES_PROC;
    process.env.MVP_GATES_PROC = fakeProc;
    try { sweep("tok", read); } finally { if (old === undefined) delete process.env.MVP_GATES_PROC; else process.env.MVP_GATES_PROC = old; }
  };
  const reused = mkVictim("reused");
  let calls = 0;
  run(reused.fakeProc, () => (++calls === 1 ? "PATH=/bin\0MVP_GATES_RUN=tok\0" : "PATH=/bin\0HOME=/nobody\0"));
  assert.ok(calls >= 2, `the sweep read the candidate's environ ${calls} time(s): it must re-read it right before signalling`);
  assert.equal(gone(reused.pid), false, "the sweep SIGKILLed a pid whose environ no longer carried the run token (pid reuse)");
  // control: a pid that still carries the token on both reads is killed
  const owned = mkVictim("owned");
  run(owned.fakeProc, () => "PATH=/bin\0MVP_GATES_RUN=tok\0");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(gone(owned.pid), true, "a pid that still carries the run token on both reads must be killed");
});

// ---- (b) dist swap race ----
// a loader that swaps dist/index.html in the app after the export, then asks the server for it and records what it was served
const swapLoader = (side) => loaderFile(side, [
  `fs.writeFileSync(file, "<html>SWAPPED</html>");`,
  `const body = await (await fetch(url)).text();`,
  `fs.writeFileSync(${q(path.join(side, "served.html"))}, body);`,
  "return { ok: true };",
].join("\n"));

test("GP2-2 the page served to the loader is a copy: swapping dist/index.html in the app after the export does not change what is served", () => {
  const c = mk();
  jg(c.app, { env: { MVP_GATES_LOADER: swapLoader(c.side) } });
  assert.equal(fs.readFileSync(path.join(c.side, "served.html"), "utf8"), PAGE, "the server read the live dist/ after it was swapped (it must serve a verified copy)");
});

test("GP2-3 a swap of dist/ between the export and the end of the load is detected: web-load fails and says dist changed, and privacy-secrets does not vouch for the swapped tree", () => {
  const c = mk();
  const j = jg(c.app, { env: { MVP_GATES_LOADER: swapLoader(c.side) } });
  assert.equal(j["web-load"].status, "fail");
  assert.match(j["web-load"].detail, /changed|swapp|hash|tamper/i, `web-load failed but not for the swap: ${j["web-load"].detail}`);
  assert.equal(j["privacy-secrets"].status, "fail", "the secrets scan passed a dist/ that is not the tree Gate A served");
  assert.match(j["privacy-secrets"].detail, /changed|swapp|hash|tamper/i);
});

test("GP2-4 on a clean run the web-load pass detail reports the sha256 of the exported tree, `(dist sha256 <64 hex>)`", () => {
  const c = mk();
  const ok = loaderFile(c.side, "return { ok: true };");
  const j = jg(c.app, { env: { MVP_GATES_LOADER: ok } });
  assert.equal(j["web-load"].status, "pass", j["web-load"].detail);
  const m = /dist sha256 ([0-9a-f]{64})\)/.exec(j["web-load"].detail);
  assert.ok(m, `no dist sha256 in the detail: ${j["web-load"].detail}`);
  assert.equal(m[1], treeHash(path.join(c.app, "dist")));
});

test("GP2-5 the served copy sits under the temp dir (not in the app), byte-identical to the export, and is gone when the run ends", () => {
  const c = mk();
  const probe = loaderFile(c.side, [
    "const root = process.env.TMPDIR;",
    "const hits = []; const w = (d, k) => { if (k > 4) return; let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const p = d + '/' + e.name; if (e.isDirectory()) w(p, k + 1); else if (e.name === 'index.html') hits.push(p); } };",
    "w(root, 0);",
    `fs.writeFileSync(${q(path.join(c.side, "copies.json"))}, JSON.stringify(hits.map((p) => ({ p, same: fs.readFileSync(p, "utf8") === ${q(PAGE)} }))));`,
    "return { ok: true };",
  ].join("\n"));
  jg(c.app, { env: { MVP_GATES_LOADER: probe, TMPDIR: c.tdir } });
  const copies = JSON.parse(fs.readFileSync(path.join(c.side, "copies.json"), "utf8"));
  assert.ok(copies.some((x) => x.same), `no byte-identical index.html copy under TMPDIR during the load (saw ${JSON.stringify(copies)})`);
  assert.deepEqual(walk(c.tdir), [], "the copy (or other scratch files) outlived the run");
});

test("GP2-6 the real playwright path serves the verified copy and still passes on a clean export", (t) => {
  if (!needPw(t)) return;
  const c = mk();
  const j = jg(c.app, {});
  assert.equal(j["web-load"].status, "pass", j["web-load"].detail);
  assert.match(j["web-load"].detail, /dist sha256 [0-9a-f]{64}\)/);
});

// ---- (c) token canary ----
const CANARY = S("canary-", crypto.randomBytes(9).toString("hex"), "-", "x".repeat(10));
const CANARY_ENV = Object.fromEntries(["GITHUB_TOKEN", "GH_TOKEN", "EXPO_TOKEN", "ANTHROPIC_API_KEY", "NPM_TOKEN", "GP2_CANARY"].map((k) => [k, `${k.toLowerCase()}-${CANARY}`]));
const dumpEnv = (side, name) => `require('fs').writeFileSync(${q(path.join(side, name))},JSON.stringify(process.env));`;

test("GP2-7 a canary secret set in the parent env reaches no gate child, no grandchild and no loader child, and appears in no output", () => {
  const c = mk();
  // one script per step: dumps its env, then runs a grandchild that dumps its own
  const step = (name, tail = "") => {
    const f = path.join(c.side, `${name}.js`);
    fs.writeFileSync(f, `const fs=require('fs'),cp=require('child_process');\nfs.writeFileSync(${q(path.join(c.side, name + ".json"))},JSON.stringify(process.env));\ncp.execFileSync(process.execPath,['-e',${q(dumpEnv(c.side, name + "-grand.json"))}]);\n${tail}`);
    return `node ${f}`;
  };
  const scripts = { typecheck: step("tc"), test: step("ts"), "export:web": step("ex", "fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/index.html','<html></html>');") };
  fs.writeFileSync(path.join(c.app, "package.json"), JSON.stringify({ name: "x", scripts }));
  const loader = loaderFile(c.side, [
    `fs.writeFileSync(${q(path.join(c.side, "loader.json"))}, JSON.stringify(process.env));`,
    `(await import("node:child_process")).execFileSync(process.execPath, ["-e", ${q(dumpEnv(c.side, "loader-grand.json"))}]);`,
    "return { ok: true };",
  ].join("\n"));
  const out = path.join(c.side, "o.json");
  const r = rungates(["--app", c.app, "--json", "--runs", "1", "--out", out], { env: { ...CANARY_ENV, MVP_GATES_LOADER: loader } });
  assert.equal(r.code, 0, r.out + r.err);
  for (const f of ["tc", "tc-grand", "ts", "ts-grand", "ex", "ex-grand", "loader", "loader-grand"]) {
    const p = path.join(c.side, f + ".json");
    assert.ok(fs.existsSync(p), `${f}.json was not written, so the probe proves nothing`);
    const env = JSON.parse(fs.readFileSync(p, "utf8"));
    assert.ok(env.PATH, `${f}.json is not an env dump`);
    assert.ok(!JSON.stringify(env).includes(CANARY), `the canary reached ${f}`);
  }
  for (const text of [r.out, r.err, fs.readFileSync(out, "utf8")]) assert.ok(!text.includes(CANARY), "the canary leaked into output");
});

test("GP2-8 the browser the real path launches (chromium and its helper processes) never carries the canary in its environment", { skip: !hasProc && "needs /proc (Linux)" }, async (t) => {
  if (!needPw(t)) return;
  const c = mk();
  const child = spawn(process.execPath, [GATES, "--app", c.app, "--json", "--runs", "1"], { env: gatesEnv(CANARY_ENV, ["MVP_GATES_LOADER"]), cwd: tmp, stdio: "ignore" });
  const done = new Promise((res) => child.on("close", res));
  let finished = false; done.then(() => { finished = true; });
  const seen = new Set(), leaked = [];
  while (!finished) {
    for (const d of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(d) || Number(d) === process.pid) continue;
      try {
        const cmd = fs.readFileSync(`/proc/${d}/cmdline`, "latin1");
        if (!/chrom|headless_shell/i.test(cmd) || /node|mvp-gates/.test(cmd.split("\0")[0])) continue;
        seen.add(d);
        if (fs.readFileSync(`/proc/${d}/environ`, "latin1").includes(CANARY)) leaked.push(cmd.split("\0")[0].slice(-40));
      } catch { /* gone or unreadable */ }
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  await done;
  assert.ok(seen.size > 0, "the probe never saw a chromium process, so it proves nothing");
  assert.deepEqual(leaked, [], "chromium was launched with the parent's environment: the canary reached a grandchild");
});

test("GP2-9 (manual) the group kill `process.kill(-child.pid)` after the child has exited cannot hit a reused process group", { skip: "manual: no black-box seam; engineer to state in the PR how the group kill is guarded (pgid re-check or kill before reaping)" }, () => {});

// ---- (d) scratch HOME for the loader and the browser (PS-R1), secrets scan of the verified copy (PS-R2) ----
// Decided by the coordinator (docs/reviews/2026-12-01-privacy-security-gates-p2.md). GP2-10 reverses the HARD-6 expectation that
// the loader child gets the real HOME and "unset stays unset": it now gets a fresh scratch HOME and an explicit PLAYWRIGHT_BROWSERS_PATH
// (the parent's value, or `<real HOME>/.cache/ms-playwright` when unset).
const REAL_HOME_PLANT = (c) => {
  const home = path.join(c.base, "realhome");
  fs.mkdirSync(path.join(home, ".config", "gh"), { recursive: true });
  fs.writeFileSync(path.join(home, ".config", "gh", "hosts.yml"), "canary: not-a-real-token\n");
  fs.writeFileSync(path.join(home, ".npmrc"), "//registry.example/:_authToken=not-a-real-token\n");
  return home;
};

test("GP2-10 the loader child runs with a scratch HOME (fresh, empty, mode 0700, not the real HOME, removed on exit): token files under the real HOME are unreadable", () => {
  const c = mk();
  const home = REAL_HOME_PLANT(c);
  const loader = loaderFile(c.side, [
    "const h = process.env.HOME; const st = h ? fs.statSync(h) : null;",
    "const rd = (p) => { try { fs.readFileSync(p); return true; } catch { return false; } };",
    `const real = ${q(home)};`,
    `fs.writeFileSync(${q(path.join(c.side, "home.json"))}, JSON.stringify({ home: h, mode: st && (st.mode & 0o777), entries: st ? fs.readdirSync(h) : null, ghReadable: rd(real + "/.config/gh/hosts.yml"), npmrcReadable: rd(real + "/.npmrc"), viaHome: rd(h + "/.npmrc") || rd(h + "/.config/gh/hosts.yml") }));`,
    "return { ok: true };",
  ].join("\n"));
  const j = jg(c.app, { env: { MVP_GATES_LOADER: loader, HOME: home, TMPDIR: c.tdir } });
  assert.equal(j["web-load"].status, "pass", j["web-load"].detail);
  const seen = JSON.parse(fs.readFileSync(path.join(c.side, "home.json"), "utf8"));
  assert.notEqual(seen.home, home, "the loader child got the real HOME");
  assert.ok(seen.home && path.resolve(seen.home).startsWith(c.tdir + path.sep), `the loader HOME is not a fresh dir under TMPDIR: ${seen.home}`);
  assert.equal(seen.mode, 0o700, "the scratch HOME is not mode 0700");
  assert.deepEqual(seen.entries, [], "the scratch HOME is not empty");
  assert.equal(seen.viaHome, false, "token files are reachable through the child's HOME");
  assert.equal(fs.existsSync(seen.home), false, "the scratch HOME outlived the run");
});

test("GP2-11 the loader child gets an explicit PLAYWRIGHT_BROWSERS_PATH: the parent's value when set, else <real HOME>/.cache/ms-playwright", () => {
  const probe = (c) => loaderFile(c.side, `fs.writeFileSync(${q(path.join(c.side, "pwb.txt"))}, String(process.env.PLAYWRIGHT_BROWSERS_PATH)); return { ok: true };`);
  const a = mk();
  const homeA = REAL_HOME_PLANT(a);
  const val = path.join(a.base, "some-browsers-dir");
  jg(a.app, { env: { MVP_GATES_LOADER: probe(a), HOME: homeA, PLAYWRIGHT_BROWSERS_PATH: val } });
  assert.equal(fs.readFileSync(path.join(a.side, "pwb.txt"), "utf8"), val);
  const b = mk();
  const homeB = REAL_HOME_PLANT(b);
  jg(b.app, { env: { MVP_GATES_LOADER: probe(b), HOME: homeB }, drop: ["PLAYWRIGHT_BROWSERS_PATH"] });
  assert.equal(fs.readFileSync(path.join(b.side, "pwb.txt"), "utf8"), path.join(homeB, ".cache", "ms-playwright"), "unset in the parent: the default cache path must be passed explicitly, since HOME is no longer the real one");
});

test("GP2-12 the real playwright path: chromium and its helpers run with a scratch HOME (never the real one) and an explicit PLAYWRIGHT_BROWSERS_PATH, and the page still loads", { skip: !hasProc && "needs /proc (Linux)" }, async (t) => {
  if (!needPw(t)) return;
  const c = mk();
  const home = REAL_HOME_PLANT(c);
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!browsers) { t.skip("skip: PLAYWRIGHT_BROWSERS_PATH is not set here, so a fake HOME would hide the browser"); return; }
  const out = path.join(c.side, "o.json");
  const child = spawn(process.execPath, [GATES, "--app", c.app, "--json", "--runs", "1", "--out", out], { env: gatesEnv({ HOME: home, PLAYWRIGHT_BROWSERS_PATH: browsers, TMPDIR: c.tdir }, ["MVP_GATES_LOADER"]), cwd: tmp, stdio: "ignore" });
  const done = new Promise((res) => child.on("close", res));
  let finished = false; done.then(() => { finished = true; });
  const seen = new Set(), bad = [], envs = [];
  while (!finished) {
    for (const d of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(d) || Number(d) === process.pid) continue;
      try {
        const cmd = fs.readFileSync(`/proc/${d}/cmdline`, "latin1");
        if (!/chrom|headless_shell/i.test(cmd) || /node|mvp-gates/.test(cmd.split("\0")[0])) continue;
        seen.add(d);
        const env = Object.fromEntries(fs.readFileSync(`/proc/${d}/environ`, "latin1").split("\0").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
        if (!Object.keys(env).length) continue; // zygote, renderer, gpu and utility helpers rewrite their environ area: empty, nothing to check
        envs.push(env);
        if (env.HOME === home) bad.push("HOME is the real HOME");
        if (env.HOME && env.PLAYWRIGHT_BROWSERS_PATH !== browsers) bad.push("PLAYWRIGHT_BROWSERS_PATH not explicit");
      } catch { /* gone or unreadable */ }
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  await done;
  assert.ok(seen.size > 0, "the probe never saw a chromium process, so it proves nothing");
  assert.ok(envs.some((e) => e.HOME), "no chromium process had a HOME to check");
  assert.deepEqual([...new Set(bad)], [], "chromium got the real HOME or no explicit browsers path");
  const g = Object.fromEntries(JSON.parse(fs.readFileSync(out, "utf8")).gates.map((x) => [x.name, x]));
  assert.equal(g["web-load"].status, "pass", `with a scratch HOME the browser must still be found: ${g["web-load"].detail}`);
});

// PS-R2. Pinned seam: the verified copy is kept until the secrets gate has scanned it, so it exists while expo-go runs (black-box,
// a swap during expo-go is otherwise already caught by the re-hash; the scan-after-hash gap is synchronous and cannot be raced).
const expoProbe = (c, body) => {
  fs.mkdirSync(path.join(c.app, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(c.app, "scripts", "check-expo-go.sh"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
};
const okLoader = (c) => loaderFile(c.side, "return { ok: true };");

test("GP2-13 the verified copy outlives web-load and is still there, byte-identical, while expo-go runs (the secrets gate scans it, not the live dist/); it is gone when the run ends", () => {
  const c = mk();
  expoProbe(c, `node -e ${q(`const fs=require('fs');const hits=[];const w=(d,k)=>{if(k>4)return;let es;try{es=fs.readdirSync(d,{withFileTypes:true})}catch{return}for(const e of es){const p=d+'/'+e.name;if(e.isDirectory())w(p,k+1);else if(e.name==='index.html')hits.push(fs.readFileSync(p,'utf8')===${q(PAGE)})}};w(process.env.TMPDIR||'/tmp',0);fs.writeFileSync(${q(path.join(c.side, "expo-copies.json"))},JSON.stringify(hits))`)}`);
  const j = jg(c.app, { env: { MVP_GATES_LOADER: okLoader(c), TMPDIR: c.tdir } });
  assert.equal(j["web-load"].status, "pass", j["web-load"].detail);
  assert.equal(j["expo-go"].status, "pass", j["expo-go"].detail);
  assert.equal(j["privacy-secrets"].status, "pass", j["privacy-secrets"].detail);
  const copies = JSON.parse(fs.readFileSync(path.join(c.side, "expo-copies.json"), "utf8"));
  assert.ok(copies.includes(true), `no byte-identical index.html copy under TMPDIR while expo-go ran (saw ${JSON.stringify(copies)}): the secrets gate has no verified copy to scan`);
  assert.deepEqual(walk(c.tdir), [], "the copy (or other scratch files) outlived the run");
});

test("GP2-14 (characterization, already green) an export holding a token-shaped string that expo-go then rewrites out of the live dist/ is not vouched for: privacy-secrets fails and the token never reaches the output", () => {
  const leak = [S("glpat", "-"), "A1b2C3d4E5f6G7h8I9j0"].map((x) => q(x)).join("+");
  const c = mk({ scripts: { "export:web": node(`const f=require('fs');f.mkdirSync('dist/assets',{recursive:true});f.copyFileSync('page.html','dist/index.html');f.writeFileSync('dist/assets/leak.js','var a="'+${leak}+'";\\n')`) } });
  expoProbe(c, "printf 'var a=1;\\n' > dist/assets/leak.js");
  const r = rungates(["--app", c.app, "--json", "--runs", "1"], { env: { MVP_GATES_LOADER: okLoader(c) } });
  assert.equal(r.code, 0, r.out + r.err);
  const g = Object.fromEntries(JSON.parse(r.out).gates.map((x) => [x.name, x]));
  assert.equal(g["privacy-secrets"].status, "fail", "a tree that held a token-shaped string during web-load was vouched for after a swap");
  assert.ok(!(r.out + r.err).includes("A1b2C3d4E5f6G7h8I9j0"), "the token text reached the output");
});
