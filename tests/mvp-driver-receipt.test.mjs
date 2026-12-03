// DRV-16..19 (gates, receipt, the write-order rule, the front-door contract) for tools/mvp-driver.mjs: DRV-PR3
// (docs/product/SPEC-MVP-DRIVER.md sections 2, 3 and 6). Pure Node, offline: a fake model, an exec double, no key, no network.
// What DRV-PR2 already covers is not repeated (see tests/mvp-driver.test.mjs: happy path, pending gates on a stopped run,
// kill switch behaviour). Security (PR4) and the real GitHub io (PR5) are not here.
// Run: node --test tests/mvp-driver-receipt.test.mjs
//
// PINNED here (the spec is silent or loose; each is a QA-R in the run log):
//   P1 "no" outcome. A staff-pm spec block with `verdict: cut` (and a `cut: WHAT | WHY` line) is a "no", not a partial:
//      runDriver resolves { outcome: "no", stopped: true, stop_reason: /cut/ }; receipt.json outcome "no", stopped true,
//      outcome_reason holding the WHY text; INTAKE.json status finished, outcome "no", reason holding the WHY text (the front door's
//      noCard reads INTAKE.reason). `verdict: blocked` stays "partial". Nothing after staff-pm starts; all gates pending.
//      The cut block is a VALID spec under tools/check-spec.mjs (a cut needs a step, a risk and a handoff as well: first draft of this
//      fixture had only the cut line, so the real validator rejected it and the run read "block failed validation"; fixed in DRV-PR3).
//   P2 Receipt dependencies. The build writes ideas/SLUG/app/DEPENDENCIES.md, one `name | reason` per line (run-receipt's own
//      --deps format); the driver passes it to run-receipt, so receipt.dependencies_added = [{ name, reason }] and the card lists
//      them. No file and no package.json dependencies = []. An app/package.json that lists dependencies with no reason line for
//      one of them (or a malformed line) stops the run before `npm ci` with a stop reason matching /depend/ (spec section 2:
//      "records it with a reason or stops").
//   P3 INTAKE.json `reason` of a stopped run is exactly the stop reason (so the card's "kill-switch" and "plan-limit" words fire).
//   P4 A gates tool that exits non-zero or lists other than the eight gates stops the run "gates-did-not-run" with pending gates;
//      a gate that FAILS (exit 0) is kept as "fail" and the run is partial but not stopped; phone-proof is forced to "pending".
//   P5 A failure writing the receipt or finishing the queue record rejects (exit 1) and INTAKE.json is never "finished".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, statSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  KEY, STAGES, GATE_NAMES, gatesJson, rig, runnerOver, front, sh, tool, pr, queueNext, allText,
} from "./fixtures/mvp-driver-kit.mjs";

let strayFetch = 0;
globalThis.fetch = () => { strayFetch++; throw new Error("network is off in tests"); };
after(() => { assert.equal(strayFetch, 0, "no global fetch"); });

const CUT = (why = "needs a backend this sandbox does not have") => [
  "Not this one.", "", "```spec", "verdict: cut", "bet: a shared counter that syncs between phones",
  `cut: Accounts and sync | ${why}`, "step: M1.1 | keep a local counter | it shows 0 | 1 session",
  "risk: Scope creeps back | M1.1", "handoff: staff-pm | confirm the cut | Chase agrees", "```",
].join("\n");
const BLOCKED = ["Waiting.", "", "```spec", "verdict: blocked", "bet: a counter", "blocked: which phones must it run on", "step: M1.1 | x | y | 1 session", "criterion: EX-1 | auto | Given a counter, then it shows 0", "```"].join("\n");
const write = (path, content) => ({ name: "write_file", arguments: { path, content } });
const APP = "<!doctype html><title>Example counter</title><p id=\"n\">0</p>\n";
const buildWith = (extraFiles) => [{ tool_calls: [write("app/index.html", APP), ...extraFiles.map(([p, c]) => write(p, c))] }, { content: "Built the app." }];
const TERMINAL = ["done", "partial", "no"];

