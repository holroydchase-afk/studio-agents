#!/usr/bin/env node
// pipeline-run: the run ledger and stop rules for the agent pipeline (docs/pipeline-plan.md, build step 1).
// It chains nothing and calls no model: it records which stage ran, refuses the next stage when the last one is
// not done or a stop rule tripped, and says which merge class a change falls in.
//
//   init   --ledger F (--lane ui|logic|docs|config|review --touches live|non-live|hearth | --spec FILE)
//   start  STAGE --ledger F [--model sonnet|opus|haiku] [--root DIR]
//   done   STAGE --ledger F --block FILE [--tokens N [--budget N]] [--receipt ROW.json] [--provider P] [--weights open|closed-api]
//                [--model ID] [--cost-usd N] [--retries N] [--stop WORD]   (docs/product/SPEC-LEDGER-PROVIDER.md, LGP-1..20)
//   round  STAGE --ledger F [--bug ID]        build: 3 rounds, staff-pm: 1, verify: 2 per --bug
//   stop   --ledger F --reason TEXT
//   resume --ledger F                         clears a "plan-limit" stop only
//   class  --ledger F --files a,b,c [--feedback] [--json]
//   status --ledger F [--json]                start stamps started_at once, done stamps finished_at (UTC), from PIPELINE_NOW or the clock;
//                                             status --json adds started_at, finished_at, duration_min (raw minutes) and duration_reason.
//                                             Times never come from flags (--started-at, --at, --now ... exit 2).
//   prove  red|green --ledger F [--root DIR] -- CMD [ARGS...]   test-first evidence (docs/product/SPEC-TEST-FIRST-EVIDENCE.md)
//
// Stages in order: staff-pm, tests-pre, build, verify, pr. docs and config lanes skip tests-pre and build.
// Exit 0 pass, 1 tripped (one reason per line on stderr), 2 usage error or unreadable input.
// The only file ever written is the ledger (JSON). --root is only where DIR/.claude/agents.off is looked for.
// prove runs CMD (no shell, in --root or ".", 10 minute cap, output discarded) and records {exit, passed, command, state, sha, at}
// under the ledger's top-level evidence.red or evidence.green. red needs tests-pre started and build not started; green needs build
// done. It exits 0 whenever evidence was recorded, whatever the command's own exit was; a command that cannot start records
// exit null, passed false. run-receipt reads this evidence to report test-first honestly.
// done records provider, weights, model, cost_usd, retries, stop and tokens (null with a provider) on the stage only when supplied, from a runner
// receipt row (--receipt, extra fields ignored) and/or flags that must agree. An unsafe or malformed value, a row for another stage, or an
// unknown flag is exit 2 with nothing written. A stop other than "done" is recorded, stops the run and exits 1.
// Needs check-spec.mjs, check-qa-report.mjs and secret-patterns.mjs beside it.
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { resolve, basename } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { checkSpec, LANES, TOUCHES } from "./check-spec.mjs";
import { checkQaReport } from "./check-qa-report.mjs";
import { checkMerge } from "./feedback-merge-check.mjs";
import { isSafeId, isSafeStop } from "./secret-patterns.mjs";

export const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];
export { LANES, TOUCHES }; // one source of truth: check-spec.mjs
export const STATES = ["pending", "started", "done", "skipped"];
export const MODELS = ["sonnet", "opus", "haiku"];
export const SKIPPED_BY_LANE = { docs: ["tests-pre", "build"], config: ["tests-pre", "build"], review: ["tests-pre", "build"] };
export const VERDICTS = ["green", "red", "flaky", "blocked"];
export const ROUND_LIMITS = { "staff-pm": 1, build: 3, verify: 2 }; // verify is per bug
export const BUDGET_FACTOR = 1.5;
export const MANIFESTS = new Set(["package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "npm-shrinkwrap.json",
  "pyproject.toml", "requirements.txt", "poetry.lock", "pipfile", "pipfile.lock", "cargo.toml", "cargo.lock", "go.mod", "go.sum",
  "gemfile", "gemfile.lock", "composer.json", "composer.lock", "deno.json", "deno.lock", "bun.lockb"]);
export const SENSITIVE_SEGMENTS = new Set(["auth", "privacy", "data"]);

class Usage extends Error {}
class Tripped extends Error {}

