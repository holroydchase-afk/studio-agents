// M2.3 red tests for FDS-1..9 (plus FDS-4 runners, FDS-10..15 and the boundary set) on the pure conversation flow.
// Docs: docs/product/SPEC-FRONT-DOOR-SCREENS.md. Written by qa-tdd before the build: red until apps/front-door/src/flow.ts exists.
//
// The API these tests pin (the engineer builds exactly this; ask qa-tdd before changing it):
//   createFlow({ runner, sender, allowedSenders, now }) -> flow          runner and clock injected; no React, no I/O inside
//   flow.canSend(text) -> boolean                                         true only when the trimmed text is non-empty
//   flow.start() -> state                                                 state.cards = [first card]
//   await flow.step(state, event) -> state                                a new state; the old one is never mutated
//   await flow.settle(state, { maxPolls }) -> state                       polls a running state until a final card (or maxPolls)
// Events: { type: "send", text } | { type: "tap", label, cardId? } | { type: "answer", text } | { type: "save", values } | { type: "poll" }.
//   A tap with no cardId is a tap on the newest card. A label not on that card, a tap on an older (readOnly) card and an empty
//   event all re-show the current card: same state, no throw, nothing queued.
// state: { cards, queued, turn }. cards is the whole transcript, oldest first; queued counts ideas sent to the runner.
// card: { id, kind: "InfoCard" | "ChoiceButtons" | "SimpleForm", step, text, lines, buttons, readOnly, at, ...extras }
//   step is one of first | restate | question | fix | assumed | running | result | no | no-choice | refused.
//   buttons are the visible labels; at is now() as the injected clock gave it; older cards get readOnly: true.
//   first: { input: true }.  restate (UX-R5 replaces the five-field list with "(you did not say)"): { fields } holds only the FILLED
//   fields, in the order success, user, features, problem, notIn, features joined with ", "; lines = one "<label>: <value>" per
//   filled field plus ONE "Not said: <labels>" line when any is missing; "(you did not say)" never appears. Buttons: "Looks right",
//   "Fix it" (UX-R8: no "Run it now" here).
//   question: { questionId } and buttons end with "Skip" (UX-R8: no "Run it now" on a question card).  fix: SimpleForm { fields: [{ id, label, value }] x5, value
//   "" when the contract has null }.  assumed: lines = the contract "I assumed" lines.  running: { states: [...] } one card, updated in place.
//   result: lines = [timeLine, tokensLine, one "<status> <gate>" line per gate, phoneLine], text = headline.
//   no: tone "warning", lines = [reason].  no-choice: ChoiceButtons "Try the smaller version", "Start over".
// Double taps: the flow itself makes a second "Run it now" on the same turn a no-op, even when both taps arrive together.
// A sender who is not allowed is refused at send time (before any restatement card), not only at submit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeRunner, githubQueueRunner, resultCard, restate } from "../../../tools/mvp-front-door.mjs";

const FIXED = Date.UTC(2026, 11, 1, 9, 0, 0);
const now = () => FIXED;
const PROMPT = "Tell me your idea in a few sentences."; // UX-R6 replaces "Tell me the idea in a few sentences."
const REFUSAL_SECRET = "That looks like a key or password. Remove it and send again.";
const REFUSAL_SENDER = "For now, only the person who set this up can send ideas.";
const TOO_LONG = "That is too long. Keep it to a few sentences.";
const RUN_NOW = "Run it now";
const SCRIPT = ["queued", "specifying", "building", "checking", "done"];

// Idea texts, each checked against the real contract: the gap list is what the name says.
const PANTRY = "A pantry list app for my wife. She can add items, check them off and share the list. She keeps forgetting what we already have at home."; // gaps: success, notIn
const FULL = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap."; // 0 gaps
const ONE_GAP = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing."; // gap: success
// FDP-7: an idea with no user and no feature is now the vague card, not the restate card, so these two have a user (spec M6.3).
const TIDE = "A tide chart for my dad. Not in v1: sign-in."; // gaps: success, features, problem (FDP-7: was "A tide chart. Not in v1: sign-in. ..." with no user or feature)
const BARE = "A pantry list for my wife."; // FDP-7: 4 gaps (user filled), only 3 asked: success, features, problem. Was "A pantry list." (5 gaps), which is now the vague card
const TOO_BIG = "A pantry app that needs accounts and payments for my wife.";
const SECRET = "sk-abcdefghijklmnopqrstuvwx";

const RECEIPT = (min) => ({ idea: "demo", outcome: "complete", stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 5 }, elapsed_min: min, dependencies_added: [], outcome_reason: "demo" });
const GATES = { gates: [{ name: "typecheck", status: "pass", detail: "" }, { name: "phone-proof", status: "pending", detail: "" }] };
const CARD = resultCard(RECEIPT(7.4), GATES);

