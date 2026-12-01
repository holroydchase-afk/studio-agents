// Failing-first tests for M4.1 (docs/product/SPEC-FRONT-DOOR-TOPBAR.md FDT-1, FDT-2): per-stage times in run-receipt.
// FDT-R1..N, written by qa-tdd; red until the engineer builds them in tools/run-receipt.mjs. Existing RECEIPT tests must stay green.
// Contract these tests pin down where the spec leaves room (each is a QA-R finding in the run log):
//   - Ledger stage rows may carry started_at and finished_at (ISO strings written by pipeline-run). The receipt reads them.
//   - --json gains a TOP-LEVEL stage_times: {<stage>: {started_at, finished_at, duration_min, duration_reason}} for all 5 stages.
//     It is NOT put inside stages.<stage>: RECEIPT-3 and TFE-? pin the stage row to exactly {state, model, tokens, rounds}.
//   - duration_min is RAW minutes (finished minus started), null when either side is missing, unreadable, or finished is before
//     started; duration_reason is a non-empty string exactly when duration_min is null.
//   - The human card's stage line ends with the time: "about N min" (whole minutes, rounded for display only), "under a minute"
//     under 30 s, or "time not recorded" for null. It never prints "0 min" for an unknown time and never a raw timestamp.
//   - elapsed_min and the "Lane: ..., N min" line keep the existing --elapsed-min rule and are never derived from stage times.
//   - --blind strips all of it (times are in the list of things that could tell a grader the arm).
//   - Bad time values in a ledger never make it unusable (exit 0, null duration).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "run-receipt.mjs");
const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "run-receipt-times-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const stage = (state, model, tokens, rounds, extra = {}) => ({ state, model, tokens, rounds, failures: 0, bugs: {}, ...extra });
function ledgerObj(times = {}, over = {}) {
  const t = (s) => (times[s] ? { started_at: times[s][0], finished_at: times[s][1] } : {});
  return {
    version: 1, lane: "logic", touches: "non-live", stopped: false, stop_reason: null,
    stages: {
      "staff-pm": stage("done", "sonnet", 4000, 1, t("staff-pm")),
      "tests-pre": stage("done", "opus", 3000, 0, t("tests-pre")),
      build: stage("done", "opus", 20000, 2, t("build")),
      verify: { ...stage("done", "haiku", 2500, 1, t("verify")), verdict: "green" },
      pr: stage("done", "sonnet", 1500, 0, t("pr")),
    },
    ...over,
  };
}
const write = (name, text) => { const p = path.join(tmp, `${n++}-${name}`); fs.writeFileSync(p, text); return p; };
const ledger = (obj) => write("ledger.json", JSON.stringify(obj));
const run = (args) => { const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", timeout: 30000 }); return { code: r.status, out: r.stdout || "", err: r.stderr || "" }; };
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const json = (obj, extra = []) => JSON.parse(ok(run(["--ledger", ledger(obj), ...extra, "--json"])).out);
const card = (obj, extra = []) => ok(run(["--ledger", ledger(obj), ...extra])).out;
const stageLine = (out, s) => out.split("\n").find((l) => l.startsWith(`- ${s}:`)) || assert.fail(`no line for ${s}`);
const ALL = (a, b) => Object.fromEntries(STAGES.map((s) => [s, [a, b]]));
const Z = (hm, day = "01") => `2026-12-${day}T${hm}Z`;

test("FDT-R1 FDT-1: stage_times carries started_at, finished_at and raw duration_min for every stage; 23:58 to 00:03 is 5", () => {
  const j = json(ledgerObj({ build: [Z("23:58:00"), Z("00:03:00", "02")] }));
  assert.deepEqual(Object.keys(j.stage_times), STAGES);
  assert.deepEqual(Object.keys(j.stage_times.build).sort(), ["duration_min", "duration_reason", "finished_at", "started_at"]);
  assert.equal(j.stage_times.build.duration_min, 5);
  assert.equal(Date.parse(j.stage_times.build.started_at), Date.parse(Z("23:58:00")));
});

test("FDT-R2 the stage rows stay exactly {state, model, tokens, rounds}: times are additive beside them, not inside", () => {
  const j = json(ledgerObj({ build: [Z("10:00:00"), Z("10:05:00")] }));
  assert.deepEqual(j.stages.build, { state: "done", model: "opus", tokens: 20000, rounds: 2 });
});

test("FDT-R3 FDT-2: an old ledger with no times builds; every stage time is null, with a reason, and the card says time not recorded 5 times, never 0 min", () => {
  const obj = ledgerObj();
  const j = json(obj);
  for (const s of STAGES) {
    assert.strictEqual(j.stage_times[s].started_at, null, s); assert.strictEqual(j.stage_times[s].finished_at, null, s);
    assert.strictEqual(j.stage_times[s].duration_min, null, s); assert.match(String(j.stage_times[s].duration_reason), /\S/, s);
  }
  const out = card(obj);
  assert.equal((out.match(/time not recorded/g) || []).length, 5);
  assert.doesNotMatch(out, /\b0 min\b/);
  for (const s of STAGES) assert.match(stageLine(out, s), /time not recorded$/);
});

test("FDT-R4 old ledger output is otherwise unchanged: the stage line keeps its start, only the time tail is new", () => {
  const out = card(ledgerObj());
  assert.match(stageLine(out, "build"), /^- build: done on opus, 20000 tokens, 2 rounds/);
  assert.match(out, /^Outcome: \*\*complete\*\*/m);
});

test("FDT-R5 display rounding: 0 s and 29 s are 'under a minute', 31 s and 59 s are 'about 1 min', 5 min is 'about 5 min'; json stays raw", () => {
  const obj = ledgerObj({
    "staff-pm": [Z("10:00:00"), Z("10:00:00")], "tests-pre": [Z("10:00:00"), Z("10:00:29")], build: [Z("10:00:00"), Z("10:00:31")],
    verify: [Z("10:00:00"), Z("10:00:59")], pr: [Z("23:58:00"), Z("00:03:00", "02")],
  });
  const out = card(obj);
  assert.match(stageLine(out, "staff-pm"), /under a minute$/); assert.match(stageLine(out, "tests-pre"), /under a minute$/);
  assert.match(stageLine(out, "build"), /about 1 min$/); assert.match(stageLine(out, "verify"), /about 1 min$/);
  assert.match(stageLine(out, "pr"), /about 5 min$/);
  const j = json(obj);
  assert.strictEqual(j.stage_times["staff-pm"].duration_min, 0, "0 s is 0, not null");
  assert.ok(Math.abs(j.stage_times.verify.duration_min - 59 / 60) < 1e-9);
  assert.ok(Math.abs(j.stage_times["tests-pre"].duration_min - 29 / 60) < 1e-9);
  assert.doesNotMatch(out, /time not recorded/);
});

test("FDT-R6 three stages of 0.4 minutes: each reads 'under a minute' and the card prints no sum of rows", () => {
  const obj = ledgerObj({ "staff-pm": [Z("10:00:00"), Z("10:00:24")], "tests-pre": [Z("10:01:00"), Z("10:01:24")], build: [Z("10:02:00"), Z("10:02:24")] });
  const out = card(obj, ["--elapsed-min", "1.2"]);
  for (const s of ["staff-pm", "tests-pre", "build"]) assert.match(stageLine(out, s), /under a minute$/);
  assert.match(out, /^Lane: logic, touches non-live, 1\.2 min$/m, "the total is the --elapsed-min value as given");
  assert.doesNotMatch(out, /Totals[\s\S]*\bmin\b/, "no minutes total derived from the rows");
});

test("FDT-R7 total elapsed keeps the existing rule: --elapsed-min wins as given, and absent stays null whatever the stage times sum to", () => {
  const obj = ledgerObj(ALL(Z("10:00:00"), Z("10:10:00")));
  assert.equal(json(obj, ["--elapsed-min", "75"]).elapsed_min, 75);
  assert.strictEqual(json(obj).elapsed_min, null, "no derivation from stage times");
  assert.doesNotMatch(card(obj), /^Lane: .*\d min$/m);
});

test("FDT-R8 a very long stage (3 d 12 h 30 min) is exact raw minutes and prints whole minutes, not days or exponent", () => {
  const obj = ledgerObj({ build: [Z("00:00:00"), Z("12:30:00", "04")] });
  assert.equal(json(obj).stage_times.build.duration_min, 5070);
  assert.match(stageLine(card(obj), "build"), /about 5070 min$/);
});

test("FDT-R9 finished before started: duration null with a reason naming it, card says time not recorded, never a negative or 0 min", () => {
  const obj = ledgerObj({ build: [Z("12:00:00"), Z("11:59:00")] });
  const j = json(obj);
  assert.strictEqual(j.stage_times.build.duration_min, null);
  assert.match(j.stage_times.build.duration_reason, /before|backwards|negative/i);
  const line = stageLine(card(obj), "build");
  assert.match(line, /time not recorded$/); assert.doesNotMatch(line, /-\d|\b0 min\b/);
});

test("FDT-R10 only one side recorded: started only, finished only; both null duration with a reason, no crash", () => {
  const a = ledgerObj(); a.stages.build.started_at = Z("10:00:00");
  const b = ledgerObj(); b.stages.build.finished_at = Z("10:00:00");
  for (const obj of [a, b]) {
    const j = json(obj);
    assert.strictEqual(j.stage_times.build.duration_min, null); assert.match(String(j.stage_times.build.duration_reason), /\S/);
    assert.match(stageLine(card(obj), "build"), /time not recorded$/);
  }
});

test("FDT-R11 a started stage that has not finished (partial run) says time not recorded, not a guess from now", () => {
  const obj = ledgerObj({}, { stopped: true, stop_reason: "plan-limit" });
  obj.stages.verify = { ...stage("started", "haiku", 900, 1), started_at: Z("10:00:00") };
  obj.stages.pr = stage("pending", null, 0, 0);
  const out = card(obj);
  assert.match(stageLine(out, "verify"), /time not recorded$/); assert.match(stageLine(out, "pr"), /time not recorded$/);
});

test("FDT-R12 bad time values in the ledger (text, number, impossible date, empty, object, null, date-only, no zone) never make it unusable", () => {
  for (const bad of ["banana", 12345, "2026-13-45T00:00:00Z", "", { a: 1 }, null, true, "2026-12-01", "2026-12-01T10:00:00"]) {
    const obj = ledgerObj(); obj.stages.build.started_at = bad; obj.stages.build.finished_at = Z("10:00:00");
    const j = json(obj);
    assert.strictEqual(j.stage_times.build.duration_min, null, JSON.stringify(bad)); assert.match(String(j.stage_times.build.duration_reason), /\S/);
    assert.match(stageLine(card(obj), "build"), /time not recorded$/);
  }
});

test("FDT-R13 the human card never prints a raw timestamp or date from the ledger", () => {
  const out = card(ledgerObj(ALL(Z("10:00:00"), Z("10:03:00"))));
  assert.doesNotMatch(out, /2026-12|T10:0|Z\b/);
});

test("FDT-R14 --blind strips stage times from both the card and the JSON", () => {
  const obj = ledgerObj(ALL(Z("10:00:00"), Z("10:03:00")));
  const j = json(obj, ["--blind"]);
  assert.ok(!("stage_times" in j) && !("stages" in j));
  assert.doesNotMatch(JSON.stringify(j), /started_at|finished_at|duration|2026-12/);
  const out = card(obj, ["--blind"]);
  assert.doesNotMatch(out, /about \d|under a minute|time not recorded|2026-12/);
});

test("FDT-R15 stage times never change the outcome or the gates: a slow or untimed run is the same outcome as a timed one", () => {
  const timed = json(ledgerObj(ALL(Z("10:00:00"), Z("12:00:00"))));
  const plain = json(ledgerObj());
  for (const k of ["outcome", "outcome_reason", "totals", "tokens_measured", "test_first", "verify_verdict"]) assert.deepEqual(timed[k], plain[k], k);
});

test("FDT-R16 stage times for a skipped stage (docs lane) are null and print time not recorded, not 0 min", () => {
  const obj = ledgerObj({ "staff-pm": [Z("10:00:00"), Z("10:02:00")] }, { lane: "docs" });
  obj.stages["tests-pre"] = stage("skipped", null, 0, 0); obj.stages.build = stage("skipped", null, 0, 0);
  const j = json(obj);
  assert.strictEqual(j.stage_times.build.duration_min, null);
  assert.doesNotMatch(card(obj), /\b0 min\b/);
});

test("FDT-R17 receipt does not write times back: --out writes only the receipt and the ledger bytes are unchanged", () => {
  const p = ledger(ledgerObj(ALL(Z("10:00:00"), Z("10:03:00"))));
  const before = fs.readFileSync(p, "utf8");
  ok(run(["--ledger", p, "--out", path.join(tmp, "r-times.md")]));
  assert.equal(fs.readFileSync(p, "utf8"), before);
});
