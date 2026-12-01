#!/usr/bin/env node
// mvp-sandbox: a zero-tap place to build MVP ideas (docs/mvp-o-matic-plan.md, sections 2 and 3, steps 2 and 4).
// One PRIVATE sandbox repo, a folder per idea (ideas/<slug>/); a folder graduates to its own repo later.
//   node tools/mvp-sandbox.mjs init --root DIR --private-confirmed   (creates DIR itself if missing, never its parents; refuses a file or symlink)
//   node tools/mvp-sandbox.mjs new SLUG --root DIR [--idea-file F]
//   node tools/mvp-sandbox.mjs status --root DIR [--json]
//   node tools/mvp-sandbox.mjs graduate SLUG --root DIR --to NEWDIR
// Exit 0 ok, 1 refused by a rule (kill switch, no marker, existing folder, secret found, unsafe path), 2 usage or bad
// input. One-line reasons on stderr, never a stack. Plain Node, no network, never runs git or gh and never creates a
// GitHub repo (graduate writes the commands as text for the owner). Writes only inside DIR/ideas/SLUG, DIR's marker,
// and NEWDIR. Never follows a symlink. Idea text is never printed.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, copyFileSync, existsSync, rmSync, statSync, openSync, readSync, closeSync, realpathSync } from "node:fs";
import { resolve, join, relative, basename, dirname, sep, isAbsolute } from "node:path";
import { joinedViews } from "./secret-patterns.mjs";

const MARKER = ".mvp-sandbox.json";
const KILL = join(".claude", "agents.off");
const RESERVED = new Set(["ideas", "node_modules", "git", "con", "nul", "aux", "prn",
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n) => [`com${n}`, `lpt${n}`])]);
const IDEA_MAX = 20 * 1024;
const FILE_MAX = 5 * 1024 * 1024;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// Windows device names, any case, also with a dot and extension (CON.txt)
const DEVICE = /^(con|prn|aux|nul|conin|conout|com[0-9]|lpt[0-9])(\..*)?$/i;

class Usage extends Error {}
class Refused extends Error {}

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

const safeName = (s) => String(s).replace(/[^\x20-\x7e]/g, "?");
const today = () => new Date().toISOString().slice(0, 10);

function parse(argv) {
  const [cmd, ...rest] = argv;
  const pos = [];
  const flags = {};
  const VALUE = new Set(["root", "idea-file", "to"]);
  const BOOL = new Set(["private-confirmed", "json"]);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--") && a.length > 2) {
      const name = a.slice(2);
      if (VALUE.has(name)) {
        if (i + 1 >= rest.length || rest[i + 1].startsWith("--")) throw new Usage(`--${name} needs a value`);
        flags[name] = rest[++i];
      } else if (BOOL.has(name)) flags[name] = true;
      else throw new Usage("unknown flag");
    } else pos.push(a);
  }
  return { cmd, pos, flags };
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
  try { m = JSON.parse(readFileSync(join(root, MARKER), "utf8")); } catch { m = null; }
  if (!m || m.version !== 1 || m.private !== true) throw new Refused("no sandbox here: run init with --private-confirmed first");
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

// ideas/ must be a real folder inside the sandbox, never a link out of it
function ideasDir(root, create) {
  const dir = join(root, "ideas");
  let st = null;
  try { st = lstatSync(dir); } catch { st = null; }
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new Refused("ideas/ is a link or not a folder: refusing to use it");
  if (!st) { if (!create) return null; mkdirSync(dir); }
  return dir;
}

function isText(buf) { return !buf.subarray(0, 8192).includes(0); }

// binary files are checked for the bare-token patterns only (the keyword rule would trip on random bytes)
function scanText(text, label, binary = false) {
  const res = binary ? SECRET_LINE.slice(1) : SECRET_LINE;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const hit = res.some((re) => re.test(lines[i])) || joinedViews(lines, i).some(([t]) => res.some((re) => re.test(t)));
    if (hit) throw new Refused(`${safeName(label)} line ${i + 1} looks like a secret (value not shown): remove it and try again`);
  }
}

function readIdea(file) {
  if (file === undefined) return "TODO: idea";
  const p = resolve(file);
  let st;
  try { st = lstatSync(p); } catch { throw new Usage("idea file not found"); }
  if (!st.isFile()) throw new Usage("idea file is not a regular file");
  if (st.size > IDEA_MAX) throw new Usage("idea file is larger than 20 KB");
  const buf = readFileSync(p);
  if (!isText(buf)) throw new Usage("idea file is not text");
  const text = buf.toString("utf8");
  scanText(text, basename(p));
  return text;
}