const USAGE = [
  "usage: pipeline-run.mjs init --ledger F (--lane ui|logic|docs|config|review --touches live|non-live|hearth | --spec FILE)",
  "       pipeline-run.mjs start STAGE --ledger F [--model sonnet|opus|haiku] [--root DIR]",
  "       pipeline-run.mjs done STAGE --ledger F --block FILE [--tokens N [--budget N]] [--receipt ROW.json] [--provider P] [--weights open|closed-api] [--model ID] [--cost-usd N] [--retries N] [--stop WORD]",
  "       pipeline-run.mjs round STAGE --ledger F [--bug ID]",
  "       pipeline-run.mjs stop --ledger F --reason TEXT | resume --ledger F",
  "       pipeline-run.mjs class --ledger F --files a,b,c [--feedback] [--json]",
  "       pipeline-run.mjs status --ledger F [--json]",
  "       pipeline-run.mjs prove red|green --ledger F [--root DIR] -- CMD [ARGS...]",
  `stages: ${STAGES.join(", ")}`,
].join("\n");

function parse(argv) {
  const flags = {}, pos = [];
  let cmd = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { cmd = argv.slice(i + 1); break; } // everything after -- belongs to the command
    if (a === "--json" || a === "--feedback") flags[a.slice(2)] = true;
    else if (a.startsWith("--")) {
      if (TIME_FLAGS.includes(a.slice(2))) throw new Usage(`${a} is not accepted: times come from the clock (PIPELINE_NOW in tests), never the command line`);
      if (i + 1 >= argv.length) throw new Usage(`${a} needs a value`);
      flags[a.slice(2)] = argv[++i];
    } else pos.push(a);
  }
  return { flags, pos, cmd };
}

const TIME_FLAGS = ["started-at", "finished-at", "at", "now", "time", "timestamp"];
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

// A readable instant (ISO 8601 with a time and a zone) as epoch ms, or null. A naive time is never trusted: it depends on the reader's zone.
function instantMs(v) {
  if (typeof v !== "string" || !ISO_INSTANT.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
}

// The clock: PIPELINE_NOW (any ISO 8601 instant) when set, else the real time. Always stored as UTC "...Z". Never read from the command line.
function nowIso() {
  const v = process.env.PIPELINE_NOW;
  if (v === undefined) return new Date().toISOString();
  const ms = instantMs(v);
  if (ms === null) throw new Usage(`PIPELINE_NOW must be an ISO 8601 time with a zone, got ${JSON.stringify(v)}`);
  return new Date(ms).toISOString();
}

function need(flags, name) {
  if (typeof flags[name] !== "string") throw new Usage(`--${name} is required`);
  return flags[name];
}

const WEIGHTS = ["open", "closed-api"];
const isCount = (v) => Number.isSafeInteger(v) && v >= 0;
const LEDGER_FIELD_OK = {
  provider: (v) => isSafeId(v, true),
  weights: (v) => WEIGHTS.includes(v),
  cost_usd: (v) => v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0),
  retries: isCount,
  stop: isSafeStop,
  label: (v) => v === "interim, same-family grader", // ANT-PR3: a stage run under the interim same-family grader override is labeled (SPEC-MVP-ANTHROPIC 3.6)
};
const DONE_FLAGS = new Set(["ledger", "block", "tokens", "budget", "root", "json", "receipt", "provider", "weights", "model", "cost-usd", "retries", "stop"]);
const REASON = {
  provider: "one plain name, no path, URL or key, up to 100 characters", model: "an id with no path, URL, key, spaces or control characters, up to 100 characters",
  weights: "open or closed-api", cost_usd: "a number from 0, or null", retries: "a whole number from 0", stop: "one plain word, no path, URL or key, up to 40 characters",
  label: "exactly the words: interim, same-family grader",
  tokens: "a whole number from 0, or null", stage: "the stage on the command line",
};

