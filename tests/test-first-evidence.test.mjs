// Failing-first tests for docs/product/SPEC-TEST-FIRST-EVIDENCE.md (EF-MV-9). TFE-1..N, written by qa-tdd; red until built.
//   pipeline-run prove red|green --ledger L [--root DIR] -- CMD [ARGS...]   (TFE-1..24)
//   run-receipt test_first {status, reason}, card line, --json, --blind     (TFE-25..46)
// Assumptions the spec leaves open (each is a QA-R finding in the run note):
//   - `evidence` sits at the top level of the ledger: { evidence: { red: {...}, green: {...} } }.
//   - the status line is the one line of `pipeline-run status` that contains the word "evidence".
//   - evidence the receipt cannot read (bad exit, bad time) is "unproven", never a crash.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PIPE = path.join(ROOT, "tools", "pipeline-run.mjs");
const RECEIPT = path.join(ROOT, "tools", "run-receipt.mjs");
const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];
let tmp, n = 0;

before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tfe-test-")); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const sh = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 60000 });
function pipe(args, cwd = tmp) {
  assert.ok(fs.existsSync(PIPE), "tools/pipeline-run.mjs is missing");
  const r = sh(process.execPath, [PIPE, ...args], cwd);
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
}
function receipt(args) {
  assert.ok(fs.existsSync(RECEIPT), "tools/run-receipt.mjs is missing");
  const r = sh(process.execPath, [RECEIPT, ...args], tmp);
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
}
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const tripped = (r, re) => { assert.equal(r.code, 1, `expected exit 1, got ${r.code}: ${r.out}${r.err}`); assert.ok(r.err.trim().length > 0, "a reason on stderr"); if (re) assert.match(r.err, re); };
const usage = (r) => { assert.equal(r.code, 2, `expected exit 2, got ${r.code}: ${r.out}${r.err}`); assert.ok(r.err.trim().length > 0); };

// ---------- pipeline-run fixtures ----------
const SPEC = "```spec\nverdict: ready\nbet: A tiny ledger keeps the stages honest; the stop rules trip in tests\n" +
  "step: M1.1 | write the ledger | tests PIPE-1 pass | 1 session\n" +
  "criterion: PIPE-1 | auto | Given a fresh ledger, then status shows 5 stages\n" +
  "risk: Stages run out of order | PIPE-1\n" +
  "handoff: qa-tdd | failing tests for PIPE-1 | red for the right reason\n```\n";
