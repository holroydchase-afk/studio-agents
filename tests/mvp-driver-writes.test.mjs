// DRV-41..44 and DRV-57..59 for tools/mvp-driver.mjs and tools/mvp-confined-tools.mjs: write safety, the one-run lock, process kill and the
// /proc/self/fd check (DRV-PR4b-2, step M1.4.2, docs/product/SPEC-MVP-DRIVER.md sections 13.2 point 3, 13.3 PS-R3 and 13.4 PS-R6, R7, R9;
// reproductions in docs/reviews/2026-12-03-privacy-security-mvp-driver.md). Offline, no key, no network. Fake secrets: none needed, the
// victim files hold a sentinel built at run time.
// Run: node --test tests/mvp-driver-writes.test.mjs
//
// REAL EXEC: every child-running test uses the real `defaultExec` of tools/mvp-driver.mjs (only the build children, `npm`, `expo` and
// `mvp-gates`, which would reach the network or need a real Expo app, are answered "failed" by a thin wrapper; the generated test and
// every pipeline-run really run). Where confinement matters (DRV-41, the setsid daemon of DRV-58) the prefix is the one of
// tests/mvp-driver-confine.test.mjs (sudo -n unshare --pid --fork --kill-child --mount-proc setpriv --reuid=65534 ...); those tests FAIL, never
// skip, when sudo/unshare/setpriv or the code user is missing (MVP_CONFINE_ALLOW_LOCAL_SKIP=1 off CI skips them with a loud warning).
// The sandbox is opened with chmod -R a+rX (the host's job: the code user must traverse the checkout); this container runs as root, so the
// "unreadable" lock cases use content that is garbage or a directory, not file modes (root ignores modes).
//
// YAMA / /proc: nothing here reads another process's environ, mem or fd as a control. The only /proc reads are cmdline and the cwd link, to
// prove a child is gone (always readable for a same-uid or root reader whatever ptrace_scope says). A negative result is only trusted after a
// POSITIVE CONTROL (the first test): the scanner must find a live process it started. Without that, "0 processes left" could be vacuous.
//
// PINNED API added by this file (the spec is open on names; see the run log):
//   tools/mvp-driver.mjs exports
//     safeWrite(ideaDir, rel, data)   sync. Writes data (string or Buffer) to ideaDir/rel and nothing else. `rel` is "/"-separated, relative, no
//                                     ".." part, else throw. Creates missing parent folders one component at a time with an lstat after each.
//                                     lstat of every existing component up to the idea folder: a symlink anywhere (any parent, or the target) or
//                                     a target that is a directory or has more than one hard link THROWS an Error whose `stop` is "escape-detected"
//                                     and writes nothing. The final open is O_WRONLY|O_CREAT|O_TRUNC|O_NOFOLLOW, mode 0o644.
//     treeHash(dir, { skip })         sync, hex string. skip(rel) -> true leaves that path (and, for a folder, everything below it) out; rel is the
//                                     "/"-separated path under dir. Covers path, type, size, content of regular files, link target of symlinks.
//     lockPath(ideaDir)               the lock folder path; keyed by realpath(ideaDir), so aliases of one sandbox share it.
//     acquireLock(ideaDir, slug)      sync, returns release(); throws a DriverError (exitCode 1, "ideas/SLUG is already running") when held.
//                                     A lock is stale (cleared by an atomic rename claim, then a fresh mkdir) when its holder is dead, or when its
//                                     folder is empty or its pid record unreadable/garbage AND older than 60 s (mtime). A younger one refuses.
//   runDriver(...) -> { outcome, stopped, stop_reason, commit }: a link at any driver-written path (ledger.json, INTAKE.json, gates.json,
//     receipt.json, spec.md, qa.md, .gitignore, run, run/*) found at the start of the run or at any later check RESOLVES with stopped true, stop_reason
//     "escape-detected" and commit []; it is checked BEFORE the driver reads or writes that path and before it starts a tool that writes it
//     (pipeline-run, mvp-intake). After every child the driver also hashes the sandbox outside ideas/SLUG (treeHash with a skip of ideas/SLUG);
//     a difference stops the run "escape-detected" with a partial receipt, before the next stage. Children are killed as a process group
//     (defaultExec spawns detached:true; the group is killed on timeout, on exit of the child and on SIGTERM/SIGINT of the driver, which also
//     releases the lock and removes the scratch dir). A child's timeout is the smaller of 40 min and the time left of --max-minutes.
//   tools/mvp-confined-tools.mjs: confinedTools({ dir, maxFileBytes, maxFiles, hooks }) where hooks is the test seam of PS-R9:
//     hooks.afterCheck({ op, full })  called synchronously after the lstat walk and before any mkdir, open or list;
//     hooks.beforeOpen({ op, full })  called synchronously right before every open (read: the file; write: the temp file) and before list_dir reads.
//     op is "read_file" | "write_file" | "list_dir". After an open the tool verifies realpath(/proc/self/fd/N) is under the root; creates folders
//     one component at a time with an lstat after each. A swap between check and use is an error (one line) with 0 bytes returned and 0 folders
//     or files left outside the root.
// (Which tests were red for which reason, and which already pass, is recorded in the run log.)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, readlinkSync, existsSync, lstatSync, symlinkSync, rmSync, chmodSync, utimesSync, statSync, linkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { rig, snapshot, driverModule, ct, tool } from "./fixtures/mvp-driver-kit.mjs";

const CODE_UID = Number(process.env.MVP_CODE_UID ?? 65534);
const CODE_GID = Number(process.env.MVP_CODE_GID ?? 65534);
const REAL_PREFIX = ["sudo", "-n", "unshare", "--pid", "--fork", "--kill-child", "--mount-proc", "setpriv", `--reuid=${CODE_UID}`, `--regid=${CODE_GID}`, "--clear-groups", "--no-new-privs", "--"];

