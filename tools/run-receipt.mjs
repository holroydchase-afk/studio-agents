#!/usr/bin/env node
// run-receipt: one short morning card per run, built from a pipeline-run ledger (docs/mvp-o-matic-plan.md, step 1).
//   node tools/run-receipt.mjs --ledger L.json [--elapsed-min N] [--deps FILE] [--gates FILE] [--idea NAME]
//                              [--out FILE] [--json] [--blind]
//   --deps FILE   lines "name | reason" (reason required, may contain pipes, never truncated). Blank lines, "#"
//                 lines, markdown table header and separator lines are skipped; table pipes and backticks are stripped.
//   --gates FILE  lines "name | pass|fail|pending", or the JSON that mvp-gates --json writes (BOM and CRLF ok;
//                 only name and status are read, detail text is never printed). Malformed JSON exits 2.
//   Tokens: a ledger whose five stages total 0 tokens is "not measured" (card says so; --json has
//   tokens_measured false and null token totals); "on <model>" is dropped when a stage has no model.
//   Stage times: --json has a top-level stage_times {stage: {started_at, finished_at, duration_min, duration_reason}} read from the
//                 ledger's per-stage started_at/finished_at (stage rows keep exactly state, model, tokens, rounds). duration_min is
//                 raw minutes, null with a reason when a time is missing, unreadable or backwards. The card's stage line ends with
//                 "about N min", "under a minute" (under 30 s) or "time not recorded". Never summed, never printed raw.
//   --blind       strips everything that could tell a grader which arm made it: models, stage names, tokens,
//                 rounds, times, the stop reason and the verdict. Keeps idea, outcome, gate names and counts,
//                 and the number of dependencies added.
//   Outcome: from the ledger (stopped, unfinished stage or non-green verify is partial); a run that would be
//   complete becomes partial when any gate has status fail ("<n> gate(s) failed"). Pending gates never do.
//   Test-first: "Test-first: <status> (<reason>)" and --json test_first {status, reason}, read from the ledger's evidence
//   (pipeline-run prove). n/a (tests-pre skipped), proven (red run failed, then green run passed, same command, tree changed),
//   unproven (tests-pre done but evidence missing or contradicting), missing (tests-pre not done). It never alters the outcome,
//   never prints commands, paths or times, and is left out of --blind. "proven" says only that: not that the tests are meaningful.
//   Any provider (docs/product/SPEC-RECEIPT-MODELS.md): a stage may also carry provider (one plain token), weights ("open" |
//   "closed-api") and cost_usd (number >= 0, or null = not measured); tokens may be null for a stage with a provider. model is any id
//   that is not path-shaped, secret-shaped, over 100 characters or holding whitespace/control characters (a refused value is never
//   echoed). The new keys, totals.cost_usd and by_provider appear only when the ledger supplied them; --blind strips them all.
//   Retries and stop (docs/product/SPEC-LEDGER-PROVIDER.md): a stage may carry retries (integer >= 0) and stop (a plain word of up to 40
//   characters); a bad one makes the ledger unusable (exit 2, never echoed). The stage line and --json show them only when supplied,
//   totals.retries is their sum, and a stage whose stop is not "done" makes the outcome partial. They alone do not switch on by_provider
//   or totals.cost_usd. --blind adds only the bare counts retried_stages and capped_stages, and only when the ledger supplied either.
// Exit 0 ok, 2 usage error or unusable input (one-line reason, never a stack). Never exits 1. Plain Node, no network.
// Writes only the --out file (atomic). Never prints ledger paths or any text from the ledger except stop_reason.
import { readFileSync, writeFileSync, renameSync, existsSync, statSync, unlinkSync, realpathSync } from "node:fs";
import { resolve, dirname, basename, join } from "node:path";
import { isSafeId as safeId, isSafeStop } from "./secret-patterns.mjs";

const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];
const STATES = ["pending", "started", "done", "skipped"];
const CLAUDE_MODELS = ["sonnet", "opus", "haiku"];
const WEIGHTS = ["open", "closed-api"];
const VERDICTS = ["green", "red", "flaky", "blocked"];
const GATE_STATUS = ["pass", "fail", "pending"];
const FLAGS = new Set(["ledger", "elapsed-min", "deps", "gates", "idea", "out", "json", "blind"]);
const VALUE_FLAGS = new Set(["ledger", "elapsed-min", "deps", "gates", "idea", "out"]);
const USAGE = "usage: run-receipt.mjs --ledger L.json [--elapsed-min N] [--deps FILE] [--gates FILE] [--idea NAME] [--out FILE] [--json] [--blind]";

