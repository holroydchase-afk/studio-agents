// DRV-51..54 and PS-R4 for tools/mvp-driver.mjs: the commit contract the host can rely on (DRV-PR4b-4, step M1.4.4,
// docs/product/SPEC-MVP-DRIVER.md section 13.3 PS-R4 and the criteria at DRV-51 to DRV-54; docs/reviews/2026-12-03-privacy-security-mvp-driver.md
// PS-R4). Offline, no key, no network. Every fake secret is built at run time from parts (here and inside the generated tests).
// Run: node --test tests/mvp-driver-commit.test.mjs
//
// REAL EXEC: every child that runs generated code uses the real `defaultExec` of tools/mvp-driver.mjs (only `npm`, `npx` and `mvp-gates` are
// answered by a thin wrapper, as in tests/mvp-driver-scan.test.mjs). The files come from a REAL generated test (test/app.test.mjs run by
// `pipeline-run prove`), exactly as the PS-R2 reproductions do. The git work is REAL git (a temp repo, `git add --pathspec-from-file`).
// The confined test uses the prefix and the never-skip rule of tests/mvp-driver-confine.test.mjs (sudo -n unshare ... setpriv, uid 65534; it
// FAILS, never skips, without them; MVP_CONFINE_ALLOW_LOCAL_SKIP=1 off CI skips with a loud warning). Yama: that test reads no other process's
// environ, mem or fd, so tests/fixtures/yama-expect.mjs's control rule has nothing to relax here; it reads one file the code user could open
// (the repo config), and its positive control (a config with no credential IS readable by the child) keeps the "unreadable" result honest.
//
// PINNED API (the spec names the flag, the command and the stop reason; the rest is pinned here, see the run log):
//   CLI  mvp-driver.mjs run SLUG ... --commit-list FILE
//     FILE (and FILE.sha256 beside it) is written ONLY at the very end, after the last scan, and only for exit 0. FILE holds the final `commit`
//     paths: relative to --root, "/"-separated ("ideas/SLUG/..."), one per line, each line ended by "\n", no blank line, SORTED with the plain
//     default string sort of the whole path (code-unit order, NOT a folder-by-folder walk: "ideas/s/app.txt" sorts before "ideas/s/app/x").
//     FILE.sha256 has one line per listed path in the same order: `<64 hex sha256 of the file's bytes>` + two spaces + `<path>`, so
//     `cd ROOT && sha256sum -c FILE.sha256` verifies it (sha256sum -c format).
//     FILE must be OUTSIDE ideas/SLUG, by realpath (a symlinked alias, a ".." path and a symlinked parent count as inside): inside = exit 2, one
//     line naming --commit-list, before any request, any child or any write, and nothing at that path is created, changed or deleted.
//     A sibling folder that only shares the name prefix (ideas/SLUG-2/) is OUTSIDE.
//     On ANY non-zero exit (1 or 2, before or after the run started, except the "inside" refusal above) FILE and FILE.sha256 do not exist or are
//     empty; a stale pair from an earlier run is removed, so a host can never commit an old list. (--commit-list with no value: exit 2.)
//     Paths NEVER listed: anything with a node_modules or dist part, anything under ideas/SLUG/run/, *.tmp, *.lock, *.pid files.
//   CLI  mvp-driver.mjs verify-list FILE --root DIR
//     exit 0 = every listed path is a regular file (not a link) under DIR whose sha256 equals its FILE.sha256 line, the list and the .sha256 name
//     the same paths in the same order, and no path breaks the path rules below. exit 1 = anything else (list or .sha256 missing or unreadable,
//     a file edited, deleted or swapped for a symlink after the list, a path outside DIR, absolute or with a bad name, a path in one file and
//     not in the other). exit 2 = usage (no FILE, no --root, an unknown flag). ONE line on stdout (0) or stderr (1, 2), never file contents.
//   runDriver / CLI: the stop reason "bad-path-name" (new): any path under ideas/SLUG that would be listed (so not under node_modules/, dist/,
//     run/) and fails badPathName(); stopped true, commit [], the scan found it BEFORE the next model request, CLI exit 1 (like secret-in-output),
//     and no commit list. A bad name under node_modules/ or dist/ is NOT a stop (they are never listed).
//   tools/mvp-driver.mjs export  badPathName(rel) -> boolean   rel is a "/"-separated relative path. true (bad) when: not a non-empty string;
//     any character outside [A-Za-z0-9._()[]@+~/-] (widened from [A-Za-z0-9._/-] by decision 20, QA-R3: real Expo names; the host runs git with
//     literal pathspecs, GIT_LITERAL_PATHSPECS=1, so ( ) [ ] are never a glob); an empty component (a//b, a leading or trailing "/"); a component that is "." or ".."; a component
//     that starts with ":" or "-" (so a git pathspec magic word or an option can never be a path). Every other path is fine.
//     QA-R extension (the spec is silent; the two tests labeled "QA-R" pin it): a component that is ".git" is bad too, in a run (a nested repo
//     makes git add record a gitlink or fail) and in verify-list. It is NOT in the badPathName table below, so an engineer who prefers to
//     refuse it elsewhere (the scan, the verifier) only has to keep those two tests green.
//   ideas/SLUG/.gitignore after a run holds the lines node_modules/, dist/, run/ (in that order, one per line) after any earlier lines.
//   Confined children and the repo token (PS-R4): with the real confine prefix, a generated test that reads <root>/.git/config must not obtain a
//   token the host's checkout left there. Either the driver refuses the run before request 1 (reject, exitCode 1, a one-line message that names the
//   git credential or .git/config, 0 requests, nothing written) OR it closes the file to the code user (and then the child's read fails with
//   EACCES or ENOENT). Never both open and unrefused.
//   tests/fixtures/host-rules.mjs hostRuleViolations(text) is the DRV-54 checker (a fixture, so DRV-PR6 imports it). Host commit rule (decision 19,
//     QA-R1): after `git add --pathspec-from-file` the staged set must be a SUBSET of the list and every listed file must be staged or already
//     tracked and unchanged (`git ls-files --error-unmatch`), not equal to it; the host also sets GIT_LITERAL_PATHSPECS=1 (decision 20).
//
// Which tests are red for which reason, and which already pass, is in the run log.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, lstatSync, rmSync, cpSync, symlinkSync, copyFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createHash } from "node:crypto";
import { rig, KEY, KEY_ENV, driverModule, gatesJson, snapshot, tool, sandbox, addIdea, IDEA, stagesFile } from "./fixtures/mvp-driver-kit.mjs";
import { hostRuleViolations, GOOD_HOST } from "./fixtures/host-rules.mjs";

const CODE_UID = Number(process.env.MVP_CODE_UID ?? 65534);
const CODE_GID = Number(process.env.MVP_CODE_GID ?? 65534);
const REAL_PREFIX = ["sudo", "-n", "unshare", "--pid", "--fork", "--kill-child", "--mount-proc", "setpriv", `--reuid=${CODE_UID}`, `--regid=${CODE_GID}`, "--clear-groups", "--no-new-privs", "--"];

const realFetch = globalThis.fetch;
const fetchCalls = [];
globalThis.fetch = (...a) => { fetchCalls.push(a[0]); throw new Error("network is off in tests"); };
const roots = [];
const work = mkdtempSync(join(tmpdir(), "drv-commit-"));
after(() => { globalThis.fetch = realFetch; for (const d of [...roots, work]) rmSync(d, { recursive: true, force: true }); });

