// Failing-first tests for tools/mvp-intake.mjs (docs/mvp-o-matic-plan.md step 2 "idea intake contract plus the mvp-idea
// queue", section 2 items 1, 2, 6, 7; definition of done: 3 to 5 features, "I assumed" and "v2" lists).
// INTAKE-1..N, written by qa-tdd; red until the engineer builds the tool.
//   node tools/mvp-intake.mjs check --idea-file F
//   node tools/mvp-intake.mjs queue add --root SANDBOX --idea-file F
//   node tools/mvp-intake.mjs queue list --root SANDBOX [--json]
//   node tools/mvp-intake.mjs queue next --root SANDBOX
//   node tools/mvp-intake.mjs queue finish SLUG --root SANDBOX --outcome complete|partial|no [--reason TEXT]
//   node tools/mvp-intake.mjs queue abort SLUG --root SANDBOX --reason TEXT   (INTAKE-56..60, QA-R2)
// Exit 0 ok, 1 refused by a rule, 2 usage or bad input; one-line reason on stderr, never a stack.
// The brief did not fix the idea file format, so these tests PIN it (see QA-R in docs/runs/2026-12-01-qa-tdd-mvp-intake.md):
//   "# Title", then labelled sections "User:", "Problem:", "Features:" (bullets "- ", "* " or "1. "), "Not in v1:",
//   "Success:". A label's text may sit on its line or on the lines below it, up to the next label. Labels are case-insensitive.
// Also pinned: contract violation (empty, missing part, feature count, secret) is exit 1; over 20 KB, missing or non-text
// file, bad usage is exit 2 (same split as mvp-sandbox). An empty queue on `next` is exit 1. Intake record is
// ideas/<slug>/INTAKE.json; STATUS.md keeps the sandbox format so `mvp-sandbox status` still reads it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "mvp-intake.mjs");
const SANDBOX = path.join(ROOT, "tools", "mvp-sandbox.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mvp-intake-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const fakeBin = path.join(tmp, "fakebin");
const ghLog = path.join(tmp, "gh-was-called");
fs.mkdirSync(fakeBin);
fs.writeFileSync(path.join(fakeBin, "gh"), `#!/bin/sh\necho "$@" >> '${ghLog}'\n`, { mode: 0o755 });
const env = { ...process.env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}` };

const run = (args, bin = TOOL) => {
  const r = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", timeout: 30000, env });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const runAsync = (args) => new Promise((resolve) => {
  const c = spawn(process.execPath, [TOOL, ...args], { env });
  let out = "", err = "";
  c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (err += d));
  c.on("close", (code) => resolve({ code, out, err }));
});
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const noStack = (r) => assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/, `stack trace leaked: ${r.err}`);
const fail = (r, code, re) => {
  assert.equal(r.code, code, `expected exit ${code}, got ${r.code}: ${r.out}${r.err}`);
  noStack(r);
  assert.ok(r.err.trim().length > 0, "a reason on stderr");
  assert.equal(r.err.trim().split("\n").length, 1, `one-line reason expected: ${r.err}`);
  if (re) assert.match(r.err, re);
};

function mk({ marker = true } = {}) {
  const base = path.join(tmp, `case-${n++}`);
  const root = path.join(base, "sb");
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.join(base, "outside"));
  fs.writeFileSync(path.join(base, "outside", "keep.txt"), "untouched\n");
  if (marker) fs.writeFileSync(path.join(root, ".mvp-sandbox.json"), JSON.stringify({ version: 1, private: true, created: "2026-12-01" }));
  return { base, root, outside: path.join(base, "outside") };
}
const snapshot = (dir) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const rel = path.relative(dir, p);
      if (e.isSymbolicLink()) out.push(`${rel} -> ${fs.readlinkSync(p)}`);
      else if (e.isDirectory()) { out.push(`${rel}/`); walk(p); }
      else out.push(`${rel} ${fs.readFileSync(p, "latin1")}`);
    }
  };
  walk(dir);
  return out.sort();
};
const outsideSame = (t, before) => assert.deepEqual(snapshot(t.outside), before, "something outside the sandbox changed");

// ---- idea builder (the pinned format) ----
const FEATS = ["See this week's bookings", "Add a booking in two taps", "Mark a walk done", "Text a client the walk summary", "Export the week as a list"];
function idea(o = {}) {
  const o2 = { title: "Dog Walker Week View", user: "A solo dog walker who wants to see this week's bookings at a glance.",
    problem: "Bookings live in text threads, so double bookings happen.", features: FEATS.slice(0, 3),
    notIn: "Payments, accounts, a backend, real client data.", success: "She opens it Monday and sees the week without asking anyone.", ...o };
  const L = [];
  if (o2.title !== null) L.push(`# ${o2.title}`);
  if (o2.user !== null) L.push(`User: ${o2.user}`);
  if (o2.problem !== null) L.push(`Problem: ${o2.problem}`);
  if (o2.features !== null) { L.push("Features:"); for (const f of o2.features) L.push(`- ${f}`); }
  if (o2.notIn !== null) L.push(`Not in v1: ${o2.notIn}`);
  if (o2.success !== null) L.push(`Success: ${o2.success}`);
  return L.join("\n") + "\n";
}
let fileN = 0;
const put = (base, text) => { const p = path.join(base, `idea-${fileN++}.txt`); fs.writeFileSync(p, text); return p; };
const add = (t, text, extra = []) => run(["queue", "add", "--root", t.root, "--idea-file", put(t.base, text), ...extra]);
const list = (t) => JSON.parse(ok(run(["queue", "list", "--root", t.root, "--json"])).out);
const intake = (t, slug) => JSON.parse(fs.readFileSync(path.join(t.root, "ideas", slug, "INTAKE.json"), "utf8"));
const writeIntake = (t, slug, rec) => fs.writeFileSync(path.join(t.root, "ideas", slug, "INTAKE.json"), JSON.stringify(rec, null, 2) + "\n");
const backdate = (t, slug, ms) => { const r = intake(t, slug); r.queued = new Date(Date.now() - ms).toISOString(); writeIntake(t, slug, r); };
const H = 3600000, D = 24 * H;
const today = () => new Date().toISOString().slice(0, 10);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

const SECRET_VALUE = ["Zq9x", "Lm4R", "t7Wv", "B2nK"].join("");
const B36 = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
const SECRETS = {
  keyword: `${["pass", "word"].join("")}: ${SECRET_VALUE}`,
  apikey: `${["api", "_key"].join("")} = ${SECRET_VALUE}`,
  ghp: ["gh", "p_", B36].join(""),
  sk: ["sk", "-", B36.slice(0, 24)].join(""),
  akia: ["AK", "IA", "ABCDEFGHIJKLMNOP"].join(""),
  npm: ["npm", "_", B36].join(""),
  pem: ["-----BEGIN ", "RSA PRIVATE", " KEY-----"].join(""),
};
const secretValues = [SECRET_VALUE, B36, B36.slice(0, 24), "ABCDEFGHIJKLMNOP"];
const noLeak = (r) => { for (const v of secretValues) { assert.ok(!r.out.includes(v) && !r.err.includes(v), "a secret value was printed"); } };

