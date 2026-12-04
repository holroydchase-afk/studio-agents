// FDX-UX-R1, R2, R3, R4, R6 (docs/reviews/2026-12-02-front-door-settings-ux.md; "UX-R<n>" there). Written by qa-tdd before the fix.
// Pins: card 1 question and the three defaults on it; each note its own sentence; "Use defaults and run" on the output and stack
// cards and none on the hosting card; the settings line first in the timeline; one line on why a stack is the default.
// FDX-9 in docs/product/SPEC-FRONT-DOOR-SETTINGS.md changes with UX-R3 (Use defaults is last on the output and stack cards only);
// the spec edit is the engineer's. UX-R5 is manual (a shot) and not tested here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { fakeRunner, resultCard } from "../../../tools/mvp-front-door.mjs";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.\\w+$/.test(spec)) return next(spec + ".ts", ctx); throw e; }
}`));

const now = () => Date.UTC(2026, 11, 2, 9, 0, 0);
const RECEIPT = { idea: "demo", outcome: "complete", stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 5 }, elapsed_min: 5, dependencies_added: [], outcome_reason: "demo" };
const CARD = resultCard(RECEIPT, { gates: [] });
const FULL = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap.";
const RUN = "Use defaults and run";
const last = (s) => s.cards.at(-1);
const lines = (c) => [c.text, ...(c.lines ?? [])];

async function atOutput() {
  const { createFlow } = await import("../src/flow.ts");
  const submits = [];
  const inner = fakeRunner({ script: ["queued", "specifying", "building", "checking", "done"], card: CARD });
  const runner = { submits, submit: (t) => { submits.push(t); return inner.submit(t); }, status: (i) => inner.status(i), result: (i) => inner.result(i) };
  const flow = createFlow({ runner, sender: "demo", allowedSenders: ["demo"], now, settings: {} });
  const go = (s, label) => flow.step(s, { type: "tap", label });
  let s = await flow.step(flow.start(), { type: "send", text: FULL });
  s = await go(s, "Looks right");
  s = await go(s, "Run it now");
  return { flow, runner, go, s };
}

test("FDX-UX-R1 card 1 asks 'Before it runs: full app or a quick web prototype?' and nothing asks 'What should I build?'", async () => {
  const { s } = await atOutput();
  assert.equal(last(s).settingKey, "output");
  // FDP-6 (M6.2) replaces the title "Before it runs: full app or a quick web prototype?" with the shorter one below.
  assert.equal(last(s).text, "Full app or a quick web prototype?");
  assert.doesNotMatch(lines(last(s)).join("\n"), /What should I build/);
});

test("FDX-UX-R1 the other cards keep their titles (Which stack?, Where should it be hosted?)", async () => {
  const { s, go } = await atOutput();
  const stack = await go(s, "Full app");
  assert.equal(last(stack).text, "Which stack?");
  assert.equal(last(await go(stack, "Expo / React Native")).text, "Where should it be hosted?");
});

test("FDX-UX-R2 each note is its own sentence: the coming-later lines and the web-app note, with no run-on", async () => {
  const { s, go } = await atOutput();
  // FDP-6: the output card no longer says "Coming later: Prototype first, then full app." (the host card keeps its coming-later line).
  assert.ok(!last(s).lines.some((l) => /Coming later/.test(l)), JSON.stringify(last(s).lines));
  const host = await go(await go(s, "Full app"), "Plain HTML");
  assert.equal(last(host).settingKey, "hosting");
  assert.ok(last(host).lines.includes("Note: this is a web app, not a phone app."), JSON.stringify(last(host).lines));
  assert.ok(last(host).lines.includes("Coming later: Rented box."), JSON.stringify(last(host).lines));
  for (const c of [last(s), last(host)]) for (const l of c.lines) assert.match(l, /^[A-Z].*\.$/, `a note is a capitalised sentence with a full stop: "${l}"`);
});

test("FDX-UX-R2 on the chat adapter the prompt puts each note on its own line, and no lower-case word follows a question mark", async () => {
  const { s, go } = await atOutput();
  const { partsOf } = await import("../src/front-door.adapter.ts");
  const host = await go(await go(s, "Full app"), "Plain HTML");
  for (const card of [last(s), last(host)]) {
    const prompt = partsOf(card).find((p) => p.kind === "ChoiceButtons").payload.prompt;
    assert.doesNotMatch(prompt, /\?\s*[a-z]/, `run-on after the question: ${prompt}`);
    assert.doesNotMatch(prompt, /\?[ ]+\S/, `the question is not followed by more text on its line: ${prompt}`);
    for (const l of card.lines) assert.ok(prompt.split("\n").includes(l), `"${l}" is its own line in: ${JSON.stringify(prompt)}`);
  }
});

test("FDX-UX-R3 card 1 lists the defaults in one line", async () => {
  const { s } = await atOutput();
  assert.ok(last(s).lines.includes("Defaults: Full app, Expo / React Native, hosted by us."), JSON.stringify(last(s).lines));
});

test("FDX-UX-R3 the output and stack cards end with 'Use defaults and run' (under 40 characters), and the hosting card has only 'Hosted by us'", async () => {
  const { s, go } = await atOutput();
  assert.equal(last(s).buttons.at(-1), RUN);
  assert.ok(RUN.length <= 40);
  const stack = await go(s, "Full app");
  assert.equal(last(stack).buttons.at(-1), RUN);
  const host = await go(stack, "Expo / React Native");
  assert.deepEqual(last(host).buttons, ["Hosted by us"]);
  assert.ok(!last(host).buttons.some((b) => /default/i.test(b)));
});

test("FDX-UX-R3 'Use defaults and run' on card 1 runs once with the defaults; the old label 'Use defaults' does nothing", async () => {
  const { s, go, runner } = await atOutput();
  const same = await go(s, "Use defaults");
  assert.equal(JSON.stringify(same), JSON.stringify(s), "the old label is not a button any more");
  assert.equal(runner.submits.length, 0);
  await go(s, RUN);
  assert.equal(runner.submits.length, 1);
  assert.match(runner.submits[0], /\n## Settings\nOutput: Full app\nStack: Expo \/ React Native\nHosting: Hosted by us\n?$/);
});

test("FDX-UX-R3 on the chat adapter the label is the one quiet choice on card 2 only (FDP-6: card 1 has it as the primary), and the hosting card has no quiet choice", async () => {
  const { s, go } = await atOutput();
  const { partsOf } = await import("../src/front-door.adapter.ts");
  const choicesOf = (c) => partsOf(c).find((p) => p.kind === "ChoiceButtons").payload.choices;
  const stack = await go(s, "Full app");
  // FDP-6: on the output card "Use defaults and run" is the primary, so it is no longer quiet; it stays the one quiet choice on the stack card.
  assert.deepEqual(choicesOf(last(s)).filter((x) => x.variant === "quiet").map((x) => x.label), []);
  assert.deepEqual(choicesOf(last(stack)).filter((x) => x.variant === "quiet").map((x) => x.label), [RUN]);
  const host = choicesOf(last(await go(stack, "Expo / React Native")));
  assert.equal(host.length, 1);
  assert.equal(host[0].label, "Hosted by us");
});

test("FDX-UX-R4 once running, the settings line is the first line of the card and the stage rows follow", async () => {
  const { s, go } = await atOutput();
  const run = await go(s, RUN);
  assert.equal(last(run).step, "running");
  assert.equal(last(run).lines[0], "Settings: Full app, Expo / React Native, hosted by us.");
});

test("FDX-UX-R4 the timeline part shows the settings line first, a blank line, then the five stage rows (it is not a sixth stage)", async () => {
  const { timelineCard } = await import("../src/cards.ts");
  const { timelinePart } = await import("../src/front-door.adapter.ts");
  const names = ["staff-pm", "tests-pre", "build", "verify", "pr"];
  const stages = Object.fromEntries(names.map((n, i) => [n, { state: i < 2 ? "done" : i === 2 ? "started" : "pending", duration_min: null }]));
  const note = "Settings: Full app, Expo / React Native, hosted by us.";
  const body = timelinePart(timelineCard({ stages, stopped: false }, "idea"), note).payload.body.split("\n");
  assert.equal(body[0], note, body.join(" | "));
  assert.equal(body[1], "", "a blank line separates the settings line from the stage rows");
  assert.equal(body.slice(2).length, 5, `five stage rows after it: ${body.join(" | ")}`);
  assert.ok(body.slice(2).every((l) => !l.startsWith("Settings:")));
});

test("FDX-UX-R6 the stack card says why a stack is the default, for a full app and for a prototype", async () => {
  const { s, go } = await atOutput();
  const WHY = "Expo is the default for a full app; plain HTML for a prototype.";
  assert.ok(last(await go(s, "Full app")).lines.includes(WHY), JSON.stringify(last(await go(s, "Full app")).lines));
  assert.ok(last(await go(s, "Quick web prototype")).lines.includes(WHY));
});