// ---------- confinement preflight (a missing code user is a FAILURE, not a skip) ----------
const preflight = (() => {
  let memo = null;
  return () => {
    if (memo) return memo;
    const r = spawnSync(REAL_PREFIX[0], [...REAL_PREFIX.slice(1), "id", "-u"], { encoding: "utf8", timeout: 30000, env: { PATH: process.env.PATH } });
    const uid = (r.stdout || "").trim();
    memo = { ok: r.status === 0 && uid === String(CODE_UID), why: `exit ${r.status}, uid "${uid}", stderr: ${(r.stderr || "").trim().slice(0, 200)}` };
    return memo;
  };
})();
const mayLocallySkip = () => process.env.MVP_CONFINE_ALLOW_LOCAL_SKIP === "1" && !process.env.CI && process.env.GITHUB_ACTIONS === undefined;
function needConfinement(t) {
  const p = preflight();
  if (p.ok) return true;
  const msg = `the confinement prefix cannot run here (${p.why}). The host needs passwordless sudo, unshare, setpriv and a code user (uid ${CODE_UID})`;
  if (mayLocallySkip()) { process.stderr.write(`\n!!! SKIPPING THE CONFINED TESTS LOCALLY (MVP_CONFINE_ALLOW_LOCAL_SKIP=1): ${msg}\n`); t.skip(msg); return false; }
  assert.fail(msg);
  return false;
}

// ---------- helpers ----------
const ideaOf = (r) => join(r.root, "ideas", r.slug);
const w = (path, content) => ({ name: "write_file", arguments: { path, content } });
const testTurns = (src) => [{ tool_calls: [w("test/app.test.mjs", src)] }, { content: "Wrote the failing test." }];
const valExpr = (s) => { const a = Math.floor(s.length / 3); const b = Math.floor((2 * s.length) / 3); return `[${[s.slice(0, a), s.slice(a, b), s.slice(b)].map((x) => JSON.stringify(x)).join(", ")}].join("")`; };
// The generated test: BODY runs first (red and green), then it wants app/index.html, which the build stage writes.
const generated = (body, vals = {}) => [
  'import { test } from "node:test";', 'import assert from "node:assert/strict";', 'import * as fs from "node:fs";',
  `const K = ${valExpr(KEY)};`, `const V = { ${Object.entries(vals).map(([k, v]) => `${JSON.stringify(k)}: ${valExpr(v)}`).join(", ")} };`,
  'const put = (p, d) => { const i = p.lastIndexOf("/"); if (i > 0) fs.mkdirSync(p.slice(0, i), { recursive: true }); fs.writeFileSync(p, d); };',
  `test("EX-1 writes files, then wants the app", () => {\n${body}\nassert.ok(fs.existsSync("app/index.html"), "red until the app exists");\n});`, "",
].join("\n");

// Everything really runs, except npm, npx and mvp-gates (they need the network or a real Expo app).
function makeExec() {
  const ok = { status: 0, stdout: "", stderr: "" };
  return async (c) => {
    if (c.file === "npx" || c.file === "npm") return ok;
    if ((c.args ?? []).some((a) => /mvp-gates\.mjs$/.test(String(a)))) {
      const i = c.args.indexOf("--out");
      if (i >= 0) writeFileSync(c.args[i + 1], gatesJson());
      return { status: 0, stdout: gatesJson(), stderr: "" };
    }
    return driverModule.defaultExec(c);
  };
}
// main() in this process with the fake transport; the one-line outcome on stdout and the refusal line on stderr are captured, every other
// write (the test reporter's) is passed through untouched.
async function cli(args, deps) {
  const err = []; const out = [];
  const e0 = process.stderr.write.bind(process.stderr); const o0 = process.stdout.write.bind(process.stdout);
  process.stderr.write = (s) => { err.push(String(s)); return true; };
  process.stdout.write = (s, ...rest) => (typeof s === "string" && /^(complete|partial|failed|stopped)\b[^\n]*\n$/.test(s) ? (out.push(s), true) : o0(s, ...rest));
  try { const code = await driverModule.main(args, deps); return { code, err: err.join(""), out: out.join("") }; } finally { process.stderr.write = e0; process.stdout.write = o0; }
}
let seq = 0;
const listPath = () => join(work, `commit-${++seq}.txt`);
// One driver run through the CLI path (main) with a generated test. Returns { r, code, err, out, file }.
async function cliRun(body, { file = listPath(), scripts = {}, extraArgs = [], setup, env = {}, vals = {} } = {}) {
  const r = rig({ scripts: { "tests-pre": testTurns(generated(body, vals)), ...scripts } });
  roots.push(r.root);
  if (setup) setup(r);
  const res = await cli(["run", r.slug, "--root", r.root, "--stages", r.stages, "--commit-list", file, ...extraArgs], {
    exec: makeExec(), transport: r.transport, now: r.now, env: { ...r.env, ...vals, ...env }, buildTarget: { web: async () => ({ artifact: "" }) },
  });
  return { r, ...res, file };
}
const oneLine = (s) => s.trim().split("\n").length === 1 && s.trim().length > 0;
const absentOrEmpty = (f) => !existsSync(f) || readFileSync(f, "utf8").trim() === "";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const linesOf = (f) => { const t = readFileSync(f, "utf8"); return t === "" ? [] : t.replace(/\n$/, "").split("\n"); };

// The same set, worked out from the disk with a walker that shares no code with the driver.
function expectedList(root, slug) {
  const out = [];
  const walk = (dir, rel) => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n); const st = lstatSync(p);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) { if ((rel === "" && n === "run") || n === "node_modules" || n === "dist") continue; walk(p, `${rel}${n}/`); } else if (st.isFile() && !/\.(tmp|lock|pid)$/.test(n)) out.push(`ideas/${slug}/${rel}${n}`);
    }
  };
  walk(join(root, "ideas", slug), "");
  return out.sort();
}

// One shared happy run (files in node_modules/, dist/ and run/, temp and lock files, names that sort differently flat and by folder), then
// every scenario works on a COPY of it, so the real run is paid once.
const BASE_BODY = [
  'put("app/src/main.js", "export {}\\n"); put("app/B.js", "1"); put("app/a.js", "2"); put("app.txt", "top\\n");',
  'put("app/node_modules/x/leak.txt", "n"); put("app/node_modules/@sc/-rf/a b.js", "n"); put("app/dist/index.js", "d"); put("app/dist/a b", "d");',
  'put("app/x.tmp", "t"); put("app/y.lock", "l"); put("app/z.pid", "1");',
].join("\n");
let baseP;
const base = () => (baseP ??= (async () => {
  const out = await cliRun(BASE_BODY);
  return out;
})());
function clone(b) {
  assert.equal(b.code, 0, `the shared happy run must exit 0 (--commit-list is not built yet?): exit ${b.code}: ${b.err}`);
  assert.ok(existsSync(b.file) && existsSync(`${b.file}.sha256`), "the shared happy run wrote FILE and FILE.sha256");
  const d = mkdtempSync(join(work, "clone-"));
  const root = join(d, "root");
  cpSync(b.r.root, root, { recursive: true });
  const list = join(d, "commit.txt");
  copyFileSync(b.file, list);
  copyFileSync(`${b.file}.sha256`, `${list}.sha256`);
  return { d, root, list, slug: b.r.slug, idea: join(root, "ideas", b.r.slug) };
}
const verify = (c, extra = []) => {
  const x = spawnSync(process.execPath, [tool("mvp-driver.mjs"), "verify-list", ...(extra.length ? extra : [c.list, "--root", c.root])], { encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH } });
  return { code: x.status, out: x.stdout || "", err: x.stderr || "" };
};

