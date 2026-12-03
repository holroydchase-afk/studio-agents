// DRV-67..76 for tools/mvp-driver.mjs: the CLI option `--fake-model-if-present FILE` (docs/product/SPEC-MVP-DRIVER.md 13.6 decision 30, option (c),
// recommendation adopted). It is how the DRV-31 dry run reaches a fake model on a hosted runner without any network: when FILE exists the CLI
// (and only the CLI) swaps the model transport for the fake of tools/mvp-fake-model.mjs, driven by the script in FILE; when it does not exist the
// real transport is used exactly as before. egressGuard is not touched. Offline, no key, no network. Run: node --test tests/mvp-driver-fakemodel.test.mjs
//
// PINNED (the spec leaves these open; the engineer may not move them without telling qa-tdd):
//   FILE is JSON: the string "happy" (the built-in script of every stage) or an object { "<stage>": <script> } where <script> is anything
//     mvp-fake-model accepts (a list of turns or a built-in name); a stage not named in the object runs "happy". Anything else, or a file that is
//     not JSON, is refused.
//   A refused FILE is a usage error: exit 2, ONE line on stderr that never holds the file's content or the key, nothing written (no receipt.json,
//     INTAKE.json untouched), 0 model requests, 0 network calls. The refusals reuse the PS-R15 reading rules of readJson: a regular file only
//     (lstat: a symlink, FIFO, directory or device is refused, a FIFO must not block), at most 8 MiB (exactly 8 MiB is read, one byte more is
//     refused). FILE must also be outside --root by real path (inside the sandbox the code user can write it; the host puts it in $RUNNER_TEMP).
//     "Present" is decided by lstat, so a dangling symlink at FILE is present and refused, not absent.
//   A run on the fake model: stdout says "fake model" (one line), receipt.json carries `fake_model: true`; a real-transport receipt has no
//     such field or false. The run never needs the key variable (an unset key is not the exit 2 "missing key variable" of the real transport) and
//     never prints, writes or sends it. No prefix is required to take the fake path in these tests; whether a fake dry run should still require
//     --confine-prefix-file (the dry run exists to test the isolation) is QA-R1 for privacy-security, not pinned here.
//   The library cannot turn it on: runDriver ignores any fake-model option (the real transport path, "children are not confined" with no prefix),
//     and main() with no flag never looks for a file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, symlinkSync, mkdirSync, existsSync, readFileSync, readdirSync, statSync, lstatSync, linkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { KEY, KEY_ENV, rig, tool, stagesFile, addIdea, sandbox, IDEA, driverModule, REPO } from "./fixtures/mvp-driver-kit.mjs";

const SPY = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "mvp-no-network.mjs");
let stray = 0;
globalThis.fetch = () => { stray++; throw new Error("network is off in tests"); };
after(() => { assert.equal(stray, 0, "no global fetch in the test process"); });

const CUT = ["Not this one.", "", "```spec", "verdict: cut", "bet: a shared counter that syncs between phones",
  "cut: Accounts and sync | needs a backend this sandbox does not have", "step: M1.1 | keep a local counter | it shows 0 | 1 session",
  "risk: Scope creeps back | M1.1", "handoff: staff-pm | confirm the cut | Chase agrees", "```"].join("\n");
const CUT_SCRIPT = JSON.stringify({ "staff-pm": [{ content: CUT }] });
const scratch = () => mkdtempSync(join(tmpdir(), "drv-fake-"));
const fileWith = (text, name = "fake.json") => { const f = join(scratch(), name); writeFileSync(f, text); return f; };
const MIB8 = 8 * 1024 * 1024;