// The optional ledger fields for `done`, from a runner receipt row and/or flags. Pure validation: nothing is written here and no value is echoed.
function ledgerInputs(stage, flags) {
  const bad = (field, source) => new Usage(`${source} ${field === "stage" ? "stage" : field} is not valid: it must be ${REASON[field]}`);
  const checks = { ...LEDGER_FIELD_OK, model: (v) => isSafeId(v), tokens: (v) => v === null || isCount(v) };
  const fromRow = {}, fromFlag = {};
  if (flags.receipt !== undefined) {
    let row;
    try { row = JSON.parse(readFileSync(flags.receipt, "utf8").replace(/^\uFEFF/, "")); } catch { throw new Usage("--receipt file is missing or is not valid JSON"); }
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Usage("--receipt must hold one receipt row (a JSON object)");
    if (row.stage !== undefined && row.stage !== stage) throw bad("stage", "--receipt row");
    for (const k of Object.keys(checks)) if (row[k] !== undefined) { if (!checks[k](row[k])) throw bad(k, "--receipt row"); fromRow[k] = row[k]; }
  }
  for (const [flag, k] of [["provider", "provider"], ["weights", "weights"], ["model", "model"], ["stop", "stop"]]) {
    if (flags[flag] === undefined) continue;
    if (!checks[k](flags[flag])) throw bad(k, `--${flag}`);
    fromFlag[k] = flags[flag];
  }
  if (flags["cost-usd"] !== undefined) {
    const v = flags["cost-usd"];
    const n = /^\d+(\.\d+)?([eE][+-]?\d+)?$/.test(v) ? Number(v) : NaN;
    if (!checks.cost_usd(n)) throw bad("cost_usd", "--cost-usd");
    fromFlag.cost_usd = n;
  }
  for (const [flag, k] of [["retries", "retries"], ["tokens", "tokens"]]) {
    if (flags[flag] === undefined) continue;
    if (typeof flags[flag] !== "string" || !/^\d+$/.test(flags[flag]) || !isCount(Number(flags[flag]))) throw bad(k, `--${flag}`);
    fromFlag[k] = Number(flags[flag]);
  }
  const out = { ...fromRow };
  for (const [k, v] of Object.entries(fromFlag)) {
    if (k in fromRow && fromRow[k] !== v) throw new Usage(`--receipt row and --${k === "cost_usd" ? "cost-usd" : k} disagree on ${k}`);
    out[k] = v;
  }
  if (out.tokens === null && out.provider === undefined) throw new Usage("tokens null is accepted only with a provider");
  return out;
}

function loadLedger(flags) {
  const p = resolve(need(flags, "ledger"));
  if (!existsSync(p)) throw new Usage(`no ledger at ${flags.ledger}: run init first`);
  let l;
  try { l = JSON.parse(readFileSync(p, "utf8")); } catch { throw new Usage(`ledger ${flags.ledger} is not valid JSON`); }
  const bad = (why) => new Usage(`ledger ${flags.ledger} is not a usable pipeline ledger: ${why}`);
  if (!l || typeof l !== "object" || !l.stages || typeof l.stages !== "object") throw bad("no stages");
  if (l.version !== 1) throw bad(`version ${JSON.stringify(l.version)}, this tool reads version 1`);
  if (!LANES.includes(l.lane) || !TOUCHES.includes(l.touches) || typeof l.stopped !== "boolean") throw bad("lane, touches or stopped is wrong");
  for (const s of STAGES) {
    const x = l.stages[s];
    if (!x || !STATES.includes(x.state) || !(Number.isSafeInteger(x.tokens) || (x.tokens === null && x.provider != null)) || !Number.isSafeInteger(x.rounds) || !Number.isSafeInteger(x.failures ?? 0) ||
      (x.model !== null && !MODELS.includes(x.model) && !isSafeId(x.model)) || (x.bugs !== undefined && (typeof x.bugs !== "object" || x.bugs === null))) throw bad(`stage ${s} is missing or has a bad field`);
    for (const [k, ok] of Object.entries(LEDGER_FIELD_OK)) if (x[k] !== undefined && !ok(x[k])) throw bad(`stage ${s} has a bad ${k}`);
    if (s === "verify") { x.verdict ??= null; if (x.verdict !== null && !VERDICTS.includes(x.verdict)) throw bad(`stage verify has verdict ${JSON.stringify(x.verdict)}`); }
    x.failures ??= 0; x.bugs ??= {};
  }
  return { path: p, ledger: l };
}

function save(path, ledger) {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(ledger, null, 2) + "\n");
  renameSync(tmp, path);
}

function stageArg(pos) {
  const s = pos[0];
  if (!STAGES.includes(s)) throw new Usage(`unknown stage ${JSON.stringify(s)}; stages are ${STAGES.join(", ")}`);
  return s;
}

function stopRun(ledger, reason) {
  if (!ledger.stopped) { ledger.stopped = true; ledger.stop_reason = reason; }
}

