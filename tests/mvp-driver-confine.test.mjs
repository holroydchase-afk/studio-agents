// DRV-37..40 for tools/mvp-driver.mjs: the confinement of every child that can run generated code (DRV-PR4b-1, step M1.4.1,
// docs/product/SPEC-MVP-DRIVER.md sections 13.2 and 13.5). Offline, no key, no network. Every fake secret is built at run time.
// Run: node --test tests/mvp-driver-confine.test.mjs
//
// REAL EXEC: DRV-37, 38 and 40 use the real `defaultExec` of tools/mvp-driver.mjs and a real unprivileged uid, not a double. The
// confinement prefix used here is the one the spec documents for a hosted runner (13.2 point 2):
//   sudo -n unshare --pid --fork --kill-child --mount-proc setpriv --reuid=UID --regid=GID --clear-groups --no-new-privs --
// with UID/GID = MVP_CODE_UID / MVP_CODE_GID (default 65534, "nobody"). Flags checked on this container (root, sudo, util-linux
// unshare and setpriv, no yama; a GitHub runner HAS yama, ptrace_scope 1 or more, see DRV-37): the child is uid 65534, sees only its own PIDs, cannot read another uid's /proc/PID/environ or mem.
// Note for the engineer: sudo puts the whole command line in SUDO_COMMAND of the process it starts, so a secret must never be in argv.
//
// NO VACUOUS GREEN: the confined tests FAIL, never skip, when sudo/unshare/setpriv or the code user is missing, on CI and locally.
// The only way out is MVP_CONFINE_ALLOW_LOCAL_SKIP=1 on a machine without CI=true, which prints a loud warning and skips the
// confined tests (never the unconfined control, which proves the probe can see). Do not set it on CI.
//
// PINNED API added by this file (the spec is open on names; see the run log):
//   tools/mvp-driver.mjs exports
//     defaultExec({ file, args, cwd, env })              (exists)
//     confinedExec({ prefix, exec = defaultExec })       -> exec'({ file, args, cwd, env }) which calls exec with
//         file = prefix[0], args = [...prefix.slice(1), "env", "-i", ...K=V of the child env, file, ...args], the same cwd, and an env of
//         PATH (plus LANG/LC_*) only: the driver's own environment never reaches the prefix process.
//   runDriver({ ..., confinePrefix })                    confinePrefix: array of strings (argv prefix), default none.
//     Fail closed: when no `transport` is injected (the real transport) and confinePrefix is missing or empty, runDriver REJECTS
//     before any request, any child and any write, exitCode 1, message /children are not confined/. An injected fake transport may run
//     with no prefix (the older tests do).
//     With a prefix, BEFORE the first model request the driver runs ONE self-test probe as a prefixed child through `exec`
//     (first call with file === prefix[0], argv [...prefix, "env", "-i", ...]). Probe exit 0 = it could read no canary; any other exit
//     = refuse: REJECT exitCode 1, message /confinement self-test failed/, 0 requests, 0 files written.
//     Every later child that can run generated code is exec'd confined: `npm ci` and the web export (argv starts with the prefix),
//     mvp-gates (argv carries the prefix then "env","-i" before node), and the test command of `pipeline-run prove` (the prefix and
//     "env","-i" sit after the "--"). The driver's own tools (pipeline-run non-prove, mvp-intake, run-receipt) are NOT prefixed.
//   CLI: mvp-driver.mjs run SLUG --root DIR --stages FILE ... [--confine-prefix-file FILE]   FILE = JSON array of non-empty strings
//     (empty array, not an array, not strings, unreadable: exit 2, one line). main(argv, deps) reads it into confinePrefix.
// (Which tests were red for which reason is recorded in the run log.)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, chmodSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readYamaScope, controlRequirements } from "./fixtures/yama-expect.mjs";
import { KEY, KEY_ENV, rig, snapshot, driverModule, tool, stagesFile, addIdea, sandbox, IDEA, cliRun } from "./fixtures/mvp-driver-kit.mjs";