// exec double wrapper: observe each child call (what files exist at that moment) and optionally replace a child's answer.
function watched(r, { onCall, replace } = {}) {
  const base = r.exec;
  const runner = runnerOver(r.root);
  const seen = [];
  const exec = async (c) => {
    const which = c.args.some((a) => /run-receipt\.mjs$/.test(a)) ? "receipt"
      : c.args.some((a) => /mvp-intake\.mjs$/.test(a)) && c.args.includes("finish") ? "finish"
      : c.args.some((a) => /mvp-gates\.mjs$/.test(a)) ? "gates" : "other";
    const intake = r.has("INTAKE.json") ? r.json("INTAKE.json").status : null;
    const st = await runner.status(r.slug).catch(() => null);
    seen.push({
      which, gates: r.has("gates.json"), receipt: r.has("receipt.json"), intake, state: st && st.state,
      gatesText: r.has("gates.json") ? r.text("gates.json") : null,
    });
    if (onCall) await onCall(which, c);
    const swapped = replace ? await replace(which, c) : undefined;
    return swapped ?? base(c);
  };
  exec.calls = base.calls;
  exec.seen = seen;
  return exec;
}
const finished = (r) => r.has("INTAKE.json") && r.json("INTAKE.json").status === "finished";

// ---------- DRV-17 the write-order rule ----------
test("DRV-17 order: gates.json exists before run-receipt runs, and gates.json AND receipt.json exist before INTAKE.json is finished", async () => {
  const r = rig();
  const exec = watched(r);
  const res = await r.run({ exec });
  assert.equal(res.outcome, "complete");
  const at = (w) => exec.seen.filter((s) => s.which === w);
  assert.equal(at("receipt").length, 1, "run-receipt runs once");
  assert.equal(at("finish").length, 1, "queue finish runs once");
  assert.equal(at("receipt")[0].gates, true, "gates.json is written before the receipt is built");
  assert.equal(at("finish")[0].gates, true);
  assert.equal(at("finish")[0].receipt, true, "receipt.json is written before INTAKE.json says finished");
  assert.equal(at("finish")[0].intake, "started", "INTAKE.json is not finished until both files are there");
  // nothing rewrites gates.json after the receipt was built from it
  assert.equal(r.text("gates.json"), at("finish")[0].gatesText, "gates.json is not rewritten after the receipt");
  // write times, as the spec words it (equal is allowed: file time can be coarse)
  const t = (f) => statSync(join(r.root, "ideas", r.slug, f)).mtimeMs;
  assert.ok(t("gates.json") <= t("receipt.json") && t("receipt.json") <= t("INTAKE.json"), "mtime order gates <= receipt <= INTAKE");
});

test("DRV-17 order also holds on a stopped run and on a no run (kill switch, step limit, cut)", async () => {
  const cases = [
    ["step-limit", { scripts: { build: "loop" } }],
    ["cut", { scripts: { "staff-pm": [{ content: CUT() }] } }],
    ["blocked", { scripts: { "staff-pm": [{ content: BLOCKED }] } }],
  ];
  for (const [name, opts] of cases) {
    const r = rig(opts);
    const exec = watched(r);
    await r.run({ exec });
    const fin = exec.seen.filter((s) => s.which === "finish");
    assert.equal(fin.length, 1, `${name}: finish runs once`);
    assert.ok(fin[0].gates && fin[0].receipt && fin[0].intake === "started", `${name}: gates and receipt first, INTAKE last (${JSON.stringify(fin[0])})`);
    assert.ok(finished(r), `${name}: INTAKE ends finished`);
  }
});