function env(label = "t") {
  const dir = path.join(tmp, `${label}-${n++}`);
  fs.mkdirSync(path.join(dir, "work"), { recursive: true });
  fs.mkdirSync(path.join(dir, "repo"), { recursive: true });
  return { dir, ledger: path.join(dir, "work", "ledger.json"), root: path.join(dir, "root"), repo: path.join(dir, "repo") };
}
const blockFile = (e, name, body) => { const p = path.join(e.dir, name); fs.writeFileSync(p, body); return p; };
const start = (e, s) => ok(pipe(["start", s, "--ledger", e.ledger, "--root", e.root]));
const finish = (e, s) => ok(pipe(["done", s, "--ledger", e.ledger, "--block", blockFile(e, `${s}.md`, s === "staff-pm" ? SPEC : `${s} block\ntext\n`)]));
function atStage(lane, upTo, state = "started") { // ledger with every stage before upTo done, and upTo in `state`
  const e = env();
  ok(pipe(["init", "--ledger", e.ledger, "--lane", lane, "--touches", "non-live"]));
  for (const s of STAGES) {
    if (s === upTo) { if (state !== "pending") start(e, s); if (state === "done") finish(e, s); return e; }
    if (lane === "docs" && (s === "tests-pre" || s === "build")) continue;
    start(e, s); finish(e, s);
  }
  return e;
}
const readLedger = (e) => JSON.parse(fs.readFileSync(e.ledger, "utf8"));
const node = (code, ...args) => [process.execPath, "-e", code, ...args];
const FAIL = node("process.exit(1)");
const PASS = node("process.exit(0)");
const prove = (e, kind, cmd, extra = []) => pipe(["prove", kind, "--ledger", e.ledger, "--root", e.repo, ...extra, "--", ...cmd]);
function git(e, ...a) { return sh("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...a], e.repo); }
function gitRepo(e) {
  ok0(sh("git", ["init", "-q"], e.repo)); fs.writeFileSync(path.join(e.repo, "a.txt"), "one\n");
  ok0(git(e, "add", "-A")); ok0(git(e, "commit", "-q", "-m", "first"));
  return e;
}
const ok0 = (r) => assert.equal(r.status, 0, `git failed: ${r.stderr}`);
const headSha = (e) => git(e, "rev-parse", "HEAD").stdout.trim();
// a ledger at tests-pre started, inside a git repo
const redReady = () => gitRepo(atStage("logic", "tests-pre"));
const buildDone = () => gitRepo(atStage("logic", "build", "done"));

// ---------- prove: recording ----------
test("TFE-1 prove red records exit, passed, command, state, sha and at under evidence.red", () => {
  const e = redReady();
  const before = Date.now();
  ok(prove(e, "red", node("process.exit(3)")));
  const red = readLedger(e).evidence.red;
  assert.equal(red.exit, 3);
  assert.equal(red.passed, false);
  assert.equal(red.command, [process.execPath, "-e", "process.exit(3)"].join(" "));
  assert.equal(red.sha, headSha(e));
  assert.match(red.state, /^[0-9a-f]{40}$/);
  assert.ok(!Number.isNaN(Date.parse(red.at)), `at is not a time: ${red.at}`);
  assert.match(red.at, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(Date.parse(red.at) >= before - 1000 && Date.parse(red.at) <= Date.now() + 1000, "at is the time of the run");
  assert.equal(readLedger(e).evidence.green, undefined, "red must not create green");
});

test("TFE-2 prove exits 0 when evidence was recorded, whatever the command exit (red passed, green failed)", () => {
  const e = redReady();
  ok(prove(e, "red", PASS)); // a red run that passed is recorded, not refused
  assert.equal(readLedger(e).evidence.red.passed, true);
  assert.equal(readLedger(e).evidence.red.exit, 0);
  finish(e, "tests-pre"); start(e, "build"); finish(e, "build");
  ok(prove(e, "green", FAIL)); // a green run that failed is recorded, not refused
  const g = readLedger(e).evidence.green;
  assert.equal(g.passed, false); assert.equal(g.exit, 1);
});

test("TFE-3 prove green records the same fields after build is done", () => {
  const e = buildDone();
  ok(prove(e, "green", PASS));
  const g = readLedger(e).evidence.green;
  assert.deepEqual(Object.keys(g).sort(), ["at", "command", "exit", "passed", "sha", "state"]);
  assert.equal(g.passed, true); assert.equal(g.exit, 0); assert.equal(g.sha, headSha(e));
});

test("TFE-4 the ledger stays version 1 and the old fields are untouched", () => {
  const e = redReady();
  const was = readLedger(e);
  ok(prove(e, "red", FAIL));
  const now = readLedger(e);
  assert.equal(now.version, 1);
  const { evidence, ...rest } = now;
  assert.deepEqual(rest, was);
});

// ---------- prove: stage preconditions ----------
test("TFE-5 prove red is refused (exit 1) before tests-pre has started, and the command is never run", () => {
  for (const state of ["pending"]) {
    const e = atStage("logic", "tests-pre", state);
    const marker = path.join(e.dir, "ran");
    tripped(prove(e, "red", node("require('fs').writeFileSync(process.argv[1],'x');process.exit(1)", marker)), /tests-pre/);
    assert.ok(!fs.existsSync(marker), "command must not run when the stage is wrong");
    assert.equal(readLedger(e).evidence, undefined);
  }
});

test("TFE-6 prove green is refused unless build is done: pending, started, and tests-pre only", () => {
  for (const [upTo, state] of [["tests-pre", "started"], ["build", "pending"], ["build", "started"]]) {
    const e = gitRepo(atStage("logic", upTo, state));
    const marker = path.join(e.dir, "ran");
    tripped(prove(e, "green", node("require('fs').writeFileSync(process.argv[1],'x')", marker)), /build/);
    assert.ok(!fs.existsSync(marker), `command ran with ${upTo} ${state}`);
  }
});

test("TFE-7 prove red is allowed when tests-pre is done and build has not started", () => {
  const e = gitRepo(atStage("logic", "tests-pre", "done"));
  ok(prove(e, "red", FAIL));
  assert.equal(readLedger(e).evidence.red.exit, 1);
});

test("TFE-8 recording red twice replaces it while build has not started", () => {
  const e = redReady();
  ok(prove(e, "red", node("process.exit(3)")));
  ok(prove(e, "red", node("process.exit(4)")));
  assert.equal(readLedger(e).evidence.red.exit, 4);
});

test("TFE-9 red after build started is refused, even with no red recorded, and existing evidence stays", () => {
  const e = redReady();
  ok(prove(e, "red", node("process.exit(3)")));
  finish(e, "tests-pre"); start(e, "build");
  const marker = path.join(e.dir, "ran");
  tripped(prove(e, "red", node("require('fs').writeFileSync(process.argv[1],'x');process.exit(9)", marker)), /build/);
  assert.ok(!fs.existsSync(marker));
  assert.equal(readLedger(e).evidence.red.exit, 3, "the original red must survive");
  finish(e, "build");
  tripped(prove(e, "red", FAIL), /build/); // still refused once build is done
  assert.equal(readLedger(e).evidence.red.exit, 3);
});

test("TFE-10 a lane that skips tests-pre cannot record evidence (docs lane, red and green)", () => {
  const e = gitRepo(atStage("docs", "verify", "started"));
  tripped(prove(e, "red", FAIL));
  tripped(prove(e, "green", PASS));
  assert.equal(readLedger(e).evidence, undefined);
});

test("TFE-11 a stopped run refuses prove and does not run the command", () => {
  const e = redReady();
  ok(pipe(["stop", "--ledger", e.ledger, "--reason", "plan-limit"]));
  const marker = path.join(e.dir, "ran");
  tripped(prove(e, "red", node("require('fs').writeFileSync(process.argv[1],'x')", marker)), /stopped/);
  assert.ok(!fs.existsSync(marker));
  assert.equal(readLedger(e).evidence, undefined);
});

test("TFE-12 the kill switch (ROOT/.claude/agents.off) refuses prove and does not run the command", () => {
  const e = redReady();
  fs.mkdirSync(path.join(e.repo, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(e.repo, ".claude", "agents.off"), "");
  const marker = path.join(e.dir, "ran");
  tripped(prove(e, "red", node("require('fs').writeFileSync(process.argv[1],'x')", marker)), /kill switch/i);
  assert.ok(!fs.existsSync(marker));
  assert.equal(readLedger(e).evidence, undefined);
});

// ---------- prove: usage ----------
test("TFE-13 usage errors exit 2: no command, no -- , unknown kind, missing ledger flag, no ledger file", () => {
  const e = redReady();
  usage(pipe(["prove", "red", "--ledger", e.ledger, "--root", e.repo, "--"]));
  usage(pipe(["prove", "red", "--ledger", e.ledger, "--root", e.repo]));
  usage(pipe(["prove", "blue", "--ledger", e.ledger, "--root", e.repo, "--", ...FAIL]));
  usage(pipe(["prove", "--ledger", e.ledger, "--root", e.repo, "--", ...FAIL]));
  usage(pipe(["prove", "red", "--root", e.repo, "--", ...FAIL]));
  usage(pipe(["prove", "red", "--ledger", path.join(e.dir, "nope.json"), "--root", e.repo, "--", ...FAIL]));
  assert.equal(readLedger(e).evidence, undefined, "a usage error records nothing");
});

test("TFE-14 flags after -- belong to the command, not to pipeline-run", () => {
  const e = redReady();
  const out = path.join(e.dir, "argv.json");
  ok(prove(e, "red", node("require('fs').writeFileSync(process.argv[1],JSON.stringify(process.argv.slice(2)));process.exit(1)", out, "--ledger", "other.json", "--json")));
  assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), ["--ledger", "other.json", "--json"]);
  assert.equal(readLedger(e).evidence.red.exit, 1);
});

// ---------- prove: how the command runs ----------
test("TFE-15 no shell: metacharacters and variables in arguments reach the command literally", () => {
  const e = redReady();
  const out = path.join(e.dir, "argv.json");
  const marker = path.join(e.dir, "pwned");
  const nasty = [`; touch ${marker}`, "$(touch " + marker + ")", "`touch " + marker + "`", "a && b | c > d", "$HOME", "*", "it's \"quoted\""];
  ok(prove(e, "red", node("require('fs').writeFileSync(process.argv[1],JSON.stringify(process.argv.slice(2)));process.exit(1)", out, ...nasty)));
  assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), nasty);
  assert.ok(!fs.existsSync(marker), "a shell ran an argument");
});