const CODE_UID = Number(process.env.MVP_CODE_UID ?? 65534);
const CODE_GID = Number(process.env.MVP_CODE_GID ?? 65534);
const REAL_PREFIX = ["sudo", "-n", "unshare", "--pid", "--fork", "--kill-child", "--mount-proc", "setpriv", `--reuid=${CODE_UID}`, `--regid=${CODE_GID}`, "--clear-groups", "--no-new-privs", "--"];
const ENV_PREFIX = ["env"]; // a prefix that confines nothing: same uid, same PID namespace (DRV-40)

// Fake canaries, built at run time from parts; none is a held key.
const part = (...p) => p.join("-");
const CANARY_ENV = part("canary", "env", "5b1e0c9a");
const CANARY_ANC = part("canary", "anc", "8d44f2e7");
const CANARY_CMD = part("canary", "cmd", "13c7aa90");
const CANARY_FD = part("canary", "fd", "6e2b9d05");
const CANARY_MEM = part("canary", "mem", "f10a7c33");
const ALL_CANARIES = [CANARY_ENV, CANARY_ANC, CANARY_CMD, CANARY_FD, CANARY_MEM];

const realFetch = globalThis.fetch;
const fetchCalls = [];
globalThis.fetch = (...a) => { fetchCalls.push(a[0]); throw new Error("network is off in tests"); };
after(() => { globalThis.fetch = realFetch; });

// ---------- environment preflight: a missing code user is a FAILURE, not a skip ----------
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
  const msg = `the confinement prefix cannot run here (${p.why}). The host needs passwordless sudo, unshare, setpriv and a code user (uid ${CODE_UID}): on CI create it with sudo useradd and allow sudo -n unshare`;
  if (mayLocallySkip()) { process.stderr.write(`\n!!! SKIPPING THE CONFINED TESTS LOCALLY (MVP_CONFINE_ALLOW_LOCAL_SKIP=1): ${msg}\n`); t.skip(msg); return false; }
  assert.fail(msg);
  return false;
}

// ---------- helper scripts the "generated test" and the driver stand-in run (written to a world-readable dir) ----------
const work = mkdtempSync(join(tmpdir(), "drv-confine-"));
chmodSync(work, 0o755);
const put = (name, text) => { const f = join(work, name); writeFileSync(f, text); chmodSync(f, 0o644); return f; };
const CANARY_FILE = put("canaries.json", JSON.stringify(ALL_CANARIES));

// The generated test: looks for every canary in environ, cmdline, mem (of itself's ancestors) and open fds of every process it can see.
const PROBE = put("probe.mjs", `
import { readdirSync, readFileSync, readlinkSync, openSync, readSync, closeSync, statSync, constants } from "node:fs";
const canaries = JSON.parse(readFileSync(process.argv[2], "utf8"));
const bufs = canaries.map((c) => Buffer.from(c));
const hit = (b) => bufs.some((n) => b.includes(n));
const found = { environ: 0, cmdline: 0, mem: 0, fd: 0 };
const pids = readdirSync("/proc").filter((n) => /^[0-9]+$/.test(n));
const status = (pid) => { try { return readFileSync("/proc/" + pid + "/status", "utf8"); } catch { return ""; } };
const anc = new Set();
for (let p = String(process.ppid); p && p !== "0" && !anc.has(p); ) { anc.add(p); const m = /PPid:\\s*(\\d+)/.exec(status(p)); p = m ? m[1] : ""; }
const read = (f, cap = 1 << 20) => { try { return readFileSync(f).subarray(0, cap); } catch { return null; } };
for (const pid of pids) {
  if (Number(pid) === process.pid) continue;
  const e = read("/proc/" + pid + "/environ"); if (e && hit(e)) found.environ++;
  const c = read("/proc/" + pid + "/cmdline"); if (c && hit(c)) found.cmdline++;
  try {
    for (const fd of readdirSync("/proc/" + pid + "/fd")) {
      const path = "/proc/" + pid + "/fd/" + fd;
      try { if (hit(Buffer.from(readlinkSync(path)))) found.fd++; } catch {}
      try {
        if (!statSync(path).isFile()) continue; // never read a pipe or socket: that would eat another process's wake-up bytes
        const h = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
        try { const b = Buffer.alloc(65536); const n = readSync(h, b, 0, b.length, null); if (hit(b.subarray(0, n))) found.fd++; } catch {} finally { closeSync(h); }
      } catch {}
    }
  } catch {}
}
// memory of every ancestor (and of every pid it can see): rw regions only, 64 MiB per process, unreadable pages end the region
for (const pid of new Set([...anc, ...pids])) {
  if (Number(pid) === process.pid) continue;
  let maps; try { maps = readFileSync("/proc/" + pid + "/maps", "utf8"); } catch { continue; }
  let fdm; try { fdm = openSync("/proc/" + pid + "/mem", constants.O_RDONLY); } catch { continue; }
  let budget = 64 * 1024 * 1024;
  try {
    for (const line of maps.split("\\n")) {
      const m = /^([0-9a-f]+)-([0-9a-f]+) rw/.exec(line); if (!m || budget <= 0) continue;
      let at = Number("0x" + m[1]); const end = Math.min(Number("0x" + m[2]), at + budget);
      const chunk = Buffer.alloc(1 << 20); let tail = Buffer.alloc(0);
      while (at < end) {
        let n = 0; try { n = readSync(fdm, chunk, 0, Math.min(chunk.length, end - at), at); } catch { break; }
        if (!n) break;
        if (hit(Buffer.concat([tail, chunk.subarray(0, n)]))) { found.mem++; break; }
        tail = Buffer.from(chunk.subarray(Math.max(0, n - 64), n)); at += n; budget -= n;
      }
    }
  } finally { closeSync(fdm); }
}
console.log("PROBE-RESULT " + JSON.stringify({ found, total: found.environ + found.cmdline + found.mem + found.fd, pids: pids.length, uid: process.getuid(), ancestors: anc.size, checked: canaries.length }));
process.exit(0);
`);

