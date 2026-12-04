#!/usr/bin/env node
// mvp-driver: takes one queued idea in a private MVP-o-matic sandbox through the pipeline to a receipt
// (docs/product/SPEC-MVP-DRIVER.md sections 2, 3 and 12; DRV-PR2). It only orchestrates what already exists: pipeline-run (ledger,
// stop rules, test-first evidence), agent-runner (one model call loop per stage), mvp-intake (queue), mvp-gates, run-receipt,
// mvp-confined-tools and mvp-fake-model (the offline test double). It has no model, network or process code of its own.
//
//   node tools/mvp-driver.mjs run SLUG --root DIR --stages FILE [--resume] [--max-total-usd N] [--max-minutes N] [--target T] [--confine-prefix-file FILE]
//                                [--commit-list FILE]
//   node tools/mvp-driver.mjs verify-list FILE --root DIR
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
//                 The driver's own children get a HOME and TMPDIR only the driver can enter; children that run generated code get the scratch HOME
//                 the code user can write (PS-R13: git, run by pipeline-run, reads $HOME/.gitconfig).
//     transport   agent-runner's transport for every model request (default: the runner's fetch). Wrapped: a host that is not a
//                 provider host of the stages file is refused before sending, and the kill switch and the clock are read before every call.
//     tools       optional ({ dir }) => { read_file, write_file, list_dir }; default the confined tools over ideas/SLUG, with the
//                 files the driver owns (INTAKE.json, ledger.json, gates.json, receipt.json, spec.md, qa.md, README.md, run/...) read-only.
//     target      "web" (default), "native" or any key of buildTarget; anything else is refused before a stage starts.
//     buildTarget { name: async ({ dir, env, io, rel }) -> { artifact } }, merged over { web, native }. env is MINIMAL (PS-R8): PATH, HOME,
//                 TMPDIR and the locale, plus EXPO_TOKEN for `native` only, plus the host values of the names the entry DECLARES with a
//                 `secretEnv: ["NAME", ...]` property on the entry function (QA-R1; each declared value is also held by the scan).
//                 io.exec(file, args, { cwd, env }) starts a child with the scrubbed env plus extras, bounded to those same names.
//                 An entry that throws stops the run (stop = its `stop` word, else build-target-failed).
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
// Output scan v2 (PR4, PR4b-3, SPEC 13.3 PS-R2 and PS-R8): a backstop, not the control (the confinement is). The held set is every model key
// plus every env value of 8+ characters that is not on the child allow-list, not a path, not on the reviewed benign-name list (a secret-looking
// name is always held), plus the values a build entry declares. Each held value gets a variant set (raw, whitespace-stripped, base64 at 3
// alignments, base64url, hex, URL-encoded, reversed, UTF-16). Every file under ideas/SLUG (README.md too; not node_modules) is streamed in 1 MiB
// chunks that overlap by the longest variant, as one stream in sorted path order (a key split across two files is seen), gzip members are
// decompressed (64 MiB cap), and every file and folder NAME is matched. Over 32 MiB a file, over 256 MiB the tree, or a gzip that expands past
// the cap stops the run "scan-too-large" (never "unscanned"). dist/ gets the variant scan but not the line patterns (minified code trips them).
// A hit deletes the file (a transcript or reply is never written), stops the run "secret-in-output" (partial receipt, INTAKE finished
// partial) and `commit` is []. README.md is kept byte-identical to what it was at the start (restored; a held value in the change is
// "secret-in-output", else "escape-detected"). Scans run after every stage, after prove (red and green), after npm ci, after the web export,
// after the gates, before the receipt, and last of all after the receipt and the queue record, right before the commit list. The CLI exits
// 1 for each of these stops (fail closed: a host must not commit).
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
// The commit list (PR4b-4, SPEC 13.3 PS-R4, DRV-51 to DRV-54): --commit-list FILE (outside ideas/SLUG by real path, else exit 2 and nothing touched)
// writes, only for exit 0 and only after the last scan, the final `commit` paths (relative to --root, "/"-separated, one per line, sorted by the
// plain string sort of the whole path) and FILE.sha256 (`<sha256>  <path>` per listed path, `sha256sum -c` format, written first). On any other
// exit FILE and FILE.sha256 are removed (a stale pair is also removed at the start). verify-list FILE --root DIR re-checks them (exit 0, 1 or 2,
// one line). A listed path that fails badPathName() stops the run "bad-path-name" (CLI exit 1, commit []); node_modules/, dist/ and run/ are never
// listed and not checked. .gitignore gets node_modules/, dist/, run/. A sandbox whose .git/config holds a git credential is refused before request 1.
// Not here (later PRs, see HANDOFF): real GitHub io (PR5).
import { readFileSync, writeFileSync, renameSync, unlinkSync, mkdirSync, lstatSync, statSync, mkdtempSync, rmSync, existsSync, readdirSync, chmodSync, openSync, closeSync, fstatSync, ftruncateSync, writeSync, readSync, readlinkSync, realpathSync, constants as fsc } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve, dirname, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadStageConfig, runStage, defaultTransport, costMicro, worstCaseMicro, INTERIM_LABEL } from "./agent-runner.mjs";
import { messagesUsage, DEFAULT_MAX_TOKENS } from "./agent-protocol-messages.mjs";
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
// PS-R15: only a regular file of sane size is read (a FIFO a generated test planted would block the whole event loop, so no timer or signal
// handler could run; a link is not followed). Anything else reads as "not there".
const JSON_CAP = 8 * 1024 * 1024;
const readJson = (p) => { try { const st = lstatSync(p); if (!st.isFile() || st.size > JSON_CAP) return null; return JSON.parse(readFileSync(p, "utf8").replace(/^\uFEFF/, "")); } catch { return null; } };

// PS-R4 / DRV-53: the names a commit list may hold. Letters, digits and . _ - / plus ( ) [ ] @ + ~ (real Expo and npm names: (tabs)/, [id].tsx,
// +not-found.tsx, @scope; decision 20), no empty, "." or ".." component, none that starts with ":" (git pathspec magic) or "-" (an option), and
// no ".git" component (a nested repo). The host runs git with literal pathspecs, so ( ) [ ] are never a glob. Anything else is bad (fail closed).
const PATH_CHARS = /^[A-Za-z0-9._()[\]@+~/-]+$/;
export function badPathName(rel) {
  if (typeof rel !== "string" || rel.length === 0 || !PATH_CHARS.test(rel)) return true;
  return rel.split("/").some((c) => c === "" || c === "." || c === ".." || c[0] === ":" || c[0] === "-" || c.toLowerCase() === ".git");
}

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

