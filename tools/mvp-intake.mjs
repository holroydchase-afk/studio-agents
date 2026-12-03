#!/usr/bin/env node
// mvp-intake: the idea intake contract and a one-at-a-time queue inside the MVP-o-matic sandbox
// (docs/mvp-o-matic-plan.md, step 2 and the sandbox of step 4). Sits beside tools/mvp-sandbox.mjs and reuses its marker.
//   node tools/mvp-intake.mjs check --idea-file F
//   node tools/mvp-intake.mjs queue add --root DIR --idea-file F
//   node tools/mvp-intake.mjs queue list --root DIR [--json]
//   node tools/mvp-intake.mjs queue next --root DIR [--slug SLUG]
//   node tools/mvp-intake.mjs queue finish SLUG --root DIR --outcome complete|partial|no [--reason TEXT]
//   node tools/mvp-intake.mjs queue abort SLUG --root DIR --reason TEXT
// Idea file format (pinned by tests/mvp-intake.test.mjs): "# Title", then labelled sections User, Problem, Features
// (3 to 5 bullets), Not in v1, Success, and optionally "## Settings" (output, stack, hosting; tools/idea-settings.mjs): an unknown
// line or value is refused, "prototype-first" and "rented-box" with the words "coming later". queue next --slug SLUG starts that
// queued idea instead of the oldest (the driver runs the slug it was given). queue add adopts ideas/<slug> in place when it holds
// the same README without an INTAKE.json (written by the front door's submit) instead of making a -2 folder. Exit 0 ok, 1 refused by a rule, 2 usage or bad input; one-line reason on
// stderr, never a stack. Plain Node, no network, no processes, never a model. Writes only inside DIR/ideas/<slug>
// and one short-lived lock folder in DIR. Never follows a symlink. Secret values are never printed.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, renameSync, rmSync, rmdirSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET_LINE, joinedViews } from "./secret-patterns.mjs";
import { parseSettingsLines } from "./idea-settings.mjs";

