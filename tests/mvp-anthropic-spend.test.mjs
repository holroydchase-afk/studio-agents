// DRV-81..87 (ANT-PR2) for tools/mvp-driver.mjs and tools/mvp-front-door.mjs: the weekly and per-run dollar caps, the ISO-UTC week, the start gate,
// the per-call worst-case gate, integer micro-dollar accounting, the no-usage rule, and the spend ledger file. Spec: docs/product/SPEC-MVP-ANTHROPIC.md
// sections 3.4, 3.5, 3.7. Offline: an injected fake Messages endpoint and a pinned clock (the kit's clock()); no real network, no real key.
// PINNED API: see the header of tests/fixtures/anthropic-kit.mjs. Refusals reject with exitCode (1 refused, 2 usage); a per-call stop resolves
// { stopped: true, stop_reason }. Run: node --test tests/mvp-anthropic-spend.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, symlinkSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { front } from "./fixtures/mvp-driver-kit.mjs";
import {
  AKEY, CUT_SPEC, aRig, rejects, snapshot, entry, spentEntry, ledgerFile, readEntries, cliRun, AKEY_ENV,
} from "./fixtures/anthropic-kit.mjs";

let strayFetch = 0;
globalThis.fetch = () => { strayFetch++; throw new Error("network is off in tests"); };
after(() => { assert.equal(strayFetch, 0, "no global fetch"); });

const USE = { prompt_tokens: 3000, completion_tokens: 1000 }; // at prices 1 and 1 per million: exactly 4000 micro-dollars
const list = (usage = USE) => ({ tool_calls: [{ name: "list_dir", arguments: { path: "." } }], usage });
// staff-pm makes `n` calls, the last one a cut (the run ends as a "no"), each reporting `usage`.
const cutAfter = (n, usage = USE) => ({ "staff-pm": [...Array.from({ length: n - 1 }, () => list(usage)), { content: CUT_SPEC, usage }] });
const sum = (rows) => rows.reduce((a, e) => a + e.cost_micro_usd, 0);

// ---------- DRV-81 the caps are required, below 100, numbers ----------
test("DRV-81 a missing spend block, a missing weekly_usd, 100, 150, \"60\", null, or a per-run cap above the weekly cap: exit 2 and 0 requests", async () => {
  const bad = {
    "no spend block": null,
    "no weekly_usd": { per_run_usd: 15 },
    "weekly 100": { weekly_usd: 100, per_run_usd: 15 },
    "weekly 150": { weekly_usd: 150, per_run_usd: 15 },
    "weekly a string": { weekly_usd: "60", per_run_usd: 15 },
    "weekly null": { weekly_usd: null, per_run_usd: 15 },
    "weekly an object": { weekly_usd: { v: 60 }, per_run_usd: 15 },
    "per-run above weekly": { weekly_usd: 10, per_run_usd: 20 },
  };
  for (const [name, spend] of Object.entries(bad)) {
    const r = aRig({ stagesOpts: { spend } });
    const before = snapshot(r.root);
    await rejects(r.run(), 2, name);
    assert.equal(r.transport.log.length, 0, `${name}: 0 requests`);
    assert.deepEqual(snapshot(r.root), before, `${name}: nothing written`);
  }
});

test("DRV-81 boundary: weekly 99.99 starts, weekly 100 does not; a weekly of 0 or below refuses every run (the rollback switch) with 0 requests", async () => {
  const ok = aRig({ stagesOpts: { spend: { weekly_usd: 99.99, per_run_usd: 15 } } });
  assert.equal((await ok.run()).outcome, "complete");
  for (const weekly of [0, -5]) {
    const r = aRig({ stagesOpts: { spend: { weekly_usd: weekly, per_run_usd: 15 } } });
    let err = null;
    try { await r.run(); } catch (e) { err = e; }
    assert.ok(err && [1, 2].includes(err.exitCode), `weekly ${weekly}: refused with exit 1 or 2`);
    assert.equal(r.transport.log.length, 0, `weekly ${weekly}: 0 requests`);
  }
});

test("DRV-81 weekly 60 and per-run 15 start, and the receipt records the caps", async () => {
  const r = aRig();
  const res = await r.run();
  assert.equal(res.outcome, "complete");
  const s = r.receipt().spend;
  assert.ok(s, "receipt.spend exists");
  assert.equal(s.weekly_cap_usd, 60);
  assert.equal(s.per_run_cap_usd, 15);
});