// ---------- spend (ANT-PR2, docs/product/SPEC-MVP-ANTHROPIC.md 3.4 and 3.5) ----------
// A stage on the Messages protocol is metered: a weekly cap and a per-run cap (both in the stages file's `spend` block), a start gate, a worst-case
// gate before every request, integer micro-dollar accounting, and a ledger FILE (one JSON file per ISO week, outside the sandbox) that the
// host fetches and pushes. The driver reads and writes that file by path and never holds a repo token.
const MICRO = 1e6;
const WEEKLY_CEILING_USD = 100; // Chase's ceiling: a weekly cap of 100 or more is refused
export function isoWeekOf(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7)); // the Thursday of this ISO week decides its year
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return `${y}-W${String(w).padStart(2, "0")}`;
}
// The `spend` block: numbers only. Weekly 0 is the rollback switch (every run refused, exit 1); a missing, non-number, negative or 100+ value is a usage error.
function checkSpend(sp) {
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  if (!isObj(sp) || !num(sp.weekly_usd) || !num(sp.per_run_usd)) throw usage("the stages file needs spend.weekly_usd and spend.per_run_usd as numbers for a stage on the Messages protocol");
  if (sp.weekly_usd === 0) throw refuse("cost-cap: spend.weekly_usd is 0, so runs are switched off");
  if (sp.weekly_usd < 0 || sp.weekly_usd >= WEEKLY_CEILING_USD) throw usage(`spend.weekly_usd must be above 0 and below ${WEEKLY_CEILING_USD}`);
  if (!(sp.per_run_usd > 0) || sp.per_run_usd > sp.weekly_usd) throw usage("spend.per_run_usd must be above 0 and no more than spend.weekly_usd");
  return { weeklyUsd: sp.weekly_usd, perRunUsd: sp.per_run_usd };
}
// The ledger file must not be inside the sandbox (the code user and a commit could reach it there), by real path.
function ledgerOutsideRoot(file, root) {
  const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const abs = resolve(file);
  return !underDir(join(real(dirname(abs)), abs.slice(dirname(abs).length + 1)), real(root));
}
// Reads this week's ledger. Fail closed (exit 1, one line, no content echoed): missing, not a regular file, not JSON, wrong shape, another week,
// or a cost that is not a whole non-negative number of micro-dollars. A new week's file is the host's empty { week, entries: [] }.
function readSpendLedger(file, week) {
  const st = lst(file);
  if (!st || !st.isFile()) throw refuse("cost-cap: the spend ledger is missing or is not a plain file, so no run starts");
  const j = readJson(file);
  if (!isObj(j) || typeof j.week !== "string" || !Array.isArray(j.entries)) throw refuse("cost-cap: the spend ledger is not readable, so no run starts");
  if (j.week !== week) throw refuse(`cost-cap: the spend ledger is for another week than ${week}, so no run starts`);
  let micro = 0;
  for (const e of j.entries) {
    if (!isObj(e) || !Number.isSafeInteger(e.cost_micro_usd) || e.cost_micro_usd < 0) throw refuse("cost-cap: the spend ledger holds a cost that is not a whole number of micro-dollars, so no run starts");
    micro += e.cost_micro_usd;
  }
  if (!Number.isSafeInteger(micro)) throw refuse("cost-cap: the spend ledger total is not usable, so no run starts");
  return { entries: j.entries, micro };
}
function writeSpendLedger(file, week, entries) {
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ week, entries }, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
  } catch (e) { try { unlinkSync(tmp); } catch { /* nothing to clean up */ } throw e; }
}

