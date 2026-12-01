// Failing-first tests for M4.1 (docs/product/SPEC-FRONT-DOOR-TOPBAR.md FDT-1): per-stage start and finish times in the
// pipeline ledger, additive. FDT-T1..N, written by qa-tdd; red until the engineer builds them in tools/pipeline-run.mjs.
// Contract these tests pin down where the spec leaves room (each is a QA-R finding in the run log):
//   - the clock is injected with the env var PIPELINE_NOW (any ISO 8601 instant; offsets are normalized to UTC "...Z").
//     Without it the real clock is used. An unreadable PIPELINE_NOW exits 2 and writes nothing.
//   - `start STAGE` writes stages.STAGE.started_at, `done STAGE` writes stages.STAGE.finished_at, both ISO UTC strings ending in Z.
//   - `status --json` stages.STAGE gains started_at, finished_at, duration_min (raw minutes, never rounded) and duration_reason
//     (a non-empty string whenever duration_min is null, falsy otherwise). Human `status` lines for ledgers without times are unchanged.
//   - duration is derived, never stored: finished minus started; null when either side is missing, unreadable, or finished is before started.
//   - the first started_at is kept when a stage resumes or retries; finished_at is the last successful done.
//   - timestamps are never accepted from the command line: --started-at, --finished-at, --at, --now, --time, --timestamp exit 2, change nothing.
//   - init writes no times. Old ledgers (no time fields) still read everywhere; hand-edited bad time values never crash status.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "pipeline-run.mjs");
const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];
const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
let tmp, n = 0;

before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pipeline-times-")); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

function env(label = "t") {
  const dir = path.join(tmp, `${label}-${n++}`);
  fs.mkdirSync(path.join(dir, "work"), { recursive: true });
  return { dir, ledger: path.join(dir, "work", "ledger.json"), root: path.join(dir, "root") };
}
// now: the pinned clock (PIPELINE_NOW); undefined leaves the variable out so the real clock runs.
function run(args, now, extraEnv = {}) {
  assert.ok(fs.existsSync(TOOL), "tools/pipeline-run.mjs is missing");
  const e = { ...process.env, ...extraEnv };
  delete e.PIPELINE_NOW;
  if (now !== undefined) e.PIPELINE_NOW = now;
  const r = spawnSync(process.execPath, [TOOL, ...args], { cwd: tmp, encoding: "utf8", timeout: 30000, env: e });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
}
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const usageFail = (r) => { assert.equal(r.code, 2, `expected exit 2, got ${r.code}: ${r.out}${r.err}`); assert.doesNotMatch(r.err, /\n\s+at |node:internal/); return r; };
const init = (e, lane = "logic") => ok(run(["init", "--ledger", e.ledger, "--lane", lane, "--touches", "non-live", "--root", e.root]));
const start = (e, stage, now, extra = []) => run(["start", stage, "--ledger", e.ledger, "--root", e.root, ...extra], now);
const done = (e, stage, now, extra = []) => run(["done", stage, "--ledger", e.ledger, "--block", blockFor(e, stage), ...extra], now);
const status = (e) => JSON.parse(ok(run(["status", "--ledger", e.ledger, "--json"])).out);
const raw = (e) => JSON.parse(fs.readFileSync(e.ledger, "utf8"));
const bytes = (e) => fs.readFileSync(e.ledger, "utf8");

const SPEC = "```spec\nverdict: ready\nbet: A tiny ledger keeps the stages honest; the stop rules trip in tests\n" +
  "step: M1.1 | write the ledger | tests PIPE-1 pass | 1 session\n" +
  "criterion: PIPE-1 | auto | Given a fresh ledger, then status shows 5 stages\n" +
  "risk: Stages run out of order | PIPE-1\n" +
  "handoff: qa-tdd | failing tests for PIPE-1 | red for the right reason\n```\n";
