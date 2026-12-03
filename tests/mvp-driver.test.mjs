// DRV-6..15 (+ DRV-16, DRV-20 and DRV-18 seams used early) for tools/mvp-driver.mjs: the driver core of DRV-PR2
// (docs/product/SPEC-MVP-DRIVER.md sections 2, 3 and 6). Pure Node, offline: a fake model, an exec double, no key, no network.
// Fails until tools/mvp-driver.mjs exists. The driver's API is pinned in tests/fixtures/mvp-driver-kit.mjs (the spec is silent).
// Run: node --test tests/mvp-driver.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  KEY, KEY_ENV, HOST, MODEL, STAGES, SPEC, BAD_SPEC, TEST_TURN, TURN_TOKENS, TURN_USD, GATE_NAMES, ENV_OK, IDEA,
  rig, needDriver, snapshot, allText, runnerOver, addIdea, queueNext, sandbox, stagesFile, pr, sh, tool, cliRun, clock, router, execDouble,
} from "./fixtures/mvp-driver-kit.mjs";

let strayFetch = 0;
globalThis.fetch = () => { strayFetch++; throw new Error("network is off in tests"); };
after(() => { assert.equal(strayFetch, 0, "the driver must reach models only through the injected transport, never global fetch"); });

const rejects = async (p, exitCode) => {
  let err = null;
  try { await p; } catch (e) { err = e; }
  assert.ok(err, "expected the driver to refuse (reject), but it resolved");
  assert.equal(err.exitCode, exitCode, `exitCode ${err.exitCode}, wanted ${exitCode}: ${err.message}`);
  assert.equal(String(err.message).split("\n").length, 1, "a refusal is one line");
  assert.doesNotMatch(err.stack ? String(err.message) : "", /\n\s+at /, "no stack frames in the message");
  assert.ok(!String(err.message).includes(KEY), "never a key in a refusal");
  return err;
};
const stoppedRun = (r, res, reason) => {
  assert.equal(res.outcome, "partial");
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, reason);
  assert.equal(r.ledger().stopped, true, "the ledger records the stop");
  const rc = r.receipt();
  assert.equal(rc.outcome, "partial");
  assert.equal(rc.stopped, true);
  assert.equal(rc.stop_reason, reason, "the receipt carries the exact stop reason (the card words kill-switch and plan-limit by it)");
  // honest partial: every gate is listed, none passed
  const g = r.json("gates.json");
  assert.deepEqual(g.gates.map((x) => x.name), GATE_NAMES);
  assert.ok(g.gates.every((x) => x.status === "pending"), "a stopped run has no passing gate");
};

// ---------- the happy path ----------
test("DRV-6 API: runDriver resolves { outcome, stopped, stop_reason } and a complete run has stop_reason null", async () => {
  const r = rig();
  const res = await r.run();
  assert.deepEqual(Object.keys(res).sort(), ["commit", "outcome", "stop_reason", "stopped"]);
  assert.equal(res.outcome, "complete");
  assert.equal(res.stopped, false);
  assert.equal(res.stop_reason, null);
});

test("DRV-6 happy path: five stages done, every output file written, intake finished complete, receipt complete", async () => {
  const r = rig();
  await r.run();
  const led = r.ledger();
  for (const s of STAGES) assert.ok(["done", "skipped"].includes(led.stages[s].state), `${s} is ${led.stages[s].state}`);
  assert.equal(led.stopped, false);
  for (const f of ["INTAKE.json", "ledger.json", "gates.json", "receipt.json", "spec.md", "qa.md", "app/index.html", ".gitignore"]) assert.ok(r.has(f), `ideas/SLUG/${f} must exist`);
  assert.ok(r.has("run"), "per-stage transcripts live in run/");
  assert.match(r.text(".gitignore"), /^run\/$/m, "run/ is git-ignored by the driver");
  assert.match(r.text("spec.md"), /```spec/);
  assert.match(r.text("qa.md"), /```qa/);
  const intake = r.json("INTAKE.json");
  assert.equal(intake.status, "finished");
  assert.equal(intake.outcome, "complete");
  const rc = r.receipt();
  assert.equal(rc.outcome, "complete");
  assert.equal(rc.stopped, false);
  assert.equal(rc.totals.tokens, 8 * TURN_TOKENS, "1 + 2 + 2 + 2 + 1 model turns on the happy script");
  assert.ok(Math.abs(rc.totals.cost_usd - 8 * TURN_USD) < 1e-9, `cost ${rc.totals.cost_usd}`);
});