function trip(path, ledger, reason, { stop = false } = {}) {
  if (stop) { stopRun(ledger, reason); save(path, ledger); }
  throw new Tripped(reason);
}

function intFlag(flags, name, { min }) {
  const v = flags[name];
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !/^\d+$/.test(v)) throw new Usage(`--${name} must be a whole number, got ${JSON.stringify(v)}`);
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min) throw new Usage(`--${name} must be at least ${min}`);
  return n;
}

function laneFromSpec(flags) {
  if (flags.lane !== undefined || flags.touches !== undefined) throw new Usage("--spec replaces --lane and --touches: use one or the other");
  const file = flags.spec;
  if (!existsSync(file)) throw new Usage(`spec file not found: ${file}`);
  let text;
  try { text = readFileSync(file, "utf8"); } catch { throw new Usage(`spec file cannot be read as text: ${file}`); }
  const { spec, errors } = checkSpec(text);
  if (errors.length || !spec) throw new Usage(`spec ${file} is not valid:\n${errors.join("\n")}`);
  if (!spec.lane || !spec.touches) throw new Usage(`spec ${file} needs both lane: and touches: lines (lane ${spec.lane || "missing"}, touches ${spec.touches || "missing"})`);
  return { lane: spec.lane, touches: spec.touches };
}

function cmdInit({ flags }) {
  const { lane, touches } = typeof flags.spec === "string" ? laneFromSpec(flags) : { lane: need(flags, "lane"), touches: need(flags, "touches") };
  if (!LANES.includes(lane)) throw new Usage(`--lane must be one of ${LANES.join(", ")}`);
  if (!TOUCHES.includes(touches)) throw new Usage(`--touches must be one of ${TOUCHES.join(", ")}`);
  const path = resolve(need(flags, "ledger"));
  if (existsSync(path)) throw new Tripped(`a ledger already exists at ${flags.ledger}; init never overwrites a run`);
  const skip = SKIPPED_BY_LANE[lane] || [];
  const stages = {};
  for (const s of STAGES) stages[s] = { state: skip.includes(s) ? "skipped" : "pending", model: null, tokens: 0, rounds: 0, failures: 0, bugs: {} };
  save(path, { version: 1, lane, touches, stopped: false, stop_reason: null, stages });
  return `ledger created: lane ${lane}, touches ${touches}`;
}

function previousStage(ledger, stage) {
  for (let i = STAGES.indexOf(stage) - 1; i >= 0; i--) if (ledger.stages[STAGES[i]].state !== "skipped") return STAGES[i];
  return null;
}

function killSwitch(flags) {
  const root = resolve(typeof flags.root === "string" ? flags.root : ".");
  for (const f of [".claude/agents.off"]) if (existsSync(resolve(root, f))) throw new Tripped(`kill switch: ${f} exists under ${root}`);
}

function cmdStart({ flags, pos }) {
  const stage = stageArg(pos);
  const model = flags.model;
  if (model !== undefined && !MODELS.includes(model)) throw new Usage(`--model must be one of ${MODELS.join(", ")}`);
  const now = nowIso();
  const { path, ledger } = loadLedger(flags);
  killSwitch(flags);
  if (ledger.stopped) throw new Tripped(`run is stopped (${ledger.stop_reason}); ${ledger.stop_reason === "plan-limit" ? "resume it first" : "start a new run"}`);
  const st = ledger.stages[stage];
  if (st.state === "skipped") throw new Tripped(`${stage} is skipped on the ${ledger.lane} lane`);
  if (st.state !== "pending") throw new Tripped(`${stage} is already ${st.state}`);
  const prev = previousStage(ledger, stage);
  if (prev && ledger.stages[prev].state !== "done") throw new Tripped(`previous stage ${prev} is ${ledger.stages[prev].state}, not done`);
  st.state = "started";
  if (instantMs(st.started_at) === null) st.started_at = now; // the first start is kept
  if (model) st.model = model;
  save(path, ledger);
  return `${stage} started${model ? ` on ${model}` : ""}`;
}

function validateBlock(stage, text) {
  if (stage === "staff-pm") {
    const r = checkSpec(text);
    return { errors: r.errors, note: r.spec && r.spec.verdict };
  }
  if (stage === "verify") {
    const r = checkQaReport(text);
    return { errors: r.errors, note: r.block && r.block.verdict };
  }
  return { errors: text.trim() ? [] : [`the ${stage} block is empty`], note: null };
}