test("DRV-17 a reader never sees finished without a receipt and gates: polled at every child call and at the end, across five run shapes", async () => {
  const shapes = [{}, { scripts: { build: "loop" } }, { scripts: { "staff-pm": [{ content: CUT() }] } }, { scripts: { "staff-pm": "no-usage" } }, { scripts: { "tests-pre": "loop" } }];
  for (const opts of shapes) {
    const r = rig(opts);
    const exec = watched(r);
    await r.run({ exec });
    for (const s of exec.seen) if (s.intake === "finished") assert.ok(s.gates && s.receipt, "finished is only ever visible with both files");
    assert.ok(finished(r) && r.has("gates.json") && r.has("receipt.json"));
    const st = await runnerOver(r.root).status(r.slug);
    assert.ok(TERMINAL.includes(st.state), `a finished run reads as one of done, partial, no (got ${st.state})`);
    assert.ok(await runnerOver(r.root).result(r.slug), "and always has a card");
  }
});

test("DRV-17 (P5) run-receipt fails: the driver rejects with exit 1, one line, and the queue record is NOT finished (the card must not say done)", async () => {
  const r = rig();
  const exec = watched(r, { replace: (w) => (w === "receipt" ? { status: 1, stdout: "", stderr: "boom\n    at secret stack frame\n" } : undefined) });
  let err = null;
  try { await r.run({ exec }); } catch (e) { err = e; }
  assert.ok(err, "a receipt that cannot be built is a refusal, not a silent finish");
  assert.equal(err.exitCode, 1);
  assert.equal(String(err.message).split("\n").length, 1);
  assert.ok(!r.has("receipt.json"), "no receipt file from a failed receipt tool");
  assert.notEqual(r.json("INTAKE.json").status, "finished");
  const st = await runnerOver(r.root).status(r.slug);
  assert.notEqual(st.state, "done");
});

test("DRV-17 (P5) queue finish fails: receipt.json is already there but the status never reads done", async () => {
  const r = rig();
  const exec = watched(r, { replace: (w) => (w === "finish" ? { status: 1, stdout: "", stderr: "queue is busy\n" } : undefined) });
  let err = null;
  try { await r.run({ exec }); } catch (e) { err = e; }
  assert.ok(err && err.exitCode === 1, "refused with exit 1");
  assert.ok(r.has("gates.json") && r.has("receipt.json"));
  assert.notEqual((await runnerOver(r.root).status(r.slug)).state, "done");
});

// ---------- DRV-16 gates ----------
test("DRV-16 a run that stops at build: gates.json lists the eight gates in ADR-004 order, every one pending, none pass, and the card does not say Built.", async () => {
  const r = rig({ scripts: { build: "loop" } });
  const res = await r.run();
  assert.equal(res.stopped, true);
  const g = r.json("gates.json");
  assert.deepEqual(g.gates.map((x) => x.name), GATE_NAMES);
  assert.ok(g.gates.every((x) => x.status === "pending" && typeof x.detail === "string" && x.detail.trim()), "pending, each with a one-line reason it did not run");
  assert.ok(!g.gates.some((x) => x.status === "pass"));
  const card = await runnerOver(r.root).result(r.slug);
  assert.equal(card.outcome, "partial");
  assert.notEqual(card.headline, "Built.");
  assert.doesNotMatch(card.headline, /^Built\. \d+ of \d+ checks passed/);
  assert.ok(card.gates.every((x) => x.status === "pending"));
});

test("DRV-16 a complete run: eight gates, phone-proof is always pending, the card headline counts the passes", async () => {
  const r = rig();
  await r.run();
  const g = r.json("gates.json");
  assert.deepEqual(g.gates.map((x) => x.name), GATE_NAMES);
  assert.ok(g.gates.every((x) => ["pass", "fail", "pending"].includes(x.status)));
  assert.equal(g.gates.find((x) => x.name === "phone-proof").status, "pending");
  const card = await runnerOver(r.root).result(r.slug);
  assert.equal(card.headline, "Built. 7 of 8 checks passed.");
});

test("DRV-16 (P4) a gates tool that reports phone-proof pass does not make the card claim a phone: phone-proof is written pending", async () => {
  const r = rig();
  const exec = watched(r, {
    replace: (w, c) => {
      if (w !== "gates") return undefined;
      const j = JSON.parse(gatesJson());
      j.gates.find((x) => x.name === "phone-proof").status = "pass";
      writeFileSync(c.args[c.args.indexOf("--out") + 1], JSON.stringify(j));
      return { status: 0, stdout: JSON.stringify(j), stderr: "" };
    },
  });
  await r.run({ exec });
  assert.equal(r.json("gates.json").gates.find((x) => x.name === "phone-proof").status, "pending");
  const card = await runnerOver(r.root).result(r.slug);
  assert.equal(card.phoneLine, "Phone proof pending.");
});

