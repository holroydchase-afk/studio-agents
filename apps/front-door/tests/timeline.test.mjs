// M4.3 red tests (docs/product/SPEC-FRONT-DOOR-TOPBAR.md 3.1, 3.3, 3.5; FDT-11 and the adapter side of FDT-6/FDT-7).
// Written by qa-tdd before the build. New file; ux.test.mjs and the card model tests are untouched.
//
// What the Building Blocks chat port can do (v0.2.1, src/chat/types.ts and controller.ts): a ChatEvent is text-delta,
// component, done or error. A component event APPENDS a part to the one assistant message; no event updates or replaces a
// part, and a component has no id. So "updated in place" (spec 3.1, FDT-11) cannot be met live on this pin (QA-R1).
// The nearest honest behaviour, pinned here: ONE timeline card per run, shown once, carrying the run's last known state, built
// from timelineCard() and shown as the registry's built-in InfoCard titled "Run timeline" (no new component kit, spec section 1).
// The old per-state "Working on it" cards are gone. Row lines start with the row label and contain the status word.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { fakeRunner, resultCard } from "../../../tools/mvp-front-door.mjs";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.\\w+$/.test(spec)) return next(spec + ".ts", ctx); throw e; }
}`));

const now = () => Date.UTC(2026, 11, 1, 9, 0, 0);
const FULL = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap.";
const LABELS = ["Queued", "Specifying", "Building", "Checking", "Done"];
const PLAN = "The plan's usage limit was reached. It will resume when the plan allows.";
const TITLE = "Run timeline";
const RECEIPT = { idea: "demo", outcome: "complete", stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 5 }, elapsed_min: 5, dependencies_added: [], outcome_reason: "demo" };
const GATES = { gates: ["typecheck", "tests", "web-load"].map((name) => ({ name, status: "pass", detail: "demo" })).concat([{ name: "phone-proof", status: "pending", detail: "" }]) };
const CARD = resultCard(RECEIPT, GATES);
const STOP_CARD = resultCard({ ...RECEIPT, outcome: "partial", stopped: true, stop_reason: "plan-limit" }, GATES);
const msg = (i, text) => ({ id: String(i), role: "user", parts: [{ type: "text", text }], status: "done", at: 0 });
async function collect(gen) { const out = []; for await (const e of gen) out.push(e); return out; }

// Records the idea file the front door sent, so the expected Left out lines come from the same text.
function recording(runner) {
  const sent = [];
  return { sent, submit: (t) => { sent.push(t); return runner.submit(t); }, status: (id) => runner.status(id), result: (id) => runner.result(id) };
}
// A run that stops: queued, specifying, building, then the plan limit.
function stoppingRunner(states = ["queued", "specifying", "building"]) {
  let n = 0;
  return {
    submit: () => ({ id: "stop-1" }),
    status: () => { const s = states[Math.min(n, states.length)]; n++; return s === undefined ? { state: "partial", reason: "plan-limit" } : { state: s }; },
    result: () => STOP_CARD,
  };
}
async function runWith(runner) {
  const { createFrontDoorAdapter } = await import("../src/front-door.adapter.ts");
  const adapter = createFrontDoorAdapter({ runner, sender: "demo", allowedSenders: ["demo"], now, sleep: async () => undefined });
  const signal = new AbortController().signal;
  await collect(adapter.stream({ messages: [msg(1, FULL)], signal }));
  return collect(adapter.stream({ messages: [msg(1, FULL), msg(2, "Run it now")], signal }));
}
const info = (events) => events.filter((e) => e.type === "component" && e.kind === "InfoCard").map((e) => e.payload);
const timelines = (events) => info(events).filter((c) => c.title === TITLE);
const rowLine = (body, label) => body.split("\n").find((l) => l.startsWith(label));
const doneRun = (script = ["queued", "specifying", "building", "checking", "done"]) => {
  const rec = recording(fakeRunner({ script, card: CARD }));
  return { rec, run: () => runWith(rec) };
};

test("FDT-11 a run that polls 5 states shows ONE timeline card, never one card per state", async () => {
  const events = await runWith(doneRun().rec);
  assert.equal(timelines(events).length, 1, `titles: ${info(events).map((c) => c.title).join(" | ")}`);
  assert.equal(info(events).filter((c) => c.title === "Working on it").length, 0, "the per-state 'Working on it' cards are replaced by the one timeline card");
});

test("FDT-11 a repeated state does not add a card or a row", async () => {
  const events = await runWith(doneRun(["queued", "queued", "specifying", "building", "building", "checking", "done"]).rec);
  const [card, ...rest] = timelines(events);
  assert.ok(card && rest.length === 0, "one timeline card");
  assert.equal(card.body.split("\n").filter((l) => LABELS.some((x) => l.startsWith(x))).length, 5, card.body);
});

test("FDT-11 the five rows appear in order Queued, Specifying, Building, Checking, Done", async () => {
  const [card] = timelines(await runWith(doneRun().rec));
  assert.ok(card, "a timeline card");
  const at = LABELS.map((l) => card.body.split("\n").findIndex((x) => x.startsWith(l)));
  assert.ok(at.every((i) => i >= 0), `every row has a line: ${JSON.stringify(at)}\n${card.body}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, "rows are in order");
});