// ---------- DRV-51 the list ----------
test("DRV-51 a happy run with files in node_modules/ and dist/ and --commit-list FILE exits 0 and FILE holds exactly the commit paths, one per line, sorted (flat default sort), never node_modules, dist, run, temp or lock files", async () => {
  const b = await base();
  assert.equal(b.code, 0, `the CLI exits 0 on a clean run: ${b.err}`);
  assert.ok(existsSync(b.file), "FILE exists after exit 0");
  const text = readFileSync(b.file, "utf8");
  assert.ok(text.endsWith("\n") && !text.includes("\r") && !text.includes("\n\n"), "every line ended by \\n, no blank line, no CR");
  const lines = linesOf(b.file);
  assert.deepEqual(lines, expectedList(b.r.root, b.r.slug), "exactly the regular files of ideas/SLUG minus run/, node_modules/, dist/, *.tmp, *.lock, *.pid (worked out independently from disk)");
  assert.deepEqual(lines, [...lines].sort(), "sorted with the default string sort of the whole path");
  const s = (n) => `ideas/${b.r.slug}/${n}`;
  assert.ok(lines.indexOf(s("app.txt")) >= 0 && lines.indexOf(s("app/index.html")) >= 0, "premise: the names that sort differently flat and folder by folder are both listed");
  assert.ok(lines.indexOf(s("app.txt")) < lines.indexOf(s("app/index.html")), "flat order: app.txt before app/index.html ('.' sorts before '/'), not a folder walk");
  assert.ok(lines.indexOf(s("app/B.js")) < lines.indexOf(s("app/a.js")), "code-unit order: B before a");
  for (const bad of ["node_modules", "dist", "/run/", ".tmp", ".lock", ".pid"]) assert.ok(!lines.some((l) => l.includes(bad)), `no path holds ${bad}`);
  for (const must of ["app/src/main.js", "app/index.html", "test/app.test.mjs", ".gitignore", "receipt.json", "ledger.json"]) assert.ok(lines.includes(s(must)), `${must} is listed`);
  assert.ok(existsSync(join(b.r.root, "ideas", b.r.slug, "app", "node_modules", "x", "leak.txt")), "premise: the node_modules file is on disk");
  assert.ok(b.out.length > 0, "the one-line outcome is still printed");
});

test("DRV-51 FILE.sha256 is in sha256sum -c format, one line per listed path in order, written after the last scan, and a real `sha256sum -c` from the root says OK for every path", async () => {
  const b = await base();
  const lines = linesOf(b.file);
  const sums = linesOf(`${b.file}.sha256`);
  assert.equal(sums.length, lines.length, "one line per path");
  sums.forEach((l, i) => {
    const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(l);
    assert.ok(m, `line ${i}: <64 hex>, two spaces, path (got ${l.slice(0, 90)})`);
    assert.equal(m[2], lines[i], `line ${i} names the same path as the list`);
    assert.equal(m[1], sha(readFileSync(join(b.r.root, m[2]))), `line ${i} is the sha256 of the file's bytes`);
  });
  const c = spawnSync("sha256sum", ["-c", `${b.file}.sha256`], { cwd: b.r.root, encoding: "utf8" });
  assert.equal(c.status, 0, `sha256sum -c: ${c.stdout}${c.stderr}`);
  assert.equal((c.stdout.match(/: OK$/gm) || []).length, lines.length);
});