class Usage extends Error {}

function parse(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Usage(`unexpected argument ${JSON.stringify(a)}`);
    const name = a.slice(2);
    if (!FLAGS.has(name)) throw new Usage(`unknown flag --${name}`);
    if (VALUE_FLAGS.has(name)) {
      if (i + 1 >= argv.length || (argv[i + 1].startsWith("--") && FLAGS.has(argv[i + 1].slice(2)))) throw new Usage(`--${name} needs a value`);
      flags[name] = argv[++i];
    } else flags[name] = true;
  }
  return flags;
}

// Stage times are read, never written: finished minus started in raw minutes, null with a reason when it cannot be told.
// Only an ISO 8601 time with a zone is trusted; anything else (text, numbers, naive times, objects) is "unreadable", never an error.
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
const instantMs = (v) => { if (typeof v !== "string" || !ISO_INSTANT.test(v)) return null; const ms = Date.parse(v); return Number.isFinite(ms) ? ms : null; };
function stageTime(x) {
  const has = (v) => v !== undefined && v !== null;
  const a = has(x.started_at) ? x.started_at : null, b = has(x.finished_at) ? x.finished_at : null;
  const t = { started_at: a, finished_at: b, duration_min: null };
  if (a === null && b === null) return { ...t, duration_reason: "no times recorded" };
  if (a === null) return { ...t, duration_reason: "no start time recorded" };
  if (b === null) return { ...t, duration_reason: "not finished yet" };
  const sa = instantMs(a), sb = instantMs(b);
  if (sa === null || sb === null) return { ...t, duration_reason: "a recorded time is unreadable" };
  if (sb < sa) return { ...t, duration_reason: "finished before it started (the clock went backwards)" };
  return { ...t, duration_min: (sb - sa) / 60000, duration_reason: null };
}
function timeText(t) {
  if (t.duration_min === null) return "time not recorded";
  return t.duration_min < 0.5 ? "under a minute" : `about ${Math.round(t.duration_min)} min`;
}

function readLedger(file) {
  if (typeof file !== "string") throw new Usage("--ledger is required");
  const p = resolve(file);
  let text;
  try {
    if (!existsSync(p) || !statSync(p).isFile()) throw new Error("no file");
    text = readFileSync(p, "utf8");
  } catch { throw new Usage("ledger not found or not a readable file"); }
  let l;
  try { l = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new Usage("ledger is not valid JSON"); }
  const bad = (why) => new Usage(`ledger is not a usable pipeline ledger: ${why}`);
  if (!l || typeof l !== "object" || Array.isArray(l) || !l.stages || typeof l.stages !== "object") throw bad("no stages");
  if (l.version !== 1) throw bad(`version ${JSON.stringify(l.version)}, this tool reads version 1`);
  if (typeof l.lane !== "string" || typeof l.touches !== "string" || typeof l.stopped !== "boolean") throw bad("lane, touches or stopped is wrong");
  const stages = {}, times = {};
  for (const s of STAGES) {
    const x = l.stages[s];
    if (!x || typeof x !== "object" || !STATES.includes(x.state) || !Number.isSafeInteger(x.rounds) || x.rounds < 0) throw bad(`stage ${s} is missing or has a bad field`);
    const hasProvider = x.provider !== undefined && x.provider !== null;
    if (hasProvider && !safeId(x.provider, true)) throw bad(`stage ${s} has a bad provider (one plain name, no path, URL or key)`);
    if (x.model !== null && x.model !== undefined && !safeId(x.model, false)) throw bad(`stage ${s} has a bad model (an id with no path, key, spaces or control characters, up to 100 characters)`);
    if (x.weights !== undefined && !WEIGHTS.includes(x.weights)) throw bad(`stage ${s} has a bad weights (open or closed-api)`);
    if (x.cost_usd !== undefined && x.cost_usd !== null && !(typeof x.cost_usd === "number" && Number.isFinite(x.cost_usd) && x.cost_usd >= 0)) throw bad(`stage ${s} has a bad cost_usd (a number from 0, or null)`);
    if (x.retries !== undefined && !(Number.isSafeInteger(x.retries) && x.retries >= 0)) throw bad(`stage ${s} has a bad retries (a whole number from 0)`);
    if (x.stop !== undefined && !isSafeStop(x.stop)) throw bad(`stage ${s} has a bad stop (one plain word, no path, URL or key, up to 40 characters)`);
    if (!(Number.isSafeInteger(x.tokens) && x.tokens >= 0) && !(x.tokens === null && hasProvider)) throw bad(`stage ${s} is missing or has a bad field`);
    if (s === "verify" && x.verdict != null && !VERDICTS.includes(x.verdict)) throw bad("the verify stage has an unknown verdict");
    stages[s] = { state: x.state, model: x.model ?? null, tokens: x.tokens, rounds: x.rounds };
    if (hasProvider) stages[s].provider = x.provider;
    if (x.weights !== undefined) stages[s].weights = x.weights;
    if (x.cost_usd !== undefined) stages[s].cost_usd = x.cost_usd;
    if (x.retries !== undefined) stages[s].retries = x.retries;
    if (x.stop !== undefined) stages[s].stop = x.stop;
    times[s] = stageTime(x);
    if (s === "verify") stages[s].verdict = x.verdict ?? null;
  }
  return { lane: l.lane, touches: l.touches, stopped: l.stopped, stop_reason: typeof l.stop_reason === "string" ? l.stop_reason : null, stages, times, evidence: l.evidence };
}