export async function runDriver(opts = {}) {
  const { exec = defaultExec, transport, adapters = {}, now = () => new Date(), env = process.env, tools, io, resume = false, buildTarget = {} } = opts;
  const mark = opts.markFake === true ? { fake_model: true } : {}; // set only by the CLI's fake-model path: the receipt says so, always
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
  // ANT-PR2: the stages on the Messages protocol are metered. Their spend block, the ledger option and its place are usage errors (exit 2).
  const metered = new Set(STAGES.filter((n) => sc.stages[n].adapter === undefined && sc.providers[sc.stages[n].provider].protocol === "anthropic-messages"));
  const spend = metered.size ? checkSpend(sc.spend) : null;
  if (spend) {
    if (typeof opts.spendLedger !== "string" || !opts.spendLedger) throw usage("--spend-ledger FILE is required for a stage on the Messages protocol");
    if (!ledgerOutsideRoot(opts.spendLedger, opts.root)) throw usage("--spend-ledger must be a file outside the sandbox (not inside ideas/SLUG or the sandbox tree)");
  }
  const interim = sc.interim_same_family_grader === true;
  const modelKeys = [...keyNames].map((k) => env[k]);
  const redact = (t) => modelKeys.reduce((a, k) => a.split(k).join("[redacted]"), String(t ?? ""));
  // The per-run cap in the stages file wins; --max-total-usd may only lower it.
  const perRunUsd = spend ? Math.min(spend.perRunUsd, maxTotalOpt ?? Infinity) : null;
  const maxTotalUsd = spend ? Math.min(perRunUsd, maxTotalOpt ?? stageCaps) : maxTotalOpt ?? stageCaps;

  // ---- 2. the sandbox, the target and the idea: refusals (exit 1), nothing written yet ----
  const root = resolve(opts.root);
  const marker = lst(join(root, MARKER));
  const m = marker && marker.isFile() && marker.size < 4096 ? readJson(join(root, MARKER)) : null;
  if (!m || m.version !== 1 || m.private !== true) throw refuse("no private sandbox here: run mvp-sandbox init with --private-confirmed first");
  const table = { web: webBuild, native: nativeBuild, ...(isObj(buildTarget) ? buildTarget : {}) };
  const target = opts.target === undefined ? "web" : opts.target;
  if (typeof target !== "string" || !Object.hasOwn(table, target) || typeof table[target] !== "function") throw refuse("unknown --target: use web, native or a target the host provides");
  // QA-R1: an entry may declare the host secrets it needs, by NAME. Only those names are handed to it (and to what it starts), and each value
  // is held by the scan. A bad declaration is refused before a stage starts; a name the host did not set passes nothing.
  const declared = table[target].secretEnv === undefined ? [] : table[target].secretEnv;
  if (!Array.isArray(declared) || declared.length > 20 || !declared.every((n) => typeof n === "string" && ENV_NAME.test(n) && !keyNames.has(n))) throw refuse("a build entry's secretEnv must be a short list of environment variable names (never a model key)");
  const declaredValues = declared.map((n) => env[n]).filter((v) => typeof v === "string" && v.length > 0);
  const matcher = buildMatcher([...modelKeys, ...heldFromEnv(env, keyNames), ...declaredValues]);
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

  // ANT-PR2 start gate (DRV-82, 83, 86): the ISO week in UTC from the injected clock, the ledger read before any write, and no run when what is
  // already spent this week plus the per-run cap would pass the weekly cap (this also bounds the loss of a run cancelled before its ledger is pushed).
  let ledgerWeek = null;
  let weekRows = [];
  let weekMicro = 0;
  const weeklyMicro = spend ? Math.round(spend.weeklyUsd * MICRO) : 0;
  const perRunMicro = spend ? Math.max(1, Math.round(perRunUsd * MICRO)) : 0;
  if (spend && !killedAtStart) {
    ledgerWeek = isoWeekOf(now());
    const r = readSpendLedger(resolve(opts.spendLedger), ledgerWeek);
    weekRows = r.entries;
    weekMicro = r.micro;
    if (weekMicro + perRunMicro > weeklyMicro) throw refuse("cost-cap: what is spent this week plus the per-run cap would pass the weekly cap, so no run starts");
  }

  // PS-R4: the host's checkout must not leave the repo token in .git/config, where generated code can read it. Refused before request 1.
  if (gitConfigHoldsCredential(root)) throw refuse("the checkout holds a git credential in .git/config: check out with persist-credentials: false");

  const releaseLock = acquireLock(ideaDir, slug);
  let scratch;
  let driverHome;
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
    // PS-R13: the driver's OWN children (pipeline-run, whose `prove` runs git in the checkout; mvp-intake; run-receipt) get a HOME and TMPDIR that
    // only the driver can enter. The scratch folder is the CONFINED code's HOME and is open to every user (below), so a generated test could plant
    // $HOME/.gitconfig (core.fsmonitor, diff.external) and have git run its program as the driver's uid, outside the confinement. Made before
    // the scratch folder is opened, 0700, inside a sticky folder, so no other user can replace it.
    driverHome = join(scratch, "driver");
    mkdirSync(driverHome, { mode: 0o700 });
    mkdirSync(join(driverHome, "tmp"), { mode: 0o700 });
    chmodSync(driverHome, 0o700);
    chmodSync(join(driverHome, "tmp"), 0o700);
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
    // own = a child of the driver itself (never runs generated code): HOME and TMPDIR the code user cannot reach (PS-R13). Every other child
    // (behind the confine prefix or handed to a build entry) gets the scratch folder, the code user's HOME.
    const childEnv = (extra = {}, own = false) => {
      const e = { PATH: typeof env.PATH === "string" && env.PATH ? env.PATH : "/usr/local/bin:/usr/bin:/bin", HOME: own ? driverHome : scratch, TMPDIR: join(own ? driverHome : scratch, "tmp") };
      for (const k of Object.keys(env)) if (k === "LANG" || k.startsWith("LC_")) e[k] = String(env[k]);
      for (const [k, v] of Object.entries(extra)) if (typeof v === "string" && !modelKeys.some((mk) => v.includes(mk))) e[k] = v;
      return e;
    };
    const cexec = confined ? confinedExec({ prefix: confinePrefix, exec }) : exec;
    // behind: this child can run generated code, so it goes behind the confine prefix (when there is one).
    // trusted: the driver's own queue tool, which legitimately writes outside ideas/SLUG; the outside hash is taken again after it.
    const run = async (file, args, { cwd, extra, behind = false, trusted = false } = {}) => {
      let r;
      const e = childEnv(extra, !behind);
      cwd = cwd ?? (behind ? scratch : driverHome);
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
    // PS-R8: a build entry gets PATH, HOME, TMPDIR and the locale; the native entry also EXPO_TOKEN; plus what it declared in secretEnv. What it
    // passes on through io.exec is bounded to those same names (a name it was not given is dropped).
    const entryExtras = {};
    if (target === "native" && typeof env.EXPO_TOKEN === "string" && env.EXPO_TOKEN) entryExtras.EXPO_TOKEN = env.EXPO_TOKEN;
    for (const n of declared) if (typeof env[n] === "string" && env[n]) entryExtras[n] = env[n];
    const entryEnv = () => childEnv(entryExtras);
    const entryNames = new Set(Object.keys(entryEnv()));
    const bounded = (x) => Object.fromEntries(Object.entries(isObj(x) ? x : {}).filter(([k]) => entryNames.has(k)));
    const entryExec = (dflt) => (file, args, o = {}) => run(file, args, { cwd: o.cwd ?? dflt, extra: bounded(o.env), behind: true });
    const entryIo = { ...(isObj(io) ? io : {}), exec: entryExec(undefined) };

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
    // PS-R2: the idea file is kept byte-identical to what it is now; the scan restores it from these bytes if a child changed it.
    const readmeStart = (() => { const st = lst(readme); try { return st && st.isFile() && st.size <= FILE_CAP ? { bytes: readFileSync(readme) } : null; } catch { return null; } })();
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
      // PS-R11: the ledger's stop_reason is idea- or model-derived, so it is never echoed; the receipt keeps it.
      if (led.stopped) throw refuse(`the run of ${slug} is stopped: ${led.stop_reason === "plan-limit" ? "clear it with pipeline-run resume" : "a stopped run is not restarted"}`);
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
    // PS-R4: node_modules/, dist/ and run/ are never staged, even by a host that runs a plain `git add ideas/SLUG` (earlier lines are kept first).
    const missingIgnores = ["node_modules/", "dist/", "run/"].filter((l) => !new RegExp(`^${l.replace("/", "\\/")}\\s*$`, "m").test(giText));
    if (missingIgnores.length) put(".gitignore", `${giText}${giText && !giText.endsWith("\n") ? "\n" : ""}${missingIgnores.join("\n")}\n`);
    };

    let stop = null; // the machine reason the run ends on, or null
    const stopRun = async (reason) => {
      if (capHit && reason !== "secret-in-output" && reason !== "escape-detected") reason = "time-cap"; // a child killed for the clock is the clock's stop
      stop = stop ?? reason;
      await pr(["stop", "--ledger", ledgerPath, "--reason", reason]);
    };
    // The output scan v2 (scanIdea below). It deletes every file that holds a held value; README.md is restored instead.
    const scanNow = () => {
      const r = scanIdea(ideaDir, matcher, readmeStart);
      if (r.escape && !escaped) throw escape();
      return r;
    };
    // Scan, and stop the run on a hit or on a tree it cannot scan. Resolves to the stop reason, or null when the tree is clean.
    const scanStop = async () => {
      const r = scanNow();
      if (r.leaked) return leakedStop();
      if (r.tooLarge) { await stopRun("scan-too-large"); return stop; }
      if (badNameFound()) { await stopRun("bad-path-name"); return stop; }
      return null;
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
    // ANT-PR2: the metered transport. Before a request: the worst case (request bytes over 3 at the input price, plus max_tokens at the output price)
    // must fit the weekly cap with what is spent, and the per-run cap with what this run spent; if not, nothing is sent and the run stops
    // "cost-cap" (DRV-84). After a 200 reply: the call's cost in integer micro-dollars, rounded up, is on the ledger file BEFORE the next call (DRV-85,
    // 87); a reply with no usable usage is charged its worst case (DRV-86). Errors and retried replies carry no charge.
    let curStage = null;
    let runMicro = 0;
    const runId = createHash("sha256").update(slug).digest("hex").slice(0, 12);
    const priceOf = (stage) => sc.providers[sc.stages[stage].provider].prices[sc.stages[stage].model];
    const wrapped = async (req) => {
      const g = guard();
      if (g) { tripped = tripped ?? g; throw new Error("the run is stopping"); }
      if (!(spend && ledgerWeek && metered.has(curStage))) return egress(req);
      const price = priceOf(curStage);
      const body = isObj(req && req.body) ? req.body : {};
      const worst = worstCaseMicro(Buffer.byteLength(JSON.stringify(body)), Number.isInteger(body.max_tokens) ? body.max_tokens : DEFAULT_MAX_TOKENS, price);
      if (weekMicro + runMicro + worst > weeklyMicro || runMicro + worst > perRunMicro) { tripped = tripped ?? "cost-cap"; throw new Error("the run is stopping"); }
      const res = await egress(req);
      if (res && res.status === 200) {
        const u = messagesUsage(res.body);
        const micro = u ? costMicro(u.input, u.output, price) : worst;
        runMicro += micro;
        weekRows.push({
          week: ledgerWeek, run: runId, stage: curStage, provider: sc.stages[curStage].provider, model: sc.stages[curStage].model, protocol: "anthropic-messages",
          cost_micro_usd: micro, input_tokens: u ? u.input : 0, output_tokens: u ? u.output : 0, prices_as_of: price.as_of, prices_verified: price.verified === true,
          ...(interim ? { interim_same_family_grader: true, label: INTERIM_LABEL } : {}),
        });
        try { writeSpendLedger(resolve(opts.spendLedger), ledgerWeek, weekRows); } catch { tripped = tripped ?? "spend-ledger-failed"; }
      }
      return res;
    };



    const oneStage = async (name) => {
      const g = guard() || (spent(led) > maxTotalUsd ? "cost-cap" : null);
      if (g) { await stopRun(g); return g; }
      if (led.stages[name].state === "pending") {
        if (name === "build" && !rj(ledgerPath)?.evidence?.red) {
          // QA-R6: a tests-pre that wrote no test file has not done test-first; do not call the card built.
          if (!hasTests(ideaDir)) { await stopRun("no-tests"); return stop; }
          const p = await pr(["prove", "red", "--ledger", ledgerPath, "--root", ideaDir, "--", ...testCommand()]);
          const sr = await scanStop(); // the generated test ran: nothing it wrote is looked at by the model or the build entry before this
          if (sr) return sr;
          if (p.status !== 0) { await stopRun("prove-failed"); return stop; }
        }
        const s = await pr(["start", name, "--ledger", ledgerPath]);
        if (s.status !== 0) { const again = guard(); await stopRun(again || "pipeline-refused"); return stop; }
      }
      tripped = null;
      curStage = name;
      // PS-R12: the stage's cap is the smaller of its own and what the total leaves (overshoot is bounded to one request).
      const left = maxTotalUsd - spent(led);
      if (!(left > 0)) { await stopRun("cost-cap"); return "cost-cap"; }
      const own = sc.stages[name].max_cost_usd;
      const stageSc = typeof own === "number" && left < own ? { ...sc, stages: { ...sc.stages, [name]: { ...sc.stages[name], max_cost_usd: left } } } : sc;
      let res;
      try {
        res = await runStage({ stagesConfig: stageSc, stage: name, task: taskFor(name), tools: guardedTools(), transport: wrapped, now, env, adapters });
      } catch { await stopRun(`${name}-error`); return stop; }
      // Scan before anything of the model's reply is written: a leaking reply or transcript is never put on disk.
      const replyText = strs([res.transcript, res.final, res.receipt]).join("\n");
      let replyLeak = leaks(replyText, matcher, false);
      // DRV-18: a staff-pm "cut" whose WHY holds the held key is still a "no" (the key is redacted out of every file, the card shows the
      // standard reason). Only that case, and only when nothing is left that looks like a secret once the key is taken out.
      if (replyLeak && name === "staff-pm" && isCut(res.final) && !leaks(redact(replyText), matcher, false)) replyLeak = false;
      const tree = scanNow();
      if (tree.leaked || replyLeak) return leakedStop();
      if (tree.tooLarge) { await stopRun("scan-too-large"); return stop; }
      if (badNameFound()) { await stopRun("bad-path-name"); return stop; }
      put(`run/${name}.jsonl`, redact(`${res.transcript.map((x) => JSON.stringify(x)).join("\n")}\n`));
      if (tripped) { await stopRun(tripped); return stop; }
      const block = redact(res.final).trim() ? redact(res.final) : `(no final text: the ${name} stage ended with ${res.stop})`;
      const blockFile = join(runDir, `${name}.block.md`);
      const rowFile = join(runDir, `${name}.row.json`);
      put(`run/${name}.block.md`, `${block}\n`);
      putJson(`run/${name}.row.json`, interim ? { ...res.receipt, label: INTERIM_LABEL } : res.receipt);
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
        const sr = await scanStop();
        if (sr) return sr;
        if (p.status !== 0) { await stopRun("prove-failed"); return stop; }
      }
      const appDir = join(ideaDir, "app");
      const as = lst(appDir);
      if (!as || as.isSymbolicLink() || !as.isDirectory() || readdirSync(appDir).length === 0) { await stopRun("no-app"); return stop; }
      const deps = readDependencies(appDir);
      if (deps.bad) { await stopRun("dependencies-unexplained"); return stop; }
      put("run/dependencies.txt", deps.list.map((d) => `${d.name} | ${d.reason}`).join("\n") + (deps.list.length ? "\n" : ""));
      const bad = await installDeps(appDir);
      const afterInstall = await scanStop(); // before the build entry and the gates run anything
      if (afterInstall) return afterInstall;
      if (bad) { await stopRun(bad); return stop; }
      try {
        const out = await table[target]({ dir: appDir, env: entryEnv(), io: { ...entryIo, exec: entryExec(appDir) }, rel: `ideas/${slug}/app` });
        const a = isObj(out) ? out.artifact : "";
        artifact = typeof a === "string" && a.length <= 300 && !/[\r\n]/.test(a) ? redact(a) : "";
      } catch (e) { await stopRun(stopWord(e)); return stop; }
      const afterEntry = await scanStop();
      if (afterEntry) return afterEntry;
      // mvp-gates runs the generated app, so it runs behind the prefix; the code user cannot write ideas/SLUG, so it writes to the scratch
      // dir and the driver copies the result in (gates.json is only ever written by the driver).
      const gateOut = confined ? join(scratch, "gates.json") : join(ideaDir, "gates.json");
      const gr = await tool("mvp-gates.mjs", ["--app", appDir, "--json", "--out", gateOut], { behind: true });
      const afterGates = await scanStop();
      if (afterGates) return afterGates;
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
      // The first of two final scans: before gates, receipt or INTAKE are written. The last one comes after them (below).
      const first = scanNow();
      let leaked = first.leaked || stop === "secret-in-output";
      let tooLarge = first.tooLarge || stop === "scan-too-large";
      if (leaked && stop !== "secret-in-output") { stop = "secret-in-output"; await pr(["stop", "--ledger", ledgerPath, "--reason", "secret-in-output"]); }
      else if (!leaked && tooLarge && stop === null) { stop = "scan-too-large"; await pr(["stop", "--ledger", ledgerPath, "--reason", "scan-too-large"]); }
      else if (!leaked && !tooLarge && stop === null && badNameFound()) { stop = "bad-path-name"; await pr(["stop", "--ledger", ledgerPath, "--reason", "bad-path-name"]); }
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
        outcomeReason = oneLine(safe !== why || !safe.trim() || safe.includes("[redacted]") ? "the staff PM cut this idea" : safe, 200);
      }
      const g = sc.stages.grader;
      const gProvider = g && g.provider !== undefined ? sc.providers[g.provider] : null;
      // The grader block: the interim words and flag only on an override run (without it, no output holds the word "interim": DRV-90, 91).
      const grader = g ? { ...(gProvider && gProvider.family !== undefined ? { family: gProvider.family } : {}), model: g.model, ...(interim ? { interim: true, label: INTERIM_LABEL } : {}), public_claim: false } : null;
      const metering = spend && ledgerWeek ? {
        spend: { week: ledgerWeek, run_usd: runMicro / MICRO, run_micro_usd: runMicro, week_usd_after: (weekMicro + runMicro) / MICRO, weekly_cap_usd: spend.weeklyUsd, per_run_cap_usd: perRunUsd },
        prices_as_of: [...metered].map((n) => priceOf(n).as_of).sort()[0], prices_verified: [...metered].every((n) => priceOf(n).verified === true),
      } : {};
      let receipt = { ...rc, outcome, outcome_reason: outcomeReason, ...(stopped ? { stop_reason: reason } : {}), target, artifact, ...(settings ? { settings } : {}), ...metering, ...(grader ? { grader } : {}), ...mark };
      if (leaks(JSON.stringify(receipt, null, 2), matcher, false)) {
        leaked = true;
        stop = "secret-in-output";
        receipt = { outcome: "partial", outcome_reason: "a secret was found in the output", stopped: true, stop_reason: "secret-in-output", target, artifact: "", ...mark };
        outcome = "partial";
        outcomeReason = receipt.outcome_reason;
      }
      putJson("receipt.json", receipt);
      if (started) {
        const f = await tool("mvp-intake.mjs", ["queue", "finish", slug, "--root", root, "--outcome", outcome, ...(outcome === "complete" ? [] : ["--reason", oneLine(outcome === "no" ? outcomeReason : reason ?? outcomeReason, 200)])], { trusted: true });
        if (f.status !== 0) throw new DriverError(`the queue record could not be finished: ${firstLine(f, "mvp-intake failed")}`, 1);
      }
      // The last scan of all, after the receipt and the queue record and right before the commit list: whatever a child that outlived the
      // group kill (a setsid daemon: only the confine prefix's PID namespace ends it) wrote since the scans above is looked at once more.
      // If it finds something the receipt is rewritten as partial (the queue record was finished before and keeps its earlier outcome).
      sweepGroups();
      const last = scanNow();
      const badLate = badNameFound(); // a name that is not allowed: whatever else happened, nothing is committed
      let lateReason = null;
      if (last.leaked && !leaked) lateReason = "secret-in-output";
      else if (last.tooLarge && !leaked && !tooLarge && !stopped) lateReason = "scan-too-large";
      else if (badLate && !last.leaked && !last.tooLarge && !leaked && !tooLarge && !stopped) lateReason = "bad-path-name";
      if (last.leaked) leaked = true;
      if (last.tooLarge) tooLarge = true;
      if (lateReason) {
        stop = lateReason;
        outcome = "partial";
        putJson("receipt.json", { outcome: "partial", outcome_reason: lateReason === "secret-in-output" ? "a secret was found in the output" : lateReason === "bad-path-name" ? "a file or folder name is not allowed" : "the output is too large to scan", stopped: true, stop_reason: lateReason, target, artifact: "", ...mark });
      }
      const finalStopped = leaked || lateReason ? true : stopped;
      const finalReason = leaked ? "secret-in-output" : lateReason ?? reason;
      return { outcome, stopped: finalStopped, stop_reason: finalReason, commit: leaked || tooLarge || escaped || badLate ? [] : commitList(), ...(interim ? { interim: true } : {}) };
    }
    // The final paths to commit: relative to --root, "/"-separated, sorted with the plain default sort of the whole path (not folder by folder).
    function commitList() {
      const out = [];
      const walk = (dir, rel) => {
        let names = [];
        try { names = readdirSync(dir); } catch { return; }
        for (const n of names) {
          const p = join(dir, n);
          const st = lst(p);
          if (!st || st.isSymbolicLink()) continue;
          if (st.isDirectory()) { if (!(rel === "" && n === "run") && n !== "node_modules" && n !== "dist") walk(p, `${rel}${n}/`); continue; }
          if (st.isFile() && !/\.(tmp|lock|pid)$/.test(n)) out.push(`ideas/${slug}/${rel}${n}`);
        }
      };
      walk(ideaDir, "");
      return out.sort();
    }
    function badNameFound() { return commitList().some(badPathName); }
  }
}

