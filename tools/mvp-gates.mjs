#!/usr/bin/env node
// mvp-gates: the done-gates for an MVP-o-matic app (docs/mvp-o-matic-plan.md, step 6): Gate A, Gate B and the privacy gate.
//   node tools/mvp-gates.mjs --app DIR [--runs 3] [--out FILE] [--json] [--expo-token-present]
// Prints eight lines `name | pass|fail|pending` (typecheck, tests, web-load, expo-go, privacy-secrets, privacy-deps,
// privacy-licences, phone-proof), the format run-receipt --gates reads. --json prints {runs, gates:[{name,status,detail}]}.
// Exit 0 it ran (a failing gate is in the lines, not the exit code), 1 refused (kill switch .claude/agents.off), 2 usage
// or bad input. One-line reasons on stderr, never a stack. Plain Node, no network, never runs git or gh.
// Children: only `npm run typecheck|test|export:web --ignore-scripts` and scripts/check-expo-go.sh, spawned with argv
// arrays (no shell of ours), a scrubbed env (PATH, HOME, locale, TMPDIR only), detached so a timeout kills the whole
// group, stdio ignored (their output is never read or printed). Timeout per child: MVP_GATES_TIMEOUT_MS (default 5 min).
// Web load: dist/ is deleted, `export:web` runs, then dist/index.html goes to the loader: MVP_GATES_LOADER (a module whose
// default export is async ({file}) => ({ok, errors?})) or, if resolvable, playwright (chromium on file://, network
// aborted; unverified in CI, QA-R2). Neither = pending. Gate B (phone-proof) is always pending. The tool writes inside the
// app only through those children (dist/); --out may not point inside the app. Symlinks in the app are never followed.
import { readFileSync, writeFileSync, renameSync, rmSync, lstatSync, statSync, readdirSync, realpathSync, existsSync, openSync, readSync, closeSync } from "node:fs";
import { resolve, join, dirname, basename, relative, isAbsolute } from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const NAMES = ["typecheck", "tests", "web-load", "expo-go", "privacy-secrets", "privacy-deps", "privacy-licences", "phone-proof"];
const VALUE_FLAGS = new Set(["app", "runs", "out"]);
const BOOL_FLAGS = new Set(["json", "expo-token-present"]);
const DEFAULT_TIMEOUT = 300000;
const FILE_MAX = 5 * 1024 * 1024;
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".expo"]);
const ENV_KEEP = ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TERM"];

const SECRET_LINE = [
  /(api[_-]?key|secret|token|password)\s*[:=]\s*\S{8,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/,
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])[sr]k_live_[A-Za-z0-9]{16,}/,
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/,
  /(AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];
// built output is minified, so the loose keyword rule would trip on code: bare token shapes plus an inlined EXPO_PUBLIC secret
const DIST_LINE = [...SECRET_LINE.slice(1), /EXPO_PUBLIC_\w*(KEY|TOKEN|SECRET|PASSWORD)\w*["']?\s*[:=]\s*["']?[^\s"']{8,}/i];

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

function scrubbedEnv() {
  const env = { CI: "1", npm_config_update_notifier: "false", npm_config_fund: "false", npm_config_audit: "false", EXPO_NO_TELEMETRY: "1" };
  for (const k of ENV_KEEP) if (process.env[k] !== undefined) env[k] = process.env[k];
  return env;
}

// run one child; resolves {code, timedOut}. Never throws. Output is ignored.
function runChild(cmd, args, cwd, timeoutMs) {
  return new Promise((done) => {
    let child;
    let timedOut = false;
    let finished = false;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* group already gone */ }
      done({ code, timedOut });
    };
    let timer;
    try { child = spawn(cmd, args, { cwd, env: scrubbedEnv(), stdio: "ignore", detached: true, shell: false }); } catch { done({ code: null, timedOut: false }); return; }
    timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } }, timeoutMs);
    child.on("error", () => finish(null));
    child.on("exit", (code) => finish(code === null ? -1 : code));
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