// ================= check =================

test("INTAKE-1 check on a valid idea exits 0 and prints a short skeleton with 'I assumed' and 'v2' placeholders", () => {
  const t = mk();
  const r = ok(run(["check", "--idea-file", put(t.base, idea())]));
  assert.equal(r.err, "");
  assert.ok(r.out.includes("Dog Walker Week View"), "title");
  assert.ok(r.out.includes("A solo dog walker"), "user");
  for (const f of FEATS.slice(0, 3)) assert.ok(r.out.includes(f), `feature ${f}`);
  assert.ok(r.out.includes("Payments, accounts"), "not in v1 carried");
  assert.match(r.out, /^## I assumed\b/m);
  assert.match(r.out, /^## v2\b/m);
  assert.ok(r.out.length < 4000, "a short skeleton");
});

test("INTAKE-2 check needs no sandbox, writes nothing and never runs gh", () => {
  const t = mk({ marker: false });
  const f = put(t.base, idea());
  const before = snapshot(t.base);
  ok(run(["check", "--idea-file", f]));
  assert.deepEqual(snapshot(t.base), before);
  assert.equal(fs.existsSync(ghLog), false);
});

test("INTAKE-3 feature count boundaries: 2 refused, 3 ok, 5 ok, 6 refused, 0 (prose) refused", () => {
  const t = mk();
  for (const [k, code] of [[0, 1], [1, 1], [2, 1], [3, 0], [4, 0], [5, 0], [6, 1], [9, 1]]) {
    const r = run(["check", "--idea-file", put(t.base, idea({ features: [...FEATS, "Six", "Seven", "Eight", "Nine"].slice(0, k) }))]);
    if (code === 0) ok(r); else fail(r, 1, /feature/i);
  }
  fail(run(["check", "--idea-file", put(t.base, idea({ features: [] }).replace("Features:\n", "Features: just make it nice\n"))]), 1, /feature/i);
});

test("INTAKE-4 only the Features section is counted: bullets under 'Not in v1' and 'Success' do not count", () => {
  const t = mk();
  const text = idea({ features: FEATS.slice(0, 3), notIn: null, success: null }) + "Not in v1:\n- payments\n- accounts\n- a backend\n- real data\nSuccess:\n- she opens it Monday\n";
  ok(run(["check", "--idea-file", put(t.base, text)]));
});

test("INTAKE-5 bullet styles '-', '*', '1.' and CRLF line endings all count", () => {
  const t = mk();
  const star = idea().replace(/^- /gm, "* ");
  const num = idea().replace(/^- /m, "1. ").replace(/^- /m, "2. ").replace(/^- /m, "3. ");
  ok(run(["check", "--idea-file", put(t.base, star)]));
  ok(run(["check", "--idea-file", put(t.base, num)]));
  ok(run(["check", "--idea-file", put(t.base, idea().replace(/\n/g, "\r\n"))]));
});

test("INTAKE-6 labels are case-insensitive and their text may sit on the lines below", () => {
  const t = mk();
  const text = "# Dog Walker Week View\nUSER:\nA solo dog walker who wants to see this week.\nproblem:\nBookings live in text threads.\nfeatures:\n- one\n- two\n- three\nNOT IN V1:\nPayments.\nSUCCESS:\nShe opens it Monday.\n";
  ok(run(["check", "--idea-file", put(t.base, text)]));
});

test("INTAKE-7 each missing part is refused (exit 1) and the reason names it", () => {
  const t = mk();
  const cases = [["title", { title: null }, /title/i], ["user", { user: null }, /user/i], ["problem", { problem: null }, /problem/i],
    ["features", { features: null }, /feature/i], ["not in v1", { notIn: null }, /not in v1/i], ["success", { success: null }, /success/i]];
  for (const [, o, re] of cases) fail(run(["check", "--idea-file", put(t.base, idea(o))]), 1, re);
});

test("INTAKE-8 a label with no text is the same as missing (empty user, empty 'Not in v1', empty title)", () => {
  const t = mk();
  fail(run(["check", "--idea-file", put(t.base, idea({ user: "" }))]), 1, /user/i);
  fail(run(["check", "--idea-file", put(t.base, idea({ notIn: "" }))]), 1, /not in v1/i);
  fail(run(["check", "--idea-file", put(t.base, idea({ success: "   " }))]), 1, /success/i);
  fail(run(["check", "--idea-file", put(t.base, idea({ title: "" }))]), 1, /title/i);
});

test("INTAKE-9 the user must be one sentence", () => {
  const t = mk();
  ok(run(["check", "--idea-file", put(t.base, idea({ user: "A solo dog walker who wants to see this week's bookings." }))]));
  fail(run(["check", "--idea-file", put(t.base, idea({ user: "A dog walker. Also a vet. And a groomer." }))]), 1, /user/i);
});

test("INTAKE-10 empty and whitespace-only files are refused with exit 1", () => {
  const t = mk();
  fail(run(["check", "--idea-file", put(t.base, "")]), 1, /empty/i);
  fail(run(["check", "--idea-file", put(t.base, " \n\t\n  \n")]), 1, /empty/i);
});

test("INTAKE-11 size edge: exactly 20 KB (20480 bytes) is accepted, one byte more is exit 2, and the skeleton stays short", () => {
  const t = mk();
  const base = idea({ problem: "x" });
  const pad = 20480 - Buffer.byteLength(base);
  const exact = idea({ problem: "x" + "p".repeat(pad) });
  assert.equal(Buffer.byteLength(exact), 20480);
  const r = ok(run(["check", "--idea-file", put(t.base, exact)]));
  assert.ok(r.out.length < 4000, "skeleton must not echo the whole problem text");
  const over = idea({ problem: "x" + "p".repeat(pad + 1) });
  assert.equal(Buffer.byteLength(over), 20481);
  fail(run(["check", "--idea-file", put(t.base, over)]), 2, /20 KB/);
});

test("INTAKE-12 bad input: missing file, directory, binary, no --idea-file, valueless flag, unknown flag are exit 2", () => {
  const t = mk();
  fail(run(["check", "--idea-file", path.join(t.base, "nope.txt")]), 2);
  fail(run(["check", "--idea-file", t.base]), 2);
  const bin = path.join(t.base, "bin.dat"); fs.writeFileSync(bin, Buffer.from([0x23, 0x20, 0, 1, 2, 3]));
  fail(run(["check", "--idea-file", bin]), 2);
  fail(run(["check"]), 2);
  fail(run(["check", "--idea-file"]), 2);
  fail(run(["check", "--idea-file", put(t.base, idea()), "--bogus"]), 2);
  fail(run(["check", "extra", "--idea-file", put(t.base, idea())]), 2);
});

test("INTAKE-13 an idea file that is a symlink is refused (exit 2) and never followed", () => {
  const t = mk();
  const real = put(t.base, idea());
  const link = path.join(t.base, "link.txt"); fs.symlinkSync(real, link);
  fail(run(["check", "--idea-file", link]), 2);
});

test("INTAKE-14 secrets anywhere in the idea are refused (exit 1), the value is never printed, nothing is written", () => {
  const t = mk();
  for (const [name, s] of Object.entries(SECRETS)) {
    for (const where of ["problem", "feature", "title", "success"]) {
      const o = where === "problem" ? { problem: `Bookings are messy. ${s}` } : where === "feature" ? { features: [FEATS[0], s, FEATS[2]] }
        : where === "title" ? { title: `Walker ${s}` } : { success: `Opens it. ${s}` };
      const before = snapshot(t.root);
      const r = run(["queue", "add", "--root", t.root, "--idea-file", put(t.base, idea(o))]);
      fail(r, 1, /secret/i); noLeak(r);
      assert.deepEqual(snapshot(t.root), before, `${name} in ${where}: add must write nothing`);
      const c = run(["check", "--idea-file", put(t.base, idea(o))]);
      fail(c, 1, /secret/i); noLeak(c);
    }
  }
});

test("INTAKE-15 ordinary words near secret words are not false positives", () => {
  const t = mk();
  ok(run(["check", "--idea-file", put(t.base, idea({ problem: "People forget their password, and the secret handshake, and a token of thanks.", success: "Password reset works." }))]));
});

// ================= queue add =================

test("INTAKE-16 queue add creates ideas/<slug>/ with README, STATUS and INTAKE.json (shapes pinned) and prints like sandbox new", () => {
  const t = mk();
  const text = idea();
  const r = ok(add(t, text));
  assert.equal(r.out.trim(), "ideas/dog-walker-week-view on branch idea/dog-walker-week-view");
  assert.equal(r.err, "");
  const dir = path.join(t.root, "ideas", "dog-walker-week-view");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["INTAKE.json", "README.md", "STATUS.md"], "no temp or stray files");
  assert.equal(fs.readFileSync(path.join(dir, "README.md"), "utf8"), text);
  const dates = [today(), new Date(Date.now() + 5000).toISOString().slice(0, 10)];
  const status = fs.readFileSync(path.join(dir, "STATUS.md"), "utf8");
  assert.ok(dates.some((d) => status === `status: queued\ncreated: ${d}\nbranch: idea/dog-walker-week-view\n`), status);
  const rec = intake(t, "dog-walker-week-view");
  assert.deepEqual(Object.keys(rec).sort(), ["queued", "slug", "status", "title", "version"]);
  assert.equal(rec.version, 1); assert.equal(rec.slug, "dog-walker-week-view"); assert.equal(rec.title, "Dog Walker Week View"); assert.equal(rec.status, "queued");
  assert.match(rec.queued, ISO);
  assert.ok(Math.abs(Date.parse(rec.queued) - Date.now()) < 60000, "timestamp is now, in UTC");
});

test("INTAKE-17 the sandbox tool still reads a queued idea (status queued) and still refuses to `new` over it", () => {
  const t = mk();
  ok(add(t, idea()));
  const s = JSON.parse(ok(run(["status", "--root", t.root, "--json"], SANDBOX)).out);
  assert.equal(s.ideas.length, 1); assert.equal(s.ideas[0].slug, "dog-walker-week-view"); assert.equal(s.ideas[0].status, "queued");
  assert.equal(run(["new", "dog-walker-week-view", "--root", t.root], SANDBOX).code, 1);
});

test("INTAKE-18 slug is derived from the title: lowercase, punctuation to single hyphens, trimmed", () => {
  const t = mk();
  const cases = [["Pet Sitter Swap!", "pet-sitter-swap"], ["  --Hello,   World--  ", "hello-world"], ["Rent & Split (v1)", "rent-split-v1"], ["ABC", "abc"]];
  for (const [title, slug] of cases) { const r = ok(add(t, idea({ title }))); assert.match(r.out, new RegExp(`^ideas/${slug} on branch idea/${slug}\\n$`)); }
});

test("INTAKE-19 slug length boundaries: long titles truncate to at most 40 with no trailing hyphen; 3 chars is the minimum", () => {
  const t = mk();
  const long = "word ".repeat(30).trim();
  const r = ok(add(t, idea({ title: long })));
  const slug = r.out.match(/^ideas\/(\S+) on branch/)[1];
  assert.ok(slug.length <= 40 && slug.length >= 30, slug); assert.match(slug, /^[a-z0-9]+(-[a-z0-9]+)*$/); assert.ok(slug.startsWith("word-word"));
  const exact = "a".repeat(40);
  assert.match(ok(add(t, idea({ title: exact }))).out, new RegExp(`^ideas/${exact} on`));
  const r41 = ok(add(t, idea({ title: "b".repeat(41) })));
  assert.ok(r41.out.match(/^ideas\/(\S+) on/)[1].length <= 40);
  assert.match(ok(add(t, idea({ title: "abc" }))).out, /^ideas\/abc on/);
  fail(add(t, idea({ title: "ab" })), 2, /name|title/i);
  fail(add(t, idea({ title: "!!!" })), 2, /name|title/i);
});

test("INTAKE-20 a title that would give a reserved slug (ideas, con, nul) is exit 2, not a clobber", () => {
  const t = mk();
  for (const title of ["Ideas", "con", "NUL", "node_modules"]) { const before = snapshot(t.root); fail(add(t, idea({ title })), 2); assert.deepEqual(snapshot(t.root), before); }
});

test("INTAKE-21 slug collisions get -2, -3 and never overwrite", () => {
  const t = mk();
  const first = idea({ features: ["First one", "Second", "Third"] });
  ok(add(t, first));
  const r2 = ok(add(t, idea({ features: ["A", "B", "C"] })));
  assert.match(r2.out, /^ideas\/dog-walker-week-view-2 on branch idea\/dog-walker-week-view-2\n$/);
  const r3 = ok(add(t, idea()));
  assert.match(r3.out, /^ideas\/dog-walker-week-view-3 on/);
  assert.equal(fs.readFileSync(path.join(t.root, "ideas", "dog-walker-week-view", "README.md"), "utf8"), first);
  assert.equal(intake(t, "dog-walker-week-view-2").slug, "dog-walker-week-view-2");
});

test("INTAKE-22 a collision on a 40-character slug still gives a valid slug of at most 40 ending -2", () => {
  const t = mk();
  const title = "a".repeat(40);
  ok(add(t, idea({ title })));
  const slug = ok(add(t, idea({ title }))).out.match(/^ideas\/(\S+) on/)[1];
  assert.ok(slug.length <= 40, slug); assert.ok(slug.endsWith("-2"), slug); assert.match(slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
});

test("INTAKE-23 a folder made by `mvp-sandbox new` (no intake record) also counts as a collision and is left alone", () => {
  const t = mk();
  fs.writeFileSync(path.join(t.base, "seed.txt"), "seed\n");
  ok(run(["new", "dog-walker-week-view", "--root", t.root, "--idea-file", path.join(t.base, "seed.txt")], SANDBOX));
  assert.match(ok(add(t, idea())).out, /^ideas\/dog-walker-week-view-2 on/);
  assert.equal(fs.readFileSync(path.join(t.root, "ideas", "dog-walker-week-view", "README.md"), "utf8"), "seed\n");
});

test("INTAKE-24 concurrent adds of the same title all succeed with distinct slugs and nothing is lost", async () => {
  const t = mk();
  const files = Array.from({ length: 6 }, (_, i) => put(t.base, idea({ features: [`Mine ${i}`, "B", "C"] })));
  const rs = await Promise.all(files.map((f) => runAsync(["queue", "add", "--root", t.root, "--idea-file", f])));
  for (const r of rs) assert.equal(r.code, 0, r.out + r.err);
  const slugs = rs.map((r) => r.out.match(/^ideas\/(\S+) on/)[1]).sort();
  assert.equal(new Set(slugs).size, 6, `slugs must be distinct: ${slugs}`);
  const dirs = fs.readdirSync(path.join(t.root, "ideas")).sort();
  assert.deepEqual(dirs, slugs);
  const seen = new Set(dirs.map((d) => fs.readFileSync(path.join(t.root, "ideas", d, "README.md"), "utf8")));
  assert.equal(seen.size, 6, "each idea keeps its own text");
});

test("INTAKE-25 add is refused under the kill switch (also a dangling link) and changes nothing", () => {
  const t = mk();
  fs.mkdirSync(path.join(t.root, ".claude"));
  fs.writeFileSync(path.join(t.root, ".claude", "agents.off"), "");
  let before = snapshot(t.root);
  fail(add(t, idea()), 1, /kill switch/i);
  assert.deepEqual(snapshot(t.root), before);
  fs.rmSync(path.join(t.root, ".claude", "agents.off"));
  fs.symlinkSync(path.join(t.base, "nowhere"), path.join(t.root, ".claude", "agents.off"));
  before = snapshot(t.root);
  fail(add(t, idea()), 1, /kill switch/i);
  assert.deepEqual(snapshot(t.root), before);
});

test("INTAKE-26 add refuses a contract violation without writing anything, and creates no ideas/ folder", () => {
  const t = mk();
  const before = snapshot(t.root);
  fail(add(t, idea({ features: FEATS.slice(0, 2) })), 1, /feature/i);
  fail(add(t, idea({ user: null })), 1, /user/i);
  fail(add(t, ""), 1);
  assert.deepEqual(snapshot(t.root), before);
});

test("INTAKE-27 add needs the sandbox marker (exit 1), --root and an existing folder (exit 2)", () => {
  const t = mk({ marker: false });
  fail(add(t, idea()), 1, /sandbox/i);
  fail(run(["queue", "add", "--idea-file", put(t.base, idea())]), 2, /--root/);
  fail(run(["queue", "add", "--root", path.join(t.base, "missing"), "--idea-file", put(t.base, idea())]), 2);
  fail(run(["queue", "add", "--root", t.root]), 2, /idea/i);
});

test("INTAKE-28 add never writes outside the sandbox through a symlinked ideas/ or a symlinked slug folder", () => {
  const t = mk();
  const before = snapshot(t.outside);
  fs.symlinkSync(t.outside, path.join(t.root, "ideas"));
  fail(add(t, idea()), 1, /link|folder/i);
  outsideSame(t, before);
  fs.rmSync(path.join(t.root, "ideas"));
  fs.mkdirSync(path.join(t.root, "ideas"));
  fs.symlinkSync(t.outside, path.join(t.root, "ideas", "dog-walker-week-view"));
  const r = ok(add(t, idea()));
  assert.match(r.out, /^ideas\/dog-walker-week-view-2 on/);
  outsideSame(t, before);
});

test("INTAKE-29 the title cannot steer the path: slashes, dots and traversal in the title stay inside ideas/", () => {
  const t = mk();
  const before = snapshot(t.outside);
  const r = ok(add(t, idea({ title: "../../outside/evil" })));
  const slug = r.out.match(/^ideas\/(\S+) on/)[1];
  assert.doesNotMatch(slug, /[./\\]/);
  assert.ok(fs.existsSync(path.join(t.root, "ideas", slug, "INTAKE.json")));
  outsideSame(t, before);
});

test("INTAKE-30 queue add never runs gh (a fake gh sits first on PATH)", () => {
  const t = mk();
  ok(add(t, idea()));
  ok(run(["queue", "next", "--root", t.root]));
  ok(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", "complete"]));
  assert.equal(fs.existsSync(ghLog), false);
});

// ================= queue list =================

test("INTAKE-31 list --json pins the shape: {ideas:[{slug,title,status,queued,age_days}]}, oldest first, stderr empty", () => {
  const t = mk();
  ok(add(t, idea({ title: "Newer Idea" }))); ok(add(t, idea({ title: "Oldest Idea" }))); ok(add(t, idea({ title: "Middle Idea" })));
  backdate(t, "oldest-idea", 5 * D + H); backdate(t, "middle-idea", 2 * D + H); backdate(t, "newer-idea", 10 * 60000);
  const r = ok(run(["queue", "list", "--root", t.root, "--json"]));
  assert.equal(r.err, "");
  const j = JSON.parse(r.out);
  assert.deepEqual(Object.keys(j), ["ideas"]);
  assert.deepEqual(j.ideas.map((i) => i.slug), ["oldest-idea", "middle-idea", "newer-idea"]);
  for (const i of j.ideas) { assert.deepEqual(Object.keys(i).sort(), ["age_days", "queued", "slug", "status", "title"]); assert.equal(i.status, "queued"); assert.match(i.queued, ISO); }
  assert.deepEqual(j.ideas.map((i) => i.age_days), [5, 2, 0]);
  assert.equal(j.ideas[0].title, "Oldest Idea");
});

test("INTAKE-32 age boundaries: 23 h is 0 days, 25 h is 1, 47 h is 1, 49 h is 2, a future timestamp is null (not negative)", () => {
  const t = mk();
  const cases = [["Age A", 23 * H, 0], ["Age B", 25 * H, 1], ["Age C", 47 * H, 1], ["Age D", 49 * H, 2], ["Age E", -2 * D, null]];
  for (const [title, ms] of cases) { ok(add(t, idea({ title }))); backdate(t, title.toLowerCase().replace(" ", "-"), ms); }
  const j = list(t);
  const got = Object.fromEntries(j.ideas.map((i) => [i.slug, i.age_days]));
  assert.deepEqual(got, { "age-d": 2, "age-c": 1, "age-b": 1, "age-a": 0, "age-e": null });
  assert.equal(j.ideas[j.ideas.length - 1].slug, "age-e", "a future-dated idea sorts last, by its timestamp");
});

test("INTAKE-33 equal timestamps order by slug (assumed tie-break), so the order is stable", () => {
  const t = mk();
  const stamp = "2026-11-30T01:00:00.000Z";
  for (const title of ["Zebra Idea", "Apple Idea", "Mango Idea"]) { ok(add(t, idea({ title }))); const s = title.toLowerCase().replace(" ", "-"); const r = intake(t, s); r.queued = stamp; writeIntake(t, s, r); }
  assert.deepEqual(list(t).ideas.map((i) => i.slug), ["apple-idea", "mango-idea", "zebra-idea"]);
});

test("INTAKE-34 list shows only queued ideas: started, finished, seeded and corrupt folders are left out and do not crash it", () => {
  const t = mk();
  ok(add(t, idea({ title: "Queued One" }))); ok(add(t, idea({ title: "Started One" }))); ok(add(t, idea({ title: "Done One" })));
  backdate(t, "started-one", 3 * D); backdate(t, "done-one", 4 * D);
  fs.writeFileSync(path.join(t.base, "s.txt"), "seed\n");
  ok(run(["new", "seeded-one", "--root", t.root, "--idea-file", path.join(t.base, "s.txt")], SANDBOX));
  fs.mkdirSync(path.join(t.root, "ideas", "corrupt-one")); fs.writeFileSync(path.join(t.root, "ideas", "corrupt-one", "INTAKE.json"), "{not json");
  fs.mkdirSync(path.join(t.root, "ideas", "not-a-slug_X")); 
  assert.equal(ok(run(["queue", "next", "--root", t.root])).out.trim(), "done-one");
  ok(run(["queue", "finish", "done-one", "--root", t.root, "--outcome", "complete"]));
  assert.equal(ok(run(["queue", "next", "--root", t.root])).out.trim(), "started-one");
  assert.deepEqual(list(t).ideas.map((i) => i.slug), ["queued-one"]);
});

test("INTAKE-35 empty states: no ideas folder and an empty queue give {ideas:[]} and a 'none' line, exit 0", () => {
  const t = mk();
  const j = ok(run(["queue", "list", "--root", t.root, "--json"]));
  assert.deepEqual(JSON.parse(j.out), { ideas: [] });
  const txt = ok(run(["queue", "list", "--root", t.root]));
  assert.match(txt.out, /^none\b/i); assert.equal(txt.err, "");
  fs.mkdirSync(path.join(t.root, "ideas"));
  assert.deepEqual(JSON.parse(ok(run(["queue", "list", "--root", t.root, "--json"])).out), { ideas: [] });
});

test("INTAKE-36 list text shows one line per idea with its slug, title and age, oldest first", () => {
  const t = mk();
  ok(add(t, idea({ title: "Newer Idea" }))); ok(add(t, idea({ title: "Older Idea" })));
  backdate(t, "older-idea", 3 * D + H);
  const lines = ok(run(["queue", "list", "--root", t.root])).out.trim().split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /older-idea/); assert.match(lines[0], /Older Idea/); assert.match(lines[0], /3 days old/);
  assert.match(lines[1], /newer-idea/); assert.match(lines[1], /0 days old/);
});

test("INTAKE-37 list is read-only (also under the kill switch) and needs the marker", () => {
  const t = mk();
  ok(add(t, idea()));
  fs.mkdirSync(path.join(t.root, ".claude")); fs.writeFileSync(path.join(t.root, ".claude", "agents.off"), "");
  const before = snapshot(t.root);
  ok(run(["queue", "list", "--root", t.root])); ok(run(["queue", "list", "--root", t.root, "--json"]));
  assert.deepEqual(snapshot(t.root), before);
  const nm = mk({ marker: false });
  fail(run(["queue", "list", "--root", nm.root]), 1, /sandbox/i);
});

test("INTAKE-38 a symlinked INTAKE.json or slug folder is never followed: not listed, not started, outside untouched", () => {
  const t = mk();
  const rec = { version: 1, slug: "linked-one", title: "Linked One", status: "queued", queued: "2026-11-01T00:00:00.000Z" };
  fs.writeFileSync(path.join(t.outside, "target.json"), JSON.stringify(rec));
  fs.mkdirSync(path.join(t.root, "ideas", "linked-one"), { recursive: true });
  fs.symlinkSync(path.join(t.outside, "target.json"), path.join(t.root, "ideas", "linked-one", "INTAKE.json"));
  fs.mkdirSync(path.join(t.outside, "folder"));
  fs.writeFileSync(path.join(t.outside, "folder", "INTAKE.json"), JSON.stringify({ ...rec, slug: "linked-two" }));
  fs.symlinkSync(path.join(t.outside, "folder"), path.join(t.root, "ideas", "linked-two"));
  const before = snapshot(t.outside);
  assert.deepEqual(list(t).ideas, []);
  fail(run(["queue", "next", "--root", t.root]), 1);
  fail(run(["queue", "finish", "linked-one", "--root", t.root, "--outcome", "complete"]), 1);
  fail(run(["queue", "finish", "linked-two", "--root", t.root, "--outcome", "complete"]), 1);
  outsideSame(t, before);
});

// ================= queue next =================

test("INTAKE-39 next prints only the oldest queued slug, marks it started (INTAKE and STATUS shapes pinned)", () => {
  const t = mk();
  ok(add(t, idea({ title: "Newer Idea" }))); ok(add(t, idea({ title: "Older Idea" })));
  backdate(t, "older-idea", 2 * D);
  const r = ok(run(["queue", "next", "--root", t.root]));
  assert.equal(r.out, "older-idea\n"); assert.equal(r.err, "");
  const rec = intake(t, "older-idea");
  assert.deepEqual(Object.keys(rec).sort(), ["queued", "slug", "started", "status", "title", "version"]);
  assert.equal(rec.status, "started"); assert.match(rec.started, ISO); assert.ok(Date.parse(rec.started) >= Date.parse(rec.queued));
  const st = fs.readFileSync(path.join(t.root, "ideas", "older-idea", "STATUS.md"), "utf8");
  assert.match(st, /^status: started\ncreated: \d{4}-\d{2}-\d{2}\nbranch: idea\/older-idea\n$/);
  assert.equal(intake(t, "newer-idea").status, "queued");
  assert.deepEqual(fs.readdirSync(path.join(t.root, "ideas", "older-idea")).sort(), ["INTAKE.json", "README.md", "STATUS.md"]);
});

test("INTAKE-40 one at a time: next refuses (exit 1, names the started idea) while one is started, and starts nothing else", () => {
  const t = mk();
  ok(add(t, idea({ title: "First Idea" }))); ok(add(t, idea({ title: "Second Idea" })));
  backdate(t, "first-idea", 2 * D);
  ok(run(["queue", "next", "--root", t.root]));
  const before = snapshot(t.root);
  fail(run(["queue", "next", "--root", t.root]), 1, /first-idea/);
  assert.deepEqual(snapshot(t.root), before);
  assert.equal(intake(t, "second-idea").status, "queued");
});

test("INTAKE-41 next on an empty queue (no ideas, only started, only seeded) is exit 1 with one line", () => {
  const t = mk();
  fail(run(["queue", "next", "--root", t.root]), 1, /nothing|empty|queued/i);
  fs.writeFileSync(path.join(t.base, "s.txt"), "seed\n");
  ok(run(["new", "just-seeded", "--root", t.root, "--idea-file", path.join(t.base, "s.txt")], SANDBOX));
  fail(run(["queue", "next", "--root", t.root]), 1, /nothing|empty|queued/i);
});

test("INTAKE-42 next is refused under the kill switch (also a dangling link) and changes nothing", () => {
  const t = mk();
  ok(add(t, idea()));
  fs.mkdirSync(path.join(t.root, ".claude"));
  fs.writeFileSync(path.join(t.root, ".claude", "agents.off"), "");
  let before = snapshot(t.root);
  fail(run(["queue", "next", "--root", t.root]), 1, /kill switch/i);
  assert.deepEqual(snapshot(t.root), before);
  fs.rmSync(path.join(t.root, ".claude", "agents.off"));
  fs.symlinkSync(path.join(t.base, "nowhere"), path.join(t.root, ".claude", "agents.off"));
  before = snapshot(t.root);
  fail(run(["queue", "next", "--root", t.root]), 1, /kill switch/i);
  assert.deepEqual(snapshot(t.root), before);
});

test("INTAKE-43 concurrent next calls start exactly one idea (8 callers, 3 queued, 4 rounds)", async () => {
  for (let round = 0; round < 4; round++) {
    const t = mk();
    for (const title of ["Alpha Idea", "Bravo Idea", "Charlie Idea"]) ok(add(t, idea({ title })));
    backdate(t, "alpha-idea", 3 * D); backdate(t, "bravo-idea", 2 * D); backdate(t, "charlie-idea", D);
    const rs = await Promise.all(Array.from({ length: 8 }, () => runAsync(["queue", "next", "--root", t.root])));
    const winners = rs.filter((r) => r.code === 0);
    assert.equal(winners.length, 1, `round ${round}: exactly one winner, got ${rs.map((r) => r.code)}`);
    assert.equal(winners[0].out, "alpha-idea\n");
    for (const r of rs.filter((x) => x.code !== 0)) { assert.equal(r.code, 1); assert.equal(r.err.trim().split("\n").length, 1); noStack(r); }
    const states = ["alpha-idea", "bravo-idea", "charlie-idea"].map((s) => intake(t, s).status);
    assert.deepEqual(states, ["started", "queued", "queued"]);
    for (const s of ["alpha-idea", "bravo-idea", "charlie-idea"]) assert.deepEqual(fs.readdirSync(path.join(t.root, "ideas", s)).sort(), ["INTAKE.json", "README.md", "STATUS.md"], "no lock or temp file left behind");
  }
});

test("INTAKE-44 next needs the marker (exit 1) and --root (exit 2) and takes no extra argument", () => {
  const nm = mk({ marker: false });
  fail(run(["queue", "next", "--root", nm.root]), 1, /sandbox/i);
  fail(run(["queue", "next"]), 2, /--root/);
  const t = mk(); ok(add(t, idea()));
  fail(run(["queue", "next", "extra", "--root", t.root]), 2);
  assert.equal(intake(t, "dog-walker-week-view").status, "queued");
});

// ================= queue finish =================

test("INTAKE-45 finish records the outcome: INTAKE shape pinned for complete, partial and no; STATUS becomes finished", () => {
  for (const outcome of ["complete", "partial"]) {
    const t = mk(); ok(add(t, idea())); ok(run(["queue", "next", "--root", t.root]));
    const r = ok(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", outcome]));
    assert.equal(r.err, "");
    const rec = intake(t, "dog-walker-week-view");
    assert.deepEqual(Object.keys(rec).sort(), ["finished", "outcome", "queued", "slug", "started", "status", "title", "version"]);
    assert.equal(rec.status, "finished"); assert.equal(rec.outcome, outcome); assert.match(rec.finished, ISO);
    assert.match(fs.readFileSync(path.join(t.root, "ideas", "dog-walker-week-view", "STATUS.md"), "utf8"), /^status: finished\ncreated: \d{4}-\d{2}-\d{2}\nbranch: idea\/dog-walker-week-view\n$/);
  }
  const t = mk(); ok(add(t, idea())); ok(run(["queue", "next", "--root", t.root]));
  ok(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", "no", "--reason", "Buy beats build: a shared calendar already does this."]));
  const rec = intake(t, "dog-walker-week-view");
  assert.equal(rec.outcome, "no"); assert.equal(rec.reason, "Buy beats build: a shared calendar already does this.");
  assert.deepEqual(Object.keys(rec).sort(), ["finished", "outcome", "queued", "reason", "slug", "started", "status", "title", "version"]);
});

test("INTAKE-46 a 'no' finish needs a reason (exit 2, nothing changed); a blank reason does not count", () => {
  const t = mk(); ok(add(t, idea())); ok(run(["queue", "next", "--root", t.root]));
  const before = snapshot(t.root);
  fail(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", "no"]), 2, /reason/i);
  fail(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", "no", "--reason", "   "]), 2, /reason/i);
  assert.deepEqual(snapshot(t.root), before);
});

test("INTAKE-47 outcome must be complete, partial or no: missing, unknown and wrong case are exit 2", () => {
  const t = mk(); ok(add(t, idea())); ok(run(["queue", "next", "--root", t.root]));
  const before = snapshot(t.root);
  for (const bad of ["maybe", "Complete", "yes", "", "done"]) fail(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", bad]), 2);
  fail(run(["queue", "finish", "dog-walker-week-view", "--root", t.root]), 2, /outcome/i);
  fail(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome"]), 2);
  assert.deepEqual(snapshot(t.root), before);
});

test("INTAKE-48 finish only works on a started idea: queued, already finished and unknown slugs are exit 1 and change nothing", () => {
  const t = mk(); ok(add(t, idea()));
  let before = snapshot(t.root);
  fail(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", "complete"]), 1, /started|queued/i);
  fail(run(["queue", "finish", "no-such-idea", "--root", t.root, "--outcome", "complete"]), 1, /no-such-idea|no idea/i);
  assert.deepEqual(snapshot(t.root), before);
  ok(run(["queue", "next", "--root", t.root]));
  ok(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", "partial"]));
  before = snapshot(t.root);
  fail(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", "complete"]), 1, /finished|already/i);
  assert.deepEqual(snapshot(t.root), before);
  assert.equal(intake(t, "dog-walker-week-view").outcome, "partial");
});

test("INTAKE-49 finishing frees the queue: the next call starts the next idea; the queue drains in age order", () => {
  const t = mk();
  for (const title of ["One Idea", "Two Idea", "Three Idea"]) ok(add(t, idea({ title })));
  backdate(t, "one-idea", 3 * D); backdate(t, "two-idea", 2 * D); backdate(t, "three-idea", D);
  const order = [];
  for (let i = 0; i < 3; i++) {
    const slug = ok(run(["queue", "next", "--root", t.root])).out.trim(); order.push(slug);
    ok(run(["queue", "finish", slug, "--root", t.root, "--outcome", i === 1 ? "no" : "complete", ...(i === 1 ? ["--reason", "Too big: needs accounts."] : [])]));
  }
  assert.deepEqual(order, ["one-idea", "two-idea", "three-idea"]);
  assert.deepEqual(list(t).ideas, []);
  fail(run(["queue", "next", "--root", t.root]), 1);
});

test("INTAKE-50 slug argument boundaries: traversal, slashes, absolute, reserved, too short or long are exit 2 and nothing outside is touched", () => {
  const t = mk();
  const rec = { version: 1, slug: "x", title: "X", status: "started", queued: "2026-11-01T00:00:00.000Z", started: "2026-11-02T00:00:00.000Z" };
  fs.writeFileSync(path.join(t.outside, "INTAKE.json"), JSON.stringify(rec));
  fs.mkdirSync(path.join(t.root, "ideas"));
  const before = snapshot(t.outside);
  for (const bad of ["..", "../outside", "a/b", "ideas/../../outside", "\\..\\outside", path.join(t.outside), "ab", "a".repeat(41), "Upper", "ideas", "con", "-x-", "a--b"]) {
    fail(run(["queue", "finish", bad, "--root", t.root, "--outcome", "complete"]), 2);
  }
  fail(run(["queue", "finish", "--root", t.root, "--outcome", "complete"]), 2);
  fail(run(["queue", "finish", "one-idea", "extra", "--root", t.root, "--outcome", "complete"]), 2);
  outsideSame(t, before);
});

test("INTAKE-51 a secret in --reason is refused (exit 1), never printed or stored", () => {
  const t = mk(); ok(add(t, idea())); ok(run(["queue", "next", "--root", t.root]));
  const before = snapshot(t.root);
  for (const s of Object.values(SECRETS)) {
    const r = run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", "no", "--reason", `Skip it ${s}`]);
    fail(r, 1, /secret/i); noLeak(r);
  }
  assert.deepEqual(snapshot(t.root), before);
});

test("INTAKE-52 finish writes nothing outside ideas/<slug> and leaves no temp file", () => {
  const t = mk(); ok(add(t, idea())); ok(run(["queue", "next", "--root", t.root]));
  const outBefore = snapshot(t.outside);
  ok(run(["queue", "finish", "dog-walker-week-view", "--root", t.root, "--outcome", "complete"]));
  assert.deepEqual(fs.readdirSync(t.root).sort(), [".mvp-sandbox.json", "ideas"]);
  assert.deepEqual(fs.readdirSync(path.join(t.root, "ideas", "dog-walker-week-view")).sort(), ["INTAKE.json", "README.md", "STATUS.md"]);
  outsideSame(t, outBefore);
});

// ================= queue abort (QA-R2, P1: a crashed or plan-limited run must not block the queue forever) =================
//   node tools/mvp-intake.mjs queue abort SLUG --root SANDBOX --reason TEXT
// Pinned: abort marks a STARTED idea status "aborted" with the reason and an `aborted` timestamp; the idea is not
// re-queued; a reason is always required (exit 2); a secret in it is exit 1; anything not started is exit 1.
// Assumed: abort is allowed under the kill switch (it only records a stop and frees the queue; it creates nothing).

test("INTAKE-56 abort marks the started idea aborted (INTAKE and STATUS shapes pinned) and frees the queue for the next idea", () => {
  const t = mk();
  ok(add(t, idea({ title: "Crashed Idea" }))); ok(add(t, idea({ title: "Waiting Idea" })));
  backdate(t, "crashed-idea", 2 * D);
  assert.equal(ok(run(["queue", "next", "--root", t.root])).out, "crashed-idea\n");
  fail(run(["queue", "next", "--root", t.root]), 1, /crashed-idea/);
  const r = ok(run(["queue", "abort", "crashed-idea", "--root", t.root, "--reason", "Run hit the plan limit before the build finished."]));
  assert.equal(r.err, "");
  const rec = intake(t, "crashed-idea");
  assert.deepEqual(Object.keys(rec).sort(), ["aborted", "queued", "reason", "slug", "started", "status", "title", "version"]);
  assert.equal(rec.status, "aborted"); assert.equal(rec.reason, "Run hit the plan limit before the build finished."); assert.match(rec.aborted, ISO);
  assert.ok(Date.parse(rec.aborted) >= Date.parse(rec.started));
  assert.match(fs.readFileSync(path.join(t.root, "ideas", "crashed-idea", "STATUS.md"), "utf8"), /^status: aborted\ncreated: \d{4}-\d{2}-\d{2}\nbranch: idea\/crashed-idea\n$/);
  assert.deepEqual(fs.readdirSync(path.join(t.root, "ideas", "crashed-idea")).sort(), ["INTAKE.json", "README.md", "STATUS.md"]);
  assert.deepEqual(list(t).ideas.map((i) => i.slug), ["waiting-idea"], "an aborted idea is not queued again");
  assert.equal(ok(run(["queue", "next", "--root", t.root])).out, "waiting-idea\n", "the queue is free");
  fail(run(["queue", "finish", "crashed-idea", "--root", t.root, "--outcome", "complete"]), 1, /aborted|already/i);
});

test("INTAKE-57 abort needs a reason (missing, blank: exit 2, nothing changed); a secret in it is exit 1 and never printed or stored", () => {
  const t = mk(); ok(add(t, idea())); ok(run(["queue", "next", "--root", t.root]));
  const before = snapshot(t.root);
  fail(run(["queue", "abort", "dog-walker-week-view", "--root", t.root]), 2, /reason/i);
  fail(run(["queue", "abort", "dog-walker-week-view", "--root", t.root, "--reason", "   "]), 2, /reason/i);
  fail(run(["queue", "abort", "dog-walker-week-view", "--root", t.root, "--reason"]), 2);
  for (const s of Object.values(SECRETS)) {
    const r = run(["queue", "abort", "dog-walker-week-view", "--root", t.root, "--reason", `Crashed ${s}`]);
    fail(r, 1, /secret/i); noLeak(r);
  }
  assert.deepEqual(snapshot(t.root), before);
  assert.equal(intake(t, "dog-walker-week-view").status, "started");
});

test("INTAKE-58 abort only works on a started idea: queued, finished, already aborted and unknown are exit 1 and change nothing", () => {
  const t = mk(); ok(add(t, idea({ title: "Idle Idea" }))); ok(add(t, idea({ title: "Done Idea" })));
  backdate(t, "done-idea", D);
  let before = snapshot(t.root);
  fail(run(["queue", "abort", "idle-idea", "--root", t.root, "--reason", "why"]), 1, /started|queued/i);
  fail(run(["queue", "abort", "no-such-idea", "--root", t.root, "--reason", "why"]), 1, /no-such-idea|no idea/i);
  assert.deepEqual(snapshot(t.root), before);
  ok(run(["queue", "next", "--root", t.root]));
  ok(run(["queue", "finish", "done-idea", "--root", t.root, "--outcome", "complete"]));
  before = snapshot(t.root);
  fail(run(["queue", "abort", "done-idea", "--root", t.root, "--reason", "why"]), 1, /finished|already/i);
  assert.deepEqual(snapshot(t.root), before);
  ok(run(["queue", "next", "--root", t.root]));
  ok(run(["queue", "abort", "idle-idea", "--root", t.root, "--reason", "why"]));
  before = snapshot(t.root);
  fail(run(["queue", "abort", "idle-idea", "--root", t.root, "--reason", "again"]), 1, /aborted|already/i);
  assert.deepEqual(snapshot(t.root), before);
  assert.equal(intake(t, "idle-idea").reason, "why");
});

test("INTAKE-59 abort argument boundaries: bad or missing slug, extra argument, no --root are exit 2; no marker is exit 1; links are never followed", () => {
  const t = mk();
  const rec = { version: 1, slug: "x", title: "X", status: "started", queued: "2026-11-01T00:00:00.000Z", started: "2026-11-02T00:00:00.000Z" };
  fs.writeFileSync(path.join(t.outside, "INTAKE.json"), JSON.stringify(rec));
  fs.mkdirSync(path.join(t.root, "ideas", "linked-one"), { recursive: true });
  fs.symlinkSync(path.join(t.outside, "INTAKE.json"), path.join(t.root, "ideas", "linked-one", "INTAKE.json"));
  const before = snapshot(t.outside);
  for (const bad of ["..", "../outside", "a/b", path.join(t.outside), "ab", "a".repeat(41), "Upper", "ideas", "con"]) {
    fail(run(["queue", "abort", bad, "--root", t.root, "--reason", "why"]), 2);
  }
  fail(run(["queue", "abort", "--root", t.root, "--reason", "why"]), 2);
  fail(run(["queue", "abort", "one-idea", "extra", "--root", t.root, "--reason", "why"]), 2);
  fail(run(["queue", "abort", "one-idea", "--reason", "why"]), 2, /--root/);
  fail(run(["queue", "abort", "linked-one", "--root", t.root, "--reason", "why"]), 1);
  outsideSame(t, before);
  fail(run(["queue", "abort", "one-idea", "--root", mk({ marker: false }).root, "--reason", "why"]), 1, /sandbox/i);
});

test("INTAKE-60 abort still works under the kill switch, leaves no lock or temp file, and never runs gh", () => {
  const t = mk(); ok(add(t, idea())); ok(run(["queue", "next", "--root", t.root]));
  fs.mkdirSync(path.join(t.root, ".claude")); fs.writeFileSync(path.join(t.root, ".claude", "agents.off"), "");
  ok(run(["queue", "abort", "dog-walker-week-view", "--root", t.root, "--reason", "Stopped by the kill switch mid-run."]));
  assert.equal(intake(t, "dog-walker-week-view").status, "aborted");
  assert.deepEqual(fs.readdirSync(t.root).sort(), [".claude", ".mvp-sandbox.json", "ideas"]);
  assert.deepEqual(fs.readdirSync(path.join(t.root, "ideas", "dog-walker-week-view")).sort(), ["INTAKE.json", "README.md", "STATUS.md"]);
  assert.equal(fs.existsSync(ghLog), false);
});

// ================= usage and safety of the tool itself =================

test("INTAKE-53 usage errors: no command, unknown command, queue with no or unknown subcommand are exit 2 with one line", () => {
  fail(run([]), 2); fail(run(["bogus"]), 2); fail(run(["queue"]), 2); fail(run(["queue", "bogus", "--root", mk().root]), 2);
  fail(run(["queue", "list", "--root", mk().root, "--bogus"]), 2);
});

test("INTAKE-54 the tool source has no network, child_process or model call (static check)", () => {
  assert.ok(fs.existsSync(TOOL), "tools/mvp-intake.mjs must exist");
  const src = fs.readFileSync(TOOL, "utf8");
  for (const re of [/child_process/, /node:net\b|from\s+["']net["']/, /node:https?\b|from\s+["']https?["']/, /node:dns|node:dgram|node:tls|node:http2/, /\bfetch\s*\(/, /\bXMLHttpRequest\b|\bWebSocket\b/, /anthropic|openai|api\.claude/i]) {
    assert.doesNotMatch(src, re, `forbidden: ${re}`);
  }
  assert.match(src, /^#!\/usr\/bin\/env node/, "same shebang style as the sandbox tool");
  assert.match(src, /\.mvp-sandbox\.json/, "reuses the sandbox marker");
});

test("INTAKE-55 the gh stub was never called across the whole run", () => {
  assert.ok(fs.existsSync(TOOL), "tools/mvp-intake.mjs must exist before this can prove anything");
  assert.equal(fs.existsSync(ghLog), false);
});