test("TFE-16 the command runs in --root (default is the current directory)", () => {
  const e = redReady();
  const out = path.join(e.dir, "cwd.txt");
  const code = "require('fs').writeFileSync(process.argv[1],process.cwd());process.exit(1)";
  ok(prove(e, "red", node(code, out)));
  assert.equal(fs.realpathSync(fs.readFileSync(out, "utf8")), fs.realpathSync(e.repo));
  fs.rmSync(out);
  ok(pipe(["prove", "red", "--ledger", e.ledger, "--", ...node(code, out)], e.repo)); // no --root: cwd
  assert.equal(fs.realpathSync(fs.readFileSync(out, "utf8")), fs.realpathSync(e.repo));
});

test("TFE-17 output is never stored: the ledger, and any other file, carry none of the command's output", () => {
  const e = redReady();
  const SECRET = "OUTPUT-SECRET-7f3a9c";
  // the command text is recorded (TFE-1), so the secret must not appear literally in argv: build it at run time
  const r = ok(prove(e, "red", node("const s='OUTPUT-SECRET-'+'7f3a9c';console.log(s);console.error(s);process.exit(1)")));
  assert.ok(!fs.readFileSync(e.ledger, "utf8").includes(SECRET), "output reached the ledger");
  assert.deepEqual(fs.readdirSync(path.dirname(e.ledger)), ["ledger.json"], "no extra file next to the ledger");
  assert.ok(!r.out.includes(SECRET) && !r.err.includes(SECRET), "the tool must not echo the command's output");
});