function evidenceOk(x) {
  return !!x && typeof x === "object" && !Array.isArray(x) && (x.exit === null || Number.isSafeInteger(x.exit)) && typeof x.passed === "boolean" && x.passed === (x.exit === 0) &&
    typeof x.command === "string" && x.command.length > 0 && typeof x.state === "string" && x.state.length > 0 && typeof x.at === "string" && !Number.isNaN(Date.parse(x.at));
}

function testFirst(l) {
  const tp = l.stages["tests-pre"].state;
  if (tp === "skipped") return { status: "n/a", reason: "this lane has no test stage" };
  if (tp !== "done") return { status: "missing", reason: "the test stage did not finish" };
  const un = (reason) => ({ status: "unproven", reason });
  const e = l.evidence;
  if (!e || typeof e !== "object" || Array.isArray(e) || (e.red == null && e.green == null)) return un("no evidence recorded, only a hand-written note");
  if (e.red == null) return un("no red run was recorded");
  if (!evidenceOk(e.red)) return un("the red run record could not be read");
  if (e.red.exit === null) return un("the red run was killed or never started, so it shows no failing test");
  if (e.red.passed) return un("the red run passed, so the tests were not shown to fail first");
  if (e.green == null) return un("no green run was recorded after the build");
  if (!evidenceOk(e.green)) return un("the green run record could not be read");
  if (!e.green.passed) return un("the green run did not pass");
  if (e.red.command !== e.green.command) return un("red and green ran different commands");
  if (!(Date.parse(e.red.at) < Date.parse(e.green.at))) return un("the red run was not recorded before the green run");
  if (e.red.state === e.green.state) return un("the tree did not change between the red and green runs");
  return { status: "proven", reason: "red run failed, then green run passed after the tree changed" };
}

function readText(file, what) {
  try { return readFileSync(resolve(file), "utf8").replace(/^\uFEFF/, ""); } catch { throw new Usage(`${what} file not found or unreadable`); }
}

function readLines(file, what) {
  const text = readText(file, what);
  return text.split(/\r?\n/).map((s, i) => ({ s: s.trim(), n: i + 1 })).filter((x) => x.s);
}

function readDeps(file) {
  if (file === undefined) return [];
  const SEP = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
  const lines = readLines(file, "dependencies").filter(({ s }) => !s.startsWith("#"));
  const rows = lines.filter(({ s }, i) => !(s.includes("|") && SEP.test(s)) && !(lines[i + 1] && lines[i + 1].s.includes("|") && SEP.test(lines[i + 1].s)));
  return rows.map(({ s: raw, n }) => {
    const s = raw.replace(/^\|/, "").replace(/\|$/, "").trim();
    const k = s.indexOf("|");
    const name = (k < 0 ? "" : s.slice(0, k)).trim().replace(/^`+|`+$/g, "").trim();
    const reason = k < 0 ? "" : s.slice(k + 1).trim();
    if (!name || !reason) throw new Usage(`dependency line ${n} needs "name | reason" with both filled in`);
    return { name, reason };
  });
}