function cmdDone({ flags, pos }) {
  const stage = stageArg(pos);
  for (const k of Object.keys(flags)) if (!DONE_FLAGS.has(k)) throw new Usage(`unknown flag --${k} for done`);
  const blockPath = need(flags, "block");
  if (!existsSync(blockPath)) throw new Usage(`block file not found: ${blockPath}`);
  let blockText;
  try { blockText = readFileSync(blockPath, "utf8"); } catch { throw new Usage(`block file cannot be read as text: ${blockPath}`); }
  killSwitch(flags);
  const now = nowIso();
  intFlag(flags, "tokens", { min: 0 });
  const budget = intFlag(flags, "budget", { min: 1 });
  const inputs = ledgerInputs(stage, flags);
  const tokens = inputs.tokens;
  if (budget !== undefined && tokens === undefined) throw new Usage("--budget needs --tokens");
  const { path, ledger } = loadLedger(flags);
  if (ledger.stopped) throw new Tripped(`run is stopped (${ledger.stop_reason})`);
  const st = ledger.stages[stage];
  if (st.state !== "started") throw new Tripped(`${stage} is ${st.state}, not started`);
  const { errors, note } = validateBlock(stage, blockText);
  if (errors.length) {
    if (stage !== "staff-pm" && stage !== "verify") throw new Tripped(errors.join("\n")); // presence check, not a validator: no strike
    st.failures += 1;
    if (st.failures >= 2) {
      stopRun(ledger, `${stage} block failed validation twice`);
      save(path, ledger);
      throw new Tripped(`${stage} block failed validation twice, run stopped:\n${errors.join("\n")}`);
    }
    save(path, ledger);
    throw new Tripped(errors.join("\n"));
  }
  if (stage === "verify" && note !== "green" && ledger.lane !== "review") throw new Tripped(`verify needs a green qa verdict, got ${note}; fix and report again`);
  st.state = "done";
  st.finished_at = now;
  if (stage === "verify") st.verdict = note;
  if (tokens !== undefined) st.tokens = tokens;
  for (const k of ["provider", "weights", "model", "cost_usd", "retries", "stop", "label"]) if (inputs[k] !== undefined) st[k] = inputs[k];
  if (budget !== undefined && tokens !== null && tokens > BUDGET_FACTOR * budget) {
    trip(path, ledger, `${stage} used ${tokens} tokens, over ${BUDGET_FACTOR}x its budget of ${budget}`, { stop: true });
  }
  if (inputs.stop !== undefined && inputs.stop !== "done") trip(path, ledger, `${stage} ended with stop ${inputs.stop}`, { stop: true });
  if (stage === "staff-pm" && (note === "blocked" || note === "cut")) {
    trip(path, ledger, `staff-pm verdict ${note}: the run ends here`, { stop: true });
  }
  save(path, ledger);
  return `${stage} done`;
}

function cmdRound({ flags, pos }) {
  const stage = stageArg(pos);
  if (!(stage in ROUND_LIMITS)) throw new Usage(`${stage} has no round limit; rounds apply to ${Object.keys(ROUND_LIMITS).join(", ")}`);
  killSwitch(flags);
  const bug = flags.bug;
  if (stage === "verify" && (typeof bug !== "string" || !bug.trim())) throw new Usage("verify rounds are counted per bug: pass --bug ID");
  const { path, ledger } = loadLedger(flags);
  if (ledger.stopped) throw new Tripped(`run is stopped (${ledger.stop_reason})`);
  const st = ledger.stages[stage];
  if (st.state !== "started" && st.state !== "done") throw new Tripped(`${stage} is ${st.state}, not started`);
  const limit = ROUND_LIMITS[stage];
  const used = stage === "verify" ? (st.bugs[bug] || 0) : st.rounds;
  if (used + 1 > limit) {
    trip(path, ledger, stage === "verify" ? `${bug} needs a ${limit + 1}th fix attempt, over the limit of ${limit}` : `${stage} needs round ${limit + 1}, over the limit of ${limit}`, { stop: true });
  }
  if (stage === "verify") { st.bugs[bug] = used + 1; st.rounds += 1; } else st.rounds = used + 1;
  save(path, ledger);
  return String(used + 1);
}

