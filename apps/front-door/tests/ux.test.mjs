// UX-R1, UX-R3, UX-R7 red tests (ux-reviewer findings on apps/front-door). Written by qa-tdd before the fix.
// New file: the 36 flow tests are untouched. The adapter takes an optional `sleep(ms)`; tests inject a 0 ms one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { fakeRunner, resultCard } from "../../../tools/mvp-front-door.mjs";

// The adapter imports "./flow" without an extension (the bundler resolves it); Node needs a hint. Test-only resolver, no src edit.
register("data:text/javascript," + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.\\w+$/.test(spec)) return next(spec + ".ts", ctx); throw e; }
}`));

const now = () => Date.UTC(2026, 11, 1, 9, 0, 0);
const FULL = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap.";
const SCRIPT = ["queued", "specifying", "building", "checking", "done"];
const RECEIPT = { idea: "demo", outcome: "complete", stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 5 }, elapsed_min: 5, dependencies_added: [], outcome_reason: "demo" };
const GATES = { gates: ["typecheck", "tests", "web-load"].map((name) => ({ name, status: "pass", detail: "demo" })).concat([{ name: "phone-proof", status: "pending", detail: "" }]) };
const CARD = resultCard(RECEIPT, GATES);
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const options = (extra = {}) => ({ runner: fakeRunner({ script: SCRIPT, card: CARD }), sender: "demo", allowedSenders: ["demo"], now, ...extra });
const msg = (i, text) => ({ id: String(i), role: "user", parts: [{ type: "text", text }], status: "done", at: 0 });

async function collect(gen) { const out = []; for await (const e of gen) out.push(e); return out; }
async function runThrough(extra = {}) {
  const { createFrontDoorAdapter } = await import("../src/front-door.adapter.ts");
  const adapter = createFrontDoorAdapter(options(extra));
  const signal = new AbortController().signal;
  await collect(adapter.stream({ messages: [msg(1, FULL)], signal }));
  return collect(adapter.stream({ messages: [msg(1, FULL), msg(2, "Run it now")], signal }));
}
const infoCards = (events) => events.filter((e) => e.type === "component" && e.kind === "InfoCard").map((e) => e.payload);

// ---- UX-R1 ----
test("UX-R1 App.tsx has no Banner and the title is 'Front door · demo'", () => {
  const app = read("../src/App.tsx");
  assert.doesNotMatch(app, /\bBanner\b/);
  assert.match(app, /title=["'{]+\s*["'`]?Front door · demo/);
});

test("UX-R1 the first card lines include the demo words and the keys warning", async () => {
  const { createFlow } = await import("../src/flow.ts");
  const first = createFlow(options()).start().cards[0];
  assert.ok(first.lines.includes("Demo: this runs a pretend pipeline."), first.lines.join(" | "));
  assert.ok(first.lines.includes("Please do not paste keys or passwords."), first.lines.join(" | "));
});

test("UX-R1 the opening chat message shows the demo line to the person", async () => {
  const { openingMessage } = await import("../src/front-door.adapter.ts");
  const part = openingMessage(options(), "opening").parts[0];
  assert.match(JSON.stringify(part.payload), /Demo: this runs a pretend pipeline\./);
});

// ---- UX-R3 ----
// M4.3 (spec 3.1, FDT-11) REPLACES the old UX-R3 behaviour of one 'Working on it' card per polled state: a run now shows ONE
// 'Run timeline' card (the chat port cannot update a part, so it is shown once, with the last known state).
test("UX-R3 (replaced by spec 3.1 / FDT-11) no 'Working on it' cards: one 'Run timeline' card, before the result card", async () => {
  const events = await runThrough({ sleep: async () => undefined });
  const cards = infoCards(events);
  assert.equal(cards.filter((c) => c.title === "Working on it").length, 0, cards.map((c) => c.title).join(" | "));
  assert.equal(cards.filter((c) => c.title === "Run timeline").length, 1, cards.map((c) => c.title).join(" | "));
  const resultAt = cards.findIndex((c) => /^Built\./.test(c.title));
  assert.ok(resultAt > cards.findIndex((c) => c.title === "Run timeline"), `timeline card must come before the result card: ${cards.map((c) => c.title).join(" | ")}`);
  assert.equal(events.at(-1).type, "done");
});