test("DRV-6 the front door reads the driver's files: status done and a built card (githubQueueRunner over a directory io)", async () => {
  const r = rig();
  await r.run();
  const runner = runnerOver(r.root);
  assert.equal((await runner.status(r.slug)).state, "done");
  const card = await runner.result(r.slug);
  assert.equal(card.outcome, "built");
  assert.equal(card.phoneLine, "Phone proof pending.");
});

test("DRV-6 stage loop goes through pipeline-run: each ledger row has the runner's receipt row, test-first evidence is recorded and mvp-gates ran on the app", async () => {
  const r = rig();
  await r.run();
  const led = r.ledger();
  for (const s of STAGES) {
    const row = led.stages[s];
    assert.equal(row.model, MODEL[s], `${s} model comes from the stages file`);
    assert.equal(row.provider, "fake");
    assert.equal(row.weights, "open");
    assert.equal(row.stop, "done");
    assert.ok(row.tokens > 0, `${s} tokens`);
    assert.ok(typeof row.started_at === "string" && typeof row.finished_at === "string", `${s} has times from pipeline-run`);
  }
  assert.ok(led.evidence && led.evidence.red && led.evidence.green, "pipeline-run prove red (before build) and green (after) were recorded");
  assert.ok(Date.parse(led.evidence.red.at) <= Date.parse(led.evidence.green.at));
  const gates = r.exec.calls.filter((c) => c.args.some((a) => /mvp-gates\.mjs$/.test(a)));
  assert.equal(gates.length, 1, "mvp-gates runs once, for verify");
  const i = gates[0].args.indexOf("--app");
  assert.ok(i >= 0 && gates[0].args[i + 1].endsWith(`ideas/${r.slug}/app`), "gates run on ideas/SLUG/app");
  assert.equal(r.json("gates.json").gates.length, 8);
});

test("DRV-6 the key goes only in the Authorization header, only to the stages file's host, and into no file or child env", async () => {
  const r = rig();
  await r.run();
  assert.ok(r.transport.total() === 8);
  for (const q of r.transport.log) {
    assert.equal(q.host, HOST);
    assert.equal(q.headers.Authorization, `Bearer ${KEY}`);
    assert.ok(!q.body.includes(KEY), "never in the body");
  }
  assert.ok(!allText(r.root).includes(KEY), "the key is in 0 files under the sandbox, transcripts included");
  for (const c of r.exec.calls) assert.ok(!Object.values(c.env).some((v) => String(v).includes(KEY)), "no child saw the key");
});

test("DRV-20 seam: every child gets a scrubbed env (PATH, scratch HOME, locale, TMPDIR only), never the parent's", async () => {
  const r = rig();
  const real = process.env.HOME;
  await r.run({ env: { ...r.env, DRV_CANARY_TOKEN: "canary" + "-9f3a1c", HOME: real } });
  assert.ok(r.exec.calls.length >= 10, "the driver starts its children through exec");
  for (const c of r.exec.calls) {
    for (const k of Object.keys(c.env)) assert.ok(ENV_OK(k), `child env holds ${k}`);
    assert.notEqual(c.env.HOME, real, "a scratch HOME, not the real one");
  }
});

test("DRV-6 writes only inside ideas/SLUG: the rest of the sandbox (marker, other ideas, .claude) is byte-identical", async () => {
  const r = rig();
  const other = addIdea(r.root, IDEA("Other Thing"));
  mkdirSync(join(r.root, ".claude"), { recursive: true });
  const before = snapshot(r.root, (rel) => rel === `ideas/${r.slug}` || rel.startsWith(`ideas/${r.slug}/`));
  await r.run();
  const after_ = snapshot(r.root, (rel) => rel === `ideas/${r.slug}` || rel.startsWith(`ideas/${r.slug}/`));
  assert.deepEqual(after_, before);
  assert.ok(other);
});

test("DRV-6 (QA-R2) running one slug never starts or finishes an older queued idea: queue next picks the OLDEST, not SLUG", async () => {
  const root = sandbox();
  const older = addIdea(root, IDEA("Older Thing"));
  const slug = addIdea(root, IDEA("Pocket Counter"));
  const stages = stagesFile();
  const transport = router();
  const exec = execDouble();
  let res = null;
  try { res = await needDriver()({ root, slug, stages, exec, transport, now: clock(), env: { PATH: process.env.PATH, [KEY_ENV]: KEY } }); } catch (e) { assert.equal(e.exitCode, 1, e.message); }
  const rec = JSON.parse(readFileSync(join(root, "ideas", older, "INTAKE.json"), "utf8"));
  assert.equal(rec.status, "queued", "the older idea was neither started nor finished by a run for another slug");
  if (res) assert.equal(JSON.parse(readFileSync(join(root, "ideas", slug, "INTAKE.json"), "utf8")).status, "finished");
});