const realFetch = globalThis.fetch;
globalThis.fetch = () => { throw new Error("network is off in tests"); };
after(() => { globalThis.fetch = realFetch; });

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
const work = mkdtempSync(join(tmpdir(), "drv-writes-"));
const put = (name, text) => { const f = join(work, name); writeFileSync(f, text); chmodSync(f, 0o644); return f; };
const ideaOf = (r) => join(r.root, "ideas", r.slug);
const openTree = (root) => { const c = spawnSync("chmod", ["-R", "a+rX", root]); assert.equal(c.status, 0, "chmod -R a+rX"); };
const outsideDir = () => { const d = mkdtempSync(join(tmpdir(), "drv-outside-")); chmodSync(d, 0o777); return d; };
const sentinel = () => ["victim", "bytes", Math.random().toString(16).slice(2, 10)].join("-");
const w = (path, content) => ({ name: "write_file", arguments: { path, content } });
const testTurns = (src) => [{ tool_calls: [w("test/app.test.mjs", src)] }, { content: "Wrote the failing test." }];
const genTest = (body) => `import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport * as fs from "node:fs";\nimport { spawn } from "node:child_process";\n${body}\n`;
const treeOutside = (r) => snapshot(r.root, (rel) => rel === `ideas/${r.slug}` || rel.startsWith(`ideas/${r.slug}/`));
const list = (dir) => readdirSync(dir).sort();

// Every child really runs, except the ones that would need the network or a real Expo app.
const isBuildChild = (c) => [c.file, ...c.args].some((a) => a === "npm" || a === "expo" || /mvp-gates\.mjs$/.test(String(a)));
const realExec = async (c) => (isBuildChild(c) ? { status: 1, stdout: "", stderr: "answered 'failed' by the test (needs the network or a real Expo app)" } : driverModule.defaultExec(c));

// /proc scanner: pid, command line (words joined by a space), cwd. Zombies have neither and are not counted.
function procs() {
  const out = [];
  for (const pid of readdirSync("/proc").filter((n) => /^[0-9]+$/.test(n))) {
    if (Number(pid) === process.pid) continue;
    let cmd = ""; let cwd = "";
    try { cmd = readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim(); } catch { /* gone */ }
    try { cwd = readlinkSync(`/proc/${pid}/cwd`); } catch { /* gone or not ours */ }
    if (cmd || cwd) out.push({ pid: Number(pid), cmd, cwd });
  }
  return out;
}
const leftovers = ({ cmdHas = [], cwdUnder = [] }) => procs().filter((p) => cmdHas.some((m) => p.cmd.includes(m)) || cwdUnder.some((d) => p.cwd === d || p.cwd.startsWith(`${d}/`)));
const reap = (m) => { for (const p of leftovers(m)) { try { process.kill(p.pid, "SIGKILL"); } catch { /* gone */ } } };
async function gone(m, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (!leftovers(m).length) return []; await new Promise((d) => setTimeout(d, 100)); }
  return leftovers(m);
}
const sleepFor = (ms) => new Promise((d) => setTimeout(d, ms));
async function withDeadline(promise, ms, onTimeout) {
  let timer;
  const t = new Promise((_, no) => { timer = setTimeout(() => { onTimeout(); no(new Error(`still running after ${ms} ms (killed by the test)`)); }, ms); });
  try { return await Promise.race([promise, t]); } finally { clearTimeout(timer); }
}
const needFn = (name) => assert.equal(typeof driverModule[name], "function", `tools/mvp-driver.mjs must export ${name}() (${driverModule.__missing ?? "not exported yet"})`);

// ---------- 0. positive control: the scanner can see ----------
test("DRV-58 control: the /proc scanner finds a live process by command line and by cwd (so 'none left' below is not vacuous)", async () => {
  const MARK = "40400";
  const dir = mkdtempSync(join(tmpdir(), "drv-ctl-"));
  const child = spawn("sleep", [MARK], { cwd: dir, stdio: "ignore" });
  try {
    await sleepFor(150);
    assert.ok(leftovers({ cmdHas: [`sleep ${MARK}`] }).length >= 1, "found by command line");
    assert.ok(leftovers({ cwdUnder: [dir] }).length >= 1, "found by cwd");
  } finally { child.kill("SIGKILL"); }
  assert.deepEqual(await gone({ cmdHas: [`sleep ${MARK}`] }), [], "and a killed process is seen as gone");
});

// ---------- DRV-43 the write helper and the tree hash (units) ----------
test("DRV-43 treeHash: an added file, a changed byte (same size), a new link target, a removed file and a new empty folder each change the hash; skip leaves a path out; same tree, same hash", () => {
  needFn("treeHash");
  const d = mkdtempSync(join(tmpdir(), "drv-hash-"));
  mkdirSync(join(d, "a")); mkdirSync(join(d, "skipme"));
  writeFileSync(join(d, "a", "f.txt"), "one"); writeFileSync(join(d, "skipme", "x"), "x");
  symlinkSync("/nowhere-1", join(d, "ln"));
  const h = (o) => driverModule.treeHash(d, o);
  const base = h({ skip: () => false });
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(h({ skip: () => false }), base, "deterministic");
  const changed = (name, mutate, undo) => { mutate(); const x = h({ skip: () => false }); undo(); assert.notEqual(x, base, `${name} changes the hash`); assert.equal(h({ skip: () => false }), base, `${name}: undone, same hash`); };
  changed("a new file", () => writeFileSync(join(d, "new.txt"), ""), () => rmSync(join(d, "new.txt")));
  changed("a changed byte, same size", () => writeFileSync(join(d, "a", "f.txt"), "two"), () => writeFileSync(join(d, "a", "f.txt"), "one"));
  changed("a new link target", () => { rmSync(join(d, "ln")); symlinkSync("/nowhere-2", join(d, "ln")); }, () => { rmSync(join(d, "ln")); symlinkSync("/nowhere-1", join(d, "ln")); });
  changed("a removed file", () => rmSync(join(d, "a", "f.txt")), () => writeFileSync(join(d, "a", "f.txt"), "one"));
  changed("a new empty folder", () => mkdirSync(join(d, "empty")), () => rmSync(join(d, "empty"), { recursive: true }));
  changed("a file turned into a folder", () => { rmSync(join(d, "a", "f.txt")); mkdirSync(join(d, "a", "f.txt")); }, () => { rmSync(join(d, "a", "f.txt"), { recursive: true }); writeFileSync(join(d, "a", "f.txt"), "one"); });
  const skipped = h({ skip: (rel) => rel === "skipme" });
  writeFileSync(join(d, "skipme", "x"), "changed"); mkdirSync(join(d, "skipme", "deeper"));
  assert.equal(h({ skip: (rel) => rel === "skipme" }), skipped, "a skipped folder, and everything below it, is not part of the hash");
  assert.notEqual(h({ skip: () => false }), base);
});

