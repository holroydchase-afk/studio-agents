// Failing-first tests for tools/run-receipt.mjs (docs/mvp-o-matic-plan.md step 1: run receipts).
// RECEIPT-1..N, written by qa-tdd; red until the engineer builds the tool.
//   node tools/run-receipt.mjs --ledger L.json [--elapsed-min N] [--deps FILE] [--gates FILE] [--idea NAME]
//                              [--out FILE] [--json] [--blind]
//   Exit 0 ok, 2 usage or unusable ledger (one-line reason, never a stack), 1 never. Plain Node, no network.
//   Writes only the --out file. Field name for the plain-words outcome reason is assumed: outcome_reason (QA-R1).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "run-receipt.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "run-receipt-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const stage = (state, model, tokens, rounds, extra = {}) => ({ state, model, tokens, rounds, failures: 0, bugs: {}, ...extra });
function ledgerObj(over = {}) {
  return {
    version: 1, lane: "logic", touches: "non-live", stopped: false, stop_reason: null,
    stages: {
      "staff-pm": stage("done", "sonnet", 4000, 1),
      "tests-pre": stage("done", "opus", 3000, 0),
      build: stage("done", "opus", 20000, 2),
      verify: { ...stage("done", "haiku", 2500, 1), verdict: "green" },
      pr: stage("done", "sonnet", 1500, 0),
    },
    ...over,
  };
}
const write = (name, text) => { const p = path.join(tmp, `${n++}-${name}`); fs.writeFileSync(p, text); return p; };
const ledger = (obj = ledgerObj(), name = "ledger-secretproject.json") => write(name, JSON.stringify(obj));
const run = (args) => { const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", timeout: 30000 }); return { code: r.status, out: r.stdout || "", err: r.stderr || "" }; };
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const json = (args) => JSON.parse(ok(run([...args, "--json"])).out);
const usageFail = (r, re) => {
  assert.equal(r.code, 2, `expected exit 2, got ${r.code}: ${r.out}${r.err}`);
  assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/, `stack trace leaked: ${r.err}`);
  assert.ok(r.err.trim().split("\n")[0].length > 0, "a reason on stderr");
  assert.equal(r.out, "", "nothing on stdout when failing");
  if (re) assert.match(r.err, re);
};
const stopped = (reason) => ledgerObj({ stopped: true, stop_reason: reason, stages: { ...ledgerObj().stages, verify: stage("started", "haiku", 900, 1), pr: stage("pending", null, 0, 0) } });

test("RECEIPT-1 no --ledger, a missing file and a directory exit 2 with a one-line reason, no stack", () => {
  usageFail(run([]));
  usageFail(run(["--ledger", path.join(tmp, "nope.json")]));
  usageFail(run(["--ledger", tmp]));
});

test("RECEIPT-2 unusable ledgers (bad JSON, wrong version, no stages, a missing stage, a bad field) exit 2 without a stack", () => {
  usageFail(run(["--ledger", write("bad.json", "{not json")]));
  usageFail(run(["--ledger", ledger({ ...ledgerObj(), version: 2 })]), /version/);
  usageFail(run(["--ledger", ledger({ version: 1, lane: "logic", touches: "live", stopped: false })]));
  const miss = ledgerObj(); delete miss.stages.build;
  usageFail(run(["--ledger", ledger(miss)]));
  const badState = ledgerObj(); badState.stages.verify.state = "exploded";
  usageFail(run(["--ledger", ledger(badState)]));
  const badTok = ledgerObj(); badTok.stages.build.tokens = "lots";
  usageFail(run(["--ledger", ledger(badTok)]));
  const badVerdict = ledgerObj(); badVerdict.stages.verify.verdict = "maybe";
  usageFail(run(["--ledger", ledger(badVerdict)]));
  usageFail(run(["--ledger", write("arr.json", "[]")]));
  usageFail(run(["--ledger", write("null.json", "null")]));
});

test("RECEIPT-3 a complete run: every receipt field, stage rows and totals", () => {
  const j = json(["--ledger", ledger()]);
  assert.equal(j.idea, "unnamed");
  assert.equal(j.lane, "logic");
  assert.equal(j.touches, "non-live");
  assert.equal(j.stopped, false);
  assert.equal(j.stop_reason, null);
  assert.deepEqual(j.stages.build, { state: "done", model: "opus", tokens: 20000, rounds: 2 });
  assert.deepEqual(Object.keys(j.stages), ["staff-pm", "tests-pre", "build", "verify", "pr"]);
  assert.deepEqual(j.totals, { tokens: 31000, rounds: 4 });
  assert.equal(j.verify_verdict, "green");
  assert.equal(j.elapsed_min, null);
  assert.deepEqual(j.dependencies_added, []);
  assert.deepEqual(j.gates, []);
  assert.equal(j.gates_passed, 0);
  assert.equal(j.gates_failed, 0);
  assert.equal(j.outcome, "complete");
  assert.equal(typeof j.outcome_reason, "string");
  assert.ok(j.outcome_reason.length > 0);
});