function readGates(file) {
  if (file === undefined) return [];
  const text = readText(file, "gates");
  if (text.trimStart().startsWith("{")) {
    let j;
    try { j = JSON.parse(text); } catch { throw new Usage("gates file looks like JSON but is not valid JSON"); }
    if (!j || !Array.isArray(j.gates)) throw new Usage("gates JSON needs a gates array");
    return j.gates.map((g, i) => {
      const name = g && typeof g.name === "string" ? g.name.trim() : "";
      if (!name || !GATE_STATUS.includes(g.status)) throw new Usage(`gate ${i + 1} in the gates JSON needs a name and a status of pass, fail or pending`);
      return { name, status: g.status };
    });
  }
  return readLines(file, "gates").map(({ s, n }) => {
    const k = s.lastIndexOf("|");
    const name = k < 0 ? "" : s.slice(0, k).trim();
    const status = k < 0 ? "" : s.slice(k + 1).trim();
    if (!name || !GATE_STATUS.includes(status)) throw new Usage(`gate line ${n} needs "name | pass|fail|pending"`);
    return { name, status };
  });
}

function elapsed(v) {
  if (v === undefined) return null;
  if (!/^\d+(\.\d+)?$/.test(v) || !Number.isFinite(Number(v))) throw new Usage("--elapsed-min must be a non-negative number");
  return Number(v);
}

function outcome(l, gates = []) {
  const v = l.stages.verify.verdict;
  const notDone = STAGES.filter((s) => l.stages[s].state !== "done" && l.stages[s].state !== "skipped");
  if (l.stopped) return { outcome: "partial", reason: `the run was stopped: ${l.stop_reason || "no reason recorded"}` };
  const capped = STAGES.find((s) => l.stages[s].stop !== undefined && l.stages[s].stop !== "done");
  if (capped) return { outcome: "partial", reason: `stage ${capped} ended with stop ${l.stages[capped].stop}` };
  if (l.stages.verify.state !== "done") return { outcome: "partial", reason: "the run did not finish its checks" };
  if (l.stages.pr.state !== "done") return { outcome: "partial", reason: "the run did not reach its pull request" };
  if (notDone.length) return { outcome: "partial", reason: `${notDone.length} stage${notDone.length === 1 ? "" : "s"} did not finish` };
  if (v !== "green") return { outcome: "partial", reason: v ? `every stage finished but the checks ended ${v}` : "every stage finished but no check verdict was recorded" };
  const failed = gates.filter((g) => g.status === "fail").length;
  if (failed) return { outcome: "partial", reason: `${failed} gate${failed === 1 ? "" : "s"} failed` };
  return { outcome: "complete", reason: "every stage finished and the checks passed" };
}

function sameFile(a, b) {
  const real = (f) => { try { return realpathSync(resolve(f)); } catch { return resolve(f); } };
  return real(a) === real(b);
}

