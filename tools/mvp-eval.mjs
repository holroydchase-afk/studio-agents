#!/usr/bin/env node
// mvp-eval: the blind-scored eval harness for MVP-o-matic (docs/mvp-o-matic-plan.md, section 5, step 3).
// It only prepares and tallies. It never calls a model, never touches the network, never starts a process.
//   node tools/mvp-eval.mjs plan  --ideas FILE --arms A,B[,C] --runs N --seed S --out DIR
//   node tools/mvp-eval.mjs pack  --results DIR --out DIR2 --seed S
//   node tools/mvp-eval.mjs tally --grades FILE --key FILE
// plan: ideas file lines are `slug | idea text`; writes OUT/plan.json (shuffled runs with opaque ids). Idea text is not copied.
// pack: reads RESULTS/plan.json plus RESULTS/<id>/{receipt.json,notes.md}; writes OUT/packets/<pair>/{X,Y}/ (blind) and
//       OUT/key.json beside them. The first arm is the baseline; it is paired with each other arm per idea and run.
// tally: grades file lines are `pair | X|Y|tie|no`; counts wins per arm out of N (ties count in N, `no` cards do not).
// Exit 0 ok, 2 usage or bad input (one-line reason on stderr, never a stack). Atomic writes, never follows a symlink
// for results input, secrets are refused and never echoed.
import { readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, lstatSync, statSync, realpathSync, unlinkSync } from "node:fs";
import { resolve, join, dirname, basename, relative, isAbsolute } from "node:path";
import { joinedViews } from "./secret-patterns.mjs";

class Usage extends Error {}

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ARM = /^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/;
const ID = /^r\d{2,6}$/;
const FILE_MAX = 1024 * 1024;
const MIN_N = 6;