test("RECEIPT-4 --idea sets the name; an empty --idea is refused", () => {
  assert.equal(json(["--ledger", ledger(), "--idea", "Pet Tracker"]).idea, "Pet Tracker");
  usageFail(run(["--ledger", ledger(), "--idea", ""]));
});

test("RECEIPT-5 verify_verdict comes from stages.verify.verdict and is null when absent", () => {
  const red = ledgerObj({ lane: "review" }); red.stages.verify.verdict = "blocked";
  assert.equal(json(["--ledger", ledger(red)]).verify_verdict, "blocked");
  const none = ledgerObj(); delete none.stages.verify.verdict;
  assert.equal(json(["--ledger", ledger(none)]).verify_verdict, null);
});

test("RECEIPT-6 outcome: complete needs not stopped, verify done and pr done; skipped stages (docs lane) still complete", () => {
  const docs = ledgerObj({ lane: "docs" });
  docs.stages["tests-pre"] = stage("skipped", null, 0, 0);
  docs.stages.build = stage("skipped", null, 0, 0);
  assert.equal(json(["--ledger", ledger(docs)]).outcome, "complete");
});

test("RECEIPT-7 outcome partial: stopped, or any stage not done, with a plain-words reason", () => {
  const cases = {
    stopped: stopped("plan limit reached"),
    pending_pr: (() => { const l = ledgerObj(); l.stages.pr = stage("pending", null, 0, 0); return l; })(),
    started_build: (() => { const l = ledgerObj(); l.stages.build = stage("started", "opus", 10, 1); return l; })(),
    pending_verify: (() => { const l = ledgerObj(); l.stages.verify = { ...stage("pending", null, 0, 0), verdict: null }; return l; })(),
  };
  for (const [name, obj] of Object.entries(cases)) {
    const j = json(["--ledger", ledger(obj)]);
    assert.equal(j.outcome, "partial", name);
    assert.ok(/[a-z]{3,} [a-z]{2,}/i.test(j.outcome_reason), `${name}: reason is words: ${j.outcome_reason}`);
  }
  // stopped even though every stage reads done is still partial
  const s = ledgerObj({ stopped: true, stop_reason: "kill switch" });
  assert.equal(json(["--ledger", ledger(s)]).outcome, "partial");
});

test("RECEIPT-8 a stopped run lists stop_reason verbatim in the JSON and the card", () => {
  const reason = "verify block failed validation twice: qa block (suite line) missing; \"quotes\" & <odd> chars";
  const l = ledger(stopped(reason));
  const j = json(["--ledger", l]);
  assert.equal(j.stopped, true);
  assert.equal(j.stop_reason, reason);
  assert.ok(ok(run(["--ledger", l])).out.includes(reason), "card carries the reason verbatim");
});

test("RECEIPT-9 elapsed_min: a non-negative number is kept (0 and decimals ok); missing is null", () => {
  assert.equal(json(["--ledger", ledger(), "--elapsed-min", "42"]).elapsed_min, 42);
  assert.equal(json(["--ledger", ledger(), "--elapsed-min", "0"]).elapsed_min, 0);
  assert.equal(json(["--ledger", ledger(), "--elapsed-min", "12.5"]).elapsed_min, 12.5);
  assert.equal(json(["--ledger", ledger()]).elapsed_min, null);
});

test("RECEIPT-10 elapsed_min boundaries: negative, NaN, Infinity, text, empty and a missing value exit 2", () => {
  for (const v of ["-1", "-0.01", "NaN", "Infinity", "abc", "", "1e999", "12min"]) usageFail(run(["--ledger", ledger(), "--elapsed-min", v]));
  usageFail(run(["--ledger", ledger(), "--elapsed-min"]));
});

test("RECEIPT-11 --deps: each 'name | reason' line becomes an entry, blank lines ignored, none means an empty list", () => {
  const d = write("deps.txt", "left-pad | tiny string helper\n\nzod | validate intake JSON at the boundary\n");
  const j = json(["--ledger", ledger(), "--deps", d]);
  assert.equal(j.dependencies_added.length, 2);
  assert.deepEqual(j.dependencies_added.map((x) => x.name), ["left-pad", "zod"]);
  assert.equal(j.dependencies_added[1].reason, "validate intake JSON at the boundary");
  assert.deepEqual(json(["--ledger", ledger(), "--deps", write("empty.txt", "")]).dependencies_added, []);
});

test("RECEIPT-12 --deps: a line with no reason (or an empty name or reason) exits 2 naming the line; an unreadable file exits 2", () => {
  for (const body of ["zod\n", "zod |\n", "zod |   \n", " | because\n"]) {
    usageFail(run(["--ledger", ledger(), "--deps", write("d.txt", body)]), /dep/i);
  }
  usageFail(run(["--ledger", ledger(), "--deps", path.join(tmp, "missing-deps.txt")]));
});