test("DRV-16 (P4) a failing gate (tool exit 0, tests fail): run finishes partial, not stopped, and the card says which check failed", async () => {
  const r = rig();
  const exec = watched(r, {
    replace: (w, c) => {
      if (w !== "gates") return undefined;
      const j = JSON.parse(gatesJson());
      j.gates.find((x) => x.name === "tests").status = "fail";
      j.gates.find((x) => x.name === "tests").detail = "1 of 3 runs failed";
      writeFileSync(c.args[c.args.indexOf("--out") + 1], JSON.stringify(j));
      return { status: 0, stdout: JSON.stringify(j), stderr: "" };
    },
  });
  const res = await r.run({ exec });
  assert.equal(res.outcome, "partial");
  assert.equal(res.stopped, false, "every stage ran; only a gate failed");
  assert.equal(res.stop_reason, null);
  assert.equal(r.json("gates.json").gates.find((x) => x.name === "tests").status, "fail");
  assert.equal(r.receipt().outcome, "partial");
  assert.equal(r.receipt().gates_failed, 1);
  const runner = runnerOver(r.root);
  assert.equal((await runner.status(r.slug)).state, "partial");
  const card = await runner.result(r.slug);
  assert.equal(card.headline, "Built, but tests failed.");
  assert.equal(card.outcome, "partial");
});

test("DRV-16 (P4) the gates tool exits non-zero: stop gates-did-not-run, eight pending gates, a partial receipt, never a pass", async () => {
  const r = rig();
  const exec = watched(r, { replace: (w) => (w === "gates" ? { status: 1, stdout: "", stderr: "kill switch\n" } : undefined) });
  const res = await r.run({ exec });
  assert.deepEqual([res.outcome, res.stopped, res.stop_reason], ["partial", true, "gates-did-not-run"]);
  const g = r.json("gates.json");
  assert.deepEqual(g.gates.map((x) => x.name), GATE_NAMES);
  assert.ok(g.gates.every((x) => x.status === "pending"));
  assert.equal(r.receipt().stop_reason, "gates-did-not-run");
  assert.equal(r.json("INTAKE.json").reason, "gates-did-not-run");
});

test("DRV-16 (P4) the gates tool writes seven gates, an unknown name or a bad status: the run stops, nothing passes", async () => {
  for (const mangle of [(j) => { j.gates.pop(); }, (j) => { j.gates[0].name = "lint"; }, (j) => { j.gates[1].status = "ok"; }]) {
    const r = rig();
    const exec = watched(r, {
      replace: (w, c) => {
        if (w !== "gates") return undefined;
        const j = JSON.parse(gatesJson());
        mangle(j);
        writeFileSync(c.args[c.args.indexOf("--out") + 1], JSON.stringify(j));
        return { status: 0, stdout: JSON.stringify(j), stderr: "" };
      },
    });
    const res = await r.run({ exec });
    assert.equal(res.stopped, true);
    assert.equal(res.stop_reason, "gates-did-not-run");
    assert.deepEqual(r.json("gates.json").gates.map((x) => x.name), GATE_NAMES);
    assert.ok(r.json("gates.json").gates.every((x) => x.status === "pending"));
  }
});

