#!/usr/bin/env node
// mvp-driver: takes one queued idea in a private MVP-o-matic sandbox through the pipeline to a receipt
// (docs/product/SPEC-MVP-DRIVER.md sections 2, 3 and 12; DRV-PR2). It only orchestrates what already exists: pipeline-run (ledger,
// stop rules, test-first evidence), agent-runner (one model call loop per stage), mvp-intake (queue), mvp-gates, run-receipt,
// mvp-confined-tools and mvp-fake-model (the offline test double). It has no model, network or process code of its own.
//
//   node tools/mvp-driver.mjs run SLUG --root DIR --stages FILE [--resume] [--max-total-usd N] [--max-minutes N] [--target T] [--confine-prefix-file FILE]
//   --confine-prefix-file FILE: a JSON array of non-empty strings, the argv prefix of the confinement (see "Confinement" below); required for a real run.
//   Exit 0 the run reached a receipt (any outcome; a kill switch is a partial receipt, not a refusal), 1 refused (unknown or
//   finished slug, bad idea, a secret in the idea, not a private sandbox, a stopped or running ledger), 2 usage error (bad option or
//   stages file, a missing key variable). One line on stderr, never a stack, never idea text, never a key.
//
//   runDriver({ root, slug, stages, exec, transport, adapters, now, env, tools, io, resume, maxTotalUsd, maxMinutes, target, buildTarget })
//     -> Promise<{ outcome, stopped, stop_reason }>; a refusal rejects with an Error whose message is one line and `exitCode`.
//     stages      PATH of the stages file (providers by env var NAME, one model per stage, caps; the five stages are required)
//     exec        async ({ file, args, cwd, env }) -> { status, stdout, stderr }. The ONLY way any child process starts (pipeline-run,
//                 mvp-intake, run-receipt, mvp-gates, the test command, npm ci, the web export): argv array, no shell, a scrubbed env
//                 (PATH, a scratch HOME, locale, TMPDIR and nothing else, never the model key). Default: a spawn with no shell.
//     transport   agent-runner's transport for every model request (default: the runner's fetch). Wrapped: a host that is not a
//                 provider host of the stages file is refused before sending, and the kill switch and the clock are read before every call.
//     tools       optional ({ dir }) => { read_file, write_file, list_dir }; default the confined tools over ideas/SLUG, with the
//                 files the driver owns (INTAKE.json, ledger.json, gates.json, receipt.json, spec.md, qa.md, README.md, run/...) read-only.
//     target      "web" (default), "native" or any key of buildTarget; anything else is refused before a stage starts.
//     buildTarget { name: async ({ dir, env, io, rel }) -> { artifact } }, merged over { web, native }. env is the host's env without the
//                 model keys (an entry reads its own host secret there); io.exec(file, args, { cwd, env }) starts a child with the
//                 scrubbed env plus the extras given. An entry that throws stops the run (stop = its `stop` word, else build-target-failed).
//
// Files, all inside ideas/SLUG/: INTAKE.json (queue record), ledger.json (only through pipeline-run), gates.json, receipt.json
// (run-receipt --json plus { target, artifact, settings? }), spec.md, qa.md, app/, run/ (transcripts and work files; ideas/SLUG/.gitignore
// holds "run/"). Order at the end: gates.json, then receipt.json, then INTAKE.json finished. Nothing else is written; git and gh are never run.
// Limits: per-stage caps from the stages file, --max-total-usd (default the sum of the stage caps), --max-minutes (default 300). Stop reasons
// the driver itself sets: kill-switch, time-cap, cost-cap, needs-expo-token, build-target-failed, no-app, no-lockfile, gates-did-not-run, and
// "<stage> block failed validation"; a stage's own stop (step-limit, cost-cap, no-usage, invalid-args, failed) is used as is.
// A staff-pm spec with `verdict: cut` ends the run as outcome "no" (receipt outcome_reason and INTAKE reason hold the cut's WHY). The build
// lists each dependency in app/DEPENDENCIES.md as `name | reason` (run-receipt's --deps format); one in package.json with no line stops the run
// (stop "dependencies-unexplained") before npm ci. mvp-gates must list exactly the eight gates; phone-proof is always written pending.
// Output scan (PR4): after every stage, after the web export and before the final write, every file under ideas/SLUG (but the idea's own
// README.md and node_modules; dist/ by exact key only) and every stage reply and transcript is scanned with secret-patterns plus the exact
// value of each held key. A hit deletes the file (a transcript or reply is never written), stops the run "secret-in-output" (partial
// receipt, INTAKE finished partial) and the result's `commit` list is []. The CLI exits 1 for it (fail closed: a host must not commit).
// One run per idea (PR4, PR4b-2): a lock directory in the OS temp dir keyed by the REAL path of the idea folder (never in the sandbox, so it
// cannot be committed) holds the pid; a second run refuses "already running" (exit 1). A lock is stale, and is cleared by an atomic
// rename claim, when its holder is dead or when it has no readable pid record and is older than 60 s; a live holder's lock is never broken.
// SIGTERM and SIGINT end the children, remove the scratch folder and the lock.
// Write safety (PR4b-2, SPEC 13.3): every driver write goes through safeWrite (lstat of each component, no link, O_NOFOLLOW, one hard link);
// a link at any driver-written path stops the run "escape-detected" (at the start: nothing written, commit []); after every child the
// sandbox outside ideas/SLUG is hashed (treeHash) and a difference stops the run "escape-detected" with a partial receipt. Children are a
// process group, killed on timeout, on exit of the child and on a signal; a child's timeout is the smaller of 40 minutes and what
// --max-minutes leaves (stop "time-cap"). A child that setsid()s out of its group is ended only by the PID namespace of the confine prefix:
// an unconfined same-uid daemon is NOT contained, so none of this may be called a sandbox without the prefix.
// Confinement (PR4b-1, SPEC section 13.2): `confinePrefix` is an argv prefix the host supplies (a different uid and PID namespace, for
// example `sudo -n unshare --pid --fork --kill-child --mount-proc setpriv --reuid=U --regid=G --clear-groups --no-new-privs --`).
// Every child that can run generated code (the test command of `pipeline-run prove`, npm ci, the web export or any build-target child,
// mvp-gates) starts as [...prefix, "env", "-i", K=V..., file, ...args]; the driver's own tools (pipeline-run, mvp-intake, run-receipt)
// do not. Fail closed: the real transport (none injected) with no prefix refuses "children are not confined" before anything is
// written; and with a prefix, BEFORE any other child or write, a self-test runs one prefixed probe (see selfTest below). A probe that
// exits non-zero, or cannot run, refuses "confinement self-test failed". Linux only (the probe reads /proc).
// Not here (later PRs, see HANDOFF): real GitHub io (PR5).
import { readFileSync, writeFileSync, renameSync, mkdirSync, lstatSync, mkdtempSync, rmSync, existsSync, readdirSync, chmodSync, openSync, closeSync, fstatSync, ftruncateSync, writeSync, readSync, readlinkSync, realpathSync, constants as fsc } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve, dirname, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadStageConfig, runStage, defaultTransport } from "./agent-runner.mjs";
import { confinedTools, TOOL_DEFS } from "./mvp-confined-tools.mjs";
import { settingsOf } from "./mvp-intake.mjs";
import { STAGES } from "./pipeline-run.mjs";
import { checkSpec } from "./check-spec.mjs";
import { SECRET_LINE, joinedViews } from "./secret-patterns.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const MARKER = ".mvp-sandbox.json";
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DEFAULT_MAX_MINUTES = 300;
const CHILD_TIMEOUT_MS = 40 * 60 * 1000;
const TOOL_NAMES = TOOL_DEFS.map((t) => t.name);
// The eight done-gates of ADR-004, in the order mvp-gates prints them. A stopped run lists them all as pending.
export const GATE_NAMES = ["typecheck", "tests", "web-load", "expo-go", "privacy-secrets", "privacy-deps", "privacy-licences", "phone-proof"];
// The generated test command: tests-pre writes test/*.test.mjs, run with the same command red (before build) and green (after).
// Needs Node 21 or later (the runner expands the glob itself, there is no shell).
const TEST_COMMAND = [process.execPath, "--test", "test/**/*.test.mjs"];
// Files in ideas/SLUG a model must not write (the driver and pipeline-run own them); the model may still read all but run/.
const OWNED = new Set(["intake.json", "status.md", "readme.md", "gates.json", "receipt.json", "spec.md", "qa.md", ".gitignore", "run"]);