async function load() { return import("../src/flow.ts"); }
function spy(inner) {
  const submits = [];
  return { submits, submit: (t) => { submits.push(t); return inner.submit(t); }, status: (id) => inner.status(id), result: (id) => inner.result(id) };
}
const fake = (card = CARD, script = SCRIPT) => spy(fakeRunner({ script, card }));
async function make(runner = fake(), opts = {}) {
  const { createFlow } = await load();
  return createFlow({ runner, sender: "demo", allowedSenders: ["demo"], now, ...opts });
}
const last = (s) => s.cards.at(-1);
const stepsOf = (s) => s.cards.map((c) => c.step);
const cardsOf = (s, step) => s.cards.filter((c) => c.step === step);
const allText = (s) => s.cards.map((c) => [c.text, ...(c.lines ?? [])].join("\n")).join("\n");
const send = (f, s, text) => f.step(s, { type: "send", text });
const tap = (f, s, label, cardId) => f.step(s, { type: "tap", label, ...(cardId ? { cardId } : {}) });
async function toRestate(f, text) { return send(f, f.start(), text); }
async function toFirstQuestion(f, text) { return tap(f, await toRestate(f, text), "Looks right"); }
async function skipAll(f, s) { while (last(s).step === "question") s = await tap(f, s, "Skip"); return s; }
async function questionIds(f, text) {
  let s = await toFirstQuestion(f, text);
  const ids = [];
  while (last(s).step === "question") { ids.push(last(s).questionId); s = await tap(f, s, "Skip"); }
  return { ids, state: s };
}

// ---- FDS-1 ----
test("FDS-1 first card shows the prompt and a text box, and send is enabled only for non-empty trimmed text", async () => {
  const f = await make();
  const s = f.start();
  assert.equal(s.cards.length, 1);
  assert.equal(last(s).step, "first");
  assert.equal(last(s).kind, "InfoCard");
  assert.ok([last(s).text, ...(last(s).lines ?? [])].includes(PROMPT), "the exact prompt words are on the first card");
  assert.equal(last(s).input, true);
  for (const blank of ["", " ", "   \n\t  ", " ", undefined, null]) assert.equal(f.canSend(blank), false, JSON.stringify(blank));
  assert.equal(f.canSend("a pantry list app"), true);
  assert.equal(f.canSend("  a  "), true);
});

test("UX-R6 the first card reads the prompt and exactly one short demo line (the word demo once)", async () => {
  const f = await make();
  const c = last(f.start());
  assert.equal(c.text, PROMPT);
  const all = [c.text, ...c.lines].join(" ");
  assert.equal((all.match(/demo/gi) ?? []).length, 1, `the word demo once: ${all}`);
  const demoLines = c.lines.filter((l) => /demo/i.test(l));
  assert.equal(demoLines.length, 1);
  assert.ok(demoLines[0].length <= 60, `one short demo line, got ${demoLines[0].length} characters: ${demoLines[0]}`);
  assert.doesNotMatch(all, /Tell me the idea/, "the old prompt wording is gone");
});

test("FDS-1 whitespace-only text sends nothing: the state is unchanged and 0 ideas are queued", async () => {
  const r = fake();
  const f = await make(r);
  const s0 = f.start();
  const s1 = await send(f, s0, "  \n\t ");
  assert.deepEqual(stepsOf(s1), ["first"]);
  assert.equal(s1.queued, 0);
  assert.equal(r.submits.length, 0);
});

// ---- FDS-2 ----
test("FDS-2 the pantry idea gives one restatement card with only the filled fields and two buttons (UX-R5, UX-R8)", async () => {
  const f = await make();
  const s = await toRestate(f, PANTRY);
  assert.deepEqual(stepsOf(s), ["first", "restate"]);
  const c = last(s);
  assert.equal(cardsOf(s, "restate").length, 1);
  assert.equal(c.kind, "InfoCard");
  // UX-R8 replaces ["Looks right", "Fix it", "Run it now"]: Run it now is only on the assumed card.
  assert.deepEqual(c.buttons, ["Looks right", "Fix it"]);
  const r = restate(PANTRY);
  const want = { success: r.success, user: r.user, features: r.features.length ? r.features.join(", ") : null, problem: r.problem, notIn: r.notIn };
  const filled = ["success", "user", "features", "problem", "notIn"].filter((id) => want[id] !== null && want[id] !== "");
  assert.ok(filled.length >= 1 && filled.length < 5, "the pantry idea leaves some fields empty and fills others");
  // UX-R5 replaces the old five fields with "(you did not say)" placeholders: only filled fields are listed.
  assert.deepEqual(c.fields.map((x) => x.id), filled);
  for (const x of c.fields) assert.equal(x.value, want[x.id], x.id);
});