// ---------- DRV-18 the front door reads the driver's files ----------
test("DRV-18 contract over a directory io: queued, building (mid-run), done, partial and no; a card only for the last three", async () => {
  const polls = [];
  let rr;
  const hooks = { after: async (stage, n) => {
    const runner = runnerOver(rr.root);
    polls.push({ stage, n, status: await runner.status(rr.slug), card: await runner.result(rr.slug) });
  } };
  rr = rig({ hooks });
  const runner = runnerOver(rr.root);
  assert.deepEqual(await runner.status(rr.slug), { state: "queued" });
  assert.equal(await runner.result(rr.slug), null);
  await rr.run();
  const mid = (stage) => polls.find((p) => p.stage === stage && p.n === 1);
  assert.equal(mid("staff-pm").status.state, "specifying");
  for (const s of ["tests-pre", "build"]) assert.equal(mid(s).status.state, "building", `${s} reads as building`);
  for (const s of ["verify", "pr"]) assert.equal(mid(s).status.state, "checking", `${s} reads as checking`);
  for (const p of polls) assert.equal(p.card, null, `no card while ${p.stage} is running`);
  assert.equal((await runner.status(rr.slug)).state, "done");
  assert.equal((await runner.result(rr.slug)).outcome, "built");

  const stopped = rig({ scripts: { build: "loop" } });
  await stopped.run();
  const sr = runnerOver(stopped.root);
  assert.equal((await sr.status(stopped.slug)).state, "partial");
  const pcard = await sr.result(stopped.slug);
  assert.equal(pcard.outcome, "partial");
  assert.equal(pcard.headline, "Built part of it, then stopped.");

  const cut = rig({ scripts: { "staff-pm": [{ content: CUT() }] } });
  await cut.run();
  const cr = runnerOver(cut.root);
  assert.equal((await cr.status(cut.slug)).state, "no");
  const ncard = await cr.result(cut.slug);
  assert.equal(ncard.outcome, "no");
  assert.equal(ncard.headline, "I'd skip this one.");
});

test("DRV-18 (P1) a staff-pm cut verdict is a no: outcome no, stopped, the WHY in the receipt and the queue record, nothing after staff-pm starts, gates pending", async () => {
  const r = rig({ scripts: { "staff-pm": [{ content: CUT() }] } });
  const res = await r.run();
  assert.equal(res.outcome, "no");
  assert.equal(res.stopped, true);
  assert.match(res.stop_reason, /cut/);
  for (const s of STAGES.slice(1)) assert.equal(r.transport.count(s), 0, `${s} never starts after a cut`);
  const rc = r.receipt();
  assert.equal(rc.outcome, "no");
  assert.equal(rc.stopped, true);
  assert.match(rc.outcome_reason, /needs a backend this sandbox does not have/);
  const rec = r.json("INTAKE.json");
  assert.deepEqual([rec.status, rec.outcome], ["finished", "no"]);
  assert.match(rec.reason, /needs a backend this sandbox does not have/);
  assert.ok(r.json("gates.json").gates.every((g) => g.status === "pending"));
  const runner = runnerOver(r.root);
  assert.deepEqual(await runner.status(r.slug), { state: "no", reason: rec.reason });
  const card = await runner.result(r.slug);
  assert.equal(card.outcome, "no");
  assert.match(card.reason, /needs a backend this sandbox does not have/);
  assert.equal(typeof card.smallerVersion, "string");
  assert.ok(card.smallerVersion.length > 0);
});

test("DRV-18 (P1) a blocked staff-pm verdict is a partial, not a no; an invalid spec stays partial too", async () => {
  const r = rig({ scripts: { "staff-pm": [{ content: BLOCKED }] } });
  const res = await r.run();
  assert.deepEqual([res.outcome, res.stopped], ["partial", true]);
  assert.equal(r.json("INTAKE.json").outcome, "partial");
  assert.equal((await runnerOver(r.root).status(r.slug)).state, "partial");
});

test("DRV-18 (P1) a cut that leaks a key in its WHY is never shown: the card falls back to the standard reason and no file holds the key", async () => {
  const r = rig({ scripts: { "staff-pm": [{ content: CUT(`use the key ${KEY} to sync`) }] } });
  await r.run();
  const card = await runnerOver(r.root).result(r.slug);
  assert.equal(card.outcome, "no");
  assert.ok(!JSON.stringify(card).includes(KEY));
  assert.ok(!r.text("receipt.json").includes(KEY));
  assert.ok(!r.text("INTAKE.json").includes(KEY));
});