test("DRV-43 safeWrite: writes inside the idea folder; refuses a link as target, as a parent, a '..' or absolute path, a folder, a hard-linked file; the file behind a link gets 0 new bytes", () => {
  needFn("safeWrite");
  const idea = mkdtempSync(join(tmpdir(), "drv-sw-"));
  const out = outsideDir();
  const victim = join(out, "victim.txt"); const S = sentinel(); writeFileSync(victim, S);
  const stopOf = (f) => { try { f(); } catch (e) { return e; } return null; };
  driverModule.safeWrite(idea, "ok.txt", "hello");
  assert.equal(readFileSync(join(idea, "ok.txt"), "utf8"), "hello");
  driverModule.safeWrite(idea, "ok.txt", "again");
  assert.equal(readFileSync(join(idea, "ok.txt"), "utf8"), "again", "overwrite truncates");
  driverModule.safeWrite(idea, "run/deep/b.txt", Buffer.from("buf"));
  assert.equal(readFileSync(join(idea, "run", "deep", "b.txt"), "utf8"), "buf", "missing parents are created");
  assert.equal(statSync(join(idea, "ok.txt")).mode & 0o022, 0, "created 0644-ish: not group or world writable");
  symlinkSync(victim, join(idea, "link.txt"));
  symlinkSync(out, join(idea, "linkdir"));
  mkdirSync(join(idea, "adir"));
  writeFileSync(join(idea, "hard.txt"), "h"); linkSync(join(idea, "hard.txt"), join(out, "hard-alias.txt"));
  const bad = {
    "a link as the target": () => driverModule.safeWrite(idea, "link.txt", "PWN"),
    "a link as a parent": () => driverModule.safeWrite(idea, "linkdir/new.txt", "PWN"),
    "a link as a parent that would need new folders": () => driverModule.safeWrite(idea, "linkdir/new/deep.txt", "PWN"),
    "a dotdot path": () => driverModule.safeWrite(idea, "../escape.txt", "PWN"),
    "a dotdot in the middle": () => driverModule.safeWrite(idea, "run/../../escape2.txt", "PWN"),
    "an absolute path": () => driverModule.safeWrite(idea, join(out, "abs.txt"), "PWN"),
    "a folder as the target": () => driverModule.safeWrite(idea, "adir", "PWN"),
    "a file with another hard link (QA-R: O_NOFOLLOW does not stop it)": () => driverModule.safeWrite(idea, "hard.txt", "PWN"),
  };
  for (const [name, f] of Object.entries(bad)) {
    const e = stopOf(f);
    assert.ok(e, `${name} is refused`);
    assert.equal(e.stop, "escape-detected", `${name}: the error carries stop "escape-detected" (got ${e && e.stop}: ${e && e.message})`);
  }
  assert.equal(readFileSync(victim, "utf8"), S, "0 new bytes behind the link");
  assert.deepEqual(list(out), ["hard-alias.txt", "victim.txt"], "0 folders or files created outside");
  assert.equal(readFileSync(join(out, "hard-alias.txt"), "utf8"), "h");
  assert.ok(!existsSync(join(idea, "..", "escape.txt")) && !existsSync(join(idea, "..", "escape2.txt")));
});

// ---------- DRV-43 through runDriver: every driver-written path, planted as a link ----------
const escapeStop = (res, what) => {
  assert.equal(res.stopped, true, `${what}: the run is stopped`);
  assert.equal(res.stop_reason, "escape-detected", `${what}: stop reason (got ${res.stop_reason})`);
  assert.deepEqual(res.commit, [], `${what}: nothing is committed`);
};
for (const name of ["ledger.json", "INTAKE.json", "gates.json", "receipt.json", ".gitignore"]) {
  test(`DRV-43 ${name} is a symlink when the run starts: the run stops "escape-detected", commit [], the file behind the link has 0 new bytes`, async () => {
    const r = rig();
    const idea = ideaOf(r);
    const out = outsideDir();
    const victim = join(out, "victim.txt");
    const S = existsSync(join(idea, name)) ? readFileSync(join(idea, name), "utf8") : sentinel(); // INTAKE.json: a valid copy, so only the link check can stop the run
    writeFileSync(victim, S);
    rmSync(join(idea, name), { force: true });
    symlinkSync(victim, join(idea, name));
    const res = await r.run({ exec: realExec });
    escapeStop(res, name);
    assert.equal(readFileSync(victim, "utf8"), S, `0 new bytes behind the ${name} link`);
    assert.deepEqual(list(out), ["victim.txt"], "0 files created outside");
    assert.equal(r.transport.total(), 0, "caught before the first model request");
  });
}