test("UX-R5 the restate card lines are the filled fields plus one 'Not said:' line, never '(you did not say)' and never a line ending in '...'", async () => {
  const f = await make();
  for (const text of [PANTRY, BARE, TIDE, ONE_GAP]) {
    const c = last(await toRestate(f, text));
    const gone = c.lines.filter((l) => /\(you did not say\)/.test(l));
    assert.deepEqual(gone, [], `placeholder on the card for ${text}`);
    assert.ok(!JSON.stringify(c).includes("(you did not say)"), "the placeholder is nowhere on the card");
    const notSaid = c.lines.filter((l) => /^Not said:/.test(l));
    assert.equal(notSaid.length, 1, `exactly one Not said line for ${text}: ${c.lines.join(" | ")}`);
    assert.ok(notSaid[0].replace(/^Not said:\s*/, "").length > 0, "the Not said line names what was not said");
    assert.equal(c.lines.length, c.fields.length + 1, "one line per filled field plus the Not said line");
    for (const l of c.lines) assert.ok(!/\.\.\.$|\u2026$/.test(l), `a restate line ends in an ellipsis: ${l}`);
  }
});

test("UX-R5 an idea with every field filled has no Not said line", async () => {
  const f = await make();
  const c = last(await toRestate(f, FULL));
  assert.equal(restate(FULL).gaps.length, 0);
  assert.deepEqual(c.lines.filter((l) => /Not said/.test(l)), []);
  assert.equal(c.fields.length, 5);
  assert.equal(c.lines.length, 5);
});

test("FDS-2 every card carries the injected clock, ids are unique, and the first card turns read only after the next one", async () => {
  const f = await make();
  const s = await toRestate(f, PANTRY);
  assert.ok(s.cards.every((c) => c.at === FIXED), "at must be now() from the injected clock");
  assert.equal(new Set(s.cards.map((c) => c.id)).size, s.cards.length);
  assert.equal(s.cards[0].readOnly, true);
  assert.equal(last(s).readOnly, false);
});

// ---- FDS-3 ----
test("FDS-3 a draft with all five fields filled shows 0 question cards and the assumed card has 0 items", async () => {
  const f = await make();
  assert.deepEqual(restate(FULL).gaps, []);
  const s = await tap(f, await toRestate(f, FULL), "Looks right");
  assert.equal(cardsOf(s, "question").length, 0);
  assert.deepEqual(stepsOf(s), ["first", "restate", "assumed"]);
  assert.deepEqual(last(s).lines, []);
});

// ---- FDS-4 ----
function memoryIo(files = new Map()) {
  let ledgerReads = 0;
  const receipt = JSON.stringify({ outcome: "complete", stopped: false, totals: { tokens: 0, rounds: 5 }, elapsed_min: 7.4, dependencies_added: [], outcome_reason: "demo" });
  const gates = JSON.stringify(GATES);
  const stage = (name) => JSON.stringify({ version: 1, stages: { [name]: { state: "started" } } });
  return {
    files,
    async writeFile(p, t) { files.set(p, t); },
    async exists(p) { return files.has(p); },
    async readFile(p) {
      if (p.endsWith("/INTAKE.json")) return ledgerReads >= 4 ? JSON.stringify({ version: 1, status: "finished", outcome: "complete" }) : null;
      if (p.endsWith("/ledger.json")) { ledgerReads++; return [null, stage("staff-pm"), stage("build"), stage("verify")][ledgerReads - 1] ?? null; }
      if (p.endsWith("/receipt.json")) return receipt;
      if (p.endsWith("/gates.json")) return gates;
      return files.get(p) ?? null;
    },
  };
}
function hostedStub() {
  const calls = { submit: 0 };
  let n = 0;
  return {
    calls,
    async submit() { calls.submit++; await Promise.resolve(); return { id: "hosted-1" }; },
    async status() { await Promise.resolve(); return { state: SCRIPT[Math.min(n++, SCRIPT.length - 1)] }; },
    async result() { await Promise.resolve(); return CARD; },
  };
}
async function runPantry(runner) {
  const f = await make(runner);
  let s = await toFirstQuestion(f, PANTRY);
  s = await skipAll(f, s);
  s = await tap(f, s, RUN_NOW);
  return f.settle(s, { maxPolls: 30 });
}

test("FDS-4 fakeRunner, githubQueueRunner over in-memory io and a hosted stub give the same card kinds in the same order", async () => {
  const shape = (s) => s.cards.map((c) => `${c.kind}:${c.step}`);
  const a = await runPantry(fake());
  const b = await runPantry(githubQueueRunner({ io: memoryIo() }));
  const c = await runPantry(hostedStub());
  assert.deepEqual(shape(a), ["InfoCard:first", "InfoCard:restate", "ChoiceButtons:question", "ChoiceButtons:question", "InfoCard:assumed", "InfoCard:running", "InfoCard:result"]);
  assert.deepEqual(shape(b), shape(a));
  assert.deepEqual(shape(c), shape(a));
  for (const s of [a, b, c]) {
    assert.deepEqual(cardsOf(s, "running")[0].states, SCRIPT);
    assert.equal(last(s).text, CARD.headline);
    assert.equal(s.queued, 1);
  }
});