test("TFE-18 a command that cannot start does not crash the tool or print a stack", () => {
  const e = redReady();
  const r = prove(e, "red", ["definitely-not-a-real-command-tfe"]);
  assert.ok(r.code === 0 || r.code === 1 || r.code === 2, `exit ${r.code}`);
  assert.doesNotMatch(r.err, /\n\s+at |node:internal/);
  if (r.code === 0) assert.equal(readLedger(e).evidence.red.passed, false, "a command that never ran must not count as a pass");
});

// ---------- prove: sha and state ----------
test("TFE-19 sha is null outside a git repo, and state is still a sha1", () => {
  const e = atStage("logic", "tests-pre"); // e.repo is a plain folder
  ok(prove(e, "red", FAIL));
  const red = readLedger(e).evidence.red;
  assert.equal(red.sha, null);
  assert.match(red.state, /^[0-9a-f]{40}$/);
});

test("TFE-20 state is stable when nothing changed and changes with an edit, a new file, or a commit", () => {
  const e = redReady();
  const st = () => { ok(prove(e, "red", FAIL)); return readLedger(e).evidence.red.state; };
  const s0 = st();
  assert.equal(st(), s0, "same tree, same state");
  fs.appendFileSync(path.join(e.repo, "a.txt"), "two\n");
  const s1 = st();
  assert.notEqual(s1, s0, "an uncommitted edit must change state");
  fs.writeFileSync(path.join(e.repo, "new.txt"), "n\n");
  const s2 = st();
  assert.notEqual(s2, s1, "an untracked file must change state");
  ok0(git(e, "add", "-A")); ok0(git(e, "commit", "-q", "-m", "second"));
  const s3 = st();
  assert.notEqual(s3, s2, "a new commit must change state");
  assert.equal(readLedger(e).evidence.red.sha, headSha(e));
  assert.equal(st(), s3);
});

test("TFE-21 state differs between repos that differ only in an untracked file (not just the sha)", () => {
  const a = redReady(), b = redReady();
  fs.writeFileSync(path.join(b.repo, "extra.txt"), "x\n");
  ok(prove(a, "red", FAIL)); ok(prove(b, "red", FAIL));
  assert.notEqual(readLedger(a).evidence.red.state, readLedger(b).evidence.red.state);
});