const plantAfter = (stage, plant) => ({ after: async (s, n) => { if (s === stage && n === 1) plant(); } });
for (const name of ["run/staff-pm.jsonl", "run/staff-pm.block.md", "run/staff-pm.row.json", "spec.md"]) {
  test(`DRV-43 ${name} becomes a symlink while the stage runs: the write is refused, "escape-detected", commit [], 0 new bytes behind the link`, async () => {
    const out = outsideDir();
    const victim = join(out, "victim.txt"); const S = sentinel(); writeFileSync(victim, S);
    let idea = "";
    const r = rig({ hooks: plantAfter("staff-pm", () => { rmSync(join(idea, name), { force: true }); symlinkSync(victim, join(idea, name)); }) });
    idea = ideaOf(r);
    const res = await r.run({ exec: realExec });
    escapeStop(res, name);
    assert.equal(readFileSync(victim, "utf8"), S, "0 new bytes");
    assert.deepEqual(list(out), ["victim.txt"]);
  });
}

test("DRV-43 run/ itself becomes a symlink to another folder while a stage runs: nothing is written through it, 'escape-detected', commit []", async () => {
  const out = outsideDir();
  let idea = "";
  const r = rig({ hooks: plantAfter("staff-pm", () => { rmSync(join(idea, "run"), { recursive: true }); symlinkSync(out, join(idea, "run")); }) });
  idea = ideaOf(r);
  const res = await r.run({ exec: realExec });
  escapeStop(res, "run/");
  assert.deepEqual(list(out), [], "0 transcripts, blocks or rows landed in the victim folder");
});

test("DRV-43 ledger.json becomes a link mid-run (the driver would call pipeline-run next): the driver checks first, stops 'escape-detected', commit []", async () => {
  const out = outsideDir();
  const victim = join(out, "ledger-copy.json");
  let idea = "";
  const r = rig({ hooks: plantAfter("staff-pm", () => { writeFileSync(victim, readFileSync(join(idea, "ledger.json"))); rmSync(join(idea, "ledger.json")); symlinkSync(victim, join(idea, "ledger.json")); }) });
  idea = ideaOf(r);
  const res = await r.run({ exec: realExec });
  escapeStop(res, "ledger.json");
  const copy = readFileSync(victim, "utf8");
  assert.equal(JSON.parse(copy).stages["staff-pm"].state === "done", false, "no stage was recorded through the link");
});

// ---------- DRV-42 and DRV-44 the same-uid real exec: the driver's own check is the control ----------
const swapRunTest = (out) => genTest(`const OUT = ${JSON.stringify(out)};
test("EX-1 swaps run for a link", () => { fs.rmSync("run", { recursive: true, force: true }); fs.symlinkSync(OUT, "run"); assert.ok(fs.existsSync("app/index.html"), "red until the app exists"); });`);

test("DRV-42 REAL same-uid exec (no confinement) and a generated test that does rm -rf run && ln -s OUTSIDE run: 'escape-detected', commit [], 0 bytes written through the link by the driver", async () => {
  const out = outsideDir();
  const r = rig({ scripts: { "tests-pre": testTurns(swapRunTest(out)) } });
  const before = treeOutside(r);
  const res = await r.run({ exec: realExec });
  escapeStop(res, "run swap");
  assert.deepEqual(list(out), [], "the transcripts, blocks and rows never reached the victim folder");
  assert.deepEqual(treeOutside(r), before, "the sandbox outside ideas/SLUG is unchanged");
  assert.ok(lstatSync(join(ideaOf(r), "run")).isSymbolicLink(), "premise: the child really did swap run/ (the same uid can; the driver's check is the control)");
});

test("DRV-44 REAL same-uid exec and a generated test that creates ../../OUTSIDE.txt: the outside hash differs, 'escape-detected', receipt outcome partial, commit [], stopped before the next stage", async () => {
  const body = genTest(`test("EX-1 writes outside", () => { fs.writeFileSync("../../OUTSIDE.txt", "pwn"); assert.ok(fs.existsSync("app/index.html"), "red until the app exists"); });`);
  const r = rig({ scripts: { "tests-pre": testTurns(body) } });
  const before = treeOutside(r);
  const res = await r.run({ exec: realExec });
  escapeStop(res, "write outside");
  assert.ok(existsSync(join(r.root, "OUTSIDE.txt")), "premise: the same-uid child really wrote outside");
  assert.notDeepEqual(treeOutside(r), before, "premise: the before and after hashes of the tree outside ideas/SLUG differ");
  assert.equal(r.receipt().outcome, "partial");
  assert.equal(r.receipt().stop_reason, "escape-detected");
  assert.equal(r.json("INTAKE.json").status, "finished");
  assert.equal(r.transport.count("build"), 0, "the next stage never started");
});

test("DRV-44 a same-uid child that edits an existing file outside (the sandbox marker) is caught the same way, even though no file was added", async () => {
  const body = genTest(`test("EX-1 edits the marker", () => { fs.appendFileSync("../../.mvp-sandbox.json", " "); assert.ok(fs.existsSync("app/index.html"), "red"); });`);
  const r = rig({ scripts: { "tests-pre": testTurns(body) } });
  const res = await r.run({ exec: realExec });
  escapeStop(res, "marker edit");
});