test("FDS-4 the githubQueueRunner path writes exactly one idea file", async () => {
  const io = memoryIo();
  await runPantry(githubQueueRunner({ io }));
  assert.equal([...io.files.keys()].filter((k) => k.endsWith("/README.md")).length, 1);
});

// ---- FDS-5 ----
test("FDS-5 a draft missing 5 fields shows 3 question cards, one per card, in the order success, user, features", async () => {
  const f = await make();
  assert.equal(restate(BARE).gaps.length, 4); // FDP-7: was 5
  const { ids, state } = await questionIds(f, BARE);
  assert.deepEqual(ids, ["success", "features", "problem"]); // FDP-7: was success, user, features
  assert.equal(cardsOf(state, "question").length, 3);
  assert.ok(cardsOf(state, "question").every((c) => c.kind === "ChoiceButtons"));
  assert.equal(last(state).step, "assumed");
});

test("FDS-5 gap boundaries: 0, 1, 3 and 4 gaps ask 0, 1, 3 and 3 questions (FDP-7: 5 gaps is the vague card now)", async () => {
  const f = await make();
  const counts = {};
  for (const [name, text] of [["0", FULL], ["1", ONE_GAP], ["3", TIDE], ["4", BARE]]) counts[name] = (await questionIds(f, text)).ids.length;
  assert.deepEqual(counts, { 0: 0, 1: 1, 3: 3, 4: 3 });
});

// ---- FDS-6 ----
test("FDS-6 every question card has a Skip chip, and Skip on all 3 leaves 0 prompts and 3 'I assumed' lines", async () => {
  const f = await make();
  assert.equal(restate(TIDE).gaps.length, 3);
  let s = await toFirstQuestion(f, TIDE);
  while (last(s).step === "question") {
    assert.ok(last(s).buttons.includes("Skip"), "Skip chip on the question card");
    s = await tap(f, s, "Skip");
  }
  assert.equal(last(s).step, "assumed");
  assert.equal(last(s).lines.length, 3);
  assert.ok(last(s).lines.every((l) => /^I assumed /.test(l)), last(s).lines.join(" | "));
  assert.equal(cardsOf(s, "question").length, 3);
});

test("FDS-6 nothing starts on its own: after the assumed card 0 ideas are queued until Run it now", async () => {
  const r = fake();
  const f = await make(r);
  const s = await skipAll(f, await toFirstQuestion(f, TIDE));
  assert.equal(s.queued, 0);
  assert.equal(r.submits.length, 0);
  assert.equal((await f.settle(s, { maxPolls: 3 })).queued, 0, "settle on a card that is not running does nothing");
});

test("FDS-6 an answered question is not assumed: answer the first, skip the other two -> 2 'I assumed' lines", async () => {
  const f = await make();
  let s = await toFirstQuestion(f, TIDE);
  s = await f.step(s, { type: "answer", text: "she can tick an item off in one tap" });
  s = await skipAll(f, s);
  assert.equal(last(s).lines.length, 2);
  assert.ok(!last(s).lines.some((l) => /success means/.test(l)));
});

// ---- FDS-7 ----
test("FDS-7 (UX-R8 replaces: Run it now is on the assumed card ONLY) and absent from first, restate, question, fix, running, result and the No cards", async () => {
  const f = await make();
  const first = f.start();
  assert.ok(!last(first).buttons.includes(RUN_NOW));
  const restateS = await send(f, first, PANTRY);
  assert.ok(!last(restateS).buttons.includes(RUN_NOW), "UX-R8: not on the restate card");
  const questionS = await tap(f, restateS, "Looks right");
  assert.equal(last(questionS).step, "question");
  assert.ok(!last(questionS).buttons.includes(RUN_NOW), "UX-R8: not on a question card");
  const fixS = await tap(f, restateS, "Fix it");
  assert.equal(last(fixS).step, "fix");
  assert.equal(last(fixS).kind, "SimpleForm");
  assert.ok(!last(fixS).buttons.includes(RUN_NOW), "UX-R8: not on the fix card");
  const assumedS = await skipAll(f, questionS);
  assert.equal(last(assumedS).step, "assumed");
  assert.ok(last(assumedS).buttons.includes(RUN_NOW));
  const runningS = await tap(f, assumedS, RUN_NOW);
  assert.equal(last(runningS).step, "running");
  assert.ok(!last(runningS).buttons.includes(RUN_NOW));
  const resultS = await f.settle(runningS, { maxPolls: 30 });
  assert.equal(last(resultS).step, "result");
  assert.ok(!last(resultS).buttons.includes(RUN_NOW));
  assert.deepEqual(last(resultS).buttons, ["Open the app", "Start over"]);
  const noS = await tap(f, await send(f, f.start(), TOO_BIG), "Looks right"); // UX-R8: Run it now is no longer on the restate card
  assert.ok(noS.cards.filter((c) => c.step === "no" || c.step === "no-choice").every((c) => !c.buttons.includes(RUN_NOW)));
});

