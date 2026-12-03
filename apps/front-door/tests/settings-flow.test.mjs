// M5.2 and M5.3 red tests for FDX-5, FDX-8, FDX-9, FDX-10, FDX-11, FDX-13 on the flow and the chat adapter
// (docs/product/SPEC-FRONT-DOOR-SETTINGS.md sections 4 and 5). Written by qa-tdd before the build.
//
// The API these tests pin (the engineer builds exactly this; ask qa-tdd before changing it):
//   createFlow({ ..., settings }) : an object (for example {} or { capabilities: ["expo"] }) turns the settings step on.
//       With `settings` absent, null or undefined the flow is exactly today's flow (FDX-13).
//   After the assumed card's "Run it now" the flow adds up to 3 cards, nothing is queued until the last tap or Use defaults:
//       card { step: "settings", kind: "ChoiceButtons", settingKey: "output" | "stack" | "hosting", primary: <buttons[0]>, buttons, text, lines }
//       output buttons:  Full app | Quick web prototype | Use defaults            (text or lines say "Prototype first, then full app: coming later")
//       stack buttons:   default first, then the other two, then Use defaults      (full app: Expo / React Native, Plain HTML, Next.js;
//                        prototype: Plain HTML, Expo / React Native, Next.js; a stack the runner cannot build is not a button and is named
//                        "<Label>: coming later" in the text or lines)
//       hosting buttons: Hosted by us | Use defaults                               (text or lines say "Rented box: coming later")
//     Use defaults on any card fills every setting not yet picked and runs. Use defaults is always the last button.
//   Plain HTML or Next.js for a full app adds the line "a web app, not a phone app" to the stack card or the card after it.
//   The submitted idea text ends with exactly:  "\n## Settings\nOutput: <label>\nStack: <label>\nHosting: <label>\n"
//       labels: Full app | Quick web prototype; Expo / React Native | Plain HTML | Next.js; Hosted by us.
//   Every card from running on carries the settingsLine somewhere in its text or lines (spec section 5).
//   Adapter partsOf(card): the Use defaults choice has variant "quiet"; no other settings choice does; at most 4 choices.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { fakeRunner, resultCard, restate, applyAnswers, toIdeaFile } from "../../../tools/mvp-front-door.mjs";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.\\w+$/.test(spec)) return next(spec + ".ts", ctx); throw e; }
}`));

const now = () => Date.UTC(2026, 11, 2, 9, 0, 0);
const SCRIPT = ["queued", "specifying", "building", "checking", "done"];
const RECEIPT = { idea: "demo", outcome: "complete", stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 5 }, elapsed_min: 5, dependencies_added: [], outcome_reason: "demo" };
const GATES = { gates: ["typecheck", "tests"].map((name) => ({ name, status: "pass", detail: "demo" })).concat([{ name: "phone-proof", status: "pending", detail: "" }]) };
const CARD = resultCard(RECEIPT, GATES);
const FULL = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap."; // 0 gaps
const BARE = "A pantry list for my wife."; // FDP-7: "A pantry list." is now the vague card; with a user it is 4 gaps, 3 asked
const RUN_NOW = "Run it now";
// FDX-UX-R3: the label says it runs; the hosting card has no such button (see settings-ux.test.mjs).
const USE_DEFAULTS = "Use defaults and run";
const LINE_FULL_EXPO = "Settings: Full app, Expo / React Native, hosted by us.";

function spy(inner) {
  const submits = [];
  return { submits, submit: (t) => { submits.push(t); return inner.submit(t); }, status: (id) => inner.status(id), result: (id) => inner.result(id) };
}
async function make(extra = {}, runner = spy(fakeRunner({ script: SCRIPT, card: CARD }))) {
  const { createFlow } = await import("../src/flow.ts");
  const flow = createFlow({ runner, sender: "demo", allowedSenders: ["demo"], now, ...extra });
  return { flow, runner };
}
const last = (s) => s.cards.at(-1);
const allText = (s) => s.cards.map((c) => [c.text, ...(c.lines ?? [])].join("\n")).join("\n");
const textOf = (c) => [c.text, ...(c.lines ?? [])].join("\n");
const tapper = (f) => { const t = { n: 0, go: (s, label, cardId) => { t.n++; return f.step(s, { type: "tap", label, ...(cardId ? { cardId } : {}) }); } }; return t; };
async function toRunNow(f, tp, idea) {
  let s = await f.step(f.start(), { type: "send", text: idea });
  s = await tp.go(s, "Looks right");
  while (last(s).step === "question") s = await tp.go(s, "Skip");
  return s;
}
const SET = { settings: {} };

// ---- FDX-8 ----
test("FDX-8 with every question skipped, Use defaults on the first settings card starts the run with the defaults and reaches a result in 6 taps or fewer", async () => {
  const { flow, runner } = await make(SET);
  const tp = tapper(flow);
  let s = await toRunNow(flow, tp, BARE);
  assert.equal(last(s).step, "assumed");
  s = await tp.go(s, RUN_NOW);
  assert.equal(last(s).step, "settings", "Run it now shows the first settings card instead of running");
  assert.equal(last(s).settingKey, "output", "the first card is Output");
  assert.equal(runner.submits.length, 0, "nothing is queued before the settings are chosen");
  s = await tp.go(s, USE_DEFAULTS);
  assert.equal(runner.submits.length, 1, "Use defaults runs the idea once");
  assert.equal(s.queued, 1);
  assert.match(runner.submits[0], /\n## Settings\nOutput: Full app\nStack: Expo \/ React Native\nHosting: Hosted by us\n?$/);
  s = await flow.settle(s, { maxPolls: 20 });
  assert.equal(last(s).step, "result", "a result card is reached");
  assert.ok(tp.n <= 6, `took ${tp.n} taps (max 6)`);
});

test("FDX-8 boundary: Use defaults tapped twice in the same moment queues 1 run", async () => {
  const { flow, runner } = await make(SET);
  const tp = tapper(flow);
  const s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  assert.equal(last(s).step, "settings", "the settings card is what the double tap lands on");
  await Promise.all([tp.go(s, USE_DEFAULTS), tp.go(s, USE_DEFAULTS)]);
  assert.equal(runner.submits.length, 1, "the runner saw 1 submit");
});

test("FDX-8 the last (hosting) card runs with what was picked before it (FDX-UX-R3: that card has no Use defaults button, Hosted by us runs)", async () => {
  const { flow, runner } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  s = await tp.go(s, "Quick web prototype");
  s = await tp.go(s, "Next.js");
  assert.equal(last(s).settingKey, "hosting");
  s = await tp.go(s, "Hosted by us");
  assert.equal(runner.submits.length, 1);
  assert.match(runner.submits[0], /Output: Quick web prototype\nStack: Next\.js\nHosting: Hosted by us/);
});

// ---- FDX-9 ----
test("FDX-9 each settings card has 4 choices or fewer, the first (the default) is the one primary, and Use defaults is last (FDX-UX-R3: not on the hosting card)", async () => {
  const { flow } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  const seen = [];
  while (last(s).step === "settings") {
    const c = last(s);
    seen.push(c.settingKey);
    assert.equal(c.kind, "ChoiceButtons");
    assert.ok(c.buttons.length >= 1 && c.buttons.length <= 4, `${c.settingKey}: ${c.buttons.length} choices`);
    if (c.settingKey === "hosting") assert.ok(!c.buttons.includes(USE_DEFAULTS));
    else {
      assert.equal(c.buttons.at(-1), USE_DEFAULTS, `${c.settingKey}: Use defaults is last`);
      assert.equal(c.buttons.filter((b) => b === USE_DEFAULTS).length, 1);
    }
    // FDP-6 (M6.2): on the output card "Use defaults and run" is the primary (and stays last); the other cards keep "first is primary".
    assert.equal(c.primary, c.settingKey === "output" ? USE_DEFAULTS : c.buttons[0], `${c.settingKey}: the primary`);
    assert.equal(new Set(c.buttons).size, c.buttons.length, "no repeated choice");
    s = await tp.go(s, c.buttons[0]);
  }
  assert.deepEqual(seen, ["output", "stack", "hosting"], "Output, Stack, Hosting, in that order");
});

test("FDX-9 the exact choices: output, stack (full app and prototype) and hosting", async () => {
  const { flow } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  assert.deepEqual(last(s).buttons, ["Full app", "Quick web prototype", USE_DEFAULTS]);
  const proto = await tp.go(s, "Quick web prototype");
  assert.deepEqual(last(proto).buttons, ["Plain HTML", "Expo / React Native", "Next.js", USE_DEFAULTS]);
  s = await tp.go(s, "Full app");
  assert.deepEqual(last(s).buttons, ["Expo / React Native", "Plain HTML", "Next.js", USE_DEFAULTS]);
  s = await tp.go(s, "Expo / React Native");
  assert.deepEqual(last(s).buttons, ["Hosted by us"]); // FDX-UX-R3: one real choice, one button
});

test("FDX-9 an unbuilt choice is named as coming later in the text and has no button: Prototype first, Rented box", async () => {
  const { flow } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  // FDP-6: the output card no longer carries a "Coming later" line; the prototype-first choice just has no button.
  assert.doesNotMatch(textOf(last(s)), /Coming later/);
  const output = last(s);
  s = await tp.go(s, "Full app");
  s = await tp.go(s, "Expo / React Native");
  const host = last(s);
  assert.equal(host.settingKey, "hosting");
  assert.match(textOf(host), /Coming later: Rented box\./); // FDX-UX-R2 wording
  for (const c of [output, host]) assert.ok(!c.buttons.some((b) => /rented|prototype first/i.test(b)), `no button for a coming-later choice: ${c.buttons}`);
  const before = JSON.stringify(s);
  const typed = await tapper(flow).go(s, "Rented box"); // typing the name of a choice that is not a button changes nothing
  assert.equal(JSON.stringify(typed), before);
  assert.equal(typed.queued, 0);
});

test("FDX-9 a second tap on an older settings card changes 0 state and queues nothing", async () => {
  const { flow, runner } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  const first = last(s);
  s = await tp.go(s, "Quick web prototype");
  assert.equal(s.cards.find((c) => c.id === first.id).readOnly, true, "the older card is read only");
  const before = JSON.stringify(s);
  for (const label of ["Full app", USE_DEFAULTS]) {
    const after = await tp.go(s, label, first.id);
    assert.equal(JSON.stringify(after), before, `a tap on the old card (${label}) changed state`);
  }
  assert.equal(runner.submits.length, 0);
});

test("FDX-9 on the chat adapter, Use defaults is the one quiet choice and the others keep their fill (at most 4 choices)", async () => {
  const { flow } = await make(SET);
  const { partsOf } = await import("../src/front-door.adapter.ts");
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  let cards = 0;
  while (last(s).step === "settings") {
    cards++;
    const parts = partsOf(last(s)).filter((p) => p.kind === "ChoiceButtons");
    assert.equal(parts.length, 1);
    const choices = parts[0].payload.choices;
    assert.ok(choices.length <= 4);
    const hosting = last(s).settingKey === "hosting"; // FDX-UX-R3: no Use defaults button there
    // FDP-6: on the output card Use defaults and run is the primary, not quiet; on the stack card it stays the one quiet choice.
    const output = last(s).settingKey === "output";
    if (!hosting) {
      assert.equal(choices.at(-1).label, USE_DEFAULTS);
      assert.equal(choices.at(-1).variant, output ? undefined : "quiet");
    }
    for (const c of hosting || output ? choices : choices.slice(0, -1)) assert.notEqual(c.variant, "quiet", `${c.label} must not be quiet`);
    for (const c of choices) assert.ok(c.label.length >= 1 && c.label.length <= 40, `label length ${c.label}`);
    s = await tp.go(s, last(s).buttons[0]);
  }
  assert.equal(cards, 3, "all three settings cards were checked");
});

// ---- FDX-5 on the card ----
test("FDX-5 when the runner can only build Expo, the stack card has 1 real choice plus Use defaults, names Next.js as coming later and has 0 buttons for it", async () => {
  const { flow, runner } = await make({ settings: { capabilities: ["expo"] } });
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  s = await tp.go(s, "Full app");
  const c = last(s);
  assert.equal(c.settingKey, "stack");
  assert.deepEqual(c.buttons, ["Expo / React Native", USE_DEFAULTS]);
  assert.match(textOf(c), /Coming later: Next\.js\./); // FDX-UX-R2 wording
  assert.ok(!c.buttons.includes("Next.js"));
  const after = await tp.go(s, "Next.js"); // typed anyway
  assert.equal(JSON.stringify(after), JSON.stringify(s), "a refused stack changes nothing");
  assert.equal(runner.submits.length, 0);
});

// ---- FDX-10 ----
test("FDX-10 after Quick web prototype, the stack card's default is Plain HTML and Use defaults there sets stack html and hosting ours", async () => {
  const { flow, runner } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  s = await tp.go(s, "Quick web prototype");
  const c = last(s);
  assert.equal(c.settingKey, "stack");
  assert.equal(c.buttons[0], "Plain HTML");
  assert.equal(c.primary, "Plain HTML");
  s = await tp.go(s, USE_DEFAULTS);
  assert.equal(runner.submits.length, 1);
  assert.match(runner.submits[0], /\n## Settings\nOutput: Quick web prototype\nStack: Plain HTML\nHosting: Hosted by us\n?$/);
});

test("FDX-10 boundary: output changed after a stack pick is not possible on an old card, so the picked stack stays what was run", async () => {
  const { flow, runner } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  const out = last(s);
  s = await tp.go(s, "Full app");
  s = await tp.go(s, "Next.js");
  await tp.go(s, "Quick web prototype", out.id); // an older card: read only
  s = await tp.go(s, "Hosted by us");
  assert.match(runner.submits[0], /Output: Full app\nStack: Next\.js\nHosting: Hosted by us/);
});

test("spec 4: Plain HTML or Next.js for a full app is allowed and gets one note line 'a web app, not a phone app'", async () => {
  const { flow, runner } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  s = await tp.go(s, "Full app");
  s = await tp.go(s, "Plain HTML");
  assert.equal((allText(s).match(/a web app, not a phone app/g) ?? []).length, 1, "one note, said once");
  s = await tp.go(s, "Hosted by us");
  assert.equal(runner.submits.length, 1, "it still runs");
  assert.match(runner.submits[0], /Output: Full app\nStack: Plain HTML/);
});

// ---- FDX-11 ----
test("FDX-11 a prototype on Next.js ends the idea file with a '## Settings' section of 3 lines, and the other sections are unchanged", async () => {
  const base = await make(); // no settings: today's idea file
  const tb = tapper(base.flow);
  await tb.go(await toRunNow(base.flow, tb, FULL), RUN_NOW);
  const baseline = base.runner.submits[0];
  assert.ok(typeof baseline === "string" && baseline.length > 0 && !baseline.includes("## Settings"));

  const { flow, runner } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  s = await tp.go(s, "Quick web prototype");
  s = await tp.go(s, "Next.js");
  s = await tp.go(s, "Hosted by us");
  const text = runner.submits[0];
  assert.equal(runner.submits.length, 1);
  assert.equal((text.match(/## Settings/g) ?? []).length, 1);
  assert.ok(text.trimEnd().endsWith("\n## Settings\nOutput: Quick web prototype\nStack: Next.js\nHosting: Hosted by us"), text.slice(-160));
  const head = text.slice(0, text.indexOf("\n## Settings"));
  assert.equal(head.trimEnd(), baseline.trimEnd(), "every other section is exactly what it was");
  const tail = text.slice(text.indexOf("## Settings")).trimEnd().split("\n");
  assert.equal(tail.length, 4, "the heading and 3 lines");
});

test("FDX-11 the settings line is on the cards from running onward (spec 5)", async () => {
  const { flow } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  s = await tp.go(s, USE_DEFAULTS);
  const running = last(s);
  assert.equal(running.step, "running");
  assert.ok(textOf(running).includes(LINE_FULL_EXPO), `running card: ${textOf(running)}`);
  s = await flow.settle(s, { maxPolls: 20 });
  assert.ok(textOf(last(s)).includes(LINE_FULL_EXPO), `result card: ${textOf(last(s))}`);
});

test("FDX-11 a key-shaped idea word cannot get into the Settings section: the section holds only the three labels", async () => {
  const { flow, runner } = await make(SET);
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, FULL), RUN_NOW);
  assert.equal(last(s).step, "settings");
  s = await flow.step(s, { type: "send", text: "sk-abcdefghijklmnopqrstuvwx" }); // typed over the card: ignored
  s = await flow.step(s, { type: "answer", text: "Stack: sk-abcdefghijklmnopqrstuvwx" });
  s = await tp.go(s, USE_DEFAULTS);
  assert.ok(!runner.submits.join("\n").includes("sk-abcdefghijklmnopqrstuvwx"));
});

// ---- FDX-13 ----
test("FDX-13 a run with no settings object is exactly today's run: no settings card, no Settings section, no settings line", async () => {
  for (const extra of [{}, { settings: undefined }, { settings: null }]) {
    const { flow, runner } = await make(extra);
    const tp = tapper(flow);
    let s = await toRunNow(flow, tp, FULL);
    s = await tp.go(s, RUN_NOW);
    assert.equal(last(s).step, "running", `no settings card with ${JSON.stringify(extra)}`);
    assert.ok(!s.cards.some((c) => c.step === "settings"));
    const applied = applyAnswers(restate(FULL), []);
    assert.equal(runner.submits.length, 1);
    assert.equal(runner.submits[0], toIdeaFile(applied), "the idea text equals the contract's toIdeaFile output, byte for byte");
    s = await flow.settle(s, { maxPolls: 20 });
    assert.doesNotMatch(allText(s), /Settings:|## Settings/);
  }
});

test("FDX-13 the tap count without settings is unchanged: the all-skipped path still reaches a result in 5 taps", async () => {
  const { flow } = await make();
  const tp = tapper(flow);
  let s = await tp.go(await toRunNow(flow, tp, BARE), RUN_NOW);
  s = await flow.settle(s, { maxPolls: 20 });
  assert.equal(last(s).step, "result");
  assert.equal(tp.n, 5);
});
