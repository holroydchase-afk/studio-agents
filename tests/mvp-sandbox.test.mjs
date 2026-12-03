// Failing-first tests for tools/mvp-sandbox.mjs (docs/mvp-o-matic-plan.md steps 2 and 4, sections 2 and 3).
// SANDBOX-1..N, written by qa-tdd; red until the engineer builds the tool.
//   node tools/mvp-sandbox.mjs init --root DIR --private-confirmed
//   node tools/mvp-sandbox.mjs new SLUG --root DIR [--idea-file F]
//   node tools/mvp-sandbox.mjs status --root DIR [--json]
//   node tools/mvp-sandbox.mjs graduate SLUG --root DIR --to NEWDIR
//   Exit 0 ok, 1 refused by a rule, 2 usage or bad input. One-line reasons on stderr, never a stack.
//   Assumed (brief silent): a bad slug is exit 2; init over an existing marker is exit 1 (1 or 2 accepted).
// Plain Node, no network. `git` is not used; a fake `gh` on PATH proves the tool never runs it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "mvp-sandbox.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mvp-sandbox-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

// A fake `gh` that records any call; the tool must never run it.
const fakeBin = path.join(tmp, "fakebin");
const ghLog = path.join(tmp, "gh-was-called");
fs.mkdirSync(fakeBin);
fs.writeFileSync(path.join(fakeBin, "gh"), `#!/bin/sh\necho "$@" >> '${ghLog}'\n`, { mode: 0o755 });

