#!/usr/bin/env node
// mvp-gates: the done-gates for an MVP-o-matic app (docs/mvp-o-matic-plan.md, step 6): Gate A, Gate B and the privacy gate.
//   node tools/mvp-gates.mjs --app DIR [--runs 3] [--out FILE] [--json] [--expo-token-present]
// Prints eight lines `name | pass|fail|pending` (typecheck, tests, web-load, expo-go, privacy-secrets, privacy-deps,
// privacy-licences, phone-proof), the format run-receipt --gates reads. --json prints {runs, gates:[{name,status,detail}]}.
// Exit 0 it ran (a failing gate is in the lines, not the exit code), 1 refused (kill switch .claude/agents.off), 2 usage
// or bad input. One-line reasons on stderr, never a stack. Plain Node, never runs git or gh. The only network is a loopback (127.0.0.1) static HTTP server for the web-load gate, serving dist/ and nothing else.
// Children: only `npm run typecheck|test|export:web --ignore-scripts` and scripts/check-expo-go.sh, spawned with argv
// arrays (no shell of ours), a scrubbed env (PATH, HOME, locale, TMPDIR only) plus a random MVP_GATES_RUN token, detached so a
// timeout kills the whole group; on a timeout and on a normal exit we also sweep /proc/*/environ (dir: MVP_GATES_PROC, for tests)
// and SIGKILL every process that carries that child's token: best effort on Linux (a grandchild that clears its environment or rewrites its environ escapes; the group kill stays the
// fallback where /proc is absent; the token is never printed or written). MVP_GATES_PROC is honoured only for a directory outside the app, owned by us and not group/world-writable. The loader child alone also gets PLAYWRIGHT_BROWSERS_PATH
// (explicit, see GP2 (d)), so playwright finds its browser. Stdio ignored (their output is never read or printed). Timeout per child: MVP_GATES_TIMEOUT_MS (default 5 min).
// GP2 (docs/product/SPEC-GATES-P2.md): (a) the sweep re-reads a pid's environ right before each SIGKILL, so a pid reused after the
// first read is not signalled; the group kill process.kill(-pid) is only sent while the child is still unreaped (timeout path), and
// after the child exits only where /proc is absent, in the same tick as the exit event, so a reused process group is not hit
// where the sweep can do the job. (b) after the export dist/ is hashed (sha256 over `<rel>\0<file sha256>\n`, sorted posix paths), copied
// to a fresh dir under the temp dir, the copy is verified and only the copy is served; after the load dist/ and the copy are re-hashed
// and any change fails web-load, and privacy-secrets fails instead of scanning a tree Gate A did not serve; privacy-secrets scans the
// re-hashed copy (kept until it has run) rather than live dist/, and the copy is removed on every exit. (d) the loader child and chromium
// get a fresh empty 0700 scratch HOME under TMPDIR (removed on every exit), never the real HOME, plus an explicit PLAYWRIGHT_BROWSERS_PATH
// (the parent's, else <real HOME>/.cache/ms-playwright). (c) every spawn, and the in-process chromium launch, gets an explicit scrubbed env, never process.env.
// Web load: dist/ is deleted, `export:web` runs, then dist/index.html is served over a loopback-only HTTP server (127.0.0.1, port 0, GET/HEAD, regular files under dist/ only,
// no symlinks, no traversal, no listings; closed on every exit path) and the loader gets it: MVP_GATES_LOADER (a module whose
// default export is async ({file, url}) => ({ok, errors?})) or, if resolvable, playwright (chromium on that url, every
// request to another origin aborted; the real path is covered by tests/mvp-gates-hardening.test.mjs HARD-1..6, which run on CI and fail there if playwright is missing). Neither = pending. Gate B (phone-proof) is always pending. The tool writes inside the
// app only through those children (dist/); --out may not point inside the app. Symlinks in the app are never followed.
import { readFileSync, writeFileSync, renameSync, rmSync, lstatSync, statSync, readdirSync, realpathSync, existsSync, chmodSync, openSync, readSync, closeSync, mkdtempSync, fstatSync, copyFileSync, mkdirSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { resolve, join, dirname, basename, relative, isAbsolute, sep } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { constants as fsc, createReadStream } from "node:fs";
import { randomBytes, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";

const NAMES = ["typecheck", "tests", "web-load", "expo-go", "privacy-secrets", "privacy-deps", "privacy-licences", "phone-proof"];
const VALUE_FLAGS = new Set(["app", "runs", "out"]);
const BOOL_FLAGS = new Set(["json", "expo-token-present"]);
const DEFAULT_TIMEOUT = 300000;
const FILE_MAX = 5 * 1024 * 1024;
const SCAN_MAX = 512 * 1024 * 1024; // bigger files are skipped (a bundle is a few MB)
const CHUNK = 4 * 1024 * 1024, OVERLAP = 4096; // scan big files in windows that overlap, so a token on an edge is seen
const MAX_TIMEOUT = 2147483647; // setTimeout turns anything larger into 1 ms
const ROOT_SKIP = new Set(["node_modules", "dist", ".git", ".expo"]); // at the app root only
const ANY_SKIP = new Set(["node_modules", ".git"]);
const ENV_KEEP = ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TERM"];

const R = (rule, re) => { re.rule = rule; return re; };
const SECRET_LINE = [
  R("keyword-assign", /(api[_-]?key|secret|token|password|private[_-]?key)["']?\s*[:=]\s*\S{8,}/i),
  R("private-key-block", /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/),
  R("github-token", /gh[pousr]_[A-Za-z0-9]{30,}/),
  R("github-token", /github_pat_[A-Za-z0-9_]{20,}/),
  R("openai-style-key", /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/),
  R("stripe-live-key", /(?<![A-Za-z0-9])[sr]k_live_[A-Za-z0-9]{16,}/),
  R("slack-token", /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/),
  R("aws-key", /(AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/),
  R("npm-token", /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}/),
  R("google-api-key", /AIza[0-9A-Za-z_-]{35}/),
  R("gitlab-token", /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/),
  R("huggingface-token", /(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,}/),
  R("url-password", /[A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/[^\s:/@"'<>]+:[^\s:/@"'<>]{6,}@[^\s]/), // user:password@host
  R("jwt", /(?<![A-Za-z0-9_-])(?:(?!eyJ)[A-Za-z0-9_-])*eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/),
];
// built output is minified, so the loose keyword rule would trip on code: bare token shapes plus an inlined EXPO_PUBLIC secret
// Expo inlines EXPO_PUBLIC_ values and drops the name, so a key-named string literal of 16+ key characters counts too
const DIST_LINE = [...SECRET_LINE.slice(1), R("expo-public-secret", /EXPO_PUBLIC_\w{0,64}(KEY|TOKEN|SECRET|PASSWORD)\w{0,64}["']?\s*[:=]\s*["']?[^\s"']{8,}/i), R("keyword-assign", /(api[_-]?key|secret|token|password|private[_-]?key)["']?\s*[:=]\s*["'][A-Za-z0-9_+/=.-]{16,}["']/i)];

// Joined view (HARD-13..19): a secret split over up to three lines is scanned as one string next to the per-line scan.
// Joins: "a" +<newline> "b" (also +<newline> at the start of the next line), backslash-newline, and `key =`/`key:` then a quoted value.
// Only the tail of one line and the head of the next are joined, so a minified one-line bundle stays cheap.
const JOIN_SPAN = 512;
const KEY_END = /(api[_-]?key|secret|token|passw(or)?d|pwd|private[_-]?key|access[_-]?key|credentials?)[\w.-]{0,64}["']?\s*[:=]$/i;
const KEY_QUOTED = /(api[_-]?key|secret|token|passw(or)?d|pwd|private[_-]?key|access[_-]?key|credentials?)[\w.-]{0,64}["']?\s*[:=]\s*["'`][^\s"'`]{8,}/i;
function joinStep(cur, next) {
  const a = cur.slice(-JOIN_SPAN).trimEnd(), b = next.slice(0, JOIN_SPAN);
  const last = a.slice(-1);
  if (last === "+" && /["'`]\s*\+$/.test(a) && /^\s*["'`]/.test(b)) return { text: a.replace(/["'`]\s*\+$/, "") + b.replace(/^\s*["'`]/, "") };
  if (/["'`]/.test(last) && /^\s*\+\s*["'`]/.test(b)) return { text: a.slice(0, -1) + b.replace(/^\s*\+\s*["'`]/, "") };
  if (last === "\\") return { text: a.slice(0, -1) + b.replace(/^\s+/, "") };
  if ((last === ":" || last === "=") && /^\s*["'`]/.test(b) && KEY_END.test(a)) return { text: a + " " + b.trimStart(), key: true };
  return null;
}
// [text, key] for each joined view that starts on lines[i]
function joinedViews(lines, i) {
  const out = [];
  let cur = lines[i], key = false;
  for (let k = 1; k <= 2 && i + k < lines.length; k++) {
    const st = joinStep(cur, lines[i + k]);
    if (!st) break;
    cur = st.text; key = key || !!st.key;
    out.push([cur, key]);
  }
  return out;
}
function textHit(lines, use, loose, found) {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    for (const re of use) if (re.test(l)) found.add(re.rule);
    for (const [t, key] of joinedViews(lines, i)) {
      for (const re of use) if (re.test(t)) found.add(re.rule);
      if (loose && key && KEY_QUOTED.test(t)) found.add("keyword-assign");
    }
  }
}

class Usage extends Error {}
class Refused extends Error {}

function parse(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--") || a.length < 3) throw new Usage(`unexpected argument ${JSON.stringify(a.slice(0, 40))}`);
    const name = a.slice(2);
    if (VALUE_FLAGS.has(name)) {
      if (name in flags) throw new Usage(`--${name} given twice`);
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) throw new Usage(`--${name} needs a value`);
      flags[name] = argv[++i];
    } else if (BOOL_FLAGS.has(name)) flags[name] = true;
    else throw new Usage(`unknown flag --${name}`);
  }
  return flags;
}

const lstatOrNull = (p) => { try { return lstatSync(p); } catch { return null; } };
const inside = (base, p) => { const r = relative(base, p); return r === "" || (!r.startsWith("..") && !isAbsolute(r)); };

function realPlace(p) {
  let head = p;
  const tail = [];
  for (;;) {
    try { return join(realpathSync(head), ...tail.reverse()); } catch { /* not there yet */ }
    const up = dirname(head);
    if (up === head) return p;
    tail.push(basename(head));
    head = up;
  }
}

let childHome = null; // an empty scratch HOME for app children: ~/.npmrc, ~/.netrc and friends are not theirs to read
function scrubbedEnv(home, extra) {
  const env = { CI: "1", npm_config_update_notifier: "false", npm_config_fund: "false", npm_config_audit: "false", EXPO_NO_TELEMETRY: "1", NODE_DISABLE_COMPILE_CACHE: "1" };
  for (const k of ENV_KEEP) if (process.env[k] !== undefined) env[k] = process.env[k];
  const h = home === undefined ? childHome : home;
  if (h) env.HOME = h;
  if (extra) Object.assign(env, extra);
  return env;
}

let appRoot = null; // set by main: a fake proc dir may not live inside the app (the app's children could plant entries there)
// the directory to sweep: MVP_GATES_PROC only if it is a real directory outside the app, owned by us, not group/world-writable
function procDir() {
  const want = process.env.MVP_GATES_PROC;
  if (!want) return "/proc";
  try {
    const real = realpathSync(want);
    const st = statSync(real);
    if (!st.isDirectory() || typeof process.getuid !== "function" || st.uid !== process.getuid() || (st.mode & 0o022) !== 0) return "/proc";
    if (appRoot && inside(appRoot, real)) return "/proc";
    return real;
  } catch { return "/proc"; }
}

// the environ of one pid as text, or null: a regular file only (lstat), opened without following links or blocking
function readEnviron(file) {
  let fd;
  try {
    const st = lstatSync(file);
    if (!st.isFile()) return null;
    fd = openSync(file, fsc.O_RDONLY | (fsc.O_NONBLOCK || 0) | (fsc.O_NOFOLLOW || 0));
    if (!fstatSync(fd).isFile()) return null;
    return readFileSync(fd, "latin1");
  } catch { return null; } finally { if (fd !== undefined) try { closeSync(fd); } catch { /* closed */ } }
}

// kill every process whose environ carries this run's token (never ourselves or our parent, never pid 0 or 1); a process we cannot read is skipped
// `read` is injectable so tests can simulate a pid reused between the two reads (GP2-1); it is not reachable from the CLI or env
export function sweep(token, read = readEnviron) {
  const dir = procDir();
  const want = `MVP_GATES_RUN=${token}`;
  for (let pass = 0; pass < 3; pass++) {
    let killed = 0, names;
    try { names = readdirSync(dir); } catch { return; }
    for (const name of names) {
      if (!/^[1-9][0-9]{0,6}$/.test(name)) continue; // plain decimal, no leading zero: "0" and "00" would signal a whole group
      const pid = Number(name);
      if (pid <= 1 || pid > 4194304 || pid === process.pid || pid === process.ppid) continue;
      const env = read(join(dir, name, "environ"));
      if (env === null || !env.split("\0").includes(want)) continue;
      const again = read(join(dir, name, "environ")); // re-check right before the signal: the pid may have exited and been reused by an unrelated process
      if (again === null || !again.split("\0").includes(want)) continue;
      try { process.kill(pid, "SIGKILL"); killed++; } catch { /* already gone */ }
    }
    if (!killed) return;
  }
}

// run one child; resolves {code, timedOut}. Never throws. Output is ignored.
function runChild(cmd, args, cwd, timeoutMs, home, extra) {
  return new Promise((done) => {
    let child;
    let timedOut = false;
    let finished = false;
    const token = randomBytes(18).toString("base64url");
    let exited = false;
    const haveProc = () => { try { readdirSync(process.env.MVP_GATES_PROC || "/proc"); return true; } catch { return false; } };
    const killAll = () => {
      // the group kill only while the leader is unreaped (its pgid cannot be reused yet), or, with no /proc to sweep, in the exit tick
      if (!exited || !haveProc()) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* group already gone */ } }
      try { sweep(token); } catch { /* the group kill above is the fallback */ }
    };
    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      killAll();
      done({ code, timedOut });
    };
    let timer;
    try { child = spawn(cmd, args, { cwd, env: scrubbedEnv(home, { ...extra, MVP_GATES_RUN: token }), stdio: "ignore", detached: true, shell: false }); } catch { done({ code: null, timedOut: false }); return; }
    timer = setTimeout(() => { timedOut = true; killAll(); }, timeoutMs);
    child.on("error", () => finish(null));
    child.on("exit", (code) => { exited = true; finish(code === null ? -1 : code); });
  });
}

const npmRun = (script, cwd, t) => runChild("npm", ["run", script, "--ignore-scripts"], cwd, t);

function hasScript(pkg, name) {
  return !!pkg.scripts && typeof pkg.scripts === "object" && !Array.isArray(pkg.scripts) && typeof pkg.scripts[name] === "string" && pkg.scripts[name].trim() !== "";
}

async function gateSingle(pkg, name, app, t) {
  if (!hasScript(pkg, name)) return { status: "fail", detail: `no ${name} script in package.json` };
  const r = await npmRun(name, app, t);
  if (r.timedOut) return { status: "fail", detail: `timeout after ${t} ms` };
  return r.code === 0 ? { status: "pass", detail: "passed" } : { status: "fail", detail: "failed" };
}

async function gateTests(pkg, app, runs, t) {
  if (!hasScript(pkg, "test")) return { status: "fail", detail: "no test script in package.json" };
  let passed = 0, timeouts = 0;
  for (let i = 0; i < runs; i++) {
    const r = await npmRun("test", app, t);
    if (r.timedOut) timeouts++;
    else if (r.code === 0) passed++;
  }
  const tail = timeouts ? ` (${timeouts} timeout)` : "";
  if (passed === runs) return { status: "pass", detail: `${passed} of ${runs} runs passed` };
  if (passed === 0) return { status: "fail", detail: `0 of ${runs} runs passed${tail}` };
  return { status: "fail", detail: `flaky: ${passed} of ${runs} runs passed${tail}` };
}

function resolvePlaywright() {
  try { return createRequire(import.meta.url).resolve("playwright"); } catch { return null; }
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json", ".mp3": "audio/mpeg", ".mp4": "video/mp4" };

// map a request target to the path parts under dist, or null (refuse). Only "/" maps to index.html.
function distParts(target) {
  let p = target.split("?")[0].split("#")[0];
  if (!p.startsWith("/")) return null;
  if (p === "/") return ["index.html"];
  const parts = [];
  for (const raw of p.slice(1).split("/")) {
    let seg;
    try { seg = decodeURIComponent(raw); } catch { return null; }
    if (!seg || seg === "." || seg === ".." || /[\\/\0]/.test(seg)) return null;
    parts.push(seg);
  }
  return parts;
}

// static server for dist/: loopback only, GET/HEAD, regular files only, symlinks never followed, no listings
function startDistServer(distDir) {
  return new Promise((ok, bad) => {
    const server = createServer((req, res) => {
      const fail = (code, extra) => { res.writeHead(code, { "Content-Type": "text/plain", "Content-Length": "0", "Cache-Control": "no-store", ...extra }); res.end(); };
      try {
        if (req.headers.host !== `127.0.0.1:${server.address().port}`) return fail(421); // DNS rebinding: only the exact loopback host
        if (req.method !== "GET" && req.method !== "HEAD") return fail(405, { Allow: "GET, HEAD" });
        const parts = distParts(req.url || "");
        if (!parts) return fail(400);
        let p = distDir;
        for (let i = 0; i < parts.length; i++) {
          p = join(p, parts[i]);
          const st = lstatOrNull(p);
          if (!st || st.isSymbolicLink()) return fail(404);
          if (i === parts.length - 1 ? !st.isFile() : !st.isDirectory()) return fail(404);
        }
        const size = lstatSync(p).size;
        const ext = (p.match(/\.[^./]*$/) || [""])[0].toLowerCase();
        res.writeHead(200, { "Content-Type": TYPES[ext] || "application/octet-stream", "Content-Length": String(size), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        if (req.method === "HEAD") return res.end();
        const rs = createReadStream(p, { flags: fsc.O_RDONLY | (fsc.O_NOFOLLOW || 0) });
        rs.on("error", () => res.destroy());
        rs.pipe(res);
      } catch { try { fail(500); } catch { res.destroy(); } }
    });
    server.on("clientError", (_e, sock) => { try { sock.destroy(); } catch { /* gone */ } });
    server.once("error", bad);
    server.listen(0, "127.0.0.1", () => ok(server));
  });
}
const closeServer = (server) => new Promise((done) => {
  try { server.closeAllConnections(); } catch { /* older node */ }
  try { server.close(() => done()); } catch { done(); }
  try { server.closeAllConnections(); } catch { /* none left */ }
});

// GP2-10..12: the loader child and the browser never see the real HOME (a token file under ~/.config or ~/.npmrc runs as our uid):
// a fresh empty 0700 scratch HOME under TMPDIR, removed on every exit, and an explicit browsers path (the parent's, else the real default).
function makeScratchHome() {
  const d = mkdtempSync(join(tmpdir(), "mvp-gates-lh-"));
  try { chmodSync(d, 0o700); } catch { /* mkdtemp already makes it 0700 */ }
  return d;
}
const browsersPath = () => process.env.PLAYWRIGHT_BROWSERS_PATH !== undefined ? process.env.PLAYWRIGHT_BROWSERS_PATH : join(process.env.HOME || homedir(), ".cache", "ms-playwright");

async function playwrightLoader(pwPath, url, timeoutMs) {
  const { chromium } = createRequire(import.meta.url)(pwPath);
  const home = makeScratchHome();
  try {
    return await playwrightRun(chromium, scrubbedEnv(home, { PLAYWRIGHT_BROWSERS_PATH: browsersPath() }), url, timeoutMs);
  } finally { rmSync(home, { recursive: true, force: true }); }
}
async function playwrightRun(chromium, env, url, timeoutMs) {
  const browser = await chromium.launch({ env });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", () => errors.push("pageerror"));
    page.on("console", (m) => { if (m.type() === "error") errors.push("console"); });
    const origin = new URL(url).origin;
    await page.route("**/*", (r) => { let o = null; try { o = new URL(r.request().url()).origin; } catch { /* abort */ } return o === origin ? r.continue() : r.abort(); });
    await page.goto(url, { timeout: timeoutMs });
    await page.waitForTimeout(1500);
    return { ok: errors.length === 0, errors };
  } finally { await browser.close(); }
}

// the loader is a module we do not trust to behave: it runs in its own process group (own timeout, own env, output ignored),
// so process.exit, a leaked timer, a hung import or a late rejection cannot touch this tool. It answers through a file.
const LOADER_RUNNER = `import{pathToFileURL}from"node:url";import{writeFileSync}from"node:fs";
const[lp,file,url,rp]=process.argv.slice(1);
const put=(o)=>{try{writeFileSync(rp,JSON.stringify(o))}catch{}};
let m;try{m=await import(pathToFileURL(lp).href)}catch{put({k:"load"});process.exit(0)}
if(typeof m.default!=="function"){put({k:"nofn"});process.exit(0)}
try{const r=await m.default({file,url});put({k:"res",r:r===undefined?null:r})}catch{put({k:"threw"})}
process.exit(0)`;

async function runLoader(loaderPath, file, url, app, t) {
  let dir, home;
  try {
    dir = mkdtempSync(join(tmpdir(), "mvp-gates-l-"));
    home = makeScratchHome();
    const rp = join(dir, "r.json");
    const r = await runChild(process.execPath, ["--input-type=module", "-e", LOADER_RUNNER, loaderPath, file, url, rp], app, t, home, { PLAYWRIGHT_BROWSERS_PATH: browsersPath() });
    if (r.timedOut) return { k: "threw" };
    const st = lstatOrNull(rp);
    if (!st || !st.isFile() || st.size > 1024 * 1024) return { k: "threw" };
    return JSON.parse(readFileSync(rp, "utf8"));
  } catch { return { k: "threw" }; } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (home) rmSync(home, { recursive: true, force: true });
  }
}

// regular files under dir (symlinks and specials ignored), relative posix paths, sorted
function distFiles(dir, rel = "", out = []) {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) distFiles(dir, r, out);
    else if (e.isFile()) out.push(r);
  }
  return out;
}
function treeHash(dir) {
  const h = createHash("sha256");
  for (const r of distFiles(dir).sort()) h.update(`${r}\0${createHash("sha256").update(readFileSync(join(dir, ...r.split("/")))).digest("hex")}\n`);
  return h.digest("hex");
}
const safeHash = (dir) => { try { return treeHash(dir); } catch { return null; } };
function copyTree(from, to) {
  for (const r of distFiles(from)) { mkdirSync(dirname(join(to, ...r.split("/"))), { recursive: true }); copyFileSync(join(from, ...r.split("/")), join(to, ...r.split("/"))); }
}
const CHANGED = "dist/ changed after the export (hash mismatch)";

async function gateWebLoad(pkg, app, loaderPath, t, state) {
  rmSync(join(app, "dist"), { recursive: true, force: true }); // a stale export must not stand in for this one
  if (!hasScript(pkg, "export:web")) return { status: "fail", detail: "no export:web script in package.json" };
  const r = await npmRun("export:web", app, t);
  if (r.timedOut) return { status: "fail", detail: `export:web timeout after ${t} ms` };
  if (r.code !== 0) return { status: "fail", detail: "export:web failed" };
  const dist = lstatOrNull(join(app, "dist"));
  const idx = join(app, "dist", "index.html");
  const st = lstatOrNull(idx);
  if (!dist || !dist.isDirectory() || !st || !st.isFile()) return { status: "fail", detail: "export:web left no dist/index.html" };
  let res;
  let server;
  const distDir = join(app, "dist");
  try {
    const exported = safeHash(distDir);
    if (!exported) return { status: "fail", detail: "could not hash dist/" };
    state.exportHash = exported;
    try {
      state.copyDir = mkdtempSync(join(tmpdir(), "mvp-gates-d-")); // kept until the secrets gate has scanned it; main removes it
      copyTree(distDir, join(state.copyDir, "dist"));
    } catch { return { status: "fail", detail: "could not copy dist/ to serve it" }; }
    const copy = join(state.copyDir, "dist");
    if (safeHash(copy) !== exported) return { status: "fail", detail: `${CHANGED} while it was copied` };
    try { server = await startDistServer(copy); } catch { return { status: "fail", detail: "could not start the local server for dist/" }; }
    const url = `http://127.0.0.1:${server.address().port}/`;
    if (loaderPath) {
      const o = await runLoader(loaderPath, idx, url, app, t);
      if (o.k === "load") return { status: "fail", detail: "the loader module failed to load" };
      if (o.k === "nofn") return { status: "fail", detail: "the loader has no default function" };
      if (o.k !== "res") return { status: "fail", detail: "the loader threw or timed out" };
      res = o.r;
    } else {
      const pw = resolvePlaywright();
      if (!pw) return { status: "pending", detail: "no browser loader: set MVP_GATES_LOADER or install playwright" };
      let timer;
      try {
        res = await Promise.race([Promise.resolve().then(() => playwrightLoader(pw, url, t)), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("t")), t); })]);
      } catch { return { status: "fail", detail: "the loader threw or timed out" }; } finally { clearTimeout(timer); }
    }
    if (safeHash(distDir) !== exported || safeHash(copy) !== exported) return { status: "fail", detail: `${CHANGED} while it was served` };
  } finally {
    if (server) await closeServer(server);
  }
  if (res && typeof res === "object" && !Array.isArray(res) && Array.isArray(res.errors) && res.errors.length) return { status: "fail", detail: `the page logged ${res.errors.length} error(s)` };
  if (!res || typeof res !== "object" || Array.isArray(res) || res.ok !== true) return { status: "fail", detail: "the page did not load cleanly" };
  return { status: "pass", detail: `page loaded with no errors (dist sha256 ${state.exportHash})` };
}