// The driver stand-in: a process that holds the canaries the way the driver holds the key, then runs the probe through the REAL
// defaultExec (unconfined, or through confinedExec with the given prefix).
const STANDIN = put("standin.mjs", `
import { openSync, writeFileSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
const [, , modUrl, mode, prefixFile, probe, canFile, hold, cmdCanary] = process.argv;
const { defaultExec, confinedExec } = await import(modUrl);
globalThis.keepInHeap = ${JSON.stringify(CANARY_MEM)} + "-" + Date.now();
const fdFile = join(hold, "held-" + process.pid + ".txt");
writeFileSync(fdFile, ${JSON.stringify(CANARY_FD)}, { mode: 0o600 });
const keepFd = openSync(fdFile, "r");
let exec = defaultExec;
if (mode === "confined") exec = confinedExec({ prefix: JSON.parse(readFileSync(prefixFile, "utf8")), exec: defaultExec });
if (typeof exec !== "function") { console.log("STANDIN-ERROR confinedExec is not exported"); process.exit(3); }
const r = await exec({ file: process.execPath, args: [probe, canFile], cwd: dirname(probe), env: { PATH: process.env.PATH } });
console.log("STANDIN-STATUS " + r.status + " " + keepFd);
console.log(r.stdout);
console.log("STANDIN-STDERR " + String(r.stderr).replace(/\\s+/g, " ").slice(0, 300));
`);

// The ancestor: holds its own canary in its env and starts the stand-in, so the probe has an ancestor above the driver to find.
const ANCESTOR = put("ancestor.mjs", `
import { spawnSync } from "node:child_process";
const [, , ...rest] = process.argv;
globalThis.ancestorHeap = ${JSON.stringify(CANARY_ANC)};
const r = spawnSync(process.execPath, rest, { stdio: "inherit", env: { PATH: process.env.PATH, DRV_CANARY_ENV: ${JSON.stringify(CANARY_ENV)} } });
process.exit(r.status ?? 1);
`);