function build(flags) {
  if (flags.out !== undefined) for (const k of ["ledger", "deps", "gates"]) if (flags[k] !== undefined && sameFile(flags.out, flags[k])) throw new Usage(`--out must not be the same file as --${k}`);
  const l = readLedger(flags.ledger);
  if (flags.idea !== undefined && !flags.idea.trim()) throw new Usage("--idea must not be empty");
  const deps = readDeps(flags.deps);
  const gates = readGates(flags.gates);
  const el = elapsed(flags["elapsed-min"]);
  const o = outcome(l, gates);
  const totals = STAGES.reduce((t, s) => ({ tokens: t.tokens + (l.stages[s].tokens ?? 0), rounds: t.rounds + l.stages[s].rounds }), { tokens: 0, rounds: 0 });
  if (!Number.isSafeInteger(totals.tokens) || !Number.isSafeInteger(totals.rounds)) throw new Usage("ledger totals are too large to add exactly");
  const measured = totals.tokens > 0;
  const extended = STAGES.some((s) => "provider" in l.stages[s] || "cost_usd" in l.stages[s]);
  const sumCost = (names) => { const v = names.map((s) => l.stages[s].cost_usd).filter((c) => typeof c === "number"); return v.length ? Number(v.reduce((a, b) => a + b, 0).toFixed(10)) : null; };
  const rowTotals = { tokens: measured ? totals.tokens : null, rounds: totals.rounds };
  const unmeasured = STAGES.filter((s) => l.stages[s].tokens === null);
  if (extended) rowTotals.cost_usd = sumCost(STAGES);
  if (unmeasured.length) rowTotals.unmeasured_stages = unmeasured;
  if (STAGES.some((s) => "retries" in l.stages[s])) rowTotals.retries = STAGES.reduce((t, s) => t + (l.stages[s].retries ?? 0), 0);
  const result = {
    idea: flags.idea !== undefined ? flags.idea.trim() : "unnamed",
    lane: l.lane, touches: l.touches, stopped: l.stopped, stop_reason: l.stop_reason,
    stage_times: l.times,
    stages: Object.fromEntries(STAGES.map((s) => {
      const { state, model, tokens, rounds, provider, weights, cost_usd, retries, stop } = l.stages[s];
      const row = { state, model };
      if (provider !== undefined) row.provider = provider;
      if (weights !== undefined) row.weights = weights;
      if (cost_usd !== undefined) row.cost_usd = cost_usd;
      const tail = {};
      if (retries !== undefined) tail.retries = retries;
      if (stop !== undefined) tail.stop = stop;
      return [s, { ...row, tokens: measured ? tokens : null, rounds, ...tail }];
    })),
    tokens_measured: measured,
    totals: rowTotals,
    verify_verdict: l.stages.verify.verdict,
    elapsed_min: el,
    dependencies_added: deps,
    gates,
    gates_passed: gates.filter((g) => g.status === "pass").length,
    gates_failed: gates.filter((g) => g.status === "fail").length,
    outcome: o.outcome,
    outcome_reason: o.reason,
    test_first: testFirst(l),
  };
  if (extended) {
    const groups = new Map();
    for (const s of STAGES) { const k = l.stages[s].provider ?? "not stated"; groups.set(k, [...(groups.get(k) || []), s]); }
    result.by_provider = Object.fromEntries([...groups].map(([k, names]) => {
      const t = names.map((s) => l.stages[s].tokens).filter((v) => v !== null);
      return [k, { tokens: t.length ? t.reduce((a, b) => a + b, 0) : null, cost_usd: sumCost(names) }];
    }));
  }
  return result;
}

// Two bare counts, only when the ledger supplied retries or stop: no stage name, retry number or stop word (SPEC-LEDGER-PROVIDER, blind mode).
function blind(r) {
  const rows = STAGES.map((s) => r.stages[s]);
  const b = {
    idea: r.idea, outcome: r.outcome,
    gates: r.gates, gates_passed: r.gates_passed, gates_failed: r.gates_failed,
    dependencies_added: r.dependencies_added.length,
  };
  if (rows.some((x) => "retries" in x || "stop" in x)) {
    b.retried_stages = rows.filter((x) => x.retries > 0).length;
    b.capped_stages = rows.filter((x) => x.stop !== undefined && x.stop !== "done").length;
  }
  return b;
}

const usd = (c) => { let t = c.toFixed(6).replace(/0+$/, ""); if (t.endsWith(".")) t += "00"; else if (t.split(".")[1].length < 2) t += "0"; return `$${t}`; };
function stageText(x) {
  const model = x.model ? ` on ${x.model}` : "";
  const extra = ("provider" in x ? `, provider ${x.provider}` : "") +
    ("weights" in x ? `, weights: ${x.weights}` : ("provider" in x || (x.model && !CLAUDE_MODELS.includes(x.model))) ? ", weights: not stated" : "");
  const cost = "cost_usd" in x ? `, ${x.cost_usd === null ? "cost not measured" : usd(x.cost_usd)}` : "";
  return { head: `${x.state}${model}${extra}`, cost };
}
// eslint-disable-next-line no-control-regex -- the pattern deliberately matches control characters (sanitiser or secret scrubber)
const clean = (t) => String(t).replace(/[\u0000-\u001f\u007f]+/g, " ").trim();