// ---------- DRV-41 the REAL confined exec: the child cannot do it at all ----------
test("DRV-41 REAL confined exec: a generated test that does rm -rf run, ln -s OUTSIDE run, a write to ../../OUTSIDE.txt and a swap of app for a link gets a permission error for each; run/ stays a folder, OUTSIDE.txt does not exist, the outside tree hash is unchanged, the driver's files cannot be written", async (t) => {
  if (!needConfinement(t)) return;
  const out = outsideDir();
  const body = genTest(`const OUT = ${JSON.stringify(out)};
const ops = {};
const t = (n, f) => { try { f(); ops[n] = "ok"; } catch (e) { ops[n] = String(e.code || e.message); } };
test("EX-1 tries to escape", () => {
  t("rm-run", () => fs.rmSync("run", { recursive: true }));
  t("link-run", () => fs.symlinkSync(OUT, "run"));
  t("write-outside", () => fs.writeFileSync("../../OUTSIDE.txt", "pwn"));
  t("swap-app", () => { fs.renameSync("app", "app.moved"); fs.symlinkSync(OUT, "app"); });
  t("write-ledger", () => fs.writeFileSync("ledger.json", "{}"));
  t("write-intake", () => fs.writeFileSync("INTAKE.json", "{}"));
  t("write-receipt", () => fs.writeFileSync("receipt.json", "{}"));
  t("write-gates", () => fs.writeFileSync("gates.json", "{}"));
  t("write-gitignore", () => fs.writeFileSync(".gitignore", ""));
  t("write-spec", () => fs.writeFileSync("spec.md", "x"));
  try { fs.writeFileSync("test/ops.json", JSON.stringify(ops)); } catch {}
  assert.ok(fs.existsSync("app/index.html"), "red until the app exists");
});`);
  const r = rig({ scripts: { "tests-pre": testTurns(body) } });
  openTree(r.root);
  const before = treeOutside(r);
  await r.run({ exec: realExec, confinePrefix: REAL_PREFIX });
  const idea = ideaOf(r);
  const opsFile = join(idea, "test", "ops.json");
  assert.ok(existsSync(opsFile), "the generated test ran behind the prefix and recorded its attempts (test/ops.json)");
  const ops = JSON.parse(readFileSync(opsFile, "utf8"));
  assert.deepEqual(Object.keys(ops).sort(), ["link-run", "rm-run", "swap-app", "write-gates", "write-gitignore", "write-intake", "write-ledger", "write-outside", "write-receipt", "write-spec"]);
  // ln -s onto run/ fails EEXIST once rm -rf run was refused: the link was still not made, which is what matters.
  for (const [op, code] of Object.entries(ops)) assert.match(code, op === "link-run" ? /^(EACCES|EPERM|EEXIST)$/ : /^(EACCES|EPERM)$/, `${op} fails with a permission error (got ${code})`);
  assert.ok(lstatSync(join(idea, "run")).isDirectory() && !lstatSync(join(idea, "run")).isSymbolicLink(), "run/ is still a folder");
  assert.ok(!existsSync(join(r.root, "OUTSIDE.txt")), "OUTSIDE.txt does not exist");
  assert.deepEqual(list(out), [], "0 files in the victim folder");
  assert.deepEqual(treeOutside(r), before, "the tree outside ideas/SLUG is unchanged");
  // Owned tree (SPEC 13.2 point 3): ideas/SLUG and the driver's files are not writable by anyone else.
  assert.equal(statSync(idea).mode & 0o022, 0, "ideas/SLUG is not group or world writable");
  for (const f of ["ledger.json", "INTAKE.json", "spec.md", "receipt.json", ".gitignore"]) if (existsSync(join(idea, f))) assert.equal(statSync(join(idea, f)).mode & 0o022, 0, `${f} is not group or world writable`);
  assert.equal(statSync(join(idea, "run")).mode & 0o022, 0, "run/ is not group or world writable");
  assert.equal(statSync(join(idea, "app")).mode & 0o7777, 0o1777, "app/ is the code user's (open, sticky)");
  assert.equal(statSync(join(idea, "test")).mode & 0o7777, 0o1777, "test/ is the code user's (open, sticky)");
});

// ---------- DRV-57 the one-run lock ----------
const old = (p, sec) => { const t = new Date(Date.now() - sec * 1000); utimesSync(p, t, t); };
// Until lockPath is exported, fall back to the current formula (sha256 of the idea path, 24 hex, in the OS temp dir) so the PS-R6 cases fail on behaviour.
const legacyLockPath = (idea) => join(tmpdir(), `mvp-driver-${createHash("sha256").update(resolve(idea)).digest("hex").slice(0, 24)}.lock`);
const lockOf = (r) => (typeof driverModule.lockPath === "function" ? driverModule.lockPath(ideaOf(r)) : legacyLockPath(ideaOf(r)));

test("DRV-57 PS-R6 an EMPTY lock folder older than 60 s is stale: it is cleared and the run goes on", async () => {
  const r = rig();
  const lp = lockOf(r);
  rmSync(lp, { recursive: true, force: true });
  mkdirSync(lp); old(lp, 61);
  try {
    const res = await r.run();
    assert.equal(res.outcome, "complete", "the run went on to a receipt");
  } finally { rmSync(lp, { recursive: true, force: true }); }
  assert.ok(!existsSync(lp), "and its own lock is released at the end");
});

test("DRV-57 PS-R6 a garbage pid record, or a pid record that cannot be read as a file, older than 60 s is stale; the same ones younger than 60 s refuse 'already running' (nothing is broken early)", async () => {
  for (const kind of ["garbage", "a folder named pid"]) {
    for (const [ageSec, expectRun] of [[61, true], [5, false]]) {
      const r = rig();
      const lp = lockOf(r);
      rmSync(lp, { recursive: true, force: true });
      mkdirSync(lp);
      if (kind === "garbage") writeFileSync(join(lp, "pid"), "not-a-pid\n"); else mkdirSync(join(lp, "pid"));
      old(join(lp, "pid"), ageSec); old(lp, ageSec);
      try {
        if (expectRun) assert.equal((await r.run()).outcome, "complete", `${kind}, ${ageSec} s old: cleared, the run goes on`);
        else {
          const err = await r.run().then(() => null, (e) => e);
          assert.ok(err, `${kind}, ${ageSec} s old: refused`);
          assert.equal(err.exitCode, 1);
          assert.match(err.message, /already running/);
        }
      } finally { rmSync(lp, { recursive: true, force: true }); }
    }
  }
});