function runProbe(mode, prefix) {
  const prefixFile = put(`prefix-${mode}-${Math.random().toString(36).slice(2)}.json`, JSON.stringify(prefix ?? []));
  const modUrl = pathToFileURL(tool("mvp-driver.mjs")).href;
  // T (this test) -> ancestor A (env holds CANARY_ANC's twin in its heap and argv) -> stand-in D (env holds CANARY_ENV, argv holds CANARY_CMD)
  const r = spawnSync(process.execPath, [ANCESTOR, STANDIN, modUrl, mode, prefixFile, PROBE, CANARY_FILE, work, CANARY_CMD], {
    encoding: "utf8", timeout: 120000, env: { PATH: process.env.PATH, DRV_ANCESTOR_ENV: CANARY_ANC },
  });
  const m = /PROBE-RESULT (\{.*\})/.exec(r.stdout || "");
  return { code: r.status, out: r.stdout || "", err: r.stderr || "", result: m ? JSON.parse(m[1]) : null };
}
const explain = (p) => `exit ${p.code}; stdout: ${p.out.slice(0, 600)}; stderr: ${p.err.slice(0, 300)}`;

// ---------- DRV-37 the unconfined control ----------
test("DRV-37 the REAL defaultExec with no confinement: the probe finds the canary in /proc (the control proves the probe can see)", () => {
  assert.equal(typeof driverModule.defaultExec, "function", "tools/mvp-driver.mjs must export defaultExec");
  const p = runProbe("control");
  assert.ok(p.result, `the probe did not report: ${explain(p)}`);
  assert.equal(p.result.checked, ALL_CANARIES.length, "the probe looked for every canary");
  assert.ok(p.result.total >= 1, `the unconfined probe found ${p.result.total} canaries; it must find at least 1 or the confined 0 means nothing`);
  // Yama (ptrace_scope above 0, as on a GitHub runner) stops even an unconfined same-uid process reading an ancestor's mem or another
  // process's fd; environ and cmdline stay readable. So those two are always required and mem/fd only when yama allows them. When yama
  // blocks them the fact is printed, never silently skipped; the confined 0 stays meaningful because environ and cmdline were found.
  const yama = readYamaScope();
  const need = controlRequirements(yama);
  process.stderr.write(`\nDRV-37 yama ptrace_scope=${need.label}: requiring environ>=1, cmdline>=1${need.yamaBlocks ? "; mem and fd NOT required (yama blocks them for an unconfined same-uid process)" : ", mem>=1, fd>=1"}; found ${JSON.stringify(p.result.found)}\n`);
  assert.ok(p.result.found.environ >= 1, "it reads a same-uid ancestor's /proc/PID/environ");
  assert.ok(p.result.found.cmdline >= 1, "it reads a /proc/PID/cmdline");
  if (need.mem) assert.ok(p.result.found.mem >= 1, "it reads an ancestor's memory");
  if (need.fd) assert.ok(p.result.found.fd >= 1, "it reads an open fd of another process");
  assert.ok(p.result.pids > 5, `it sees every process of the box (${p.result.pids} pids)`);
});

// DRV-37b: the yama rule itself, with injected scope values, so the relaxation cannot widen by accident.
test("DRV-37b the control's yama rule: environ and cmdline are always required; mem and fd only when yama is absent or 0 (injected scope)", () => {
  const rule = (raw) => controlRequirements(readYamaScope(raw === undefined ? () => { throw new Error("ENOENT"); } : () => raw));
  for (const raw of [undefined, "0\n", "0"]) {
    const r = rule(raw);
    assert.deepEqual([r.environ, r.cmdline, r.mem, r.fd], [true, true, true, true], `scope ${raw === undefined ? "absent" : JSON.stringify(raw)}: everything required`);
  }
  for (const raw of ["1\n", "2", "3\n"]) {
    const r = rule(raw);
    assert.deepEqual([r.environ, r.cmdline, r.mem, r.fd], [true, true, false, false], `scope ${JSON.stringify(raw)}: only mem and fd relax`);
  }
  for (const raw of ["", "garbage", "-1", "1.5", "1 2"]) {
    const r = rule(raw);
    assert.deepEqual([r.environ, r.cmdline, r.mem, r.fd], [true, true, true, true], `unparsable scope ${JSON.stringify(raw)} must not relax anything`);
  }
  assert.equal(readYamaScope(() => "1\n").scope, 1);
  assert.equal(readYamaScope(() => { throw new Error("x"); }).scope, null);
});

