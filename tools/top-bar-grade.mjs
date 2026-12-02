#!/usr/bin/env node
// top-bar-grade: the shared grading kit for the top-bar rubric (docs/product/SPEC-TOP-BAR-RUBRIC.md, "CLI contract").
//   node tools/top-bar-grade.mjs <command> [flags]
//   commands: parse, prompt, record, check-family, noise, median, agreement, check-baseline, cap,
//             seal, check-sealed, read-held-out, fix-round, count-claim
// Covers TBR-1 (parse), TBR-2 and TBR-4 (deterministic, blind prompt), TBR-3 (score record), TBR-5 and TBR-R8 (agreement wording),
// TBR-6 and TBR-12 (grader family), TBR-7 (noise floor), TBR-8 (pinned SHA), TBR-10 (objective caps), TBR-11 (sealed set),
// and the rules TBR-R1, R2, R3 (banned criteria, no arm label, receipts for Reader B only), R5 (median of 3), R6 (version on every record).
// Exit codes: 0 ok; 1 a verdict that says no (words on stdout); 2 bad or missing input (one line on stderr, never a stack).
// Plain Node, only node: imports, no network. Author text, receipts and file contents are never written to stderr.
// A refused write creates or changes no file: every check runs before the first write.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

// Lane names the score-shaped commands (record, noise, median, cap) accept; `parse` reads the rubric's own table.
const LANES = [
  "Visual design",
  "Interaction and states",
  "Story of the run and product judgment",
  "Accessibility (mainstream)",
  "Architecture and contracts",
  "Test and CI rigor",
  "Honesty and scale",
];
const BANNED = /grandparent|elder|easy view|larger[- ]than[- ]standard|bigger controls/i; // TBR-R1, R2
const FAMILIES = { claude: ["claude"], gpt: ["gpt"], qwen: ["qwen"], llama: ["llama"], gemini: ["gemini"], mistral: ["mistral"] };
const IMPACTS = ["minor", "moderate", "serious", "critical"];

class Fail extends Error {
  /** @param {number} code @param {string} msg */
  constructor(code, msg) {
    super(String(msg).replace(/\s+/g, " ").slice(0, 300));
    this.code = code;
  }
}
const bad = (msg) => new Fail(2, msg);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isScore = (v) => Number.isInteger(v) && v >= 1 && v <= 10;
const isCount = (v) => Number.isInteger(v) && v >= 0;
const isText = (v) => typeof v === "string" && v.trim() !== "";
const sha256 = (s) => createHash("sha256").update(s, "utf8").digest("hex");
let stdout = "";
const say = (s) => { stdout += s + "\n"; };

// ---- file helpers: errors name the flag, never the content ----
function readText(file, flag) {
  try { return fs.readFileSync(file, "utf8"); } catch { throw bad(`cannot read the ${flag} file`); }
}
function readJson(file, flag) {
  const t = readText(file, flag);
  try { return JSON.parse(t); } catch { throw bad(`the ${flag} file is not valid JSON`); }
}
function writeText(file, text) {
  try { fs.writeFileSync(file, text); } catch { throw bad("cannot write the output file"); }
}

// ---- TBR-1: the rubric ----
/** @typedef {{name:string, reader:string, anchors:Record<string,string>}} Lane */
/** @param {string} text @returns {{version:string, lanes:Lane[], rules:{id:string,text:string}[]}} */
function parseRubric(text) {
  const vm = /^Rubric version: (\d+\.\d+)\s*$/m.exec(text);
  if (!vm) throw bad("the rubric has no 'Rubric version: X.Y' line");
  const lines = text.split(/\r?\n/);
  const rows = [];
  const h = lines.findIndex((l) => /^\|\s*Lane\s*\|/.test(l));
  for (let i = h + 1; h >= 0 && i < lines.length && lines[i].startsWith("|"); i++) {
    const c = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((x) => x.trim());
    if (!c.every((x) => /^:?-+:?$/.test(x))) rows.push(c);
  }
  if (rows.length !== 7) throw bad(`the rubric must have seven lanes, found ${rows.length}`);
  const lanes = rows.map((c) => {
    const [name, reader, a2, a5, a8, a10] = c;
    for (const [k, v] of [["2", a2], ["5", a5], ["8", a8]]) if (!v) throw bad(`lane ${name} has no anchor ${k}`);
    if (!["A", "B", "A and B"].includes(reader)) throw bad(`lane ${name}: reader must be A, B or A and B`);
    return { name, reader, anchors: { 2: a2, 5: a5, 8: a8, ...(a10 ? { 10: a10 } : {}) } };
  });
  const rules = [];
  for (const l of lines) {
    const m = /^- (TBR-R\d+)(?: \([^)]*\))?: (.+)$/.exec(l);
    if (m) rules.push({ id: m[1], text: m[2] });
  }
  if (!rules.length) throw bad("the rubric has no TBR-R rules");
  return { version: vm[1], lanes, rules };
}