async function playwrightLoader(pwPath, file, timeoutMs) {
  const { chromium } = createRequire(import.meta.url)(pwPath);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", () => errors.push("pageerror"));
    page.on("console", (m) => { if (m.type() === "error") errors.push("console"); });
    await page.route("**/*", (r) => (r.request().url().startsWith("file:") ? r.continue() : r.abort()));
    await page.goto(pathToFileURL(file).href, { timeout: timeoutMs });
    await page.waitForTimeout(1500);
    return { ok: errors.length === 0, errors };
  } finally { await browser.close(); }
}

async function gateWebLoad(pkg, app, loaderPath, t) {
  rmSync(join(app, "dist"), { recursive: true, force: true }); // a stale export must not stand in for this one
  if (!hasScript(pkg, "export:web")) return { status: "fail", detail: "no export:web script in package.json" };
  const r = await npmRun("export:web", app, t);
  if (r.timedOut) return { status: "fail", detail: `export:web timeout after ${t} ms` };
  if (r.code !== 0) return { status: "fail", detail: "export:web failed" };
  const dist = lstatOrNull(join(app, "dist"));
  const idx = join(app, "dist", "index.html");
  const st = lstatOrNull(idx);
  if (!dist || !dist.isDirectory() || !st || !st.isFile()) return { status: "fail", detail: "export:web left no dist/index.html" };
  let load = null;
  if (loaderPath) {
    try { load = (await import(pathToFileURL(loaderPath).href)).default; } catch { return { status: "fail", detail: "the loader module failed to load" }; }
    if (typeof load !== "function") return { status: "fail", detail: "the loader has no default function" };
  } else {
    const pw = resolvePlaywright();
    if (!pw) return { status: "pending", detail: "no browser loader: set MVP_GATES_LOADER or install playwright" };
    load = ({ file }) => playwrightLoader(pw, file, t);
  }
  let res;
  let timer;
  try {
    res = await Promise.race([Promise.resolve().then(() => load({ file: idx })), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("t")), t); })]);
  } catch { return { status: "fail", detail: "the loader threw or timed out" }; } finally { clearTimeout(timer); }
  if (!res || typeof res !== "object" || Array.isArray(res) || res.ok !== true) return { status: "fail", detail: "the page did not load cleanly" };
  if (Array.isArray(res.errors) && res.errors.length) return { status: "fail", detail: `the page logged ${res.errors.length} error(s)` };
  return { status: "pass", detail: "page loaded with no errors" };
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

function scanFile(abs, res) {
  let st;
  try { st = lstatSync(abs); } catch { return false; }
  if (!st.isFile() || st.size > FILE_MAX) return false;
  let buf;
  try {
    const fd = openSync(abs, "r");
    buf = Buffer.alloc(st.size);
    try { readSync(fd, buf, 0, st.size, 0); } finally { closeSync(fd); }
  } catch { return false; }
  const use = isText(buf) ? res : res.filter((re) => re !== SECRET_LINE[0]);
  const text = isText(buf) ? buf.toString("utf8") : buf.toString("latin1");
  return text.split(/\r?\n/).some((line) => use.some((re) => re.test(line)));
}

function scanTree(root, res, skip) {
  let hits = 0;
  const walk = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (!skip.has(e.name)) walk(p); continue; }
      if (e.isFile() && scanFile(p, res)) hits++;
    }
  };
  walk(root);
  return hits;
}

function gateSecrets(app) {
  const src = scanTree(app, SECRET_LINE, SKIP_DIRS);
  const dist = lstatOrNull(join(app, "dist"));
  const built = dist && dist.isDirectory() ? scanTree(join(app, "dist"), DIST_LINE, new Set()) : 0;
  const n = src + built;
  if (!n) return { status: "pass", detail: "no token-shaped text found" };
  return { status: "fail", detail: `${n} file(s) look like they hold a secret (values not shown)${built ? `, ${built} in the built output` : ""}` };
}