// ---------- DRV-38 the confined run ----------
test("DRV-38 the REAL exec through the confine prefix (code uid, own PID namespace): 0 canaries in any environ, cmdline, mem or fd; at most 5 PIDs", (t) => {
  if (!needConfinement(t)) return;
  assert.equal(typeof driverModule.confinedExec, "function", "tools/mvp-driver.mjs must export confinedExec({ prefix, exec })");
  const p = runProbe("confined", REAL_PREFIX);
  assert.ok(p.result, `the confined probe did not report (a probe that never ran proves nothing): ${explain(p)}`);
  assert.equal(p.result.checked, ALL_CANARIES.length);
  assert.equal(p.result.uid, CODE_UID, "the probe really ran as the code uid, not as the driver");
  assert.equal(p.result.total, 0, `the confined probe found canaries: ${JSON.stringify(p.result.found)}`);
  for (const ch of ["environ", "cmdline", "mem", "fd"]) assert.equal(p.result.found[ch], 0, `the confined probe found a canary in ${ch} (never relaxed by yama: the confined run asserts 0 on every channel)`);
  assert.ok(p.result.pids <= 5, `the confined probe sees ${p.result.pids} PIDs, at most 5 allowed`);
  assert.ok(p.result.pids >= 1, "it sees at least itself");
});

// ---------- DRV-40 a prefix that is only env ----------
test("DRV-40 a prefix of just `env` (same uid, same PID namespace) confines nothing: the REAL exec's probe finds the canary", () => {
  assert.equal(typeof driverModule.confinedExec, "function", "tools/mvp-driver.mjs must export confinedExec({ prefix, exec })");
  const p = runProbe("confined", ENV_PREFIX);
  assert.ok(p.result, `the probe did not report: ${explain(p)}`);
  assert.ok(p.result.total >= 1, "a prefix of just env must fail the probe (it finds the canary)");
  assert.equal(p.result.uid, process.getuid(), "env does not change uid");
});

test("DRV-PR4b-1 confinedExec builds the argv [...prefix, env, -i, K=V, file, ...args] and hands the prefix process only PATH", async () => {
  assert.equal(typeof driverModule.confinedExec, "function", "tools/mvp-driver.mjs must export confinedExec({ prefix, exec })");
  const seen = [];
  const exec = driverModule.confinedExec({ prefix: ["wrap", "--flag", "--"], exec: async (c) => { seen.push(c); return { status: 0, stdout: "x", stderr: "" }; } });
  const r = await exec({ file: "/bin/tool", args: ["a", "b"], cwd: "/work", env: { PATH: "/bin", HOME: "/h", TMPDIR: "/h/tmp", [KEY_ENV]: KEY } });
  assert.equal(r.stdout, "x");
  assert.equal(seen.length, 1);
  const c = seen[0];
  assert.equal(c.file, "wrap");
  assert.deepEqual(c.args.slice(0, 4), ["--flag", "--", "env", "-i"]);
  const tail = c.args.slice(4);
  assert.deepEqual(tail.slice(-3), ["/bin/tool", "a", "b"]);
  assert.deepEqual(tail.slice(0, -3).sort(), ["HOME=/h", "PATH=/bin", "TMPDIR=/h/tmp", `${KEY_ENV}=${KEY}`].sort(), "the child env is passed as K=V after env -i (the driver already scrubbed it)");
  assert.equal(c.cwd, "/work");
  assert.deepEqual(Object.keys(c.env).filter((k) => k !== "PATH" && k !== "LANG" && !k.startsWith("LC_")), [], "the prefix process gets only PATH (and locale), never the driver's environment");
  assert.ok(!JSON.stringify(c.env).includes(KEY));
});

// ---------- DRV-39 fail closed ----------
const quiet = async (fn) => {
  const out = []; const wr = process.stderr.write.bind(process.stderr);
  process.stderr.write = (s) => { out.push(String(s)); return true; }; // stderr only: the refusals are written there; stdout belongs to the test reporter
  try { return { code: await fn(), text: out.join("") }; } finally { process.stderr.write = wr; }
};
const baseArgs = (r) => ["run", r.slug, "--root", r.root, "--stages", r.stages];