test("FDT-11 on a finished run every row says Done, and the Done row comes only after the Checking row", async () => {
  const [card] = timelines(await runWith(doneRun().rec));
  assert.ok(card, "a timeline card");
  for (const l of LABELS) assert.match(rowLine(card.body, l) ?? "", /Done/, `${l}: ${rowLine(card.body, l)}`);
  assert.ok(card.body.indexOf("Checking") < card.body.lastIndexOf("Done"), "Checking is listed before the Done row");
  assert.doesNotMatch(card.body, /Waiting|Working|Stopped here/);
});

test("FDT-11 rows never step backwards: on a stopped run no row is Done after a row that is not Done", async () => {
  const [card] = timelines(await runWith(stoppingRunner()));
  assert.ok(card, "a timeline card");
  // Read the status word AFTER the row label: the Done row's label is itself the word Done.
  const statusOf = (l) => (rowLine(card.body, l) ?? "").slice(l.length);
  const words = LABELS.map((l) => (/Done/.test(statusOf(l)) ? "Done" : /Stopped here/.test(statusOf(l)) ? "Stopped" : /Waiting/.test(statusOf(l)) ? "Waiting" : "?"));
  assert.ok(!words.includes("?"), `every row has a status word: ${words.join(",")}\n${card.body}`);
  const firstNotDone = words.findIndex((w) => w !== "Done");
  assert.ok(words.slice(firstNotDone).every((w) => w !== "Done"), `Done after a non-Done row: ${words.join(",")}`);
  assert.equal(words.filter((w) => w === "Stopped").length, 1, "exactly one row says Stopped here");
});

test("FDT-11 the timeline card comes before the result card and the stream still ends with done", async () => {
  const events = await runWith(doneRun().rec);
  const titles = info(events).map((c) => c.title);
  assert.ok(titles.indexOf(TITLE) >= 0 && titles.indexOf(TITLE) < titles.findIndex((t) => /^Built\./.test(t)), titles.join(" | "));
  assert.equal(events.at(-1).type, "done");
});

test("FDT-6 the timeline card shows what timelineCard() builds: the Left out lines of the idea file that was sent", async () => {
  const { timelineCard } = await import("../src/cards.ts");
  const d = doneRun();
  const [card] = timelines(await d.run());
  assert.ok(card, "a timeline card");
  const expected = timelineCard({ stages: Object.fromEntries(["staff-pm", "tests-pre", "build", "verify", "pr"].map((s) => [s, { state: "done", duration_min: null }])), stopped: false }, d.rec.sent.at(-1));
  assert.ok(expected.leftOut.length > 0 && !expected.leftOut.includes("Nothing left out."), "the fixture idea leaves something out");
  assert.match(card.body, /Left out/);
  for (const line of expected.leftOut) assert.ok(card.body.includes(line), `missing Left out line "${line}"\n${card.body}`);
});

test("FDT-6 a finished run has no Why it stopped line", async () => {
  const [card] = timelines(await runWith(doneRun().rec));
  assert.ok(card, "a timeline card");
  assert.doesNotMatch(card.body, /Why it stopped|Stopped here/);
});

test("FDT-5 a run stopped by the plan limit shows Stopped here once, Why it stopped with the plan-limit words, and still Left out", async () => {
  const [card] = timelines(await runWith(stoppingRunner()));
  assert.ok(card, "a timeline card");
  assert.equal(card.body.split("Stopped here").length - 1, 1, card.body);
  assert.match(card.body, /Why it stopped/);
  assert.ok(card.body.includes(PLAN), card.body);
  assert.match(card.body, /Left out/);
  assert.match(rowLine(card.body, "Queued") ?? "", /Done/);
});

test("FDT-7 the card fits the InfoCard limits (title 80, body 600) with 5 Left out lines and a stop reason", async () => {
  const [card] = timelines(await runWith(stoppingRunner()));
  assert.ok(card, "a timeline card");
  assert.ok(card.title.length <= 80 && card.body.length <= 600, `body is ${card.body.length} chars`);
});

test("FDT-11 no status is carried by tone alone: the stopped card is a warning and says Stopped here in words", async () => {
  const [card] = timelines(await runWith(stoppingRunner()));
  assert.ok(card, "a timeline card");
  assert.equal(card.tone, "warning");
  assert.match(card.body, /Stopped here/);
});