test("DRV-81 --max-total-usd may only LOWER the per-run cap: 50 on a per-run cap of 0.02 still stops the run cost-cap; a lower value does lower it", async () => {
  const tight = { spend: { weekly_usd: 60, per_run_usd: 0.02 }, inPrice: 100, outPrice: 100 };
  const a = aRig({ stagesOpts: tight });
  const res = await a.run({ maxTotalUsd: 50 });
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, "cost-cap", "the stages file's per-run cap won over --max-total-usd 50");
  assert.ok(a.transport.log.length < 8);
  const loose = aRig({ stagesOpts: { spend: { weekly_usd: 60, per_run_usd: 15 } } });
  const low = await loose.run({ maxTotalUsd: 0.0001 });
  assert.equal(low.stop_reason, "cost-cap", "a lower --max-total-usd still lowers the cap");
});

// ---------- DRV-82 the ISO week in UTC ----------
test("DRV-82 Sunday 2026-12-06 23:59:59Z with 10.00 spent in 2026-W49 reads week 2026-W49 spent 10.00; Monday 2026-12-07 00:00:00Z reads 2026-W50 spent 0.00", async () => {
  const sun = aRig({ start: "2026-12-06T23:59:59.000Z", week: "2026-W49", entries: [spentEntry(10)] });
  assert.equal((await sun.run()).outcome, "complete");
  const a = sun.receipt().spend;
  assert.equal(a.week, "2026-W49");
  assert.ok(a.week_usd_after >= 10 && a.week_usd_after < 10.011, `week_usd_after ${a.week_usd_after} is 10.00 plus this run's cents`);
  assert.ok(sun.entries().slice(1).every((e) => e.week === "2026-W49"), "new entries are stamped with the week they were spent in");

  const mon = aRig({ start: "2026-12-07T00:00:00.000Z", week: "2026-W50", entries: [] });
  assert.equal((await mon.run()).outcome, "complete");
  const b = mon.receipt().spend;
  assert.equal(b.week, "2026-W50");
  assert.ok(b.week_usd_after >= 0 && b.week_usd_after < 0.011, `week_usd_after ${b.week_usd_after} counts only this run`);
});

test("DRV-82 the week boundary is UTC, not local: 23:59:59.999Z is still W49, and 23:30 at UTC-5 on Sunday is already Monday W50; a clock in the ISO year's last week reads 2026-W53 on 2027-01-01", async () => {
  const edge = aRig({ start: "2026-12-06T23:59:59.999Z", week: "2026-W49" });
  assert.equal((await edge.run()).outcome, "complete");
  assert.equal(edge.receipt().spend.week, "2026-W49");
  const tz = aRig({ start: "2026-12-06T23:30:00-05:00", week: "2026-W50" });
  assert.equal((await tz.run()).outcome, "complete", "Sunday evening in New York is Monday 04:30Z, week 50");
  assert.equal(tz.receipt().spend.week, "2026-W50");
  const ny = aRig({ start: "2027-01-01T12:00:00.000Z", week: "2026-W53" });
  assert.equal((await ny.run()).outcome, "complete", "ISO week-year differs from the calendar year on 2027-01-01");
  assert.equal(ny.receipt().spend.week, "2026-W53");
});

// ---------- DRV-83 the start gate ----------
test("DRV-83 weekly 60, per-run 15, 46.00 spent on 2026-12-02: the run refuses to start (cost-cap, exit 1, 0 requests, nothing written); 45.00 spent starts", async () => {
  const no = aRig({ entries: [spentEntry(46)] });
  const before = snapshot(no.root);
  const ledgerBefore = readFileSync(no.ledgerPath, "utf8");
  const err = await rejects(no.run(), 1, "46 + 15 > 60");
  assert.match(err.message, /cost-cap/);
  assert.equal(no.transport.log.length, 0);
  assert.deepEqual(snapshot(no.root), before, "nothing written in the sandbox");
  assert.equal(readFileSync(no.ledgerPath, "utf8"), ledgerBefore, "the ledger is untouched");
  const yes = aRig({ entries: [spentEntry(45)] });
  assert.equal((await yes.run()).outcome, "complete");
});