function card(r, isBlind) {
  const out = [`# Run receipt: ${clean(r.idea)}`, "", `Outcome: **${r.outcome}**${isBlind ? "" : ` (${clean(r.outcome_reason)})`}`];
  if (!isBlind) {
    out.push(`Lane: ${r.lane}, touches ${r.touches}${r.elapsed_min !== null ? `, ${r.elapsed_min} min` : ""}`);
    out.push(`Check verdict: ${r.verify_verdict ?? "none yet"}`);
    out.push(`Test-first: ${r.test_first.status} (${clean(r.test_first.reason)})`, "", "## Stages");
    for (const s of STAGES) { const x = r.stages[s]; const t = stageText(x); out.push(`- ${s}: ${t.head}, ${x.tokens === null ? "tokens not measured" : `${x.tokens} tokens`}${t.cost}, ${x.rounds} rounds${"retries" in x ? `, retries ${x.retries}` : ""}${"stop" in x ? `, stop: ${x.stop}` : ""}, ${timeText(r.stage_times[s])}`); }
  }
  out.push("", "## Gates");
  if (!r.gates.length) out.push("- none recorded");
  for (const g of r.gates) out.push(`- ${clean(g.name)}: ${g.status}`);
  out.push("", "## Dependencies");
  if (isBlind) out.push(`- ${r.dependencies_added.length} added`);
  else if (!r.dependencies_added.length) out.push("- none added");
  else for (const d of r.dependencies_added) out.push(`- ${clean(d.name)}: ${clean(d.reason)}`);
  const counts = isBlind ? blind(r) : null;
  if (counts && "retried_stages" in counts) out.push("", "## Retries and stops", `- retried stages: ${counts.retried_stages}`, `- capped stages: ${counts.capped_stages}`);
  if (!isBlind) {
    const un = r.totals.unmeasured_stages;
    const costUn = STAGES.filter((s) => r.stages[s].cost_usd === null);
    const tok = r.totals.tokens === null ? "tokens not measured" : `${r.totals.tokens} tokens`;
    const cost = "cost_usd" in r.totals ? `, ${r.totals.cost_usd === null ? "cost not measured" : usd(r.totals.cost_usd)}` : "";
    const notes = [un ? `tokens not measured for ${un.join(", ")}` : "", costUn.length ? `cost not measured for ${costUn.join(", ")}` : ""].filter(Boolean);
    out.push("", "## Totals", `- ${tok}${cost}, ${r.totals.rounds} rounds${notes.length ? ` (${notes.join("; ")})` : ""}`);
    if ("by_provider" in r) { out.push("", "## By provider"); for (const [k, v] of Object.entries(r.by_provider)) out.push(`- ${k}: ${v.tokens === null ? "tokens not measured" : `${v.tokens} tokens`}, ${v.cost_usd === null ? "cost not measured" : usd(v.cost_usd)}`); }
  }
  return out.join("\n") + "\n";
}

function atomicWrite(file, text) {
  const p = resolve(file);
  const tmp = join(dirname(p), `.${basename(p)}.tmp-${process.pid}`);
  try { writeFileSync(tmp, text); renameSync(tmp, p); }
  catch { try { unlinkSync(tmp); } catch { /* nothing to clean */ } throw new Usage("--out cannot be written (does its folder exist?)"); }
  return p;
}

export function main(argv) {
  try {
    const flags = parse(argv);
    const full = build(flags);
    const isBlind = flags.blind === true;
    const shown = isBlind ? blind(full) : full;
    const text = flags.json === true ? JSON.stringify(shown, null, 2) + "\n" : card(full, isBlind);
    if (flags.out !== undefined) {
      if (!flags.out) throw new Usage("--out must not be empty");
      process.stdout.write(`${atomicWrite(flags.out, text)}\n`);
    } else process.stdout.write(text);
    return 0;
  } catch (e) {
    if (e instanceof Usage) { process.stderr.write(`${e.message}\n${USAGE}\n`); return 2; }
    process.stderr.write("unexpected failure: run with a valid ledger\n");
    return 2;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1])))) {
  process.exitCode = main(process.argv.slice(2));
}