async function gateExpoGo(app, t) {
  const script = join(app, "scripts", "check-expo-go.sh");
  const st = lstatOrNull(script);
  if (!st || !st.isFile()) return { status: "pending", detail: "no scripts/check-expo-go.sh" };
  let real;
  try { real = realpathSync(script); } catch { return { status: "pending", detail: "scripts/check-expo-go.sh is not usable" }; }
  if (!inside(realpathSync(app), real)) return { status: "pending", detail: "scripts/check-expo-go.sh leads outside the app" };
  const r = await runChild("sh", [script], app, t);
  if (r.timedOut) return { status: "fail", detail: `timeout after ${t} ms` };
  return r.code === 0 ? { status: "pass", detail: "passed" } : { status: "fail", detail: "failed" };
}

function isText(buf) { return !buf.subarray(0, 8192).includes(0); }

// text of one window: UTF-16 (BOM) is decoded, other binary is read as latin1 with the loose keyword rule off
function windowHits(buf, res, first, utf16, found) {
  let text, use = res;
  if (utf16 === "le") text = buf.subarray(first ? 2 : 0).toString("utf16le");
  else if (utf16 === "be") { const b = Buffer.from(buf.subarray(first ? 2 : 0)); text = b.subarray(0, b.length & ~1).swap16().toString("utf16le"); }
  else if (isText(buf)) text = buf.toString("utf8");
  else { text = buf.toString("latin1"); use = res.filter((re) => re !== SECRET_LINE[0]); }
  textHit(text.split(/\r?\n/), use, use === res, found);
}