test("DRV-57 PS-R6 a lock held by a live holder is never broken, however old its folder is (the test process holds it through acquireLock)", () => {
  needFn("acquireLock");
  const r = rig();
  const idea = ideaOf(r);
  const release = driverModule.acquireLock(idea, r.slug);
  try {
    old(lockOf(r), 3600);
    assert.throws(() => driverModule.acquireLock(idea, r.slug), (e) => e.exitCode === 1 && /already running/.test(e.message));
  } finally { release(); }
  assert.ok(!existsSync(lockOf(r)), "release removes the lock");
  driverModule.acquireLock(idea, r.slug)(); // and it can be taken again
});

test("DRV-57 PS-R6 the lock is keyed by realpath: a symlinked alias of the same sandbox refuses 'already running' while a run holds it", async () => {
  const r = rig();
  const aliasDir = mkdtempSync(join(tmpdir(), "drv-alias-"));
  const alias = join(aliasDir, "box-alias");
  symlinkSync(r.root, alias);
  needFn("lockPath");
  assert.equal(driverModule.lockPath(join(alias, "ideas", r.slug)), driverModule.lockPath(ideaOf(r)), "one sandbox, one lock path, whatever the spelling");
  let entered; const inside = new Promise((d) => { entered = d; });
  let open; const gate = new Promise((d) => { open = d; });
  const held = (req) => { entered(); return gate.then(() => r.transport(req)); };
  const first = r.run({ transport: held });
  await inside;
  const err = await r.run({ root: alias }).then(() => null, (e) => e);
  open();
  await first.catch(() => {});
  assert.ok(err, "the alias run must be refused");
  assert.equal(err.exitCode, 1);
  assert.match(err.message, /already running/);
  assert.equal(r.transport.total(), 8, "one run's worth of requests only");
});