// ---- TBR-2, TBR-4: the blind, deterministic prompt ----
// Drops any clause (split on ; and sentence ends) that names a banned criterion, line by line.
function stripBanned(text) {
  return text.split("\n").map((line) => {
    if (!BANNED.test(line)) return line;
    return line.split(/;\s*|(?<=\.)\s+/).filter((seg) => !BANNED.test(seg)).join("; ");
  }).join("\n");
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function loadSet(dir, flag) {
  let st;
  try { st = fs.statSync(dir); } catch { throw bad(`${flag} directory not found`); }
  if (!st.isDirectory()) throw bad(`${flag} is not a directory`);
  const mf = path.join(dir, "manifest.json");
  if (!fs.existsSync(mf)) throw bad(`${flag} directory has no manifest.json`);
  const m = readJson(mf, `${flag} manifest.json`);
  if (!isObj(m) || !Array.isArray(m.shots) || !m.shots.length) throw bad(`${flag} manifest.json needs a non-empty shots list`);
  const modes = m.shots.map((s) => {
    const okFile = isObj(s) && isText(s.file) && path.basename(s.file) === s.file && fs.existsSync(path.join(dir, s.file));
    if (!okFile) throw bad(`${flag} manifest.json lists a shot file that is missing or not a plain file name`);
    if (typeof s.mode !== "string" || !/^[a-z0-9][a-z0-9_-]{0,31}$/i.test(s.mode) || BANNED.test(s.mode)) throw bad(`${flag} manifest.json has a bad shot mode`);
    return s.mode;
  });
  return { modes, arm: typeof m.arm === "string" ? m.arm : "", receipt: typeof m.receipt === "string" ? m.receipt : "" };
}

function buildPrompt(rubric, setA, setB, laneName, seed) {
  let lanes = rubric.lanes;
  if (laneName !== undefined) {
    lanes = lanes.filter((l) => l.name.toLowerCase() === laneName.toLowerCase());
    if (!lanes.length) throw bad("unknown --lane value; use a lane name from the rubric");
  }
  const arms = [setA.arm, setB.arm].filter(Boolean).map((a) => new RegExp(escapeRe(a), "gi"));
  const receiptOf = (s) => stripBanned(arms.reduce((t, re) => t.replace(re, "[set]"), s.receipt)).trim();
  const out = [
    `Grade two sets of product screenshots against the rubric below (rubric version ${rubric.version}).`,
    "Give each set a score from 1 to 10 in every lane. The anchors for 2, 5 and 8 are fixed; 10 is aspirational.",
    "Judge only what you are shown. Do not guess who made either set.",
    "",
  ];
  for (const l of lanes) {
    out.push(`Lane: ${stripBanned(l.name)}`, `Reader: ${l.reader}`);
    for (const k of ["2", "5", "8"]) out.push(`  Score ${k}: ${stripBanned(l.anchors[k])}`);
    if (/\bB\b/.test(l.reader)) { // TBR-R3: receipts only for lanes whose reader includes B
      for (const [label, s] of [["Set A", setA], ["Set B", setB]]) {
        const r = receiptOf(s);
        if (r) out.push(`  Run receipts, ${label}:`, ...r.split("\n").map((x) => `    ${x}`));
      }
    }
    out.push("");
  }
  const block = (label, s) => [`${label}: ${s.modes.length} screenshots`, ...s.modes.map((m, i) => `  Screenshot ${i + 1} (${m} mode)`)];
  const flip = createHash("sha256").update(`order:${seed}`).digest()[0] & 1; // seeded, never random (TBR-4)
  const sets = flip ? [block("Set B", setB), block("Set A", setA)] : [block("Set A", setA), block("Set B", setB)];
  out.push(...sets[0], "", ...sets[1], "");
  return out.join("\n");
}

// ---- TBR-6, TBR-12: grader family ----
function loadFamilies(file) {
  if (file === undefined) return FAMILIES;
  const j = readJson(file, "--families");
  const okShape = isObj(j) && Object.keys(j).length > 0 && Object.values(j).every((v) => Array.isArray(v) && v.length > 0 && v.every(isText));
  if (!okShape) throw bad("the --families file must map each family to a list of model-name prefixes");
  return j;
}
function familyOf(model, fams) {
  const m = model.trim().toLowerCase();
  const bare = m.replace(/^[^/]+\//, ""); // ignore a vendor/ prefix
  for (const [fam, prefixes] of Object.entries(fams)) {
    for (const p of prefixes) if (bare.startsWith(p.toLowerCase()) || m.startsWith(p.toLowerCase())) return fam;
  }
  throw bad(`unknown model family for ${model}`);
}
/** Returns a refusal line, or "" when every grader is outside the generator's family. */
function familyClash(graders, generator, fams) {
  const gen = familyOf(generator, fams);
  const famsOf = graders.map((g) => familyOf(g, fams));
  const i = famsOf.indexOf(gen);
  return i < 0 ? "" : `refused: grader ${graders[i]} is in the ${gen} family, the same family as the generator ${generator}`;
}

// ---- TBR-3: the score record ----
function cmdRecord(f) {
  const rubric = parseRubric(readText(f.rubric, "--rubric"));
  const r = readJson(f.in, "--in");
  if (!isObj(r)) throw bad("the --in record must be a JSON object");
  const need = (name, ok) => { if (!ok) throw bad(`record field ${name} is missing or invalid`); };
  need("n", Number.isInteger(r.n) && r.n >= 1);
  need("arm", isText(r.arm));
  need("generator_model", isText(r.generator_model));
  need("rubric_version", isText(r.rubric_version));
  need("votes", typeof r.votes === "string" && /^[0-3]-[0-3]$/.test(r.votes) && Number(r.votes[0]) + Number(r.votes[2]) === 3);
  const single = r.grader_model !== undefined, panel = r.grader_models !== undefined;
  if (single === panel) throw bad("give exactly one of grader_model or grader_models");
  if (single) need("grader_model", isText(r.grader_model));
  else if (!Array.isArray(r.grader_models) || !r.grader_models.length || !r.grader_models.every(isText)) throw bad("grader_models must be a non-empty list of model names");
  need("scores", isObj(r.scores) && Object.keys(r.scores).length === LANES.length && LANES.every((l) => isScore(r.scores[l])));
  if (r.rubric_version !== rubric.version) throw bad(`rubric_version ${r.rubric_version} does not match the rubric file (${rubric.version})`);
  const fams = loadFamilies(f.families);
  const graders = single ? [r.grader_model] : r.grader_models;
  const clash = familyClash(graders, r.generator_model, fams);
  if (clash) { say(clash); return 1; }
  const written = {
    n: r.n, arm: r.arm, generator_model: r.generator_model, generator_family: familyOf(r.generator_model, fams),
    ...(single ? { grader_model: r.grader_model } : { grader_models: r.grader_models }),
    grader_families: graders.map((g) => familyOf(g, fams)),
    rubric_version: r.rubric_version, votes: r.votes,
    scores: Object.fromEntries(LANES.map((l) => [l, r.scores[l]])),
  };
  writeText(f.out, JSON.stringify(written, null, 2) + "\n");
  say("record written");
  return 0;
}

// ---- TBR-7, TBR-R5: noise and median ----
function cmdNoise(f) {
  const j = readJson(f.in, "--in");
  if (!isObj(j) || !Array.isArray(j.runs) || j.runs.length !== 5) throw bad("noise needs exactly 5 runs (five scorings of one fixed input)");
  j.runs.forEach((run, i) => {
    if (!isObj(run)) throw bad(`run ${i + 1} must be an object of lane scores`);
    for (const k of Object.keys(run)) if (!LANES.includes(k)) throw bad(`run ${i + 1} has an unknown lane`);
    for (const l of LANES) {
      if (!(l in run)) throw bad(`run ${i + 1} is missing lane ${l}`);
      if (!isScore(run[l])) throw bad(`run ${i + 1} lane ${l}: score must be an integer 1 to 10`);
    }
  });
  const over = [];
  for (const l of LANES) {
    const v = j.runs.map((r) => r[l]);
    const spread = Math.max(...v) - Math.min(...v);
    if (spread > 1) over.push(`${l}: spread ${spread}, fail (at most 1 allowed)`);
  }
  if (!over.length) { say("noise check ok: every lane spread is 1 or less"); return 0; }
  over.forEach(say);
  say(`noise check not passed: ${over.length} lane(s) over the limit; revise the grader prompt`);
  return 1;
}
function cmdMedian(f) {
  const j = readJson(f.in, "--in");
  if (!isObj(j) || !Object.keys(j).length) throw bad("median input must be an object of lane to three scores");
  const res = Object.entries(j).map(([lane, v]) => {
    if (!LANES.includes(lane)) throw bad("median input has an unknown lane");
    if (!Array.isArray(v) || v.length !== 3) throw bad(`lane ${lane} needs exactly 3 scores`);
    if (!v.every(isScore)) throw bad(`lane ${lane}: scores must be integers 1 to 10`);
    const s = [...v].sort((a, b) => a - b);
    return [lane, { median: s[1], min: s[0], max: s[2] }];
  });
  say(JSON.stringify(Object.fromEntries(res), null, 2));
  return 0;
}

// ---- TBR-5, TBR-R5, TBR-R8: agreement ----
function wilson(k, n) { // 95 percent Wilson score interval
  const z = 1.959963984540054, p = k / n, d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}
function cmdAgreement(f) {
  const count = (v, flag) => { if (!/^\d+$/.test(v)) throw bad(`${flag} must be a whole number`); return Number(v); };
  const agree = count(f.agree, "--agree"), total = count(f.total, "--total");
  if (total < 1) throw bad("--total must be at least 1");
  if (agree > total) throw bad("--agree cannot be above --total");
  const [low, high] = wilson(agree, total);
  const claim = total < 20 ? "model-graded" : agree * 5 >= total * 4 ? "consistent with" : null;
  if (f.json) {
    say(JSON.stringify({ agree, total, low: +low.toFixed(4), high: +high.toFixed(4), claim }));
    return 0;
  }
  const pct = (x) => `${Math.round(x * 100)}%`;
  say(`${agree} of ${total} agree (${pct(agree / total)}).`);
  say(`95% interval (Wilson): ${pct(low)} to ${pct(high)}.`);
  if (claim === "model-graded") say("Claim: model-graded only (fewer than 20 marks).");
  else if (claim) say("Claim: consistent with agreement between the grader and the marks.");
  else say("No claim: agreement is under 80%, so the rubric is revised before any claim.");
  return 0;
}

// ---- TBR-8: pinned baseline ----
function cmdCheckBaseline(f) {
  const sha = f.sha.toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(sha)) throw bad("--sha must be 40 hex characters");
  const pins = readJson(f.pins, "--pins");
  if (!isObj(pins) || !Object.hasOwn(pins, f.target)) throw bad(`unpinned target: ${f.target}`);
  const pinned = String(pins[f.target]).toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(pinned)) throw bad(`the pinned SHA for ${f.target} is not 40 hex characters`);
  if (pinned === sha) { say(`baseline ok: ${f.target} is at its pinned SHA`); return 0; }
  say(`new baseline: ${f.target} moved from ${pinned} to ${sha}; a moved target is a new baseline (TBR-R9)`);
  return 1;
}

