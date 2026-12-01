// Failing-first tests for the web-load gate serving dist/ over loopback HTTP (finding from the create-app thread):
// an Expo web export uses absolute /_expo/static/... paths, so file:// 404s. Tests WLH-1..14.
// Written by qa-tdd. Needs playwright for the real-path tests (WLH-1..3), same skip/CI rule as HARD-4.
// Pinned where the design is silent: refused means an HTTP 4xx (not a dropped connection, not 2xx);
// non-GET/HEAD methods get 4xx or 501; the tool closes the server before it exits, also when the loader hangs or throws.
// WLH-3 (other origin aborted) already holds today (file:// pages abort every http request); it is a regression guard, not red.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATES = path.join(ROOT, "tools", "mvp-gates.mjs");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mvp-wlh-")));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const q = (s) => JSON.stringify(s);
const OKS = `node -e ${q("process.exit(0)")}`;

let pwResolvable = false;
try { createRequire(GATES).resolve("playwright"); pwResolvable = true; } catch { /* not resolvable */ }
const needPw = (t) => { if (!pwResolvable) { console.log("skip: playwright not resolvable"); t.skip("skip: playwright not resolvable"); return false; } return true; };

// an app whose export:web runs `exportJs` (node source, cwd = app) to build dist/
function mkApp(exportJs) {
  const base = path.join(tmp, `case-${n++}`);
  const app = path.join(base, "app");
  const side = path.join(base, "side");
  fs.mkdirSync(path.join(app, "src"), { recursive: true });
  fs.mkdirSync(side);
  fs.writeFileSync(path.join(app, "secret.txt"), "TOPSECRET-MARKER outside dist\n");
  fs.writeFileSync(path.join(app, "export.cjs"), exportJs);
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "stub", version: "1.0.0", scripts: { typecheck: OKS, test: OKS, "export:web": "node export.cjs" } }));
  fs.writeFileSync(path.join(app, "src", "App.ts"), "export const x = 1;\n");
  return { base, app, side };
}
const run = (args, env = {}, timeout = 120000) => {
  const e = { ...process.env, ...env };
  if (!env.MVP_GATES_LOADER) delete e.MVP_GATES_LOADER;
  return spawnSync(process.execPath, [GATES, ...args], { encoding: "utf8", timeout, env: e, cwd: tmp });
};
const runAsync = (args, env = {}) => new Promise((resolve) => {
  const e = { ...process.env, ...env }; delete e.MVP_GATES_LOADER;
  const c = spawn(process.execPath, [GATES, ...args], { env: e, cwd: tmp });
  let out = ""; c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d));
  c.on("close", (code) => resolve({ code, out }));
});
const gate = (r, name) => (r.stdout.match(new RegExp(`^${name} \\| (\\w+)`, "m")) || [])[1];

// ---- real Playwright path: an Expo-shaped export with absolute asset paths ----
const expoExport = (withJs) => `const fs=require('fs');fs.mkdirSync('dist/_expo/static/js',{recursive:true});
fs.writeFileSync('dist/index.html','<html><head><title>x</title></head><body><div id="root"></div><script src="/_expo/static/js/app.js" defer></script><script>window.addEventListener("load",function(){if(document.title!=="loaded-over-http")throw new Error("app.js did not run")})</script></body></html>');
${withJs ? `fs.writeFileSync('dist/_expo/static/js/app.js','document.title="loaded-over-http";');` : ""}`;