function depNames(pkg) {
  const names = new Set();
  for (const k of ["dependencies", "devDependencies"]) {
    const d = pkg[k];
    if (d && typeof d === "object" && !Array.isArray(d)) for (const n of Object.keys(d)) names.add(n);
  }
  return [...names];
}

function gateDeps(app, names) {
  if (!names.length) return { status: "pass", detail: "no dependencies" };
  const f = join(app, "DEPS.md");
  const st = lstatOrNull(f);
  const have = new Set();
  if (st && st.isFile() && st.size <= FILE_MAX) {
    for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
      if (!line.trim() || line.trim().startsWith("#")) continue;
      const i = line.indexOf("|");
      if (i < 0) continue;
      if (line.slice(i + 1).trim()) have.add(line.slice(0, i).trim());
    }
  }
  const missing = names.filter((n) => !have.has(n)).length;
  return missing ? { status: "fail", detail: `${missing} of ${names.length} dependencies have no "name | reason" line in DEPS.md` } : { status: "pass", detail: `all ${names.length} dependencies have a reason` };
}

function hasLicence(p) {
  const l = p.license;
  const ok = (v) => (typeof v === "string" && v.trim() !== "") || (v && typeof v === "object" && !Array.isArray(v) && ((typeof v.type === "string" && v.type.trim() !== "") || (typeof v.name === "string" && v.name.trim() !== "")));
  if (ok(l)) return true;
  return Array.isArray(p.licenses) && p.licenses.some(ok);
}

function gateLicences(app, names) {
  if (!names.length) return { status: "pass", detail: "no dependencies" };
  let missing = 0, notInstalled = 0;
  for (const n of names) {
    if (!/^(@[A-Za-z0-9._-]+\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n)) { missing++; continue; }
    const f = join(app, "node_modules", ...n.split("/"), "package.json");
    const st = lstatOrNull(f);
    if (!st || !st.isFile()) { notInstalled++; continue; }
    let p;
    try { p = JSON.parse(readFileSync(f, "utf8")); } catch { missing++; continue; }
    if (!p || typeof p !== "object" || !hasLicence(p)) missing++;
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
    if (!/^[1-9][0-9]*$/.test(tv) || !Number.isSafeInteger(Number(tv))) throw new Usage("MVP_GATES_TIMEOUT_MS must be a positive whole number of milliseconds");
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

function loadApp(flags) {
  const given = resolve(flags.app);
  let st;
  try { st = statSync(given); } catch { throw new Usage("the app folder (--app) does not exist"); }
  if (!st.isDirectory()) throw new Usage("--app is not a folder");
  const app = realpathSync(given);
  const pj = join(app, "package.json");
  let pkg;
  try { pkg = JSON.parse(readFileSync(pj, "utf8").replace(/^﻿/, "")); } catch (e) {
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
  if (st && !target && !st.isSymbolicLink()) throw new Usage("--out is not usable");
  if (inside(app, realPlace(out))) throw new Usage("--out points inside the app: the tool never writes there");
  return out;
}

function writeAtomic(out, text) {
  const tmp = join(dirname(out), `.${basename(out)}.${process.pid}.tmp`);
  try { writeFileSync(tmp, text); renameSync(tmp, out); } catch { rmSync(tmp, { force: true }); throw new Usage("could not write --out"); }
}

export async function main(argv) {
  try {
    const flags = parse(argv);
    const { runs, timeout, loader } = checkArgs(flags);
    const { app, pkg } = loadApp(flags);
    killSwitch(app);
    const out = checkOut(flags, app);
    const names = depNames(pkg);
    const g = {};
    g.typecheck = await gateSingle(pkg, "typecheck", app, timeout);
    g.tests = await gateTests(pkg, app, runs, timeout);
    g["web-load"] = await gateWebLoad(pkg, app, loader, timeout);
    g["expo-go"] = await gateExpoGo(app, timeout);
    g["privacy-secrets"] = gateSecrets(app);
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
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