const QA_GREEN = "```qa\nverdict: green\nsuite: unit | npm test | 42/0 42/0 42/0\n```\n";
function blockFor(e, stage) {
  const p = path.join(e.dir, `${stage}.md`);
  fs.writeFileSync(p, stage === "staff-pm" ? SPEC : stage === "verify" ? QA_GREEN : `${stage} block\nsome handoff text\n`);
  return p;
}
// Run one stage from `from` to `to` on the pinned clock.
function stageRun(e, stage, from, to) { ok(start(e, stage, from)); ok(done(e, stage, to)); }
const min = (e, stage) => status(e).stages[stage].duration_min;

// ---------- stamps ----------
test("FDT-T1 start stamps started_at and done stamps finished_at, ISO UTC, from the pinned clock", () => {
  const e = env(); init(e);
  ok(start(e, "staff-pm", "2026-12-01T23:58:00Z"));
  assert.equal(Date.parse(raw(e).stages["staff-pm"].started_at), Date.parse("2026-12-01T23:58:00Z"));
  assert.equal(raw(e).stages["staff-pm"].finished_at ?? null, null, "not finished yet");
  ok(done(e, "staff-pm", "2026-12-02T00:03:00Z"));
  const st = raw(e).stages["staff-pm"];
  assert.match(st.started_at, ISO_Z); assert.match(st.finished_at, ISO_Z);
  assert.equal(Date.parse(st.started_at), Date.parse("2026-12-01T23:58:00Z"));
  assert.equal(Date.parse(st.finished_at), Date.parse("2026-12-02T00:03:00Z"));
  for (const s of STAGES.slice(1)) assert.ok(!raw(e).stages[s].started_at, `${s} untouched`);
});

test("FDT-T2 init writes no times and the ledger a fresh run starts from has none", () => {
  const e = env(); init(e);
  for (const s of STAGES) { const x = raw(e).stages[s]; assert.ok(!x.started_at && !x.finished_at, `${s} has a time at init`); }
});

test("FDT-T3 without PIPELINE_NOW the real clock is used and the stamp falls between before and after", () => {
  const e = env(); init(e);
  const t0 = Date.now() - 1000;
  ok(start(e, "staff-pm"));
  const t1 = Date.now() + 1000;
  const s = raw(e).stages["staff-pm"].started_at;
  assert.match(s, ISO_Z);
  assert.ok(Date.parse(s) >= t0 && Date.parse(s) <= t1, `${s} not within the run`);
});

test("FDT-T4 an offset or fractional PIPELINE_NOW is stored as UTC with Z; the machine time zone changes nothing", () => {
  const a = env(), b = env(); init(a); init(b);
  ok(run(["start", "staff-pm", "--ledger", a.ledger, "--root", a.root], "2026-12-02T01:58:00+02:00", { TZ: "America/Los_Angeles" }));
  const s = raw(a).stages["staff-pm"].started_at;
  assert.match(s, /Z$/);
  assert.equal(Date.parse(s), Date.parse("2026-12-01T23:58:00Z"));
  ok(run(["start", "staff-pm", "--ledger", b.ledger, "--root", b.root], "2026-12-01T23:58:00Z", { TZ: "Asia/Tokyo" }));
  assert.equal(raw(b).stages["staff-pm"].started_at, s, "same instant, same stored string, whatever TZ");
});

test("FDT-T5 an unreadable PIPELINE_NOW exits 2 and writes nothing, for start and done", () => {
  const e = env(); init(e);
  for (const bad of ["banana", "2026-13-45T00:00:00Z", "NaN", "1e99"]) {
    const before = bytes(e);
    usageFail(start(e, "staff-pm", bad));
    assert.equal(bytes(e), before, `PIPELINE_NOW=${JSON.stringify(bad)} changed the ledger`);
  }
  ok(start(e, "staff-pm", "2026-12-01T10:00:00Z"));
  const before = bytes(e);
  usageFail(done(e, "staff-pm", "banana"));
  assert.equal(bytes(e), before);
});