test("DRV-18 (P3) the queue record carries exactly the stop reason, so the card's kill-switch words fire (status, progress label and card headline)", async () => {
  let r;
  r = rig({ hooks: { after: (stage, n) => {
    if (stage === "staff-pm" && n === 1) { mkdirSync(join(r.root, ".claude"), { recursive: true }); writeFileSync(join(r.root, ".claude", "agents.off"), ""); }
  } } });
  const res = await r.run();
  assert.deepEqual([res.outcome, res.stopped, res.stop_reason], ["partial", true, "kill-switch"]);
  const rec = r.json("INTAKE.json");
  assert.deepEqual([rec.status, rec.outcome, rec.reason], ["finished", "partial", "kill-switch"]);
  const runner = runnerOver(r.root);
  assert.deepEqual(await runner.status(r.slug), { state: "partial", reason: "kill-switch" });
  assert.equal((await front.progress(runner, r.slug)).label, "Runs are switched off.");
  const card = await runner.result(r.slug);
  assert.equal(card.headline, "Runs are switched off.");
  assert.equal(card.outcome, "partial");
});

test("DRV-18 (P3) a kill switch present at the start also reads as the switched-off words through the front door (ledger path; INTAKE may stay queued)", async () => {
  const r = rig();
  mkdirSync(join(r.root, ".claude"), { recursive: true });
  writeFileSync(join(r.root, ".claude", "agents.off"), "");
  await r.run();
  const runner = runnerOver(r.root);
  assert.equal((await runner.status(r.slug)).reason, "kill-switch");
  assert.equal((await front.progress(runner, r.slug)).label, "Runs are switched off.");
  assert.equal((await runner.result(r.slug)).headline, "Runs are switched off.");
});

test("DRV-18 (P3) the other driver stop reasons are shown as they are (cost-cap, step-limit): status reason equals the stop reason, the generic stopped words", async () => {
  const r = rig({ scripts: { build: "loop" } });
  const res = await r.run();
  const runner = runnerOver(r.root);
  assert.deepEqual(await runner.status(r.slug), { state: "partial", reason: res.stop_reason });
  assert.equal((await front.progress(runner, r.slug)).label, "Built part of it, and stopped.");
});

test("DRV-18 plan-limit words: a run stopped plan-limit reads partial/plan-limit, the progress label and card use the exact pause words, and resume then a driver run reads done", async () => {
  const r = rig();
  queueNext(r.root);
  const ledger = join(r.root, "ideas", r.slug, "ledger.json");
  assert.equal(pr(["init", "--ledger", ledger, "--lane", "logic", "--touches", "non-live"]).code, 0);
  assert.equal(pr(["stop", "--ledger", ledger, "--reason", "plan-limit"]).code, 0);
  const runner = runnerOver(r.root);
  assert.deepEqual(await runner.status(r.slug), { state: "partial", reason: "plan-limit" });
  assert.equal((await front.progress(runner, r.slug)).label, "Paused. I'll resume when the plan allows.");
  // the receipt a stopped plan-limit run gets (run-receipt over that ledger, the same call the driver makes) words the card "Paused, will resume."
  const rc = sh([tool("run-receipt.mjs"), "--ledger", ledger, "--elapsed-min", "1", "--idea", r.slug, "--json"]);
  assert.equal(rc.code, 0, rc.err);
  writeFileSync(join(r.root, "ideas", r.slug, "receipt.json"), rc.out);
  const card = await runner.result(r.slug);
  assert.equal(card.headline, "Paused, will resume.");
  assert.equal(card.outcome, "partial");
  // cleared, then the driver finishes the run
  assert.equal(pr(["resume", "--ledger", ledger]).code, 0);
  rmSync(join(r.root, "ideas", r.slug, "receipt.json"), { force: true });
  const res = await r.run({ resume: true });
  assert.equal(res.outcome, "complete");
  assert.equal((await runner.status(r.slug)).state, "done");
});