test("DRV-83 boundary to the micro-dollar: exactly 45.000000 spent starts (60 is not exceeded), 45.000001 does not; two entries of 23.00 add up to the same refusal", async () => {
  const exact = aRig({ entries: [entry({ cost_micro_usd: 45_000_000 })] });
  assert.equal((await exact.run()).outcome, "complete");
  const over = aRig({ entries: [entry({ cost_micro_usd: 45_000_001 })] });
  await rejects(over.run(), 1, "one micro-dollar over");
  assert.equal(over.transport.log.length, 0);
  const two = aRig({ entries: [spentEntry(23), spentEntry(23)] });
  await rejects(two.run(), 1, "sum of entries");
  assert.equal(two.transport.log.length, 0);
});

// ---------- DRV-84 the per-call gate ----------
// Note (QA-R2): with the shipped caps the weekly side of this gate cannot fire first: the start gate (DRV-83) already guarantees
// spent + per-run cap <= weekly, and the per-run side stops at the per-run cap. The criterion's own numbers (50 spent, then a call) are refused by
// the START gate (50 + 15 > 60, exit 1), not mid-run with a partial receipt. So the gate is proven here through the per-run side.
test("DRV-84 a call whose worst case (max_tokens times the output price) exceeds what the run may still spend is never sent: stop cost-cap, 0 requests, partial receipt", async () => {
  const r = aRig({ stagesOpts: { inPrice: 0, outPrice: 1000, maxTokens: 6000, spend: { weekly_usd: 60, per_run_usd: 1 } } }); // worst case 6000 x 1000 = 6.00
  const res = await r.run();
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, "cost-cap");
  assert.equal(r.transport.log.length, 0, "no request was made");
  const rc = r.receipt();
  assert.equal(rc.outcome, "partial");
  assert.equal(rc.stopped, true);
  assert.equal(readEntries(r.ledgerPath).length, 0, "nothing spent, nothing recorded");
});

test("DRV-84 the same worst case of 6.00 is sent when the run may spend it (40.00 spent, per-run 15): the run completes", async () => {
  const r = aRig({ entries: [spentEntry(40)], stagesOpts: { inPrice: 0, outPrice: 1000, maxTokens: 6000 } });
  const res = await r.run();
  assert.equal(res.outcome, "complete");
  assert.ok(r.transport.log.length >= 5);
});

test("DRV-84 the INPUT side of the worst case counts (request bytes over 3 times the input price): a 12 KB system prompt at 1000 per million is over a 1.00 cap; sent under a 15 cap", async () => {
  const dear = { inPrice: 1000, outPrice: 0, maxTokens: 100, systemPad: 12000 };
  const no = aRig({ stagesOpts: { ...dear, spend: { weekly_usd: 60, per_run_usd: 1 } } });
  const res = await no.run();
  assert.equal(res.stop_reason, "cost-cap");
  assert.equal(no.transport.log.length, 0, "refused before sending");
  const yes = aRig({ stagesOpts: { ...dear, spend: { weekly_usd: 60, per_run_usd: 15 } } });
  await yes.run();
  assert.ok(yes.transport.log.length >= 1, "control: under a 15 cap the first call is sent");
});

// ---------- DRV-85 integer micro-dollars ----------
test("DRV-85 three calls of 4000 micro-dollars each: every entry is 4000, the stored total is 12000, the receipt says 12000", async () => {
  const r = aRig({ scripts: cutAfter(3) });
  const res = await r.run();
  assert.equal(res.outcome, "no");
  const rows = r.entries();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((e) => e.cost_micro_usd), [4000, 4000, 4000]);
  assert.equal(sum(rows), 12000);
  assert.equal(r.receipt().spend.run_micro_usd, 12000);
  assert.ok(Number.isInteger(r.receipt().spend.run_micro_usd));
});

const cardOf = (microUsd, verified = true) => front.resultCard(
  { outcome: "complete", stopped: false, totals: { tokens: 500, rounds: 3 }, spend: { run_micro_usd: microUsd }, prices_verified: verified }, { gates: [] },
);
test("DRV-85 the card shows 12000 micro-dollars as 0.01 (rounded half-up once, at display), never 0.00 (the sum of three roundings of 0.004)", () => {
  assert.match(String(cardOf(12000).costLine), /0\.01/);
  assert.doesNotMatch(String(cardOf(12000).costLine), /0\.00/);
});
test("DRV-85 display rounding boundaries: 4999 shows 0.00, 5000 shows 0.01 (half-up), 1000000 shows 1.00, 0 shows 0.00", () => {
  assert.match(String(cardOf(4999).costLine), /0\.00/);
  assert.match(String(cardOf(5000).costLine), /0\.01/);
  assert.match(String(cardOf(1_000_000).costLine), /1\.00/);
  assert.match(String(cardOf(0).costLine), /0\.00/);
});
test("DRV-85 (SPEC 3.7) the card says the cost is estimated from unverified prices when prices_verified is false, and does not say it when true", () => {
  assert.match(String(cardOf(12000, false).costLine), /cost estimated from unverified prices/i);
  assert.doesNotMatch(String(cardOf(12000, true).costLine), /unverified/i);
});