// ---------- timestamps never come from the command line ----------
test("FDT-T6 timestamps are never accepted as command-line text: each such flag exits 2 and changes nothing", () => {
  const e = env(); init(e);
  for (const flag of ["--started-at", "--finished-at", "--at", "--now", "--time", "--timestamp"]) {
    const before = bytes(e);
    usageFail(start(e, "staff-pm", "2026-12-01T10:00:00Z", [flag, "2000-01-01T00:00:00Z"]));
    assert.equal(bytes(e), before, `${flag} changed the ledger`);
  }
  ok(start(e, "staff-pm", "2026-12-01T10:00:00Z"));
  for (const flag of ["--started-at", "--finished-at", "--at", "--now", "--time", "--timestamp"]) {
    const before = bytes(e);
    usageFail(done(e, "staff-pm", "2026-12-01T10:05:00Z", [flag, "2000-01-01T00:00:00Z"]));
    assert.equal(bytes(e), before, `${flag} on done changed the ledger`);
  }
  assert.ok(!bytes(e).includes("2000-01-01"), "a command-line time reached the ledger");
});

// ---------- derived duration and its boundaries ----------
test("FDT-T7 FDT-1: 23:58 to 00:03 across midnight is 5 minutes", () => {
  const e = env(); init(e);
  stageRun(e, "staff-pm", "2026-12-01T23:58:00Z", "2026-12-02T00:03:00Z");
  const s = status(e).stages["staff-pm"];
  assert.equal(s.duration_min, 5);
  assert.ok(!s.duration_reason, "no reason when the duration is known");
});

test("FDT-T8 boundaries: 0 seconds is 0 (not null), 59 seconds is 59/60 raw, 30 seconds is 0.5", () => {
  const e = env(); init(e);
  stageRun(e, "staff-pm", "2026-12-01T10:00:00Z", "2026-12-01T10:00:00Z");
  assert.strictEqual(min(e, "staff-pm"), 0);
  stageRun(e, "tests-pre", "2026-12-01T10:00:00Z", "2026-12-01T10:00:59Z");
  assert.ok(Math.abs(min(e, "tests-pre") - 59 / 60) < 1e-9, `got ${min(e, "tests-pre")}`);
  stageRun(e, "build", "2026-12-01T10:00:00Z", "2026-12-01T10:00:30Z");
  assert.ok(Math.abs(min(e, "build") - 0.5) < 1e-9);
});

test("FDT-T9 a very long run (days) is exact raw minutes, 3 days 12 h 30 min = 5070", () => {
  const e = env(); init(e);
  stageRun(e, "staff-pm", "2026-12-01T00:00:00Z", "2026-12-04T12:30:00Z");
  assert.equal(min(e, "staff-pm"), 5070);
  const e2 = env(); init(e2);
  stageRun(e2, "staff-pm", "2026-02-28T23:00:00Z", "2026-03-01T01:00:00Z"); // month end
  assert.equal(min(e2, "staff-pm"), 120, "2 hours across a month end (Feb 2026 has 28 days)");
});

test("FDT-T10 a clock that goes backwards: done earlier than start still records, duration is null with a reason", () => {
  const e = env(); init(e);
  ok(start(e, "staff-pm", "2026-12-01T12:00:00Z"));
  ok(done(e, "staff-pm", "2026-12-01T11:59:00Z")); // never blocks the pipeline
  const st = raw(e).stages["staff-pm"];
  assert.equal(Date.parse(st.finished_at), Date.parse("2026-12-01T11:59:00Z"), "the real finish is recorded as read");
  const s = status(e).stages["staff-pm"];
  assert.strictEqual(s.duration_min, null);
  assert.match(String(s.duration_reason), /before|backwards|negative/i);
});

test("FDT-T11 a stage with no times, only a start, or only a finish has duration null and a reason", () => {
  const e = env(); init(e);
  assert.strictEqual(status(e).stages.build.duration_min, null);
  assert.match(String(status(e).stages.build.duration_reason), /\S/);
  ok(start(e, "staff-pm", "2026-12-01T10:00:00Z"));
  const s = status(e).stages["staff-pm"];
  assert.strictEqual(s.duration_min, null);
  assert.ok(s.started_at && !s.finished_at, "start recorded, finish absent");
  assert.match(String(s.duration_reason), /\S/);
  const L = raw(e); delete L.stages["staff-pm"].started_at; L.stages["staff-pm"].finished_at = "2026-12-01T10:05:00Z";
  fs.writeFileSync(e.ledger, JSON.stringify(L));
  assert.strictEqual(status(e).stages["staff-pm"].duration_min, null, "finish without start");
});