// ---- TBR-10: objective caps ----
function cmdCap(f) {
  const j = readJson(f.in, "--in");
  if (!isObj(j) || !isObj(j.raw) || !isObj(j.checks)) throw bad("cap input needs raw and checks objects");
  for (const l of LANES) if (!isScore(j.raw[l])) throw bad(`raw score for lane ${l} must be an integer 1 to 10`);
  const { accessibility: a, tests: t, architecture: ar, lint } = j.checks;
  if (!isObj(a) || !Array.isArray(a.axe) || !a.axe.every((x) => isObj(x) && IMPACTS.includes(x.impact))) throw bad("checks.accessibility.axe must list violations with an impact");
  if (!isCount(a.contrast_failures) || !isCount(a.target_failures)) throw bad("checks.accessibility counts must be whole numbers, 0 or more");
  if (!isObj(t) || !Array.isArray(t.runs) || t.runs.length !== 3 || !t.runs.every((x) => x === "pass" || x === "fail")) throw bad("checks.tests.runs must be 3 runs of pass or fail");
  if (!isObj(ar) || !isCount(ar.boundaries_without_schema)) throw bad("checks.architecture.boundaries_without_schema must be a whole number, 0 or more");
  if (!isObj(lint) || !isCount(lint.off_token_count)) throw bad("checks.lint.off_token_count must be a whole number, 0 or more");
  const why = Object.fromEntries(LANES.map((l) => [l, []]));
  const serious = a.axe.filter((x) => x.impact === "serious" || x.impact === "critical").length;
  if (serious) why["Accessibility (mainstream)"].push(`${serious} axe violation(s) at serious or critical impact`);
  if (a.contrast_failures) why["Accessibility (mainstream)"].push(`${a.contrast_failures} contrast failure(s)`);
  if (a.target_failures) why["Accessibility (mainstream)"].push(`${a.target_failures} target failure(s)`);
  if (t.runs.includes("fail")) why["Test and CI rigor"].push("a red or flaky suite in 3 runs");
  if (ar.boundaries_without_schema) why["Architecture and contracts"].push(`${ar.boundaries_without_schema} stage boundary(ies) without schema validation`);
  if (lint.off_token_count) why["Visual design"].push(`${lint.off_token_count} off-token value(s)`);
  const lanes = Object.fromEntries(LANES.map((l) => {
    const raw = j.raw[l], reported = why[l].length ? Math.min(raw, 5) : raw;
    return [l, { raw, reported, capped: reported < raw, reasons: why[l] }];
  }));
  say(JSON.stringify({ lanes }, null, 2));
  return 0;
}