// ---------- stop rules ----------
test("DRV-7 an invalid spec block from staff-pm stops the run: stopped, partial, the failed stage named, nothing after it starts", async () => {
  const r = rig({ scripts: { "staff-pm": [{ content: BAD_SPEC }] } });
  const res = await r.run();
  assert.equal(res.outcome, "partial");
  assert.equal(res.stopped, true);
  assert.match(res.stop_reason, /staff-pm/);
  assert.equal(r.transport.count("tests-pre"), 0);
  assert.equal(r.ledger().stopped, true);
  assert.match(r.receipt().stop_reason, /staff-pm/);
  assert.equal(r.receipt().outcome, "partial");
  assert.ok(r.json("gates.json").gates.every((g) => g.status === "pending"));
});

test("DRV-8 the second stage hits its max_cost_usd: stop cost-cap, no third stage starts, the stage row records stop cost-cap", async () => {
  const r = rig({ caps: { "tests-pre": 0.25 }, scripts: { "tests-pre": [{ content: "Wrote nothing.", usage: { prompt_tokens: 300000, completion_tokens: 0 } }] } });
  const res = await r.run();
  stoppedRun(r, res, "cost-cap");
  assert.equal(r.transport.count("build"), 0);
  assert.equal(r.ledger().stages["tests-pre"].stop, "cost-cap");
  assert.equal(r.ledger().stages["staff-pm"].state, "done");
  assert.equal(r.json("INTAKE.json").status === "finished" || r.json("INTAKE.json").status === "aborted", true, "the queue slot is freed");
});

for (const [name, script, reason] of [
  ["no usage figures", [{ content: "<think>x</think>Done.", usage: null }], "no-usage"],
  ["an http error that is not retryable", [{ status: 400, content: "bad request" }], "failed"],
  ["a model that never finishes (DRV-13)", "loop", "step-limit"],
]) {
  test(`DRV-13 stop rule: ${name} on the build stage stops the run with "${reason}" and sends no more requests`, async () => {
    const r = rig({ steps: 4, scripts: { build: script } });
    const res = await r.run();
    stoppedRun(r, res, reason);
    assert.equal(r.ledger().stages.build.stop, reason);
    assert.equal(r.transport.count("verify"), 0, "no stage after the stop");
    if (reason === "step-limit") assert.equal(r.transport.count("build"), 4, "exactly max_steps requests, then none");
    const card = await runnerOver(r.root).result(r.slug);
    assert.equal(card.outcome, "partial");
    assert.doesNotMatch(card.headline, /^Built\./, "the card never reads as built");
    assert.equal((await runnerOver(r.root).status(r.slug)).state, "partial");
  });
}

test("DRV-14 a 429 then a success: the stage ends done and the retry count (1) is in the ledger row and the receipt", async () => {
  const r = rig({ scripts: { "staff-pm": [{ status: 429, content: "slow down" }, { content: `Scoped.\n\n${SPEC}` }] } });
  const res = await r.run();
  assert.equal(res.outcome, "complete");
  assert.equal(r.ledger().stages["staff-pm"].state, "done");
  assert.equal(r.ledger().stages["staff-pm"].retries, 1);
  assert.equal(r.receipt().totals.retries, 1);
});

// ---------- limits ----------
test("DRV-12 total cap: 0.30 then 0.30 against 0.50 stops after the second stage with cost-cap and totals.cost_usd 0.60", async () => {
  const r = rig({
    scripts: {
      "staff-pm": [{ content: `Scoped.\n\n${SPEC}`, usage: { prompt_tokens: 300000, completion_tokens: 0 } }],
      "tests-pre": [{ ...TEST_TURN, usage: { prompt_tokens: 300000, completion_tokens: 0 } }, { content: "Wrote the failing test.", usage: { prompt_tokens: 0, completion_tokens: 0 } }],
    },
  });
  const res = await r.run({ maxTotalUsd: 0.5 });
  stoppedRun(r, res, "cost-cap");
  assert.equal(r.transport.count("build"), 0, "no third stage");
  assert.equal(r.ledger().stages["tests-pre"].state, "done");
  assert.ok(Math.abs(r.receipt().totals.cost_usd - 0.6) < 1e-9, `totals.cost_usd ${r.receipt().totals.cost_usd}`);
});