const isCut = (text) => { try { const sp = checkSpec(String(text)).spec; return !!sp && sp.verdict === "cut"; } catch { return false; } };
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const strs = (v, out = []) => {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strs(x, out);
  else if (isObj(v)) for (const x of Object.values(v)) strs(x, out);
  return out;
};

// ---------- the output scan v2 (PS-R2, PS-R8; DRV-45 to DRV-50, DRV-55) ----------
const FILE_CAP = 32 * 1024 * 1024; // a file over this, or a tree over TREE_CAP, stops the run "scan-too-large": never an unscanned pass
const TREE_CAP = 256 * 1024 * 1024;
const GZIP_CAP = 64 * 1024 * 1024; // what one gzip file may expand to (and what all of them together may)
const CHUNK = 1024 * 1024;
const PATTERN_BYTES = 4 * 1024 * 1024; // the line patterns (not the held values) look at the first 4 MiB of a file, as in v1
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH/i;
const childName = (n) => n === "PATH" || n === "HOME" || n === "TMPDIR" || n === "LANG" || n.startsWith("LC_");
// The reviewed benign list: values that are not secrets however long they are.
const benignName = (n) => childName(n) || n === "PWD" || n === "SHELL" || n === "USER" || n.startsWith("RUNNER_") || (n.startsWith("GITHUB_") && n !== "GITHUB_TOKEN");