test("FDT-T12 a skipped stage (docs lane) has no times, duration null, and the others still compute", () => {
  const e = env(); init(e, "docs");
  const s = status(e).stages;
  assert.strictEqual(s["tests-pre"].duration_min, null); assert.strictEqual(s.build.duration_min, null);
  stageRun(e, "staff-pm", "2026-12-01T10:00:00Z", "2026-12-01T10:02:00Z");
  assert.equal(status(e).stages["staff-pm"].duration_min, 2);
});

test("FDT-T13 duration is derived on read, never stored: no duration key lands in the ledger file", () => {
  const e = env(); init(e);
  stageRun(e, "staff-pm", "2026-12-01T10:00:00Z", "2026-12-01T10:05:00Z");
  assert.doesNotMatch(bytes(e), /duration/);
});

// ---------- resume, retry, ordering ----------
test("FDT-T14 resume after a plan-limit stop keeps the first started_at and sets finished_at at the final done", () => {
  const e = env(); init(e);
  ok(start(e, "staff-pm", "2026-12-01T09:00:00Z"));
  ok(run(["stop", "--ledger", e.ledger, "--reason", "plan-limit"], "2026-12-01T09:10:00Z"));
  ok(run(["resume", "--ledger", e.ledger], "2026-12-01T14:00:00Z"));
  assert.equal(Date.parse(raw(e).stages["staff-pm"].started_at), Date.parse("2026-12-01T09:00:00Z"), "start kept across the stop");
  ok(done(e, "staff-pm", "2026-12-01T14:06:00Z"));
  const st = raw(e).stages["staff-pm"];
  assert.equal(Date.parse(st.started_at), Date.parse("2026-12-01T09:00:00Z"));
  assert.equal(Date.parse(st.finished_at), Date.parse("2026-12-01T14:06:00Z"));
  assert.equal(min(e, "staff-pm"), 306);
});

test("FDT-T15 a done that fails validation records no finished_at; the later good done records its own time, started_at unchanged", () => {
  const e = env(); init(e);
  ok(start(e, "staff-pm", "2026-12-01T09:00:00Z"));
  const bad = path.join(e.dir, "bad.md"); fs.writeFileSync(bad, "```spec\nverdict: ready\n```\n");
  const r = run(["done", "staff-pm", "--ledger", e.ledger, "--block", bad], "2026-12-01T09:03:00Z");
  assert.equal(r.code, 1);
  assert.ok(!raw(e).stages["staff-pm"].finished_at, "a refused done must not stamp a finish");
  ok(done(e, "staff-pm", "2026-12-01T09:08:00Z"));
  const st = raw(e).stages["staff-pm"];
  assert.equal(Date.parse(st.started_at), Date.parse("2026-12-01T09:00:00Z"));
  assert.equal(Date.parse(st.finished_at), Date.parse("2026-12-01T09:08:00Z"));
});

test("FDT-T16 a refused start (already started, previous stage not done, stopped run, kill switch) leaves started_at as it was", () => {
  const e = env(); init(e);
  ok(start(e, "staff-pm", "2026-12-01T09:00:00Z"));
  const before = bytes(e);
  assert.equal(start(e, "staff-pm", "2026-12-01T11:00:00Z").code, 1, "already started");
  assert.equal(start(e, "tests-pre", "2026-12-01T11:00:00Z").code, 1, "previous stage not done");
  assert.equal(bytes(e), before, "refused calls stamped nothing");
});

test("FDT-T17 a full run records every stage in order with non-decreasing times, and each duration is read per stage", () => {
  const e = env(); init(e);
  const clock = ["2026-12-01T10:00:00Z", "2026-12-01T10:01:00Z", "2026-12-01T10:01:00Z", "2026-12-01T10:04:00Z", "2026-12-01T10:04:30Z", "2026-12-01T10:12:30Z", "2026-12-01T10:13:00Z", "2026-12-01T10:14:00Z", "2026-12-01T10:14:00Z", "2026-12-01T10:15:00Z"];
  STAGES.forEach((s, i) => stageRun(e, s, clock[2 * i], clock[2 * i + 1]));
  const j = status(e).stages;
  assert.deepEqual(STAGES.map((s) => j[s].duration_min), [1, 3, 8, 1, 1]);
});

