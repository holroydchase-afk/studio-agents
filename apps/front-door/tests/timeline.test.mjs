// M4.3 red tests (docs/product/SPEC-FRONT-DOOR-TOPBAR.md 3.1, 3.3, 3.5; FDT-11 and the adapter side of FDT-6/FDT-7).
// Written by qa-tdd before the build. New file; ux.test.mjs and the card model tests are untouched.
//
// SUPERSEDED for the live card by the tests at the end of this file (Building Blocks 4a6dfc2 has component-update). The helper below folds updates.
// What the Building Blocks chat port could do (v0.2.1, src/chat/types.ts and controller.ts): a ChatEvent is text-delta,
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
// Live card (Building Blocks 4a6dfc2): the card is emitted once with an id, then component-update events with the same id replace it.
// info() folds updates into the card they replace, so it returns what the screen ends up showing: one card per id.
const isInfo = (e) => (e.type === "component" || e.type === "component-update") && e.kind === "InfoCard";
function info(events) {
  const shown = [];
  for (const e of events.filter(isInfo)) {
    const at = e.id === undefined ? -1 : shown.findLastIndex((s) => s.id === e.id);
    if (e.type === "component-update" && at >= 0) shown[at] = { id: e.id, payload: e.payload };
    else shown.push({ id: e.id, payload: e.payload });
  }
  return shown.map((s) => s.payload);
}
const timelines = (events) => info(events).filter((c) => c.title === TITLE);
const timelineEvents = (events) => events.filter((e) => isInfo(e) && e.payload.title === TITLE);
const statusWords = (body) => LABELS.map((l) => { const t = (body.split("\n").find((x) => x.startsWith(l)) ?? "").slice(l.length); return /Done/.test(t) ? "Done" : /Stopped here/.test(t) ? "Stopped" : /Working/.test(t) ? "Working" : /Waiting/.test(t) ? "Waiting" : "?"; });
const rowLine = (body, label) => body.split("\n").find((l) => l.startsWith(label));
const COLLAPSED = "All 5 steps done"; // UX-R1: a finished run's timeline is this one line
const isCollapsed = (body) => body.trim() === COLLAPSED;
const rowBodies = (events) => timelineEvents(events).map((e) => e.payload.body).filter((b) => !isCollapsed(b));
const resultInfo = (events) => info(events).find((c) => /^Built\./.test(c.title) || (c.title !== TITLE && c.tone === "warning"));
const doneRun = (script = ["queued", "specifying", "building", "checking", "done"]) => {
  const rec = recording(fakeRunner({ script, card: CARD }));
  return { rec, run: () => runWith(rec) };
};

test("FDT-11 a run that polls 5 states shows ONE timeline card, never one card per state", async () => {
  const events = await runWith(doneRun().rec);
  assert.equal(timelines(events).length, 1, `titles: ${info(events).map((c) => c.title).join(" | ")}`);
  assert.equal(info(events).filter((c) => c.title === "Working on it").length, 0, "the per-state 'Working on it' cards are replaced by the one timeline card");
});

test("FDT-11 a repeated state does not add a card or a row (non-final states keep five rows; the final body is the collapsed line)", async () => {
  const events = await runWith(doneRun(["queued", "queued", "specifying", "building", "building", "checking", "done"]).rec);
  const [card, ...rest] = timelines(events);
  assert.ok(card && rest.length === 0, "one timeline card");
  // Only the first timeline event appends a card; every later one is an update of that same id.
  assert.equal(timelineEvents(events).filter((e) => e.type === "component").length, 1, "exactly one timeline component is appended");
  // Every NON-final body (the repeats included) is exactly the five rows, never a sixth row or a duplicated one.
  const live = rowBodies(events);
  assert.ok(live.length >= 3, `the timeline shows rows on several non-final states (saw ${live.length})`);
  for (const body of live) {
    const rows = body.split("\n").filter((l) => LABELS.some((x) => l.startsWith(x)));
    assert.equal(rows.length, 5, body);
    assert.deepEqual(rows.map((l) => LABELS.find((x) => l.startsWith(x))), LABELS, `one row per label, in order: ${body}`);
  }
  // UX-R1: once every row is done the body collapses to one line.
  assert.equal(card.body.trim(), COLLAPSED, "the final timeline body is the collapsed line");
});