const run = (args) => {
  const r = spawnSync(process.execPath, [TOOL, ...args], {
    encoding: "utf8", timeout: 30000,
    env: { ...process.env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}` },
  });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const noStack = (r) => assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/, `stack trace leaked: ${r.err}`);
const fail = (r, code, re) => {
  assert.equal(r.code, code, `expected exit ${code}, got ${r.code}: ${r.out}${r.err}`);
  noStack(r);
  assert.ok(r.err.trim().length > 0, "a reason on stderr");
  assert.equal(r.err.trim().split("\n").length, 1, `one-line reason expected: ${r.err}`);
  if (re) assert.match(r.err, re);
};

// a fresh case dir with a sibling "outside" dir; the marker is written by hand so tests stay independent of init
function mk({ marker = true } = {}) {
  const base = path.join(tmp, `case-${n++}`);
  const root = path.join(base, "sb");
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(path.join(base, "outside"));
  if (marker) fs.writeFileSync(path.join(root, ".mvp-sandbox.json"), JSON.stringify({ version: 1, private: true, created: "2026-12-01" }));
  return { base, root, outside: path.join(base, "outside") };
}
const nw = (root, slug, extra = []) => run(["new", slug, "--root", root, ...extra]);
const ideaFile = (base, text) => { const p = path.join(base, "idea.txt"); fs.writeFileSync(p, text); return p; };
const snapshot = (dir) => {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); out.push(path.relative(dir, p)); if (e.isDirectory()) walk(p); } };
  walk(dir);
  return out.sort();
};
const SECRET_VALUE = ["Zq9x", "Lm4R", "t7Wv", "B2nK"].join("");
const today = () => new Date().toISOString().slice(0, 10);

// ---- init ----

test("SANDBOX-1 init without --private-confirmed exits 2 and writes nothing", () => {
  const { root } = mk({ marker: false });
  fail(run(["init", "--root", root]), 2, /private/i);
  assert.equal(fs.existsSync(path.join(root, ".mvp-sandbox.json")), false);
});

test("SANDBOX-2 init writes the marker {version 1, private true, ISO created date}", () => {
  const { root } = mk({ marker: false });
  ok(run(["init", "--root", root, "--private-confirmed"]));
  const m = JSON.parse(fs.readFileSync(path.join(root, ".mvp-sandbox.json"), "utf8"));
  assert.equal(m.version, 1);
  assert.equal(m.private, true);
  assert.match(m.created, /^\d{4}-\d{2}-\d{2}/);
  assert.ok(!Number.isNaN(Date.parse(m.created)), "created parses as a date");
  assert.deepEqual(Object.keys(m).sort(), ["created", "private", "version"]);
});

test("SANDBOX-3 init refuses when the marker already exists and leaves it unchanged", () => {
  const { root } = mk();
  const file = path.join(root, ".mvp-sandbox.json");
  const before = fs.readFileSync(file, "utf8");
  const r = run(["init", "--root", root, "--private-confirmed"]);
  assert.ok([1, 2].includes(r.code), `exit 1 or 2, got ${r.code}`);
  noStack(r);
  assert.ok(r.err.trim().length > 0);
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("SANDBOX-4 init with a missing --root value, no --root, or no command exits 2 without a stack", () => {
  fail(run(["init", "--private-confirmed"]), 2);
  fail(run(["init", "--root"]), 2);
  fail(run([]), 2);
  fail(run(["frobnicate", "--root", tmp]), 2);
});

test("SANDBOX-5 init on a missing DIR does not create it or write elsewhere, and fails without a stack", () => {
  const { base } = mk();
  const missing = path.join(base, "does-not-exist");
  const r = run(["init", "--root", missing, "--private-confirmed"]);
  // either refuse (1/2) or create only DIR itself; it must never write outside DIR
  noStack(r);
  const siblings = fs.readdirSync(base).sort();
  assert.deepEqual(siblings.filter((s) => s !== "does-not-exist"), ["outside", "sb"]);
});

// ---- new: marker, slug rules ----

test("SANDBOX-6 new without the marker exits 1 telling the owner to run init, and creates nothing", () => {
  const { root } = mk({ marker: false });
  fail(nw(root, "my-idea"), 1, /init/);
  assert.equal(fs.existsSync(path.join(root, "ideas")), false);
});

test("SANDBOX-7 new on a missing DIR exits 1 or 2 without a stack and creates nothing", () => {
  const { base } = mk();
  const missing = path.join(base, "nowhere");
  const r = nw(missing, "my-idea");
  assert.ok([1, 2].includes(r.code), `got ${r.code}`);
  noStack(r);
  assert.equal(fs.existsSync(missing), false);
});

test("SANDBOX-8 valid slugs at the boundaries: 3 chars, 40 chars, leading digit, inner single hyphens", () => {
  const { root } = mk();
  for (const s of ["abc", "a".repeat(40), "1ab", "9-lives", "a-b-c", "x1y"]) {
    ok(nw(root, s));
    assert.ok(fs.statSync(path.join(root, "ideas", s)).isDirectory(), s);
  }
});

test("SANDBOX-9 invalid slugs exit 2 and create nothing: length 2 and 41, empty, double hyphen, edge hyphens, uppercase, unicode, underscore, space, dot", () => {
  const { root } = mk();
  const bad = ["ab", "a".repeat(41), "", "a--b", "-abc", "abc-", "Abc", "ABC-def", "café", "日本語", "a_b", "a b", "a.b", "a​b"];
  for (const s of bad) {
    const r = nw(root, s);
    assert.equal(r.code, 2, `slug ${JSON.stringify(s)} should exit 2, got ${r.code}`);
    noStack(r);
    assert.equal(r.out, "", `nothing on stdout for ${JSON.stringify(s)}`);
  }
  assert.deepEqual(fs.existsSync(path.join(root, "ideas")) ? fs.readdirSync(path.join(root, "ideas")) : [], []);
});

test("SANDBOX-10 path-like slugs (.., a/b, ../x, absolute, backslash) exit 2 and write nothing outside ideas/", () => {
  const { root, base } = mk();
  const before = snapshot(base);
  for (const s of ["..", ".", "a/b", "../escape", "/etc/abc", "a\\b", "abc/", "...", "~abc"]) {
    const r = nw(root, s);
    assert.equal(r.code, 2, `slug ${JSON.stringify(s)} should exit 2, got ${r.code}`);
    noStack(r);
  }
  assert.deepEqual(snapshot(base), before);
});

test("SANDBOX-11 reserved slugs (ideas, node_modules, git, con, nul, aux) exit 2", () => {
  const { root } = mk();
  for (const s of ["ideas", "node_modules", "git", "con", "nul", "aux"]) {
    const r = nw(root, s);
    assert.equal(r.code, 2, `reserved ${s} should exit 2, got ${r.code}`);
    noStack(r);
    assert.equal(fs.existsSync(path.join(root, "ideas", s)), false, s);
  }
});

test("SANDBOX-12 a slug with control characters is rejected and never echoed raw on stderr", () => {
  const { root } = mk();
  for (const s of ["ab\ncd", "ab\x1b[31mcd", "ab\x07cd", "ab\x00cd".replace("\x00", "")+"\r"]) {
    const r = nw(root, s);
    assert.equal(r.code, 2, `got ${r.code}`);
    noStack(r);
    // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
    assert.doesNotMatch(r.err, /[\x00-\x08\x0b-\x1f\x7f]/, "no raw control characters in stderr");
    assert.equal(r.err.trim().split("\n").length, 1);
  }
});

// ---- new: what it creates ----

test("SANDBOX-13 new creates README.md (TODO: idea), STATUS.md fields, and prints the relative folder and branch", () => {
  const { root } = mk();
  const r = ok(nw(root, "pet-sitter"));
  assert.match(r.out, /ideas\/pet-sitter/);
  assert.match(r.out, /idea\/pet-sitter/);
  assert.ok(!r.out.includes(root), "folder is printed relative to DIR, not absolute");
  const dir = path.join(root, "ideas", "pet-sitter");
  assert.equal(fs.readFileSync(path.join(dir, "README.md"), "utf8").trim(), "TODO: idea");
  const status = fs.readFileSync(path.join(dir, "STATUS.md"), "utf8");
  assert.match(status, /^status: seeded$/m);
  assert.match(status, new RegExp(`^created: ${today()}`, "m"));
  assert.match(status, /^branch: idea\/pet-sitter$/m);
});

test("SANDBOX-14 new with --idea-file puts the idea text in README.md and never prints it", () => {
  const { root, base } = mk();
  const text = "A tiny app that reminds sitters to feed the zebra finches.\nSecond line UNIQUE-IDEA-MARKER.";
  const r = ok(nw(root, "finch-app", ["--idea-file", ideaFile(base, text)]));
  assert.equal(fs.readFileSync(path.join(root, "ideas", "finch-app", "README.md"), "utf8").trim(), text);
  assert.ok(!r.out.includes("UNIQUE-IDEA-MARKER") && !r.err.includes("UNIQUE-IDEA-MARKER"), "idea text kept out of output");
});

test("SANDBOX-15 idea text with control characters is kept out of stdout and stderr", () => {
  const { root, base } = mk();
  const r = ok(nw(root, "esc-idea", ["--idea-file", ideaFile(base, "hello \x1b[2J\x07 world")]));
  // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
  assert.doesNotMatch(r.out + r.err, /[\x00-\x08\x0b-\x1f\x7f]/);
  assert.ok(!(r.out + r.err).includes("hello"));
});

test("SANDBOX-16 idea file of exactly 20 KB is accepted; one byte more exits 2 and creates nothing", () => {
  const { root, base } = mk();
  const f = path.join(base, "big.txt");
  fs.writeFileSync(f, "a".repeat(20 * 1024));
  ok(nw(root, "exact-size", ["--idea-file", f]));
  fs.writeFileSync(f, "a".repeat(20 * 1024 + 1));
  fail(nw(root, "one-over", ["--idea-file", f]), 2, /20|large|big|size/i);
  assert.equal(fs.existsSync(path.join(root, "ideas", "one-over")), false);
});

test("SANDBOX-17 a missing, directory or valueless --idea-file exits 2 and creates nothing", () => {
  const { root, base } = mk();
  fail(nw(root, "gone-file", ["--idea-file", path.join(base, "nope.txt")]), 2);
  fail(nw(root, "dir-file", ["--idea-file", base]), 2);
  fail(nw(root, "no-value", ["--idea-file"]), 2);
  for (const s of ["gone-file", "dir-file", "no-value"]) assert.equal(fs.existsSync(path.join(root, "ideas", s)), false, s);
});

test("SANDBOX-18 an existing folder is refused with exit 1 naming it; the first folder is untouched", () => {
  const { root, base } = mk();
  ok(nw(root, "same-slug", ["--idea-file", ideaFile(base, "first idea")]));
  const readme = path.join(root, "ideas", "same-slug", "README.md");
  const before = fs.readFileSync(readme, "utf8");
  fail(nw(root, "same-slug", ["--idea-file", ideaFile(base, "second idea")]), 1, /same-slug/);
  assert.equal(fs.readFileSync(readme, "utf8"), before);
});

test("SANDBOX-19 two new calls with different slugs make two independent folders", () => {
  const { root } = mk();
  ok(nw(root, "first-one"));
  ok(nw(root, "second-one"));
  assert.deepEqual(fs.readdirSync(path.join(root, "ideas")).sort(), ["first-one", "second-one"]);
  assert.match(fs.readFileSync(path.join(root, "ideas", "second-one", "STATUS.md"), "utf8"), /branch: idea\/second-one/);
});

test("SANDBOX-20 new writes only inside DIR/ideas/SLUG", () => {
  const { root, base, outside } = mk();
  const beforeOutside = snapshot(outside);
  const beforeRoot = snapshot(root);
  ok(nw(root, "contained"));
  assert.deepEqual(snapshot(outside), beforeOutside);
  assert.deepEqual(fs.readdirSync(base).sort(), ["outside", "sb"]);
  const added = snapshot(root).filter((p) => !beforeRoot.includes(p));
  assert.ok(added.every((p) => p === "ideas" || p.startsWith(path.join("ideas", "contained"))), `unexpected: ${added}`);
});

// ---- new: symlinks ----

test("SANDBOX-21 a symlinked DIR/ideas exits 1 and nothing is written through it", () => {
  const { root, outside } = mk();
  fs.symlinkSync(outside, path.join(root, "ideas"));
  fail(nw(root, "sneaky"), 1);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("SANDBOX-22 a slug folder that is already a symlink out of ideas/ exits 1 and the target is untouched", () => {
  const { root, outside } = mk();
  fs.mkdirSync(path.join(root, "ideas"));
  fs.symlinkSync(outside, path.join(root, "ideas", "linked"));
  fail(nw(root, "linked"), 1);
  assert.deepEqual(fs.readdirSync(outside), []);
});

// ---- privacy guard ----

test("SANDBOX-23 new refuses an idea with a secret-looking line: exit 1, names file and line number, never the value", () => {
  const { root, base } = mk();
  const f = ideaFile(base, `line one\nline two\napi_key = ${SECRET_VALUE}\n`);
  const r = nw(root, "leaky", ["--idea-file", f]);
  fail(r, 1);
  assert.match(r.err, /idea\.txt/);
  assert.match(r.err, /\b3\b/);
  assert.ok(!(r.out + r.err).includes(SECRET_VALUE), "secret value must not appear");
  assert.equal(fs.existsSync(path.join(root, "ideas", "leaky")), false, "no folder left behind");
});

test("SANDBOX-24 each secret keyword and separator is caught (api-key, api_key, secret, token, password; ':' and '=')", () => {
  const { root, base } = mk();
  const lines = [`API-KEY: ${SECRET_VALUE}`, `api_key=${SECRET_VALUE}`, `apikey = ${SECRET_VALUE}`, `Secret: ${SECRET_VALUE}`, `TOKEN=${SECRET_VALUE}`, `password : ${SECRET_VALUE}`, `my_password=${SECRET_VALUE}`];
  lines.forEach((line, i) => {
    const r = nw(root, `leak-${i}`, ["--idea-file", ideaFile(base, `ok\n${line}`)]);
    assert.equal(r.code, 1, `${line} should be refused, got ${r.code}`);
    assert.ok(!(r.out + r.err).includes(SECRET_VALUE));
    noStack(r);
  });
});

test("SANDBOX-25 a PEM private key header is caught on the right line, key body never printed", () => {
  const { root, base } = mk();
  const f = ideaFile(base, `intro\n-----BEGIN ${"RSA PRIVATE"} KEY-----\n${SECRET_VALUE}\n-----END ${"RSA PRIVATE"} KEY-----\n`);
  const r = nw(root, "pem-idea", ["--idea-file", f]);
  fail(r, 1);
  assert.match(r.err, /\b2\b/);
  assert.ok(!(r.out + r.err).includes(SECRET_VALUE));
  const r2 = nw(root, "pem-plain", ["--idea-file", ideaFile(base, "-----BEGIN " + "PRIVATE" + " KEY-----\nx\n")]);
  assert.equal(r2.code, 1);
});

test("SANDBOX-26 secret-guard boundary: a value of 7 characters is allowed, 8 is refused; a keyword with no value is allowed", () => {
  const { root, base } = mk();
  ok(nw(root, "short-val", ["--idea-file", ideaFile(base, "password: abcdefg")]));
  assert.equal(nw(root, "eight-val", ["--idea-file", ideaFile(base, "password: abcdefgh")]).code, 1);
  ok(nw(root, "no-val", ["--idea-file", ideaFile(base, "users reset their password and token from settings")]));
  ok(nw(root, "bare-key", ["--idea-file", ideaFile(base, "api_key:")]));
});

// ---- status ----

test("SANDBOX-27 status on an empty sandbox says none and exits 0", () => {
  const { root } = mk();
  const r = ok(run(["status", "--root", root]));
  assert.match(r.out, /none/i);
  const j = JSON.parse(ok(run(["status", "--root", root, "--json"])).out);
  assert.ok(Array.isArray(j.ideas ?? j), "json has a list of ideas");
  assert.equal((j.ideas ?? j).length, 0);
});

test("SANDBOX-28 status lists each idea with slug, status, created date and age in days", () => {
  const { root } = mk();
  ok(nw(root, "alpha-app"));
  fs.mkdirSync(path.join(root, "ideas", "old-one"));
  const d3 = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(root, "ideas", "old-one", "STATUS.md"), `status: building\ncreated: ${d3}\nbranch: idea/old-one\n`);
  const r = ok(run(["status", "--root", root]));
  assert.match(r.out, /alpha-app.*seeded/);
  assert.match(r.out, /old-one.*building/);
  const j = JSON.parse(ok(run(["status", "--root", root, "--json"])).out);
  const list = j.ideas ?? j;
  const old = list.find((i) => i.slug === "old-one");
  const fresh = list.find((i) => i.slug === "alpha-app");
  assert.equal(old.status, "building");
  assert.equal(old.created, d3);
  assert.equal(old.age_days, 3);
  assert.equal(fresh.age_days, 0);
});

test("SANDBOX-29 status tolerates a folder without STATUS.md (status unknown) and a garbled STATUS.md", () => {
  const { root } = mk();
  fs.mkdirSync(path.join(root, "ideas", "no-status"), { recursive: true });
  fs.mkdirSync(path.join(root, "ideas", "garbled"));
  fs.writeFileSync(path.join(root, "ideas", "garbled", "STATUS.md"), "\x00\x01 not a status file �");
  const r = ok(run(["status", "--root", root]));
  noStack(r);
  assert.match(r.out, /no-status.*unknown/);
  const list = JSON.parse(ok(run(["status", "--root", root, "--json"])).out);
  const l = list.ideas ?? list;
  assert.equal(l.find((i) => i.slug === "no-status").status, "unknown");
});

test("SANDBOX-30 status without the marker exits 1; on a missing DIR exits 1 or 2; both without a stack", () => {
  const { root, base } = mk({ marker: false });
  fail(run(["status", "--root", root]), 1, /init/);
  const r = run(["status", "--root", path.join(base, "nowhere")]);
  assert.ok([1, 2].includes(r.code));
  noStack(r);
});

test("SANDBOX-31 status ignores stray files in ideas/ and does not follow a symlinked folder out of the sandbox", () => {
  const { root, outside } = mk();
  fs.mkdirSync(path.join(root, "ideas"));
  fs.writeFileSync(path.join(root, "ideas", "stray.txt"), "x");
  fs.writeFileSync(path.join(outside, "STATUS.md"), "status: outside-secret-status\ncreated: 2026-01-01\n");
  fs.symlinkSync(outside, path.join(root, "ideas", "linked-out"));
  const r = ok(run(["status", "--root", root]));
  assert.ok(!r.out.includes("outside-secret-status"), "must not read through a symlink");
  assert.ok(!/stray\.txt/.test(r.out));
});

// ---- kill switch ----

test("SANDBOX-32 the kill switch DIR/.claude/agents.off stops new and graduate (exit 1) but not status", () => {
  const { root, base } = mk();
  ok(nw(root, "before-kill"));
  fs.mkdirSync(path.join(root, ".claude"));
  fs.writeFileSync(path.join(root, ".claude", "agents.off"), "");
  const before = snapshot(root);
  fail(nw(root, "after-kill"), 1, /off|kill|disabled|paused/i);
  fail(run(["graduate", "before-kill", "--root", root, "--to", path.join(base, "dest")]), 1, /off|kill|disabled|paused/i);
  assert.equal(fs.existsSync(path.join(base, "dest")), false);
  assert.deepEqual(snapshot(root), before);
  ok(run(["status", "--root", root]));
});

// ---- graduate ----

function seedIdea(root, slug = "grad-me") {
  ok(nw(root, slug));
  const dir = path.join(root, "ideas", slug);
  fs.writeFileSync(path.join(dir, "app.js"), "console.log('hi');\n");
  fs.mkdirSync(path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "src", "index.ts"), "export const a = 1;\n");
  return dir;
}

test("SANDBOX-33 graduate copies the folder, marks the COPY graduated, annotates the original, prints NEWDIR", () => {
  const { root, base } = mk();
  const src = seedIdea(root);
  const dest = path.join(base, "new-repo");
  const r = ok(run(["graduate", "grad-me", "--root", root, "--to", dest]));
  assert.ok(r.out.includes(dest));
  assert.equal(fs.readFileSync(path.join(dest, "app.js"), "utf8"), "console.log('hi');\n");
  assert.ok(fs.existsSync(path.join(dest, "src", "index.ts")));
  assert.match(fs.readFileSync(path.join(dest, "STATUS.md"), "utf8"), /^status: graduated$/m);
  assert.doesNotMatch(fs.readFileSync(path.join(dest, "STATUS.md"), "utf8"), /status: seeded/);
  const orig = fs.readFileSync(path.join(src, "STATUS.md"), "utf8");
  assert.match(orig, /^status: seeded$/m, "original status line left intact");
  assert.match(orig, /^graduated-to: new-repo$/m, "basename only, no path");
  assert.ok(!orig.includes(base));
  assert.ok(fs.existsSync(path.join(src, "app.js")), "sandbox folder left in place");
});

test("SANDBOX-34 graduate writes GRADUATED.md with gh repo create --private as text and never runs gh or git", () => {
  const { root, base } = mk();
  seedIdea(root);
  const dest = path.join(base, "new-repo");
  ok(run(["graduate", "grad-me", "--root", root, "--to", dest]));
  const g = fs.readFileSync(path.join(dest, "GRADUATED.md"), "utf8");
  assert.match(g, /gh repo create/);
  assert.match(g, /--private/);
  assert.doesNotMatch(g, /--public/);
  assert.match(g, /git (init|add|commit|push|remote)/);
  assert.equal(fs.existsSync(ghLog), false, "the fake gh must never have been called");
  assert.equal(fs.existsSync(path.join(dest, ".git")), false, "the tool does not run git init");
});

test("SANDBOX-35 graduate excludes node_modules (any depth), .git and .env* files", () => {
  const { root, base } = mk();
  const src = seedIdea(root);
  fs.mkdirSync(path.join(src, "node_modules", "dep"), { recursive: true });
  fs.writeFileSync(path.join(src, "node_modules", "dep", "i.js"), "x");
  fs.mkdirSync(path.join(src, "src", "node_modules"));
  fs.writeFileSync(path.join(src, "src", "node_modules", "n.js"), "x");
  fs.mkdirSync(path.join(src, ".git"));
  fs.writeFileSync(path.join(src, ".git", "config"), "x");
  fs.writeFileSync(path.join(src, ".env"), `TOKEN=${SECRET_VALUE}\n`);
  fs.writeFileSync(path.join(src, ".env.local"), `TOKEN=${SECRET_VALUE}\n`);
  fs.writeFileSync(path.join(src, ".envrc.example"), "x");
  fs.writeFileSync(path.join(src, "environment.md"), "kept: not an .env file\n");
  const dest = path.join(base, "out");
  ok(run(["graduate", "grad-me", "--root", root, "--to", dest]));
  const files = snapshot(dest);
  assert.ok(!files.some((f) => f.split(path.sep).includes("node_modules")), `node_modules copied: ${files}`);
  assert.ok(!files.some((f) => f.split(path.sep).includes(".git")), ".git copied");
  assert.ok(!files.some((f) => path.basename(f).startsWith(".env")), `.env* copied: ${files}`);
  assert.ok(files.includes("environment.md"), "a normal file starting with env is kept");
  assert.ok(files.includes("app.js"));
});

test("SANDBOX-36 graduate onto a non-empty dir exits 1 and changes nothing; an empty existing dir is accepted", () => {
  const { root, base } = mk();
  const src = seedIdea(root);
  const full = path.join(base, "full");
  fs.mkdirSync(full);
  fs.writeFileSync(path.join(full, "keep.txt"), "mine");
  const statusBefore = fs.readFileSync(path.join(src, "STATUS.md"), "utf8");
  fail(run(["graduate", "grad-me", "--root", root, "--to", full]), 1, /full|empty|exist/i);
  assert.deepEqual(fs.readdirSync(full), ["keep.txt"]);
  assert.equal(fs.readFileSync(path.join(src, "STATUS.md"), "utf8"), statusBefore, "sandbox STATUS not annotated on a refused graduate");
  const empty = path.join(base, "empty");
  fs.mkdirSync(empty);
  ok(run(["graduate", "grad-me", "--root", root, "--to", empty]));
  assert.ok(fs.existsSync(path.join(empty, "GRADUATED.md")));
});

test("SANDBOX-37 graduate onto an existing file (not a directory) exits 1 without a stack", () => {
  const { root, base } = mk();
  seedIdea(root);
  const f = path.join(base, "afile");
  fs.writeFileSync(f, "x");
  fail(run(["graduate", "grad-me", "--root", root, "--to", f]), 1);
  assert.equal(fs.readFileSync(f, "utf8"), "x");
});

test("SANDBOX-38 graduate of a missing slug exits 1 naming it; of an invalid slug exits 2; --to missing exits 2", () => {
  const { root, base } = mk();
  const dest = path.join(base, "d");
  fail(run(["graduate", "not-there", "--root", root, "--to", dest]), 1, /not-there/);
  assert.equal(fs.existsSync(dest), false);
  fail(run(["graduate", "../x", "--root", root, "--to", dest]), 2);
  seedIdea(root);
  fail(run(["graduate", "grad-me", "--root", root]), 2);
  fail(run(["graduate", "grad-me", "--root", root, "--to"]), 2);
});

test("SANDBOX-39 graduate without the marker exits 1", () => {
  const { root, base } = mk({ marker: false });
  fs.mkdirSync(path.join(root, "ideas", "grad-me"), { recursive: true });
  fail(run(["graduate", "grad-me", "--root", root, "--to", path.join(base, "d")]), 1, /init/);
  assert.equal(fs.existsSync(path.join(base, "d")), false);
});

test("SANDBOX-40 graduate never copies a symlink (file or directory) and lists each skipped one", () => {
  const { root, base, outside } = mk();
  const src = seedIdea(root);
  fs.writeFileSync(path.join(outside, "target.txt"), "outside contents");
  fs.symlinkSync(path.join(outside, "target.txt"), path.join(src, "link-to-file"));
  fs.symlinkSync(outside, path.join(src, "link-to-dir"));
  const dest = path.join(base, "out");
  const r = ok(run(["graduate", "grad-me", "--root", root, "--to", dest]));
  assert.equal(fs.existsSync(path.join(dest, "link-to-file")), false);
  assert.equal(fs.existsSync(path.join(dest, "link-to-dir")), false);
  assert.ok(!snapshot(dest).some((f) => f.includes("target.txt")), "symlink target not copied");
  assert.match(r.out + r.err, /link-to-file/);
  assert.match(r.out + r.err, /link-to-dir/);
});

test("SANDBOX-41 graduate skips a file over 5 MB and lists it; a file of exactly 5 MB is copied", () => {
  const { root, base } = mk();
  const src = seedIdea(root);
  const MB5 = 5 * 1024 * 1024;
  fs.writeFileSync(path.join(src, "exact.bin"), Buffer.alloc(MB5, 1));
  fs.writeFileSync(path.join(src, "toobig.bin"), Buffer.alloc(MB5 + 1, 1));
  const dest = path.join(base, "out");
  const r = ok(run(["graduate", "grad-me", "--root", root, "--to", dest]));
  assert.ok(fs.existsSync(path.join(dest, "exact.bin")), "exactly 5 MB is copied");
  assert.equal(fs.existsSync(path.join(dest, "toobig.bin")), false);
  assert.match(r.out + r.err, /toobig\.bin/);
});

test("SANDBOX-42 graduate refuses when a copied text file has a secret: exit 1, file and line named, value never shown, nothing copied", () => {
  const { root, base } = mk();
  const src = seedIdea(root);
  fs.writeFileSync(path.join(src, "src", "config.ts"), `// config\nexport const x = 1;\nconst secret = "${SECRET_VALUE}";\n`);
  const dest = path.join(base, "out");
  const statusBefore = fs.readFileSync(path.join(src, "STATUS.md"), "utf8");
  const r = run(["graduate", "grad-me", "--root", root, "--to", dest]);
  fail(r, 1);
  assert.match(r.err, /config\.ts/);
  assert.match(r.err, /\b3\b/);
  assert.ok(!(r.out + r.err).includes(SECRET_VALUE));
  assert.ok(!fs.existsSync(dest) || fs.readdirSync(dest).length === 0, "no partial copy left behind");
  assert.equal(fs.readFileSync(path.join(src, "STATUS.md"), "utf8"), statusBefore);
});

test("SANDBOX-43 graduate does not scan excluded files: a secret in .env or node_modules does not block it", () => {
  const { root, base } = mk();
  const src = seedIdea(root);
  fs.writeFileSync(path.join(src, ".env"), `API_KEY=${SECRET_VALUE}\n`);
  fs.mkdirSync(path.join(src, "node_modules"));
  fs.writeFileSync(path.join(src, "node_modules", "x.js"), `const token = "${SECRET_VALUE}";\n`);
  ok(run(["graduate", "grad-me", "--root", root, "--to", path.join(base, "out")]));
});

test("SANDBOX-44 graduate writes nothing outside NEWDIR and the sandbox STATUS.md", () => {
  const { root, base, outside } = mk();
  const src = seedIdea(root);
  const beforeOutside = snapshot(outside);
  const beforeRoot = snapshot(root);
  const dest = path.join(base, "out");
  ok(run(["graduate", "grad-me", "--root", root, "--to", dest]));
  assert.deepEqual(snapshot(outside), beforeOutside);
  assert.deepEqual(snapshot(root), beforeRoot, "sandbox gains no files");
  assert.deepEqual(fs.readdirSync(base).sort(), ["out", "outside", "sb"]);
  assert.ok(fs.existsSync(src));
});

test("SANDBOX-45 graduate with NEWDIR nested under a missing parent exits 1 or 2 without a stack and leaves no dir behind", () => {
  const { root, base } = mk();
  seedIdea(root);
  const dest = path.join(base, "missing-parent", "out");
  const r = run(["graduate", "grad-me", "--root", root, "--to", dest]);
  if (r.code === 0) {
    assert.ok(fs.existsSync(path.join(dest, "GRADUATED.md")), "if parents are created the copy must be complete");
  } else {
    assert.ok([1, 2].includes(r.code));
    noStack(r);
    assert.equal(fs.existsSync(dest), false);
  }
});

test("SANDBOX-46 graduate into the sandbox itself (NEWDIR inside DIR) is refused with exit 1", () => {
  const { root } = mk();
  seedIdea(root);
  fail(run(["graduate", "grad-me", "--root", root, "--to", path.join(root, "ideas", "grad-me", "copy")]), 1);
  fail(run(["graduate", "grad-me", "--root", root, "--to", path.join(root, "elsewhere")]), 1);
});

test("SANDBOX-47 the tool never calls the network or gh across a full init, new, status, graduate flow", () => {
  const { base } = mk();
  const root = path.join(base, "flow");
  fs.mkdirSync(root);
  ok(run(["init", "--root", root, "--private-confirmed"]));
  ok(nw(root, "flow-idea"));
  ok(run(["status", "--root", root]));
  ok(run(["graduate", "flow-idea", "--root", root, "--to", path.join(base, "flow-out")]));
  assert.equal(fs.existsSync(ghLog), false);
  const src = fs.readFileSync(TOOL, "utf8");
  assert.doesNotMatch(src, /from ["'](node:)?(https?|net|dgram|tls)["']|\bfetch\(/, "no network modules");
  assert.doesNotMatch(src, /child_process/, "no child_process in the tool");
});

// ---- post-build review (QA-R3, QA-R4, QA-R5 and extra edges), SANDBOX-48.. ----
// Tokens are built from pieces so no scanner mistakes this file for a leaked secret.
const TOKENS = {
  "GitHub ghp_": "gh" + "p_" + "a1B2".repeat(9),
  "GitHub fine-grained": "github" + "_pat_" + "a1B2c3D4".repeat(4),
  "OpenAI-style sk-": "sk" + "-" + "proj" + "a1B2c3D4".repeat(3),
  "AWS AKIA": "AK" + "IA" + "IOSFODNN7EXAMPLE",
  "JWT": "eyJhbGciOiJIUzI1NiJ9" + "." + "eyJzdWIiOiIxMjM0NTY3ODkwIn0" + "." + "dBjftJeZ4CVPmB92K27uhbUJU1p1r",
  "PEM header, no keyword": "-----BEGIN " + "RSA PRIVATE KEY" + "-----",
  "PGP private key block": "-----BEGIN " + "PGP PRIVATE KEY BLOCK" + "-----",
  "Slack xoxb-": "xo" + "xb-" + "1234567890-abcdefghij",
};
const MORE_TOKENS = {
  "AWS temporary ASIA": "AS" + "IA" + "IOSFODNN7EXAMPLE",
  "Stripe sk_live_": "sk" + "_live_" + "a1B2c3D4e5F6g7H8",
  "npm token": "np" + "m_" + "a1B2".repeat(9),
  "Google AIza": "AI" + "za" + "Sy" + "a1B2c3D4e5".repeat(3) + "xxx",
};
const lineFile = (tok, sep = "\r\n") => ["# my idea", "a plain line", `pasted ${tok} here`, "last line"].join(sep);

for (const [name, tok] of Object.entries({ ...TOKENS, ...MORE_TOKENS })) {
  test(`SANDBOX-48 QA-R3 bare ${name} in the idea file: exit 1, file and line 3 named, value never shown, no folder made`, () => {
    const { root, base } = mk();
    const r = nw(root, "tok-idea", ["--idea-file", ideaFile(base, lineFile(tok))]);
    fail(r, 1, /idea\.txt/);
    assert.match(r.err, /\b3\b/);
    assert.ok(!(r.out + r.err).includes(tok), "the token must not be echoed");
    assert.equal(fs.existsSync(path.join(root, "ideas", "tok-idea")), false);
  });

  test(`SANDBOX-49 QA-R3 bare ${name} in a file at graduate: exit 1, nothing copied, original untouched`, () => {
    const { root, base } = mk();
    const src = seedIdea(root);
    fs.writeFileSync(path.join(src, "src", "notes.txt"), lineFile(tok, "\n"));
    const before = fs.readFileSync(path.join(src, "STATUS.md"), "utf8");
    const dest = path.join(base, "out");
    const r = run(["graduate", "grad-me", "--root", root, "--to", dest]);
    fail(r, 1, /notes\.txt/);
    assert.match(r.err, /\b3\b/);
    assert.ok(!(r.out + r.err).includes(tok));
    assert.ok(!fs.existsSync(dest) || fs.readdirSync(dest).length === 0, "no partial copy");
    assert.equal(fs.readFileSync(path.join(src, "STATUS.md"), "utf8"), before);
  });
}

test("SANDBOX-50 QA-R3 a token glued to a word character or underscore is still caught", () => {
  const { root, base } = mk();
  for (const text of [`my_${TOKENS["GitHub ghp_"]}`, `Q${TOKENS["AWS AKIA"]}`, `TOKEN_${TOKENS["OpenAI-style sk-"]}`]) {
    const r = nw(root, "glued", ["--idea-file", ideaFile(base, text + "\n")]);
    fail(r, 1);
    assert.ok(!(r.out + r.err).includes(text));
  }
});

test("SANDBOX-51 QA-R3 near-misses are allowed: short or ordinary strings that only resemble tokens", () => {
  const { root, base } = mk();
  const text = ["sk-short", "ghp_tooshort", "AK" + "IA" + "SHORT", "the task-force and risk-assessment plan", "eyJ.a.b", "token: abc", "-----BEGIN CERTIFICATE-----"].join("\n") + "\n";
  ok(nw(root, "near-miss", ["--idea-file", ideaFile(base, text)]));
});

test("SANDBOX-52 QA-R3 a token next to invalid UTF-8 bytes (no NUL) is still caught", () => {
  const { root, base } = mk();
  const p = path.join(base, "idea.txt");
  fs.writeFileSync(p, Buffer.concat([Buffer.from([0xff, 0xfe, 0x20]), Buffer.from(TOKENS["GitHub ghp_"] + "\n")]));
  fail(nw(root, "bad-utf8", ["--idea-file", p]), 1);
});

test("SANDBOX-53 QA-R4 a binary file holding a token never reaches NEWDIR: refused, or skipped and listed", () => {
  const { root, base } = mk();
  const src = seedIdea(root);
  const tok = TOKENS["GitHub ghp_"];
  fs.writeFileSync(path.join(src, "blob.bin"), Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.alloc(9000, 7), Buffer.from(tok), Buffer.from([0, 0])]));
  const dest = path.join(base, "out");
  const r = run(["graduate", "grad-me", "--root", root, "--to", dest]);
  assert.ok(!(r.out + r.err).includes(tok), "token never printed");
  noStack(r);
  if (r.code === 0) {
    assert.match(r.out, /blob\.bin/, "a skipped binary must be listed");
    assert.equal(fs.existsSync(path.join(dest, "blob.bin")), false, "an unscanned binary must not be copied");
  } else {
    assert.equal(r.code, 1);
    assert.ok(!fs.existsSync(dest) || fs.readdirSync(dest).length === 0, "no partial copy");
  }
});

test("SANDBOX-54 QA-R4 a clean binary file is never silently dropped: copied byte for byte, or listed as skipped", () => {
  const { root, base } = mk();
  const src = seedIdea(root);
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 1, 2, 3]);
  fs.writeFileSync(path.join(src, "pic.png"), bytes);
  const dest = path.join(base, "out");
  const r = ok(run(["graduate", "grad-me", "--root", root, "--to", dest]));
  const copied = fs.existsSync(path.join(dest, "pic.png"));
  if (copied) assert.deepEqual(fs.readFileSync(path.join(dest, "pic.png")), bytes);
  else assert.match(r.out, /pic\.png/);
});