// init alone may create a missing --root, and only that folder: its parent must already exist. Nothing is created before
// --private-confirmed is checked, and a symlink (the root itself, live or dangling, or its parent) is refused.
function initRoot(flags) {
  if (typeof flags.root !== "string" || !flags.root) throw new Usage("--root is required");
  if (flags["private-confirmed"] !== true) throw new Usage("init needs --private-confirmed: the owner must confirm this repo is private");
  const root = resolve(flags.root);
  let st = null;
  try { st = lstatSync(root); } catch { /* missing: created below */ }
  if (st) {
    if (st.isSymbolicLink()) throw new Refused("--root is a symlink: init does not follow links");
    if (!st.isDirectory()) throw new Usage("--root exists and is not a folder");
    return root;
  }
  const up = dirname(root);
  let u = null;
  try { u = lstatSync(up); } catch { /* missing: refused below */ }
  if (!u) throw new Usage("the parent folder of --root does not exist: init creates only --root itself");
  if (u.isSymbolicLink() || realpathSync(up) !== up) throw new Refused("--root sits under a symlink: init does not follow links");
  if (!u.isDirectory()) throw new Usage("the parent of --root is not a folder");
  try { mkdirSync(root); } catch { throw new Usage("could not create the sandbox folder (--root)"); }
  return root;
}

function cmdInit(flags) {
  const root = initRoot(flags);
  if (existsSync(join(root, MARKER))) throw new Refused("this folder is already a sandbox (marker exists)");
  writeFileSync(join(root, MARKER), JSON.stringify({ version: 1, private: true, created: today() }, null, 2) + "\n");
  return "sandbox ready";
}

function cmdNew(flags, pos) {
  const slug = checkSlug(pos[0]);
  if (pos.length > 1) throw new Usage("unexpected extra argument: put idea text in a file and pass --idea-file");
  const root = rootDir(flags);
  needMarker(root);
  killSwitch(root);
  const idea = readIdea(flags["idea-file"]);
  const ideas = ideasDir(root, true);
  const dir = join(ideas, slug);
  try { mkdirSync(dir); } catch { throw new Refused(`ideas/${slug} already exists`); }
  try {
    writeFileSync(join(dir, "README.md"), idea.endsWith("\n") ? idea : idea + "\n");
    writeFileSync(join(dir, "STATUS.md"), `status: seeded\ncreated: ${today()}\nbranch: idea/${slug}\n`);
  } catch { rmSync(dir, { recursive: true, force: true }); throw new Usage("could not write the idea folder"); }
  return `ideas/${slug} on branch idea/${slug}`;
}

function readStatus(dir) {
  const out = { status: "unknown", created: null };
  const f = join(dir, "STATUS.md");
  let st;
  try { st = lstatSync(f); } catch { return out; }
  if (!st.isFile() || st.size > 64 * 1024) return out;
  const fd = openSync(f, "r");
  const buf = Buffer.alloc(st.size);
  try { readSync(fd, buf, 0, st.size, 0); } finally { closeSync(fd); }
  if (!isText(buf)) return out;
  for (const line of buf.toString("utf8").split(/\r?\n/)) {
    const m = /^(status|created):[ \t]*(.*?)[ \t]*$/.exec(line);
    if (!m) continue;
    if (m[1] === "status" && /^[A-Za-z0-9 ._:-]{1,40}$/.test(m[2])) out.status = m[2];
    if (m[1] === "created" && /^\d{4}-\d{2}-\d{2}$/.test(m[2]) && !Number.isNaN(Date.parse(m[2])) && new Date(m[2]).toISOString().slice(0, 10) === m[2]) out.created = m[2];
  }
  return out;
}

function cmdStatus(flags, out) {
  const root = rootDir(flags);
  needMarker(root);
  const ideas = ideasDir(root, false);
  const list = [];
  if (ideas) {
    for (const e of readdirSync(ideas, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!e.isDirectory() || !SLUG.test(e.name)) continue;
      const s = readStatus(join(ideas, e.name));
      let age = s.created ? Math.floor((Date.parse(today()) - Date.parse(s.created)) / 86400000) : null;
      if (age !== null && age < 0) age = null; // a date in the future is bad data, not a negative age
      list.push({ slug: e.name, status: s.status, created: s.created, age_days: age });
    }
  }
  out.json = { ideas: list };
  if (!list.length) return "none: no ideas in this sandbox yet";
  return list.map((i) => `${i.slug}  ${i.status}  ${i.created ?? "no date"}  ${i.age_days === null ? "age unknown" : `${i.age_days} days old`}`).join("\n");
}