test("FDT-11 the five rows appear in order Queued, Specifying, Building, Checking, Done while the run is going", async () => {
  const events = await runWith(doneRun().rec);
  const bodies = rowBodies(events);
  assert.ok(bodies.length >= 2, "the timeline shows rows before it collapses");
  for (const body of bodies) {
    const at = LABELS.map((l) => body.split("\n").findIndex((x) => x.startsWith(l)));
    assert.ok(at.every((i) => i >= 0), `every row has a line: ${JSON.stringify(at)}\n${body}`);
    assert.deepEqual([...at].sort((a, b) => a - b), at, "rows are in order");
  }
});

test("UX-R1 on a finished run the timeline collapses to ONE line 'All 5 steps done': no rows, no Left out, no I assumed", async () => {
  // Replaces 'on a finished run every row says Done': the old five Done rows cost the fold on a 360x640 screen.
  const events = await runWith(doneRun().rec);
  const [card, ...rest] = timelines(events);
  assert.ok(card && rest.length === 0, "still one timeline card");
  assert.equal(card.body.trim(), COLLAPSED);
  assert.equal(card.body.split("\n").filter((l) => l.trim()).length, 1);
  assert.doesNotMatch(card.body, /Waiting|Working|Stopped here|Left out|I assumed|Queued|Specifying/);
  const last = timelineEvents(events).at(-1);
  assert.equal(last.type, "component-update", "the collapse is an update of the same card, not a second card");
});

test("UX-R3 a repeated polled state adds neither a card nor a row, and no row line stutters like 'Done: Done'", async () => {
  const events = await runWith(doneRun(["queued", "queued", "specifying", "building", "building", "checking", "done"]).rec);
  assert.equal(timelines(events).length, 1, "one timeline card");
  for (const body of rowBodies(events)) {
    assert.equal(body.split("\n").filter((l) => LABELS.some((x) => l.startsWith(x))).length, 5, body);
    assert.ok(!body.split("\n").some((l) => /^(\w+):? [-:]? ?\1\b/.test(l)), `a row repeats its own word: ${body}`);
    assert.doesNotMatch(body, /Done: Done/);
  }
});