test("DRV-85 each call is rounded UP to a whole micro-dollar and computed in integers: 100 in at 5.5 plus 50 out at 27.5 is exactly 1925; 1 token at 5.5 is 6 (5.5 rounded up)", async () => {
  const exact = aRig({ scripts: cutAfter(1, { prompt_tokens: 100, completion_tokens: 50 }), stagesOpts: { inPrice: 5.5, outPrice: 27.5 } });
  await exact.run();
  assert.equal(exact.entries()[0].cost_micro_usd, 1925);
  const up = aRig({ scripts: cutAfter(1, { prompt_tokens: 1, completion_tokens: 0 }), stagesOpts: { inPrice: 5.5, outPrice: 27.5 } });
  await up.run();
  assert.equal(up.entries()[0].cost_micro_usd, 6);
});

test("DRV-85 floating point must not leak into the ledger: 100 tokens at 0.07 per million is exactly 7 micro-dollars (0.07 x 100 is 7.000000000000001 in floating point)", async () => {
  const r = aRig({ scripts: cutAfter(1, { prompt_tokens: 100, completion_tokens: 0 }), stagesOpts: { inPrice: 0.07, outPrice: 0 } });
  await r.run();
  assert.equal(r.entries()[0].cost_micro_usd, 7);
});

// ---------- DRV-86 no usage, and the ledger must be trustworthy ----------
test("DRV-86 a reply with no usage figures ends the stage no-usage and the ledger is charged the call's worst case (max_tokens x output price), not 0", async () => {
  const r = aRig({ scripts: { "staff-pm": [{ content: "A reply with no usage.", usage: null }] }, stagesOpts: { inPrice: 0, outPrice: 2, maxTokens: 1000 } });
  const res = await r.run();
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, "no-usage");
  const rows = r.entries();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].cost_micro_usd, 2000, "1000 tokens x 2 per million = 2000 micro-dollars, the worst case");
});

test("DRV-86 with an input price too, the no-usage charge includes the request-size estimate (more than the output side alone)", async () => {
  const r = aRig({ scripts: { "staff-pm": [{ content: "No usage again.", usage: null }] }, stagesOpts: { inPrice: 1, outPrice: 2, maxTokens: 1000 } });
  await r.run();
  assert.ok(r.entries()[0].cost_micro_usd > 2300, `charged ${r.entries()[0].cost_micro_usd}`);
});

test("DRV-86 the ledger file is missing, a folder, not JSON, the wrong shape, from another week, in the future, a symlink, or holds a negative, fractional or non-number cost: exit 1, 0 requests, nothing written", async () => {
  const mk = () => aRig();
  const dir = mkdtempSync(join(tmpdir(), "ant-bad-ledger-"));
  const put = (name, text) => { const f = join(dir, name); writeFileSync(f, text); return f; };
  const good = ledgerFile("2026-W49", []);
  const link = join(dir, "link.json");
  symlinkSync(good, link);
  mkdirSync(join(dir, "folder.json"));
  const cases = {
    missing: join(dir, "nope.json"),
    "a folder": join(dir, "folder.json"),
    "not JSON": put("junk.json", "{not json"),
    "wrong shape": put("shape.json", "{}"),
    "entries not a list": put("e.json", JSON.stringify({ week: "2026-W49", entries: "x" })),
    "another week": ledgerFile("2026-W48", []),
    "a future week": ledgerFile("2026-W50", []),
    "a symlink": link,
    "negative cost": ledgerFile("2026-W49", [entry({ cost_micro_usd: -5000 })]),
    "fractional cost": ledgerFile("2026-W49", [entry({ cost_micro_usd: 10.5 })]),
    "cost a string": ledgerFile("2026-W49", [entry({ cost_micro_usd: "9" })]),
    "no week": put("noweek.json", JSON.stringify({ entries: [] })),
  };
  for (const [name, path] of Object.entries(cases)) {
    const r = mk();
    const before = snapshot(r.root);
    await rejects(r.run({ spendLedger: path }), 1, name);
    assert.equal(r.transport.log.length, 0, `${name}: 0 requests`);
    assert.deepEqual(snapshot(r.root), before, `${name}: nothing written`);
  }
  const noOption = mk();
  await rejects(noOption.run({ spendLedger: undefined }), 2, "the spend ledger option is required for a Messages stage");
  assert.equal(noOption.transport.log.length, 0);
});