test("WLH-1 real path: an Expo-shaped export (absolute /_expo/static/js/app.js, script runs, no errors) passes web-load", (t) => {
  if (!needPw(t)) return;
  const c = mkApp(expoExport(true));
  const r = run(["--app", c.app, "--runs", "1"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(gate(r, "web-load"), "pass", r.stdout + r.stderr);
});

test("WLH-2 real path: the same export with app.js missing fails web-load (404 is an error, not a skip)", (t) => {
  if (!needPw(t)) return;
  const c = mkApp(expoExport(false));
  const r = run(["--app", c.app, "--runs", "1"]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(gate(r, "web-load"), "fail", r.stdout + r.stderr);
});

test("WLH-3 real path: a request to any other origin (a decoy server on another loopback port) is aborted, and the decoy sees no hit", async (t) => {
  if (!needPw(t)) return;
  let hits = 0;
  const decoy = http.createServer((req, res) => { hits++; res.end("hi"); });
  await new Promise((r) => decoy.listen(0, "127.0.0.1", r));
  const dp = decoy.address().port;
  const page = `<html><body><script>var u="http://127.0.0.1:${dp}/hit";fetch(u).catch(function(){});new Image().src=u+"?img";var s=document.createElement("script");s.src=u+"?s";document.head.appendChild(s);</script></body></html>`;
  const c = mkApp(`const fs=require('fs');fs.mkdirSync('dist');fs.writeFileSync('dist/index.html',${q(page)});`);
  try {
    await runAsync(["--app", c.app, "--runs", "1"]);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(hits, 0, "a request left for another origin");
  } finally { decoy.close(); }
});

// ---- injected loader contract: {file, url}; the loader probes the server from its own process ----
const exportWithTree = `const fs=require('fs');fs.mkdirSync('dist/sub',{recursive:true});
fs.writeFileSync('dist/index.html','<html><body>ok</body></html>');fs.writeFileSync('dist/sub/a.txt','listing-marker-a');
fs.symlinkSync('../secret.txt','dist/link.txt');fs.symlinkSync('..','dist/linkdir');fs.symlinkSync('index.html','dist/alias.html');`;

const PROBE = `import net from "node:net";import fs from "node:fs";import os from "node:os";
const raw=(host,port,req)=>new Promise((res)=>{const s=net.connect(port,host);let b="";s.on("data",(d)=>b+=d);s.on("close",()=>res(b));s.on("error",(e)=>res("ERR "+e.code));s.setTimeout(3000,()=>s.destroy());s.write(req+"\\r\\nHost: "+host+":"+port+"\\r\\nConnection: close\\r\\nContent-Length: "+(req.startsWith("PUT")||req.startsWith("POST")?"5":"0")+"\\r\\n\\r\\n"+(req.startsWith("PUT")||req.startsWith("POST")?"hello":""));});
const status=(b)=>{const m=/^HTTP\\/1\\.[01] (\\d{3})/.exec(b);return m?Number(m[1]):0};
export default async function load({file,url}){
  if(!url){fs.writeFileSync(OUT,JSON.stringify({noUrl:true,file}));return {ok:true};}
  const out={url,file,pid:process.pid};
  const port=Number(new URL(url).port);out.port=port;
  const probes={};
  for(const [k,r] of Object.entries(PROBES)){const b=await raw("127.0.0.1",port,r);probes[k]={status:status(b),body:b};}
  out.probes=probes;
  out.putCreated=fs.existsSync(DISTNEW);
  out.external=[];
  for(const list of Object.values(os.networkInterfaces()))for(const i of list||[])if(i.family==="IPv4"&&!i.internal){const b=await raw(i.address,port,"GET / HTTP/1.1");out.external.push({addr:i.address,reply:status(b)||b.slice(0,20)});}
  fs.writeFileSync(OUT,JSON.stringify(out));
  ${"${TAIL}"}
}`;
const PROBES = {
  root: "GET / HTTP/1.1", url: null, head: "HEAD / HTTP/1.1",
  trav1: "GET /../secret.txt HTTP/1.1", trav2: "GET /%2e%2e/secret.txt HTTP/1.1", trav3: "GET /..%2fsecret.txt HTTP/1.1",
  trav4: "GET /sub/../../secret.txt HTTP/1.1", trav5: "GET /%2e%2e%2fsecret.txt HTTP/1.1", trav6: "GET /sub/%2e%2e/%2e%2e/secret.txt HTTP/1.1",
  linkfile: "GET /link.txt HTTP/1.1", linkdir: "GET /linkdir/secret.txt HTTP/1.1", alias: "GET /alias.html HTTP/1.1",
  dirslash: "GET /sub/ HTTP/1.1", dirnoslash: "GET /sub HTTP/1.1",
  post: "POST / HTTP/1.1", put: "PUT /new.txt HTTP/1.1", del: "DELETE /index.html HTTP/1.1", patch: "PATCH / HTTP/1.1", options: "OPTIONS / HTTP/1.1", trace: "TRACE / HTTP/1.1",
};
function probeLoader(c, tail = "return {ok:true};") {
  const out = path.join(c.side, "probe.json");
  const src = PROBE.replace("${TAIL}", tail).replace("PROBES", q(Object.fromEntries(Object.entries(PROBES).filter(([, v]) => v)))).replace("DISTNEW", q(path.join(c.app, "dist", "new.txt"))).replaceAll("OUT", q(out));
  const p = path.join(c.side, "probe-loader.mjs");
  fs.writeFileSync(p, src);
  return { p, out };
}
const probeRun = (tail, env = {}) => {
  const c = mkApp(exportWithTree);
  const l = probeLoader(c, tail);
  const r = run(["--app", c.app, "--runs", "1"], { MVP_GATES_LOADER: l.p, ...env });
  const got = fs.existsSync(l.out) ? JSON.parse(fs.readFileSync(l.out, "utf8")) : null;
  assert.ok(!(got && got.noUrl), "the loader was called without a url (only {file})");
  return { c, r, got };
};

test("WLH-4 injected loader gets {file, url}: url is http://127.0.0.1:<ephemeral port>/..., file is still the dist/index.html path, and GET of the url serves index.html", () => {
  const { c, r, got } = probeRun();
  assert.ok(got, "loader was not called or wrote nothing: " + r.stdout + r.stderr);
  assert.match(got.url, /^http:\/\/127\.0\.0\.1:\d+(\/|$)/);
  assert.ok(got.port >= 1024);
  assert.equal(fs.realpathSync(got.file), fs.realpathSync(path.join(c.app, "dist", "index.html")));
  assert.equal(got.probes.root.status, 200);
  assert.match(got.probes.root.body, /<body>ok<\/body>/);
  assert.equal(gate(r, "web-load"), "pass");
});

test("WLH-5 HEAD works (200, no body); GET and HEAD are the only methods: POST PUT DELETE PATCH OPTIONS TRACE are refused with a 4xx or 501 and PUT creates nothing", () => {
  const { got } = probeRun();
  assert.ok(got);
  assert.equal(got.probes.head.status, 200);
  assert.ok(!/ok<\/body>/.test(got.probes.head.body), "HEAD returned a body");
  for (const k of ["post", "put", "del", "patch", "options", "trace"]) {
    const s = got.probes[k].status;
    assert.ok((s >= 400 && s < 500) || s === 501, `${k} got ${s}`);
  }
  assert.equal(got.putCreated, false, "PUT wrote a file into dist");
});

test("WLH-6 path traversal (plain, percent-encoded, encoded slash, nested) is refused with a 4xx and never returns a file from outside dist", () => {
  const { got } = probeRun();
  assert.ok(got);
  for (const k of ["trav1", "trav2", "trav3", "trav4", "trav5", "trav6"]) {
    const p = got.probes[k];
    assert.ok(p.status >= 400 && p.status < 500, `${k} got ${p.status}`);
    assert.ok(!p.body.includes("TOPSECRET-MARKER"), `${k} leaked a file outside dist`);
  }
});

test("WLH-7 symlinks inside dist are not followed: a link to a file outside, a link to a directory outside and a link to a file inside are all refused (4xx) and leak nothing", () => {
  const { got } = probeRun();
  assert.ok(got);
  for (const k of ["linkfile", "linkdir", "alias"]) {
    const p = got.probes[k];
    assert.ok(p.status >= 400 && p.status < 500, `${k} got ${p.status}`);
    assert.ok(!p.body.includes("TOPSECRET-MARKER") && !p.body.includes("<body>ok"), `${k} was followed`);
  }
});

test("WLH-8 no directory listing: GET on a directory (with or without a trailing slash) is not 200 and never names its files", () => {
  const { got } = probeRun();
  assert.ok(got);
  for (const k of ["dirslash", "dirnoslash"]) {
    assert.notEqual(got.probes[k].status, 200, k);
    assert.ok(!got.probes[k].body.includes("a.txt"), `${k} listed the directory`);
  }
});

test("WLH-9 the server listens on loopback only: no non-loopback address of this machine answers on its port (skipped when the machine has none)", (t) => {
  const { got } = probeRun();
  assert.ok(got);
  if (got.external.length === 0) return t.skip("no non-loopback IPv4 address here");
  for (const e of got.external) assert.ok(!/^\d+$/.test(String(e.reply)), `${e.addr} answered: ${e.reply}`);
});

const refused = (port) => new Promise((res) => { const s = net.connect(port, "127.0.0.1"); s.on("connect", () => { s.destroy(); res(false); }); s.on("error", () => res(true)); });
const gone = (pid) => { try { process.kill(pid, 0); return false; } catch { return true; } };

test("WLH-10 after a normal run the port is no longer listening and the loader process is gone", async () => {
  const { r, got } = probeRun();
  assert.equal(r.status, 0);
  assert.ok(got);
  assert.equal(await refused(got.port), true, "server still listening after the run");
  assert.equal(gone(got.pid), true, "loader process leaked");
});

test("WLH-11 the server is closed when the loader throws, and when it hangs until MVP_GATES_TIMEOUT_MS", async () => {
  for (const [tail, env] of [["throw new Error('boom');", {}], ["await new Promise(()=>{});", { MVP_GATES_TIMEOUT_MS: "2500" }]]) {
    const { r, got } = probeRun(tail, env);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(got);
    assert.equal(gate(r, "web-load"), "fail");
    assert.equal(await refused(got.port), true, `server still listening after: ${tail}`);
    assert.equal(gone(got.pid), true, `loader leaked after: ${tail}`);
  }
});

test("WLH-12 the tool still prints exactly its eight gate lines with the server in play (stdout shape unchanged, stderr empty)", () => {
  const { r } = probeRun();
  assert.equal(r.stdout.trim().split("\n").length, 8, r.stdout);
  assert.equal(r.stderr, "");
});

test("WLH-13 two runs in a row each get their own live server (the second does not fail on a port left behind)", () => {
  const a = probeRun(), b = probeRun();
  assert.equal(gate(a.r, "web-load"), "pass");
  assert.equal(gate(b.r, "web-load"), "pass");
});

test("WLH-14 an export that leaves no dist/index.html still fails before any server is offered (loader not called)", () => {
  const c = mkApp("");
  const l = probeLoader(c);
  const r = run(["--app", c.app, "--runs", "1"], { MVP_GATES_LOADER: l.p });
  assert.equal(gate(r, "web-load"), "fail");
  assert.equal(fs.existsSync(l.out), false);
});