test("UX-R3 while running each row reads its label and then the status word (Waiting, Working or Done), never 'Done: Done'", async () => {
  const bodies = rowBodies(await runWith(doneRun().rec));
  assert.ok(bodies.some((b) => /Working/.test(b)), "some update shows a Working row");
  for (const body of bodies) {
    for (const l of LABELS) {
      const line = rowLine(body, l);
      assert.ok(line, `${l} row`);
      assert.match(line.slice(l.length), /\b(Waiting|Working|Done|Stopped here)\b/, `status word on "${line}"`);
    }
    assert.doesNotMatch(body, /Done: Done/);
  }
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

test("UX-R1 (replaces FDT-6 'the timeline shows Left out') Left out is on the RESULT card, built from timelineCard().leftOut, and not on the timeline", async () => {
  const { timelineCard } = await import("../src/cards.ts");
  const d = doneRun();
  const events = await d.run();
  const [card] = timelines(events);
  assert.ok(card, "a timeline card");
  assert.doesNotMatch(card.body, /Left out/);
  const expected = timelineCard({ stages: Object.fromEntries(["staff-pm", "tests-pre", "build", "verify", "pr"].map((s) => [s, { state: "done", duration_min: null }])), stopped: false }, d.rec.sent.at(-1));
  assert.ok(expected.leftOut.length > 0 && !expected.leftOut.includes("Nothing left out."), "the fixture idea leaves something out");
  const result = resultInfo(events);
  assert.ok(result, `a result card: ${info(events).map((c) => c.title).join(" | ")}`);
  assert.match(result.body, /^Left out:/m);
  for (const line of expected.leftOut) assert.ok(result.body.includes(line), `missing Left out line "${line}"\n${result.body}`);
});

test("FDT-6 a finished run has no Why it stopped line", async () => {
  const [card] = timelines(await runWith(doneRun().rec));
  assert.ok(card, "a timeline card");
  assert.doesNotMatch(card.body, /Why it stopped|Stopped here/);
});

test("FDT-5 a run stopped by the plan limit shows Stopped here once and Why it stopped with the plan-limit words; UX-R1 moves Left out to the result card", async () => {
  const events = await runWith(stoppingRunner());
  const [card] = timelines(events);
  assert.ok(card, "a timeline card");
  assert.equal(card.body.split("Stopped here").length - 1, 1, card.body);
  assert.match(card.body, /Why it stopped/);
  assert.ok(card.body.includes(PLAN), card.body);
  assert.doesNotMatch(card.body, /Left out|I assumed/, "UX-R1: Left out and I assumed are not on the timeline");
  const result = info(events).filter((c) => c.title !== TITLE).at(-1);
  assert.match(result?.body ?? "", /Left out/, "a stopped run's result card still says what was left out");
  assert.match(rowLine(card.body, "Queued") ?? "", /Done/);
});

test("UX-R1 a stopped run does NOT collapse: its rows stay so Stopped here has a place", async () => {
  const [card] = timelines(await runWith(stoppingRunner()));
  assert.ok(card && !isCollapsed(card.body));
  for (const l of LABELS) assert.ok(rowLine(card.body, l), `${l} row stays`);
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

// ---- Live timeline card (FDT-11 live; Building Blocks 4a6dfc2 component-update) ----

test("FDT-11 live: the first timeline event is a component with an id, every later one is a component-update with the same id", async () => {
  const evs = timelineEvents(await runWith(doneRun().rec));
  assert.ok(evs.length >= 2, `events: ${evs.length}`);
  assert.equal(evs[0].type, "component");
  assert.ok(typeof evs[0].id === "string" && evs[0].id.length > 0, "the first card has an id");
  for (const e of evs.slice(1)) { assert.equal(e.type, "component-update"); assert.equal(e.id, evs[0].id); }
});

test("FDT-11 live: exactly one component event carries that id, and no second timeline component is appended", async () => {
  const events = await runWith(doneRun().rec);
  const [first] = timelineEvents(events);
  assert.equal(events.filter((e) => e.type === "component" && e.id === first.id).length, 1);
  assert.equal(events.filter((e) => e.type === "component" && e.kind === "InfoCard" && e.payload.title === TITLE).length, 1);
});

test("FDT-11 live: the card starts all Waiting, then rows move Waiting, Working, Done in order over the polled states", async () => {
  const evs = timelineEvents(await runWith(doneRun().rec));
  const seq = evs.map((e) => statusWords(e.payload.body));
  assert.deepEqual(seq[0], ["Waiting", "Waiting", "Waiting", "Waiting", "Waiting"], `first: ${seq[0]}`);
  // UX-R1 replaces 'the last update shows five Done rows': the last update is the one-line collapse.
  assert.equal(evs.at(-1).payload.body.trim(), COLLAPSED);
  assert.ok(seq.some((w) => w.includes("Working")), "some update shows a Working row");
});

test("FDT-11 live: no update steps backwards (row rank never drops) and Done is shown only after Checking was Working", async () => {
  const evs = timelineEvents(await runWith(doneRun().rec));
  const rank = { "?": -1, Waiting: 0, Working: 1, Done: 2, Stopped: 2 };
  const collapsedAt = evs.findIndex((e) => isCollapsed(e.payload.body));
  assert.equal(collapsedAt, evs.length - 1, "the collapse is the last update, and the only one");
  const seq = evs.filter((e) => !isCollapsed(e.payload.body)).map((e) => statusWords(e.payload.body));
  for (let i = 1; i < seq.length; i++) seq[i].forEach((w, r) => assert.ok(rank[w] >= rank[seq[i - 1][r]], `row ${r} went ${seq[i - 1][r]} -> ${w}`));
  // UX-R1: the Done row is never shown as its own Done row any more; the collapse comes only after Checking was Working.
  assert.ok(seq.some((w) => w[3] === "Working"), "Checking was shown as Working before the collapse");
  assert.ok(seq.every((w) => w[4] !== "Done"), "no update shows the Done row as Done before the collapse");
  for (const w of seq) { const d = w.findIndex((x) => x !== "Done"); assert.ok(d < 0 || w.slice(d).every((x) => x !== "Done"), `Done after a non-Done row: ${w}`); }
});

test("FDT-11 live: a stopped run ends on one update with Stopped here and Why it stopped, same id, still one card", async () => {
  const events = await runWith(stoppingRunner());
  const evs = timelineEvents(events);
  assert.equal(new Set(evs.map((e) => e.id)).size, 1);
  assert.equal(events.filter((e) => e.type === "component" && e.payload?.title === TITLE).length, 1);
  const last = evs.at(-1).payload;
  assert.match(last.body, /Stopped here/);
  assert.ok(last.body.includes(PLAN));
  assert.equal(last.tone, "warning");
  assert.doesNotMatch(evs[0].payload.body, /Stopped here|Why it stopped/);
});

test("FDT-11 live: the stream ends with done and the result card follows the timeline", async () => {
  const events = await runWith(doneRun().rec);
  assert.equal(events.at(-1).type, "done");
  const lastTimeline = events.findLastIndex((e) => isInfo(e) && e.payload.title === TITLE);
  assert.ok(events.findIndex((e, i) => i > lastTimeline && isInfo(e) && /^Built\./.test(e.payload.title)) > lastTimeline);
});