// ---------- ledger compatibility and status ----------
test("TFE-22 an old ledger with no evidence loads: status, round, start and done still work", () => {
  const e = atStage("logic", "tests-pre", "pending");
  assert.equal(readLedger(e).evidence, undefined);
  ok(pipe(["status", "--ledger", e.ledger]));
  ok(pipe(["status", "--ledger", e.ledger, "--json"]));
  start(e, "tests-pre"); finish(e, "tests-pre");
  assert.equal(readLedger(e).evidence, undefined, "nothing invents evidence");
});

test("TFE-23 evidence survives later stages (start, done, round, stop) unchanged", () => {
  const e = redReady();
  ok(prove(e, "red", FAIL));
  const red = readLedger(e).evidence.red;
  finish(e, "tests-pre"); start(e, "build");
  ok(pipe(["round", "build", "--ledger", e.ledger]));
  finish(e, "build");
  ok(prove(e, "green", PASS));
  ok(pipe(["stop", "--ledger", e.ledger, "--reason", "stopped for the test"]));
  const now = readLedger(e).evidence;
  assert.deepEqual(now.red, red);
  assert.equal(now.green.passed, true);
});

test("TFE-24 status shows the evidence state in one line: none, red only, red and green, and never the command", () => {
  const e = redReady();
  const lineOf = () => {
    const r = ok(pipe(["status", "--ledger", e.ledger]));
    const lines = r.out.split("\n").filter((l) => /evidence/i.test(l));
    assert.equal(lines.length, 1, `want exactly one evidence line, got: ${r.out}`);
    assert.ok(!r.out.includes("process.exit"), "status must not print the command");
    return lines[0];
  };
  const none = lineOf();
  assert.match(none, /none|no /i);
  ok(prove(e, "red", FAIL));
  const redOnly = lineOf();
  assert.match(redOnly, /red/i); assert.notEqual(redOnly, none);
  finish(e, "tests-pre"); start(e, "build"); finish(e, "build");
  ok(prove(e, "green", PASS));
  const both = lineOf();
  assert.match(both, /red/i); assert.match(both, /green/i); assert.notEqual(both, redOnly);
});

// ---------- run-receipt: test_first ----------
const stg = (state, model, tokens, rounds, extra = {}) => ({ state, model, tokens, rounds, failures: 0, bugs: {}, ...extra });
const T0 = "2026-12-01T10:00:00.000Z", T1 = "2026-12-01T10:05:00.000Z";
const CMD = "node --test tests/secretproject-widgets.test.mjs";
const ev = (over = {}) => ({ exit: 1, passed: false, command: CMD, state: "a".repeat(40), sha: "b".repeat(40), at: T0, ...over });
const evGreen = (over = {}) => ev({ exit: 0, passed: true, state: "c".repeat(40), at: T1, ...over });
function ledgerObj(over = {}) {
  return {
    version: 1, lane: "logic", touches: "non-live", stopped: false, stop_reason: null,
    stages: {
      "staff-pm": stg("done", "sonnet", 4000, 1), "tests-pre": stg("done", "opus", 3000, 0), build: stg("done", "opus", 20000, 2),
      verify: { ...stg("done", "haiku", 2500, 1), verdict: "green" }, pr: stg("done", "sonnet", 1500, 0),
    },
    ...over,
  };
}
const withEv = (evidence, over = {}) => ledgerObj({ evidence, ...over });
const wr = (name, text) => { const p = path.join(tmp, `${n++}-${name}`); fs.writeFileSync(p, text); return p; };
const led = (obj) => wr("ledger-secretproject.json", JSON.stringify(obj));
const tf = (obj, extra = []) => JSON.parse(ok(receipt(["--ledger", led(obj), "--json", ...extra])).out);
const card = (obj, extra = []) => ok(receipt(["--ledger", led(obj), ...extra])).out;
const status = (obj) => tf(obj).test_first.status;

test("TFE-25 proven: red exited non-zero, green passed, same command, red before green, state changed", () => {
  const j = tf(withEv({ red: ev(), green: evGreen() }));
  assert.equal(j.test_first.status, "proven");
  assert.equal(typeof j.test_first.reason, "string");
  assert.ok(j.test_first.reason.length > 0);
  assert.deepEqual(Object.keys(j.test_first).sort(), ["reason", "status"]);
});

test("TFE-26 unproven: tests-pre done with no evidence at all (a hand-written note only)", () => {
  const j = tf(ledgerObj());
  assert.equal(j.test_first.status, "unproven");
  assert.match(j.test_first.reason, /no evidence|note|hand/i);
  assert.equal(status(withEv({})), "unproven"); // empty evidence object
});