// ---------- DRV-19 and the receipt contract ----------
test("DRV-19 a stopped run with 0 tokens: the card says tokens: not measured and makes no phone claim while phone-proof is pending", async () => {
  const r = rig();
  mkdirSync(join(r.root, ".claude"), { recursive: true });
  writeFileSync(join(r.root, ".claude", "agents.off"), "");
  await r.run();
  assert.equal(r.receipt().totals.tokens, null, "run-receipt writes null for a run with no measured tokens");
  const card = await runnerOver(r.root).result(r.slug);
  assert.equal(card.tokensLine, "tokens: not measured");
  assert.ok(card.notMeasured.includes("tokens"));
  assert.equal(card.phoneLine, "Phone proof pending.");
  assert.doesNotMatch(JSON.stringify(card), /runs on a phone|works on (a |your )?phone/i);
});

test("DRV-19 a model that reports no usage figures: the receipt's tokens are not measured, never a made-up 0 that reads as measured", async () => {
  const r = rig({ scripts: { "staff-pm": "no-usage" } });
  const res = await r.run();
  assert.equal(res.stopped, true);
  const card = await runnerOver(r.root).result(r.slug);
  assert.equal(card.tokensLine, "tokens: not measured");
});

test("DRV-19 a measured run: the card shows the real token total (8 turns of 180) and 'about N min' from the clock, never a phone claim", async () => {
  let r;
  r = rig({ hooks: { after: (stage, n) => { if (stage === "tests-pre" && n === 1) r.now.advance(7 * 60000); } } });
  await r.run();
  const rc = r.receipt();
  assert.equal(rc.elapsed_min, 7);
  const card = await runnerOver(r.root).result(r.slug);
  assert.equal(card.tokensLine, "tokens: 1,440");
  assert.equal(card.timeLine, "about 7 min");
  assert.deepEqual(card.notMeasured, []);
  assert.equal(card.phoneLine, "Phone proof pending.");
});

test("DRV-19 an instant run reads 'under a minute' (0 minutes is a number, not missing)", async () => {
  const r = rig();
  await r.run();
  assert.equal(r.receipt().elapsed_min, 0);
  assert.equal((await runnerOver(r.root).result(r.slug)).timeLine, "under a minute");
});

test("receipt contract (spec section 3): the fields the card reads are there with the right types, on a complete, a stopped and a no run", async () => {
  for (const opts of [{}, { scripts: { build: "loop" } }, { scripts: { "staff-pm": [{ content: CUT() }] } }]) {
    const r = rig(opts);
    await r.run();
    const rc = r.receipt();
    assert.ok(["complete", "partial", "no"].includes(rc.outcome));
    assert.equal(typeof rc.stopped, "boolean");
    assert.ok(rc.stop_reason === null || typeof rc.stop_reason === "string");
    assert.equal(rc.stopped, rc.stop_reason !== null, "stop_reason is set exactly when stopped");
    assert.equal(typeof rc.outcome_reason, "string");
    assert.ok(rc.outcome_reason.length > 0, "not the blind receipt: the reason is there");
    assert.ok(typeof rc.elapsed_min === "number" && rc.elapsed_min >= 0);
    assert.ok(rc.totals && (rc.totals.tokens === null || typeof rc.totals.tokens === "number") && typeof rc.totals.rounds === "number");
    assert.ok(Array.isArray(rc.dependencies_added));
    assert.ok(rc.test_first && typeof rc.test_first.status === "string" && typeof rc.test_first.reason === "string");
    assert.ok(rc.stage_times && typeof rc.stage_times === "object", "per-stage times are in the receipt once finished");
    assert.equal(rc.target, "web");
    assert.equal(typeof rc.artifact, "string");
    // the receipt's gates agree with gates.json
    const g = r.json("gates.json").gates.map((x) => [x.name, x.status]);
    assert.deepEqual(rc.gates.map((x) => [x.name, x.status]), g);
  }
});

test("receipt contract: a complete run with a measured cost has totals.cost_usd and no secret anywhere under ideas/SLUG", async () => {
  const r = rig();
  await r.run();
  assert.equal(typeof r.receipt().totals.cost_usd, "number");
  assert.ok(!allText(join(r.root, "ideas", r.slug)).includes(KEY));
});