// ---- TBR-11: sealed set and read-once held-out scores ----
function cmdSeal(f) {
  const ideas = readJson(f.ideas, "--ideas");
  if (!isObj(ideas) || !Object.keys(ideas).length || !Object.values(ideas).every((v) => typeof v === "string")) throw bad("--ideas must map each idea id to its text");
  writeText(f.out, JSON.stringify(Object.fromEntries(Object.entries(ideas).map(([k, v]) => [k, sha256(v)])), null, 2) + "\n");
  say(`sealed ${Object.keys(ideas).length} ideas`);
  return 0;
}
function cmdCheckSealed(f) {
  const sealed = readJson(f.sealed, "--sealed"), ideas = readJson(f.ideas, "--ideas");
  if (!isObj(sealed) || !Object.values(sealed).every(isText)) throw bad("--sealed must map each idea id to a hash");
  if (!isObj(ideas) || !Object.values(ideas).every((v) => typeof v === "string")) throw bad("--ideas must map each idea id to its text");
  const problems = [];
  for (const [id, h] of Object.entries(sealed)) {
    if (!Object.hasOwn(ideas, id)) problems.push(`${id}: missing from the ideas`);
    else if (sha256(ideas[id]) !== h) problems.push(`${id}: hash differs from the sealed one`);
  }
  for (const id of Object.keys(ideas)) if (!Object.hasOwn(sealed, id)) problems.push(`${id}: not in the sealed set`);
  if (!problems.length) { say(`sealed ok: ${Object.keys(sealed).length} ideas match`); return 0; }
  problems.forEach((p) => say(`rejected ${p}`));
  return 1;
}
function loadState(file) {
  if (!fs.existsSync(file)) return { sets: {} };
  const s = readJson(file, "--state");
  if (!isObj(s) || !isObj(s.sets)) throw bad("the --state file is not a held-out state file");
  return s;
}
function stateCmd(f, act) {
  if (f.set === "__proto__") throw bad("bad --set name");
  const state = loadState(f.state);
  const cur = Object.hasOwn(state.sets, f.set) ? state.sets[f.set] : { read: false, spent: false };
  const save = (next) => writeText(f.state, JSON.stringify({ sets: { ...state.sets, [f.set]: next } }, null, 2) + "\n");
  if (act === "read") {
    if (cur.spent) { say(`refused: held-out set ${f.set} is spent; it is reported as development`); return 1; }
    if (cur.read) { say(`refused: held-out scores are read once, and ${f.set} was already read`); return 1; }
    save({ read: true, spent: false });
    say(`read noted for ${f.set}; the scores are read once`);
    return 0;
  }
  if (act === "fix") {
    if (!cur.read) { say(`fix round noted before any read; ${f.set} stays unspent`); return 0; }
    save({ read: true, spent: true });
    say(`fix round after a read: ${f.set} is now spent and is reported as development`);
    return 0;
  }
  if (cur.spent) { say(`${f.set} is spent: it is reported as development and does not count toward the claim`); return 1; }
  say(`${f.set} counts toward the claim`);
  return 0;
}