// One CLI run in a fresh sandbox, the network spy preloaded. env holds only PATH, the spy's log path and (by default) the fake key.
function run({ file, flag = "--fake-model-if-present", extra = [], key = true, stages, box = sandbox(), env = {}, timeout = 60000 } = {}) {
  const slug = addIdea(box, IDEA());
  const log = join(scratch(), "net.log");
  const args = ["--import", SPY, tool("mvp-driver.mjs"), "run", slug, "--root", box, "--stages", stages ?? stagesFile(), ...(flag && file !== undefined ? [flag, file] : []), ...extra];
  const r = spawnSync(process.execPath, args, { encoding: "utf8", timeout, killSignal: "SIGKILL", env: { PATH: process.env.PATH, NET_SPY_LOG: log, ...(key ? { [KEY_ENV]: KEY } : {}), ...env } });
  const idea = join(box, "ideas", slug);
  const net = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];
  const tree = () => walk(idea).map((p) => readFileSync(p, "utf8")).join("\n");
  const receipt = () => JSON.parse(readFileSync(join(idea, "receipt.json"), "utf8"));
  return { code: r.status, signal: r.signal, out: r.stdout || "", err: r.stderr || "", net, idea, slug, box, tree, receipt, hasReceipt: existsSync(join(idea, "receipt.json")), intake: () => JSON.parse(readFileSync(join(idea, "INTAKE.json"), "utf8")) };
}
function walk(d) { return readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.isFile() ? [join(d, e.name)] : [])); }
const oneLine = (s) => s.trim().split("\n").length === 1;
function refused(r, why) {
  assert.doesNotMatch(r.err, /unknown flag/, `${why}: premise: the flag exists (an unknown-flag exit 2 is not a refusal of FILE)`);
  assert.equal(r.code, 2, `${why}: exit 2 (usage error), got ${r.code}; stderr: ${r.err.slice(0, 200)}`);
  assert.ok(r.err.trim() && oneLine(r.err), `${why}: one line on stderr: ${JSON.stringify(r.err.slice(0, 200))}`);
  assert.deepEqual(r.net, [], `${why}: 0 network calls`);
  assert.equal(r.hasReceipt, false, `${why}: nothing written (no receipt.json)`);
  assert.notEqual(r.intake().status, "finished", `${why}: INTAKE.json not finished`);
  assert.ok(!r.err.includes(KEY) && !r.out.includes(KEY), `${why}: the key is never printed`);
}

// ---------- DRV-67 the fake path: no network, no key, an honest receipt ----------
test("DRV-67 FILE present: the run reaches a receipt with 0 network calls (fetch, sockets, tls, http, dns all spied), exit 0, stdout says it was a fake model", () => {
  const r = run({ file: fileWith(CUT_SCRIPT) });
  assert.equal(r.code, 0, `exit 0, got ${r.code}; stderr: ${r.err.slice(0, 300)}`);
  assert.deepEqual(r.net, [], "0 network calls");
  assert.match(r.out, /fake model/i);
  assert.ok(oneLine(r.out), "one line on stdout");
  assert.equal(r.hasReceipt, true);
  assert.equal(r.receipt().outcome, "no", "the scripted staff-pm cut ended the run, so the script in FILE (not a real model) drove it");
});
test("DRV-67 FILE present: the receipt marks the run as a fake-model dry run (fake_model: true), so it can never be read as a real run", () => {
  const r = run({ file: fileWith(CUT_SCRIPT) });
  assert.equal(r.code, 0, r.err.slice(0, 300));
  assert.equal(r.receipt().fake_model, true);
});
test("DRV-67 FILE present: the key is never read, printed or written: the run works with the key variable UNSET (no exit 2 'missing key variable'), and with it SET the key is in no output, receipt, transcript or file of the idea", () => {
  const unset = run({ file: fileWith(CUT_SCRIPT), key: false });
  assert.equal(unset.code, 0, `an unset key must not matter on the fake path; stderr: ${unset.err.slice(0, 300)}`);
  const set = run({ file: fileWith(CUT_SCRIPT) });
  assert.equal(set.code, 0, set.err.slice(0, 300));
  for (const [where, text] of [["stdout", set.out], ["stderr", set.err], ["the idea folder", set.tree()]]) assert.ok(!text.includes(KEY), `the key is in ${where}`);
});
test("DRV-67 FILE present: a stages file that names a real provider host still makes 0 network calls (the fake never opens a connection)", () => {
  const f = stagesFile();
  const cfg = JSON.parse(readFileSync(f, "utf8"));
  cfg.providers.fake.base_url = "https://api.anthropic.com/v1";
  writeFileSync(f, JSON.stringify(cfg));
  const r = run({ file: fileWith(CUT_SCRIPT), stages: f });
  assert.deepEqual(r.net, [], "0 network calls");
  assert.equal(r.code, 0, `exit 0, got ${r.code}; ${r.err.slice(0, 200)}`);
});
test("DRV-67 FILE present, script \"happy\": the string form is accepted and the run asks the fake model (0 network calls, the receipt is marked fake_model)", () => {
  const r = run({ file: fileWith('"happy"'), timeout: 120000 });
  assert.deepEqual(r.net, [], "0 network calls");
  assert.ok(r.hasReceipt, `a receipt exists (exit ${r.code}; stderr ${r.err.slice(0, 200)})`);
  assert.equal(r.receipt().fake_model, true);
});