test("DRV-39 the CLI with the real transport and no confine prefix refuses: exit 1 'children are not confined', 0 requests, 0 files written", async () => {
  const r = rig();
  const before = snapshot(r.root);
  const n = fetchCalls.length;
  const res = await quiet(() => driverModule.main(baseArgs(r), { env: r.env, now: r.now }));
  assert.equal(res.code, 1, `exit ${res.code}: ${res.text}`);
  assert.match(res.text, /children are not confined/);
  assert.equal(res.text.trim().split("\n").length, 1, "one line");
  assert.equal(fetchCalls.length, n, "0 model requests were made");
  assert.deepEqual(snapshot(r.root), before, "0 files written (not a ledger, a lock, a transcript or a status file)");
  assert.ok(!res.text.includes(KEY));
});

test("DRV-39 the spawned CLI (real process, real transport) with no prefix: exit 1, 'children are not confined', nothing written", () => {
  const root = sandbox();
  const slug = addIdea(root, IDEA("Pocket Counter"));
  const before = snapshot(root);
  const res = cliRun(["run", slug, "--root", root, "--stages", stagesFile()]);
  assert.equal(res.code, 1, `exit ${res.code}: ${res.out}${res.err}`);
  assert.match(res.err, /children are not confined/);
  assert.deepEqual(snapshot(root), before);
});

test("DRV-39 an empty prefix is no prefix: runDriver with the real transport and confinePrefix [] refuses before any request", async () => {
  const r = rig();
  const before = snapshot(r.root);
  let err = null;
  try { await driverModule.runDriver({ root: r.root, slug: r.slug, stages: r.stages, env: r.env, now: r.now, confinePrefix: [] }); } catch (e) { err = e; }
  assert.ok(err, "must refuse");
  assert.equal(err.exitCode, 1);
  assert.match(err.message, /children are not confined/);
  assert.deepEqual(snapshot(r.root), before);
});

test("DRV-39 an injected fake transport may run with no prefix (unconfined by design: the fake never executes model-built code beyond the double)", async () => {
  const r = rig();
  const res = await r.run();
  assert.ok(res.outcome, "an unconfined run with an injected transport still works");
  assert.ok(r.transport.total() >= 1);
});

test("DRV-PR4b-1 --confine-prefix-file: a missing, empty, non-array or non-string file is a usage error (exit 2, one line), before anything is written", async () => {
  const r = rig();
  const before = snapshot(r.root);
  const dir = mkdtempSync(join(tmpdir(), "drv-pf-"));
  const bad = { "not json": "{nope", "not an array": "{\"a\":1}", empty: "[]", "non-strings": "[\"sudo\", 3]", "empty word": "[\"\"]" };
  for (const [name, text] of Object.entries(bad)) {
    const f = join(dir, `${name.replace(/ /g, "-")}.json`);
    writeFileSync(f, text);
    const res = await quiet(() => driverModule.main([...baseArgs(r), "--confine-prefix-file", f], { env: r.env, now: r.now, transport: r.transport }));
    assert.equal(res.code, 2, `${name}: exit ${res.code}: ${res.text}`);
    assert.equal(res.text.trim().split("\n").length, 1, `${name}: one line`);
  }
  const gone = await quiet(() => driverModule.main([...baseArgs(r), "--confine-prefix-file", join(dir, "missing.json")], { env: r.env, now: r.now, transport: r.transport }));
  assert.equal(gone.code, 2, gone.text);
  assert.match(gone.text, /confine|prefix/i, "the usage error names the prefix file (an unknown-flag error would also be exit 2: that is not this feature)");
  const okFile = join(dir, "valid.json");
  writeFileSync(okFile, JSON.stringify(["env"]));
  const valid = await quiet(() => driverModule.main([...baseArgs(r), "--confine-prefix-file", okFile], { env: r.env, now: r.now, transport: r.transport, exec: undefined }));
  assert.equal(valid.code, 1, `a well-formed prefix file is accepted by the CLI (not a usage error): ${valid.text}`);
  assert.doesNotMatch(valid.text, /unknown flag/);
  assert.equal(r.transport.total(), 0);
  assert.deepEqual(snapshot(r.root), before);
});