test("UX-R3 (replaced by spec 3.1 / FDT-11) a repeated polled state adds neither a card nor a row", async () => {
  const runner = fakeRunner({ script: ["queued", "queued", "specifying", "building", "building", "checking", "done"], card: CARD });
  const cards = infoCards(await runThrough({ runner, sleep: async () => undefined }));
  assert.equal(cards.filter((c) => c.title === "Working on it").length, 0);
  const timelines = cards.filter((c) => c.title === "Run timeline");
  assert.equal(timelines.length, 1);
  for (const l of ["Queued", "Specifying", "Building", "Checking", "Done"]) assert.equal(timelines[0].body.split("\n").filter((x) => x.startsWith(l)).length, 1, `${l} once\n${timelines[0].body}`);
});

test("UX-R3 the adapter pauses between polls through the injected sleep(ms), and a 0 ms clock keeps the test instant", async () => {
  const waits = [];
  const t0 = Date.now();
  await runThrough({ sleep: async (ms) => { waits.push(ms); } });
  assert.ok(waits.length >= 4, `expected a pause between the 5 polls, got ${waits.length}`);
  assert.ok(waits.every((ms) => Number.isFinite(ms) && ms >= 0 && ms <= 350), `a pause between polls may not exceed 350 ms: ${waits.join(",")}`);
  assert.ok(Date.now() - t0 < 2000, "a 0 ms sleep must not wait");
});

test("UX-R3 with no sleep given the adapter still works, with a short default pause", async () => {
  const t0 = Date.now();
  const events = await runThrough();
  assert.equal(events.at(-1).type, "done");
  assert.ok(Date.now() - t0 < 5000, "the default pause must be short");
});

// ---- UX-R7 ----
async function resultOf() {
  const { createFlow } = await import("../src/flow.ts");
  const f = createFlow(options());
  const tapOn = (s, label) => f.step(s, { type: "tap", label });
  let s = await f.step(f.start(), { type: "send", text: FULL });
  s = await tapOn(await tapOn(s, "Looks right"), "Run it now");
  return { s: await f.settle(s, { maxPolls: 30 }) };
}

test("UX-R7 the result card says 'Phone proof pending.' exactly once and has no phone-proof gate line", async () => {
  const { s } = await resultOf();
  const lines = s.cards.at(-1).lines;
  assert.equal(s.cards.at(-1).step, "result");
  assert.equal(lines.filter((l) => l === "Phone proof pending.").length, 1, lines.join(" | "));
  assert.ok(!lines.some((l) => /phone-proof/.test(l)), lines.join(" | "));
});

test("UX-R7 passing gates read 'Checked and passed: typecheck, tests, web-load.' with no per-gate 'pass x' lines", async () => {
  const { s } = await resultOf();
  const lines = s.cards.at(-1).lines;
  assert.ok(lines.includes("Checked and passed: typecheck, tests, web-load."), lines.join(" | "));
  assert.ok(!lines.some((l) => /^(pass|fail|pending)\s/.test(l)), lines.join(" | "));
});

test("UX-R7 in the chat the result body shows the phone line once", async () => {
  const body = infoCards(await runThrough({ sleep: async () => undefined })).find((c) => /^Built\./.test(c.title)).body;
  assert.equal(body.split("\n").filter((l) => l === "Phone proof pending.").length, 1, body);
  assert.match(body, /Checked and passed: typecheck, tests, web-load\./);
});

// ---- no 'Note' title prefix anywhere in flow output (regression guard; already true, must stay true) ----
test("UX-R3/R7 no card text starts with 'Note' across the whole flow", async () => {
  const { s } = await resultOf();
  for (const c of s.cards) assert.doesNotMatch(c.text, /^\s*Note\b/i, `${c.step}: ${c.text}`);
  for (const c of infoCards(await runThrough({ sleep: async () => undefined }))) assert.doesNotMatch(c.title, /^\s*Note\b/i, c.title);
});