test("DRV-86 a host-created empty file for the current week is accepted (a new week starts with no entries)", async () => {
  const r = aRig({ start: "2026-12-07T08:00:00.000Z", week: "2026-W50", entries: [] });
  assert.equal((await r.run()).outcome, "complete");
});

// ---------- DRV-87 the ledger survives a kill and stays clean ----------
test("DRV-87 every call is in the ledger file BEFORE the next call is made: at the third request the file already holds 2 rows (a kill after call 2 loses nothing)", async () => {
  let seen = null;
  let rig = null;
  const hooks = { before: (stage, n) => { if (stage === "staff-pm" && n === 2) seen = readEntries(rig.ledgerPath); } };
  rig = aRig({ scripts: cutAfter(3), hooks });
  await rig.run();
  assert.ok(seen, "the third request happened");
  assert.equal(seen.length, 2, "2 rows were durable before the third call");
});

test("DRV-87 the entries hold only numbers and names: no idea text, no key, no path; and the next run counts them", async () => {
  const one = aRig({ scripts: cutAfter(3), title: "Zebra Ledger Counter" });
  await one.run();
  const text = readFileSync(one.ledgerPath, "utf8");
  assert.ok(!text.includes(AKEY) && !text.includes("Zebra Ledger Counter") && !text.includes(one.root) && !text.includes(one.slug), "no key, idea text, path or slug");
  const allowed = new Set(["week", "run", "stage", "provider", "model", "protocol", "cost_micro_usd", "input_tokens", "output_tokens", "prices_as_of", "prices_verified", "interim_same_family_grader", "label"]);
  for (const e of readEntries(one.ledgerPath)) {
    assert.deepEqual(Object.keys(e).filter((k) => !allowed.has(k)), [], "no unexpected field");
    assert.equal(e.stage, "staff-pm");
    assert.equal(e.provider, "anthropic");
    assert.equal(e.protocol, "anthropic-messages");
    assert.equal(e.prices_verified, false);
    assert.equal(e.prices_as_of, "2026-12-04");
    assert.equal(e.input_tokens, 3000);
    assert.equal(e.output_tokens, 1000);
  }
  const two = aRig({ scripts: cutAfter(3), ledger: one.ledgerPath });
  await two.run();
  assert.equal(readEntries(one.ledgerPath).length, 6, "the second run appended to the same file");
  const after2 = two.receipt().spend;
  assert.ok(Math.abs(after2.week_usd_after - 0.024) <= 0.005, `week_usd_after ${after2.week_usd_after} counts both runs (24000 micro-dollars)`);
});

test("DRV-87 a ledger path inside ideas/SLUG or inside the sandbox tree is refused: exit 2, 0 requests", async () => {
  for (const where of ["idea", "root"]) {
    const r = aRig();
    const dir = where === "idea" ? join(r.root, "ideas", r.slug) : r.root;
    const f = join(dir, "2026-W49.json");
    writeFileSync(f, JSON.stringify({ week: "2026-W49", entries: [] }));
    await rejects(r.run({ spendLedger: f }), 2, where);
    assert.equal(r.transport.log.length, 0);
  }
});

test("DRV-87 CLI: --spend-ledger inside ideas/SLUG exits 2 with one line naming the option (not the unknown-flag usage text)", () => {
  const r = aRig();
  const f = join(r.root, "ideas", r.slug, "2026-W49.json");
  writeFileSync(f, JSON.stringify({ week: "2026-W49", entries: [] }));
  const res = cliRun(["run", r.slug, "--root", r.root, "--stages", r.stages, "--spend-ledger", f], { env: { PATH: process.env.PATH, [AKEY_ENV]: AKEY } });
  assert.equal(res.code, 2, res.err);
  assert.equal(res.err.trim().split("\n").length, 1);
  assert.doesNotMatch(res.err, /unknown flag/);
  assert.match(res.err, /spend-ledger/);
  assert.match(res.err, /inside|outside/i);
  assert.ok(!res.err.includes(AKEY));
  assert.ok(existsSync(dirname(f)));
});