test("SANDBOX-55 QA-R5 status --json is exactly {ideas:[{slug,status,created,age_days}]} and nothing else on stdout or stderr", () => {
  const { root } = mk();
  ok(nw(root, "alpha-app"));
  fs.mkdirSync(path.join(root, "ideas", "no-date"));
  const r = ok(run(["status", "--root", root, "--json"]));
  assert.equal(r.err, "");
  const j = JSON.parse(r.out);
  assert.deepEqual(Object.keys(j), ["ideas"]);
  assert.ok(Array.isArray(j.ideas));
  assert.deepEqual(j.ideas.map((i) => i.slug), ["alpha-app", "no-date"], "sorted by slug");
  for (const i of j.ideas) {
    assert.deepEqual(Object.keys(i).sort(), ["age_days", "created", "slug", "status"]);
    assert.equal(typeof i.slug, "string");
    assert.equal(typeof i.status, "string");
    assert.ok(i.created === null || /^\d{4}-\d{2}-\d{2}$/.test(i.created));
    assert.ok(i.age_days === null || Number.isInteger(i.age_days));
  }
  assert.equal(j.ideas[0].created, today());
  assert.equal(j.ideas[0].age_days, 0);
  assert.equal(j.ideas[1].status, "unknown");
  assert.equal(j.ideas[1].created, null);
  assert.equal(j.ideas[1].age_days, null);
});