const SECRET_LINE = [
  /(api[_-]?key|secret|token|passw(?:or)?d|pwd)[A-Za-z0-9_-]{0,64}["']?\s*[:=]\s*["']?\S{8,}/i,
  /(?<![A-Za-z0-9])[sr]k_test_[A-Za-z0-9]{16,}/,
  /(?<![A-Za-z0-9_])re_(?=[A-Za-z_]{0,63}[0-9])(?=[A-Za-z0-9_]{0,63}[A-Z])[A-Za-z0-9_]{24,}/,
  /(?<![A-Za-z0-9])sbp_[0-9a-f]{40}/,
  /(?<![A-Za-z0-9])sb_secret_[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/,
  /(?<![A-Za-z0-9])hf_[A-Za-z0-9]{30,}/,
  /(?<![A-Za-z0-9])ya29\.[A-Za-z0-9_-]{20,}/,
  /Bearer\s+[A-Za-z0-9._~+/=-]{20,}/i,
  /[A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/[^\s:/@]+:[^\s@/]{4,}@/,
  /hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{16,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/,
  /gh[pousr]_[A-Za-z0-9]{30,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/,
  /(?<![A-Za-z0-9])[sr]k_live_[A-Za-z0-9]{16,}/,
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/,
  /(AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}/,
  /AIza[0-9A-Za-z_-]{35}/,
  /(?<![A-Za-z0-9_-])(?:(?!eyJ)[A-Za-z0-9_-])*eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

// Words that would tell a grader which arm or model made a packet (matched as whole words, any case).
const LEAK_WORDS = ["sonnet", "opus", "haiku", "tokens?", "rounds?", "elapsed\\w*", "minutes?", "models?", "lane", "verify", "staff-pm", "tests-pre"];
const STRICT_WORDS = ["build", "pr"]; // stage names: refused in the receipt, where they can only come from a gate name

// Fold text before any scan: no invisible or combining characters, compatibility forms (fullwidth) to plain,
// then for name matching lowercase and map common Cyrillic and Greek lookalikes to Latin.
// eslint-disable-next-line no-control-regex -- the pattern deliberately matches control characters (sanitiser or secret scrubber)
const strip = (s) => String(s).normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");
const LOOK = { "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "х": "x", "у": "y", "і": "i", "ї": "i", "ѕ": "s", "ј": "j", "һ": "h", "ԁ": "d", "ӏ": "l", "к": "k", "м": "m", "н": "h", "т": "t", "в": "b", "ѵ": "v", "ο": "o", "ρ": "p", "ν": "v", "ι": "i", "α": "a", "κ": "k", "τ": "t", "υ": "u", "ɑ": "a", "ı": "i", "ɡ": "g", "ｌ": "l" };
// eslint-disable-next-line no-control-regex -- the pattern deliberately matches control characters (sanitiser or secret scrubber)
const fold = (s) => strip(s).toLowerCase().replace(/[^\x00-\x7f]/g, (c) => LOOK[c] ?? c);
const safe = (s) => String(s).replace(/[^\x20-\x7e]/g, "?");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (alts) => new RegExp(`(?<![A-Za-z0-9])(?:${alts.join("|")})(?![A-Za-z0-9])`, "i");
// Names stick to digits (opus4, 1200tokens, mvp2) and arms get spelled with other separators (mvp-kit, mvp kit), so
// long names match with letters-only borders and optional separators between letters. One- and two-letter arm names
// (A, B) would match every "a", so they only count when written as an arm: "arm A", "variant b", "B arm".
const SEP = "[\\s_.-]*";
function leakRegex(arms) {
  const long = [], short = [];
  for (const a of arms) {
    const t = a.toLowerCase().replace(/[-_]+/g, "");
    if (t.length <= 2) short.push(esc(t));
    else long.push([...t].map(esc).join(SEP));
  }
  const alts = [...long, ...LEAK_WORDS];
  const parts = [`(?<![a-z])(?:${alts.join("|")})(?![a-z])`];
  if (short.length) {
    const s = short.join("|");
    parts.push(`(?<![a-z])(?:arm|variant|group|condition|treatment)[\\s_.:-]*(?:${s})(?![a-z])`, `(?<![a-z0-9])(?:${s})[\\s_.-]*(?:arm|variant|group|condition)(?![a-z])`);
  }
  return new RegExp(parts.join("|"), "i");
}

function parse(argv) {
  const [cmd, ...rest] = argv;
  const allowed = { plan: ["ideas", "arms", "runs", "seed", "out"], pack: ["results", "out", "seed"], tally: ["grades", "key"] }[cmd];
  if (!allowed) throw new Usage("usage: mvp-eval.mjs plan|pack|tally (see the header of the tool)");
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith("--") || a.length <= 2) throw new Usage("unexpected argument");
    const name = a.slice(2);
    if (!allowed.includes(name)) throw new Usage("unknown flag");
    if (i + 1 >= rest.length || rest[i + 1].startsWith("--")) throw new Usage(`--${name} needs a value`);
    flags[name] = rest[++i];
  }
  const need = { plan: allowed, pack: allowed, tally: allowed }[cmd];
  for (const n of need) if (flags[n] === undefined) throw new Usage(`--${n} is required`);
  return { cmd, flags };
}

function intFlag(v, name, min) {
  if (!/^-?\d{1,15}$/.test(v)) throw new Usage(`--${name} must be a whole number`);
  const n = Number(v);
  if (n < min) throw new Usage(`--${name} must be ${min} or more`);
  return n;
}

// seeded shuffle: mulberry32, same seed gives the same order on every machine
function rng(seed) {
  let a = ((seed % 4294967296) + 4294967296) % 4294967296;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function atomicWrite(p, text) {
  const tmp = join(dirname(p), `.${basename(p)}.${process.pid}.tmp`);
  try { writeFileSync(tmp, text); renameSync(tmp, p); }
  catch (e) { try { unlinkSync(tmp); } catch {} throw e; }
}

function readText(p, what) {
  let st;
  try { st = lstatSync(p); } catch { throw new Usage(`${what} not found`); }
  if (st.isSymbolicLink()) throw new Usage(`${what} is a symlink: refusing to follow it`);
  if (!st.isFile()) throw new Usage(`${what} is not a regular file`);
  if (st.size > FILE_MAX) throw new Usage(`${what} is larger than 1 MB`);
  const buf = readFileSync(p);
  if (buf.includes(0)) throw new Usage(`${what} is not text`);
  return buf.toString("utf8").replace(/^\ufeff/, "");
}

function checkNoSecret(text, what) {
  const lines = strip(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const hit = SECRET_LINE.some((re) => re.test(lines[i])) || joinedViews(lines, i).some(([t]) => SECRET_LINE.some((re) => re.test(t)));
    if (hit) throw new Usage(`${what} line ${i + 1} looks like a secret (value not shown): remove it and try again`);
  }
}

function readJson(p, what) {
  const t = readText(p, what);
  try { return JSON.parse(t); } catch { throw new Usage(`${what} is not valid JSON`); }
}

function realOrSelf(p) { try { return realpathSync(p); } catch { return null; } }

// out must be new or an empty folder, and never the input folder (also through a link)
function prepareOut(out, inputs) {
  const abs = resolve(out);
  let st = null;
  try { st = statSync(abs); } catch { st = null; }
  if (st && !st.isDirectory()) throw new Usage("--out exists and is not a folder");
  const real = st ? realpathSync(abs) : join(realOrSelf(dirname(abs)) ?? dirname(abs), basename(abs));
  for (const inp of inputs) {
    const r = realOrSelf(inp) ?? resolve(inp);
    const rel = relative(r, real);
    if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) throw new Usage("--out must not be, or sit inside, the input");
  }
  return { abs, existing: !!st };
}

// ---------- plan ----------
function cmdPlan(f) {
  const runs = intFlag(f.runs, "runs", 1);
  if (runs > 50) throw new Usage("--runs must be 50 or less");
  const seed = intFlag(f.seed, "seed", -1e15);
  const arms = f.arms.split(",");
  if (arms.length < 2 || arms.length > 3) throw new Usage("--arms needs two or three names");
  if (arms.some((a) => !ARM.test(a))) throw new Usage("each arm name is letters, digits, hyphen or underscore");
  if (new Set(arms.map((a) => a.toLowerCase())).size !== arms.length) throw new Usage("arm names must be different");

  const ideasPath = resolve(f.ideas);
  const text = readText(ideasPath, "ideas file");
  checkNoSecret(text, "an idea"); // before the shape check: a split secret's continuation line has no `slug |`
  const slugs = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const bar = raw.indexOf("|");
    if (bar < 0) throw new Usage("each idea line must be `slug | idea text`");
    const slug = raw.slice(0, bar).trim();
    const body = raw.slice(bar + 1).trim();
    if (!slug || !SLUG.test(slug) || slug.length > 40) throw new Usage("each idea needs a slug of lowercase letters, digits and single hyphens (40 at most)");
    if (!body) throw new Usage("each idea needs some text after the |");
    if (SECRET_LINE.some((re) => re.test(strip(raw)))) throw new Usage("an idea line looks like a secret (value not shown): remove it and try again");
    if (slugs.includes(slug)) throw new Usage("each idea slug must be used once");
    slugs.push(slug);
  }
  if (!slugs.length) throw new Usage("the ideas file has no ideas");
  if (slugs.length > 50) throw new Usage("the ideas file has more than 50 ideas");

  const { abs } = prepareOut(f.out, [ideasPath]);
  let has = false;
  try { lstatSync(join(abs, "plan.json")); has = true; } catch { has = false; }
  if (has) throw new Usage("--out already has a plan.json: use a new folder (a second plan would relabel runs that may already be done)");
  const all = [];
  for (const idea of slugs) for (const arm of arms) for (let run = 1; run <= runs; run++) all.push({ idea, arm, run });
  const order = shuffle(all, rng(seed));
  const width = Math.max(2, String(order.length).length);
  const list = order.map((e, i) => ({ id: `r${String(i + 1).padStart(width, "0")}`, ...e }));
  mkdirSync(abs, { recursive: true });
  atomicWrite(join(abs, "plan.json"), JSON.stringify({ version: 1, seed, arms, runs: list }, null, 2) + "\n");
  return `plan.json: ${list.length} runs (${slugs.length} ideas x ${arms.length} arms x ${runs})`;
}

// ---------- pack ----------
function loadPlan(dir) {
  const plan = readJson(join(dir, "plan.json"), "plan.json");
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.arms) || !Array.isArray(plan.runs)) throw new Usage("plan.json has the wrong shape");
  if (plan.arms.length < 2 || plan.arms.length > 3 || plan.arms.some((a) => typeof a !== "string" || !ARM.test(a))) throw new Usage("plan.json arms are not valid");
  const ids = new Set();
  const combos = new Set();
  for (const e of plan.runs) {
    if (!e || typeof e !== "object" || typeof e.id !== "string" || !ID.test(e.id)) throw new Usage("plan.json has a run with a bad id");
    if (typeof e.idea !== "string" || !SLUG.test(e.idea)) throw new Usage("plan.json has a run with a bad idea slug");
    if (!plan.arms.includes(e.arm)) throw new Usage("plan.json has a run whose arm is not listed");
    if (!Number.isInteger(e.run) || e.run < 1) throw new Usage("plan.json has a run with a bad run number");
    const c = `${e.idea}|${e.arm}|${e.run}`;
    if (ids.has(e.id) || combos.has(c)) throw new Usage("plan.json repeats a run");
    ids.add(e.id); combos.add(c);
  }
  if (!plan.runs.length) throw new Usage("plan.json has no runs");
  if (new Set(plan.arms.map((a) => a.toLowerCase())).size !== plan.arms.length) throw new Usage("plan.json repeats an arm");
  const grid = new Map();
  for (const e of plan.runs) { const g = grid.get(e.idea) ?? new Map(); const rs = g.get(e.arm) ?? new Set(); rs.add(e.run); g.set(e.arm, rs); grid.set(e.idea, g); }
  for (const g of grid.values()) {
    const first = [...(g.get(plan.arms[0]) ?? [])].sort((a, b) => a - b).join(",");
    for (const a of plan.arms) if ([...(g.get(a) ?? [])].sort((x, y) => x - y).join(",") !== first || !first) throw new Usage("plan.json is not a full idea x arm x run grid: a run is missing for some arm");
  }
  return plan;
}

function blindReceipt(raw, entry, leakRe, strictRe) {
  const id = entry.id;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Usage(`${id}/receipt.json is not an object`);
  const r = {};
  if (typeof raw.idea === "string") {
    if (raw.idea !== entry.idea) throw new Usage(`${id}/receipt.json is for a different idea than plan.json says: the results folders may be mixed up`);
    r.idea = raw.idea;
  }
  if (typeof raw.outcome === "string") r.outcome = raw.outcome;
  if (Array.isArray(raw.gates)) r.gates = raw.gates.filter((g) => g && typeof g === "object").map((g) => ({ name: String(g.name ?? ""), status: String(g.status ?? "") }));
  for (const k of ["gates_passed", "gates_failed", "dependencies_added"]) if (Number.isFinite(raw[k])) r[k] = raw[k];
  const text = JSON.stringify(r, null, 2) + "\n";
  checkNoSecret(text.replace(/\\(["\\])/g, "$1"), `${id}/receipt.json`); // JSON escapes would hide a quoted key: scan the plain values
  const ft = fold(text);
  const hit = ft.match(leakRe) || ft.match(strictRe);
  if (hit) throw new Usage(`${id}/receipt.json mentions "${safe(hit[0]).toLowerCase()}", which would unblind the packet: rename it and try again`);
  return text;
}

function cmdPack(f) {
  const seed = intFlag(f.seed, "seed", -1e15);
  const dir = resolve(f.results);
  let st;
  try { st = lstatSync(dir); } catch { throw new Usage("results folder not found"); }
  if (!st.isDirectory()) throw new Usage("--results is not a folder");
  const plan = loadPlan(dir);
  const byId = new Map(plan.runs.map((e) => [e.id, e]));

  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "plan.json") continue;
    if ((ent.isDirectory() || ent.isSymbolicLink()) && !byId.has(ent.name)) throw new Usage("the results folder holds a run that is not in plan.json");
  }

  const leakRe = leakRegex(plan.arms);
  const strictRe = wordRe(STRICT_WORDS);
  const data = new Map();
  for (const e of plan.runs) {
    const rd = join(dir, e.id);
    let ds = null;
    try { ds = lstatSync(rd); } catch { ds = null; }
    if (!ds) throw new Usage(`planned run ${e.id} has no folder`);
    if (ds.isSymbolicLink() || !ds.isDirectory()) throw new Usage(`${e.id} is a link or not a folder`);
    const receipt = blindReceipt(readJson(join(rd, "receipt.json"), `${e.id}/receipt.json`), e, leakRe, strictRe);
    const notes = readText(join(rd, "notes.md"), `${e.id}/notes.md`);
    checkNoSecret(notes, `${e.id}/notes.md`);
    const hit = fold(notes).match(leakRe);
    if (hit) throw new Usage(`${e.id}/notes.md mentions "${safe(hit[0]).toLowerCase()}", which would unblind the packet: edit it and try again`);
    data.set(e.id, { receipt, notes });
  }

  const baseline = plan.arms[0];
  const find = (idea, arm, run) => plan.runs.find((e) => e.idea === idea && e.arm === arm && e.run === run);
  const pairs = [];
  const ideas = [...new Set(plan.runs.map((e) => e.idea))].sort();
  for (const idea of ideas) {
    const runNums = [...new Set(plan.runs.filter((e) => e.idea === idea).map((e) => e.run))].sort((a, b) => a - b);
    for (const run of runNums) for (const other of plan.arms.slice(1)) {
      const a = find(idea, baseline, run), b = find(idea, other, run);
      if (a && b) pairs.push([a, b]);
    }
  }
  if (!pairs.length) throw new Usage("no idea and run has both the baseline arm and another arm");

  const { abs } = prepareOut(f.out, [dir]);
  let busy = false;
  try { busy = readdirSync(abs).length > 0; } catch { busy = false; }
  if (busy) throw new Usage("--out is not empty");

  const rand = rng(seed);
  const order = shuffle(pairs, rand);
  const width = Math.max(2, String(order.length).length);
  const key = { version: 1, arms: plan.arms, pairs: {} };
  const writes = [];
  order.forEach(([a, b], i) => {
    const name = `p${String(i + 1).padStart(width, "0")}`;
    const [x, y] = rand() < 0.5 ? [a, b] : [b, a];
    key.pairs[name] = { X: x.arm, Y: y.arm };
    for (const [side, e] of [["X", x], ["Y", y]]) {
      const d = join(abs, "packets", name, side);
      writes.push([d, "receipt.json", data.get(e.id).receipt], [d, "notes.md", data.get(e.id).notes]);
    }
  });
  for (const [d, file, text] of writes) { mkdirSync(d, { recursive: true }); atomicWrite(join(d, file), text); }
  atomicWrite(join(abs, "key.json"), JSON.stringify(key, null, 2) + "\n");
  return `${order.length} packets in ${basename(abs)}/packets, key in ${basename(abs)}/key.json (do not open it until grading is done)`;
}

// ---------- tally ----------
function cmdTally(f) {
  const key = readJson(resolve(f.key), "key file");
  if (!key || typeof key !== "object" || !Array.isArray(key.arms) || key.arms.length < 2 || key.arms.some((a) => typeof a !== "string") || !key.pairs || typeof key.pairs !== "object") throw new Usage("key file has the wrong shape");
  for (const [p, k] of Object.entries(key.pairs)) {
    if (!k || !key.arms.includes(k.X) || !key.arms.includes(k.Y) || k.X === k.Y) throw new Usage(`key file pair ${safe(p)} is not valid`);
  }
  if (key.arms.some((a) => !ARM.test(a))) throw new Usage("key file arm names are not valid");
  if (new Set(key.arms.map((a) => a.toLowerCase())).size !== key.arms.length) throw new Usage("key file repeats an arm");
  const baseline = key.arms[0];
  const text = readText(resolve(f.grades), "grades file");
  const seen = new Set();
  const wins = Object.fromEntries(key.arms.map((a) => [a, 0]));
  const h2h = {}; // other arm -> { base, other }
  let ties = 0, noCards = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const bar = raw.indexOf("|");
    if (bar < 0) throw new Usage("each grade line must be `pair | X`, `Y`, `tie` or `no`");
    const pair = raw.slice(0, bar).trim();
    const g = raw.slice(bar + 1).trim().toLowerCase();
    if (!Object.hasOwn(key.pairs, pair)) throw new Usage("a grade names a pair that is not in the key");
    if (seen.has(pair)) throw new Usage("a pair is graded twice");
    seen.add(pair);
    const k = key.pairs[pair];
    const inBase = k.X === baseline || k.Y === baseline;
    const other = k.X === baseline ? k.Y : k.X;
    const row = inBase ? (h2h[other] ??= { base: 0, other: 0 }) : { base: 0, other: 0 };
    if (g === "no") noCards++;
    else if (g === "tie") ties++;
    else if (g === "x" || g === "y") {
      const w = g === "x" ? k.X : k.Y;
      wins[w]++;
      if (w === baseline) row.base++; else row.other++;
    } else throw new Usage("a grade must be X, Y, tie or no");
  }
  const ungraded = Object.keys(key.pairs).filter((p) => !seen.has(p));
  if (ungraded.length) throw new Usage(`${ungraded.length} pair${ungraded.length === 1 ? "" : "s"} in the key ${ungraded.length === 1 ? "has" : "have"} no grade (${ungraded.slice(0, 5).map(safe).join(", ")}${ungraded.length > 5 ? ", ..." : ""}): grade every pair, because a tally that leaves some out can be made to say anything`);
  const n = Object.values(wins).reduce((s, v) => s + v, 0) + ties;
  const lines = [`Graded pairs (N): ${n}`];
  for (const a of key.arms) lines.push(`${a}: ${wins[a]} of ${n} wins${a === baseline ? " (baseline)" : ""}`);
  lines.push(`ties: ${ties} (counted in N)`);
  lines.push(`no cards: ${noCards} (the pipeline answered no; counted apart, not in N)`);
  for (const [other, r] of Object.entries(h2h)) if (r.base > r.other) lines.push(`${other} loses to ${baseline}, ${r.base} to ${r.other}: say so plainly`);
  if (n < MIN_N) lines.push(`Not enough runs to claim a lift: N is ${n}, ${MIN_N} or more graded pairs are needed. Report the counts only.`);
  return lines.join("\n");
}

export function main(argv) {
  try {
    const { cmd, flags } = parse(argv);
    const text = cmd === "plan" ? cmdPlan(flags) : cmd === "pack" ? cmdPack(flags) : cmdTally(flags);
    process.stdout.write(text + "\n");
    return 0;
  } catch (e) {
    process.stderr.write(`${e instanceof Usage ? e.message : "unexpected failure: nothing was changed beyond what is listed"}\n`);
    return 2;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1])))) {
  process.exitCode = main(process.argv.slice(2));
}