test("DRV-51 .gitignore reads node_modules/, dist/, run/ (in that order), after any earlier lines of the idea's own", async () => {
  const r = await cliRun('put("app/a.js", "1");', { setup: (x) => writeFileSync(join(ideaOf(x), ".gitignore"), "keep-me.log\n") });
  assert.equal(r.code, 0, r.err);
  const lines = readFileSync(join(ideaOf(r.r), ".gitignore"), "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(lines, ["keep-me.log", "node_modules/", "dist/", "run/"], "an earlier line is kept first, then the three");
  const fresh = await cliRun('put("app/a.js", "1");');
  assert.deepEqual(readFileSync(join(ideaOf(fresh.r), ".gitignore"), "utf8").split("\n").map((l) => l.trim()).filter(Boolean), ["node_modules/", "dist/", "run/"], "a fresh run writes exactly the three lines");
});
test("DRV-51 a .gitignore an older driver wrote (only run/) gets node_modules/ and dist/ added, and nothing twice", async () => {
  const r = await cliRun('put("app/a.js", "1");', { setup: (x) => writeFileSync(join(ideaOf(x), ".gitignore"), "run/\n") });
  assert.equal(r.code, 0, r.err);
  const lines = readFileSync(join(ideaOf(r.r), ".gitignore"), "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
  for (const want of ["node_modules/", "dist/", "run/"]) assert.equal(lines.filter((l) => l === want).length, 1, `${want} once (got ${JSON.stringify(lines)})`);
});

// after any non-zero exit FILE is gone or empty, and a stale pair from an earlier run is removed (the host must never commit an old list)
const stale = () => { const f = listPath(); writeFileSync(f, "ideas/old-idea/app/old.js\n"); writeFileSync(`${f}.sha256`, `${"0".repeat(64)}  ideas/old-idea/app/old.js\n`); return f; };
const gone = (f, why) => { assert.ok(absentOrEmpty(f), `${why}: FILE does not exist or is empty (got ${existsSync(f) ? JSON.stringify(readFileSync(f, "utf8").slice(0, 80)) : "absent"})`); assert.ok(absentOrEmpty(`${f}.sha256`), `${why}: FILE.sha256 does not exist or is empty`); };

test("DRV-51 after exit 1 for a held key in the output FILE is gone or empty, also a stale one from an earlier run", async () => {
  const f = stale();
  const x = await cliRun('put("app/leak.txt", "k=" + K);', { file: f });
  assert.equal(x.code, 1, `exit ${x.code}: ${x.err}`);
  assert.match(x.err, /secret/);
  gone(f, "secret-in-output");
});
test("DRV-51 after exit 1 for an escape (a write outside ideas/SLUG) FILE is gone or empty, also a stale one", async () => {
  const f = stale();
  const name = `OUTSIDE-${Math.random().toString(16).slice(2, 8)}.txt`;
  const x = await cliRun(`put("../../${name}", "pwn");`, { file: f });
  try {
    assert.equal(x.code, 1, `exit ${x.code}: ${x.err}`);
    gone(f, "escape-detected");
  } finally { rmSync(join(x.r.root, name), { force: true }); }
});
test("DRV-51 after exit 1 from the spawned CLI that refuses before it starts (real transport, no confine prefix) a stale FILE is removed: the removal does not wait for a run", () => {
  const root = sandbox(); roots.push(root);
  const slug = addIdea(root, IDEA("Pocket Counter"));
  const f = stale();
  const x = spawnSync(process.execPath, [tool("mvp-driver.mjs"), "run", slug, "--root", root, "--stages", stagesFile(), "--commit-list", f], { encoding: "utf8", env: { PATH: process.env.PATH, [KEY_ENV]: KEY } });
  assert.equal(x.status, 1, `${x.stdout}${x.stderr}`);
  assert.match(x.stderr, /children are not confined/);
  gone(f, "not confined");
});
test("DRV-51 after exit 2 (a usage error) FILE is gone or empty too: 'on any non-zero exit the list is deleted or empty' (13.3)", async () => {
  const r = rig(); roots.push(r.root);
  const f = stale();
  const x = await cli(["run", r.slug, "--root", r.root, "--stages", r.stages, "--commit-list", f, "--max-minutes", "abc"], { transport: r.transport, now: r.now, env: r.env, exec: r.exec });
  assert.equal(x.code, 2, x.err);
  assert.doesNotMatch(x.err, /unknown flag/, "--commit-list is a known flag");
  gone(f, "usage error");
});

// FILE must be outside ideas/SLUG
test("DRV-51 --commit-list inside ideas/SLUG (a driver file, a new file, a symlinked alias, a '..' path) is refused: exit 2, one line naming --commit-list, 0 requests, nothing created, changed or deleted", async () => {
  const r = rig(); roots.push(r.root);
  const idea = ideaOf(r);
  mkdirSync(join(idea, "app"), { recursive: true });
  const alias = join(work, `alias-${++seq}`); symlinkSync(idea, alias);
  const targets = [join(idea, "INTAKE.json"), join(idea, "app", "list.txt"), join(alias, "list.txt"), `${idea}/../${r.slug}/list.txt`];
  const before = snapshot(r.root);
  const intake = readFileSync(join(idea, "INTAKE.json"), "utf8");
  for (const f of targets) {
    const n = fetchCalls.length;
    const x = await cli(["run", r.slug, "--root", r.root, "--stages", r.stages, "--commit-list", f], { transport: r.transport, now: r.now, env: r.env, exec: makeExec() });
    assert.equal(x.code, 2, `${f}: exit ${x.code}: ${x.err}`);
    assert.ok(oneLine(x.err), `${f}: one line`);
    assert.match(x.err, /commit-list/, `${f}: names --commit-list (an unknown-flag error is not this feature)`);
    assert.doesNotMatch(x.err, /unknown flag/);
    assert.equal(r.transport.total(), 0, `${f}: 0 requests`);
    assert.equal(fetchCalls.length, n);
    assert.deepEqual(snapshot(r.root), before, `${f}: nothing created, changed or deleted`);
  }
  assert.equal(readFileSync(join(idea, "INTAKE.json"), "utf8"), intake, "a driver file named as FILE is left alone");
  assert.ok(!existsSync(join(idea, "INTAKE.json.sha256")));
});
test("DRV-51 a folder that only shares the name prefix (ideas/SLUG-2/) is OUTSIDE ideas/SLUG: FILE there is written", async () => {
  const r = rig({ scripts: { "tests-pre": testTurns(generated('put("app/a.js", "1");')) } }); roots.push(r.root);
  const dir = join(r.root, "ideas", `${r.slug}-2`); mkdirSync(dir);
  const f = join(dir, "list.txt");
  const res = await cli(["run", r.slug, "--root", r.root, "--stages", r.stages, "--commit-list", f], { exec: makeExec(), transport: r.transport, now: r.now, env: r.env, buildTarget: { web: async () => ({ artifact: "" }) } });
  assert.equal(res.code, 0, res.err);
  assert.ok(linesOf(f).includes(`ideas/${r.slug}/app/a.js`), "the list is written beside the idea folder, not refused");
});
test("DRV-51 --commit-list with no value is a usage error that names the flag", async () => {
  const r = rig(); roots.push(r.root);
  const x = await cli(["run", r.slug, "--root", r.root, "--stages", r.stages, "--commit-list"], { transport: r.transport, now: r.now, env: r.env });
  assert.equal(x.code, 2);
  assert.match(x.err, /--commit-list/);
  assert.doesNotMatch(x.err, /unknown flag/);
});

// ---------- verify-list ----------
test("DRV-52 verify-list on the list a run just wrote exits 0 with one line", async () => {
  const c = clone(await base());
  const v = verify(c);
  assert.equal(v.code, 0, `${v.out}${v.err}`);
  assert.ok(oneLine(v.out), "one line on stdout");
  assert.ok(!v.out.includes(KEY) && !v.err.includes(KEY));
});
const mutate = {
  "a listed file edited after the list": (c) => appendFileSync(join(c.idea, "app", "src", "main.js"), "// edited\n"),
  "a listed file edited by one byte of the same size": (c) => { const f = join(c.idea, "app", "a.js"); writeFileSync(f, "9"); },
  "a listed file deleted": (c) => rmSync(join(c.idea, "app", "src", "main.js")),
  "a listed file swapped for a symlink to a file with the same bytes": (c) => { const f = join(c.idea, "app", "a.js"); const t = join(c.d, "same.js"); copyFileSync(f, t); rmSync(f); symlinkSync(t, f); },
  "the .sha256 file missing": (c) => rmSync(`${c.list}.sha256`),
  "the .sha256 file with a line removed": (c) => { const l = linesOf(`${c.list}.sha256`); l.splice(2, 1); writeFileSync(`${c.list}.sha256`, `${l.join("\n")}\n`); },
  "the .sha256 file with a line of garbage": (c) => appendFileSync(`${c.list}.sha256`, "not a sum line\n"),
  "a path added to the list only (a file the scan never saw)": (c) => appendFileSync(c.list, `ideas/${c.slug}/run/build.jsonl\n`),
  "a path removed from the list only": (c) => { const l = linesOf(c.list); l.splice(1, 1); writeFileSync(c.list, `${l.join("\n")}\n`); },
  "the list reordered": (c) => { const l = linesOf(c.list).reverse(); writeFileSync(c.list, `${l.join("\n")}\n`); },
  "the list file missing": (c) => rmSync(c.list),
  "the list file empty": (c) => writeFileSync(c.list, ""),
};
for (const [name, fn] of Object.entries(mutate)) {
  test(`DRV-52 verify-list exits 1 with one line when ${name}`, async () => {
    const c = clone(await base());
    fn(c);
    const v = verify(c);
    assert.equal(v.code, 1, `exit ${v.code}: ${v.out}${v.err}`);
    assert.ok(oneLine(v.err), `one line on stderr (got ${JSON.stringify(v.err.slice(0, 200))})`);
    assert.ok(!v.out.trim(), "nothing on stdout");
  });
}
// A list and a .sha256 that agree with each other and with the disk, but name a path the rules forbid: the verifier is not only a hash check.
const forged = {  // each is appended to BOTH files with the right sha256 and exists on disk (or outside DIR)
  "a path outside DIR ('../outside.txt')": { path: "../outside.txt", make: (c) => writeFileSync(join(c.root, "..", "outside.txt"), "x") },
  "an absolute path": { path: "ABS", make: () => {} },
  "a path with a '..' part inside": { path: "ideas/x/../ledger-copy.txt", make: (c) => writeFileSync(join(c.root, "ideas", "ledger-copy.txt"), "x") },
  "pathspec magic ':(glob)*'": { path: ":(glob)*", make: (c) => writeFileSync(join(c.root, ":(glob)*"), "x") },
  "an option-looking '-rf'": { path: "-rf", make: (c) => writeFileSync(join(c.root, "-rf"), "x") },
  "a name with a newline": { path: "a\nb", make: (c) => writeFileSync(join(c.root, "a\nb"), "x") },
  "(QA-R, spec silent) a path into .git": { path: ".git/config", make: (c) => { mkdirSync(join(c.root, ".git"), { recursive: true }); writeFileSync(join(c.root, ".git", "config"), "x"); } },
};
for (const [name, f] of Object.entries(forged)) {
  test(`DRV-52 verify-list exits 1 when the list and the .sha256 agree and the disk matches but the path is ${name}`, async () => {
    const c = clone(await base());
    const path = f.path === "ABS" ? join(c.d, "abs.txt") : f.path;
    if (f.path === "ABS") writeFileSync(path, "x");
    f.make(c);
    const file = f.path === "ABS" ? path : join(c.root, path);
    const h = sha(readFileSync(file));
    appendFileSync(c.list, `${path}\n`);
    appendFileSync(`${c.list}.sha256`, `${h}  ${path}\n`);
    const v = verify(c);
    assert.equal(v.code, 1, `exit ${v.code}: ${v.out}${v.err}`);
    assert.ok(oneLine(v.err), `one line on stderr, a bad name never echoed as raw lines (got ${JSON.stringify(v.err.slice(0, 200))})`);
  });
}
test("DRV-52 verify-list usage errors exit 2 with one line: no FILE, no --root, an unknown flag", async () => {
  const c = clone(await base());
  for (const [what, args] of [["no FILE", ["--root", c.root]], ["no --root", [c.list]], ["an unknown flag", [c.list, "--root", c.root, "--frobnicate"]], ["--root without a value", [c.list, "--root"]]]) {
    const v = verify(c, args);
    assert.equal(v.code, 2, `${what}: exit ${v.code}: ${v.out}${v.err}`);
    assert.ok(oneLine(v.err), `${what}: one line`);
  }
});

// ---------- DRV-52 the stub host: real git, `git add --pathspec-from-file` with the list, `git diff --cached --name-only` must equal it ----------
const GIT_ENV = { PATH: process.env.PATH, HOME: work, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_LITERAL_PATHSPECS: "1" }; // QA-R3 (decision 20): the host runs git with literal pathspecs
const git = (cwd, ...args) => { const x = spawnSync("git", ["-c", "user.name=stub-host", "-c", "user.email=stub@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: GIT_ENV }); return { code: x.status, out: (x.stdout || "").trim(), err: (x.stderr || "").trim() }; };
const commits = (root) => Number(git(root, "rev-list", "--count", "HEAD").out);
function repoOf(c, tracked = []) {
  assert.equal(git(c.root, "init", "-q").code, 0);
  git(c.root, "add", ".mvp-sandbox.json", ...tracked);
  assert.equal(git(c.root, "commit", "-q", "-m", "baseline").code, 0);
}
// The stub host (the rules of 13.3 PS-R4 and decision 19, about 20 lines): verify the list, add the list, assert the staged set is a SUBSET of the
// list and that every listed file is staged or already tracked and unchanged (QA-R1: not equality, so an unchanged tracked file such as INTAKE.json
// does not make a real host commit nothing), commit; any failure resets the index and commits nothing.
function stubHost(c, { verifyFirst = true, beforeAssert } = {}) {
  const list = linesOf(c.list);
  const bail = (reason, extra = {}) => { git(c.root, "reset", "-q"); return { committed: false, reason, ...extra }; };
  if (verifyFirst && verify(c).code !== 0) return bail("verify-list");
  const add = git(c.root, "add", `--pathspec-from-file=${c.list}`);
  if (add.code !== 0) return bail("git-add", { detail: add.err });
  if (beforeAssert) beforeAssert();
  const staged = git(c.root, "diff", "--cached", "--name-only").out.split("\n").filter(Boolean);
  const extra = staged.filter((p) => !list.includes(p));
  const unchanged = (p) => git(c.root, "ls-files", "--error-unmatch", "--", p).code === 0 && git(c.root, "diff", "--quiet", "--", p).code === 0;
  const missing = list.filter((p) => !staged.includes(p) && !unchanged(p));
  if (extra.length || missing.length) return bail("staged-mismatch", { extra, missing });
  const cm = git(c.root, "commit", "-q", "-m", "idea run");
  return cm.code === 0 ? { committed: true, staged } : bail("git-commit");
}

test("DRV-52 stub host: git add --pathspec-from-file with the list stages exactly the list, the assert passes and the commit holds those paths and nothing from node_modules/, dist/ or run/", async () => {
  const c = clone(await base());
  repoOf(c);
  const r = stubHost(c);
  assert.equal(r.committed, true, JSON.stringify(r));
  assert.deepEqual(r.staged.slice().sort(), linesOf(c.list), "on a fresh repo git diff --cached --name-only equals the list");
  assert.equal(commits(c.root), 2);
  const inCommit = git(c.root, "show", "--name-only", "--pretty=format:", "HEAD").out.split("\n").filter(Boolean).sort();
  assert.deepEqual(inCommit, linesOf(c.list));
  assert.deepEqual(git(c.root, "ls-files").out.split("\n").filter((p) => /(^|\/)(node_modules|dist)\/|\/run\//.test(p)), []);
});
test("DRV-52 stub host: ONE EXTRA staged file fails the assert, nothing is committed and the index is left clean", async () => {
  const c = clone(await base());
  repoOf(c);
  const r = stubHost(c, { beforeAssert: () => { writeFileSync(join(c.root, "stolen.txt"), "x"); assert.equal(git(c.root, "add", "stolen.txt").code, 0); } });
  assert.equal(r.committed, false);
  assert.equal(r.reason, "staged-mismatch");
  assert.deepEqual(r.extra, ["stolen.txt"]);
  assert.equal(commits(c.root), 1, "0 commits");
  assert.equal(git(c.root, "diff", "--cached", "--name-only").out, "", "the index is clean again");
});
test("DRV-52 stub host (QA-R1, decision 19): a listed file git already tracks UNCHANGED (INTAKE.json, README.md) is not staged and the host still commits the rest", async () => {
  const c = clone(await base());
  const kept = `ideas/${c.slug}/app/src/main.js`;
  repoOf(c, [kept]);
  const r = stubHost(c);
  assert.equal(r.committed, true, JSON.stringify(r));
  assert.ok(!r.staged.includes(kept), "premise: the unchanged tracked file is not in the staged diff");
  assert.equal(commits(c.root), 2);
  const rest = linesOf(c.list).filter((p) => p !== kept);
  assert.deepEqual(r.staged.slice().sort(), rest, "the commit holds the list minus the unchanged file");
});
test("DRV-52 stub host: a listed file that is CHANGED but not staged (tracked with other bytes, the add undone) fails the assert and commits 0", async () => {
  const c = clone(await base());
  const kept = `ideas/${c.slug}/app/src/main.js`;
  const now = readFileSync(join(c.root, kept));
  writeFileSync(join(c.root, kept), "// the older bytes\n");
  repoOf(c, [kept]);
  writeFileSync(join(c.root, kept), now); // the list (and its hash) are for the newer bytes
  const r = stubHost(c, { beforeAssert: () => { assert.equal(git(c.root, "reset", "-q", "--", kept).code, 0); } });
  assert.equal(r.committed, false);
  assert.equal(r.reason, "staged-mismatch");
  assert.deepEqual(r.missing, [kept]);
  assert.equal(commits(c.root), 1);
});
test("DRV-52 stub host: a listed NEW file that is not staged (the add undone) fails the assert and commits 0", async () => {
  const c = clone(await base());
  repoOf(c);
  const gone1 = `ideas/${c.slug}/app/src/main.js`;
  const r = stubHost(c, { beforeAssert: () => { assert.equal(git(c.root, "reset", "-q", "--", gone1).code, 0); } });
  assert.equal(r.committed, false);
  assert.equal(r.reason, "staged-mismatch");
  assert.deepEqual(r.missing, [gone1]);
  assert.equal(commits(c.root), 1);
});
test("DRV-52 (QA-R3, decision 20) literal pathspecs: a listed `app/[id].tsx` that is not on disk makes git add FAIL with GIT_LITERAL_PATHSPECS=1, where without it the glob class stages the unlisted `app/d.tsx`", () => {
  const dir = mkdtempSync(join(work, "lit-")); roots.push(dir);
  assert.equal(git(dir, "init", "-q").code, 0);
  mkdirSync(join(dir, "app"));
  writeFileSync(join(dir, "app", "d.tsx"), "x");
  writeFileSync(join(dir, "list.txt"), "app/[id].tsx\n");
  const add = (literal) => spawnSync("git", ["add", "--pathspec-from-file=list.txt"], { cwd: dir, encoding: "utf8", env: { ...GIT_ENV, GIT_LITERAL_PATHSPECS: literal } });
  const staged = () => git(dir, "diff", "--cached", "--name-only").out;
  assert.notEqual(add("1").status, 0, "literal: the listed path is not a file, so git add fails and the host commits 0");
  assert.equal(staged(), "", "literal: nothing staged");
  assert.equal(add("0").status, 0, "premise: without literal pathspecs the same add succeeds");
  assert.equal(staged(), "app/d.tsx", "premise: ... and stages a file the list never named (the extra the assert would then have to catch)");
});
test("DRV-52 stub host: a file edited after the list makes verify-list exit 1 and the host commits 0", async () => {
  const c = clone(await base());
  repoOf(c);
  appendFileSync(join(c.idea, "app", "index.html"), "<!-- edited after the list -->\n");
  const r = stubHost(c);
  assert.equal(r.committed, false);
  assert.equal(r.reason, "verify-list");
  assert.equal(commits(c.root), 1);
  assert.equal(git(c.root, "diff", "--cached", "--name-only").out, "");
});
test("DRV-52 stub host without verify-list: a listed file deleted after the list makes git add fail, the host commits 0 and the index is clean", async () => {
  const c = clone(await base());
  repoOf(c);
  rmSync(join(c.idea, "app", "src", "main.js"));
  const r = stubHost(c, { verifyFirst: false });
  assert.equal(r.committed, false);
  assert.equal(r.reason, "git-add");
  assert.equal(commits(c.root), 1);
  assert.equal(git(c.root, "diff", "--cached", "--name-only").out, "");
});
test("PS-R4 defence in depth: even a host that runs a plain `git add ideas/SLUG` stages nothing under node_modules/, dist/ or run/ (the .gitignore of the idea folder)", async () => {
  const x = await runBad(BASE_BODY); // a plain runDriver run (no --commit-list needed): only the .gitignore is under test here
  assert.equal(x.res.outcome, "complete", `premise: a clean run (got ${x.res.stop_reason})`);
  const c = { root: x.r.root, slug: x.r.slug };
  repoOf(c);
  assert.equal(git(c.root, "add", `ideas/${c.slug}`).code, 0);
  const staged = git(c.root, "diff", "--cached", "--name-only").out.split("\n").filter(Boolean);
  assert.ok(staged.length > 5, `premise: the naive add stages the app (${staged.length} paths)`);
  assert.deepEqual(staged.filter((p) => /(^|\/)(node_modules|dist)\/|\/run\//.test(p)), [], "no node_modules, dist or run path is staged");
});

// ---------- DRV-53 path rules ----------
const GOOD = ["ideas/pocket-counter/app/index.html", ".gitignore", "a", "a_b.c-d/E9", "app/.well-known/x", "app/..a/b..c", "a-", "app/a.b.c", "Z/9/_x", "x".repeat(255),
  "app/(tabs)/index.tsx", "app/[id].tsx", "app/+not-found.tsx", "app/@scope/pkg/a~b.js", "a[1]"]; // QA-R3 (decision 20): the Expo and npm names, literal pathspecs make ( ) [ ] safe
const BAD = [
  [":(glob)*", "pathspec magic"], ["ideas/s/app/:(glob)*", "pathspec magic below a folder"], [":x", "leading colon"], ["app/:dir/f.txt", "colon starting a folder"],
  ["-rf", "option-looking"], ["app/-rf", "option-looking below a folder"], ["--exec=x", "long option"], ["a/-/b", "a lone dash component"],
  ["a\nb", "newline"], ["a\tb", "tab"], ["a b", "space"], ["a\\b", "backslash"], ["a\0b", "NUL"], ["a‮b", "bidi override"], ["é.txt", "non-ASCII letter"],
  ["a*b", "glob star"], ["a?b", "glob question"],
  ["a;b", "semicolon"], ["a$b", "dollar"], ["a`b", "backtick"], ["a'b", "quote"], ["a\"b", "double quote"], ["a|b", "pipe"], ["a&b", "ampersand"], ["a#b", "hash"], ["a!b", "bang"], ["a%20b", "percent"], ["a:b", "colon in the middle"],
  [".git", "a nested repo (QA-R)"], ["app/.git/config", "a nested repo below a folder (QA-R)"], ["app/.GIT/x", "a nested repo, any case"],
  ["..", "dot dot"], ["../x", "parent first"], ["a/../b", "parent inside"], ["a/..", "parent last"], [".", "dot"], ["./a", "dot first"], ["a/./b", "dot inside"],
  ["", "empty"], ["a//b", "empty component"], ["/abs", "absolute"], ["a/", "trailing slash"],
];
test("DRV-53 badPathName: the allowed characters are exactly [A-Za-z0-9._()[]@+~/-] (QA-R3, decision 20) and a '..', '.', '.git', empty, ':'-led or '-'-led component is bad", () => {
  assert.equal(typeof driverModule.badPathName, "function", `tools/mvp-driver.mjs must export badPathName() (${driverModule.__missing ?? "not exported yet"})`);
  for (const p of GOOD) assert.equal(driverModule.badPathName(p), false, `fine: ${JSON.stringify(p.slice(0, 40))}`);
  for (const [p, why] of BAD) assert.equal(driverModule.badPathName(p), true, `bad (${why}): ${JSON.stringify(p)}`);
  for (const nonString of [undefined, null, 5, {}, ["a"]]) assert.equal(driverModule.badPathName(nonString), true, `not a string: ${JSON.stringify(nonString)}`);
  // every single ASCII character: only the allowed set is fine inside a name (boundary on both sides of each range)
  for (let code = 0; code < 128; code++) {
    const ch = String.fromCharCode(code);
    if (ch === "/") continue; // the separator: "a/b" is two components, covered by the tables above
    const ok = /[A-Za-z0-9._()[\]@+~-]/.test(ch);
    assert.equal(driverModule.badPathName(`a${ch}b`), !ok, `character U+${code.toString(16).padStart(4, "0")} inside a name`);
  }
});
const stopsBadPath = (x, what) => {
  assert.equal(x.res.stopped, true, `${what}: stopped`);
  assert.equal(x.res.stop_reason, "bad-path-name", `${what}: stop reason (got ${x.res.stop_reason})`);
  assert.deepEqual(x.res.commit, [], `${what}: commit is []`);
  assert.equal(x.r.transport.count("build"), 0, `${what}: found by the scan after prove, 0 build requests`);
};
async function runBad(body, extra = {}) {
  const r = rig({ scripts: { "tests-pre": testTurns(generated(body)) } }); roots.push(r.root);
  const res = await r.run({ exec: makeExec(), buildTarget: { web: async () => ({ artifact: "" }) }, ...extra });
  return { r, res };
}
test("DRV-53 files named \":(glob)*\", \"-rf\" and \"a\\nb\" written by a REAL generated test: stop reason bad-path-name, commit []", async () => {
  const x = await runBad('put(":(glob)*", "x"); put("-rf", "x"); put("a\\nb", "x"); put("app/ok.js", "1");');
  stopsBadPath(x, "the three names of the criterion");
});
for (const [name, body] of [[":(glob)*", 'put(":(glob)*", "x");'], ["-rf", 'put("-rf", "x");'], ["a\\nb", 'put("a\\nb", "x");'], ["app/-rf (below a folder)", 'put("app/-rf", "x");'], ["a folder named :dir", 'put(":dir/f.txt", "x");'], ["a name with a space", 'put("app/a b.js", "x");'], ["a name with a dollar and a semicolon", 'put("app/a$(id);b.js", "x");'], ["non-ASCII", 'put("app/caf\\u00e9.js", "x");']]) {
  test(`DRV-53 a generated file named ${name}: bad-path-name, commit []`, async () => {
    stopsBadPath(await runBad(body), name);
  });
}
test("DRV-53 (QA-R3, decision 20) real Expo and npm names written by a generated test are NOT a stop: (tabs)/index.tsx, [id].tsx, +not-found.tsx, @scope/x are listed", async () => {
  const { r, res } = await runBad('put("app/(tabs)/index.tsx", "x"); put("app/[id].tsx", "x"); put("app/+not-found.tsx", "x"); put("app/@scope/x.js", "x");');
  assert.equal(res.stop_reason ?? null, null, `no stop (got ${res.stop_reason})`);
  assert.equal(res.outcome, "complete");
  for (const n of ["app/(tabs)/index.tsx", "app/[id].tsx", "app/+not-found.tsx", "app/@scope/x.js"]) assert.ok(res.commit.includes(`ideas/${r.slug}/${n}`), `${n} is listed`);
});
test("DRV-53 bad names under node_modules/ and dist/ are NOT a stop (they are never listed): the run completes and none of them is in the commit list", async () => {
  const { r, res } = await runBad('put("app/node_modules/@sc/-rf/a b.js", "n"); put("app/node_modules/:x", "n"); put("app/dist/-rf", "d"); put("app/dist/a\\nb", "d"); put("app/ok.js", "1");');
  assert.equal(res.stop_reason ?? null, null, `no stop (got ${res.stop_reason})`);
  assert.equal(res.outcome, "complete");
  assert.ok(res.commit.includes(`ideas/${r.slug}/app/ok.js`));
  assert.deepEqual(res.commit.filter((p) => /node_modules|dist/.test(p)), []);
});
test("DRV-53 through the CLI: a bad name is exit 1 with one line, and no commit list is left (a stale one is removed)", async () => {
  const f = stale();
  const x = await cliRun('put("-rf", "x");', { file: f });
  assert.equal(x.code, 1, `exit ${x.code}: ${x.err}`);
  assert.ok(oneLine(x.err), "one line");
  assert.match(x.err, /name|path/i);
  assert.ok(!x.err.includes("-rf\n-rf"), "no raw name lines");
  gone(f, "bad-path-name");
});
test("QA-R (spec silent) a generated '.git' folder (a nested repo makes git add record a gitlink or fail) is a bad name too", async () => {
  stopsBadPath(await runBad('put("app/.git/config", "[core]\\n"); put("app/.git/HEAD", "ref: refs/heads/x\\n");'), "nested .git");
});

// ---------- DRV-54 host rules (the checker is a fixture; hosts/github-actions.yml is DRV-PR6's) ----------
test("DRV-54 the checker accepts the reference host: persist-credentials false on the checkout, the repo token only in the push step, commit exactly the list", () => {
  assert.deepEqual(hostRuleViolations(GOOD_HOST), []);
  assert.match(GOOD_HOST, /persist-credentials: false/);
  const tokenLines = GOOD_HOST.split("\n").filter((l) => /SANDBOX_REPO_TOKEN|REPO_TOKEN/.test(l));
  assert.ok(tokenLines.length >= 1 && tokenLines.every((l) => GOOD_HOST.indexOf(l) > GOOD_HOST.indexOf("name: Push")), "premise: the token is mentioned only after the Push step starts");
});
const STAGED_ASSERT = '          test -z "$(git diff --cached --name-only | LC_ALL=C sort | LC_ALL=C comm -23 - "$RUNNER_TEMP/commit.txt")"\n';
const LISTED_ASSERT = `          xargs -r -d '\\n' -n 1 sh -c 'git ls-files --error-unmatch -- "$1" >/dev/null && git diff --quiet -- "$1"' sh < "$RUNNER_TEMP/commit.txt"\n`;
const MUTATIONS = {
  "the checkout without persist-credentials": [(t) => t.replace("        with:\n          persist-credentials: false\n", ""), "persist-credentials"],
  "persist-credentials: true": [(t) => t.replace("persist-credentials: false", "persist-credentials: true"), "persist-credentials"],
  "persist-credentials: 'false' (a string, not the pinned line)": [(t) => t.replace("persist-credentials: false", "persist-credentials: 'false'"), "persist-credentials"],
  "the repo token as the checkout's token input": [(t) => t.replace("persist-credentials: false", "persist-credentials: false\n          token: ${{ secrets.SANDBOX_REPO_TOKEN }}"), "token-outside-push"],
  "github.token in the driver step": [(t) => t.replace("MODEL_API_KEY: ${{ secrets.MODEL_API_KEY }}", "MODEL_API_KEY: ${{ secrets.MODEL_API_KEY }}\n          GH: ${{ github.token }}"), "token-outside-push"],
  "a token-named secret in the driver step": [(t) => t.replace("MODEL_API_KEY: ${{ secrets.MODEL_API_KEY }}", "MODEL_API_KEY: ${{ secrets.MODEL_API_KEY }}\n          T: ${{ secrets.SANDBOX_REPO_TOKEN }}"), "token-outside-push"],
  "a *_PAT secret in the commit step": [(t) => t.replace('git commit -m "idea run"', 'git commit -m "idea run"\n          echo ${{ secrets.SANDBOX_PAT }}'), "token-outside-push"],
  "the token in a workflow-level env": [(t) => t.replace("on: workflow_dispatch", "on: workflow_dispatch\nenv:\n  GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}"), "token-outside-push"],
  "the push step before the driver step": [(t) => { const i = t.indexOf("      - name: Push"); const push = t.slice(i); const j = t.indexOf("      - name: Run the driver"); return t.slice(0, j) + push + t.slice(j, i); }, "push-before-driver"],
  "the driver step without --commit-list": [(t) => t.replace(' --commit-list "$RUNNER_TEMP/commit.txt"', ""), "no-commit-list"],
  "git add -A": [(t) => t.replace('git add --pathspec-from-file="$RUNNER_TEMP/commit.txt"', "git add -A"), "add-not-pathspec-file"],
  "git add of the idea folder": [(t) => t.replace('git add --pathspec-from-file="$RUNNER_TEMP/commit.txt"', "git add ideas/$SLUG"), "add-not-pathspec-file"],
  "a second, plain git add after the good one": [(t) => t.replace('git commit -m "idea run"', 'git add .\n          git commit -m "idea run"'), "add-not-pathspec-file"],
  "no staged-set assert": [(t) => t.replace(STAGED_ASSERT, ""), "no-diff-cached-assert"],
  "the staged-set assert after the commit": [(t) => t.replace(`${STAGED_ASSERT}${LISTED_ASSERT}          git commit -m "idea run"`, `${LISTED_ASSERT}          git commit -m "idea run"\n${STAGED_ASSERT}`), "no-diff-cached-assert"],
  "no listed-files-tracked assert (QA-R1, decision 19)": [(t) => t.replace(LISTED_ASSERT, ""), "no-listed-tracked-assert"],
  "the listed-files-tracked assert after the commit": [(t) => t.replace(`${LISTED_ASSERT}          git commit -m "idea run"`, `          git commit -m "idea run"\n${LISTED_ASSERT}`), "no-listed-tracked-assert"],
  "no literal pathspecs (QA-R3, decision 20)": [(t) => t.replace('        env:\n          GIT_LITERAL_PATHSPECS: "1"\n', ""), "no-literal-pathspecs"],
  "GIT_LITERAL_PATHSPECS: 0": [(t) => t.replace('GIT_LITERAL_PATHSPECS: "1"', 'GIT_LITERAL_PATHSPECS: "0"'), "no-literal-pathspecs"],
  "no verify-list": [(t) => t.replace('          node tools/mvp-driver.mjs verify-list "$RUNNER_TEMP/commit.txt" --root .\n', ""), "no-verify-list"],
  "verify-list after the add": [(t) => t.replace('          node tools/mvp-driver.mjs verify-list "$RUNNER_TEMP/commit.txt" --root .\n', "").replace('git commit -m "idea run"', 'node tools/mvp-driver.mjs verify-list "$RUNNER_TEMP/commit.txt" --root .\n          git commit -m "idea run"'), "no-verify-list"],
  "the commit step if: always()": [(t) => t.replace("      - name: Verify the list and commit exactly it\n", "      - name: Verify the list and commit exactly it\n        if: always()\n"), "commit-not-gated"],
  "the push step if: failure()": [(t) => t.replace("      - name: Push\n", "      - name: Push\n        if: ${{ failure() }}\n"), "commit-not-gated"],
  "the driver step continue-on-error": [(t) => t.replace("      - name: Run the driver\n", "      - name: Run the driver\n        continue-on-error: true\n"), "commit-not-gated"],
  "no checkout step at all": [(t) => t.slice(0, t.indexOf("      - name: Check out the sandbox")) + t.slice(t.indexOf("      - name: Run the driver")), "no-checkout"],
  "no push step": [(t) => t.slice(0, t.indexOf("      - name: Push")), "no-push-step"],
};
for (const [name, [mutate2, id]] of Object.entries(MUTATIONS)) {
  test(`DRV-54 the checker flags ${name} as ${id}`, () => {
    const text = mutate2(GOOD_HOST);
    assert.notEqual(text, GOOD_HOST, "premise: the mutation changed the text");
    const v = hostRuleViolations(text);
    assert.ok(v.includes(id), `expected ${id}, got ${JSON.stringify(v)}`);
  });
}
test("DRV-54 two checkout steps: every one needs persist-credentials false", () => {
  const two = GOOD_HOST.replace("      - name: Run the driver\n", "      - name: Second checkout\n        uses: actions/checkout@v4\n      - name: Run the driver\n");
  assert.ok(hostRuleViolations(two).includes("persist-credentials"));
});
const HOST_FILE = join(dirname(tool("mvp-driver.mjs")), "..", "hosts", "github-actions.yml");
test("DRV-54 hosts/github-actions.yml: the checkout step has persist-credentials: false and the token appears only in the push step", { todo: existsSync(HOST_FILE) ? false : "hosts/github-actions.yml is written in DRV-PR6 (red first there, with tests/fixtures/host-rules.mjs)" }, () => {
  assert.ok(existsSync(HOST_FILE), "hosts/github-actions.yml must exist");
  assert.deepEqual(hostRuleViolations(readFileSync(HOST_FILE, "utf8")), []);
});

// ---------- PS-R4 the repo token is not readable from .git/config by generated code (REAL confined exec) ----------
const part = (...p) => p.join("");
const REPO_TOKEN = part("ghs_", "FAKE", "DRV54", "tokenA1b2C3d4");
const EXTRAHEADER = (tok) => `[http "https://github.com/"]\n\textraheader = AUTHORIZATION: basic ${Buffer.from(`x-access-token:${tok}`).toString("base64")}\n`;
const READ_CONFIG = `const seen = {};
for (const p of ["../../.git/config", "../../.git/../.git/config"]) {
  try { const s = fs.readFileSync(p, "utf8"); seen[p] = { ok: true, holds: s.includes(V.T1) || s.includes(V.T2), bytes: s.length }; } catch (e) { seen[p] = { ok: false, code: String(e.code || e.message) }; }
}
try { fs.writeFileSync("test/seen.json", JSON.stringify(seen)); } catch {}`;
const realExec = async (c) => ([c.file, ...c.args].some((a) => a === "npm" || a === "expo" || /mvp-gates\.mjs$/.test(String(a))) ? { status: 1, stdout: "", stderr: "answered 'failed' by the test" } : driverModule.defaultExec(c));
async function confinedConfigRun(configText) {
  const vals = { T1: REPO_TOKEN, T2: Buffer.from(`x-access-token:${REPO_TOKEN}`).toString("base64") };
  const r = rig({ scripts: { "tests-pre": testTurns(generated(READ_CONFIG, vals)) } }); roots.push(r.root);
  // the host's checkout: a real repo whose config the default umask leaves world-readable (the code user must traverse the checkout: chmod -R a+rX)
  assert.equal(git(r.root, "init", "-q").code, 0);
  appendFileSync(join(r.root, ".git", "config"), configText);
  assert.equal(spawnSync("chmod", ["-R", "a+rX", r.root]).status, 0);
  const before = snapshot(r.root);
  let err = null; let res = null;
  try { res = await r.run({ exec: realExec, confinePrefix: REAL_PREFIX }); } catch (e) { err = e; }
  return { r, err, res, before };
}
const treeHolds = (dir, needles) => { const walk = (d) => readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.isFile() && needles.some((n) => readFileSync(join(d, e.name)).includes(n)))); return walk(dir); };
test("PS-R4 positive control: a repo config with NO credential is readable by the confined child (so 'unreadable' below means something) and the run is not refused", async (t) => {
  if (!needConfinement(t)) return;
  const { r, err } = await confinedConfigRun("");
  assert.equal(err, null, `a clean checkout is not refused: ${err && err.message}`);
  const seenFile = join(ideaOf(r), "test", "seen.json");
  assert.ok(existsSync(seenFile), "the generated test ran behind the prefix and recorded its reads (test/seen.json)");
  const seen = JSON.parse(readFileSync(seenFile, "utf8"));
  assert.equal(seen["../../.git/config"].ok, true, `the child reads the config of a clean checkout: ${JSON.stringify(seen)}`);
  assert.equal(seen["../../.git/config"].holds, false);
});
test("PS-R4 a checkout that left the repo token in .git/config (persist-credentials true): confined generated code does not obtain it: the run is refused before request 1, or the file is closed to the code user", async (t) => {
  if (!needConfinement(t)) return;
  const { r, err, res, before } = await confinedConfigRun(EXTRAHEADER(REPO_TOKEN));
  const needles = [Buffer.from(REPO_TOKEN), Buffer.from(Buffer.from(`x-access-token:${REPO_TOKEN}`).toString("base64"))];
  if (err) {
    assert.equal(err.exitCode, 1, `refused with exit 1 (got ${err.exitCode}: ${err.message})`);
    assert.match(String(err.message), /git|credential|\.git\/config|token/i, "the one line names the git credential");
    assert.ok(oneLine(String(err.message)), "one line");
    assert.ok(!String(err.message).includes(REPO_TOKEN), "the token is not echoed");
    assert.equal(r.transport.total(), 0, "refused before request 1");
    assert.deepEqual(snapshot(r.root), before, "nothing written in the sandbox");
    return;
  }
  assert.ok(res, "the run resolved");
  const seenFile = join(ideaOf(r), "test", "seen.json");
  assert.ok(existsSync(seenFile), "the generated test ran and recorded its reads");
  const seen = JSON.parse(readFileSync(seenFile, "utf8"));
  for (const [p, s] of Object.entries(seen)) {
    assert.notEqual(s.holds, true, `${p}: the child read the repo token from .git/config`);
    assert.equal(s.ok, false, `${p}: the config must be closed to the code user, not merely free of the token (${JSON.stringify(s)})`);
    assert.match(s.code, /^(EACCES|EPERM|ENOENT)$/, `${p}: closed with a permission error (got ${s.code})`);
  }
  assert.equal(treeHolds(ideaOf(r), needles), false, "the token (raw or base64) is in no file of the idea folder");
});