// returns the sorted rule names that matched in the file (empty = clean)
function scanFile(abs, res) {
  const found = new Set();
  let st;
  try { st = lstatSync(abs); } catch { return []; }
  if (!st.isFile() || st.size > SCAN_MAX) return [];
  let fd;
  try {
    fd = openSync(abs, "r");
    let utf16 = null;
    for (let pos = 0; ; pos += CHUNK) {
      const len = Math.min(CHUNK + OVERLAP, st.size - pos);
      const buf = Buffer.alloc(len);
      let got = 0;
      while (got < len) { const r = readSync(fd, buf, got, len - got, pos + got); if (r <= 0) break; got += r; }
      if (pos === 0) utf16 = buf[0] === 0xff && buf[1] === 0xfe ? "le" : buf[0] === 0xfe && buf[1] === 0xff ? "be" : null;
      windowHits(buf.subarray(0, got), res, pos === 0, utf16, found);
      if (pos + CHUNK >= st.size) break;
    }
  } catch { /* report what was found so far */ } finally { if (fd !== undefined) try { closeSync(fd); } catch { /* closed */ } }
  return [...found].sort();
}

// app tree: node_modules and .git are skipped at any depth; dist and .expo only at the app root (the root dist is scanned
// separately, after the export). A folder named dist or .expo lower down is ordinary source, so it is scanned: a dist folder
// with the built-output rules. The built output itself is scanned with nothing skipped.
function scanTree(root, res, isApp, base = root, out = []) {
  const walk = (dir, top) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (isApp) {
          if (ANY_SKIP.has(e.name)) continue;
          if (top && ROOT_SKIP.has(e.name)) continue;
          if (e.name === "dist") { scanTree(p, DIST_LINE, false, base, out); continue; }
        }
        walk(p, false);
        continue;
      }
      if (e.isFile()) {
        const rules = scanFile(p, res);
        if (rules.length) out.push({ path: relative(base, p).split(sep).join("/"), rules });
      }
    }
  };
  walk(root, true);
  return out;
}