test("limits: the wall-clock cap defaults to 5 hours: 299 minutes after stage one finishes the run, 301 stops it with time-cap", async () => {
  const ok = rig({ hooks: { after: (stage) => { if (stage === "staff-pm") ok.now.advance(299 * 60000); } } });
  assert.equal((await ok.run()).outcome, "complete");
  const late = rig({ hooks: { after: (stage) => { if (stage === "staff-pm") late.now.advance(301 * 60000); } } });
  const res = await late.run();
  stoppedRun(late, res, "time-cap");
  assert.equal(late.transport.count("tests-pre"), 0);
});

test("limits: --max-minutes is honoured (maxMinutes: 10 with 11 minutes elapsed stops with time-cap)", async () => {
  const r = rig({ hooks: { after: (stage) => { if (stage === "staff-pm") r.now.advance(11 * 60000); } } });
  stoppedRun(r, await r.run({ maxMinutes: 10 }), "time-cap");
});

for (const bad of [0, -1, Number.NaN, "abc", Infinity]) {
  test(`limits boundary: maxTotalUsd ${String(bad)} is a usage error (exit 2) before any request`, async () => {
    const r = rig();
    await rejects(r.run({ maxTotalUsd: bad }), 2);
    assert.equal(r.transport.total(), 0);
    assert.equal(r.has("receipt.json"), false);
  });
}
test("limits boundary: maxMinutes 0 or negative is a usage error (exit 2)", async () => {
  for (const bad of [0, -5, Number.NaN]) {
    const r = rig();
    await rejects(r.run({ maxMinutes: bad }), 2);
    assert.equal(r.transport.total(), 0);
  }
});

// ---------- kill switch ----------
test("DRV-11 .claude/agents.off appears after the first stage: no model request for the next stage, stop kill-switch, exit 0 (it resolves)", async () => {
  const r = rig({ hooks: { after: (stage) => { if (stage === "staff-pm") { mkdirSync(join(r.root, ".claude"), { recursive: true }); writeFileSync(join(r.root, ".claude", "agents.off"), ""); } } } });
  const res = await r.run();
  stoppedRun(r, res, "kill-switch");
  assert.equal(r.transport.count("tests-pre"), 0);
  assert.equal(r.transport.total(), 1);
  assert.equal(r.ledger().stages["staff-pm"].state, "done");
  assert.equal((await runnerOver(r.root).status(r.slug)).state, "partial");
  const card = await runnerOver(r.root).result(r.slug);
  assert.equal(card.headline, "Runs are switched off.");
});

test("DRV-11 the switch is checked before every model call, not only between stages: a switch dropped mid-stage ends it after one request", async () => {
  const r = rig({ hooks: { after: (stage) => { if (stage === "tests-pre") { mkdirSync(join(r.root, ".claude"), { recursive: true }); writeFileSync(join(r.root, ".claude", "agents.off"), ""); } } } });
  const res = await r.run();
  stoppedRun(r, res, "kill-switch");
  assert.equal(r.transport.count("tests-pre"), 1, "the stage's second turn was not sent");
  assert.equal(r.transport.count("build"), 0);
});

test("DRV-11 the switch already present at start: 0 requests, a partial receipt, stop kill-switch, exit 0", async () => {
  const r = rig();
  mkdirSync(join(r.root, ".claude"), { recursive: true });
  writeFileSync(join(r.root, ".claude", "agents.off"), "");
  const res = await r.run();
  stoppedRun(r, res, "kill-switch");
  assert.equal(r.transport.total(), 0);
});

test("DRV-11 CLI: the switch is also read from the working directory (not only the sandbox root); exit 0, partial receipt", () => {
  const root = sandbox();
  const slug = addIdea(root, IDEA());
  const cwd = mkdtempSync(join(tmpdir(), "drv-cwd-"));
  mkdirSync(join(cwd, ".claude"));
  writeFileSync(join(cwd, ".claude", "agents.off"), "");
  const r = cliRun(["run", slug, "--root", root, "--stages", stagesFile()], { cwd });
  assert.equal(r.code, 0, `${r.out}${r.err}`);
  const rc = JSON.parse(readFileSync(join(root, "ideas", slug, "receipt.json"), "utf8"));
  assert.equal(rc.outcome, "partial");
  assert.equal(rc.stop_reason, "kill-switch");
});