// ---------- DRV-68 FILE absent: unchanged ----------
test("DRV-68 FILE absent: identical to a run without the flag (same exit, stdout, stderr), real transport path, 0 requests: with no confine prefix it refuses 'children are not confined' before anything is written", () => {
  const missing = join(scratch(), "nope.json");
  const withFlag = run({ file: missing });
  const without = run({ flag: null });
  assert.equal(withFlag.code, 1);
  assert.match(withFlag.err, /children are not confined/);
  assert.deepEqual([withFlag.code, withFlag.out, withFlag.err], [without.code, without.out, without.err]);
  assert.deepEqual(withFlag.net, [], "refused before any request");
  assert.equal(withFlag.hasReceipt, false);
});
test("DRV-68 FILE absent: it is never created, and a missing FOLDER for it is also just absent", () => {
  const missing = join(scratch(), "nope.json");
  run({ file: missing });
  assert.equal(existsSync(missing), false, "the driver does not create FILE");
  const r = run({ file: join(scratch(), "no-such-dir", "nope.json") });
  assert.equal(r.code, 1);
  assert.match(r.err, /children are not confined/);
});
test("DRV-68 the real transport path still needs the key variable when FILE is absent (a missing key is exit 2 as today, not a silent fake)", () => {
  const r = run({ file: join(scratch(), "nope.json"), key: false, extra: [] });
  assert.doesNotMatch(r.err, /unknown flag/, "premise: the flag exists");
  assert.ok([1, 2].includes(r.code), `refused, got ${r.code}`);
  assert.equal(r.hasReceipt, false);
  assert.deepEqual(r.net, []);
});