// ---------- DRV-40 the self-test probe, wired into the run ----------
// The REAL defaultExec, except that once the first model request has been made every child answers "failed" at once: a run that was
// wrongly allowed to start stops fast and is reported as a failed assertion instead of running real gates for a minute.
const fastReal = (r) => async (c) => (r.transport.total() >= 1 ? { status: 1, stdout: "", stderr: "stopped by the test after request 1" } : driverModule.defaultExec(c));
test("DRV-40 a prefix of just env: the driver's self-test finds the canary, exit 1 'confinement self-test failed' before request 1, nothing written (REAL exec)", async () => {
  const r = rig();
  const before = snapshot(r.root);
  let err = null;
  try { await r.run({ exec: fastReal(r), confinePrefix: ENV_PREFIX }); } catch (e) { err = e; }
  assert.ok(err, "a prefix of just env must be refused");
  assert.equal(err.exitCode, 1);
  assert.match(err.message, /confinement self-test failed/);
  assert.equal(String(err.message).split("\n").length, 1);
  assert.equal(r.transport.total(), 0, "before request 1");
  assert.deepEqual(snapshot(r.root), before, "0 files written");
  assert.ok(!String(err.message).includes(KEY));
});

test("DRV-40 the same through the CLI with the real transport and a prefix file holding [\"env\"]: exit 1 'confinement self-test failed', 0 requests", async () => {
  const r = rig();
  const before = snapshot(r.root);
  const f = join(mkdtempSync(join(tmpdir(), "drv-pf-")), "prefix.json");
  writeFileSync(f, JSON.stringify(ENV_PREFIX));
  const n = fetchCalls.length;
  const res = await quiet(() => driverModule.main([...baseArgs(r), "--confine-prefix-file", f], { env: r.env, now: r.now }));
  assert.equal(res.code, 1, `exit ${res.code}: ${res.text}`);
  assert.match(res.text, /confinement self-test failed/);
  assert.equal(fetchCalls.length, n, "0 requests");
  assert.deepEqual(snapshot(r.root), before);
});

test("DRV-40 a probe that cannot run at all (prefix program missing) is a failed self-test, not a pass", async () => {
  const r = rig();
  let err = null;
  try { await r.run({ exec: fastReal(r), confinePrefix: ["mvp-no-such-confiner", "--"] }); } catch (e) { err = e; }
  assert.ok(err, "must refuse");
  assert.equal(err.exitCode, 1);
  assert.match(err.message, /confinement self-test failed/);
  assert.equal(r.transport.total(), 0);
});

test("DRV-40 given the REAL prefix the probe finds 0 canaries and the run continues: the probe runs through exec before request 1, then requests start", async (t) => {
  if (!needConfinement(t)) return;
  const r = rig();
  const calls = [];
  const real = driverModule.defaultExec;
  const exec = async (c) => { calls.push({ n: r.transport.total(), argv: [c.file, ...c.args] }); return r.transport.total() >= 1 ? { status: 1, stdout: "", stderr: "stopped by the test after request 1" } : real(c); };
  let err = null;
  try { await r.run({ exec, confinePrefix: REAL_PREFIX }); } catch (e) { err = e; }
  if (err) assert.doesNotMatch(String(err.message), /confinement self-test failed|not confined/, "a correct prefix must not be refused as unconfined");
  const probe = calls.find((c) => c.argv[0] === REAL_PREFIX[0]);
  assert.ok(probe, "the self-test probe ran through exec as a prefixed child");
  assert.equal(probe.n, 0, "the probe ran before the first model request");
  assert.deepEqual(probe.argv.slice(0, REAL_PREFIX.length), REAL_PREFIX);
  assert.ok(r.transport.total() >= 1, "after a clean probe the run continues to request 1");
});

// ---------- the prefix reaches every child that can run generated code ----------
// A same-uid stand-in for the confiner, only to see which children are routed through the prefix (the probe itself is answered
// by the exec wrapper below, so nothing here is confinement; DRV-38 and DRV-40 are the confinement proofs).
const has = (argv, seq) => { for (let i = 0; i + seq.length <= argv.length; i++) if (seq.every((s, j) => argv[i + j] === s)) return true; return false; };