const MARKER = ".mvp-sandbox.json";
const KILL = join(".claude", "agents.off");
const LOCK = ".mvp-intake.lock";
const RESERVED = new Set(["ideas", "node_modules", "node-modules", "git", "con", "nul", "aux", "prn",
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`])]);
const IDEA_MAX = 20 * 1024;
const REC_MAX = 64 * 1024;
const REASON_MAX = 300;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// Windows device names, any case, also with a dot and extension (CON.txt)
const DEVICE = /^(con|prn|aux|nul|conin|conout|com[0-9]|lpt[0-9])(\..*)?$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const STATES = new Set(["queued", "started", "finished", "aborted"]);
const DAY = 86400000;
const STALE_LOCK_MS = 10 * 60 * 1000;
const BASE = ["version", "slug", "title", "status", "queued"];
const KEYS = { queued: BASE, started: [...BASE, "started"], finished: [...BASE, "started", "finished", "outcome", "reason"], aborted: [...BASE, "started", "aborted", "reason"] };

class Usage extends Error {}
class Refused extends Error {}

export { SECRET_LINE };

const FLAGS = {
  check: { value: ["idea-file"], bool: [] },
  add: { value: ["root", "idea-file"], bool: [] },
  list: { value: ["root"], bool: ["json"] },
  next: { value: ["root", "slug"], bool: [] },
  finish: { value: ["root", "outcome", "reason"], bool: [] },
  abort: { value: ["root", "reason"], bool: [] },
};

function parse(args, kind) {
  const allowed = FLAGS[kind];
  const pos = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--") && a.length > 2) {
      const name = a.slice(2);
      if (allowed.value.includes(name)) {
        const nx = args[i + 1];
        if (nx === undefined || (nx.startsWith("--") && nx.length > 2 && (allowed.value.includes(nx.slice(2)) || allowed.bool.includes(nx.slice(2))))) throw new Usage(`--${name} needs a value`);
        flags[name] = args[++i];
      } else if (allowed.bool.includes(name)) flags[name] = true;
      else throw new Usage(`unknown flag ${safeName(a).slice(0, 40)}`);
    } else pos.push(a);
  }
  return { pos, flags };
}

function rootDir(flags) {
  if (typeof flags.root !== "string" || !flags.root) throw new Usage("--root is required");
  const root = resolve(flags.root);
  let st;
  try { st = statSync(root); } catch { throw new Usage("the sandbox folder (--root) does not exist"); }
  if (!st.isDirectory()) throw new Usage("--root is not a folder");
  return root;
}

function needMarker(root) {
  let m;
  try {
    const ms = lstatSync(join(root, MARKER)); // a linked marker is not a marker
    m = ms.isFile() && ms.size < 4096 ? JSON.parse(readFileSync(join(root, MARKER), "utf8")) : null;
  } catch { m = null; }
  if (!m || m.version !== 1 || m.private !== true) throw new Refused("no sandbox here: run mvp-sandbox init with --private-confirmed first");
}

function killSwitch(root) {
  let on = true;
  try { lstatSync(join(root, KILL)); } catch { on = false; } // a dangling link still counts
  if (on) throw new Refused("the kill switch (.claude/agents.off) is on: nothing new is created");
}

function checkSlug(slug) {
  if (typeof slug !== "string" || slug.length < 3 || slug.length > 40 || !SLUG.test(slug) || RESERVED.has(slug) || DEVICE.test(slug)) {
    throw new Usage("the idea name must be 3 to 40 lowercase letters, digits and single hyphens, and not a reserved name");
  }
  return slug;
}

function ideasDir(root, create) {
  const dir = join(root, "ideas");
  let st = null;
  try { st = lstatSync(dir); } catch { st = null; }
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new Refused("ideas/ is a link or not a folder: refusing to use it");
  if (!st) {
    if (!create) return null;
    try { mkdirSync(dir); } catch (e) { if (e.code !== "EEXIST") throw e; }
    const again = lstatSync(dir);
    if (again.isSymbolicLink() || !again.isDirectory()) throw new Refused("ideas/ is a link or not a folder: refusing to use it");
  }
  return dir;
}

const isText = (buf) => !buf.includes(0); // the file is at most 20 KB, so the whole of it is checked
const safeName = (s) => String(s).replace(/[^\x20-\x7e]/g, "?");

function scanText(text, label) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const hit = SECRET_LINE.some((re) => re.test(lines[i])) || joinedViews(lines, i).some(([t]) => SECRET_LINE.some((re) => re.test(t)));
    if (hit) throw new Refused(`${safeName(label)} line ${i + 1} looks like a secret (value not shown): remove it and try again`);
  }
}

function readIdea(file) {
  if (typeof file !== "string" || !file) throw new Usage("--idea-file is required");
  const p = resolve(file);
  let st;
  try { st = lstatSync(p); } catch { throw new Usage("idea file not found"); }
  if (st.isSymbolicLink()) throw new Usage("idea file is a link: refusing to follow it");
  if (!st.isFile()) throw new Usage("idea file is not a regular file");
  if (st.size > IDEA_MAX) throw new Usage("idea file is larger than 20 KB");
  const buf = readFileSync(p);
  if (!isText(buf)) throw new Usage("idea file is not text");
  return buf.toString("utf8").replace(/^\uFEFF/, "");
}

// ---- the contract ----
const LABEL = /^(user|problem|features|not in v1|success)[ \t]*:[ \t]*(.*)$/i;
const BULLET = /^\s*(?:[-*]|\d+[.)])\s+(\S.*?)\s*$/;
const clip = (s, n = 200) => { const f = String(s).replace(/\s+/g, " ").trim(); return f.length > n ? `${f.slice(0, n - 3)}...` : f; };

const NAMES = new Set(["user", "problem", "features", "not in v1", "success"]);
const HEAD2 = /^#{2,6}[ \t]+(.*?)[ \t]*:?[ \t]*$/;
const FENCE = /^\s*(```|~~~)/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

function parseIdea(text) {
  if (!text.trim()) throw new Refused("the idea file is empty");
  scanText(text, "the idea");
  let title = null;
  const sec = {};
  const fenced = {};
  let cur = null;
  let fence = false;
  let inSettings = false;
  let settingsSeen = false;
  const settingsLines = [];
  const open = (k, first) => {
    inSettings = false;
    if (sec[k]) throw new Refused(`${k === "not in v1" ? "Not in v1" : k[0].toUpperCase() + k.slice(1)} appears more than once: keep one`);
    sec[k] = [first]; fenced[k] = [false]; cur = k;
  };
  for (const line of text.split(/\r?\n/)) {
    if (cur && FENCE.test(line)) { fence = !fence; sec[cur].push(line); fenced[cur].push(true); continue; }
    if (fence && cur) { sec[cur].push(line); fenced[cur].push(true); continue; }
    const h = /^#(?:[ \t]+(.*))?$/.exec(line);
    if (h) { if (title === null) title = (h[1] || "").trim(); cur = null; inSettings = false; continue; }
    const h2 = HEAD2.exec(line);
    if (h2) {
      const k = h2[1].toLowerCase();
      if (NAMES.has(k)) open(k, "");
      else if (k === "settings") {
        if (settingsSeen) throw new Refused("Settings appears more than once: keep one");
        settingsSeen = true; inSettings = true; cur = null;
      } else { cur = null; inSettings = false; }
      continue;
    }
    const m = LABEL.exec(line);
    if (m) { open(m[1].toLowerCase(), m[2]); continue; }
    if (inSettings) { settingsLines.push(line); continue; }
    if (cur) { sec[cur].push(line); fenced[cur].push(false); }
  }
  const body = (k) => (sec[k] || []).join("\n").trim();
  if (!title) throw new Refused("the idea has no title: start with a line '# Title'");
  if (!body("user")) throw new Refused("the idea has no User: say who it is for");
  const abbr = body("user").replace(/\s+/g, " ").replace(/\b(?:[A-Za-z]\.){2,}/g, (x) => x.replace(/\./g, "")).replace(/\b(Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc)\./gi, "$1");
  const sentences = abbr.split(/[.!?]+(?:\s+|$)/).filter((s) => s.trim());
  if (sentences.length > 1) throw new Refused("User must be one sentence");
  if (!body("problem")) throw new Refused("the idea has no Problem: say what hurts today");
  if (!sec.features) throw new Refused("the idea has no Features list: give 3 to 5 bullets");
  const bullets = sec.features.map((l, n) => (fenced.features[n] || RULE.test(l) ? null : BULLET.exec(l) && { indent: /^\s*/.exec(l)[0].replace(/\t/g, "    ").length, text: BULLET.exec(l)[1] })).filter(Boolean);
  const top = bullets.length ? Math.min(...bullets.map((b) => b.indent)) : 0;
  const feats = bullets.filter((b) => b.indent === top).map((b) => b.text); // nested bullets are details of a feature
  if (feats.length < 3 || feats.length > 5) throw new Refused(`Features must list 3 to 5 items (found ${feats.length})`);
  if (!body("not in v1")) throw new Refused("the idea has no Not in v1: say what is left out");
  if (!body("success")) throw new Refused("the idea has no Success: say how the user will know it works");
  const parsed = parseSettingsLines(settingsLines);
  if (parsed.error) throw new Refused(parsed.error);
  return { title, user: body("user"), problem: body("problem"), features: feats, notIn: body("not in v1"), success: body("success"), settings: parsed.settings };
}

// The idea file's Settings as { output?, stack?, hosting? } (codes), or null when it has none. Throws Error with the one-line reason when
// the idea is refused by any rule. For the driver, which records them in the receipt.
export function settingsOf(text) {
  try { return parseIdea(String(text).replace(/^\uFEFF/, "")).settings; } catch (e) { throw new Error(e instanceof Refused || e instanceof Usage ? e.message : "the idea could not be read"); }
}

function skeleton(i) {
  return [
    `# ${clip(i.title, 120)}`,
    `User: ${clip(i.user)}`,
    `Problem: ${clip(i.problem)}`,
    "",
    "## Features",
    ...i.features.map((f, n) => `${n + 1}. ${clip(f)}`),
    "",
    "## Not in v1",
    clip(i.notIn),
    "",
    "## Success",
    clip(i.success),
    "",
    "## I assumed",
    "- (list every assumption the builder makes where the idea was silent)",
    "",
    "## v2",
    "- (list what was left out on purpose, for later)",
  ].join("\n");
}

function slugFromTitle(title) {
  if (DEVICE.test(title.trim())) throw new Usage("the title does not give a usable idea name (3 to 40 letters or digits, not reserved)");
  let s = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/g, "");
  if (s.length < 3 || RESERVED.has(s) || DEVICE.test(s)) throw new Usage("the title does not give a usable idea name (3 to 40 letters or digits, not reserved)");
  return s;
}