test("SANDBOX-56 QA-R5 status date edges: a future date or an impossible date never gives a negative age", () => {
  const { root } = mk();
  const mkIdea = (slug, created) => {
    fs.mkdirSync(path.join(root, "ideas", slug), { recursive: true });
    fs.writeFileSync(path.join(root, "ideas", slug, "STATUS.md"), `status: seeded\ncreated: ${created}\n`);
  };
  mkIdea("future-one", new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10));
  mkIdea("feb-thirty", "2026-02-30");
  mkIdea("zero-date", "0000-00-00");
  mkIdea("year-one", "2026-12-01");
  const j = JSON.parse(ok(run(["status", "--root", root, "--json"])).out).ideas;
  for (const i of j) assert.ok(i.age_days === null || i.age_days >= 0, `${i.slug} age ${i.age_days}`);
  assert.equal(j.find((i) => i.slug === "feb-thirty").age_days, null);
  assert.equal(j.find((i) => i.slug === "zero-date").age_days, null);
});

test("SANDBOX-57 slug edges: trailing newline or space, leading dot, Windows device names and bare digits", () => {
  const { root } = mk();
  for (const bad of ["abc\n", "abc ", " abc", ".abc", "-abc", "abc-", "prn", "com1", "lpt1", "clock", "idea/x"]) {
    const r = nw(root, bad);
    if (bad === "clock") { ok(r); continue; }
    fail(r, 2);
  }
  ok(nw(root, "123"));
  ok(nw(root, "a-1-b-2"));
});