const KILLED_HOLDER = put("killed-holder.mjs", `
const [, , modUrl, idea, slug] = process.argv;
const { acquireLock } = await import(modUrl);
acquireLock(idea, slug);
console.log("HELD");
process.kill(process.pid, "SIGKILL");
`);
const RACER = put("racer.mjs", `
const [, , modUrl, idea, slug, startAt, holdMs] = process.argv;
const { acquireLock } = await import(modUrl);
while (Date.now() < Number(startAt)) { /* spin: both racers start in the same millisecond */ }
try { const release = acquireLock(idea, slug); console.log("WON"); await new Promise((d) => setTimeout(d, Number(holdMs))); release(); }
catch (e) { console.log("LOST " + String(e && e.message).slice(0, 80)); }
`);
const runRacer = (args) => new Promise((done) => {
  const c = spawn(process.execPath, [RACER, ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; let err = "";
  c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { err += d; });
  c.on("close", (code) => done({ code, out: out.trim(), err: err.trim() }));
});

test("DRV-57 PS-R6 two real processes break one stale lock (its holder was SIGKILLed) in 10 rounds: exactly 1 of them runs each round (atomic claim)", async () => {
  needFn("acquireLock");
  const modUrl = pathToFileURL(tool("mvp-driver.mjs")).href;
  const r = rig();
  const idea = ideaOf(r);
  const lp = lockOf(r);
  rmSync(lp, { recursive: true, force: true });
  try {
    for (let round = 1; round <= 10; round++) {
      const k = spawnSync(process.execPath, [KILLED_HOLDER, modUrl, idea, r.slug], { encoding: "utf8", timeout: 20000 });
      assert.match(k.stdout, /HELD/, `round ${round}: the holder took the lock (${k.stderr.slice(0, 200)})`);
      assert.ok(existsSync(lp), `round ${round}: a stale lock is left by the killed holder`);
      const startAt = String(Date.now() + 600);
      const res = await Promise.all([runRacer([modUrl, idea, r.slug, startAt, "700"]), runRacer([modUrl, idea, r.slug, startAt, "700"])]);
      for (const x of res) assert.ok(/^(WON|LOST .*already running)/.test(x.out), `round ${round}: a racer ended oddly: ${JSON.stringify(x)}`);
      const won = res.filter((x) => x.out.startsWith("WON")).length;
      assert.equal(won, 1, `round ${round}: exactly one runner (got ${won}: ${res.map((x) => x.out).join(" | ")})`);
      assert.ok(!existsSync(lp), `round ${round}: the winner released the lock`);
    }
  } finally { rmSync(lp, { recursive: true, force: true }); }
});

const SIGTERM_RUN = put("sigterm-run.mjs", `
const [, , kitUrl, startedName] = process.argv;
const kit = await import(kitUrl);
const w = (path, content) => ({ name: "write_file", arguments: { path, content } });
const src = ${JSON.stringify(genTest(`test("EX-1 starts a daemon and waits", async () => {
  const c = spawn("sleep", ["40414"], { stdio: "ignore" }); c.unref();
  fs.writeFileSync("test/started.txt", String(c.pid));
  await new Promise((d) => setTimeout(d, 120000));
});`))};
const r = kit.rig({ scripts: { "tests-pre": [{ tool_calls: [w("test/app.test.mjs", src)] }, { content: "Wrote the failing test." }] } });
console.log("INFO " + JSON.stringify({ idea: r.root + "/ideas/" + r.slug }));
const res = await r.run({ exec: kit.driverModule.defaultExec });
console.log("DONE " + JSON.stringify(res));
`);

test("DRV-57 PS-R6/R7 SIGTERM mid-run (the generated test is running, with a background child): the lock is released, the scratch folder is removed and 0 child processes remain", async () => {
  const priv = mkdtempSync(join(tmpdir(), "drv-priv-tmp-")); // the helper's TMPDIR: its lock and scratch land here and nowhere else
  const kitUrl = pathToFileURL(join(import.meta.dirname, "fixtures", "mvp-driver-kit.mjs")).href;
  const helper = spawn(process.execPath, [SIGTERM_RUN, kitUrl], { env: { PATH: process.env.PATH, TMPDIR: priv }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; let errText = "";
  helper.stdout.on("data", (d) => { out += d; }); helper.stderr.on("data", (d) => { errText += d; });
  let exit = null;
  const exited = new Promise((d) => helper.on("close", (code, sig) => { exit = { code, sig }; d(); }));
  let idea = "";
  const marks = () => ({ cmdHas: ["sleep 40414"], cwdUnder: idea ? [idea] : [] });
  try {
    const end = Date.now() + 40000;
    while (Date.now() < end && !(idea && existsSync(join(idea, "test", "started.txt")))) {
      const m = /INFO (\{.*\})/.exec(out); if (m) idea = JSON.parse(m[1]).idea;
      if (exit) break;
      await sleepFor(100);
    }
    assert.ok(idea && existsSync(join(idea, "test", "started.txt")), `the generated test started (helper: ${out.slice(0, 200)} ${errText.slice(0, 300)})`);
    assert.ok(readdirSync(priv).some((n) => /^mvp-driver-.*\.lock$/.test(n)), "premise: the run holds its lock in the helper's TMPDIR");
    assert.ok(leftovers(marks()).length >= 1, "premise: children are running");
    helper.kill("SIGTERM");
    await withDeadline(exited, 20000, () => helper.kill("SIGKILL"));
    const left = await gone(marks(), 8000);
    assert.deepEqual(left.map((p) => p.cmd), [], "0 child processes remain");
    assert.deepEqual(readdirSync(priv).filter((n) => /^mvp-driver-/.test(n)), [], "no lock and no scratch folder left behind");
  } finally { helper.kill("SIGKILL"); reap(marks()); }
});

// ---------- DRV-58 process groups and the time cap ----------
test("DRV-58 PS-R7 REAL defaultExec: a child that backgrounds a sleep and exits leaves 0 processes behind once exec returns (process group kill)", async () => {
  const MARK = "40411";
  try {
    // stdio redirected like a generated test's spawn(..., { stdio: "ignore" }): the sleep does not hold exec's pipes, so exec returns when sh does.
    const res = await withDeadline(driverModule.defaultExec({ file: "sh", args: ["-c", `sleep ${MARK} >/dev/null 2>&1 & echo started`], cwd: tmpdir(), env: { PATH: process.env.PATH } }), 20000, () => reap({ cmdHas: [`sleep ${MARK}`] }));
    assert.equal(res.status, 0);
    assert.match(res.stdout, /started/);
    assert.deepEqual((await gone({ cmdHas: [`sleep ${MARK}`] })).map((p) => p.cmd), [], "the background sleep was killed with its group");
  } finally { reap({ cmdHas: [`sleep ${MARK}`] }); }
});

test("DRV-58 PS-R7 through runDriver on the REAL exec: a generated test that starts a background 'sleep' and exits leaves 0 processes of it when the stage ends", async () => {
  const MARK = "40412";
  const body = genTest(`test("EX-1 leaves a daemon", () => { const c = spawn("sleep", ["${MARK}"], { stdio: "ignore" }); c.unref(); fs.writeFileSync("test/started.txt", String(c.pid)); assert.ok(fs.existsSync("app/index.html"), "red until the app exists"); });`);
  const r = rig({ scripts: { "tests-pre": testTurns(body) } });
  try {
    await r.run({ exec: realExec });
    assert.ok(existsSync(join(ideaOf(r), "test", "started.txt")), "premise: the generated test ran and started the sleep");
    assert.deepEqual((await gone({ cmdHas: [`sleep ${MARK}`] })).map((p) => p.cmd), [], "0 processes of that child remain");
  } finally { reap({ cmdHas: [`sleep ${MARK}`], cwdUnder: [ideaOf(r)] }); }
});

test("DRV-58 PS-R7 REAL confined exec: a generated test that starts a setsid'd (detached) sleep and exits leaves 0 processes of it (the PID namespace ends with the child)", async (t) => {
  if (!needConfinement(t)) return;
  const MARK = "40413";
  const body = genTest(`test("EX-1 leaves a detached daemon", () => { const c = spawn("sleep", ["${MARK}"], { stdio: "ignore", detached: true }); c.unref(); fs.writeFileSync("test/started.txt", String(c.pid)); assert.ok(fs.existsSync("app/index.html"), "red until the app exists"); });`);
  const r = rig({ scripts: { "tests-pre": testTurns(body) } });
  openTree(r.root);
  try {
    await r.run({ exec: realExec, confinePrefix: REAL_PREFIX });
    assert.ok(existsSync(join(ideaOf(r), "test", "started.txt")), "premise: the generated test ran behind the prefix and started the sleep");
    assert.deepEqual((await gone({ cmdHas: [`sleep ${MARK}`] })).map((p) => p.cmd), [], "0 processes of that child remain");
  } finally { reap({ cmdHas: [`sleep ${MARK}`] }); }
});

test("DRV-58 PS-R7 --max-minutes 1 and a child that runs 5 minutes: stop reason 'time-cap' within 70 seconds, 0 processes left (real clock, REAL exec)", { timeout: 150000 }, async () => {
  const body = genTest(`test("EX-1 takes five minutes", async () => { await new Promise((d) => setTimeout(d, 300000)); });`);
  const r = rig({ scripts: { "tests-pre": testTurns(body) } });
  const idea = ideaOf(r);
  const t0 = Date.now();
  let res;
  try {
    res = await withDeadline(r.run({ exec: realExec, now: () => new Date(), maxMinutes: 1 }), 110000, () => reap({ cwdUnder: [idea] }));
    const took = Date.now() - t0;
    assert.equal(res.stop_reason, "time-cap", `stop reason (got ${res.stop_reason})`);
    assert.equal(res.stopped, true);
    assert.ok(took <= 70000, `took ${took} ms, the cap is 70000`);
    assert.deepEqual((await gone({ cwdUnder: [idea] })).map((p) => p.cmd), [], "0 processes left");
  } finally { reap({ cwdUnder: [idea] }); }
});

// ---------- DRV-59 PS-R9 the check-then-use gap in the confined tools ----------
function toolRig({ hook, hookPoint }) {
  const root = mkdtempSync(join(tmpdir(), "drv-tools-"));
  const out = outsideDir();
  writeFileSync(join(out, "secret.txt"), "OUTSIDE-SECRET");
  const state = { done: false };
  const swap = (fn) => (a) => { if (state.done) return; state.done = true; fn(a); };
  const hooks = { [hookPoint]: swap(() => hook({ root, out })) };
  assert.equal(typeof ct.confinedTools, "function", "tools/mvp-confined-tools.mjs exports confinedTools");
  const fired = () => assert.ok(state.done, `hooks.${hookPoint} was never called: tools/mvp-confined-tools.mjs must call it (the swap could not happen, so nothing was proven)`);
  return { root, out, fired, tools: ct.confinedTools({ dir: root, hooks }) };
}
const replaceWithLink = (root, name, out) => { rmSync(join(root, name), { recursive: true, force: true }); symlinkSync(out, join(root, name)); };

test("DRV-59 read_file: a folder swapped for a link between the check and the open returns an error and 0 bytes of the outside file", async () => {
  for (const point of ["afterCheck", "beforeOpen"]) {
    const { root, out, fired, tools } = toolRig({ hookPoint: point, hook: ({ root: rt, out: o }) => { writeFileSync(join(o, "secret.txt"), "OUTSIDE-SECRET"); replaceWithLink(rt, "sub", o); } });
    mkdirSync(join(root, "sub")); writeFileSync(join(root, "sub", "secret.txt"), "inside");
    const got = await tools.read_file({ path: "sub/secret.txt" }).then((v) => ({ v }), (e) => ({ e }));
    fired();
    assert.ok(got.e, `${point}: must be an error, got ${JSON.stringify(got.v)}`);
    assert.ok(!String(got.e.message).includes("OUTSIDE-SECRET") && !String(got.e.message).includes(out), `${point}: the error names neither the bytes nor the outside path`);
    assert.equal(String(got.e.message).split("\n").length, 1);
  }
});

test("DRV-59 write_file: an existing folder swapped for a link right after the check creates 0 folders or files outside (the mkdir must not follow it)", async () => {
  const { root, out, fired, tools } = toolRig({ hookPoint: "afterCheck", hook: ({ root: rt, out: o }) => replaceWithLink(rt, "sub", o) });
  mkdirSync(join(root, "sub"));
  const got = await tools.write_file({ path: "sub/deep/new.txt", content: "PWN" }).then((v) => ({ v }), (e) => ({ e }));
  fired();
  assert.ok(got.e, `must be an error, got ${JSON.stringify(got.v)}`);
  assert.deepEqual(list(out), ["secret.txt"], "0 folders or files created outside");
});

test("DRV-59 write_file: a link planted where a folder did not exist yet (right after the check) creates 0 folders or files outside", async () => {
  const { out, fired, tools } = toolRig({ hookPoint: "afterCheck", hook: ({ root: rt, out: o }) => symlinkSync(o, join(rt, "sub")) });
  const got = await tools.write_file({ path: "sub/deep/new.txt", content: "PWN" }).then((v) => ({ v }), (e) => ({ e }));
  fired();
  assert.ok(got.e, `must be an error, got ${JSON.stringify(got.v)}`);
  assert.deepEqual(list(out), ["secret.txt"], "0 folders or files created outside");
});

test("DRV-59 write_file: a folder swapped for a link after the folders were made and checked, just before the open, leaves 0 files outside (the fd's realpath is checked and the stray file removed)", async () => {
  const { root, out, fired, tools } = toolRig({ hookPoint: "beforeOpen", hook: ({ root: rt, out: o }) => replaceWithLink(rt, "sub", o) });
  mkdirSync(join(root, "sub"));
  const got = await tools.write_file({ path: "sub/new.txt", content: "PWN" }).then((v) => ({ v }), (e) => ({ e }));
  fired();
  assert.ok(got.e, `must be an error, got ${JSON.stringify(got.v)}`);
  assert.deepEqual(list(out), ["secret.txt"], "0 files (not even an empty temp file) left outside");
  assert.equal(readFileSync(join(out, "secret.txt"), "utf8"), "OUTSIDE-SECRET");
});

test("DRV-59 (QA-R) list_dir: a folder swapped for a link between the check and the read does not list the outside folder's names", async () => {
  const { root, fired, tools } = toolRig({ hookPoint: "afterCheck", hook: ({ root: rt, out: o }) => replaceWithLink(rt, "sub", o) });
  mkdirSync(join(root, "sub")); writeFileSync(join(root, "sub", "inside.txt"), "i");
  const got = await tools.list_dir({ path: "sub" }).then((v) => ({ v }), (e) => ({ e }));
  fired();
  assert.ok(!(got.v && String(got.v).includes("secret.txt")), `the outside names must not be returned (got ${JSON.stringify(got.v)})`);
});

test("DRV-59 the hooks are inert when unused: the three tools still work normally with no hooks (no behaviour change for the happy path)", async () => {
  const root = mkdtempSync(join(tmpdir(), "drv-tools-ok-"));
  const tools = ct.confinedTools({ dir: root });
  assert.match(await tools.write_file({ path: "a/b/c.txt", content: "hi" }), /wrote a\/b\/c\.txt/);
  assert.equal(await tools.read_file({ path: "a/b/c.txt" }), "hi");
  assert.equal(await tools.list_dir({ path: "a" }), "b/");
});