function cmdStop({ flags }) {
  const reason = need(flags, "reason");
  if (!reason.trim()) throw new Usage("--reason must not be empty");
  const { path, ledger } = loadLedger(flags);
  stopRun(ledger, reason.trim());
  save(path, ledger);
  return `run stopped: ${ledger.stop_reason}`;
}

function cmdResume({ flags }) {
  const { path, ledger } = loadLedger(flags);
  if (!ledger.stopped) throw new Tripped("run is not stopped: nothing to resume");
  if (ledger.stop_reason !== "plan-limit") throw new Tripped(`cannot resume a stop for "${ledger.stop_reason}": only a plan-limit stop can be resumed`);
  ledger.stopped = false;
  ledger.stop_reason = null;
  save(path, ledger);
  return "run resumed";
}

export function classify(files, touches, feedback = false) {
  const reasons = [];
  if (touches === "live" || touches === "hearth") reasons.push(`run touches ${touches}`);
  for (const f of files) {
    const parts = f.replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
    const base = parts[parts.length - 1] || "";
    const lower = parts.map((p) => p.toLowerCase());
    if (lower[0] === ".github") reasons.push(`${f}: under .github/`);
    else if (base.toLowerCase() === "claude.md") reasons.push(`${f}: CLAUDE.md`);
    else if (MANIFESTS.has(base.toLowerCase())) reasons.push(`${f}: package manifest or lockfile`);
    else {
      const stem = base.replace(/\.[^.]*$/, "").toLowerCase();
      const hit = lower.slice(0, -1).find((p) => SENSITIVE_SEGMENTS.has(p)) || (SENSITIVE_SEGMENTS.has(stem) ? stem : null);
      if (hit) reasons.push(`${f}: ${hit} path`);
    }
  }
  if (reasons.length) return { class: "C", reasons };
  if (feedback) {
    const m = checkMerge({ repo: "", files }); // the same gate the feedback loop uses: live-site and secret paths are never B
    if (!m.ok) return { class: "C", reasons: m.reasons };
    return { class: "B", reasons: [] };
  }
  return { class: "A", reasons: [] };
}

function cmdClass({ flags }, out) {
  const raw = need(flags, "files");
  const files = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (!files.length) throw new Usage("--files needs at least one path");
  const { ledger } = loadLedger(flags);
  const r = classify(files, ledger.touches, flags.feedback === true);
  out.json = r;
  return r.class;
}

const EVIDENCE_CAP_MS = 10 * 60 * 1000;

function gitOut(root, args) {
  const r = spawnSync("git", ["-c", "core.quotepath=off", ...args], { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return r.error || r.status !== 0 ? null : r.stdout;
}

function treeState(root) {
  const sha = (gitOut(root, ["rev-parse", "HEAD"]) || "").trim() || null;
  const diff = gitOut(root, ["diff", "HEAD"]) || "";
  const untracked = gitOut(root, ["ls-files", "--others", "--exclude-standard"]) || "";
  const state = createHash("sha1").update(`${sha}\0${diff}\0${untracked}`).digest("hex");
  return { sha, state };
}

function cmdProve({ flags, pos, cmd }) {
  const kind = pos[0];
  if (kind !== "red" && kind !== "green") throw new Usage(`prove needs red or green, got ${JSON.stringify(kind)}`);
  if (!cmd || !cmd.length || !cmd[0]) throw new Usage("prove needs a command after --");
  const { ledger } = loadLedger(flags);
  killSwitch(flags);
  if (ledger.stopped) throw new Tripped(`run is stopped (${ledger.stop_reason})`);
  const tp = ledger.stages["tests-pre"].state, bd = ledger.stages.build.state;
  if (kind === "red") {
    if (tp !== "started" && tp !== "done") throw new Tripped(`prove red needs tests-pre started, but tests-pre is ${tp}`);
    if (bd !== "pending") throw new Tripped(`prove red must run before build starts, but build is ${bd}`);
  } else if (bd !== "done") throw new Tripped(`prove green needs build done, but build is ${bd}`);
  const root = resolve(typeof flags.root === "string" ? flags.root : ".");
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd: root, stdio: "ignore", shell: false, timeout: EVIDENCE_CAP_MS });
  const exit = r.error || r.signal || typeof r.status !== "number" ? null : r.status;
  const { sha, state } = treeState(root);
  const record = { exit, passed: exit === 0, command: cmd.join(" "), state, sha, at: new Date().toISOString() };
  const fresh = loadLedger(flags); // the command may have taken minutes: write into the ledger as it is now
  if (!fresh.ledger.evidence || typeof fresh.ledger.evidence !== "object" || Array.isArray(fresh.ledger.evidence)) fresh.ledger.evidence = {};
  fresh.ledger.evidence[kind] = record;
  save(fresh.path, fresh.ledger);
  return `${kind} evidence recorded: ${exit === null ? "did not run to completion" : exit === 0 ? "passed" : `failed with exit ${exit}`}`;
}