const LIST_MAX = 50, PATH_MAX = 80, LIST_BYTES = 7000;
const PATH_RULES = [...SECRET_LINE, ...DIST_LINE.slice(SECRET_LINE.length - 1)];
// eslint-disable-next-line no-control-regex -- the pattern deliberately matches control characters (sanitiser or secret scrubber)
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff;()]/g;
// a path as shown: a segment that looks like a secret is replaced, controls and list punctuation become "?", capped at 80 characters
function shownPath(p) {
  let t = p.split("/").map((seg) => (PATH_RULES.some((re) => re.test(seg)) ? "[redacted-name]" : seg)).join("/");
  t = t.replace(UNSAFE, "?").replace(/\+(?=\d+ more)/g, "?");
  if (t.length > PATH_MAX) { t = t.slice(0, PATH_MAX - 3); if (/[\ud800-\udbff]$/.test(t)) t = t.slice(0, -1); t += "..."; }
  return t;
}
function gateSecrets(app, exportHash, copyDir) {
  if (exportHash && safeHash(join(app, "dist")) !== exportHash) return { status: "fail", detail: `${CHANGED}: it is not the tree the web-load gate checked, so it was not vouched for` };
  // GP2-13: with a verified copy, scan that (re-hashed now), never a live dist/ that anything could rewrite after the check
  if (copyDir && exportHash && safeHash(join(copyDir, "dist")) !== exportHash) return { status: "fail", detail: `${CHANGED}: the verified copy changed, so it was not vouched for` };
  const src = scanTree(app, SECRET_LINE, true);
  const distPath = copyDir && exportHash ? join(copyDir, "dist") : join(app, "dist");
  const dist = lstatOrNull(distPath);
  const built = dist && dist.isDirectory() ? scanTree(distPath, DIST_LINE, false, copyDir && exportHash ? copyDir : app) : [];
  const all = [...src, ...built].sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
  if (!all.length) return { status: "pass", detail: "no token-shaped text found" };
  const list = [];
  let bytes = 0;
  for (const f of all.slice(0, LIST_MAX)) {
    const e = `${shownPath(f.path)} (${f.rules.join(", ")})`;
    bytes += Buffer.byteLength(e) + 2;
    if (bytes > LIST_BYTES) break;
    list.push(e);
  }
  if (all.length > list.length) list.push(`+${all.length - list.length} more`);
  return { status: "fail", detail: `${all.length} file(s) look like they hold a secret (values not shown)${built.length ? `, ${built.length} in the built output` : ""}: ${list.join("; ")}` };
}