test("FDS-7 Run it now on the first card does nothing: the first card stays and 0 ideas are queued", async () => {
  const r = fake();
  const f = await make(r);
  const s = await tap(f, f.start(), RUN_NOW);
  assert.deepEqual(stepsOf(s), ["first"]);
  assert.equal(r.submits.length, 0);
});

// ---- FDS-8 ----
test("FDS-8 Run it now with 2 unanswered questions queues the idea once with defaults, listed on the assumed card", async () => {
  const r = fake();
  const f = await make(r);
  const q = await toFirstQuestion(f, PANTRY);
  assert.equal(last(q).step, "question");
  // UX-R8: Run it now is only on the assumed card, so a tap on a question card is a no-op and the questions are skipped first.
  assert.equal((await tap(f, q, RUN_NOW)).queued, 0);
  assert.equal(r.submits.length, 0);
  const s = await tap(f, await skipAll(f, q), RUN_NOW);
  assert.equal(r.submits.length, 1);
  assert.equal(s.queued, 1);
  assert.deepEqual(stepsOf(s).slice(-2), ["assumed", "running"]);
  const lines = cardsOf(s, "assumed")[0].lines;
  assert.equal(lines.length, 2);
  assert.ok(lines.includes("I assumed success means you can finish the main task in under a minute."), lines.join(" | "));
  assert.match(r.submits[0], /Success: you can finish the main task in under a minute/);
});

test("FDS-8 a second Run it now queues 0 more: tapped later and tapped at the same moment as the first", async () => {
  const r = fake();
  const f = await make(r);
  const q = await skipAll(f, await toFirstQuestion(f, PANTRY)); // UX-R8: Run it now lives on the assumed card
  const s1 = await tap(f, q, RUN_NOW);
  const s2 = await tap(f, s1, RUN_NOW);
  assert.equal(r.submits.length, 1);
  assert.deepEqual(stepsOf(s2), stepsOf(s1));
  const r2 = fake();
  const g = await make(r2);
  const q2 = await skipAll(g, await toFirstQuestion(g, PANTRY)); // UX-R8: Run it now lives on the assumed card
  await Promise.all([tap(g, q2, RUN_NOW), tap(g, q2, RUN_NOW)]);
  assert.equal(r2.submits.length, 1, "two taps in the same moment queue once");
});

test("FDS-8 a tap on a card from an older message is read only: 0 queued, nothing changes", async () => {
  const r = fake();
  const f = await make(r);
  const restateS = await toRestate(f, PANTRY);
  const q = await tap(f, restateS, "Looks right");
  const oldId = cardsOf(q, "restate")[0].id;
  assert.equal(cardsOf(q, "restate")[0].readOnly, true);
  const s = await tap(f, q, "Looks right", oldId); // UX-R8: Run it now is not on the restate card, so the old card's own button is tapped
  assert.equal(r.submits.length, 0);
  assert.deepEqual(stepsOf(s), stepsOf(q));
});

test("FDS-8 a label that is not on the current card re-shows it instead of failing", async () => {
  const r = fake();
  const f = await make(r);
  const q = await toFirstQuestion(f, PANTRY);
  const s = await tap(f, q, "Make me a sandwich");
  assert.equal(last(s).step, "question");
  assert.equal(last(s).questionId, last(q).questionId);
  assert.equal(r.submits.length, 0);
  const t = await f.step(q, {});
  assert.equal(last(t).step, "question");
});

// ---- FDS-9 ----
test("FDS-9 Fix it opens a form with 5 prefilled fields", async () => {
  const f = await make();
  const s = await tap(f, await toRestate(f, PANTRY), "Fix it");
  const c = last(s);
  assert.equal(c.step, "fix");
  assert.equal(c.kind, "SimpleForm");
  assert.deepEqual(c.fields.map((x) => x.id), ["success", "user", "features", "problem", "notIn"]);
  const r = restate(PANTRY);
  const by = Object.fromEntries(c.fields.map((x) => [x.id, x.value]));
  assert.equal(by.user, r.user);
  assert.equal(by.problem, r.problem);
  assert.equal(by.features, r.features.join(", "));
  assert.equal(by.success, "");
  assert.equal(by.notIn, "");
  assert.ok(c.buttons.includes("Save"));
});