function evidenceLine(ev) {
  const part = (k) => { const x = ev && typeof ev === "object" && !Array.isArray(ev) ? ev[k] : null; return x && typeof x === "object" ? (x.passed === true ? "passed" : x.exit === null ? "did not finish" : "failed") : null; };
  const red = part("red"), green = part("green");
  if (!red && !green) return "evidence: none recorded";
  return `evidence: red ${red ? `${red}` : "none"}, green ${green ? `${green}` : "none"}`;
}

// Derived on read, never stored: finished minus started, raw minutes. Null with a reason when it cannot be told.
function durationOf(x) {
  const has = (v) => v !== undefined && v !== null;
  if (!has(x.started_at) && !has(x.finished_at)) return { started_at: null, finished_at: null, duration_min: null, duration_reason: "no times recorded" };
  const a = has(x.started_at) ? x.started_at : null, b = has(x.finished_at) ? x.finished_at : null;
  const t = { started_at: a, finished_at: b, duration_min: null };
  if (a === null) return { ...t, duration_reason: "no start time recorded" };
  if (b === null) return { ...t, duration_reason: "not finished yet" };
  const sa = instantMs(a), sb = instantMs(b);
  if (sa === null || sb === null) return { ...t, duration_reason: "a recorded time is unreadable" };
  if (sb < sa) return { ...t, duration_reason: "finished before it started (the clock went backwards)" };
  return { ...t, duration_min: (sb - sa) / 60000, duration_reason: null };
}

function cmdStatus({ flags }, out) {
  const { ledger } = loadLedger(flags);
  const stages = {};
  for (const s of STAGES) {
    const { state, model, tokens, rounds, verdict } = ledger.stages[s];
    stages[s] = { state, model, tokens, rounds };
    if (s === "verify") stages[s].verdict = verdict;
    for (const k of ["provider", "weights", "cost_usd", "retries", "stop"]) if (ledger.stages[s][k] !== undefined) stages[s][k] = ledger.stages[s][k];
  }
  const jsonStages = {};
  for (const s of STAGES) jsonStages[s] = { ...stages[s], ...durationOf(ledger.stages[s]) };
  out.json = { lane: ledger.lane, touches: ledger.touches, stopped: ledger.stopped, stop_reason: ledger.stop_reason, stages: jsonStages };
  const lines = [`lane ${ledger.lane}, touches ${ledger.touches}, ${ledger.stopped ? `STOPPED (${ledger.stop_reason})` : "running"}`];
  for (const s of STAGES) { const x = stages[s]; lines.push(`${s.padEnd(10)} ${x.state.padEnd(8)} ${String(x.model || "-").padEnd(7)} tokens ${x.tokens === null ? "not measured" : x.tokens} rounds ${x.rounds}${s === "verify" ? ` verdict ${x.verdict || "-"}` : ""}`); }
  lines.push(evidenceLine(ledger.evidence));
  return lines.join("\n");
}

const COMMANDS = { init: cmdInit, start: cmdStart, done: cmdDone, round: cmdRound, stop: cmdStop, resume: cmdResume, class: cmdClass, status: cmdStatus, prove: cmdProve };

export function main(argv) {
  const [cmd, ...rest] = argv;
  if (!COMMANDS[cmd]) { process.stderr.write(`${USAGE}\n`); return 2; }
  const out = {};
  try {
    const args = parse(rest);
    const text = COMMANDS[cmd](args, out);
    process.stdout.write((args.flags.json && out.json ? JSON.stringify(out.json, null, 2) : text) + "\n");
    return 0;
  } catch (e) {
    if (e instanceof Tripped) { process.stderr.write(`${e.message}\n`); return 1; }
    if (e instanceof Usage) { process.stderr.write(`${e.message}\n${USAGE}\n`); return 2; }
    process.stderr.write(`${e && e.stack || e}\n`);
    return 2;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1])))) {
  process.exitCode = main(process.argv.slice(2));
}