test("RECEIPT-13 dependency reasons are never truncated, in JSON or the card, and a reason may contain a pipe", () => {
  const long = "needed because the intake form must validate every field " + "and keep going ".repeat(40) + "end-marker";
  const d = write("deps.txt", `zod | ${long}\nweird | a | b\n`);
  const j = json(["--ledger", ledger(), "--deps", d]);
  assert.equal(j.dependencies_added[0].reason, long);
  assert.equal(j.dependencies_added[1].name, "weird");
  assert.equal(j.dependencies_added[1].reason, "a | b");
  const card = ok(run(["--ledger", ledger(), "--deps", d])).out;
  assert.ok(card.includes(long), "card shows the full reason");
  assert.ok(!/\.\.\.|…/.test(card), "no ellipsis in the card");
});

test("RECEIPT-14 --gates: pass, fail and pending are listed and counted; pending counts as neither", () => {
  const g = write("gates.txt", "typecheck | pass\ntests 3x | pass\nweb load | fail\nphone proof | pending\n\n");
  const j = json(["--ledger", ledger(), "--gates", g]);
  assert.deepEqual(j.gates, [
    { name: "typecheck", status: "pass" }, { name: "tests 3x", status: "pass" },
    { name: "web load", status: "fail" }, { name: "phone proof", status: "pending" },
  ]);
  assert.equal(j.gates_passed, 2);
  assert.equal(j.gates_failed, 1);
});

test("RECEIPT-15 --gates: an unknown status, a missing status, an empty name or an unreadable file exits 2", () => {
  for (const body of ["typecheck | maybe\n", "typecheck\n", "typecheck |\n", " | pass\n", "typecheck | PASSED\n"]) {
    usageFail(run(["--ledger", ledger(), "--gates", write("g.txt", body)]), /gate/i);
  }
  usageFail(run(["--ledger", ledger(), "--gates", path.join(tmp, "missing-gates.txt")]));
});

// CHANGED (receipt-gates, was: "a failed gate does not by itself change outcome"). The old assertion pinned
// outcome "complete" for a ledger that finished green with a failing gate. New rule: a failing gate makes the run
// partial. The full set of gate rules lives in RECEIPT-44..58 below.
test("RECEIPT-16 a failed gate on an otherwise finished green run now makes the outcome partial (superseded old rule, see RECEIPT-44)", () => {
  const g = write("gates.txt", "web load | fail\n");
  assert.equal(json(["--ledger", ledger(), "--gates", g]).outcome, "partial");
});

test("RECEIPT-17 default output is a markdown card with Run receipt, Stages, Gates, Dependencies and Totals headings", () => {
  const d = write("deps.txt", "zod | validate input\n");
  const g = write("gates.txt", "typecheck | pass\n");
  const out = ok(run(["--ledger", ledger(), "--idea", "Pet Tracker", "--deps", d, "--gates", g, "--elapsed-min", "75"])).out;
  for (const h of ["Run receipt", "Stages", "Gates", "Dependencies", "Totals"]) assert.match(out, new RegExp(`^#{1,3} .*${h}`, "m"), `heading ${h}`);
  assert.match(out, /Pet Tracker/);
  assert.match(out, /typecheck/);
  assert.match(out, /zod/);
  assert.match(out, /31000|31,000/);
  assert.match(out, /complete/i);
  assert.doesNotThrow(() => { if (out.trim().startsWith("{")) throw new Error("card must not be JSON"); });
  assert.ok(out.split("\n").length < 60, "short card");
});