test("FDS-9 saving an empty success field keeps the contract default, and the assumed list says so, never a blank", async () => {
  const r = fake();
  const f = await make(r);
  let s = await tap(f, await toRestate(f, PANTRY), "Fix it");
  const values = Object.fromEntries(last(s).fields.map((x) => [x.id, x.value]));
  s = await f.step(s, { type: "save", values: { ...values, success: "", problem: "Lists get lost" } });
  assert.equal(last(s).step, "assumed");
  assert.ok(last(s).lines.some((l) => l.startsWith("I assumed success means you can finish the main task in under a minute")), last(s).lines.join(" | "));
  assert.ok(last(s).lines.every((l) => l.trim().length > 12));
  s = await tap(f, s, RUN_NOW);
  assert.equal(r.submits.length, 1);
  assert.match(r.submits[0], /Success: you can finish the main task in under a minute/);
  assert.match(r.submits[0], /Problem: Lists get lost/, "an edited field reaches the idea file");
  assert.doesNotMatch(r.submits[0], /Success:\s*(\n|$)/, "no blank success line");
});

// ---- FDS-10 to FDS-13 ----
test("FDS-10 the running card shows the five states in order with 0 repeats, in one card updated in place", async () => {
  const f = await make(fake(CARD, ["queued", "queued", "specifying", "building", "building", "checking", "done"]));
  const s = await f.settle(await tap(f, await tap(f, await toRestate(f, FULL), "Looks right"), RUN_NOW), { maxPolls: 30 });
  assert.equal(cardsOf(s, "running").length, 1);
  assert.deepEqual(cardsOf(s, "running")[0].states, SCRIPT);
});