// ---- files ----
function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text, { flag: "wx" });
    renameSync(tmp, file);
  } catch (e) { try { rmSync(tmp, { force: true }); } catch { /* nothing to remove */ } throw e; }
}

const statusText = (rec) => `status: ${rec.status}\ncreated: ${rec.queued.slice(0, 10)}\nbranch: idea/${rec.slug}\n`;
const nowIso = () => new Date().toISOString();

function readRecord(ideas, slug) {
  const dir = join(ideas, slug);
  let st;
  try { st = lstatSync(dir); } catch { return null; }
  if (!st.isDirectory()) return null;
  const f = join(dir, "INTAKE.json");
  let fst;
  try { fst = lstatSync(f); } catch { return null; }
  if (!fst.isFile() || fst.size > REC_MAX) return null;
  let rec;
  try { rec = JSON.parse(readFileSync(f, "utf8")); } catch { return null; }
  if (!rec || typeof rec !== "object" || Array.isArray(rec) || rec.version !== 1 || rec.slug !== slug || !STATES.has(rec.status)
    || typeof rec.title !== "string" || typeof rec.queued !== "string" || !ISO.test(rec.queued) || Number.isNaN(Date.parse(rec.queued))
    || new Date(Date.parse(rec.queued)).toISOString().slice(0, 19) !== rec.queued.slice(0, 19)) return null;
  return rec;
}