test("SANDBOX-58 an extra positional argument (for example unquoted idea text) exits 2 and creates nothing", () => {
  const { root, base } = mk();
  fail(run(["new", "good-name", "oops", "--root", root]), 2);
  assert.equal(fs.existsSync(path.join(root, "ideas", "good-name")), false);
  ok(nw(root, "good-name"));
  fail(run(["graduate", "good-name", "oops", "--root", root, "--to", path.join(base, "o")]), 2);
  assert.equal(fs.existsSync(path.join(base, "o")), false);
});

test("SANDBOX-59 kill switch: a dangling symlink, a directory or a non-empty file named agents.off all count as on", () => {
  for (const kind of ["dangling", "dir", "content"]) {
    const { root, base } = mk();
    ok(nw(root, "seed-idea"));
    fs.mkdirSync(path.join(root, ".claude"));
    const k = path.join(root, ".claude", "agents.off");
    if (kind === "dangling") fs.symlinkSync(path.join(base, "nowhere"), k);
    else if (kind === "dir") fs.mkdirSync(k);
    else fs.writeFileSync(k, "off\n");
    fail(nw(root, "blocked-one"), 1, /off|kill|disabled|paused/i);
    fail(run(["graduate", "seed-idea", "--root", root, "--to", path.join(base, "d")]), 1, /off|kill|disabled|paused/i);
    assert.equal(fs.existsSync(path.join(root, "ideas", "blocked-one")), false, kind);
    assert.equal(fs.existsSync(path.join(base, "d")), false, kind);
  }
});