// The held set from the host env (model keys are held separately): 8 or more characters, not on the child allow-list, not a path (starts
// with "/"), not benign; a name that looks like a secret is always held. Default is include: a false positive stops the run (fail closed).
export function heldFromEnv(env, skip = new Set()) {
  const out = [];
  for (const [n, v] of Object.entries(env)) {
    if (typeof v !== "string" || v.length < 8 || skip.has(n) || childName(n)) continue;
    if (SECRET_NAME.test(n) || (!benignName(n) && !v.startsWith("/"))) out.push(v);
  }
  return out;
}

const b64Parts = (b) => {
  // The base64 text of the value at each of the three byte alignments: only the characters made of the value's own bits (none of the padding's).
  const out = [];
  for (let k = 0; k < 3; k++) {
    const enc = Buffer.concat([Buffer.alloc(k), b]).toString("base64");
    const from = Math.ceil((8 * k) / 6);
    const to = Math.floor((8 * (k + b.length)) / 6);
    if (to > from) out.push(enc.slice(from, to));
  }
  return out;
};
// Every form of one held value that is looked for. A value under 8 characters (a short model key) gets only its raw form.
function variantsOf(value) {
  const b = Buffer.from(value, "utf8");
  const set = new Map();
  const add = (x) => { const buf = Buffer.isBuffer(x) ? x : Buffer.from(String(x)); if (buf.length > 0) set.set(buf.toString("hex"), buf); };
  add(b);
  if (value.length < 8) return [...set.values()];
  for (const p of b64Parts(b)) { add(p); add(p.replace(/\+/g, "-").replace(/\//g, "_")); }
  add(b.toString("hex"));
  add(b.toString("hex").toUpperCase());
  const url = encodeURIComponent(value);
  add(url);
  add(url.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()));
  add(encodeURI(value));
  const pct = Array.from(b, (x) => `%${x.toString(16).padStart(2, "0")}`).join(""); // every byte percent-encoded (QA-R3: a plain value is unchanged by encodeURIComponent)
  add(pct);
  add(pct.toUpperCase());
  add(Buffer.from(b).reverse());
  add(Array.from(value).reverse().join(""));
  const le = Buffer.from(value, "utf16le");
  add(le);
  add(Buffer.from(le).swap16());
  return [...set.values()];
}
const WS = /[\t-\r ]+/g;
// The bytes of buf without ASCII whitespace (a plain loop: 4 times faster than a regex over a latin1 string).
function stripWs(buf) {
  const out = Buffer.allocUnsafe(buf.length);
  let o = 0;
  for (let i = 0; i < buf.length; i++) { const c = buf[i]; if (c !== 32 && (c < 9 || c > 13)) out[o++] = c; }
  return out.subarray(0, o);
}
// The matcher: the variant lists for the raw stream and for the whitespace-stripped stream, and the overlap the chunks need.
export function buildMatcher(values) {
  const raw = new Map();
  const stripped = new Map();
  for (const v of new Set(values.filter((x) => typeof x === "string" && x.length > 0))) {
    for (const x of variantsOf(v)) raw.set(x.toString("hex"), x);
    const sv = v.replace(WS, "");
    if (sv) for (const x of variantsOf(sv)) stripped.set(x.toString("hex"), x);
  }
  const rawList = [...raw.values()];
  const stripList = [...stripped.values()];
  const keep = Math.max(0, ...rawList.map((x) => x.length), ...stripList.map((x) => x.length)) - 1;
  return { rawList, stripList, keep };
}
// A buffer (or a name) that holds any variant, in the raw or in the whitespace-stripped form.
const holdsIn = (m, buf) => m.rawList.some((v) => buf.includes(v)) || (m.stripList.length > 0 && (() => { const t = stripWs(buf); return m.stripList.some((v) => t.includes(v)); })());

// One stream of bytes that arrives in pieces (chunks of a file, then the next file in sorted order). It keeps the last `keep` bytes so a
// variant that straddles two pieces is seen, and remembers which files those bytes came from so every file in a hit can be deleted.
class Stream {
  constructor(list, keep) { this.list = list; this.keep = keep; this.tail = Buffer.alloc(0); this.segs = []; }
  feed(buf, path) {
    if (this.list.length === 0 || buf.length === 0) return null;
    const data = this.tail.length > 0 ? Buffer.concat([this.tail, buf]) : buf;
    if (this.list.some((v) => data.includes(v))) {
      const paths = new Set([...this.segs.map((x) => x.path), path]);
      this.tail = Buffer.alloc(0);
      this.segs = [];
      return paths;
    }
    const n = Math.min(this.keep, data.length);
    this.tail = n > 0 ? Buffer.from(data.subarray(data.length - n)) : Buffer.alloc(0);
    this.segs.push({ path, len: buf.length });
    let total = this.segs.reduce((t, x) => t + x.len, 0);
    while (this.segs.length > 0 && total - this.segs[0].len >= n) total -= this.segs.shift().len;
    return null;
  }
}

function patternLeak(text) {
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (SECRET_LINE.some((re) => re.test(lines[i]))) return true;
    for (const [v] of joinedViews(lines, i)) if (SECRET_LINE.some((re) => re.test(v))) return true;
  }
  return false;
}
// True when the text holds a held value (any form) or matches a secret pattern, one line or joined lines.
// exactOnly: a generated bundle (dist/) is only checked for the held values, since minified code trips the line patterns.
function leaks(text, matcher, exactOnly) {
  const t = String(text);
  if (holdsIn(matcher, Buffer.from(t))) return true;
  return exactOnly ? false : patternLeak(t);
}

// Scans everything under ideaDir except node_modules. Deletes each file (or folder) with a hit, restores README.md from `readme.bytes`.
// -> { leaked, tooLarge, escape }: leaked = a held value or a secret pattern was found; tooLarge = a size cap was hit (never "unscanned");
// escape = README.md was changed by a child to something that holds no secret (it is restored either way).
export function scanIdea(ideaDir, matcher, readme) {
  const res = { leaked: false, tooLarge: false, escape: false };
  const readmePath = join(ideaDir, "README.md");
  if (readme) {
    const st = lst(readmePath);
    let cur = null;
    if (st && st.isFile() && st.size <= FILE_CAP) { try { cur = readFileSync(readmePath); } catch { cur = null; } }
    if (!cur || !cur.equals(readme.bytes)) {
      if (cur && leaks(cur.toString("utf8"), matcher, false)) res.leaked = true;
      else res.escape = true;
      try { safeWrite(ideaDir, "README.md", readme.bytes); } catch { res.escape = true; }
    }
  }
  const files = [];
  const names = [];
  let total = 0;
  const walk = (dir, rel) => {
    let list = [];
    try { list = readdirSync(dir); } catch { return; }
    for (const n of list) {
      const p = join(dir, n);
      const st = lst(p);
      if (!st) continue;
      if (n === "node_modules" && st.isDirectory()) continue; // PS-R16: only a FOLDER of that name is skipped; a file called node_modules is listed, so it is scanned
      const r = rel ? `${rel}/${n}` : n;
      names.push({ rel: r, abs: p });
      if (st.isDirectory()) walk(p, r);
      else if (st.isFile()) { files.push({ rel: r, abs: p, size: st.size }); total += st.size; }
    }
  };
  walk(ideaDir, "");
  const doomed = new Set();
  for (const { rel, abs } of names) if (holdsIn(matcher, Buffer.from(rel))) doomed.add(abs);
  const mark = (paths) => { if (paths) for (const x of paths) doomed.add(x); };
  if (total > TREE_CAP) res.tooLarge = true; // over the tree cap nothing is read: the run stops and commits nothing
  else {
    const raw = new Stream(matcher.rawList, matcher.keep);
    const stripped = new Stream(matcher.stripList, matcher.keep);
    let gzTotal = 0;
    files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
    const buf = Buffer.allocUnsafe(CHUNK);
    for (const f of files) {
      if (f.size > FILE_CAP) { res.tooLarge = true; continue; }
      const exactOnly = f.rel.split("/").slice(0, -1).includes("dist");
      let fd;
      try { fd = openSync(f.abs, fsc.O_RDONLY | (fsc.O_NOFOLLOW || 0) | (fsc.O_NONBLOCK || 0)); } catch { continue; }
      try {
        if (!fstatSync(fd).isFile()) continue;
        let read = 0;
        let gz = false;
        let over = false;
        const parts = [];
        const head = [];
        let headLen = 0;
        for (;;) {
          const n = readSyncChunk(fd, buf);
          if (n <= 0) break;
          read += n;
          if (read > FILE_CAP) { res.tooLarge = true; over = true; break; }
          const c = buf.subarray(0, n);
          if (read === n) gz = n >= 2 && c[0] === 0x1f && c[1] === 0x8b;
          if (gz) parts.push(Buffer.from(c));
          if (!exactOnly && headLen < PATTERN_BYTES) { const h = Buffer.from(c.subarray(0, Math.min(n, PATTERN_BYTES - headLen))); head.push(h); headLen += h.length; }
          mark(raw.feed(c, f.abs));
          mark(stripped.feed(stripWs(c), f.abs));
        }
        if (!exactOnly && headLen > 0 && patternLeak(Buffer.concat(head).toString("utf8"))) doomed.add(f.abs);
        if (gz && !over) {
          let data = Buffer.concat(parts);
          let depth = 0;
          for (; depth < 4 && data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b; depth++) {
            let out;
            try { out = gunzipSync(data, { maxOutputLength: GZIP_CAP }); } catch (e) { if (e && e.code === "ERR_BUFFER_TOO_LARGE") res.tooLarge = true; break; }
            gzTotal += out.length;
            if (gzTotal > TREE_CAP) { res.tooLarge = true; break; }
            if (holdsIn(matcher, out)) doomed.add(f.abs);
            data = out;
          }
          if (depth === 4 && data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b) res.tooLarge = true; // gzip inside gzip inside gzip...: not scanned to the bottom
        }
      } finally { closeSync(fd); }
    }
  }
  if (doomed.size > 0) res.leaked = true;
  doomed.delete(readmePath); // the idea file is restored, never deleted
  for (const abs of doomed) { try { rmSync(abs, { recursive: true, force: true }); } catch { /* best effort */ } }
  return res;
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
    try {
      const url = String(req && req.url);
      // DRV-60: https only, port absent or 443, no userinfo and no "%" in the authority (a stages file never needs one).
      const auth = (/^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/?#\\]*)/.exec(url.trim()) || [])[1] ?? "";
      const u = new URL(url);
      host = u.protocol !== "https:" || (u.port !== "" && u.port !== "443") || u.username || u.password || auth.includes("@") || url.includes("\\") || auth.includes("%") || /\.(:\d*)?$/.test(auth) ? null : u.hostname.toLowerCase();
    } catch { host = null; }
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

// ---------- the repo token (PS-R4) ----------
// A checkout that kept the repo token (actions/checkout with persist-credentials true writes an extraheader, or a url with the token, into
// .git/config) leaves it where generated code can read it. The driver refuses such a sandbox before request 1 and writes nothing; the host's
// rule is persist-credentials: false. A config with no credential in it is fine. A .git/config that cannot be read is not guessed at.
const GIT_CREDENTIAL = /extraheader|git-credentials|authorization\s*[:=]|x-access-token|^\s*\[credential\b|\/\/[^\s/@]+:[^\s/@]+@|\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|^\s*(?:password|token)\s*=/im;
function gitConfigHoldsCredential(root) {
  const f = join(root, ".git", "config");
  const st = lst(f);
  if (!st || !st.isFile() || st.size > 1024 * 1024) return false;
  try { return GIT_CREDENTIAL.test(readFileSync(f, "utf8")); } catch { return false; }
}

// ---------- the commit list and verify-list (PS-R4, DRV-51, DRV-52) ----------
// hashListed: the sha256 (hex) of a listed file, or null unless every component under root is a real folder and the last is a regular file.
function hashListed(root, rel) {
  const parts = rel.split("/");
  let cur = root;
  for (let i = 0; i < parts.length; i++) {
    cur = join(cur, parts[i]);
    const st = lst(cur);
    if (!st || st.isSymbolicLink() || (i < parts.length - 1 ? !st.isDirectory() : !st.isFile())) return null;
  }
  let fd;
  try { fd = openSync(cur, fsc.O_RDONLY | (fsc.O_NOFOLLOW || 0) | (fsc.O_NONBLOCK || 0)); } catch { return null; }
  try {
    if (!fstatSync(fd).isFile()) return null;
    const h = createHash("sha256");
    const buf = Buffer.allocUnsafe(CHUNK);
    for (;;) { const n = readSyncChunk(fd, buf); if (n <= 0) break; h.update(buf.subarray(0, n)); }
    return h.digest("hex");
  } catch { return null; } finally { closeSync(fd); }
}
// Where --commit-list FILE really is: the real path of its folder plus its own name (the last part is replaced, never followed). null = unusable.
function listSpot(file) {
  const raw = file.startsWith("/") ? file : `${process.cwd()}/${file}`;
  const cut = raw.lastIndexOf("/");
  const base = raw.slice(cut + 1);
  if (base === "" || base === "." || base === "..") return null;
  try { return { dir: realpathSync.native(raw.slice(0, cut) || "/"), base }; } catch { return null; }
}
// Inside ideas/SLUG by real path (a symlinked alias, a ".." path and a symlinked parent all count); ideas/SLUG-2 does not.
function insideIdea(spot, root, slug) {
  let idea;
  try { idea = realpathSync.native(`${root}/ideas/${slug}`); } catch { return false; }
  return spot.dir === idea || spot.dir.startsWith(idea.endsWith(sep) ? idea : idea + sep) || join(spot.dir, spot.base) === idea;
}
const listFiles = (spot) => [join(spot.dir, spot.base), join(spot.dir, `${spot.base}.sha256`)];
// A stale list is never left for a host to commit: gone (a file or a link at that name; a folder is left alone).
function dropList(spot) { for (const f of listFiles(spot)) { const st = lst(f); if (st && !st.isDirectory()) { try { rmSync(f, { force: true }); } catch { /* the write will fail */ } } } }
// FILE.sha256 first, FILE last: a FILE that exists always has its sums beside it.
function writeList(spot, root, commit) {
  if (!Array.isArray(commit) || commit.some(badPathName)) throw new Error("bad path");
  const sums = commit.map((p) => { const h = hashListed(root, p); if (!h) throw new Error("unreadable"); return `${h}  ${p}\n`; });
  const [file, sumFile] = listFiles(spot);
  dropList(spot);
  writeFileSync(sumFile, sums.join(""), { flag: "wx", mode: 0o644 });
  writeFileSync(file, commit.map((p) => `${p}\n`).join(""), { flag: "wx", mode: 0o644 });
}

const VERIFY_USAGE = "usage: mvp-driver.mjs verify-list FILE --root DIR";
const LIST_CAP = 16 * 1024 * 1024;
// verify-list FILE --root DIR: exit 0 = every listed path is a regular file under DIR (no link on the way) whose sha256 is the one in FILE.sha256,
// the two files name the same paths in the same order and no path breaks the path rules; 1 = anything else; 2 = usage. One line, never contents.
function verifyListCli(args) {
  const say = (m, code) => { (code === 0 ? process.stdout : process.stderr).write(`${oneLine(m)}\n`); return code; };
  let file; let root; let error = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--root") { if (i + 1 >= args.length) { error = "--root needs a value"; break; } root = args[++i]; }
    else if (a.startsWith("--")) error ??= `unknown flag ${a.slice(0, 40).replace(/[^\x20-\x7e]/g, "?")}`;
    else if (file === undefined) file = a;
    else error ??= "verify-list takes one list file";
  }
  if (error === null && file === undefined) error = "verify-list needs the list file";
  if (error === null && root === undefined) error = "--root is required";
  if (error !== null) return say(`${error}. ${VERIFY_USAGE}`, 2);
  const bad = (m) => say(`verify-list: ${m}`, 1);
  const read = (f) => { const st = statSync(f); if (!st.isFile() || st.size > LIST_CAP) throw new Error("size"); return readFileSync(f, "utf8"); };
  let listText; let sumText;
  try { listText = read(file); sumText = read(`${file}.sha256`); } catch { return bad("the list or its .sha256 file is missing or unreadable"); }
  const lines = (t) => (t === "" ? [] : t.endsWith("\n") ? t.slice(0, -1).split("\n") : null);
  const list = lines(listText);
  const sums = lines(sumText);
  if (!list || !sums) return bad("the list or its .sha256 file does not end with a newline");
  if (list.length !== sums.length) return bad("the list and its .sha256 file hold a different number of lines");
  const base = resolve(root);
  const hashes = [];
  for (let i = 0; i < list.length; i++) {
    const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(sums[i]);
    if (!m) return bad(`line ${i + 1} of the .sha256 file is not a sha256sum line`);
    if (m[2] !== list[i]) return bad(`line ${i + 1} names a different path in the list and in the .sha256 file`);
    if (badPathName(list[i])) return bad(`line ${i + 1} is a path the rules do not allow`);
    hashes.push(m[1]);
  }
  for (let i = 0; i < list.length; i++) if (hashListed(base, list[i]) !== hashes[i]) return bad(`line ${i + 1}: the file is missing, is not a regular file, or changed after the list was written`);
  return say(`verify-list: ${list.length} file${list.length === 1 ? "" : "s"} match the list`, 0);
}

// ---------- CLI ----------
const USAGE = "usage: mvp-driver.mjs run SLUG --root DIR --stages FILE [--resume] [--max-total-usd N] [--max-minutes N] [--target web|native] [--confine-prefix-file FILE] [--fake-model-if-present FILE] [--commit-list FILE] | verify-list FILE --root DIR";
const VALUE_FLAGS = new Set(["root", "stages", "max-total-usd", "max-minutes", "target", "confine-prefix-file", "commit-list", "fake-model-if-present", "spend-ledger"]);

function parseRun(argv) {
  const flags = {};
  const pos = [];
  let error = null;
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--resume") flags.resume = true;
    else if (a.startsWith("--")) {
      const k = a.slice(2);
      if (!VALUE_FLAGS.has(k)) { error ??= `unknown flag ${a.slice(0, 40).replace(/[^\x20-\x7e]/g, "?")}. ${USAGE}`; continue; }
      if (i + 1 >= argv.length) { error ??= `--${k} needs a value`; break; }
      flags[k] = argv[++i];
    } else pos.push(a);
  }
  return { flags, pos, error };
}

export async function main(argv, deps = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { process.stdout.write(`${USAGE}\n`); return 0; }
  if (argv[0] === "verify-list") return verifyListCli(argv.slice(1));
  if (argv[0] === "verify-receipt") return verifyReceiptCli(argv.slice(1));
  const fail = (m, code) => { process.stderr.write(`${oneLine(m)}\n`); return code; };
  if (argv[0] !== "run") return fail(USAGE, 2);
  const { flags, pos, error } = parseRun(argv);
  // PS-R4: --commit-list FILE must be outside ideas/SLUG (by real path); a refusal there touches nothing. Otherwise any list left by an earlier
  // run is removed now, and again on every non-zero exit, so a host can never commit an old list.
  let spot = null;
  if (flags["commit-list"] !== undefined) {
    spot = listSpot(flags["commit-list"]);
    if (!spot) return fail("--commit-list must name a file in a folder that exists", 2);
    if (typeof flags.root === "string" && typeof pos[0] === "string" && insideIdea(spot, flags.root, pos[0])) return fail("--commit-list must be outside the idea folder ideas/SLUG: the list is never written inside it", 2);
    dropList(spot);
  }
  const code = await mainRun({ flags, pos, error }, spot, deps, fail);
  if (code !== 0 && spot) dropList(spot);
  return code;
}

// verify-receipt FILE (DRV-92): a receipt from an interim, same-family grader may never be a public claim. Exit 0 fine, 1 refused, 2 unreadable.
// A public_claim that is not exactly false on an interim receipt is refused too: it never passes as 0.
function verifyReceiptCli(args) {
  const fail = (m, code) => { process.stderr.write(`${oneLine(m)}\n`); return code; };
  if (args.length !== 1) return fail("verify-receipt needs exactly one receipt file", 2);
  const j = readJson(args[0]);
  if (!isObj(j)) return fail("verify-receipt: the receipt is missing, too large or not a JSON object", 2);
  const g = j.grader;
  if (isObj(g) && g.interim === true && g.public_claim !== false) {
    return fail(`verify-receipt: a receipt with an ${INTERIM_LABEL} must say public_claim false: its score is never a public claim`, 1);
  }
  return 0;
}

// Returns null when FILE is absent, { error } (a fixed line: never the file's content) when it is refused, else { transport, env }.
async function loadFakeModel(file, root, stagesPath, baseEnv, confined = false) {
  const bad = (why) => ({ error: `--fake-model-if-present ${why}` });
  let st;
  try { st = lstatSync(file); } catch { return null; }
  if (!st.isFile()) return bad("must name a regular file (not a link, folder, pipe or device)");
  if (st.nlink > 1) return bad("must not be a file with another name (a hard link)");
  if (st.size > JSON_CAP) return bad("file is too large (8 MiB at most)");
  let real;
  let rootReal;
  try { real = realpathSync(file); } catch { return bad("file cannot be resolved"); }
  try { rootReal = realpathSync(root); } catch { rootReal = resolve(root); }
  if (real === rootReal || real.startsWith(rootReal.endsWith(sep) ? rootReal : rootReal + sep)) return bad("file must be outside --root (the code user can write inside it)");
  let script;
  try { script = JSON.parse(readFileSync(real, "utf8").replace(/^\uFEFF/, "")); } catch { return bad("file is not JSON"); }
  let sc = null;
  try { sc = JSON.parse(readFileSync(stagesPath, "utf8")); } catch { /* runDriver reports a bad stages file */ }
  const stages = sc && isObj(sc.stages) ? sc.stages : {};
  const { fakeModel } = await import("./mvp-fake-model.mjs");
  const scripts = script === "happy" ? {} : isObj(script) ? script : null;
  if (script !== "happy" && !scripts) return bad("file must hold \"happy\" or an object of stage scripts");
  const doubles = {};
  const make = (stage, sp) => { doubles[stage] = fakeModel({ script: sp, stage }); };
  try {
    for (const [k, v] of Object.entries(scripts ?? {})) {
      if (!Object.hasOwn(stages, k)) return bad("file names a stage that is not in the stages file");
      if (!(typeof v === "string" || (Array.isArray(v) && v.every(isObj)))) return bad("file holds a stage script of the wrong shape");
      make(k, v);
    }
  } catch { return bad("file holds a script that is not understood"); }
  const stageOf = new Map(Object.entries(stages).filter(([, v]) => isObj(v) && typeof v.model === "string").map(([k, v]) => [v.model, k]));
  const transport = async (req) => {
    const stage = stageOf.get(req.body && req.body.model);
    if (!stage) return { status: 500, body: {} };
    if (!doubles[stage]) make(stage, "happy");
    return doubles[stage](req);
  };
  const env = { ...baseEnv };
  for (const pv of Object.values(isObj(sc && sc.providers) ? sc.providers : {})) {
    // PS-R20: with no confine prefix the generated tests run as the driver's own user and can read this process's environment (/proc), where the
    // real key still sits (the swap below is only in the copy handed to runDriver). A key that looks like a real one is refused on that path.
    if (!confined && isObj(pv) && typeof pv.api_key_env === "string" && /^sk-ant-/.test(String(baseEnv[pv.api_key_env] ?? ""))) return bad("without --confine-prefix-file is refused while a real-looking model key is in the environment");
    if (isObj(pv) && typeof pv.api_key_env === "string") env[pv.api_key_env] = "fake-model-no-key";
  }
  return { transport, env };
}

async function mainRun({ flags, pos, error }, spot, deps, fail) {
  if (error) return fail(error, 2);
  if (pos.length !== 1) return fail(`run needs exactly one idea name. ${USAGE}`, 2);
  if (flags.root === undefined) return fail(`--root is required. ${USAGE}`, 2);
  if (flags.stages === undefined) return fail(`--stages is required. ${USAGE}`, 2);
  let confinePrefix;
  if (flags["confine-prefix-file"] !== undefined) {
    try { confinePrefix = JSON.parse(readFileSync(flags["confine-prefix-file"], "utf8")); } catch { return fail("--confine-prefix-file must name a readable JSON file", 2); }
    if (!goodPrefix(confinePrefix)) return fail("--confine-prefix-file must hold a JSON array of non-empty strings (the confine prefix)", 2);
  }
  // DRV-67..72 (SPEC 13.6 decision 30): --fake-model-if-present FILE. Absent (by lstat) = the real transport, nothing changes. Present = a fake
  // model driven by the script in FILE, no network, the key never read (the key variables are replaced by a placeholder). The fake path is
  // unconfined at the CLI by design (the fake's output is fixed, not generated); the host file still always passes --confine-prefix-file.
  let fake = null;
  if (flags["fake-model-if-present"] !== undefined) {
    const f = await loadFakeModel(flags["fake-model-if-present"], flags.root, flags.stages, deps.env ?? process.env, confinePrefix !== undefined);
    if (f && f.error) return fail(f.error, 2);
    fake = f;
  }
  try {
    const r = await runDriver({
      ...(fake ? { markFake: true } : {}),
      root: flags.root, ...(confinePrefix ? { confinePrefix } : {}), ...(flags["spend-ledger"] !== undefined ? { spendLedger: flags["spend-ledger"] } : {}), slug: pos[0], stages: flags.stages, resume: flags.resume === true, maxTotalUsd: flags["max-total-usd"], maxMinutes: flags["max-minutes"],
      target: flags.target, ...(fake ? { ...deps, transport: fake.transport, env: fake.env } : deps),
    });
    if (r.stop_reason === "secret-in-output") return fail("a secret was found in the output: the receipt is written, nothing may be committed", 1);
    if (r.stop_reason === "scan-too-large") return fail("the output is too large to scan: nothing may be committed", 1);
    if (r.stop_reason === "escape-detected") return fail("the run wrote or linked outside its folder: nothing may be committed", 1);
    if (r.stop_reason === "bad-path-name") return fail("a file or folder name in the output is not allowed (letters, digits and . _ - ( ) [ ] @ + ~ only): nothing may be committed", 1);
    if (spot) {
      try { writeList(spot, resolve(flags.root), r.commit ?? []); } catch { return fail("the commit list could not be written: nothing may be committed", 1); }
    }
    process.stdout.write(`${fake ? "fake model: " : ""}${r.stopped ? `partial: stopped (${oneLine(r.stop_reason, 80)})` : r.outcome}${r.interim ? ` (${INTERIM_LABEL})` : ""}\n`);
    return 0;
  } catch (e) {
    if (e instanceof DriverError) return fail(e.message, e.exitCode);
    return fail("the driver failed unexpectedly", 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main(process.argv.slice(2));
}