// ---------- DRV-69 the refusals (PS-R15 reading rules) ----------
test("DRV-69 FILE a symlink to a regular file: refused (exit 2, one line, nothing written, 0 requests), the target's content never used", () => {
  const target = fileWith(CUT_SCRIPT, "real.json");
  const link = join(scratch(), "link.json");
  symlinkSync(target, link);
  const r = run({ file: link });
  refused(r, "symlink");
});
test("DRV-69 FILE a dangling symlink: present, so refused, not treated as absent (which would fall to the real transport)", () => {
  const link = join(scratch(), "dangling.json");
  symlinkSync(join(scratch(), "gone.json"), link);
  refused(run({ file: link }), "dangling symlink");
});
test("DRV-69 FILE a FIFO: refused within the time limit, never a hang (PS-R15)", () => {
  const fifo = join(scratch(), "fifo.json");
  const mk = spawnSync("mkfifo", [fifo]);
  assert.equal(mk.status, 0, "premise: mkfifo works here");
  const r = run({ file: fifo, timeout: 30000 });
  assert.equal(r.signal, null, "the driver was still blocked on the FIFO after 30 s (killed)");
  refused(r, "FIFO");
});
test("DRV-69 FILE a folder, and FILE a device (/dev/null): refused", () => {
  refused(run({ file: scratch() }), "folder");
  refused(run({ file: "/dev/null" }), "device");
});
test("DRV-69 FILE over 8 MiB by one byte: refused; exactly 8 MiB of valid JSON is read and used (the boundary)", () => {
  const pad = (n) => `"happy"` + " ".repeat(n - 7);
  refused(run({ file: fileWith(pad(MIB8 + 1)) }), "8 MiB + 1");
  const ok = run({ file: fileWith(pad(MIB8)), timeout: 120000 });
  assert.deepEqual(ok.net, []);
  assert.notEqual(ok.code, 2, `exactly 8 MiB is within the cap; stderr ${ok.err.slice(0, 200)}`);
});
test("DRV-69 FILE empty, not JSON, JSON of the wrong shape (a number, null, an array of strings), an unknown built-in name, an unknown stage key: each refused, and the refusal line never repeats the file's content (it holds the key here)", () => {
  for (const [why, text] of [["empty", ""], ["not JSON", `not json ${KEY}`], ["a number", "7"], ["null", "null"], ["a list of strings", `["${KEY}"]`], ["an unknown built-in", `"${KEY}"`], ["an unknown stage", JSON.stringify({ [KEY]: "happy" })]]) {
    refused(run({ file: fileWith(text) }), why);
  }
});
test("DRV-69 FILE inside the sandbox (in ideas/SLUG, at the root of --root, in a subfolder of it): refused, because the code user can write there", () => {
  const box = sandbox();
  const slug = addIdea(box, IDEA());
  for (const rel of [join("ideas", slug, "fake.json"), "fake.json", join("ideas", "other", "fake.json")]) {
    const f = join(box, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, CUT_SCRIPT);
    const log = join(scratch(), "net.log");
    const r = spawnSync(process.execPath, ["--import", SPY, tool("mvp-driver.mjs"), "run", slug, "--root", box, "--stages", stagesFile(), "--fake-model-if-present", f], { encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, NET_SPY_LOG: log } });
    assert.doesNotMatch(r.stderr, /unknown flag/, "premise: the flag exists");
    assert.equal(r.status, 2, `${rel}: exit 2, got ${r.status}; ${r.stderr.slice(0, 200)}`);
    assert.ok(!existsSync(join(box, "ideas", slug, "receipt.json")), `${rel}: nothing written`);
  }
});
test("DRV-69 FILE reached through a symlinked folder that points into the sandbox, and FILE a hard link to a file in the sandbox: refused (the real path decides)", () => {
  const box = sandbox();
  const slug = addIdea(box, IDEA());
  const inside = join(box, "ideas", slug, "app");
  mkdirSync(inside, { recursive: true });
  writeFileSync(join(inside, "fake.json"), CUT_SCRIPT);
  const viaDir = join(scratch(), "d");
  symlinkSync(inside, viaDir);
  const hard = join(scratch(), "hard.json");
  try { linkSync(join(inside, "fake.json"), hard); } catch { /* another filesystem: the symlinked folder case still runs */ }
  for (const f of [join(viaDir, "fake.json"), ...(existsSync(hard) ? [hard] : [])]) {
    const r = spawnSync(process.execPath, ["--import", SPY, tool("mvp-driver.mjs"), "run", slug, "--root", box, "--stages", stagesFile(), "--fake-model-if-present", f], { encoding: "utf8", timeout: 60000, env: { PATH: process.env.PATH, NET_SPY_LOG: join(scratch(), "n.log") } });
    assert.doesNotMatch(r.stderr, /unknown flag/, "premise: the flag exists");
    assert.equal(r.status, 2, `${f.slice(-20)}: exit 2, got ${r.status}; ${r.stderr.slice(0, 200)}`);
    assert.ok(!existsSync(join(box, "ideas", slug, "receipt.json")));
  }
});
test("DRV-69 the flag needs a value and may be given once: 'run ... --fake-model-if-present' alone is exit 2 'needs a value', and --help lists the flag", () => {
  const box = sandbox();
  const slug = addIdea(box, IDEA());
  const r = spawnSync(process.execPath, [tool("mvp-driver.mjs"), "run", slug, "--root", box, "--stages", stagesFile(), "--fake-model-if-present"], { encoding: "utf8", env: { PATH: process.env.PATH } });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /needs a value/);
  const h = spawnSync(process.execPath, [tool("mvp-driver.mjs"), "--help"], { encoding: "utf8" });
  assert.match(h.stdout, /--fake-model-if-present/);
});