test("SANDBOX-60 kill switch wins over a bad idea file and over a missing folder: still exit 1 and no write", () => {
  const { root, base } = mk();
  fs.mkdirSync(path.join(root, ".claude"));
  fs.writeFileSync(path.join(root, ".claude", "agents.off"), "");
  const before = snapshot(root);
  fail(nw(root, "blocked-one", ["--idea-file", ideaFile(base, "ok\n")]), 1);
  assert.deepEqual(snapshot(root), before);
});

test("SANDBOX-61 path traversal: NEWDIR reaching the sandbox through a symlinked parent or through .. is refused and writes nothing inside", () => {
  const { root, base } = mk();
  seedIdea(root);
  const before = snapshot(root);
  fs.symlinkSync(root, path.join(base, "alias"));
  fail(run(["graduate", "grad-me", "--root", root, "--to", path.join(base, "alias", "ideas", "copy")]), 1);
  fail(run(["graduate", "grad-me", "--root", root, "--to", path.join(base, "alias", "elsewhere")]), 1);
  fail(run(["graduate", "grad-me", "--root", root, "--to", path.join(base, "outside", "..", "sb", "dotdot")]), 1);
  assert.deepEqual(snapshot(root), before, "sandbox unchanged");
});

test("SANDBOX-62 path traversal: a STATUS.md that is a symlink in the idea folder is never written through at graduate", () => {
  const { root, base, outside } = mk();
  const src = seedIdea(root);
  const target = path.join(outside, "victim.txt");
  fs.writeFileSync(target, "victim\n");
  fs.rmSync(path.join(src, "STATUS.md"));
  fs.symlinkSync(target, path.join(src, "STATUS.md"));
  const r = run(["graduate", "grad-me", "--root", root, "--to", path.join(base, "out")]);
  noStack(r);
  assert.equal(fs.readFileSync(target, "utf8"), "victim\n", "the file outside the sandbox must be untouched");
});

test("SANDBOX-63 path traversal: a symlinked --idea-file is refused and its target text is not copied", () => {
  const { root, base, outside } = mk();
  const target = path.join(outside, "private.txt");
  fs.writeFileSync(target, "private words\n");
  const link = path.join(base, "link.txt");
  fs.symlinkSync(target, link);
  fail(nw(root, "linked-idea", ["--idea-file", link]), 2);
  assert.equal(fs.existsSync(path.join(root, "ideas", "linked-idea")), false);
});

test("SANDBOX-64 graduate excludes a .env or .env.* DIRECTORY (a Python venv, an env folder) as well as .env files", () => {
  const { root, base } = mk();
  const src = seedIdea(root);
  for (const d of [".env", ".env.local.d"]) {
    fs.mkdirSync(path.join(src, d));
    fs.writeFileSync(path.join(src, d, "keep-out.txt"), "private words\n");
  }
  const dest = path.join(base, "out");
  ok(run(["graduate", "grad-me", "--root", root, "--to", dest]));
  assert.equal(fs.existsSync(path.join(dest, ".env")), false);
  assert.equal(fs.existsSync(path.join(dest, ".env.local.d")), false);
  assert.ok(fs.existsSync(path.join(dest, "app.js")));
});