export class DriverError extends Error {
  constructor(message, exitCode) {
    super(oneLine(message));
    this.exitCode = exitCode;
    this.stack = this.message; // no frames, ever
  }
}
const oneLine = (s, n = 240) => String(s ?? "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n) || "the driver stopped";
const refuse = (m) => new DriverError(m, 1);
const usage = (m) => new DriverError(m, 2);

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const lst = (p) => { try { return lstatSync(p); } catch { return null; } };
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };

function positive(v, what) {
  if (v === undefined) return undefined;
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) throw usage(`${what} must be a number above 0`);
  return n;
}

// A stop word an entry may name; anything else becomes build-target-failed. Never the text of the error.
const stopWord = (e) => (e && typeof e.stop === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(e.stop) ? e.stop : "build-target-failed");
const targetStop = (stop) => Object.assign(new Error(stop), { stop });

async function webBuild({ io, rel }) {
  const r = await io.exec("npx", ["expo", "export", "--platform", "web"]);
  if (r.status !== 0) throw targetStop("web-export-failed");
  return { artifact: `${rel}/dist` };
}
// The native stub (SPEC section 12): needs the host's Expo token, and even with it builds nothing until native is written.
async function nativeBuild({ env }) {
  if (typeof env.EXPO_TOKEN !== "string" || !env.EXPO_TOKEN) throw targetStop("needs-expo-token");
  return { artifact: "" };
}

// Children run as their own process group (detached) so that a timeout, the child's exit and a signal to the driver end the whole group,
// including a background process the child started without setsid (PS-R7). A child that setsid()s out of the group is NOT reached by this:
// only the PID namespace of the confine prefix ends it (SPEC 13.1: an unconfined same-uid daemon is not contained).
const liveGroups = new Set();
let exitSweepOn = false;
function killGroup(pid, sig = "SIGKILL") {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try { process.kill(-pid, sig); return true; } catch (e) {
    // A root-owned member (sudo) cannot be SIGKILLed by another uid: ask it to stop, sudo relays SIGTERM and the namespace goes with it.
    if (e && e.code === "EPERM" && sig === "SIGKILL") { try { process.kill(-pid, "SIGTERM"); } catch { /* gone */ } }
    return false;
  }
}
function sweepGroups() { for (const pid of liveGroups) killGroup(pid); liveGroups.clear(); }

export function defaultExec({ file, args = [], cwd, env, timeoutMs }) {
  return new Promise((done) => {
    let out = "";
    let err = "";
    let child;
    const cap = 8 * 1024 * 1024;
    let over = false;
    let finished = false;
    let timer = null;
    let grace = null;
    const finish = (status) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(grace);
      if (child && child.pid) { killGroup(child.pid); liveGroups.delete(child.pid); }
      done({ status, stdout: out, stderr: err });
    };
    try { child = spawn(file, args, { cwd, env, shell: false, detached: true, stdio: ["ignore", "pipe", "pipe"] }); } catch { done({ status: 127, stdout: "", stderr: "could not start the program" }); return; }
    if (child.pid) liveGroups.add(child.pid);
    if (!exitSweepOn) { exitSweepOn = true; process.on("exit", sweepGroups); }
    const limit = Math.min(CHILD_TIMEOUT_MS, Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : CHILD_TIMEOUT_MS);
    timer = setTimeout(() => {
      over = true;
      killGroup(child.pid);
      grace = setTimeout(() => finish(124), 5000); // the pipes did not close: give up on them, the group was signalled
    }, limit);
    child.stdout.on("data", (d) => { if (out.length < cap) out += d; });
    child.stderr.on("data", (d) => { if (err.length < cap) err += d; });
    child.on("error", () => { err = "could not start the program"; finish(127); });
    child.on("exit", () => { killGroup(child.pid); }); // whatever the child left running in its group goes with it
    child.on("close", (code) => finish(over ? 124 : code ?? 1));
  });
}

