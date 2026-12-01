// Failing-first tests for two sandbox safety rules (Chase's calls, Dec 1):
//   1. Windows reserved device names can never be idea slugs, case-insensitive, with extensions too:
//      CON PRN AUX NUL COM1-9 LPT1-9 plus the QA-R22 gap names COM0 LPT0 CONIN CONOUT.
//      Applies to `mvp-sandbox new` and `mvp-intake queue add` (title-derived slug) and queue finish/abort (explicit slug).
//   2. `mvp-sandbox init` may create its own --root but never missing parents (dirname(--root) must exist).
// SAFETY-1..N, written by qa-tdd. Exit 0 ok, 1 refused by a rule, 2 usage or bad input; one-line reason, never a stack.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SANDBOX = path.join(ROOT, "tools", "mvp-sandbox.mjs");
const INTAKE = path.join(ROOT, "tools", "mvp-intake.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sandbox-safety-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const run = (bin, args) => {
  const r = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", timeout: 30000 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const fail = (r, code) => {
  assert.equal(r.code, code, `expected exit ${code}, got ${r.code}: ${r.out}${r.err}`);
  assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/, `stack trace leaked: ${r.err}`);
  assert.equal(r.err.trim().split("\n").length, 1, `one-line reason expected: ${r.err}`);
};
function mk() {
  const base = path.join(tmp, `case-${n++}`);
  const root = path.join(base, "sb");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, ".mvp-sandbox.json"), JSON.stringify({ version: 1, private: true, created: "2026-12-01" }));
  return { base, root };
}
const snapshot = (dir) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); out.push(path.relative(dir, p)); if (e.isDirectory()) walk(p); } };
  walk(dir);
  return out.sort();
};
const mixed = (s) => [...s].map((c, i) => (i % 2 ? c.toLowerCase() : c.toUpperCase())).join("");

const NAMES = ["con", "prn", "aux", "nul", "conin", "conout",
  ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((d) => [`com${d}`, `lpt${d}`])];
const variants = (name) => [name, name.toUpperCase(), mixed(name), `${name}.txt`, `${name.toUpperCase()}.md`, `${mixed(name)}.TXT`];
const NEIGHBOURS = ["com10", "lpt10", "console", "lpt-1", "com-1", "con-tent", "conin-x", "conout2", "nullable", "auxiliary", "prnt"];

const idea = (title) => [`# ${title}`, "User: A solo dog walker.", "Problem: Bookings live in text threads.",
  "Features:", "- See the week", "- Add a booking", "- Mark a walk done", "Not in v1: Payments.", "Success: She sees the week."].join("\n") + "\n";
const intakeRoot = () => { const t = mk(); fs.mkdirSync(path.join(t.base, "out")); return t; };
const ideaFile = (t, title) => { const p = path.join(t.base, `idea-${n++}.txt`); fs.writeFileSync(p, idea(title)); return p; };
const ideasList = (t) => (fs.existsSync(path.join(t.root, "ideas")) ? fs.readdirSync(path.join(t.root, "ideas")) : []);

// ---- 1a. sandbox new ----
for (const [i, name] of NAMES.entries()) {
  test(`SAFETY-1.${i} sandbox new refuses ${name} in every case and with extensions (exit 2, one line, nothing created)`, () => {
    for (const v of variants(name)) {
      const t = mk();
      const before = snapshot(t.root);
      fail(run(SANDBOX, ["new", v, "--root", t.root]), 2);
      assert.deepEqual(snapshot(t.root), before, `${v} created something`);
    }
  });
}
test("SAFETY-2 sandbox new still accepts non-reserved neighbours (com10, console, lpt-1, con-tent, conin-x ...)", () => {
  for (const s of NEIGHBOURS) {
    const t = mk();
    ok(run(SANDBOX, ["new", s, "--root", t.root]));
    assert.ok(fs.existsSync(path.join(t.root, "ideas", s)), `${s} should exist`);
  }
});

// ---- 1b. intake queue add (slug derived from the title) ----
for (const [i, name] of NAMES.entries()) {
  test(`SAFETY-3.${i} intake queue add refuses title ${name} in every case (exit 2, one line, no folder created)`, () => {
    for (const v of [name, name.toUpperCase(), mixed(name), ` ${name} `, `${name}.`]) {
      const t = intakeRoot();
      fail(run(INTAKE, ["queue", "add", "--root", t.root, "--idea-file", ideaFile(t, v)]), 2);
      assert.deepEqual(ideasList(t), [], `title "${v}" created a folder`);
    }
  });
}
test("SAFETY-4 intake title with an extension (CON.txt, NUL.md) never yields a device-name folder", () => {
  for (const name of NAMES) {
    for (const v of [`${name}.txt`, `${name.toUpperCase()}.md`]) {
      const t = intakeRoot();
      const r = run(INTAKE, ["queue", "add", "--root", t.root, "--idea-file", ideaFile(t, v)]);
      assert.ok([0, 2].includes(r.code), `exit ${r.code}: ${r.err}`);
      for (const f of ideasList(t)) assert.ok(!NAMES.includes(f.replace(/\..*$/, "").toLowerCase()), `device name folder ${f}`);
      if (r.code === 2) fail(r, 2);
    }
  }
});
test("SAFETY-5 intake queue add still accepts non-reserved neighbour titles", () => {
  for (const s of NEIGHBOURS) {
    const t = intakeRoot();
    ok(run(INTAKE, ["queue", "add", "--root", t.root, "--idea-file", ideaFile(t, s)]));
    assert.deepEqual(ideasList(t), [s]);
  }
});