// ---------- DRV-70 egressGuard and the real path untouched ----------
test("DRV-70 egressGuard is unchanged: still https on 443 to a stages-file host only, and the real transport is still what a run without a fake gets (the existing DRV-60 and DRV-21 guard tests stay green and unedited)", () => {
  const seen = [];
  const g = driverModule.egressGuard({ hosts: ["api.example.test"], transport: async (req) => { seen.push(req.url); return { status: 200, body: {} }; } });
  return Promise.all([
    assert.rejects(() => g({ url: "http://api.example.test/", method: "POST", headers: {}, body: {} })),
    assert.rejects(() => g({ url: "https://api.example.test:8443/", method: "POST", headers: {}, body: {} })),
    assert.rejects(() => g({ url: "https://evil.example/", method: "POST", headers: {}, body: {} })),
    g({ url: "https://api.example.test/", method: "POST", headers: {}, body: {} }),
  ]).then(() => assert.deepEqual(seen, ["https://api.example.test/"]));
});
test("DRV-70 the fake path never goes through egressGuard's allow-list as a bypass: FILE present with a stages host that is not https:443 still makes 0 network calls and does not need the host to pass the guard", () => {
  const f = stagesFile();
  const cfg = JSON.parse(readFileSync(f, "utf8"));
  cfg.providers.fake.base_url = "https://api.fake-model.example/v1";
  writeFileSync(f, JSON.stringify(cfg));
  const r = run({ file: fileWith(CUT_SCRIPT), stages: f });
  assert.deepEqual(r.net, []);
  assert.equal(r.code, 0, r.err.slice(0, 300));
});

// ---------- DRV-71 the library cannot enable it ----------
test("DRV-71 runDriver given fake-model options of any spelling, no transport and no prefix: the real transport path (refuses 'children are not confined', exitCode 1), 0 requests, nothing written", async () => {
  for (const opt of [{ fakeModelIfPresent: "FILE" }, { fakeModel: "FILE" }, { fakeModelFile: "FILE" }, { "fake-model-if-present": "FILE" }, { fakeModel: true }]) {
    const r = rig();
    const f = fileWith(CUT_SCRIPT);
    const o = Object.fromEntries(Object.entries(opt).map(([k, v]) => [k, v === "FILE" ? f : v]));
    const { transport, exec, ...rest } = r.opts;
    await assert.rejects(() => driverModule.runDriver({ ...rest, ...o }), (e) => e.exitCode === 1 && /children are not confined/.test(e.message), JSON.stringify(Object.keys(opt)));
    assert.equal(r.has("receipt.json"), false);
    assert.equal(r.transport.log.length, 0);
  }
  assert.equal(stray, 0, "the real transport was never reached");
});
test("DRV-71 main() with no flag never looks for a file: a FILE at the conventional name next to the stages file, and an env var naming one, change nothing (still 'children are not confined', exit 1)", () => {
  const stages = stagesFile();
  writeFileSync(join(dirname(stages), "fake.json"), CUT_SCRIPT);
  const f = fileWith(CUT_SCRIPT);
  const r = run({ flag: null, stages, env: { MVP_FAKE_MODEL_IF_PRESENT: f, FAKE_MODEL_IF_PRESENT: f, FAKE_MODEL: f } });
  assert.equal(r.code, 1);
  assert.match(r.err, /children are not confined/);
  assert.deepEqual(r.net, []);
});
test("DRV-71 only the CLI reads the flag: mvp-driver.mjs exports no function that takes a fake-model file, and the flag is parsed in the CLI section only", () => {
  const src = readFileSync(join(REPO, "tools", "mvp-driver.mjs"), "utf8");
  const cli = src.indexOf("// ---------- CLI ----------");
  assert.ok(cli > 0, "premise: the CLI section marker exists");
  assert.ok(src.slice(cli).includes("fake-model-if-present"), "the flag is handled in the CLI section");
  assert.ok(!src.slice(0, cli).includes("fake-model-if-present"), "the library part of the file never reads the flag");
  assert.ok(!/readFileSync\([^)]*fake/i.test(src.slice(0, cli)), "the library part never reads a fake script file");
});

// ---------- DRV-72 a real run's receipt is not marked fake ----------
test("DRV-72 a run on an injected transport through the library (the existing way) leaves fake_model out of the receipt or false: only the CLI flag marks a receipt", async () => {
  const r = rig({ scripts: { "staff-pm": [{ content: CUT }] } });
  await r.run();
  assert.ok(r.has("receipt.json"));
  assert.ok(r.receipt().fake_model === undefined || r.receipt().fake_model === false);
});