test("RECEIPT-18 the card for a run with no gates or dependencies still has those headings and says none", () => {
  const out = ok(run(["--ledger", ledger()])).out;
  assert.match(out, /^#{1,3} .*Gates/m);
  assert.match(out, /^#{1,3} .*Dependencies/m);
  assert.match(out, /none/i);
});

test("RECEIPT-19 --out writes the card atomically, prints the path, and leaves stdout otherwise empty of the card", () => {
  const o = path.join(tmp, `out-${n++}`, "receipt.md");
  fs.mkdirSync(path.dirname(o));
  const r = ok(run(["--ledger", ledger(), "--out", o]));
  assert.ok(r.out.includes(o), r.out);
  assert.ok(!/Run receipt/.test(r.out), "card goes to the file, not stdout");
  assert.match(fs.readFileSync(o, "utf8"), /Run receipt/);
  assert.deepEqual(fs.readdirSync(path.dirname(o)), ["receipt.md"], "no temp file left behind");
});

test("RECEIPT-20 --out with --json writes the JSON object; overwriting an existing file replaces it whole", () => {
  const o = path.join(tmp, `out-${n++}.json`);
  fs.writeFileSync(o, "x".repeat(5000));
  ok(run(["--ledger", ledger(), "--json", "--out", o]));
  const j = JSON.parse(fs.readFileSync(o, "utf8"));
  assert.equal(j.outcome, "complete");
});

test("RECEIPT-21 without --out nothing is written next to the ledger or anywhere else; the ledger is not modified", () => {
  const dir = path.join(tmp, `iso-${n++}`);
  fs.mkdirSync(dir);
  const l = path.join(dir, "ledger.json");
  fs.writeFileSync(l, JSON.stringify(ledgerObj()));
  const before = fs.readFileSync(l, "utf8");
  ok(run(["--ledger", l]));
  ok(run(["--ledger", l, "--json"]));
  assert.deepEqual(fs.readdirSync(dir), ["ledger.json"]);
  assert.equal(fs.readFileSync(l, "utf8"), before);
});

test("RECEIPT-22 an --out path that cannot be written (missing directory) exits 2 with a reason, no stack", () => {
  usageFail(run(["--ledger", ledger(), "--out", path.join(tmp, "no-such-dir", "x", "r.md")]));
});

test("RECEIPT-23 never prints ledger paths or prompt text, even when the ledger carries extra fields", () => {
  const obj = ledgerObj();
  obj.stages.build.prompt = "SECRET-PROMPT-TEXT write the thing";
  obj.stages.build.path = "/home/someone/private/repo";
  obj.prompt = "TOP-PROMPT";
  obj.stop_reason = null;
  const l = ledger(obj, "ledger-secretproject.json");
  for (const args of [[], ["--json"], ["--blind"], ["--blind", "--json"]]) {
    const r = ok(run(["--ledger", l, ...args]));
    const all = r.out + r.err;
    assert.ok(!all.includes("SECRET-PROMPT-TEXT") && !all.includes("TOP-PROMPT"), `prompt text leaked with ${args}`);
    assert.ok(!all.includes("/home/someone") && !all.includes(tmp) && !all.includes("secretproject"), `path leaked with ${args}`);
  }
});

const FORBIDDEN = [/sonnet/i, /opus/i, /haiku/i, /staff-pm/i, /tests-pre/i, /verify/i, /ledger/i, /\d[\d,]*\s*tokens/i, /secretproject/i];
const blindRun = (args = []) => {
  const d = write("deps.txt", "zod | validate input\nleft-pad | tiny helper\n");
  const g = write("gates.txt", "typecheck | pass\nweb load | fail\nphone proof | pending\n");
  return run(["--ledger", ledger(), "--idea", "Pet Tracker", "--deps", d, "--gates", g, "--elapsed-min", "30", "--blind", ...args]);
};

test("RECEIPT-24 --blind card hides models, stage names, ledger path and token or round numbers", () => {
  const out = ok(blindRun()).out;
  for (const re of FORBIDDEN) assert.doesNotMatch(out, re, `blind card matched ${re}`);
  assert.doesNotMatch(out, /\b31000\b|\b31,000\b|\b20000\b/, "no token totals");
});

test("RECEIPT-25 --blind --json hides the same strings and has no stages, totals, model, tokens or rounds keys", () => {
  const raw = ok(blindRun(["--json"])).out;
  for (const re of FORBIDDEN) assert.doesNotMatch(raw, re, `blind json matched ${re}`);
  const j = JSON.parse(raw);
  for (const k of ["stages", "totals", "model", "tokens", "rounds", "lane", "touches", "elapsed_min", "stop_reason", "verify_verdict"]) assert.ok(!(k in j), `blind json has key ${k}`);
});

test("RECEIPT-26 --blind keeps idea, outcome, gates_passed/failed, the dependency count and the gate names", () => {
  const j = JSON.parse(ok(blindRun(["--json"])).out);
  assert.equal(j.idea, "Pet Tracker");
  // CHANGED (receipt-gates): blindRun carries a failing gate ("web load | fail"), so the outcome is now partial, not complete.
  assert.equal(j.outcome, "partial");
  assert.equal(j.gates_passed, 1);
  assert.equal(j.gates_failed, 1);
  assert.equal(j.dependencies_added, 2, "a count, not the list");
  const names = JSON.stringify(j.gates);
  for (const g of ["typecheck", "web load", "phone proof"]) assert.ok(names.includes(g), g);
  const card = ok(blindRun()).out;
  for (const w of ["Pet Tracker", "partial", "typecheck", "web load"]) assert.ok(card.includes(w), `card keeps ${w}`);
});

test("RECEIPT-27 --blind on a stopped run drops the stop reason (it names stages and models) but still says partial", () => {
  const l = ledger(stopped("verify block failed validation twice on opus"));
  for (const args of [[], ["--json"]]) {
    const out = ok(run(["--ledger", l, "--blind", ...args])).out;
    for (const re of FORBIDDEN) assert.doesNotMatch(out, re, `blind stopped output matched ${re} with ${args}`);
    assert.match(out, /partial/);
  }
});

test("RECEIPT-28 --blind hides the idea-independent leak: the same receipt from two different arms is byte-identical", () => {
  const a = ledger(ledgerObj());
  const b = ledgerObj();
  b.stages.build = stage("done", "sonnet", 999, 3);
  b.stages["staff-pm"] = stage("done", "haiku", 1, 0);
  const args = ["--blind", "--idea", "X", "--elapsed-min", "10"];
  assert.equal(ok(run(["--ledger", a, ...args])).out, ok(run(["--ledger", ledger(b), ...args])).out);
});

test("RECEIPT-29 --blind with --out writes the blind card, not the full one", () => {
  const o = path.join(tmp, `blind-${n++}.md`);
  ok(run(["--ledger", ledger(), "--blind", "--out", o]));
  const text = fs.readFileSync(o, "utf8");
  for (const re of FORBIDDEN) assert.doesNotMatch(text, re);
});

test("RECEIPT-30 exit code is never 1: unknown flags and bad values are 2", () => {
  for (const args of [["--bogus"], ["--ledger"], ["--ledger", ledger(), "--bogus", "x"]]) {
    const r = run(args);
    assert.equal(r.code, 2, `${args}: ${r.out}${r.err}`);
  }
});

test("RECEIPT-31 the tool uses no network modules and is plain Node (no dependencies)", () => {
  assert.ok(fs.existsSync(TOOL), "tools/run-receipt.mjs exists");
  const src = fs.readFileSync(TOOL, "utf8");
  assert.doesNotMatch(src, /node:(https?|net|dns|tls|dgram)|\bfetch\(|XMLHttpRequest|child_process/);
  assert.doesNotMatch(src, /from\s+["'](?![./]|node:)/, "only node: and relative imports");
});

test("RECEIPT-32 a receipt for a real pipeline-run dry-run ledger works", () => {
  const p = path.join(ROOT, "docs", "runs", "2026-11-24-pipeline-dryrun-ledger.json");
  const j = json(["--ledger", p]);
  assert.equal(j.lane, "docs");
  assert.equal(typeof j.totals.tokens, "number");
});

// ---- Post-build attack tests (RECEIPT-33+), written by qa-tdd against the built tool. ----

test("RECEIPT-33 QA-R5 --out must never overwrite the ledger or a --deps/--gates input file", () => {
  const lp = ledger(); const before = fs.readFileSync(lp, "utf8");
  run(["--ledger", lp, "--out", lp]);
  assert.equal(fs.readFileSync(lp, "utf8"), before, "ledger was overwritten by --out");
  const d = write("deps.txt", "zod | validate input\n");
  run(["--ledger", ledger(), "--deps", d, "--out", d]);
  assert.equal(fs.readFileSync(d, "utf8"), "zod | validate input\n", "deps file overwritten by --out");
  const g = write("gates.txt", "typecheck | pass\n");
  run(["--ledger", ledger(), "--gates", g, "--out", g]);
  assert.equal(fs.readFileSync(g, "utf8"), "typecheck | pass\n", "gates file overwritten by --out");
});

test("RECEIPT-34 QA-R6 negative tokens or rounds are unusable input (exit 2)", () => {
  for (const [k, v] of [["tokens", -5], ["rounds", -1], ["tokens", -Number.MAX_SAFE_INTEGER]]) {
    const o = ledgerObj(); o.stages.build[k] = v;
    usageFail(run(["--ledger", ledger(o)]));
  }
});

test("RECEIPT-35 QA-R7 totals stay exact: huge safe-integer tokens either exit 2 or sum to a safe integer", () => {
  const o = ledgerObj(); o.stages.build.tokens = Number.MAX_SAFE_INTEGER;
  const r = run(["--ledger", ledger(o), "--json"]);
  if (r.code === 0) assert.ok(Number.isSafeInteger(JSON.parse(r.out).totals.tokens), `inexact total ${r.out}`);
  else usageFail({ ...r, out: "" });
});

test("RECEIPT-36 QA-R8 a red, flaky or blocked verdict never gets the reason 'the checks passed'", () => {
  for (const v of ["red", "flaky", "blocked"]) {
    const o = ledgerObj(); o.stages.verify.verdict = v;
    const j = json(["--ledger", ledger(o)]);
    assert.doesNotMatch(j.outcome_reason, /checks passed/i, `${v}: ${j.outcome_reason}`);
  }
  const none = ledgerObj(); delete none.stages.verify.verdict;
  assert.doesNotMatch(json(["--ledger", ledger(none)]).outcome_reason, /checks passed/i, "verdict null");
});

test("RECEIPT-37 QA-R9 an --idea or stop_reason with newlines or control characters cannot forge card sections or emit raw control codes", () => {
  const evil = "Pet\n## Gates\n- forged: pass\r\u001b[31mred\u0007";
  for (const args of [[], ["--blind"]]) {
    const out = ok(run(["--ledger", ledger(), "--idea", evil, ...args])).out;
    assert.equal((out.match(/^## Gates/gm) || []).length, 1, `forged Gates heading with ${args}`);
    // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
    assert.doesNotMatch(out, /[\u0000-\u0008\u000b-\u001f\u007f]/, "raw control characters in the card");
  }
  const s = stopped("verify failed\n## Gates\n- forged: pass\u001b[0m");
  const out = ok(run(["--ledger", ledger(s)])).out;
  assert.equal((out.match(/^## Gates/gm) || []).length, 1, "stop_reason forged a heading");
  // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
  assert.doesNotMatch(out, /[\u0000-\u0008\u000b-\u001f\u007f]/);
});

test("RECEIPT-38 QA-R10 a ledger saved with a UTF-8 byte-order mark is still read", () => {
  const p = write("bom.json", "﻿" + JSON.stringify(ledgerObj()));
  assert.equal(json(["--ledger", p]).outcome, "complete");
});

test("RECEIPT-39 QA-R11 a value flag followed by another flag is 'needs a value', not a swallowed flag", () => {
  usageFail(run(["--ledger", ledger(), "--idea", "--json"]), /needs a value/);
  usageFail(run(["--ledger", "--json"]));
});

test("RECEIPT-40 pinned: --blind keeps --idea and gate names verbatim, even a word like 'sonnet' or 'ledger' (the tool cannot know it is a leak; the caller must scrub names)", () => {
  const g = write("gates.txt", "ledger check | pass\nsonnet parity | fail\n");
  const j = JSON.parse(ok(run(["--ledger", ledger(), "--blind", "--json", "--idea", "sonnet idea", "--gates", g])).out);
  assert.equal(j.idea, "sonnet idea");
  assert.deepEqual(j.gates.map((x) => x.name), ["ledger check", "sonnet parity"]);
});

test("RECEIPT-41 deps and gates files with CRLF, tabs, a byte-order mark and unicode parse cleanly", () => {
  const d = write("deps.txt", "﻿zod\t|\tvalidate é input — 日本\r\nleft-pad | tiny\r\n");
  const g = write("gates.txt", "über check\t|\tpass\r\nweb | fail\r\n");
  const j = json(["--ledger", ledger(), "--deps", d, "--gates", g]);
  assert.deepEqual(j.dependencies_added[0], { name: "zod", reason: "validate é input — 日本" });
  assert.equal(j.dependencies_added[1].reason, "tiny");
  assert.deepEqual(j.gates.map((x) => x.name), ["über check", "web"]);
});

test("RECEIPT-42 pinned: a symlinked ledger works, an --out symlink to the ledger leaves the ledger intact, a repeated flag takes the last value, extra ledger fields and key order are ignored", () => {
  const real = ledger(); const link = path.join(tmp, `link-${n++}.json`); fs.symlinkSync(real, link);
  assert.equal(json(["--ledger", link]).outcome, "complete");
  const before = fs.readFileSync(real, "utf8");
  const outLink = path.join(tmp, `outlink-${n++}.md`); fs.symlinkSync(real, outLink);
  run(["--ledger", real, "--out", outLink]);
  assert.equal(fs.readFileSync(real, "utf8"), before, "writing through --out symlink clobbered the ledger");
  assert.equal(json(["--ledger", real, "--idea", "A", "--idea", "B"]).idea, "B");
  const o = ledgerObj(); const rev = { stages: Object.fromEntries(Object.entries(o.stages).reverse()), extra: { a: 1 }, ...o };
  assert.equal(json(["--ledger", ledger(rev)]).outcome, "complete");
});

test("RECEIPT-43 very long names and a model-null done stage do not break the card or the JSON", () => {
  const o = ledgerObj(); o.stages.build.model = null; o.stages["staff-pm"].model = undefined;
  const longName = "n".repeat(5000);
  const g = write("gates.txt", `${longName} | pass\n`);
  const j = json(["--ledger", ledger(o), "--idea", longName, "--gates", g]);
  assert.equal(j.idea, longName); assert.equal(j.stages.build.model, null); assert.equal(j.gates[0].name.length, 5000);
});

// ---- RECEIPT-44..58 (receipt-gates): a failing gate makes the run partial. Written red before the change. ----
const gatesFile = (body) => write("gates.txt", body);
const GOOD = () => ledger();
const reasonOf = (obj, gates) => json(["--ledger", ledger(obj), "--gates", gatesFile(gates)]);

test("RECEIPT-44 one failed gate on a finished green run: outcome partial, reason names the count ('1 gate failed')", () => {
  const j = reasonOf(ledgerObj(), "typecheck | pass\nweb load | fail\n");
  assert.equal(j.outcome, "partial");
  assert.match(j.outcome_reason, /\b1 gate failed\b/);
  assert.equal(j.gates_failed, 1);
  assert.equal(j.stopped, false);
  assert.equal(j.verify_verdict, "green");
});

test("RECEIPT-45 two or three failed gates: the reason carries the plural count ('2 gates failed', '3 gates failed')", () => {
  assert.match(reasonOf(ledgerObj(), "a check | fail\nb check | pass\nc check | fail\n").outcome_reason, /\b2 gates failed\b/);
  assert.match(reasonOf(ledgerObj(), "a check | fail\nb check | fail\nc check | fail\n").outcome_reason, /\b3 gates failed\b/);
});

test("RECEIPT-46 pending gates, including the phone proof, never make a run partial; the reason stays the complete one", () => {
  const j = reasonOf(ledgerObj(), "typecheck | pass\nphone proof | pending\nweb load | pending\n");
  assert.equal(j.outcome, "complete");
  assert.doesNotMatch(j.outcome_reason, /gates? failed/i);
  assert.equal(j.gates_failed, 0);
  assert.equal(reasonOf(ledgerObj(), "phone proof | pending\n").outcome, "complete", "only a pending phone proof");
});

test("RECEIPT-47 all-pass gates, no gates file and an empty gates file stay complete", () => {
  assert.equal(reasonOf(ledgerObj(), "typecheck | pass\ntests 3x | pass\n").outcome, "complete");
  assert.equal(reasonOf(ledgerObj(), "").outcome, "complete");
  assert.equal(json(["--ledger", GOOD()]).outcome, "complete");
});

test("RECEIPT-48 pending gates do not count toward the failed count when mixed with failures", () => {
  const j = reasonOf(ledgerObj(), "a check | fail\nphone proof | pending\nb check | pass\nc check | pending\n");
  assert.equal(j.outcome, "partial");
  assert.match(j.outcome_reason, /\b1 gate failed\b/);
  assert.doesNotMatch(j.outcome_reason, /\b[2-9] gates/);
});

test("RECEIPT-49 a gate whose NAME says fail but whose status is pass does not make the run partial", () => {
  assert.equal(reasonOf(ledgerObj(), "fail-fast check | pass\nfailure injection | pass\n").outcome, "complete");
});

test("RECEIPT-50 precedence: a stopped run keeps its stop reason; the gate reason does not replace it (state: existing reasons win)", () => {
  const j = reasonOf(stopped("plan limit reached"), "web load | fail\nother check | fail\n");
  assert.equal(j.outcome, "partial");
  assert.match(j.outcome_reason, /the run was stopped: plan limit reached/);
  assert.doesNotMatch(j.outcome_reason, /gates? failed/i, "gate reason must not displace or replace the stop reason");
  assert.equal(j.gates_failed, 2, "the count is still reported as a field");
});

test("RECEIPT-51 precedence: a red, flaky or blocked verdict keeps 'checks ended <verdict>'; a null verdict keeps 'no check verdict'", () => {
  for (const v of ["red", "flaky", "blocked"]) {
    const o = ledgerObj(); o.stages.verify.verdict = v;
    const j = reasonOf(o, "web load | fail\n");
    assert.equal(j.outcome, "partial", v);
    assert.match(j.outcome_reason, new RegExp(`checks ended ${v}`), v);
    assert.doesNotMatch(j.outcome_reason, /gates? failed/i, `${v}: gate reason must not replace the verdict reason`);
  }
  const none = ledgerObj(); delete none.stages.verify.verdict;
  const j = reasonOf(none, "web load | fail\n");
  assert.match(j.outcome_reason, /no check verdict/);
  assert.doesNotMatch(j.outcome_reason, /gates? failed/i);
});

test("RECEIPT-52 precedence: unfinished stages keep their reasons (verify not done, pr not done, other stage not done) over the gate reason", () => {
  const pv = ledgerObj(); pv.stages.verify = { ...stage("pending", null, 0, 0), verdict: null };
  assert.match(reasonOf(pv, "x check | fail\n").outcome_reason, /did not finish its checks/);
  const pp = ledgerObj(); pp.stages.pr = stage("pending", null, 0, 0);
  assert.match(reasonOf(pp, "x check | fail\n").outcome_reason, /did not reach its pull request/);
  const sb = ledgerObj(); sb.stages.build = stage("started", "opus", 10, 1);
  const j = reasonOf(sb, "x check | fail\n");
  assert.match(j.outcome_reason, /1 stage did not finish/);
  assert.doesNotMatch(j.outcome_reason, /gates? failed/i);
});

test("RECEIPT-53 a docs-lane run with skipped stages and a failed gate is partial for the gate; with all gates passing it is complete", () => {
  const docs = ledgerObj({ lane: "docs" });
  docs.stages["tests-pre"] = stage("skipped", null, 0, 0);
  docs.stages.build = stage("skipped", null, 0, 0);
  const j = reasonOf(docs, "link check | fail\n");
  assert.equal(j.outcome, "partial");
  assert.match(j.outcome_reason, /\b1 gate failed\b/);
  assert.equal(reasonOf(docs, "link check | pass\n").outcome, "complete");
});

test("RECEIPT-54 the markdown card shows partial and the gate reason; the same run with no failure still says complete", () => {
  const l = ledger();
  const bad = ok(run(["--ledger", l, "--gates", gatesFile("typecheck | pass\nweb load | fail\nlink check | fail\n")])).out;
  assert.match(bad, /Outcome: \*\*partial\*\*/);
  assert.match(bad, /\b2 gates failed\b/);
  assert.doesNotMatch(bad, /Outcome: \*\*complete\*\*/);
  assert.match(ok(run(["--ledger", l, "--gates", gatesFile("typecheck | pass\n")])).out, /Outcome: \*\*complete\*\*/);
});

test("RECEIPT-55 the --json outcome and --out file carry the new outcome, and the card on stdout and in --out agree", () => {
  const l = ledger(); const g = gatesFile("web load | fail\n");
  const o = path.join(tmp, `gate-out-${n++}.json`);
  ok(run(["--ledger", l, "--gates", g, "--json", "--out", o]));
  const j = JSON.parse(fs.readFileSync(o, "utf8"));
  assert.equal(j.outcome, "partial");
  assert.match(j.outcome_reason, /1 gate failed/);
  const oc = path.join(tmp, `gate-out-${n++}.md`);
  ok(run(["--ledger", l, "--gates", g, "--out", oc]));
  assert.match(fs.readFileSync(oc, "utf8"), /Outcome: \*\*partial\*\*.*1 gate failed/);
});

test("RECEIPT-56 --blind with a failed gate: outcome partial, only idea/outcome/gates/counts/dependency count, and the reason text is not revealed", () => {
  const d = write("deps.txt", "zod | validate input\n");
  const g = gatesFile("typecheck | pass\nweb load | fail\nlink check | fail\n");
  const raw = ok(run(["--ledger", ledger(), "--idea", "Pet Tracker", "--deps", d, "--gates", g, "--blind", "--json"])).out;
  const j = JSON.parse(raw);
  assert.equal(j.outcome, "partial");
  assert.deepEqual(Object.keys(j).sort(), ["dependencies_added", "gates", "gates_failed", "gates_passed", "idea", "outcome"]);
  assert.equal(j.gates_failed, 2);
  assert.equal(j.dependencies_added, 1);
  assert.ok(!("outcome_reason" in j), "blind json has no outcome_reason");
  assert.doesNotMatch(raw, /2 gates failed|gates? failed/i, "reason wording must not leak in blind json");
  for (const re of FORBIDDEN) assert.doesNotMatch(raw, re, `blind json matched ${re}`);
  const card = ok(run(["--ledger", ledger(), "--idea", "Pet Tracker", "--deps", d, "--gates", g, "--blind"])).out;
  assert.match(card, /Outcome: \*\*partial\*\*/);
  assert.doesNotMatch(card, /\(.*gates? failed.*\)|2 gates failed/i, "blind card shows no reason text");
  assert.doesNotMatch(card, /Outcome: \*\*partial\*\* \(/, "no parenthesised reason in the blind card");
  for (const re of FORBIDDEN) assert.doesNotMatch(card, re, `blind card matched ${re}`);
});

test("RECEIPT-57 --blind: a gate-failed run and a stopped run with a failed gate both print just 'partial' with no reason; the blind outputs of two different gate-fail ledgers are byte-identical", () => {
  const g = gatesFile("web load | fail\n");
  const args = ["--blind", "--idea", "X", "--gates", g];
  const a = ok(run(["--ledger", ledger(), ...args])).out;
  const b = ledgerObj(); b.stages.build = stage("done", "sonnet", 999, 3);
  assert.equal(ok(run(["--ledger", ledger(b), ...args])).out, a);
  const s = ok(run(["--ledger", ledger(stopped("verify failed twice on opus")), ...args])).out;
  assert.match(s, /partial/);
  for (const re of FORBIDDEN) assert.doesNotMatch(s, re);
  assert.doesNotMatch(s, /gates? failed/i);
});

test("RECEIPT-58 a failed-gate reason is a single clean line (no control characters, no newline) even with hostile gate names", () => {
  const g = gatesFile("evil\u001b[31m name | fail\n");
  const out = ok(run(["--ledger", ledger(), "--gates", g])).out;
  assert.equal((out.match(/^Outcome:/gm) || []).length, 1);
  // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
  assert.doesNotMatch(out, /[\u0000-\u0008\u000b-\u001f\u007f]/);
  assert.match(out, /Outcome: \*\*partial\*\* \(.*1 gate failed.*\)/);
});
