// FDG-1..5: coverage gaps in tools/mvp-front-door.mjs found in the Dec 7 audit (cost line, no free idea name, result with no receipt).
// Characterisation tests: the tool already behaves this way; they pin it. Run: node --test tests/mvp-front-door-gaps.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fd from "../tools/mvp-front-door.mjs";

const receipt = (extra = {}) => ({ outcome: "complete", totals: {}, stopped: false, ...extra });

test("FDG-1 costLine rounds whole micro-dollars half-up to the cent, once", () => {
  assert.equal(fd.resultCard(receipt({ spend: { run_micro_usd: 14999 } }), null).costLine, "cost: $0.01");
  assert.equal(fd.resultCard(receipt({ spend: { run_micro_usd: 15000 } }), null).costLine, "cost: $0.02");
  assert.equal(fd.resultCard(receipt({ spend: { run_micro_usd: 1234500000 } }), null).costLine, "cost: $1234.50");
  assert.equal(fd.resultCard(receipt({ spend: { run_micro_usd: 0 } }), null).costLine, "cost: $0.00");
});
test("FDG-2 costLine says when the prices were not verified, and is absent for a missing or bad amount", () => {
  assert.match(fd.resultCard(receipt({ spend: { run_micro_usd: 20000 }, prices_verified: false }), null).costLine, /\(cost estimated from unverified prices\)$/);
  assert.doesNotMatch(fd.resultCard(receipt({ spend: { run_micro_usd: 20000 }, prices_verified: true }), null).costLine, /unverified/);
  for (const spend of [undefined, {}, { run_micro_usd: -1 }, { run_micro_usd: 1.5 }, { run_micro_usd: "5" }, { run_micro_usd: NaN }]) {
    assert.equal("costLine" in fd.resultCard(receipt({ spend }), null), false, JSON.stringify(spend));
  }
});

const store = (files) => ({
  exists: async (p) => files.has(p),
  readFile: async (p) => files.get(p) ?? null,
  writeFile: async (p, t) => { files.set(p, t); },
});

test("FDG-3 submit gives up with a clear error when every name is taken (no overwrite)", async () => {
  const written = [];
  const io = { exists: async () => true, readFile: async () => null, writeFile: async (p) => { written.push(p); } };
  await assert.rejects(fd.githubQueueRunner({ io }).submit("# Taken Name\nUser: a\nA tiny app"), /could not find a free idea name/);
  assert.deepEqual(written, []);
});

test("FDG-4 result() with no receipt: a finished-complete run is null, a partial run is an honest partial card", async () => {
  const files = new Map([["ideas/x-app/README.md", "# x app"]]);
  const runner = fd.githubQueueRunner({ io: store(files) });
  files.set("ideas/x-app/INTAKE.json", JSON.stringify({ version: 1, status: "finished", outcome: "complete" }));
  assert.equal(await runner.result("x-app"), null);
  files.set("ideas/x-app/INTAKE.json", JSON.stringify({ version: 1, status: "finished", outcome: "partial" }));
  const card = await runner.result("x-app");
  assert.equal(card.outcome, "partial");
  assert.equal(card.timeLine, "time not measured");
  assert.deepEqual(card.notMeasured, ["tokens", "time"]);
  assert.equal(card.phoneLine, "Phone proof pending.");
});

test("FDG-5 result() is null while the run is not finished and for an unreadable status", async () => {
  const files = new Map([["ideas/y-app/README.md", "# y app"]]);
  const runner = fd.githubQueueRunner({ io: store(files) });
  assert.equal(await runner.result("y-app"), null);
  files.set("ideas/y-app/INTAKE.json", "{not json");
  assert.equal(await runner.result("y-app"), null);
});