// ---------- resume ----------
const specFile = () => { const d = mkdtempSync(join(tmpdir(), "drv-blk-")); const f = join(d, "spec.md"); writeFileSync(f, `Scoped.\n\n${SPEC}`); return f; };
function halfRun(r, { stopReason } = {}) {
  queueNext(r.root); // INTAKE is started, as after a crash
  const ledger = join(r.root, "ideas", r.slug, "ledger.json");
  assert.equal(pr(["init", "--ledger", ledger, "--lane", "logic", "--touches", "non-live"]).code, 0);
  if (stopReason) { assert.equal(pr(["stop", "--ledger", ledger, "--reason", stopReason]).code, 0); return ledger; }
  assert.equal(pr(["start", "staff-pm", "--ledger", ledger]).code, 0);
  const row = join(mkdtempSync(join(tmpdir(), "drv-row-")), "row.json");
  writeFileSync(row, JSON.stringify({ stage: "staff-pm", provider: "fake", model: MODEL["staff-pm"], weights: "open", tokens: 1000, cost_usd: 0.0123, retries: 0, stop: "done" }));
  const d = pr(["done", "staff-pm", "--ledger", ledger, "--block", specFile(), "--receipt", row, "--tokens", "1000"]);
  assert.equal(d.code, 0, d.err);
  assert.equal(pr(["start", "tests-pre", "--ledger", ledger]).code, 0);
  writeFileSync(join(r.root, "ideas", r.slug, "spec.md"), `Scoped.\n\n${SPEC}`);
  return ledger;
}

test("DRV-9 resume with staff-pm done and tests-pre started: staff-pm is called 0 times, its tokens and cost are kept, the run completes", async () => {
  const r = rig();
  halfRun(r);
  const res = await r.run({ resume: true });
  assert.equal(res.outcome, "complete");
  assert.equal(r.transport.count("staff-pm"), 0);
  assert.equal(r.transport.count("tests-pre"), 2);
  assert.equal(r.ledger().stages["staff-pm"].tokens, 1000, "recorded tokens unchanged");
  assert.equal(r.receipt().totals.tokens, 1000 + 7 * TURN_TOKENS, "no double count of the crashed stage");
  assert.ok(Math.abs(r.receipt().totals.cost_usd - (0.0123 + 7 * TURN_USD)) < 1e-9);
  assert.equal(r.json("INTAKE.json").status, "finished");
});

test("DRV-9 a run that is not resumed refuses to run again over a started ledger (exit 1) and sends nothing", async () => {
  const r = rig();
  halfRun(r);
  await rejects(r.run(), 1);
  assert.equal(r.transport.total(), 0);
  assert.equal(r.ledger().stages["staff-pm"].tokens, 1000);
});

test("DRV-9 a finished run is not run again, with or without resume: exit 1, no request, files unchanged", async () => {
  const r = rig();
  await r.run();
  const n = r.transport.total();
  const before = snapshot(join(r.root, "ideas", r.slug), (rel) => rel.startsWith("run"));
  await rejects(r.run(), 1);
  await rejects(r.run({ resume: true }), 1);
  assert.equal(r.transport.total(), n);
  assert.deepEqual(snapshot(join(r.root, "ideas", r.slug), (rel) => rel.startsWith("run")), before);
});

test("DRV-10 resume on a ledger stopped with plan-limit is refused (exit 1) until pipeline-run resume clears it", async () => {
  const r = rig();
  const ledger = halfRun(r, { stopReason: "plan-limit" });
  await rejects(r.run({ resume: true }), 1);
  assert.equal(r.transport.total(), 0);
  assert.equal(pr(["resume", "--ledger", ledger]).code, 0);
  const res = await r.run({ resume: true });
  assert.equal(res.outcome, "complete");
  assert.equal(r.transport.count("staff-pm"), 1, "the stage that never ran starts now");
});

test("DRV-10 other stops (kill-switch) are not cleared by resume alone either: a stopped non-plan-limit ledger is refused", async () => {
  const r = rig();
  halfRun(r, { stopReason: "kill-switch" });
  await rejects(r.run({ resume: true }), 1);
  assert.equal(r.transport.total(), 0);
});

// ---------- refusals ----------
const treeOf = (root) => snapshot(root);
test("DRV-15 a root without .mvp-sandbox.json private true is refused (exit 1): 0 requests, 0 files written", async () => {
  const r = rig();
  writeFileSync(join(r.root, ".mvp-sandbox.json"), JSON.stringify({ version: 1, private: false }));
  const before = treeOf(r.root);
  await rejects(r.run(), 1);
  assert.equal(r.transport.total(), 0);
  assert.deepEqual(treeOf(r.root), before);
});

