// M4.4 red tests (docs/product/SPEC-FRONT-DOOR-TOPBAR.md 3.2, 3.3; FDT-9, FDT-12, FDT-13 on screen).
// Written by qa-tdd before the build. New file, following timeline.test.mjs. The morningCard() model is tested elsewhere
// (tests/front-door-cards.test.mjs); these tests pin that the demo flow's result step is BUILT FROM it.
// Contract pinned here (spec is silent, see QA-R1): the runner's result() hands back the receipt carrying its `gates` list,
// the shape morningCard() reads, instead of a finished resultCard().
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { fakeRunner } from "../../../tools/mvp-front-door.mjs";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.\\w+$/.test(spec)) return next(spec + ".ts", ctx); throw e; }
}`));

const now = () => Date.UTC(2026, 11, 2, 9, 0, 0);
const FULL = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap.";
const gate = (name, status) => ({ name, status, detail: "demo" });
const GATES = (phone = "pending") => [gate("typecheck", "pass"), gate("tests", "pass"), gate("web-load", "pass"), gate("phone-proof", phone)];
const BASE = {
  idea: "demo", outcome: "complete", stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 2 }, elapsed_min: 5,
  dependencies_added: [{ name: "zod", reason: "validates the contract" }, { name: "left-pad" }], outcome_reason: "demo",
  stages: { "staff-pm": { state: "done", model: "opus" }, build: { state: "done", model: "sonnet" } },
  gates: GATES(),
};
const SHOT = (n, description) => ({ src: `shots/${n}.png`, description, theme: n % 2 ? "light" : "dark" });
const msg = (i, text) => ({ id: String(i), role: "user", parts: [{ type: "text", text }], status: "done", at: 0 });
async function collect(gen) { const out = []; for await (const e of gen) out.push(e); return out; }

async function run(receipt) {
  const { createFrontDoorAdapter } = await import("../src/front-door.adapter.ts");
  const runner = fakeRunner({ script: ["queued", "specifying", "building", "checking", "done"], card: receipt });
  const adapter = createFrontDoorAdapter({ runner, sender: "demo", allowedSenders: ["demo"], now, sleep: async () => undefined });
  const signal = new AbortController().signal;
  await collect(adapter.stream({ messages: [msg(1, FULL)], signal }));
  return collect(adapter.stream({ messages: [msg(1, FULL), msg(2, "Run it now")], signal }));
}
// What the screen ends up showing: one entry per card id (component-update replaces), in order.
function shown(events) {
  const out = [];
  for (const e of events.filter((x) => x.type === "component" || x.type === "component-update")) {
    const at = e.id === undefined ? -1 : out.findLastIndex((s) => s.id === e.id);
    if (e.type === "component-update" && at >= 0) out[at] = { id: e.id, kind: e.kind, payload: e.payload };
    else out.push({ id: e.id, kind: e.kind, payload: e.payload });
  }
  return out;
}
// The result step: every part after the one timeline card, as one text (cards in order) plus the last choice labels.
function result(events) {
  const parts = shown(events);
  const t = parts.findIndex((p) => p.kind === "InfoCard" && p.payload.title === "Run timeline");
  assert.ok(t >= 0, "the run still shows its timeline card");
  const after = parts.slice(t + 1);
  const infos = after.filter((p) => p.kind === "InfoCard");
  const choices = after.filter((p) => p.kind === "ChoiceButtons").flatMap((p) => p.payload.choices.map((c) => c.label));
  const text = infos.map((p) => `${p.payload.title}\n${p.payload.body}`).join("\n");
  return { infos, choices, text };
}
const model = async (receipt) => (await import("../src/cards.ts")).morningCard(receipt, "Claude");
const at = (text, needle) => { const i = text.indexOf(needle); assert.ok(i >= 0, `"${needle}" is on screen:\n${text}`); return i; };

test("FDT-9 FDT-13 the result headline is morningCard()'s headline and the first result card", async () => {
  const m = await model(BASE);
  const r = result(await run(BASE));
  assert.ok(r.infos.length >= 1, "a result card follows the timeline");
  assert.equal(r.infos[0].payload.title, m.headline);
});

test("FDT-9 the receipt is on screen after the headline: time, rounds, tokens, gates, dependencies with reasons", async () => {
  const m = await model(BASE);
  const r = result(await run(BASE));
  const order = [m.headline, m.receipt.timeLine, m.receipt.roundsLine, m.receipt.tokensLine, ...m.receipt.gates].map((s) => at(r.text, s));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "headline, time, rounds, tokens, then gates, in that order");
  assert.equal(m.receipt.tokensLine, "tokens: not measured", "fixture has tokens 0");
  assert.match(r.text, /2 rounds/);
  assert.ok(m.receipt.dependencies.length === 2);
  for (const d of m.receipt.dependencies) { at(r.text, d.name); at(r.text, d.reason); }
  assert.match(r.text, /reason not given/, "a dependency with no reason says so, never blank");
});

test("FDT-9 the runner line reads 'Run by: <model from the ledger>' and comes after the receipt", async () => {
  const m = await model(BASE);
  assert.equal(m.runLine, "Run by: opus, sonnet");
  const r = result(await run(BASE));
  assert.ok(at(r.text, m.runLine) > at(r.text, m.receipt.tokensLine), "runner line after the receipt");
});

test("FDT-9 a receipt with no model in the ledger says 'Run by: model not recorded', never an invented model", async () => {
  const { stages, ...noModels } = BASE;
  const r = result(await run(noModels));
  at(r.text, "Run by: model not recorded");
  assert.doesNotMatch(r.text, /Run by: (opus|sonnet|haiku|Claude)/i);
});

test("FDT-9 the phone line shows until the phone-proof gate passes, then it reads passed and not pending", async () => {
  const pending = await run(BASE);
  at(result(pending).text, "Phone proof pending.");
  const m = await model({ ...BASE, gates: GATES("pass") });
  const pass = result(await run({ ...BASE, gates: GATES("pass") }));
  at(pass.text, m.phoneLine);
  assert.doesNotMatch(pass.text, /Phone proof pending/);
  // never over-claims: pending is the last line of the result text, after the runner line
  assert.ok(at(result(pending).text, "Phone proof pending.") > at(result(pending).text, "Run by:"), "phone line comes after the runner line");
});

test("FDT-12 four screenshots, one without a description: three show with their descriptions, the undescribed one does not", async () => {
  const shots = [SHOT(1, "Pantry list, light theme"), { src: "shots/undescribed.png", description: "", theme: "dark" }, SHOT(3, "Add item sheet, light theme"), SHOT(4, "Empty list, dark theme")];
  const m = await model({ ...BASE, screenshots: shots });
  assert.equal(m.shots.length, 3);
  const r = result(await run({ ...BASE, screenshots: shots }));
  for (const s of m.shots) at(r.text, s.description);
  assert.doesNotMatch(r.text, /undescribed/);
});

test("FDT-12 never more than 3 screenshots, even with 5 described ones", async () => {
  const shots = [1, 2, 3, 4, 5].map((n) => SHOT(n, `Screen number ${n} described`));
  const r = result(await run({ ...BASE, screenshots: shots }));
  assert.equal(shots.filter((s) => r.text.includes(s.description)).length, 3);
});

test("FDT-12 a receipt with no screenshots shows no screenshot section at all", async () => {
  const r = result(await run(BASE));
  assert.doesNotMatch(r.text, /screenshot/i);
});

test("FDT-13 the demo receipt has no app link: no 'Open the app' button, and Start over is present", async () => {
  assert.equal(BASE.app_link, undefined);
  const r = result(await run(BASE));
  assert.ok(r.choices.includes("Start over"), `Start over is a button, got [${r.choices.join(", ")}]`);
  assert.ok(!r.choices.includes("Open the app"), "no dead-end Open the app button");
});

test("FDT-13 a receipt that carries an app_link shows 'Open the app' and Start over", async () => {
  const r = result(await run({ ...BASE, app_link: "https://example.com/pantry" }));
  assert.ok(r.choices.includes("Open the app"), `got [${r.choices.join(", ")}]`);
  assert.ok(r.choices.includes("Start over"));
});

test("FDT-13 a stopped receipt still shows its headline and Start over", async () => {
  const stopped = { ...BASE, outcome: "partial", stopped: true, stop_reason: "plan-limit", outcome_reason: "the run was stopped: plan-limit" };
  const m = await model(stopped);
  const r = result(await run(stopped));
  assert.equal(r.infos[0].payload.title, m.headline);
  assert.ok(r.choices.includes("Start over"), `got [${r.choices.join(", ")}]`);
});