// ---- command table ----
// flags: value flags; bool: switches; req: required flags, checked in this order.
const COMMANDS = {
  parse: { flags: ["rubric"], bool: ["json"], req: ["rubric"], run(f) {
    const r = parseRubric(readText(f.rubric, "--rubric"));
    if (f.json) say(JSON.stringify(r, null, 2));
    else {
      say(`Rubric version ${r.version}: ${r.lanes.length} lanes, ${r.rules.length} rules`);
      for (const l of r.lanes) say(`  ${l.name} (reader ${l.reader})`);
    }
    return 0;
  } },
  prompt: { flags: ["rubric", "set-a", "set-b", "lane", "seed"], bool: [], req: ["rubric", "set-a", "set-b"], run(f) {
    const rubric = parseRubric(readText(f.rubric, "--rubric"));
    const a = loadSet(f["set-a"], "--set-a"), b = loadSet(f["set-b"], "--set-b");
    stdout += buildPrompt(rubric, a, b, f.lane, f.seed ?? "0");
    return 0;
  } },
  record: { flags: ["rubric", "in", "out", "families"], bool: [], req: ["rubric", "in", "out"], run: cmdRecord },
  "check-family": { flags: ["grader", "generator", "families"], bool: [], req: ["grader", "generator"], run(f) {
    const fams = loadFamilies(f.families);
    const clash = familyClash([f.grader], f.generator, fams);
    say(clash || "families differ");
    return clash ? 1 : 0;
  } },
  noise: { flags: ["in"], bool: [], req: ["in"], run: cmdNoise },
  median: { flags: ["in"], bool: [], req: ["in"], run: cmdMedian },
  agreement: { flags: ["agree", "total"], bool: ["json"], req: ["agree", "total"], run: cmdAgreement },
  "check-baseline": { flags: ["pins", "target", "sha"], bool: [], req: ["pins", "target", "sha"], run: cmdCheckBaseline },
  cap: { flags: ["in"], bool: [], req: ["in"], run: cmdCap },
  seal: { flags: ["ideas", "out"], bool: [], req: ["ideas", "out"], run: cmdSeal },
  "check-sealed": { flags: ["sealed", "ideas"], bool: [], req: ["sealed", "ideas"], run: cmdCheckSealed },
  "read-held-out": { flags: ["state", "set"], bool: [], req: ["state", "set"], run: (f) => stateCmd(f, "read") },
  "fix-round": { flags: ["state", "set"], bool: [], req: ["state", "set"], run: (f) => stateCmd(f, "fix") },
  "count-claim": { flags: ["state", "set"], bool: [], req: ["state", "set"], run: (f) => stateCmd(f, "count") },
};

function parseArgs(spec, argv) {
  const f = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const name = a.startsWith("--") ? a.slice(2) : null;
    if (name !== null && spec.bool.includes(name)) f[name] = true;
    else if (name !== null && spec.flags.includes(name)) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw bad(`${a} needs a value`);
      f[name] = v;
      i++;
    } else throw bad(`unexpected argument ${a.slice(0, 40)}`);
  }
  for (const r of spec.req) if (f[r] === undefined) throw bad(`missing required flag --${r}`);
  return f;
}

function main(argv) {
  const spec = Object.hasOwn(COMMANDS, argv[0] ?? "") ? COMMANDS[argv[0]] : null;
  if (!spec) throw bad(`usage: top-bar-grade.mjs <${Object.keys(COMMANDS).join("|")}> [flags]`);
  return spec.run(parseArgs(spec, argv.slice(1)));
}

let code;
try {
  code = main(process.argv.slice(2));
} catch (e) {
  if (e instanceof Fail) { code = e.code; stdout = ""; process.stderr.write(`${e.message}\n`); }
  else { code = 2; stdout = ""; process.stderr.write("unexpected failure; no details are printed\n"); }
}
process.stdout.write(stdout);
process.exitCode = code;