test("TFE-27 unproven: red passed (the tests never failed)", () => {
  const j = tf(withEv({ red: ev({ exit: 0, passed: true }), green: evGreen() }));
  assert.equal(j.test_first.status, "unproven");
  assert.match(j.test_first.reason, /red|fail/i);
});

test("TFE-28 unproven: green failed", () => {
  const j = tf(withEv({ red: ev(), green: evGreen({ exit: 2, passed: false }) }));
  assert.equal(j.test_first.status, "unproven");
  assert.match(j.test_first.reason, /green|pass/i);
});

test("TFE-29 unproven: green missing, red missing, and red or green killed by the cap (exit null)", () => {
  assert.equal(status(withEv({ red: ev() })), "unproven");
  assert.equal(status(withEv({ green: evGreen() })), "unproven");
  assert.equal(status(withEv({ red: ev({ exit: null, passed: false }), green: evGreen() })), "unproven", "a killed red is not a failing test");
  assert.equal(status(withEv({ red: ev(), green: evGreen({ exit: null, passed: false }) })), "unproven");
});

test("TFE-30 unproven: red and green ran different commands", () => {
  const j = tf(withEv({ red: ev(), green: evGreen({ command: "node --test tests/other.test.mjs" }) }));
  assert.equal(j.test_first.status, "unproven");
  assert.match(j.test_first.reason, /command|same/i);
});

test("TFE-31 unproven: the state did not change between red and green", () => {
  const j = tf(withEv({ red: ev(), green: evGreen({ state: "a".repeat(40) }) }));
  assert.equal(j.test_first.status, "unproven");
  assert.match(j.test_first.reason, /change|state|same/i);
});

test("TFE-32 unproven: red recorded after green, and red at the same instant as green", () => {
  const after = tf(withEv({ red: ev({ at: T1 }), green: evGreen({ at: T0 }) }));
  assert.equal(after.test_first.status, "unproven");
  assert.match(after.test_first.reason, /before|order|after|first/i);
  assert.equal(status(withEv({ red: ev({ at: T0 }), green: evGreen({ at: T0 }) })), "unproven", "not strictly before");
});

test("TFE-33 unproven, not a crash, when evidence is malformed (bad time, text exit, non-object, missing command)", () => {
  for (const bad of [
    { red: ev({ at: "not a time" }), green: evGreen() },
    { red: ev({ exit: "1" }), green: evGreen() },
    { red: "failed", green: "passed" },
    { red: ev({ command: undefined }), green: evGreen({ command: undefined }) },
    { red: null, green: null },
    { red: ev({ passed: true }), green: evGreen() }, // passed disagrees with exit
  ]) assert.equal(status(withEv(bad)), "unproven", JSON.stringify(bad));
  const arr = receipt(["--ledger", led(ledgerObj({ evidence: [] })), "--json"]);
  assert.equal(arr.code, 0); assert.equal(JSON.parse(arr.out).test_first.status, "unproven");
});

test("TFE-34 missing: tests-pre is pending or started (not done, not skipped)", () => {
  for (const state of ["pending", "started"]) {
    const o = ledgerObj({ stopped: true, stop_reason: "plan-limit" });
    o.stages["tests-pre"] = stg(state, null, 0, 0);
    o.stages.build = stg("pending", null, 0, 0); o.stages.verify = stg("pending", null, 0, 0); o.stages.pr = stg("pending", null, 0, 0);
    assert.equal(status(o), "missing", `tests-pre ${state}`);
  }
});

test("TFE-35 missing wins over evidence: evidence on a ledger whose tests-pre is not done does not prove anything", () => {
  const o = withEv({ red: ev(), green: evGreen() });
  o.stages["tests-pre"] = stg("started", "opus", 0, 0);
  assert.equal(status(o), "missing");
});

test("TFE-36 n/a: tests-pre skipped on docs, config and review lanes, with or without evidence", () => {
  for (const lane of ["docs", "config", "review"]) {
    const o = ledgerObj({ lane });
    o.stages["tests-pre"] = stg("skipped", null, 0, 0); o.stages.build = stg("skipped", null, 0, 0);
    assert.equal(status(o), "n/a", lane);
    assert.equal(status({ ...o, evidence: { red: ev(), green: evGreen() } }), "n/a", `${lane} with stray evidence`);
  }
});