// The argv that runs `file args` behind a confine prefix: [...prefix.slice(1), "env", "-i", K=V..., file, ...args] for exec file prefix[0].
// The child env travels as K=V after `env -i`, so the prefix process (sudo, unshare) is started with PATH only and never sees the
// driver's environment. Nothing secret may be in env or args: sudo copies the whole command line into SUDO_COMMAND.
const goodPrefix = (p) => Array.isArray(p) && p.length > 0 && p.every((w) => typeof w === "string" && w.length > 0);
export function confinedCommand(prefix, file, args = [], env = {}) {
  if (!goodPrefix(prefix)) throw new TypeError("the confine prefix must be a non-empty array of non-empty strings");
  const kv = Object.entries(env).filter(([k, v]) => k && !k.includes("=") && typeof v === "string").map(([k, v]) => `${k}=${v}`);
  return [prefix[0], ...prefix.slice(1), "env", "-i", ...kv, file, ...args];
}
export function confinedExec({ prefix, exec = defaultExec } = {}) {
  if (!goodPrefix(prefix)) throw new TypeError("the confine prefix must be a non-empty array of non-empty strings");
  return ({ file, args = [], cwd, env = {}, timeoutMs }) => {
    const [first, ...rest] = confinedCommand(prefix, file, args, env);
    const own = { PATH: typeof env.PATH === "string" && env.PATH ? env.PATH : "/usr/local/bin:/usr/bin:/bin" };
    for (const k of Object.keys(env)) if (k === "LANG" || k.startsWith("LC_")) own[k] = String(env[k]);
    return exec({ file: first, args: rest, cwd, env: own, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  };
}

// The self-test (SPEC 13.2 point 4 and 5). The driver holds a stand-in secret the way it holds the model key: a HOLDER process of the
// driver's own uid keeps a random canary in its environment, its command line, its heap and an open file. The probe runs as a prefixed
// child and exits 0 only if it (1) runs as another uid than the driver, (2) can read no /proc/PID/environ or cmdline of any process it
// can see that holds the canary, and (3) cannot read the environ of the driver, its ancestors or the holder (their PIDs are handed in:
// from outside the PID namespace they do not exist, and from another uid they are unreadable). Not a trust in the prefix: a prefix of
// just `env` fails (1) and (2); the unconfined control that proves the probe can see is tests/mvp-driver-confine.test.mjs DRV-37.
// The canary is not a secret and travels by file, never by argv; it is the probe's input, not what protects the key.
const PROBE_SRC = `const fs=require("node:fs");const [file,uid,targets]=process.argv.slice(1);
if(!fs.existsSync("/proc/self/environ")||typeof process.getuid!=="function"){console.error("no /proc or no uid here");process.exit(3)}
const c=Buffer.from(fs.readFileSync(file,"utf8").trim());const bad=[];const rd=(p)=>{try{return fs.readFileSync(p)}catch{return null}};
if(process.getuid()===Number(uid))bad.push("the code user is the driver's user");
for(const t of targets.split(",").filter(Boolean)){if(Number(t)===process.pid)continue;const e=rd("/proc/"+t+"/environ");if(e&&e.length)bad.push("it can read the environ of pid "+t)}
for(const p of fs.readdirSync("/proc").filter((n)=>/^[0-9]+$/.test(n))){if(Number(p)===process.pid)continue;for(const f of ["environ","cmdline"]){const b=rd("/proc/"+p+"/"+f);if(b&&b.includes(c))bad.push("it can read the canary in "+f+" of pid "+p)}}
if(bad.length){console.error(bad[0]+(bad.length>1?" (and "+(bad.length-1)+" more)":""));process.exit(1)}`;
const HOLDER_SRC = `const fs=require("node:fs");const keep=[process.argv[1],process.env.DRV_CANARY];const fd=fs.openSync(process.argv[2],"r");
process.stdout.write("ready\\n");process.stdin.resume();process.stdin.on("end",()=>process.exit(0));setInterval(()=>keep.length+fd,1<<30)`;

function ancestorPids() {
  const out = [process.pid];
  try {
    for (let p = process.ppid, n = 0; p > 1 && n < 64; n++) {
      out.push(p);
      const m = /PPid:\s*(\d+)/.exec(readFileSync(`/proc/${p}/status`, "utf8"));
      p = m ? Number(m[1]) : 0;
    }
  } catch { /* the chain ends where /proc cannot be read */ }
  return out;
}

function startHolder(dir, canary) {
  return new Promise((done) => {
    const f = join(dir, "holder.txt");
    let child = null;
    const fin = (v) => { clearTimeout(t); done(v); };
    const t = setTimeout(() => { try { child && child.kill("SIGKILL"); } catch { /* gone */ } fin(null); }, 10000);
    try {
      writeFileSync(f, canary, { mode: 0o600 });
      child = spawn(process.execPath, ["-e", HOLDER_SRC, canary, f], { env: { PATH: process.env.PATH ?? "", DRV_CANARY: canary }, shell: false, stdio: ["pipe", "pipe", "ignore"] });
    } catch { fin(null); return; }
    let seen = "";
    child.stdout.on("data", (d) => { seen += d; if (seen.includes("ready")) fin({ pid: child.pid, stop: () => { try { child.kill("SIGKILL"); } catch { /* gone */ } } }); });
    child.on("error", () => fin(null));
    child.on("close", () => fin(null));
  });
}

export async function runDriver(opts = {}) {
  const { exec = defaultExec, transport, adapters = {}, now = () => new Date(), env = process.env, tools, io, resume = false, buildTarget = {} } = opts;
  if (typeof now !== "function") throw usage("now must be a function returning a Date");
  const confinePrefix = opts.confinePrefix === undefined ? [] : opts.confinePrefix;
  if (!Array.isArray(confinePrefix) || (confinePrefix.length > 0 && !goodPrefix(confinePrefix))) throw usage("the confine prefix must be a list of non-empty words");
  const confined = confinePrefix.length > 0;

  // ---- 1. options and the stages file: usage errors (exit 2) before anything is read from the sandbox ----
  const maxTotalOpt = positive(opts.maxTotalUsd, "--max-total-usd");
  const maxMinutes = positive(opts.maxMinutes, "--max-minutes") ?? DEFAULT_MAX_MINUTES;
  if (typeof opts.root !== "string" || !opts.root) throw usage("--root is required");
  if (typeof opts.stages !== "string" || !opts.stages) throw usage("--stages is required");
  let sc;
  try { sc = loadStageConfig(opts.stages); } catch (e) { throw usage(e && e.name === "ConfigError" ? e.message : "the stages file could not be read"); }
  const hosts = new Set();
  const keyNames = new Set();
  let stageCaps = 0;
  for (const name of STAGES) {
    const st = sc.stages[name];
    if (!st) throw usage(`the stages file has no "${name}" stage`);
    if (typeof st.max_cost_usd === "number") stageCaps += st.max_cost_usd;
    if (st.adapter !== undefined) {
      if (typeof adapters[st.adapter] !== "function") throw usage(`no adapter named "${String(st.adapter).slice(0, 40)}" was provided for stage "${name}"`);
      continue;
    }
    for (const t of st.tools || []) if (!TOOL_NAMES.includes(t && t.name)) throw usage(`stage "${name}" lists a tool that is not one of ${TOOL_NAMES.join(", ")}`);
    const pv = sc.providers[st.provider];
    hosts.add(new URL(pv.base_url).hostname);
    keyNames.add(pv.api_key_env);
  }
  for (const k of keyNames) if (typeof env[k] !== "string" || !env[k]) throw usage(`environment variable ${k} is not set`);
  const modelKeys = [...keyNames].map((k) => env[k]);
  const redact = (t) => modelKeys.reduce((a, k) => a.split(k).join("[redacted]"), String(t ?? ""));
  const maxTotalUsd = maxTotalOpt ?? stageCaps;

  // ---- 2. the sandbox, the target and the idea: refusals (exit 1), nothing written yet ----
  const root = resolve(opts.root);
  const marker = lst(join(root, MARKER));
  const m = marker && marker.isFile() && marker.size < 4096 ? readJson(join(root, MARKER)) : null;
  if (!m || m.version !== 1 || m.private !== true) throw refuse("no private sandbox here: run mvp-sandbox init with --private-confirmed first");
  const table = { web: webBuild, native: nativeBuild, ...(isObj(buildTarget) ? buildTarget : {}) };
  const target = opts.target === undefined ? "web" : opts.target;
  if (typeof target !== "string" || !Object.hasOwn(table, target) || typeof table[target] !== "function") throw refuse("unknown --target: use web, native or a target the host provides");
  const slug = opts.slug;
  if (typeof slug !== "string" || slug.length < 3 || slug.length > 40 || !SLUG.test(slug)) throw refuse("that is not an idea name in this sandbox");
  const ideasDir = join(root, "ideas");
  const ideaDir = join(ideasDir, slug);
  for (const d of [ideasDir, ideaDir]) { const s = lst(d); if (!s || s.isSymbolicLink() || !s.isDirectory()) throw refuse(`no idea named ${slug} in this sandbox's queue`); }
  // PS-R3 / DRV-43: a link at any path the driver writes or reads is a stop, found before the driver reads or writes that path.
  if (linkAtDriverPath(ideaDir)) return { outcome: "partial", stopped: true, stop_reason: "escape-detected", commit: [] };
  if (lockHeld(ideaDir)) throw refuse(`ideas/${slug} is already running`);
  const intakeFile = join(ideaDir, "INTAKE.json");
  const is = lst(intakeFile);
  const rec = is && is.isFile() && is.size < 65536 ? readJson(intakeFile) : null;
  if (!isObj(rec) || rec.version !== 1 || rec.slug !== slug || !["queued", "started", "finished", "aborted"].includes(rec.status)) throw refuse(`no idea named ${slug} in this sandbox's queue`);
  if (rec.status === "finished" || rec.status === "aborted") throw refuse(`ideas/${slug} is already ${rec.status}`);
  if (rec.status === "started" && !resume) throw refuse(`ideas/${slug} is already started: pass --resume to continue it`);
  const ledgerPath = join(ideaDir, "ledger.json");
  if (lst(ledgerPath) && !resume) throw refuse(`ideas/${slug} already has a run: pass --resume to continue it`);

  // Fail closed: the real model transport never runs with children that can read the key (SPEC 13.2 point 4). A kill switch that is on
  // ends the run before any request or child (DRV-11), so it is not a refusal; it is read once here and drive() takes the kill path from
  // this reading, so removing the switch in between cannot open an unconfined run.
  const killed = () => [root, process.cwd()].some((b) => lst(join(b, ".claude", "agents.off")) !== null);
  const killedAtStart = killed();
  if (!confined && transport === undefined && !killedAtStart) throw refuse("children are not confined: pass --confine-prefix-file (the real model transport needs it)");

  const releaseLock = acquireLock(ideaDir, slug);
  let scratch;
  const cleanup = () => {
    if (scratch) { try { rmSync(scratch, { recursive: true, force: true }); } catch { /* files the code user made may not be ours to remove */ } }
    releaseLock();
  };
  // PS-R6/R7: SIGTERM or SIGINT (a cancelled job) ends the children, removes the scratch folder and the lock, then lets the signal do its work.
  const onSignal = (sig) => () => { sweepGroups(); cleanup(); process.removeListener("SIGTERM", onTerm); process.removeListener("SIGINT", onInt); process.kill(process.pid, sig); };
  const onTerm = onSignal("SIGTERM");
  const onInt = onSignal("SIGINT");
  process.on("SIGTERM", onTerm);
  process.on("SIGINT", onInt);
  try {
    scratch = mkdtempSync(join(tmpdir(), "mvp-driver-"));
    mkdirSync(join(scratch, "tmp"));
    // The scratch dir is the confined children's HOME and TMPDIR: the code user must be able to use it. It holds nothing but their scratch.
    if (confined) for (const d of [scratch, join(scratch, "tmp")]) chmodSync(d, 0o1777);
    return await drive();
  } catch (e) {
    if (e instanceof DriverError) throw e;
    throw new DriverError("the driver failed unexpectedly", 1); // never e.code or e.message: either can hold the key
  } finally {
    process.removeListener("SIGTERM", onTerm);
    process.removeListener("SIGINT", onInt);
    cleanup();
  }

  async function drive() {
    // ---- the clock and the limits (read before the first child: a child's timeout is what is left of --max-minutes) ----
    const t0 = now().getTime();
    const elapsedMin = () => Math.max(0, (now().getTime() - t0) / 60000);
    let capHit = false; // a child was killed because the run's time ran out
    const guard = () => (killed() ? "kill-switch" : capHit || elapsedMin() > maxMinutes ? "time-cap" : null);
    const spent = (j) => STAGES.reduce((t, s) => t + (j.stages[s] && typeof j.stages[s].cost_usd === "number" ? j.stages[s].cost_usd : 0), 0);

    // ---- escape checks (PS-R3 layer 2): the driver never trusts the tree after a child ran ----
    let escaped = false;
    const escape = () => Object.assign(new Error("escape-detected"), { stop: "escape-detected" });
    const linkCheck = () => { if (!escaped && linkAtDriverPath(ideaDir)) throw escape(); };
    // The sandbox outside ideas/SLUG. The host's kill switch (.claude/agents.off) is the one file that is allowed to appear while a run goes on.
    const outsideHash = () => {
      const cd = join(root, ".claude");
      const st = lst(cd);
      const claude = st && st.isDirectory() ? treeHash(cd, { skip: (rel) => rel === "agents.off" }) : st ? "not-a-folder" : EMPTY_TREE;
      return `${treeHash(root, { skip: (rel) => rel === `ideas/${slug}` || rel === ".claude" })}:${claude}`;
    };
    let outsideBase = null;
    const rebase = () => { outsideBase = outsideHash(); };
    const outsideCheck = () => { if (!escaped && outsideBase !== null && outsideHash() !== outsideBase) throw escape(); };
    // Every driver write goes through the one helper: lstat of each component, no link, O_NOFOLLOW, one hard link.
    const put = (rel, data) => safeWrite(ideaDir, rel, data);
    const putJson = (rel, v) => put(rel, `${JSON.stringify(v, null, 2)}\n`);
    // A driver file is read only after the links are checked again (spec.md goes to the model, so a link there would be a leak).
    const rj = (p) => { linkCheck(); return readJson(p); };

    // ---- children: every one through exec, argv only, a scrubbed env ----
    const childEnv = (extra = {}) => {
      const e = { PATH: typeof env.PATH === "string" && env.PATH ? env.PATH : "/usr/local/bin:/usr/bin:/bin", HOME: scratch, TMPDIR: join(scratch, "tmp") };
      for (const k of Object.keys(env)) if (k === "LANG" || k.startsWith("LC_")) e[k] = String(env[k]);
      for (const [k, v] of Object.entries(extra)) if (typeof v === "string" && !modelKeys.some((mk) => v.includes(mk))) e[k] = v;
      return e;
    };
    const cexec = confined ? confinedExec({ prefix: confinePrefix, exec }) : exec;
    // behind: this child can run generated code, so it goes behind the confine prefix (when there is one).
    // trusted: the driver's own queue tool, which legitimately writes outside ideas/SLUG; the outside hash is taken again after it.
    const run = async (file, args, { cwd = scratch, extra, behind = false, trusted = false } = {}) => {
      let r;
      const e = childEnv(extra);
      linkCheck();
      if (trusted) outsideCheck();
      // QA-R4: sudo copies the whole command line into SUDO_COMMAND, so a held key must never be in argv or in the env words.
      if (behind && confined && [file, ...args, ...Object.values(e)].some((w) => modelKeys.some((k) => String(w).includes(k)))) return { status: 126, stdout: "", stderr: "refused: a secret would be on a command line" };
      const left = Math.max(1000, Math.ceil((maxMinutes - elapsedMin()) * 60000) + 250); // what --max-minutes leaves; the child gets the smaller of that and 40 min
      try { r = await (behind ? cexec : exec)({ file, args, cwd, env: e, timeoutMs: Math.min(CHILD_TIMEOUT_MS, left) }); } catch { r = null; }
      if (left < CHILD_TIMEOUT_MS && r && r.status === 124) capHit = true;
      // DRV-42/44: after every child, a link at a driver path or any change outside ideas/SLUG ends the run.
      linkCheck();
      if (trusted) rebase(); else outsideCheck();
      return { status: r && Number.isInteger(r.status) ? r.status : 1, stdout: String((r && r.stdout) ?? ""), stderr: redact((r && r.stderr) ?? "") };
    };
    const tool = (name, args, o = {}) => run(process.execPath, [join(HERE, name), ...args], o);
    rebase();
    // The test command of prove runs generated code inside pipeline-run (which is the driver's own tool), so the prefix is put on the command itself.
    const testCommand = () => (confined ? confinedCommand(confinePrefix, TEST_COMMAND[0], TEST_COMMAND.slice(1), childEnv()) : TEST_COMMAND);
    const pr = (args) => tool("pipeline-run.mjs", args);
    const firstLine = (r, fallback) => oneLine(r.stderr.split("\n").find((l) => l.trim()) || fallback);
    const hostEnv = Object.fromEntries(Object.entries(env).filter(([k, v]) => !keyNames.has(k) && typeof v === "string" && !modelKeys.some((mk) => v.includes(mk))));
    const entryIo = { ...(isObj(io) ? io : {}), exec: (file, args, o = {}) => run(file, args, { cwd: o.cwd, extra: o.env, behind: true }) };

    // ---- the self-test: before any other child, any request and any write (SPEC 13.2 points 4 and 5) ----
    if (confined) {
      const canary = randomBytes(16).toString("hex");
      const holder = await startHolder(scratch, canary);
      let probe = { status: 1, stderr: "the probe could not start" };
      if (holder) {
        try {
          const cf = join(scratch, "canary.txt");
          writeFileSync(cf, canary, { mode: 0o644 });
          probe = await run(process.execPath, ["-e", PROBE_SRC, cf, String(typeof process.getuid === "function" ? process.getuid() : -1), [...ancestorPids(), holder.pid].join(",")], { behind: true });
        } finally { holder.stop(); }
      }
      if (probe.status !== 0) throw refuse(`confinement self-test failed: ${firstLine(probe, "the probe did not run")}`);
    }

    // ---- the idea ----
    const readme = join(ideaDir, "README.md");
    const chk = await tool("mvp-intake.mjs", ["check", "--idea-file", readme]);
    if (chk.status !== 0) throw refuse(firstLine(chk, "the idea file was refused"));
    let settings = null;
    try { settings = settingsOf(readFileSync(readme, "utf8")); } catch (e) { throw refuse(e.message); }

    const statusOf = async () => {
      const r = await pr(["status", "--ledger", ledgerPath, "--json"]);
      let j = null;
      try { j = JSON.parse(r.stdout); } catch { j = null; }
      if (r.status !== 0 || !isObj(j) || !isObj(j.stages)) throw refuse("the ledger of this idea cannot be read");
      return j;
    };
    let led = null;
    if (lst(ledgerPath)) {
      led = await statusOf();
      if (led.stopped) throw refuse(`the run of ${slug} is stopped (${oneLine(led.stop_reason, 60)}): ${led.stop_reason === "plan-limit" ? "clear it with pipeline-run resume" : "a stopped run is not restarted"}`);
    }

    // ---- from here the driver writes, only inside ideas/SLUG ----
    const runDir = join(ideaDir, "run");
    const prepare = () => {
    linkCheck();
    const rs = lst(runDir);
    if (rs && (rs.isSymbolicLink() || !rs.isDirectory())) throw refuse("ideas/SLUG/run is not a folder");
    if (!rs) mkdirSync(runDir, { mode: 0o755 });
    // SPEC 13.2 point 3, the simplest safe form: the code user writes only app/ and test/ (sticky, so it cannot touch a file it does not own);
    // ideas/SLUG and every driver file in it stay the driver's and are not writable by anyone else. The driver cannot know the code user's
    // group, so these two folders are open to every user: harmless because the folders hold only model-written code, and the box is the host's.
    if (confined) {
      for (const d of ["app", "test"]) {
        const p = join(ideaDir, d);
        const st = lst(p);
        if (st && (st.isSymbolicLink() || !st.isDirectory())) throw refuse(`ideas/SLUG/${d} is not a folder`);
        if (!st) mkdirSync(p, { mode: 0o755 });
        chmodSync(p, 0o1777);
      }
    }
    const gi = join(ideaDir, ".gitignore");
    const gs = lst(gi);
    if (gs && !gs.isFile()) throw refuse("ideas/SLUG/.gitignore is not a file");
    const giText = gs ? readFileSync(gi, "utf8") : "";
    if (!/^run\/\s*$/m.test(giText)) put(".gitignore", `${giText}${giText && !giText.endsWith("\n") ? "\n" : ""}run/\n`);
    };

    let stop = null; // the machine reason the run ends on, or null
    const stopRun = async (reason) => {
      if (capHit && reason !== "secret-in-output" && reason !== "escape-detected") reason = "time-cap"; // a child killed for the clock is the clock's stop
      stop = stop ?? reason;
      await pr(["stop", "--ledger", ledgerPath, "--reason", reason]);
    };
    // The output scan. scanTree deletes every file that holds a secret and says whether it found one.
    const scanTree = () => {
      let hit = false;
      const walk = (dir, rel, exactOnly) => {
        let names = [];
        try { names = readdirSync(dir); } catch { return; }
        for (const n of names) {
          const p = join(dir, n);
          const st = lst(p);
          if (!st || st.isSymbolicLink()) continue;
          if (st.isDirectory()) { if (n !== "node_modules") walk(p, `${rel}${n}/`, exactOnly || n === "dist"); continue; }
          if (!st.isFile() || (rel === "" && n === "README.md")) continue;
          let text = "";
          try { text = readFileSync(p).subarray(0, SCAN_BYTES).toString("utf8"); } catch { continue; }
          if (leaks(text, modelKeys, exactOnly)) { hit = true; try { rmSync(p, { force: true }); } catch { /* best effort */ } }
        }
      };
      walk(ideaDir, "", false);
      return hit;
    };
    const leakedStop = async () => { await stopRun("secret-in-output"); return stop; };
    let started = rec.status === "started";
    let artifact = "";
    const post = rj(join(runDir, "post-build.json"));
    if (isObj(post) && typeof post.artifact === "string") artifact = post.artifact;

    const initLedger = async () => {
      if (lst(ledgerPath)) return;
      const r = await pr(["init", "--ledger", ledgerPath, "--lane", "logic", "--touches", "non-live"]);
      if (r.status !== 0) throw refuse(firstLine(r, "could not start the ledger"));
    };

    // Runs first inside the escape guard; resolves to a result when the run ends here (kill switch), else undefined.
    const begin = async () => {
      prepare();
      if (killedAtStart || killed()) {
        await initLedger();
        await stopRun("kill-switch");
        return finalize();
      }
      if (!started) {
        const q = await tool("mvp-intake.mjs", ["queue", "next", "--root", root, "--slug", slug], { trusted: true });
        if (q.status !== 0) throw refuse(firstLine(q, "the queue refused to start this idea"));
        started = true;
      }
      await initLedger();
      led = await statusOf();
      return undefined;
    };

    const txt = (name) => { try { linkCheck(); return readFileSync(join(ideaDir, name), "utf8"); } catch (e) { if (e && e.stop) throw e; return ""; } };
    const taskFor = (name) => {
      const spec = txt("spec.md");
      const gates = rj(join(ideaDir, "gates.json"));
      const gateLines = isObj(gates) && Array.isArray(gates.gates) ? gates.gates.map((g) => `- ${g.name}: ${g.status}`).join("\n") : "- not run";
      const intro = { "staff-pm": "You are the staff PM. Turn the idea below into a scoped spec. End your reply with one fenced block labelled spec in the studio spec format (verdict, bet, step, criterion, risk and handoff lines).",
        "tests-pre": "Write the failing tests first. Use write_file to create test files under test/ named NAME.test.mjs that run with `node --test`. Do not write the app yet. Reply with one line saying what you wrote.",
        build: "Build the app with write_file under app/ so the tests in test/ pass. Do not edit the tests. Reply with one line saying what you built.",
        verify: "Check the work: read the files you need with read_file and list_dir. End your reply with one fenced block labelled qa: a verdict line (green, red, flaky or blocked) and suite lines.",
        pr: "Write the pull request text for this work: a title line and a short plain body." }[name];
      if (name === "staff-pm") return `${intro}\n\nIDEA\n${txt("README.md")}`;
      if (name === "verify") return `${intro}\n\nGATES SO FAR\n${gateLines}\n\nSPEC\n${spec}`;
      return `${intro}\n\nSPEC\n${spec}`;
    };
    const guardedTools = () => {
      const base = typeof tools === "function" ? tools({ dir: ideaDir }) : confinedTools({ dir: ideaDir });
      const first = (a) => String((a && a.path) ?? "").split(/[\\/]+/).filter((s) => s && s !== ".")[0]?.toLowerCase();
      const owned = (a) => { const f = first(a); return f !== undefined && (OWNED.has(f) || f.startsWith("ledger.json")); };
      return {
        read_file: (a) => (first(a) === "run" ? Promise.reject(new Error("that folder is the driver's")) : base.read_file(a)),
        write_file: (a) => (owned(a) ? Promise.reject(new Error("that file belongs to the driver")) : base.write_file(a)),
        list_dir: (a) => base.list_dir(a),
      };
    };

    let tripped = null;
    const egress = egressGuard({ hosts: [...hosts], transport: transport ?? defaultTransport });
    const wrapped = async (req) => {
      const g = guard();
      if (g) { tripped = tripped ?? g; throw new Error("the run is stopping"); }
      return egress(req);
    };



    const oneStage = async (name) => {
      const g = guard() || (spent(led) > maxTotalUsd ? "cost-cap" : null);
      if (g) { await stopRun(g); return g; }
      if (led.stages[name].state === "pending") {
        if (name === "build" && !rj(ledgerPath)?.evidence?.red) {
          // QA-R6: a tests-pre that wrote no test file has not done test-first; do not call the card built.
          if (!hasTests(ideaDir)) { await stopRun("no-tests"); return stop; }
          const p = await pr(["prove", "red", "--ledger", ledgerPath, "--root", ideaDir, "--", ...testCommand()]);
          if (p.status !== 0) { await stopRun("prove-failed"); return stop; }
        }
        const s = await pr(["start", name, "--ledger", ledgerPath]);
        if (s.status !== 0) { const again = guard(); await stopRun(again || "pipeline-refused"); return stop; }
      }
      tripped = null;
      let res;
      try {
        res = await runStage({ stagesConfig: sc, stage: name, task: taskFor(name), tools: guardedTools(), transport: wrapped, now, env, adapters });
      } catch { await stopRun(`${name}-error`); return stop; }
      // Scan before anything of the model's reply is written: a leaking reply or transcript is never put on disk.
      const replyText = strs([res.transcript, res.final, res.receipt]).join("\n");
      let replyLeak = leaks(replyText, modelKeys, false);
      // DRV-18: a staff-pm "cut" whose WHY holds the held key is still a "no" (the key is redacted out of every file, the card shows the
      // standard reason). Only that case, and only when nothing is left that looks like a secret once the key is taken out.
      if (replyLeak && name === "staff-pm" && isCut(res.final) && !leaks(redact(replyText), modelKeys, false)) replyLeak = false;
      if (scanTree() || replyLeak) return leakedStop();
      put(`run/${name}.jsonl`, redact(`${res.transcript.map((x) => JSON.stringify(x)).join("\n")}\n`));
      if (tripped) { await stopRun(tripped); return stop; }
      const block = redact(res.final).trim() ? redact(res.final) : `(no final text: the ${name} stage ended with ${res.stop})`;
      const blockFile = join(runDir, `${name}.block.md`);
      const rowFile = join(runDir, `${name}.row.json`);
      put(`run/${name}.block.md`, `${block}\n`);
      putJson(`run/${name}.row.json`, res.receipt);
      const d = await pr(["done", name, "--ledger", ledgerPath, "--block", blockFile, "--receipt", rowFile]);
      if (d.status === 0) {
        if (name === "staff-pm") put("spec.md", `${block}\n`);
        if (name === "verify") put("qa.md", `${block}\n`);
        led = await statusOf();
        return null;
      }
      const after = await statusOf().catch(() => null);
      let reason;
      if (d.status !== 1) reason = `${name}-record-failed`;
      else if (res.stop !== "done") reason = res.stop;
      else if (after && after.stopped && /verdict/.test(String(after.stop_reason))) reason = oneLine(after.stop_reason, 80);
      else reason = `${name} block failed validation`;
      if (!after || !after.stopped) await stopRun(reason);
      stop = reason;
      return reason;
    };

    // app/DEPENDENCIES.md: `name | reason` per line (blank and # lines skipped). Returns { list } or { bad } (a one-line problem).
    const readDependencies = (appDir) => {
      const f = join(appDir, "DEPENDENCIES.md");
      const st = lst(f);
      const list = [];
      if (st && st.isFile() && st.size < 65536) {
        for (const raw of readFileSync(f, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
          const line = raw.trim();
          if (!line || line.startsWith("#")) continue;
          const s = line.replace(/^\|/, "").replace(/\|$/, "").trim();
          const k = s.indexOf("|");
          const name = (k < 0 ? "" : s.slice(0, k)).trim().replace(/^`+|`+$/g, "").trim();
          const reason = k < 0 ? "" : s.slice(k + 1).trim();
          if (!name || !reason) return { bad: "a dependency line in app/DEPENDENCIES.md needs a name and a reason" };
          list.push({ name: redact(name), reason: redact(reason) });
        }
      }
      const pj = readJson(join(appDir, "package.json"));
      if (isObj(pj)) {
        const declared = ["dependencies", "devDependencies", "optionalDependencies"].flatMap((k) => (isObj(pj[k]) ? Object.keys(pj[k]) : []));
        const named = new Set(list.map((d) => d.name));
        const missing = declared.filter((n) => !named.has(n));
        if (missing.length) return { bad: `package.json lists a dependency with no reason in app/DEPENDENCIES.md (${oneLine(missing.slice(0, 3).join(", "), 80)})` };
      }
      return { list };
    };

    const installDeps = async (appDir) => {
      if (!existsSync(join(appDir, "package.json"))) return null;
      if (!existsSync(join(appDir, "package-lock.json"))) return "no-lockfile";
      const r = await run("npm", ["ci", "--ignore-scripts"], { cwd: appDir, behind: true });
      return r.status === 0 ? null : "install-failed";
    };

    const postBuild = async () => {
      const g = guard();
      if (g) { await stopRun(g); return g; }
      if (!rj(ledgerPath)?.evidence?.green) {
        const p = await pr(["prove", "green", "--ledger", ledgerPath, "--root", ideaDir, "--", ...testCommand()]);
        if (p.status !== 0) { await stopRun("prove-failed"); return stop; }
      }
      const appDir = join(ideaDir, "app");
      const as = lst(appDir);
      if (!as || as.isSymbolicLink() || !as.isDirectory() || readdirSync(appDir).length === 0) { await stopRun("no-app"); return stop; }
      const deps = readDependencies(appDir);
      if (deps.bad) { await stopRun("dependencies-unexplained"); return stop; }
      put("run/dependencies.txt", deps.list.map((d) => `${d.name} | ${d.reason}`).join("\n") + (deps.list.length ? "\n" : ""));
      const bad = await installDeps(appDir);
      if (bad) { await stopRun(bad); return stop; }
      try {
        const out = await table[target]({ dir: appDir, env: hostEnv, io: { ...entryIo, exec: (file, args, o = {}) => run(file, args, { cwd: o.cwd ?? appDir, extra: o.env, behind: true }) }, rel: `ideas/${slug}/app` });
        const a = isObj(out) ? out.artifact : "";
        artifact = typeof a === "string" && a.length <= 300 && !/[\r\n]/.test(a) ? redact(a) : "";
      } catch (e) { await stopRun(stopWord(e)); return stop; }
      if (scanTree()) return leakedStop();
      // mvp-gates runs the generated app, so it runs behind the prefix; the code user cannot write ideas/SLUG, so it writes to the scratch
      // dir and the driver copies the result in (gates.json is only ever written by the driver).
      const gateOut = confined ? join(scratch, "gates.json") : join(ideaDir, "gates.json");
      const gr = await tool("mvp-gates.mjs", ["--app", appDir, "--json", "--out", gateOut], { behind: true });
      const gj = readJson(gateOut);
      if (confined && isObj(gj)) putJson("gates.json", gj);
      const shaped = isObj(gj) && Array.isArray(gj.gates) && gj.gates.length === GATE_NAMES.length
        && gj.gates.every((g, i) => isObj(g) && g.name === GATE_NAMES[i] && ["pass", "fail", "pending"].includes(g.status));
      if (gr.status !== 0 || !shaped) {
        putJson("gates.json", pendingGates("the gates did not run"));
        await stopRun("gates-did-not-run");
        return stop;
      }
      // No tool can prove a phone: phone-proof stays pending whatever the gates tool printed.
      const pp = gj.gates.find((g) => g.name === "phone-proof");
      if (pp.status !== "pending") {
        pp.status = "pending";
        pp.detail = "needs a real phone";
        putJson("gates.json", gj);
      }
      putJson("run/post-build.json", { target, artifact });
      return null;
    };

    // ---- the stage loop: pipeline-run's order, one model call loop per stage ----
    const go = async () => {
      const early = await begin();
      if (early) return early;
      for (const name of STAGES) {
        const state = led.stages[name].state;
        if (state !== "done" && state !== "skipped") {
          const r = await oneStage(name);
          if (r) return finalize();
        }
        if (name === "build" && !existsSync(join(runDir, "post-build.json"))) {
          if (await postBuild()) return finalize();
        }
      }
      return finalize();
    };
    // An escape (a link at a driver path, a write outside ideas/SLUG) ends the run. When the driver's own files are intact it still writes the
    // stop and a partial receipt (commit []); when a link sits at one of them it writes nothing at all and just says so.
    const onEscape = async () => {
      const bare = { outcome: "partial", stopped: true, stop_reason: "escape-detected", commit: [] };
      stop = null;
      if (linkAtDriverPath(ideaDir) || !lst(ledgerPath)) { stop = "escape-detected"; return bare; }
      escaped = true;
      try { await stopRun("escape-detected"); return await finalize(); } catch { return bare; }
    };
    return go().catch((e) => (e && e.stop === "escape-detected" && !(e instanceof DriverError) ? onEscape() : Promise.reject(e)));

    // ---- the end: gates.json, then receipt.json, then INTAKE.json finished ----
    async function finalize() {
      // The last scan, before gates, receipt or INTAKE are written.
      let leaked = scanTree() || stop === "secret-in-output";
      if (leaked && stop !== "secret-in-output") { stop = "secret-in-output"; await pr(["stop", "--ledger", ledgerPath, "--reason", "secret-in-output"]); }
      linkCheck();
      if (!lst(join(ideaDir, "gates.json"))) putJson("gates.json", pendingGates("not run: the run stopped before the checks"));
      const depsFile = join(runDir, "dependencies.txt");
      const r = await tool("run-receipt.mjs", ["--ledger", ledgerPath, "--elapsed-min", elapsedMin().toFixed(2), "--gates", join(ideaDir, "gates.json"), "--idea", slug, ...(lst(depsFile) && stop !== "dependencies-unexplained" ? ["--deps", depsFile] : []), "--json"]);
      let rc = null;
      try { rc = JSON.parse(r.stdout); } catch { rc = null; }
      if (r.status !== 0 || !isObj(rc)) throw new DriverError(`the receipt could not be written: ${firstLine(r, "run-receipt failed")}`, 1);
      const stopped = rc.stopped === true;
      const reason = stopped ? stop ?? (typeof rc.stop_reason === "string" ? rc.stop_reason : "stopped") : null;
      // A staff-pm cut is a "no": the WHY of the first cut line is the outcome reason (never a line that held the model key).
      let outcome = rc.outcome;
      let outcomeReason = rc.outcome_reason;
      if (stopped && /^staff-pm verdict cut\b/.test(String(reason))) {
        let why = "";
        try { const sp = checkSpec(readFileSync(join(runDir, "staff-pm.block.md"), "utf8")).spec; why = sp && sp.verdict === "cut" && sp.cuts[0] ? String(sp.cuts[0].reason ?? "") : ""; } catch { why = ""; }
        const safe = redact(why);
        outcome = "no";
        outcomeReason = oneLine(safe !== why || !safe.trim() ? "the staff PM cut this idea" : safe, 200);
      }
      let receipt = { ...rc, outcome, outcome_reason: outcomeReason, ...(stopped ? { stop_reason: reason } : {}), target, artifact, ...(settings ? { settings } : {}) };
      if (leaks(JSON.stringify(receipt, null, 2), modelKeys, false)) {
        leaked = true;
        stop = "secret-in-output";
        receipt = { outcome: "partial", outcome_reason: "a secret was found in the output", stopped: true, stop_reason: "secret-in-output", target, artifact: "" };
        outcome = "partial";
        outcomeReason = receipt.outcome_reason;
      }
      putJson("receipt.json", receipt);
      if (started) {
        const f = await tool("mvp-intake.mjs", ["queue", "finish", slug, "--root", root, "--outcome", outcome, ...(outcome === "complete" ? [] : ["--reason", oneLine(outcome === "no" ? outcomeReason : reason ?? outcomeReason, 200)])], { trusted: true });
        if (f.status !== 0) throw new DriverError(`the queue record could not be finished: ${firstLine(f, "mvp-intake failed")}`, 1);
      }
      const finalStopped = leaked ? true : stopped;
      const finalReason = leaked ? "secret-in-output" : reason;
      return { outcome, stopped: finalStopped, stop_reason: finalReason, commit: leaked || escaped ? [] : commitList() };
    }
    function commitList() {
      const out = [];
      const walk = (dir, rel) => {
        let names = [];
        try { names = readdirSync(dir); } catch { return; }
        for (const n of names.sort()) {
          const p = join(dir, n);
          const st = lst(p);
          if (!st || st.isSymbolicLink()) continue;
          if (st.isDirectory()) { if (!(rel === "" && n === "run") && n !== "node_modules") walk(p, `${rel}${n}/`); continue; }
          if (st.isFile() && !/\.(tmp|lock|pid)$/.test(n)) out.push(`ideas/${slug}/${rel}${n}`);
        }
      };
      walk(ideaDir, "");
      return out;
    }
  }
}

const isCut = (text) => { try { const sp = checkSpec(String(text)).spec; return !!sp && sp.verdict === "cut"; } catch { return false; } };
const SCAN_BYTES = 4 * 1024 * 1024;
const strs = (v, out = []) => {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strs(x, out);
  else if (isObj(v)) for (const x of Object.values(v)) strs(x, out);
  return out;
};
// True when the text holds a held key (exact, or with its whitespace taken out) or matches a secret pattern, one line or joined lines.
// exactOnly: a generated bundle (dist/) is only checked for the held keys, since minified code trips the line patterns.
function leaks(text, keys, exactOnly) {
  const t = String(text);
  if (keys.some((k) => t.includes(k))) return true;
  if (keys.some((k) => k.length >= 8 && t.replace(/\s+/g, "").includes(k))) return true;
  if (exactOnly) return false;
  const lines = t.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (SECRET_LINE.some((re) => re.test(lines[i]))) return true;
    for (const [v] of joinedViews(lines, i)) if (SECRET_LINE.some((re) => re.test(v))) return true;
  }
  return false;
}

function hasTests(ideaDir) {
  const walk = (d, depth) => {
    let names = [];
    try { names = readdirSync(d); } catch { return false; }
    for (const n of names) {
      const st = lst(join(d, n));
      if (!st || st.isSymbolicLink()) continue;
      if (st.isFile() && n.endsWith(".test.mjs")) return true;
      if (st.isDirectory() && depth < 4 && walk(join(d, n), depth + 1)) return true;
    }
    return false;
  };
  return walk(join(ideaDir, "test"), 0);
}

// Wraps a transport: a request to a host that is not in `hosts` (or whose URL carries credentials or does not parse) is refused by
// throwing a one-line Error BEFORE the inner transport is called. `.sent` lists the hosts actually sent to.
export function egressGuard({ hosts, transport }) {
  const allowed = new Set([...hosts].map((h) => String(h).toLowerCase()));
  const sent = [];
  const guarded = async (req) => {
    let host = null;
    try { const u = new URL(req && req.url); host = u.username || u.password ? null : u.hostname.toLowerCase(); } catch { host = null; }
    if (!host || !allowed.has(host)) throw new Error("that host is not a provider host in the stages file");
    if (!sent.includes(host)) sent.push(host);
    return transport(req);
  };
  guarded.sent = sent;
  return guarded;
}

// ---------- write safety (PS-R3 layer 2, DRV-42 to DRV-44) ----------
const escapeStop = (what) => Object.assign(new Error(`escape-detected: ${what}`), { stop: "escape-detected" });
const underDir = (p, base) => p === base || p.startsWith(base.endsWith(sep) ? base : base + sep);
// The real path of an open descriptor (Linux /proc); elsewhere the realpath of the path that was opened (weaker, and the driver is Linux only).
const fdRealPath = (fd, fallback) => { try { return readlinkSync(`/proc/self/fd/${fd}`); } catch { try { return realpathSync(fallback); } catch { return null; } } };

// Writes `data` to ideaDir/rel and nothing else. A link anywhere on the way (a parent or the target), a folder, or a file with another hard
// link is refused with an Error whose `stop` is "escape-detected" and nothing is written. Missing folders are made one at a time with an
// lstat after each. The target is opened O_NOFOLLOW without O_TRUNC, checked on the descriptor (regular file, one link, real path under
// the idea folder) and only then truncated, so a hard link to a file outside is never emptied.
export function safeWrite(ideaDir, rel, data) {
  if (typeof rel !== "string" || !rel || rel.includes("\0") || rel.startsWith("/") || rel.startsWith("\\") || /^[A-Za-z]:/.test(rel)) throw escapeStop("not a relative path");
  const parts = rel.split("/");
  if (parts.some((x) => !x || x === "." || x === "..")) throw escapeStop("bad path");
  const top = lst(ideaDir);
  if (!top || top.isSymbolicLink() || !top.isDirectory()) throw escapeStop("the idea folder is not a folder");
  let base;
  try { base = realpathSync(ideaDir); } catch { throw escapeStop("the idea folder cannot be resolved"); }
  let cur = ideaDir;
  for (const name of parts.slice(0, -1)) {
    cur = join(cur, name);
    let st = lst(cur);
    if (!st) {
      try { mkdirSync(cur, { mode: 0o755 }); } catch (e) { if (!e || e.code !== "EEXIST") throw e; }
      st = lst(cur);
    }
    if (!st || st.isSymbolicLink() || !st.isDirectory()) throw escapeStop("a parent folder is a link or not a folder");
  }
  const target = join(cur, parts[parts.length - 1]);
  const ts = lst(target);
  if (ts && (ts.isSymbolicLink() || !ts.isFile() || ts.nlink > 1)) throw escapeStop("the target is a link, a folder or has another hard link");
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
  let fd;
  try { fd = openSync(target, fsc.O_WRONLY | fsc.O_CREAT | (fsc.O_NOFOLLOW || 0), 0o644); } catch (e) {
    if (e && (e.code === "ELOOP" || e.code === "EISDIR" || e.code === "ENOTDIR")) throw escapeStop("the target is a link or a folder");
    throw e;
  }
  try {
    const fs2 = fstatSync(fd);
    const real = fdRealPath(fd, target);
    if (!fs2.isFile() || fs2.nlink > 1 || !real || !underDir(real, base)) throw escapeStop("the opened file is not the idea folder's own");
    ftruncateSync(fd, 0);
    let off = 0;
    while (off < bytes.length) off += writeSync(fd, bytes, off, bytes.length - off);
  } finally { closeSync(fd); }
}

// A hash of everything under `dir`: path, type, mode, size, content of regular files, target of links, in sorted order. skip(rel) true leaves a
// path (and everything below it) out; rel is "/"-separated. An entry that cannot be read is hashed by its error code, so a chmod shows too.
export function treeHash(dir, { skip = () => false } = {}) {
  const h = createHash("sha256");
  const add = (...parts) => { for (const x of parts) { const b = Buffer.from(String(x)); h.update(`${b.length}:`); h.update(b); } };
  const fileDigest = (p) => {
    const d = createHash("sha256");
    const fd = openSync(p, fsc.O_RDONLY | (fsc.O_NOFOLLOW || 0));
    try {
      const buf = Buffer.allocUnsafe(1 << 20);
      for (let n = readSyncChunk(fd, buf); n > 0; n = readSyncChunk(fd, buf)) d.update(buf.subarray(0, n));
    } finally { closeSync(fd); }
    return d.digest("hex");
  };
  const walk = (d, rel) => {
    let names;
    try { names = readdirSync(d).sort(); } catch (e) { add("E", rel, e && e.code); return; }
    for (const n of names) {
      const r = rel ? `${rel}/${n}` : n;
      if (skip(r)) continue;
      const p = join(d, n);
      let st;
      try { st = lstatSync(p); } catch (e) { add("E", r, e && e.code); continue; }
      const mode = st.mode & 0o7777;
      if (st.isSymbolicLink()) { let t; try { t = readlinkSync(p); } catch (e) { t = `E${e && e.code}`; } add("L", r, t); }
      else if (st.isDirectory()) { add("D", r, mode); walk(p, r); }
      else if (st.isFile()) { let dg; try { dg = fileDigest(p); } catch (e) { dg = `E${e && e.code}`; } add("F", r, mode, st.size, dg); }
      else add("O", r, mode);
    }
  };
  walk(dir, "");
  return h.digest("hex");
}
const EMPTY_TREE = createHash("sha256").digest("hex"); // what treeHash gives an empty folder
const readSyncChunk = (fd, buf) => { try { return readSync(fd, buf, 0, buf.length, null); } catch { return 0; } };

// The names in ideas/SLUG that the driver writes or reads (and the model's prompt comes from): a link at any of them, or at a name that
// begins with one (a tool's temp file), or at any entry of run/, is an escape. Returns the offending name or null.
const DRIVER_NAMES = ["ledger.json", "INTAKE.json", "gates.json", "receipt.json", "spec.md", "qa.md", ".gitignore", "README.md", "run"];
function linkAtDriverPath(ideaDir) {
  let names = [];
  try { names = readdirSync(ideaDir); } catch { return null; }
  for (const n of names) {
    if (!DRIVER_NAMES.some((d) => n === d || (n.startsWith(d) && d !== "run" && d !== "README.md"))) continue;
    const st = lst(join(ideaDir, n));
    if (st && st.isSymbolicLink()) return n;
  }
  const rd = join(ideaDir, "run");
  const rs = lst(rd);
  if (rs && rs.isDirectory()) {
    let inner = [];
    try { inner = readdirSync(rd); } catch { inner = []; }
    for (const n of inner) { const st = lst(join(rd, n)); if (st && st.isSymbolicLink()) return `run/${n}`; }
  }
  return null;
}

// ---------- the one-run lock (PS-R6) ----------
// One run per idea. The lock is a directory in the OS temp dir named by a hash of the idea folder's REAL path (nothing in the sandbox, and
// every spelling of one sandbox shares it). It holds the pid. A lock is stale when its holder is dead, or when it has no readable pid record
// and nothing in it has changed for 60 s (killed between mkdir and the pid write, or garbage). A stale lock is broken under a second
// directory lock (`.break`) that only one process can hold, by an atomic rename to a private name; a lock whose holder is alive is never broken.
const LOCK_STALE_MS = 60 * 1000;
export function lockPath(ideaDir) {
  let real;
  try { real = realpathSync(ideaDir); } catch { real = resolve(ideaDir); }
  return join(tmpdir(), `mvp-driver-${createHash("sha256").update(real).digest("hex").slice(0, 24)}.lock`);
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return !(e && e.code === "ESRCH"); }
}
function lockIsStale(lp) {
  const st = lst(lp);
  if (!st) return false;
  const rec = join(lp, "pid");
  const rs = st.isDirectory() ? lst(rec) : null;
  if (rs && rs.isFile() && rs.size < 64) {
    let pid = Number.NaN;
    try { pid = Number(readFileSync(rec, "utf8").trim()); } catch { pid = Number.NaN; }
    if (Number.isInteger(pid) && pid > 0) return !pidAlive(pid);
  }
  const touched = Math.max(st.mtimeMs, rs ? rs.mtimeMs : 0);
  return Date.now() - touched > LOCK_STALE_MS;
}
const lockHeld = (ideaDir) => { const lp = lockPath(ideaDir); return lst(lp) !== null && !lockIsStale(lp); };
export function acquireLock(ideaDir, slug) {
  const lp = lockPath(ideaDir);
  const busy = () => refuse(`ideas/${slug} is already running`);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      mkdirSync(lp);
    } catch (e) {
      if (!e || e.code !== "EEXIST") throw refuse("could not take the run lock");
      if (!lockIsStale(lp)) throw busy();
      breakStale(lp, busy);
      continue;
    }
    try { writeFileSync(join(lp, "pid"), `${process.pid}\n`, { flag: "wx" }); } catch { try { rmSync(lp, { recursive: true, force: true }); } catch { /* best effort */ } throw refuse("could not take the run lock"); }
    return () => {
      let mine = true;
      try { mine = Number(readFileSync(join(lp, "pid"), "utf8").trim()) === process.pid; } catch { mine = true; }
      if (mine) { try { rmSync(lp, { recursive: true, force: true }); } catch { /* best effort */ } }
    };
  }
  throw busy();
}
// Only one process at a time is in here. Inside, the lock is judged again (it may have been replaced by a live one), then moved away by an
// atomic rename to a private name and removed. A `.break` folder left by a process that died inside is itself cleared after 60 s.
function breakStale(lp, busy) {
  const gate = `${lp}.break`;
  try { mkdirSync(gate); } catch (e) {
    if (!e || e.code !== "EEXIST") throw refuse("could not clear a stale run lock");
    const gs = lst(gate);
    if (gs && Date.now() - gs.mtimeMs > LOCK_STALE_MS) { try { rmSync(gate, { recursive: true, force: true }); } catch { /* best effort */ } return; }
    throw busy();
  }
  try {
    if (lockIsStale(lp)) {
      const claim = `${lp}.claim-${process.pid}-${randomBytes(4).toString("hex")}`;
      try { renameSync(lp, claim); } catch (e) { if (!e || e.code !== "ENOENT") throw refuse("could not clear a stale run lock"); return; }
      try { rmSync(claim, { recursive: true, force: true }); } catch { /* best effort */ }
    }
  } finally { try { rmSync(gate, { recursive: true, force: true }); } catch { /* best effort */ } }
}