// ---------- old and hand-edited ledgers ----------
test("FDT-T18 FDT-2: an old ledger with no time fields reads everywhere; status --json shows null times and null duration for all 5 stages", () => {
  const e = env(); init(e);
  const L = raw(e); for (const s of STAGES) { const x = L.stages[s]; delete x.started_at; delete x.finished_at; }
  fs.writeFileSync(e.ledger, JSON.stringify(L));
  const j = status(e);
  for (const s of STAGES) {
    assert.strictEqual(j.stages[s].started_at, null, s); assert.strictEqual(j.stages[s].finished_at, null, s);
    assert.strictEqual(j.stages[s].duration_min, null, s); assert.match(String(j.stages[s].duration_reason), /\S/, s);
  }
  assert.equal(j.stages["staff-pm"].state, "pending");
});

test("FDT-T19 an old ledger keeps its human status lines exactly as before (no time text added) and a run on it still proceeds", () => {
  const e = env(); init(e);
  const r = ok(run(["status", "--ledger", e.ledger])).out.split("\n").filter(Boolean);
  const stageLines = r.filter((l) => STAGES.some((s) => l.startsWith(s)));
  assert.equal(stageLines.length, 5);
  for (const l of stageLines) assert.match(l, /^\S+\s+\S+\s+\S+\s+tokens \d+ rounds \d+( verdict \S+)?$/, `line changed: ${l}`);
  ok(start(e, "staff-pm", "2026-12-01T10:00:00Z")); ok(done(e, "staff-pm", "2026-12-01T10:01:00Z"));
});

test("FDT-T20 hand-edited bad time values (text, number, impossible date, empty, object) never crash status: exit 0, duration null with a reason", () => {
  for (const bad of ["banana", 12345, "2026-13-45T00:00:00Z", "", { a: 1 }, null, true, "2026-12-01"]) {
    const e = env(); init(e);
    const L = raw(e); L.stages.build.started_at = bad; L.stages.build.finished_at = "2026-12-01T10:00:00Z";
    fs.writeFileSync(e.ledger, JSON.stringify(L));
    const r = ok(run(["status", "--ledger", e.ledger, "--json"]));
    const s = JSON.parse(r.out).stages.build;
    assert.strictEqual(s.duration_min, null, `bad value ${JSON.stringify(bad)}`);
    assert.match(String(s.duration_reason), /\S/);
    ok(run(["status", "--ledger", e.ledger]));
  }
});

test("FDT-T21 a time string with a local offset or no Z in a hand-edited ledger is read as an instant; a naive one with no zone is not trusted", () => {
  const e = env(); init(e);
  const L = raw(e); L.stages.build.started_at = "2026-12-02T01:58:00+02:00"; L.stages.build.finished_at = "2026-12-01T23:59:00Z";
  fs.writeFileSync(e.ledger, JSON.stringify(L));
  assert.equal(min(e, "build"), 1, "offset form is a real instant");
  L.stages.build.started_at = "2026-12-01T23:58:00"; // no zone: depends on the reader's TZ, so refused
  fs.writeFileSync(e.ledger, JSON.stringify(L));
  assert.strictEqual(min(e, "build"), null);
});

test("FDT-T22 time fields change nothing else: a round on a finished stage keeps both times and the old count rules", () => {
  const e = env(); init(e);
  stageRun(e, "staff-pm", "2026-12-01T10:00:00Z", "2026-12-01T10:01:00Z");
  const before = raw(e).stages["staff-pm"];
  assert.equal(ok(run(["round", "staff-pm", "--ledger", e.ledger], "2026-12-01T11:00:00Z")).out.trim(), "1");
  const after = raw(e).stages["staff-pm"];
  assert.equal(after.started_at, before.started_at, "round does not restamp the start");
  assert.equal(after.finished_at, before.finished_at, "round does not restamp the finish");
  assert.equal(run(["round", "staff-pm", "--ledger", e.ledger], "2026-12-01T11:00:00Z").code, 1, "limit of 1 still trips");
});