test("TFE-37 the card has one Test-first line with status and reason for every status", () => {
  const na = ledgerObj({ lane: "docs" }); na.stages["tests-pre"] = stg("skipped", null, 0, 0); na.stages.build = stg("skipped", null, 0, 0);
  const miss = ledgerObj(); miss.stages["tests-pre"] = stg("pending", null, 0, 0);
  const cases = { proven: withEv({ red: ev(), green: evGreen() }), unproven: ledgerObj(), missing: miss, "n/a": na };
  for (const [s, o] of Object.entries(cases)) {
    const lines = card(o).split("\n").filter((l) => /^Test-first:/.test(l));
    assert.equal(lines.length, 1, `${s}: want one Test-first line`);
    assert.match(lines[0], new RegExp(`^Test-first: ${s.replace("/", "\\/")} \\(.+\\)$`), s);
  }
});

test("TFE-38 a receipt never says test-first without evidence: no 'proven' on the card or JSON unless the evidence proves it", () => {
  const miss = ledgerObj(); miss.stages["tests-pre"] = stg("pending", null, 0, 0);
  for (const o of [ledgerObj(), withEv({}), withEv({ red: ev() }), withEv({ red: ev({ exit: 0, passed: true }), green: evGreen() }), miss]) {
    assert.doesNotMatch(card(o), /Test-first: proven/);
    assert.notEqual(tf(o).test_first.status, "proven");
  }
});

test("TFE-39 the reason is plain words: no command, path, sha, state or time from the evidence", () => {
  const paths = "/home/someone/secretproject/tests";
  const bads = [
    withEv({ red: ev({ command: `${CMD} ${paths}` }), green: evGreen({ command: `${CMD} ${paths}`, state: "a".repeat(40) }) }),
    withEv({ red: ev({ command: `${CMD} ${paths}` }), green: evGreen({ command: "other " + paths }) }),
    withEv({ red: ev({ command: `${CMD} ${paths}`, exit: 0, passed: true }), green: evGreen({ command: `${CMD} ${paths}` }) }),
    withEv({ red: ev({ command: `${CMD} ${paths}` }), green: evGreen({ command: `${CMD} ${paths}`, exit: 5, passed: false }) }),
    withEv({ red: ev({ command: `${CMD} ${paths}` }) }),
  ];
  const ok1 = withEv({ red: ev({ command: `${CMD} ${paths}` }), green: evGreen({ command: `${CMD} ${paths}` }) });
  for (const o of [ok1, ...bads]) {
    const reason = tf(o).test_first.reason;
    for (const bit of ["secretproject", "node --test", "/home", paths, "aaaaaaaa", "bbbbbbbb", "cccccccc", "2026-12-01", "T10:0"]) assert.ok(!reason.includes(bit), `reason leaks ${bit}: ${reason}`);
    const text = card(o) + JSON.stringify(tf(o));
    for (const bit of ["secretproject-widgets", "node --test", "/home/someone", "aaaaaaaa", "bbbbbbbb", "cccccccc"]) assert.ok(!text.includes(bit), `output leaks ${bit}`);
  }
});

test("TFE-40 --json carries test_first as {status, reason} and the old fields are all still there", () => {
  const plain = JSON.parse(ok(receipt(["--ledger", led(ledgerObj()), "--json"])).out);
  for (const k of ["idea", "lane", "touches", "stopped", "stop_reason", "stages", "tokens_measured", "totals", "verify_verdict", "elapsed_min", "dependencies_added", "gates", "gates_passed", "gates_failed", "outcome", "outcome_reason", "test_first"]) assert.ok(k in plain, `missing ${k}`);
  assert.deepEqual(Object.keys(plain.stages["tests-pre"]).sort(), ["model", "rounds", "state", "tokens"], "stage rows must not grow evidence");
});

test("TFE-41 --blind omits test-first from JSON and the card, and proven and unproven blind outputs are identical", () => {
  const proven = withEv({ red: ev(), green: evGreen() }), unproven = ledgerObj();
  for (const o of [proven, unproven]) {
    assert.ok(!("test_first" in tf(o, ["--blind"])), "blind JSON has test_first");
    assert.doesNotMatch(card(o, ["--blind"]), /test.?first|proven/i);
  }
  assert.equal(card(proven, ["--blind"]), card(unproven, ["--blind"]));
  assert.equal(JSON.stringify(tf(proven, ["--blind"])), JSON.stringify(tf(unproven, ["--blind"])));
});