// ---- 1c. intake explicit slug (finish, abort) ----
test("SAFETY-6 intake queue finish and abort refuse an explicit reserved slug as bad input (exit 2), in any case", () => {
  for (const name of NAMES) {
    for (const v of [name, name.toUpperCase(), `${name}.txt`]) {
      const t = intakeRoot();
      fail(run(INTAKE, ["queue", "finish", v, "--root", t.root, "--outcome", "complete"]), 2);
      fail(run(INTAKE, ["queue", "abort", v, "--root", t.root, "--reason", "stopped"]), 2);
    }
  }
});
test("SAFETY-7 sandbox graduate refuses an explicit reserved slug as bad input (exit 2)", () => {
  for (const name of ["com0", "lpt0", "conin", "conout", "con", "COM1"]) {
    const t = mk();
    fail(run(SANDBOX, ["graduate", name, "--root", t.root, "--to", path.join(t.base, "dest")]), 2);
    assert.equal(fs.existsSync(path.join(t.base, "dest")), false);
  }
});

// ---- 2. init creates only its own --root ----
const init = (root, extra = ["--private-confirmed"]) => run(SANDBOX, ["init", "--root", root, ...extra]);
test("SAFETY-8 init with a missing parent refuses (exit 2, one line) and creates nothing anywhere", () => {
  const base = path.join(tmp, `p-${n++}`); fs.mkdirSync(base);
  fail(init(path.join(base, "missing", "sb")), 2);
  assert.deepEqual(snapshot(base), [], "parent chain must stay untouched");
});
test("SAFETY-9 init with a deep missing chain (a/b/c/d) refuses and creates none of a, b, c", () => {
  const base = path.join(tmp, `p-${n++}`); fs.mkdirSync(base);
  fail(init(path.join(base, "a", "b", "c", "d")), 2);
  assert.deepEqual(snapshot(base), []);
});
test("SAFETY-10 init still creates --root itself when its parent exists, with the marker", () => {
  const base = path.join(tmp, `p-${n++}`); fs.mkdirSync(base);
  const root = path.join(base, "sb");
  ok(init(root));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, ".mvp-sandbox.json"), "utf8")).private, true);
  assert.deepEqual(fs.readdirSync(base), ["sb"]);
});
test("SAFETY-11 init with a missing parent and no --private-confirmed refuses (exit 2) and creates nothing", () => {
  const base = path.join(tmp, `p-${n++}`); fs.mkdirSync(base);
  fail(init(path.join(base, "missing", "sb"), []), 2);
  assert.deepEqual(snapshot(base), []);
});
test("SAFETY-12 init refuses a --root whose parent is a file (exit 2) and leaves the file alone", () => {
  const base = path.join(tmp, `p-${n++}`); fs.mkdirSync(base);
  const f = path.join(base, "afile"); fs.writeFileSync(f, "keep");
  fail(init(path.join(f, "sb")), 2);
  assert.equal(fs.readFileSync(f, "utf8"), "keep");
  assert.deepEqual(snapshot(base), ["afile"]);
});
test("SAFETY-13 init with a missing parent under a symlink refuses and writes nothing in the target", () => {
  const base = path.join(tmp, `p-${n++}`); fs.mkdirSync(path.join(base, "target"), { recursive: true });
  fs.symlinkSync(path.join(base, "target"), path.join(base, "via"));
  const r = init(path.join(base, "via", "missing", "sb"));
  assert.ok([1, 2].includes(r.code), `exit ${r.code}`);
  assert.doesNotMatch(r.err, /\n\s+at |node:internal/);
  assert.deepEqual(fs.readdirSync(path.join(base, "target")), []);
});
test("SAFETY-14 init into an existing parent that is a symlink to a folder (parent exists) is still refused or confined per the no-symlink rule", () => {
  const base = path.join(tmp, `p-${n++}`); fs.mkdirSync(path.join(base, "target"), { recursive: true });
  fs.symlinkSync(path.join(base, "target"), path.join(base, "via"));
  const r = init(path.join(base, "via", "sb"));
  assert.ok([1, 2].includes(r.code), `exit ${r.code}: init must not follow a symlinked parent`);
  assert.deepEqual(fs.readdirSync(path.join(base, "target")), []);
});
test("SAFETY-15 init on a --root that is a symlink is refused (existing rule kept)", () => {
  const base = path.join(tmp, `p-${n++}`); fs.mkdirSync(path.join(base, "target"), { recursive: true });
  fs.symlinkSync(path.join(base, "target"), path.join(base, "link"));
  const r = init(path.join(base, "link"));
  assert.ok([1, 2].includes(r.code));
  assert.deepEqual(fs.readdirSync(path.join(base, "target")), []);
});