function depNames(pkg) {
  const names = new Set();
  for (const k of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    const d = pkg[k];
    if (d && typeof d === "object" && !Array.isArray(d)) for (const n of Object.keys(d)) names.add(n);
  }
  return [...names];
}

const PLACEHOLDER = /^(todo|tbd|none|fixme|xxx|na)$/i;
function goodReason(r) {
  const compact = r.replace(/[^\p{L}\p{N}]/gu, "");
  return compact.length >= 2 && !PLACEHOLDER.test(compact);
}

function gateDeps(app, names) {
  if (!names.length) return { status: "pass", detail: "no dependencies" };
  const f = join(app, "DEPS.md");
  const st = lstatOrNull(f);
  const have = new Set();
  if (st && st.isFile() && st.size <= FILE_MAX) {
    for (let line of readFileSync(f, "utf8").split(/\r?\n/)) {
      line = line.trim();
      if (!line || line.startsWith("#")) continue;
      if (line.startsWith("|")) line = line.slice(1).replace(/\|\s*$/, ""); // a markdown table row
      const i = line.indexOf("|");
      if (i < 0) continue;
      if (goodReason(line.slice(i + 1))) have.add(line.slice(0, i).replace(/[`\s]/g, "").toLowerCase());
    }
  }
  const missing = names.filter((n) => !have.has(n.toLowerCase())).length;
  return missing ? { status: "fail", detail: `${missing} of ${names.length} dependencies have no "name | reason" line in DEPS.md` } : { status: "pass", detail: `all ${names.length} dependencies have a reason` };
}

// true when every part exists under base, none is a symlink, and the last is a regular file
function plainFile(base, ...parts) {
  let p = base;
  for (let i = 0; i < parts.length; i++) {
    p = join(p, parts[i]);
    const st = lstatOrNull(p);
    if (!st || st.isSymbolicLink()) return false;
    if (i === parts.length - 1 ? !st.isFile() : !st.isDirectory()) return false;
  }
  return true;
}

const NO_LICENCE = /^(unlicen[sc]ed|none|unknown|n\/a)$/i;
function licenceText(v) {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && !Array.isArray(v)) return [v.type, v.name].find((x) => typeof x === "string" && x.trim() !== "") || "";
  return "";
}
// pkgParts: the package folder under the app, as path parts, so "SEE LICENSE IN file" can be checked without following links
function statedLicence(v, app, pkgParts) {
  const t = licenceText(v).trim();
  if (!t || NO_LICENCE.test(t)) return false;
  const m = /^SEE LICEN[SC]E IN\s+(.+)$/i.exec(t);
  if (!m) return true;
  const rel = m[1].trim().split(/[\\/]/).filter((x) => x && x !== ".");
  if (!rel.length || rel.includes("..")) return false;
  return plainFile(app, ...pkgParts, ...rel);
}

function hasLicence(p, app, pkgParts) {
  if (statedLicence(p.license, app, pkgParts)) return true;
  return Array.isArray(p.licenses) && p.licenses.some((x) => statedLicence(x, app, pkgParts));
}

function gateLicences(app, names) {
  if (!names.length) return { status: "pass", detail: "no dependencies" };
  let missing = 0, notInstalled = 0;
  for (const n of names) {
    if (!/^(@[A-Za-z0-9._-]+\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n)) { missing++; continue; }
    const parts = ["node_modules", ...n.split("/")];
    if (!plainFile(app, ...parts, "package.json")) { notInstalled++; continue; } // absent, or reached through a link: never followed
    let p;
    try { p = JSON.parse(readFileSync(join(app, ...parts, "package.json"), "utf8")); } catch { missing++; continue; }
    if (!p || typeof p !== "object" || !hasLicence(p, app, parts)) missing++;
  }
  if (missing) return { status: "fail", detail: `${missing} of ${names.length} installed dependencies state no licence` };
  if (notInstalled) return { status: "pending", detail: `${notInstalled} of ${names.length} dependencies are not installed, so licences are unchecked` };
  return { status: "pass", detail: `all ${names.length} dependencies state a licence` };
}

function checkArgs(flags) {
  if (typeof flags.app !== "string" || !flags.app) throw new Usage("--app DIR is required");
  let runs = 3;
  if ("runs" in flags) {
    if (!/^(10|[1-9])$/.test(flags.runs)) throw new Usage("--runs must be a whole number from 1 to 10");
    runs = Number(flags.runs);
  }
  let timeout = DEFAULT_TIMEOUT;
  const tv = process.env.MVP_GATES_TIMEOUT_MS;
  if (tv !== undefined) {
    if (!/^[1-9][0-9]*$/.test(tv) || Number(tv) > MAX_TIMEOUT) throw new Usage(`MVP_GATES_TIMEOUT_MS must be a whole number of milliseconds from 1 to ${MAX_TIMEOUT}`);
    timeout = Number(tv);
  }
  let loader = null;
  if (process.env.MVP_GATES_LOADER) {
    loader = resolve(process.env.MVP_GATES_LOADER);
    const st = lstatOrNull(loader);
    if (!st || !(st.isFile() || st.isSymbolicLink()) || !existsSync(loader)) throw new Usage("MVP_GATES_LOADER does not point to a module file");
  }
  return { runs, timeout, loader };
}

// the export step deletes <app>/dist, so an app folder that is / or HOME (or holds them, or holds this repo) is never safe
function tooBroad(app) {
  if (dirname(app) === app) return true;
  const repo = realPlace(dirname(dirname(fileURLToPath(import.meta.url))));
  if (app !== repo && inside(app, repo)) return true;
  return [process.env.HOME, homedir()].some((h) => h && inside(app, realPlace(resolve(h))));
}

function loadApp(flags) {
  const given = resolve(flags.app);
  let st;
  try { st = statSync(given); } catch { throw new Usage("the app folder (--app) does not exist"); }
  if (!st.isDirectory()) throw new Usage("--app is not a folder");
  const app = realpathSync(given);
  if (tooBroad(app)) throw new Usage("--app is too broad (the filesystem root, your home folder or a parent of it, or a parent of this tool's repo): nothing was run or deleted");
  const pj = join(app, "package.json");
  let pkg;
  try { pkg = JSON.parse(readFileSync(pj, "utf8").replace(/^\ufeff/, "")); } catch (e) {
    throw new Usage(e && e.code === "ENOENT" ? "no package.json in the app folder" : "package.json in the app folder is not valid JSON");
  }
  if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) throw new Usage("package.json is not a JSON object");
  return { app, pkg };
}

function killSwitch(app) {
  for (const base of [process.cwd(), app]) {
    if (lstatOrNull(join(base, ".claude", "agents.off"))) throw new Refused("the kill switch (.claude/agents.off) is on: nothing was run"); // a dangling link counts
  }
}

function checkOut(flags, app) {
  if (!("out" in flags)) return null;
  const out = resolve(flags.out);
  const st = lstatOrNull(out);
  let dirOk = false;
  try { dirOk = statSync(dirname(out)).isDirectory(); } catch { dirOk = false; }
  if (!dirOk) throw new Usage("the folder for --out does not exist");
  let target = null;
  try { target = statSync(out); } catch { target = null; }
  if (target && target.isDirectory()) throw new Usage("--out is a folder, not a file");
  if (target && !target.isFile()) throw new Usage("--out is not a regular file");
  if (st && !target && !st.isSymbolicLink()) throw new Usage("--out is not usable");
  if (inside(app, realPlace(out))) throw new Usage("--out points inside the app: the tool never writes there");
  return out;
}

function writeAtomic(out, text) {
  const tmp = join(dirname(out), `.${basename(out)}.${process.pid}.tmp`);
  try { writeFileSync(tmp, text); renameSync(tmp, out); } catch { rmSync(tmp, { force: true }); throw new Usage("could not write --out"); }
}

export async function main(argv) {
  let scratch = null;
  const wl = {};
  try {
    const flags = parse(argv);
    const { runs, timeout, loader } = checkArgs(flags);
    const { app, pkg } = loadApp(flags);
    killSwitch(app);
    appRoot = app;
    const out = checkOut(flags, app);
    scratch = mkdtempSync(join(tmpdir(), "mvp-gates-h-"));
    childHome = scratch;
    const names = depNames(pkg);
    const g = {};
    g.typecheck = await gateSingle(pkg, "typecheck", app, timeout);
    g.tests = await gateTests(pkg, app, runs, timeout);
    g["web-load"] = await gateWebLoad(pkg, app, loader, timeout, wl);
    g["expo-go"] = await gateExpoGo(app, timeout);
    g["privacy-secrets"] = gateSecrets(app, wl.exportHash, wl.copyDir);
    if (wl.copyDir) { rmSync(wl.copyDir, { recursive: true, force: true }); wl.copyDir = null; }
    g["privacy-deps"] = gateDeps(app, names);
    g["privacy-licences"] = gateLicences(app, names);
    g["phone-proof"] = { status: "pending", detail: flags["expo-token-present"] ? "device proof is not automated yet" : "needs Expo token" };
    const list = NAMES.map((name) => ({ name, status: g[name].status, detail: g[name].detail }));
    const text = flags.json ? JSON.stringify({ runs, gates: list }, null, 2) + "\n" : list.map((x) => `${x.name} | ${x.status}`).join("\n") + "\n";
    if (out) writeAtomic(out, text);
    process.stdout.write(text);
    return 0;
  } catch (e) {
    if (e instanceof Refused) { process.stderr.write(`${e.message}\n`); return 1; }
    process.stderr.write(`${e instanceof Usage ? e.message : "unexpected failure: nothing was changed beyond dist/"}\n`);
    return 2;
  } finally {
    if (wl.copyDir) rmSync(wl.copyDir, { recursive: true, force: true });
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    childHome = null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
  // end now, once both streams are flushed: a leaked handle (the Playwright path runs in this process) must not keep it alive
  const flush = (s) => new Promise((r) => s.write("", r));
  await Promise.all([flush(process.stdout), flush(process.stderr)]);
  process.exit(code);
}