function pendingGates(detail) {
  return { runs: 0, gates: GATE_NAMES.map((name) => ({ name, status: "pending", detail })) };
}

// ---------- CLI ----------
const USAGE = "usage: mvp-driver.mjs run SLUG --root DIR --stages FILE [--resume] [--max-total-usd N] [--max-minutes N] [--target web|native] [--confine-prefix-file FILE]";
const VALUE_FLAGS = new Set(["root", "stages", "max-total-usd", "max-minutes", "target", "confine-prefix-file"]);

export async function main(argv, deps = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { process.stdout.write(`${USAGE}\n`); return 0; }
  const fail = (m, code) => { process.stderr.write(`${oneLine(m)}\n`); return code; };
  if (argv[0] !== "run") return fail(USAGE, 2);
  const flags = {};
  const pos = [];
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--resume") flags.resume = true;
    else if (a.startsWith("--")) {
      const k = a.slice(2);
      if (!VALUE_FLAGS.has(k)) return fail(`unknown flag ${a.slice(0, 40).replace(/[^\x20-\x7e]/g, "?")}. ${USAGE}`, 2);
      if (i + 1 >= argv.length) return fail(`--${k} needs a value`, 2);
      flags[k] = argv[++i];
    } else pos.push(a);
  }
  if (pos.length !== 1) return fail(`run needs exactly one idea name. ${USAGE}`, 2);
  if (flags.root === undefined) return fail(`--root is required. ${USAGE}`, 2);
  if (flags.stages === undefined) return fail(`--stages is required. ${USAGE}`, 2);
  let confinePrefix;
  if (flags["confine-prefix-file"] !== undefined) {
    try { confinePrefix = JSON.parse(readFileSync(flags["confine-prefix-file"], "utf8")); } catch { return fail("--confine-prefix-file must name a readable JSON file", 2); }
    if (!goodPrefix(confinePrefix)) return fail("--confine-prefix-file must hold a JSON array of non-empty strings (the confine prefix)", 2);
  }
  try {
    const r = await runDriver({
      root: flags.root, ...(confinePrefix ? { confinePrefix } : {}), slug: pos[0], stages: flags.stages, resume: flags.resume === true, maxTotalUsd: flags["max-total-usd"], maxMinutes: flags["max-minutes"],
      target: flags.target, ...deps,
    });
    if (r.stop_reason === "secret-in-output") return fail("a secret was found in the output: the receipt is written, nothing may be committed", 1);
    if (r.stop_reason === "escape-detected") return fail("the run wrote or linked outside its folder: nothing may be committed", 1);
    process.stdout.write(r.stopped ? `partial: stopped (${oneLine(r.stop_reason, 80)})\n` : `${r.outcome}\n`);
    return 0;
  } catch (e) {
    if (e instanceof DriverError) return fail(e.message, e.exitCode);
    return fail("the driver failed unexpectedly", 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