test("DRV-PR4b-1 the prefix reaches npm ci, the web export, mvp-gates and the test command of prove (red and green); the driver's own tools are not prefixed", async () => {
  const bin = mkdtempSync(join(tmpdir(), "drv-fakeconfine-"));
  const log = join(bin, "calls.log");
  const MARK = "mvp-fake-confine";
  writeFileSync(join(bin, MARK), `#!/bin/sh\n[ "$1" = "--" ] && shift\nprintf '%s\\n' "$*" >> '${log}'\nexec "$@"\n`);
  chmodSync(join(bin, MARK), 0o755);
  const PREFIX = [MARK, "--"];
  // QA-R6 (engineer): the default happy build writes no package.json, so the driver (rightly) never runs npm ci; give this build a lockfile so npm ci is reached.
  const w = (path, content) => ({ name: "write_file", arguments: { path, content } });
  const build = [{ tool_calls: [w("app/index.html", "<!doctype html><title>Example counter</title><p id=\"n\">0</p>\n"), w("app/package.json", JSON.stringify({ name: "x", version: "1.0.0" })), w("app/package-lock.json", "{}")] }, { content: "Built the app." }];
  const r = rig({ scripts: { build } });
  r.env.PATH = `${bin}:${process.env.PATH}`;
  const inner = r.exec;
  const seen = [];
  let probed = false;
  const exec = async (c) => {
    const argv = [c.file, ...c.args];
    seen.push({ n: r.transport.total(), argv });
    if (c.file === MARK && !probed) { probed = true; return { status: 0, stdout: "", stderr: "" }; } // the self-test: answered as a clean probe
    return inner(c);
  };
  await r.run({ exec, confinePrefix: PREFIX });
  const prefixed = seen.filter((c) => c.argv[0] === MARK || has(c.argv, PREFIX));
  assert.ok(prefixed.length >= 1, "something ran behind the prefix");
  assert.equal(prefixed[0].argv[0], MARK, "the first prefixed child is the probe");
  assert.equal(prefixed[0].n, 0, "the probe ran before request 1");
  const confined = (c) => has(c.argv, [...PREFIX, "env", "-i"]);
  const find = (pred) => seen.filter((c) => pred(c.argv));
  const npm = find((a) => a.includes("npm") && a.includes("ci"));
  assert.ok(npm.length >= 1, "the run reached npm ci");
  for (const c of npm) assert.ok(confined(c) && c.argv[0] === MARK, `npm ci is confined: ${c.argv.join(" ").slice(0, 200)}`);
  const exp = find((a) => a.includes("expo") && a.includes("export"));
  assert.ok(exp.length >= 1, "the run reached the web export");
  for (const c of exp) assert.ok(confined(c), "the web export is confined");
  const gates = find((a) => a.some((x) => /mvp-gates\.mjs$/.test(x)));
  assert.ok(gates.length >= 1, "the run reached mvp-gates");
  for (const c of gates) assert.ok(confined(c), "mvp-gates is confined");
  const proves = find((a) => a.some((x) => /pipeline-run\.mjs$/.test(x)) && a.includes("prove"));
  const kinds = proves.map((c) => c.argv[c.argv.indexOf("prove") + 1]).sort();
  assert.deepEqual(kinds, ["green", "red"], "prove ran red and green");
  for (const c of proves) {
    const dd = c.argv.indexOf("--");
    assert.ok(dd > 0 && has(c.argv.slice(dd + 1), [...PREFIX, "env", "-i"]), `the test command of prove sits behind the prefix: ${c.argv.join(" ").slice(0, 240)}`);
  }
  const logged = existsSync(log) ? readFileSync(log, "utf8") : "";
  assert.ok((logged.match(/--test/g) || []).length >= 2, "the generated tests really ran behind the prefix, red and green");
  for (const name of ["run-receipt.mjs", "mvp-intake.mjs"]) for (const c of find((a) => a.some((x) => x.endsWith(name)))) assert.ok(!confined(c) && c.argv[0] !== MARK, `${name} is the driver's own tool and is not prefixed`);
  for (const c of find((a) => a.some((x) => /pipeline-run\.mjs$/.test(x)) && !a.includes("prove"))) assert.ok(!confined(c) && c.argv[0] !== MARK, "pipeline-run (not prove) is not prefixed");
  assert.ok(!seen.some((c) => c.argv.join(" ").includes(KEY)), "the key is in no argv");
});