function collect(src) {
  const files = [];
  const skipped = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const p = join(dir, e.name);
      if (e.isSymbolicLink()) { skipped.push(`${r} (symlink)`); continue; }
      if (e.isDirectory()) { if (e.name === "node_modules" || e.name === ".git" || e.name.startsWith(".env")) continue; walk(p, r); continue; }
      if (!e.isFile() || e.name.startsWith(".env")) continue;
      if (statSync(p).size > FILE_MAX) { skipped.push(`${r} (over 5 MB)`); continue; }
      files.push({ rel: r, abs: p });
    }
  };
  walk(src, "");
  return { files, skipped };
}

// the destination with every existing parent link resolved, so a link cannot lead back into the sandbox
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

function cmdGraduate(flags, pos) {
  const slug = checkSlug(pos[0]);
  if (pos.length > 1) throw new Usage("unexpected extra argument");
  if (typeof flags.to !== "string" || !flags.to) throw new Usage("--to is required");
  const root = rootDir(flags);
  needMarker(root);
  killSwitch(root);
  const dest = resolve(flags.to);
  const rel = relative(realpathSync(root), realPlace(dest));
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) throw new Refused("the new folder must be outside the sandbox");
  const ideas = ideasDir(root, false);
  const src = ideas ? join(ideas, slug) : null;
  let st = null;
  if (src) { try { st = lstatSync(src); } catch { st = null; } }
  if (!st || st.isSymbolicLink() || !st.isDirectory()) throw new Refused(`no idea folder named ${slug}`);
  let dst = null;
  try { dst = lstatSync(dest); } catch { dst = null; }
  if (dst) {
    if (!dst.isDirectory()) throw new Refused("the new folder path is a file");
    if (readdirSync(dest).length) throw new Refused("the new folder is not empty");
  } else {
    let parent = null;
    try { parent = statSync(dirname(dest)); } catch { parent = null; }
    if (!parent || !parent.isDirectory()) throw new Refused("the parent of the new folder does not exist");
  }
  const { files, skipped } = collect(src);
  for (const f of files) {
    const buf = readFileSync(f.abs);
    if (isText(buf)) scanText(buf.toString("utf8"), f.rel);
    else scanText(buf.toString("latin1"), f.rel, true);
  }
  if (!dst) mkdirSync(dest);
  for (const f of files) {
    const target = join(dest, ...f.rel.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(f.abs, target);
  }
  const statusPath = join(dest, "STATUS.md");
  const cur = existsSync(statusPath) ? readFileSync(statusPath, "utf8") : "";
  writeFileSync(statusPath, /^status:.*$/m.test(cur) ? cur.replace(/^status:.*$/m, "status: graduated") : `status: graduated\n${cur}`);
  writeFileSync(join(dest, "GRADUATED.md"), [
    `# ${slug}: graduated from the sandbox`,
    "",
    "This folder is a copy of the idea. Nothing has been created on GitHub. To give it its own private repo, run these in this folder:",
    "",
    "```",
    "git init -b main",
    "git add -A",
    `git commit -m "Graduate ${slug} from the sandbox"`,
    `gh repo create ${slug} --private --source . --push`,
    "```",
    "",
  ].join("\n"));
  const mark = join(src, "STATUS.md");
  let ms = null;
  try { ms = lstatSync(mark); } catch { ms = null; }
  if (ms && !ms.isFile()) { skipped.push("STATUS.md annotation (not a regular file)"); return [dest, ...skipped.map((s) => `skipped: ${s}`)].join("\n"); }
  const line = `graduated-to: ${basename(dest)}`;
  const orig = existsSync(mark) ? readFileSync(mark, "utf8") : "";
  writeFileSync(mark, /^graduated-to:.*$/m.test(orig) ? orig.replace(/^graduated-to:.*$/m, line) : `${orig}${orig && !orig.endsWith("\n") ? "\n" : ""}${line}\n`);
  return [dest, ...skipped.map((s) => `skipped: ${s}`)].join("\n");
}

export function main(argv) {
  try {
    const { cmd, pos, flags } = parse(argv);
    const out = {};
    let text;
    if (cmd === "init") text = cmdInit(flags);
    else if (cmd === "new") text = cmdNew(flags, pos);
    else if (cmd === "status") text = cmdStatus(flags, out);
    else if (cmd === "graduate") text = cmdGraduate(flags, pos);
    else throw new Usage("usage: mvp-sandbox.mjs init|new|status|graduate (see the header of the tool)");
    process.stdout.write((flags.json && out.json ? JSON.stringify(out.json, null, 2) : text) + "\n");
    return 0;
  } catch (e) {
    if (e instanceof Refused) { process.stderr.write(`${e.message}\n`); return 1; }
    process.stderr.write(`${e instanceof Usage ? e.message : "unexpected failure: nothing was changed beyond what is listed"}\n`);
    return 2;
  }
}

if (import.meta.url === `file://${process.argv[1]}` || (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1])))) {
  process.exitCode = main(process.argv.slice(2));
}