test("TFE-42 the outcome and its reason do not change with test-first status", () => {
  const miss = ledgerObj(); miss.stages["tests-pre"] = stg("pending", null, 0, 0);
  const base = tf(ledgerObj());
  assert.equal(base.outcome, "complete");
  for (const o of [withEv({ red: ev(), green: evGreen() }), withEv({ red: ev({ exit: 0, passed: true }) }), withEv({})]) {
    const j = tf(o);
    assert.equal(j.outcome, "complete"); assert.equal(j.outcome_reason, base.outcome_reason);
  }
  assert.equal(tf(miss).outcome, "partial", "missing comes from the unfinished stage as before");
  const stopped = withEv({ red: ev(), green: evGreen() }, { stopped: true, stop_reason: "plan-limit" });
  const j = tf(stopped);
  assert.equal(j.outcome, "partial"); assert.equal(j.test_first.status, "proven", "a stopped run still reports its evidence");
  assert.match(card(stopped), /Outcome: \*\*partial\*\*/);
});

test("TFE-43 a ledger without an evidence field still loads and reports a status (old ledgers)", () => {
  const o = ledgerObj(); assert.equal(o.evidence, undefined);
  const r = receipt(["--ledger", led(o), "--json"]);
  assert.equal(r.code, 0); assert.equal(JSON.parse(r.out).test_first.status, "unproven");
});

test("TFE-44 evidence in the ledger is never printed back: --out file and stdout carry no command text", () => {
  const out = path.join(tmp, `${n++}-card.md`);
  const o = withEv({ red: ev(), green: evGreen() });
  const r = ok(receipt(["--ledger", led(o), "--out", out]));
  for (const text of [r.out, fs.readFileSync(out, "utf8")]) assert.ok(!text.includes("secretproject-widgets"));
});

// ---------- end to end: prove writes what the receipt reads ----------
function lifecycle(changeBetween) {
  const e = redReady();
  const cmd = node("const fs=require('fs');process.exit(fs.existsSync(process.argv[1])?0:1)", path.join(e.repo, "feature.txt"));
  ok(prove(e, "red", cmd));
  finish(e, "tests-pre"); start(e, "build");
  if (changeBetween) fs.writeFileSync(path.join(e.repo, "feature.txt"), "built\n");
  finish(e, "build");
  ok(prove(e, "green", cmd));
  return e;
}

test("TFE-45 end to end: red then a real change then green is proven on the receipt", () => {
  const e = lifecycle(true);
  const l = readLedger(e);
  assert.equal(l.evidence.red.passed, false); assert.equal(l.evidence.green.passed, true);
  assert.notEqual(l.evidence.red.state, l.evidence.green.state);
  assert.equal(JSON.parse(ok(receipt(["--ledger", e.ledger, "--json"])).out).test_first.status, "proven");
});

test("TFE-46 end to end: the same command with no change between red and green is unproven, and the card says so", () => {
  const e = redReady();
  ok(prove(e, "red", FAIL)); finish(e, "tests-pre"); start(e, "build"); finish(e, "build");
  ok(prove(e, "green", node("process.exit(0)"))); // different command and no change
  assert.equal(JSON.parse(ok(receipt(["--ledger", e.ledger, "--json"])).out).test_first.status, "unproven");
  const e2 = redReady();
  const flaky = node("const fs=require('fs');const p=process.argv[1];const had=fs.existsSync(p);fs.writeFileSync(p,'x');process.exit(had?0:1)", path.join(e2.dir, "toggle"));
  ok(prove(e2, "red", flaky)); finish(e2, "tests-pre"); start(e2, "build"); finish(e2, "build");
  ok(prove(e2, "green", flaky)); // passes on the second call only, tree unchanged (toggle file is outside the repo)
  const j = JSON.parse(ok(receipt(["--ledger", e2.ledger, "--json"])).out);
  assert.equal(j.test_first.status, "unproven");
  assert.match(card(readLedger(e2)), /^Test-first: unproven \(/m);
});