// ---------- receipt dependencies (P2) ----------
test("DRV-PR3 (P2) dependencies the build records with a reason land in the receipt and on the card; no dependencies is an empty list", async () => {
  const none = rig();
  await none.run();
  assert.deepEqual(none.receipt().dependencies_added, []);
  assert.deepEqual((await runnerOver(none.root).result(none.slug)).dependencies, []);

  const r = rig({ scripts: { build: buildWith([["app/DEPENDENCIES.md", "tiny-counter | counts taps without hand-written state\nplain-store | keeps the total after a reload\n"]]) } });
  const res = await r.run();
  assert.equal(res.outcome, "complete");
  const want = [{ name: "tiny-counter", reason: "counts taps without hand-written state" }, { name: "plain-store", reason: "keeps the total after a reload" }];
  assert.deepEqual(r.receipt().dependencies_added, want);
  assert.deepEqual((await runnerOver(r.root).result(r.slug)).dependencies, want);
});

test("DRV-PR3 (P2) a dependency declared in package.json with no reason line stops the run before npm ci: stop /depend/, partial, gates pending", async () => {
  const pkg = JSON.stringify({ name: "x", version: "1.0.0", dependencies: { "tiny-counter": "1.0.0" } });
  const r = rig({ scripts: { build: buildWith([["app/package.json", pkg], ["app/package-lock.json", "{}"]]) } });
  const res = await r.run();
  assert.equal(res.outcome, "partial");
  assert.equal(res.stopped, true);
  assert.match(res.stop_reason, /depend/);
  assert.ok(!r.exec.calls.some((c) => c.file === "npm"), "no install ran for an unexplained dependency");
  assert.ok(r.json("gates.json").gates.every((g) => g.status === "pending"));
  assert.equal((await runnerOver(r.root).result(r.slug)).headline, "Built part of it, then stopped.");
});

test("DRV-PR3 (P2) the same package.json with its reason line is fine, and the reason is in the receipt", async () => {
  const pkg = JSON.stringify({ name: "x", version: "1.0.0", dependencies: { "tiny-counter": "1.0.0" } });
  const r = rig({ scripts: { build: buildWith([["app/package.json", pkg], ["app/package-lock.json", "{}"], ["app/DEPENDENCIES.md", "tiny-counter | counts taps\n"]]) } });
  const res = await r.run();
  assert.equal(res.outcome, "complete");
  assert.deepEqual(r.receipt().dependencies_added, [{ name: "tiny-counter", reason: "counts taps" }]);
  assert.ok(r.exec.calls.some((c) => c.file === "npm" && c.args.includes("--ignore-scripts")), "installed from the lockfile with --ignore-scripts");
});

test("DRV-PR3 (P2) a malformed dependency line (a name and no reason) stops the run rather than recording a blank reason", async () => {
  const r = rig({ scripts: { build: buildWith([["app/DEPENDENCIES.md", "tiny-counter\n"]]) } });
  const res = await r.run();
  assert.equal(res.stopped, true);
  assert.match(res.stop_reason, /depend/);
  assert.equal(r.receipt().dependencies_added.every((d) => d.reason && d.reason.trim()), true);
});

test("DRV-PR3 (P2) a dependency reason that holds the model key is never written: the run stops or the reason is redacted, the key is in no file", async () => {
  const r = rig({ scripts: { build: buildWith([["app/DEPENDENCIES.md", `tiny-counter | token ${KEY}\n`]]) } });
  await r.run();
  assert.ok(!r.text("receipt.json").includes(KEY), "receipt.json never holds the key");
  assert.ok(!r.text("INTAKE.json").includes(KEY));
});

test("DRV-PR3 a stop before build records no dependencies: [] in the receipt and on the card", async () => {
  const r = rig({ scripts: { "staff-pm": [{ content: CUT() }] } });
  await r.run();
  assert.deepEqual(r.receipt().dependencies_added, []);
  assert.deepEqual((await runnerOver(r.root).result(r.slug)).dependencies, []);
});