test("DRV-15 an idea holding a secret is refused (exit 1) before any request, nothing written, the value never printed", async () => {
  const r = rig();
  const secret = "gh" + "p_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
  writeFileSync(join(r.root, "ideas", r.slug, "README.md"), `${IDEA()}\nNote: my token is ${secret}\n`);
  const before = treeOf(r.root);
  const err = await rejects(r.run(), 1);
  assert.ok(!err.message.includes(secret));
  assert.equal(r.transport.total(), 0);
  assert.deepEqual(treeOf(r.root), before);
});

test("DRV-15 an unknown slug, a folder with a README but no INTAKE.json (never queued) and a bad slug are all refused (exit 1) and write nothing", async () => {
  const r = rig();
  mkdirSync(join(r.root, "ideas", "never-queued"));
  writeFileSync(join(r.root, "ideas", "never-queued", "README.md"), IDEA("Never Queued"));
  const before = treeOf(r.root);
  for (const slug of ["no-such-idea", "never-queued", "../escape", "Bad Slug", "ideas", ""]) await rejects(r.run({ slug }), 1);
  assert.equal(r.transport.total(), 0);
  assert.deepEqual(treeOf(r.root), before);
});

test("DRV-15 a refused run leaves the queue as it found it: the idea stays queued, not started", async () => {
  const r = rig();
  writeFileSync(join(r.root, ".mvp-sandbox.json"), "{}");
  await rejects(r.run(), 1);
  assert.equal(r.json("INTAKE.json").status, "queued");
});

// ---------- CLI ----------
test("CLI exit codes: no arguments, an unknown command, a missing --root and an unknown flag are exit 2 with one line on stderr", () => {
  const a = tool("mvp-driver.mjs");
  assert.ok(existsSync(a), "tools/mvp-driver.mjs must exist");
  for (const args of [[], ["bogus"], ["run", "some-idea", "--stages", "x.json"], ["run", "some-idea", "--root", ".", "--stages", "x.json", "--nope", "1"]]) {
    const r = cliRun(args);
    assert.equal(r.code, 2, `args ${JSON.stringify(args)}: ${r.out}${r.err}`);
    assert.ok(r.err.trim().length > 0);
    assert.doesNotMatch(r.err, /\n\s+at |node:internal/);
  }
});

test("CLI exit 1 on a refusal: an unknown slug prints one line, no stack, no key; --max-total-usd 0 and abc are exit 2", () => {
  const root = sandbox();
  const stages = stagesFile();
  const bad = cliRun(["run", "no-such-idea", "--root", root, "--stages", stages]);
  assert.equal(bad.code, 1, `${bad.out}${bad.err}`);
  assert.equal(bad.err.trim().split("\n").length, 1);
  assert.doesNotMatch(bad.err + bad.out, /\n\s+at |node:internal/);
  assert.ok(!(bad.err + bad.out).includes(KEY));
  const slug = addIdea(root, IDEA());
  for (const v of ["0", "abc", "-1"]) assert.equal(cliRun(["run", slug, "--root", root, "--stages", stages, "--max-total-usd", v]).code, 2, `--max-total-usd ${v}`);
  assert.equal(JSON.parse(readFileSync(join(root, "ideas", slug, "INTAKE.json"), "utf8")).status, "queued");
});

test("CLI: a missing or unreadable --stages file is exit 2 and a missing key env var is refused before any request (exit 1 or 2), never a stack", () => {
  const root = sandbox();
  const slug = addIdea(root, IDEA());
  const none = cliRun(["run", slug, "--root", root, "--stages", join(root, "nope.json")]);
  assert.equal(none.code, 2);
  const nokey = cliRun(["run", slug, "--root", root, "--stages", stagesFile()], { env: { PATH: process.env.PATH } });
  assert.ok([1, 2].includes(nokey.code), `${nokey.code}: ${nokey.err}`);
  assert.doesNotMatch(nokey.err, /\n\s+at |node:internal/);
});

test("tool help: the driver is a plain Node file with a usage line (node tools/mvp-driver.mjs --help exits 0 and names run)", () => {
  const r = sh([tool("mvp-driver.mjs"), "--help"]);
  assert.equal(r.code, 0, `${r.out}${r.err}`);
  assert.match(r.out + r.err, /run SLUG --root/);
});