test("FDS-11 an unreadable run shows 'I can't see the run.' and no result card", async () => {
  const runner = spy({ submit: () => ({ id: "x" }), status: () => ({ state: null, unreadable: true }), result: () => null });
  const f = await make(runner);
  const s = await f.settle(await tap(f, await tap(f, await toRestate(f, FULL), "Looks right"), RUN_NOW), { maxPolls: 5 });
  assert.match(allText(s), /I can't see the run\./);
  assert.equal(cardsOf(s, "result").length, 0);
});

test("FDS-11 a plan-limit stop shows Paused and the word resume", async () => {
  const stopped = resultCard({ outcome: "partial", stopped: true, stop_reason: "plan-limit", totals: { tokens: 0, rounds: 1 }, elapsed_min: 3 }, { gates: [] });
  let n = 0;
  const runner = spy({ submit: () => ({ id: "x" }), status: () => (n++ < 1 ? { state: "building" } : { state: "partial", reason: "plan-limit" }), result: () => stopped });
  const f = await make(runner);
  const s = await f.settle(await tap(f, await tap(f, await toRestate(f, FULL), "Looks right"), RUN_NOW), { maxPolls: 10 });
  assert.match(allText(s), /Paused/);
  assert.match(allText(s), /resume/i);
});

test("FDS-12 the result card: about 7 min, tokens not measured, gate lines, Phone proof pending, never 'runs on a phone'", async () => {
  const f = await make(fake(resultCard(RECEIPT(7.4), GATES)));
  const s = await f.settle(await tap(f, await tap(f, await toRestate(f, FULL), "Looks right"), RUN_NOW), { maxPolls: 30 });
  const lines = last(s).lines;
  assert.equal(last(s).step, "result");
  assert.ok(lines.includes("about 7 min"), lines.join(" | "));
  assert.ok(lines.includes("tokens: not measured"));
  assert.ok(lines.includes("Phone proof pending."));
  assert.ok(lines.some((l) => /pass/.test(l) && /typecheck/.test(l)));
  assert.ok(!lines.some((l) => /phone-proof/.test(l))); // UX-R7: the phone line is told once, by "Phone proof pending."
  assert.doesNotMatch(allText(s), /runs? on (a )?phones?/i);
  const g = await make(fake(resultCard(RECEIPT(0.4), GATES)));
  const t = await g.settle(await tap(g, await tap(g, await toRestate(g, FULL), "Looks right"), RUN_NOW), { maxPolls: 30 });
  assert.ok(last(t).lines.includes("under a minute"));
});

test("FDS-13 an idea needing accounts and payments gives a No card with 1 reason and queues 0; the smaller version queues 1", async () => {
  const r = fake();
  const f = await make(r);
  const s = await tap(f, await send(f, f.start(), TOO_BIG), RUN_NOW);
  assert.equal(r.submits.length, 0);
  assert.equal(s.queued, 0);
  const no = cardsOf(s, "no")[0];
  assert.equal(no.kind, "InfoCard");
  assert.equal(no.tone, "warning");
  assert.equal(no.lines.length, 1);
  assert.match(no.lines[0], /sign-in and payments/); // FDP-8 (M6.3): the reason says "sign-in", not "accounts", and is shown at send
  assert.equal(last(s).step, "no-choice");
  assert.equal(last(s).kind, "ChoiceButtons");
  assert.ok(last(s).buttons.includes("Try the smaller version"));
  const t = await tap(f, s, "Try the smaller version");
  assert.equal(r.submits.length, 1);
  assert.equal(t.queued, 1);
  const t2 = await tap(f, t, "Try the smaller version");
  assert.equal(r.submits.length, 1, "the smaller version is submitted once");
  assert.equal(t2.queued, 1);
});

// ---- FDS-14, FDS-15 ----
test("FDS-14 a secret in the text gets the refusal, no restatement card, and the value is in no card or state", async () => {
  const r = fake();
  const f = await make(r);
  for (const text of [`Build me a pantry app. The key is ${SECRET} ok.`, `a pantry app\n${SECRET}`]) {
    const s = await send(f, f.start(), text);
    assert.equal(cardsOf(s, "restate").length, 0);
    assert.equal(last(s).step, "refused");
    assert.equal(last(s).kind, "InfoCard");
    assert.ok([last(s).text, ...last(s).lines].includes(REFUSAL_SECRET));
    assert.ok(!JSON.stringify(s).includes(SECRET), "the secret is stored nowhere in the state");
    assert.equal(s.queued, 0);
  }
  assert.equal(r.submits.length, 0);
});

test("FDS-14 a secret typed as an answer or saved in Fix it is refused, the question stays, and nothing stores the value", async () => {
  const r = fake();
  const f = await make(r);
  const q = await toFirstQuestion(f, PANTRY);
  const s = await f.step(q, { type: "answer", text: `it works with ${SECRET}` });
  assert.match(allText(s), /That looks like a key or password\. Remove it and send again\./);
  assert.ok(!JSON.stringify(s).includes(SECRET));
  assert.equal(last(s).step, "question");
  const fix = await tap(f, await toRestate(f, PANTRY), "Fix it");
  const values = Object.fromEntries(last(fix).fields.map((x) => [x.id, x.value]));
  const t = await f.step(fix, { type: "save", values: { ...values, problem: SECRET } });
  assert.ok(!JSON.stringify(t).includes(SECRET));
  assert.equal(r.submits.length, 0);
});

test("FDS-15 a sender who is not allowed, and an empty allowed list, both get the refusal and 0 queue writes", async () => {
  for (const opts of [{ sender: "someone-else", allowedSenders: ["demo"] }, { sender: "demo", allowedSenders: [] }]) {
    const r = fake();
    const f = await make(r, opts);
    const s = await send(f, f.start(), PANTRY);
    assert.equal(last(s).step, "refused");
    assert.ok([last(s).text, ...last(s).lines].includes(REFUSAL_SENDER));
    assert.equal(s.queued, 0);
    assert.equal(r.submits.length, 0);
  }
});

// ---- boundaries, empty states, runner failures ----
test("boundary: 20,480 bytes is accepted, 20,481 bytes gets the too-long card and 0 crashes, 0 queued", async () => {
  const pad = (n) => `${PANTRY} `.padEnd(n, "x");
  assert.equal(new TextEncoder().encode(pad(20480)).length, 20480);
  const r = fake();
  const f = await make(r);
  const ok = await send(f, f.start(), pad(20480));
  assert.equal(last(ok).step, "restate");
  const over = await send(f, f.start(), pad(20481));
  assert.equal(last(over).step, "refused");
  assert.ok([last(over).text, ...last(over).lines].includes(TOO_LONG));
  assert.equal(over.queued, 0);
  assert.equal(r.submits.length, 0);
});

test("boundary: size is counted in bytes, not characters (5,128 characters, 20,488 bytes -> too long)", async () => {
  const f = await make();
  const text = `Pantry. ${"\u{1F955}".repeat(5120)}`;
  assert.ok([...text].length < 20480 && new TextEncoder().encode(text).length > 20480);
  const s = await send(f, f.start(), text);
  assert.ok([last(s).text, ...last(s).lines].includes(TOO_LONG));
});

test("boundary: non-ASCII and emoji text makes a restatement card without a crash and never a blank card", async () => {
  const f = await make();
  const s = await send(f, f.start(), "Una lista de café ☕ para mi mamá. Puede añadir platos \u{1F955}.");
  assert.equal(last(s).step, "restate");
  assert.match(JSON.stringify(last(s).fields), /mi mamá/);
  const blank = await send(f, f.start(), "\u{1F955}\u{1F955}");
  assert.notEqual(last(blank).step, "restate", "text with no letters or digits is not an idea");
  assert.ok(last(blank).text.length > 0);
});

test("empty state: a poll with nothing running, and Start over from a result, return to a lone first card", async () => {
  const r = fake();
  const f = await make(r);
  const s0 = f.start();
  const p = await f.step(s0, { type: "poll" });
  assert.deepEqual(stepsOf(p), ["first"]);
  let s = await f.settle(await tap(f, await tap(f, await toRestate(f, FULL), "Looks right"), RUN_NOW), { maxPolls: 30 });
  s = await tap(f, s, "Start over");
  assert.equal(last(s).step, "first");
  assert.equal(last(s).readOnly, false);
  s = await f.settle(await tap(f, await tap(f, await send(f, s, FULL), "Looks right"), RUN_NOW), { maxPolls: 30 });
  assert.equal(r.submits.length, 2, "each run queues its own idea once");
});

test("runner failure: a runner that throws on submit shows 'Something went wrong sending it.' and queues 0", async () => {
  const f = await make({ submit() { throw new Error("boom"); }, status() { return { state: "queued" }; }, result() { return null; } });
  const s = await tap(f, await tap(f, await toRestate(f, FULL), "Looks right"), RUN_NOW);
  assert.match(allText(s), /Something went wrong sending it\./);
  assert.equal(s.queued, 0);
});

test("runner failure: a result that never arrives within maxPolls shows 'Still running: not finished yet.'", async () => {
  const f = await make(fake(CARD, ["queued", "building"]));
  const s = await f.settle(await tap(f, await tap(f, await toRestate(f, FULL), "Looks right"), RUN_NOW), { maxPolls: 4 });
  assert.match(allText(s), /Still running: not finished yet\./);
  assert.equal(cardsOf(s, "result").length, 0);
});

test("purity: the flow never mutates a state it was given, and replaying the same events gives the same cards", async () => {
  const f = await make();
  const s0 = f.start();
  const before = JSON.stringify(s0);
  const s1 = await send(f, s0, PANTRY);
  assert.equal(JSON.stringify(s0), before);
  const g = await make();
  const t1 = await send(g, g.start(), PANTRY);
  assert.deepEqual(t1.cards.map(({ id, ...c }) => c), s1.cards.map(({ id, ...c }) => c));
});

test("purity: flow.ts imports no React, no React Native, no Building Blocks and no node I/O, and reads no real clock or randomness", () => {
  const src = readFileSync(new URL("../src/flow.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /from\s+["'](?:react|react-native|@holroyd\/building-blocks|node:[^"']+|fs|path)["']/);
  assert.doesNotMatch(src, /Date\.now\(|new Date\(\s*\)|Math\.random\(|\bfetch\(|localStorage|process\.env/);
  assert.match(src, /mvp-front-door/, "the flow is built on the contract, not a copy of it");
});

// ---- UX-R1 / UX-R3: Left out and I assumed move off the timeline card onto the RESULT card ----
const RECEIPT_WITH_GATES = { ...RECEIPT(5), gates: [{ name: "typecheck", status: "pass", detail: "" }, { name: "phone-proof", status: "pending", detail: "" }] };
async function resultFor(runner, text, { skip = false } = {}) {
  const f = await make(runner);
  let s = await tap(f, await toRestate(f, text), "Looks right");
  if (skip) s = await skipAll(f, s);
  s = await f.settle(await tap(f, s, RUN_NOW), { maxPolls: 30 });
  assert.equal(last(s).step, "result");
  return last(s);
}
const leftOutLine = (c) => c.lines.filter((l) => /^Left out:/.test(l));
const assumedText = (c) => c.lines.join("\n");

test("UX-R1 the result card carries one 'Left out:' line with the Not in v1 items (the idea said: sharing)", async () => {
  for (const runner of [fake(), fake(RECEIPT_WITH_GATES)]) {
    const c = await resultFor(runner, FULL);
    const lines = leftOutLine(c);
    assert.equal(lines.length, 1, c.lines.join(" | "));
    assert.match(lines[0], /sharing/);
    assert.doesNotMatch(lines[0], /I assumed/);
    assert.ok(!c.lines.some((l) => /^I assumed/.test(l)), "nothing was assumed, so no I assumed line");
  }
});

test("UX-R3 an 'I assumed' line is its own line on the result card and never inside the 'Left out:' line", async () => {
  for (const runner of [fake(), fake(RECEIPT_WITH_GATES)]) {
    const c = await resultFor(runner, PANTRY, { skip: true });
    const lines = leftOutLine(c);
    assert.equal(lines.length, 1, c.lines.join(" | "));
    assert.doesNotMatch(lines[0], /I assumed/);
    assert.match(lines[0], /sign-in/);
    const assumed = c.lines.filter((l) => /^I assumed/.test(l));
    assert.ok(assumed.length >= 1, `an I assumed line on the result card: ${c.lines.join(" | ")}`);
    assert.match(assumedText(c), /success means you can finish the main task in under a minute/);
    assert.ok(!assumed.some((l) => /^Left out:/.test(l)));
  }
});