function allRecords(ideas) {
  if (!ideas) return [];
  const out = [];
  for (const e of readdirSync(ideas, { withFileTypes: true })) {
    if (!e.isDirectory() || !SLUG.test(e.name)) continue;
    const rec = readRecord(ideas, e.name);
    if (rec) out.push(rec);
  }
  return out.sort((a, b) => (Date.parse(a.queued) - Date.parse(b.queued)) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

// a folder whose record no longer reads but whose STATUS.md still says started: it blocks the queue (a hand edit must not start a second run)
function ghostStarted(ideas) {
  if (!ideas) return null;
  for (const e of readdirSync(ideas, { withFileTypes: true })) {
    if (!e.isDirectory() || !SLUG.test(e.name) || readRecord(ideas, e.name)) continue;
    try {
      const f = join(ideas, e.name, "STATUS.md");
      const st = lstatSync(f);
      if (st.isFile() && st.size < 4096 && /^status:\s*started\s*$/m.test(readFileSync(f, "utf8"))) return e.name;
    } catch { /* no STATUS.md: a seeded or corrupt folder, left alone */ }
  }
  return null;
}

function save(ideas, full) {
  const rec = {};
  for (const k of KEYS[full.status]) if (Object.hasOwn(full, k)) rec[k] = full[k]; // forged or unknown keys are not carried on
  const dir = join(ideas, rec.slug);
  writeAtomic(join(dir, "STATUS.md"), statusText(rec));
  writeAtomic(join(dir, "INTAKE.json"), JSON.stringify(rec, null, 2) + "\n");
}

// one folder as the lock: mkdir is atomic, so only one process holds it. A kill leaves it behind: one older than 10 minutes is cleared (residual race: two waiters clearing the same stale lock at once could drop a fresh one).
function withLock(root, fn) {
  const lock = join(root, LOCK);
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  let held = false;
  for (let i = 0; i < 600 && !held; i++) {
    try { mkdirSync(lock); held = true; } catch (e) {
      if (e.code !== "EEXIST") throw e;
      try { // a real folder older than STALE_LOCK_MS was left by a killed run: clear it. A link is never followed or removed.
        const st = lstatSync(lock);
        if (st.isDirectory() && Date.now() - st.mtimeMs > STALE_LOCK_MS && Date.now() - lstatSync(lock).mtimeMs > STALE_LOCK_MS) { rmdirSync(lock); continue; }
      } catch { /* gone already, or not removable: keep waiting */ }
      Atomics.wait(sleep, 0, 0, 20);
    }
  }
  if (!held) throw new Refused("the queue is busy: another command holds the lock (a stale .mvp-intake.lock folder can be removed by hand)");
  try { return fn(); } finally { try { rmdirSync(lock); } catch { /* already gone */ } }
}

// ---- commands ----
function cmdCheck(args) {
  const { pos, flags } = parse(args, "check");
  if (pos.length) throw new Usage("unexpected extra argument");
  return skeleton(parseIdea(readIdea(flags["idea-file"])));
}

// A folder the front door's submit made: a real folder holding exactly this README and no INTAKE.json or STATUS.md yet. No link is followed.
function adoptable(ideas, slug, body) {
  const dir = join(ideas, slug);
  try {
    if (!lstatSync(dir).isDirectory()) return false;
    for (const f of ["INTAKE.json", "STATUS.md"]) { try { lstatSync(join(dir, f)); return false; } catch { /* absent, as wanted */ } }
    const st = lstatSync(join(dir, "README.md"));
    if (!st.isFile() || st.size > IDEA_MAX + 1) return false;
    return readFileSync(join(dir, "README.md"), "utf8").replace(/^\uFEFF/, "") === body;
  } catch { return false; }
}

function cmdAdd(args) {
  const { pos, flags } = parse(args, "add");
  if (pos.length) throw new Usage("unexpected extra argument");
  const root = rootDir(flags);
  if (typeof flags["idea-file"] !== "string") throw new Usage("--idea-file is required");
  needMarker(root);
  killSwitch(root);
  const text = readIdea(flags["idea-file"]);
  const idea = parseIdea(text);
  const base = slugFromTitle(idea.title);
  const ideas = ideasDir(root, true);
  const body = text.endsWith("\n") ? text : `${text}\n`;
  let slug = null;
  let dir = null;
  let adopted = false;
  for (let n = 1; n < 1000 && !slug; n++) {
    const suffix = n === 1 ? "" : `-${n}`;
    const cand = `${base.slice(0, 40 - suffix.length).replace(/-+$/g, "")}${suffix}`;
    try { mkdirSync(join(ideas, cand)); slug = cand; dir = join(ideas, cand); } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (adoptable(ideas, cand, body)) { slug = cand; dir = join(ideas, cand); adopted = true; }
    }
  }
  if (!slug) throw new Refused("could not find a free idea name");
  const rec = { version: 1, slug, title: clip(idea.title, 120), status: "queued", queued: nowIso() };
  if (adopted) { // the folder and its README are the front door's: only the queue record and status are added, and a failure removes nothing
    try {
      withLock(root, () => {
        if (!adoptable(ideas, slug, body)) throw new Refused(`ideas/${slug} was taken by another command: try again`);
        writeAtomic(join(dir, "STATUS.md"), statusText(rec));
        writeAtomic(join(dir, "INTAKE.json"), JSON.stringify(rec, null, 2) + "\n");
      });
    } catch (e) { if (e instanceof Refused) throw e; throw new Usage("could not write the idea folder"); }
    return `ideas/${slug} on branch idea/${slug}`;
  }
  try {
    writeAtomic(join(dir, "README.md"), body);
    writeAtomic(join(dir, "STATUS.md"), statusText(rec));
    writeAtomic(join(dir, "INTAKE.json"), JSON.stringify(rec, null, 2) + "\n");
  } catch { rmSync(dir, { recursive: true, force: true }); throw new Usage("could not write the idea folder"); }
  return `ideas/${slug} on branch idea/${slug}`;
}

function cmdList(args, out) {
  const { pos, flags } = parse(args, "list");
  if (pos.length) throw new Usage("unexpected extra argument");
  const root = rootDir(flags);
  needMarker(root);
  const now = Date.now();
  const items = allRecords(ideasDir(root, false)).filter((r) => r.status === "queued").map((r) => {
    // eslint-disable-next-line no-control-regex -- the pattern deliberately matches control characters (sanitiser or secret scrubber)
    r = { ...r, title: clip(r.title.replace(/[\x00-\x1f\x7f]/g, " "), 120) };
    const age = Math.floor((now - Date.parse(r.queued)) / DAY);
    return { slug: r.slug, title: r.title, status: r.status, queued: r.queued, age_days: age < 0 ? null : age };
  });
  out.json = { ideas: items };
  if (!items.length) return "none: no queued ideas";
  return items.map((i) => `${i.slug}  ${i.title}  ${i.age_days === null ? "age unknown" : `${i.age_days} days old`}`).join("\n");
}

function cmdNext(args) {
  const { pos, flags } = parse(args, "next");
  if (pos.length) throw new Usage("unexpected extra argument");
  const root = rootDir(flags);
  needMarker(root);
  killSwitch(root);
  const wanted = flags.slug === undefined ? undefined : checkSlug(flags.slug);
  return withLock(root, () => {
    const ideas = ideasDir(root, false);
    const recs = allRecords(ideas);
    const running = recs.find((r) => r.status === "started");
    if (running) throw new Refused(`ideas/${running.slug} is already started: finish or abort it first`);
    const ghost = ghostStarted(ideas);
    if (ghost) throw new Refused(`ideas/${ghost} looks started but its record cannot be read: repair its INTAKE.json first`);
    let first;
    if (wanted !== undefined) {
      first = recs.find((r) => r.slug === wanted);
      if (!first) throw new Refused(`no idea named ${wanted} in this sandbox's queue`);
      if (first.status !== "queued") throw new Refused(`ideas/${wanted} is ${first.status}, not queued`);
    } else {
      first = recs.find((r) => r.status === "queued");
      if (!first) throw new Refused("nothing queued: add an idea first");
    }
    save(ideas, { ...first, status: "started", started: nowIso() });
    return first.slug;
  });
}

function startedRecord(root, slug, change) {
  return withLock(root, () => {
    const ideas = ideasDir(root, false);
    const rec = ideas ? readRecord(ideas, slug) : null;
    if (!rec) throw new Refused(`no idea named ${slug} in this sandbox's queue`);
    if (rec.status === "queued") throw new Refused(`ideas/${slug} is queued, not started: run queue next first`);
    if (rec.status !== "started") throw new Refused(`ideas/${slug} is already ${rec.status}`);
    save(ideas, change(rec));
  });
}

function cleanReason(v, required) {
  if (v === undefined) { if (required) throw new Usage("--reason is required"); return undefined; }
  const r = v.trim();
  if (!r) throw new Usage("--reason needs some text");
  if (r.length > REASON_MAX) throw new Usage(`--reason is longer than ${REASON_MAX} characters`);
  // eslint-disable-next-line no-control-regex -- the pattern deliberately matches control characters (sanitiser or secret scrubber)
  if (/[\x00-\x1f\x7f]/.test(r)) throw new Usage("--reason must be one line of plain text");
  scanText(r, "the reason");
  return r;
}

function cmdFinish(args) {
  const { pos, flags } = parse(args, "finish");
  const slug = checkSlug(pos[0]);
  if (pos.length > 1) throw new Usage("unexpected extra argument");
  if (typeof flags.outcome !== "string") throw new Usage("--outcome is required: complete, partial or no");
  if (!["complete", "partial", "no"].includes(flags.outcome)) throw new Usage("--outcome must be complete, partial or no");
  if (flags.outcome === "no" && (flags.reason === undefined || !flags.reason.trim())) throw new Usage("--reason is required when the outcome is no");
  const root = rootDir(flags);
  needMarker(root);
  const reason = cleanReason(flags.reason, false);
  startedRecord(root, slug, (rec) => ({ ...rec, status: "finished", outcome: flags.outcome, finished: nowIso(), ...(reason ? { reason } : {}) }));
  return `ideas/${slug} finished (${flags.outcome})`;
}

function cmdAbort(args) {
  const { pos, flags } = parse(args, "abort");
  const slug = checkSlug(pos[0]);
  if (pos.length > 1) throw new Usage("unexpected extra argument");
  if (flags.reason === undefined || !flags.reason.trim()) throw new Usage("--reason is required: say why the run stopped");
  const root = rootDir(flags);
  needMarker(root);
  const reason = cleanReason(flags.reason, true);
  startedRecord(root, slug, (rec) => ({ ...rec, status: "aborted", aborted: nowIso(), reason }));
  return `ideas/${slug} aborted: the queue is free`;
}

export function main(argv) {
  try {
    const [cmd, ...rest] = argv;
    const out = {};
    let text;
    if (cmd === "check") text = cmdCheck(rest);
    else if (cmd === "queue") {
      const [sub, ...more] = rest;
      if (sub === "add") text = cmdAdd(more);
      else if (sub === "list") text = cmdList(more, out);
      else if (sub === "next") text = cmdNext(more);
      else if (sub === "finish") text = cmdFinish(more);
      else if (sub === "abort") text = cmdAbort(more);
      else throw new Usage("usage: mvp-intake.mjs queue add|list|next|finish|abort (see the header of the tool)");
    } else throw new Usage("usage: mvp-intake.mjs check|queue (see the header of the tool)");
    const json = out.json && argv.includes("--json");
    process.stdout.write((json ? JSON.stringify(out.json, null, 2) : text) + "\n");
    return 0;
  } catch (e) {
    if (e instanceof Refused) { process.stderr.write(`${e.message}\n`); return 1; }
    process.stderr.write(`${e instanceof Usage ? e.message : "unexpected failure: nothing was changed beyond what is listed"}\n`);
    return 2;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2));
}
