// M6 red tests for the front door polish (docs/product/SPEC-FRONT-DOOR-POLISH.md: FDP-2, 3, 4, 5, 6, 7, 8, 10, 12, 14) on the pure
// flow and the chat adapter. Exact strings come from docs/product/COPY-FRONT-DOOR.md (COPY-n). Written by qa-tdd before the build.
// Browser tests (FDP-1, FDP-2 on screen, FDP-3 on screen, FDP-13, Copy feedback) are in tests/front-door-polish-layout.test.mjs.
//
// PINS (the spec leaves these open; the engineer builds exactly this, or asks qa-tdd before changing it):
//   Examples: the first card (step "first", kind InfoCard, input: true) lists the three example sentences (COPY-4, 5, 6) in its
//     `buttons`, in that order, and has NO primary (they are peers; FDP-5's list of primaries does not name this card).
//     A tap on an example label is the same as sending that sentence: it reaches the restate card. onSend still accepts text on the
//     first card although it now has buttons. The adapter shows them as ChoiceButtons (eventFor already maps a typed label to a tap).
//   Placeholders: every flow card carries `placeholder` (string). first = COPY-2; question = COPY-3b; restate, assumed, settings
//     (all three keys) and result = COPY-3c; running = COPY-3d. After "Add detail" the newest card has COPY-3a and no buttons.
//   Vague card: step "vague", kind InfoCard, tone "warning", text = COPY-13, lines = the two COPY-14 lines, buttons = COPY-15,
//     primary "Add detail". Checked at send, AFTER the too-big check (a too-big idea with no user is too big, not vague).
//     "Add detail" leaves the newest card with buttons [] and the COPY-3a placeholder; onSend accepts the next text on step "vague"
//     and reads it as a fresh idea (restate card). "Start over" gives the first card.
//   Too big: at send (no restate card), cards are step "no" (text COPY-16, lines [COPY-17 with the reasons slot]) then "no-choice"
//     (kind ChoiceButtons, text COPY-18, buttons COPY-19, primary "Try the smaller version"). Reasons map: accounts -> "sign-in",
//     payments -> "payments", backend -> "a server and a database"; two join with " and ", three read "a, b and c".
//   Result card (pretend receipt, pretend: true): text COPY-7; `file` = the exact toIdeaFile text of the run (equals what the runner
//     was sent when settings are off); buttons "Copy idea file", "Change the idea", "Start over"; primary "Copy idea file"; lines
//     include COPY-11 and no Time / Rounds / Checks / tokens / "Demo:" line.
//   Copy: createFlow({ clipboard: { writeText(text) -> Promise } }). A tap on "Copy idea file" (a) writes `file` once, (b) adds no card,
//     (c) sets card.copiedAt = now() on success; on a rejected write or no clipboard it adds COPY-10's failure line to the card.
//     flow.ts exports COPY_FEEDBACK_MS = 2000 and copyButtonLabel(card, nowMs): "Copied" while nowMs - copiedAt < 2000, else "Copy idea file".
//     The adapter takes the same `clipboard` option, calls it once on the "Copy idea file" message and emits an event whose text says
//     "Copied" (or the failure line). The label swap on the real button is checked in the browser file.
//   Settings output card: text "Full app or a quick web prototype?", lines exactly [DEFAULTS_LINE] (no "Coming later"), buttons
//     {Full app, Quick web prototype, "Use defaults and run"} with "Use defaults and run" the primary (still last, FDX-UX-R3). The adapter
//     marks that choice primary and no longer quiet; the stack card keeps its quiet Use defaults and first-option primary.
//   Primary rule (FDP-5): every card with 2+ buttons on the covered path has card.primary in its buttons, and the adapter's ChoiceButtons
//     payload has exactly one choice with primary: true, the same label. Covered: restate, question, assumed, settings (output, stack),
//     vague, no-choice, pretend result. Not covered (spec silent, QA-R2): the Fix it card, a stalled running card, a non-pretend result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { fakeRunner } from "../../../tools/mvp-front-door.mjs";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.\\w+$/.test(spec)) return next(spec + ".ts", ctx); throw e; }
}`));

const T = 1_700_000_000_000;
let clock = T;
const now = () => clock;
const EX = [
  "A pantry list for my wife that can add items, check them off and show what we are low on.",
  "A habit tracker for my own mornings that can log a habit, show a weekly streak and remind me at night.",
  "A job-site timesheet for my small crew that can record start times, list hours per job and total each week.",
];
const SCRIPT = ["queued", "specifying", "building", "checking", "done"];
const DEMO = { idea: "demo", outcome: "complete", stopped: false, stop_reason: null, totals: { tokens: 0, rounds: null }, elapsed_min: null, dependencies_added: [], outcome_reason: "demo", gates: [], pretend: true };
const C = {
  sub: "Describe an app. A pretend pipeline acts out the build and gives you an idea file.",
  own: "Or describe your own idea", detail: "Say who it is for and what it does", answer: "Type your answer, or tap Skip", above: "Tap a button above", running: "Running. Nothing to type yet",
  head: "Your idea file is ready", heading: "Idea file", note: "Pretend run: the steps were acted out, so no app was built and no timing, token count or check is real.",
  failed: "Could not copy. Select the text and copy it yourself.",
  vagueHead: "I need a bit more", vague1: "I could not tell who it is for or what it should do.",
  vague2: "Try one sentence, like: A pantry list for my wife that can add items, check them off and show what we are low on.",
  bigHead: "This is too big for a first version",
  smaller: "I can write up a smaller first version that leaves out sign-in, payments, sharing and anything that needs the internet.",
  OUT_TITLE: "Full app or a quick web prototype?", DEFAULTS: "Defaults: Full app, Expo / React Native, hosted by us.", USE: "Use defaults and run",
};
const THREE = "A crew app with sign-in and payments and a database";
const TWO = "A pantry app that needs accounts and payments for my wife.";
const SECRET = "sk-abcdefghijklmnopqrstuvwx";

const flowMod = () => import("../src/flow.ts");
const adapterMod = () => import("../src/front-door.adapter.ts");
function spy(inner) {
  const submits = [];
  return { submits, submit: (t) => { submits.push(t); return inner.submit(t); }, status: (id) => inner.status(id), result: (id) => inner.result(id) };
}
const pretend = () => spy(fakeRunner({ script: SCRIPT, card: DEMO }));
async function make(runner = pretend(), opts = {}) {
  const { createFlow } = await flowMod();
  return createFlow({ runner, sender: "demo", allowedSenders: ["demo"], now, ...opts });
}
const last = (s) => s.cards.at(-1);
const stepsOf = (s) => s.cards.map((c) => c.step);
const send = (f, s, text) => f.step(s, { type: "send", text });
const tap = (f, s, label, cardId) => f.step(s, { type: "tap", label, ...(cardId ? { cardId } : {}) });
const textOf = (c) => [c.text, ...(c.lines ?? [])].join("\n");
async function skipAll(f, s) { while (last(s).step === "question") s = await tap(f, s, "Skip"); return s; }
async function toAssumed(f, text = EX[0]) { return skipAll(f, await tap(f, await send(f, f.start(), text), "Looks right")); }
async function toResult(f, text = EX[0]) {
  const s = await tap(f, await toAssumed(f, text), "Run it now");
  return f.settle(s, { maxPolls: 30 });
}

// ---- FDP-2 examples ----
test("FDP-2 the first card shows the three COPY-4/5/6 sentences as its buttons, word for word, and has no primary", async () => {
  const f = await make();
  const c = last(f.start());
  assert.equal(c.step, "first");
  assert.deepEqual(c.buttons, EX);
  assert.equal(c.primary, undefined, "the examples are peers");
  assert.equal(c.input, true, "typing your own idea still works");
});

for (const [i, text] of EX.entries()) {
  test(`FDP-2 tapping example ${i + 1} sends that sentence and reaches the restate card with Who it is for and What it does, no too-big or vague card, 0 queued`, async () => {
    const r = pretend();
    const f = await make(r);
    const s = await tap(f, f.start(), text);
    assert.deepEqual(stepsOf(s), ["first", "restate"]);
    const labels = last(s).fields.map((x) => x.label);
    assert.ok(labels.includes("Who it is for") && labels.includes("What it does"), labels.join(", "));
    assert.equal(s.queued, 0);
    assert.equal(r.submits.length, 0);
    assert.ok(!stepsOf(s).some((x) => ["no", "no-choice", "vague", "refused"].includes(x)));
  });
}

test("FDP-2 typing a sentence on the first card still works now that the card has buttons", async () => {
  const f = await make();
  assert.deepEqual(stepsOf(await send(f, f.start(), EX[1])), ["first", "restate"]);
});

test("FDP-2 edge: two taps on examples in the same moment, or a second example tap after the first, add one restate card and queue nothing twice", async () => {
  const r = pretend();
  const f = await make(r);
  const start = f.start();
  const both = await Promise.all([tap(f, start, EX[0]), tap(f, start, EX[0])]);
  for (const s of both) assert.deepEqual(stepsOf(s), ["first", "restate"]);
  const after = await tap(f, both[0], EX[1]); // the first card is old now; its button does nothing
  assert.equal(JSON.stringify(after), JSON.stringify(both[0]));
  assert.equal(r.submits.length, 0);
  const done = await f.settle(await tap(f, await skipAll(f, await tap(f, both[0], "Looks right")), "Run it now"), { maxPolls: 30 });
  assert.equal(r.submits.length, 1);
  assert.equal(done.queued, 1);
});

test("FDP-2 none of the three examples is vague or too big on the contract", async () => {
  const f = await make();
  for (const text of EX) assert.equal(last(await send(f, f.start(), text)).step, "restate", text);
});

// ---- FDP-3 placeholders ----
test("FDP-3 the composer placeholder per step: first, question, restate, assumed, settings, running and result", async () => {
  const f = await make(pretend(), { settings: {} });
  let s = f.start();
  assert.equal(last(s).placeholder, C.own);
  s = await send(f, s, EX[0]);
  assert.equal(last(s).placeholder, C.above, "restate");
  s = await tap(f, s, "Looks right");
  assert.equal(last(s).step, "question");
  assert.equal(last(s).placeholder, C.answer, "question");
  s = await skipAll(f, s);
  assert.equal(last(s).placeholder, C.above, "assumed");
  s = await tap(f, s, "Run it now");
  for (const key of ["output"]) { assert.equal(last(s).settingKey, key); assert.equal(last(s).placeholder, C.above, `settings ${key}`); }
  s = await tap(f, s, "Full app");
  assert.equal(last(s).placeholder, C.above, "settings stack");
  s = await tap(f, s, "Expo / React Native");
  assert.equal(last(s).placeholder, C.above, "settings hosting");
  s = await tap(f, s, "Hosted by us");
  assert.equal(last(s).step, "running");
  assert.equal(last(s).placeholder, C.running);
  s = await f.settle(s, { maxPolls: 30 });
  assert.equal(last(s).step, "result");
  assert.equal(last(s).placeholder, C.above, "result");
});

test("FDP-3 every string of COPY-1, 2, 3, 7, 9, 11, 13, 16, 18, 19 is in the app source exactly as the COPY doc has it (FDP-12 claim parity)", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const doc = readFileSync(new URL("../../../docs/product/COPY-FRONT-DOOR.md", import.meta.url), "utf8");
  const src = readdirSync(new URL("../src/", import.meta.url)).filter((n) => /\.(ts|tsx)$/.test(n)).map((n) => readFileSync(new URL(`../src/${n}`, import.meta.url), "utf8")).join("\n");
  const ids = ["COPY-1", "COPY-2", "COPY-7", "COPY-11", "COPY-13", "COPY-16", "COPY-18"];
  const missing = [];
  for (const id of ids) {
    const m = new RegExp(`${id}[^\\n]*\\n\\n> (.+)`).exec(doc);
    assert.ok(m, `${id} is in the COPY doc`);
    if (!src.includes(m[1])) missing.push(`${id}: ${m[1]}`);
  }
  for (const s of [C.detail, C.answer, C.above, C.running, "Copy idea file", "Try the smaller version", "Add detail"]) if (!src.includes(s)) missing.push(s);
  assert.deepEqual(missing, [], "strings in the COPY doc that the app source does not contain word for word");
});

// ---- FDP-4 result card ----
test("FDP-4 the pretend result card: headline, the exact idea file, the three buttons in order, the pretend note, no time, token or check line", async () => {
  const r = pretend();
  const f = await make(r);
  const s = await toResult(f);
  const c = last(s);
  assert.equal(c.step, "result");
  assert.equal(c.text, C.head);
  assert.equal(c.file, r.submits[0], "the file shown is the exact text the run was given");
  assert.match(c.file, /^# A pantry list\n/);
  assert.deepEqual(c.buttons, ["Copy idea file", "Change the idea", "Start over"]);
  assert.equal(c.primary, "Copy idea file");
  assert.ok(c.lines.includes(C.note), c.lines.join(" | "));
  assert.doesNotMatch(c.lines.join("\n"), /Time:|Rounds:|Checks:|tokens|Demo:|about \d+ min|pass /i);
  assert.doesNotMatch(JSON.stringify(s.cards), /Pretend run finished|No app was built\./);
});

test("FDP-4 on the adapter the result shows the headline, a heading 'Idea file' over the exact file, the note under the file, then the buttons", async () => {
  const { partsOf } = await adapterMod();
  const s = await toResult(await make());
  const parts = partsOf(last(s));
  assert.equal(parts[0].kind, "InfoCard");
  assert.equal(parts[0].payload.title, C.head);
  const fileAt = parts.findIndex((p) => p.kind === "InfoCard" && p.payload.title === C.heading);
  assert.ok(fileAt > 0, "an InfoCard titled Idea file");
  assert.equal(parts[fileAt].payload.body, last(s).file, "the body is the file, whole and uncut");
  const noteAt = parts.findIndex((p) => p.kind === "InfoCard" && JSON.stringify(p.payload).includes(C.note));
  assert.ok(noteAt > fileAt, "the note comes after the file");
  const buttons = parts.at(-1);
  assert.equal(buttons.kind, "ChoiceButtons");
  assert.deepEqual(buttons.payload.choices.map((x) => x.label), ["Copy idea file", "Change the idea", "Start over"]);
});

test("FDP-4 the old headline 'Pretend run finished. No app was built.' is nowhere in the app source", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const src = readdirSync(new URL("../src/", import.meta.url)).map((n) => readFileSync(new URL(`../src/${n}`, import.meta.url), "utf8")).join("\n");
  assert.doesNotMatch(src, /Pretend run finished\. No app was built\./);
});

test("FDP-4 Copy idea file writes the file once, adds no card, and the label reads Copied for 2000 ms (boundaries 1999 and 2000)", async () => {
  const { copyButtonLabel, COPY_FEEDBACK_MS } = await flowMod();
  const writes = [];
  const f = await make(pretend(), { clipboard: { writeText: async (t) => { writes.push(t); } } });
  const s = await toResult(f);
  clock = T + 5000;
  const after = await tap(f, s, "Copy idea file");
  assert.deepEqual(writes, [last(s).file]);
  assert.equal(after.cards.length, s.cards.length, "no new card");
  assert.equal(after.queued, s.queued);
  assert.equal(last(after).copiedAt, T + 5000);
  assert.equal(COPY_FEEDBACK_MS, 2000);
  assert.equal(copyButtonLabel(last(after), T + 5000), "Copied");
  assert.equal(copyButtonLabel(last(after), T + 6999), "Copied");
  assert.equal(copyButtonLabel(last(after), T + 7000), "Copy idea file");
  assert.equal(copyButtonLabel(last(s), T + 5000), "Copy idea file", "never copied");
  assert.ok(!last(after).lines.includes(C.failed));
  clock = T;
});

test("FDP-4 with the clipboard blocked or missing the card says to select and copy it yourself, and the label stays Copy idea file", async () => {
  const { copyButtonLabel } = await flowMod();
  for (const opts of [{ clipboard: { writeText: async () => { throw new Error("denied"); } } }, {}]) {
    const f = await make(pretend(), opts);
    const s = await toResult(f);
    const after = await tap(f, s, "Copy idea file");
    assert.ok(last(after).lines.includes(C.failed), last(after).lines.join(" | "));
    assert.equal(copyButtonLabel(last(after), clock), "Copy idea file");
    assert.equal(after.cards.length, s.cards.length);
  }
});

test("FDP-4 Copy stores nothing: the state and the card carry the file only in `file`, and no storage API is touched by the flow or adapter source", async () => {
  const { readFileSync } = await import("node:fs");
  for (const n of ["flow.ts", "front-door.adapter.ts", "cards.ts"]) {
    assert.doesNotMatch(readFileSync(new URL(`../src/${n}`, import.meta.url), "utf8"), /localStorage|sessionStorage|AsyncStorage|indexedDB/, n);
  }
});

test("FDP-4 the adapter copies on the 'Copy idea file' message: one clipboard write, a 'Copied' event, and the failure line when it is blocked", async () => {
  const { createFrontDoorAdapter } = await adapterMod();
  const msg = (i, text) => ({ id: String(i), role: "user", parts: [{ type: "text", text }], status: "done", at: 0 });
  const collect = async (g) => { const o = []; for await (const e of g) o.push(e); return o; };
  for (const ok of [true, false]) {
    const writes = [];
    const clipboard = { writeText: async (t) => { writes.push(t); if (!ok) throw new Error("denied"); } };
    const runner = pretend();
    const adapter = createFrontDoorAdapter({ runner, sender: "demo", allowedSenders: ["demo"], now, sleep: async () => undefined, clipboard });
    const signal = new AbortController().signal;
    const m = [msg(1, EX[0])];
    await collect(adapter.stream({ messages: m, signal }));
    for (const next of ["Looks right", "Skip", "Skip", "Skip"]) { // EX[0] has 3 gaps, so 3 questions
      m.push(msg(m.length + 1, next));
      await collect(adapter.stream({ messages: m, signal }));
    }
    m.push(msg(m.length + 1, "Run it now"));
    await collect(adapter.stream({ messages: m, signal }));
    m.push(msg(m.length + 1, "Copy idea file"));
    const ev = await collect(adapter.stream({ messages: m, signal }));
    assert.equal(writes.length, 1);
    assert.equal(writes[0], runner.submits[0]);
    const seen = JSON.stringify(ev);
    if (ok) assert.match(seen, /Copied/); else assert.ok(seen.includes(C.failed), seen);
  }
});

// ---- FDP-5 / FDP-6 ----
function labelsOf(parts) { return parts.filter((p) => p.kind === "ChoiceButtons").flatMap((p) => p.payload.choices); }
async function checkPrimary(card, want) {
  const { partsOf } = await adapterMod();
  assert.ok(card.buttons.length >= 2, `${card.step} has 2+ buttons`);
  assert.equal(card.primary, want, `${card.step}: flow primary`);
  const choices = labelsOf(partsOf(card));
  assert.equal(choices.filter((c) => c.primary === true).length, 1, `${card.step}: exactly one primary on the adapter (${JSON.stringify(choices.map((c) => [c.label, c.primary]))})`);
  assert.equal(choices.find((c) => c.primary === true)?.label, want, `${card.step}: adapter primary label`);
}

test("FDP-5 the restate, question, assumed and pretend result cards each have exactly one primary, on the flow and on the adapter", async () => {
  const f = await make();
  let s = await send(f, f.start(), EX[0]);
  await checkPrimary(last(s), "Looks right");
  s = await tap(f, s, "Looks right");
  await checkPrimary(last(s), "Skip");
  s = await skipAll(f, s);
  await checkPrimary(last(s), "Run it now");
  s = await f.settle(await tap(f, s, "Run it now"), { maxPolls: 30 });
  await checkPrimary(last(s), "Copy idea file");
});

test("FDP-5 the vague and too-big cards have one primary: Add detail, Try the smaller version", async () => {
  const f = await make();
  await checkPrimary(last(await send(f, f.start(), "app")), "Add detail");
  await checkPrimary(last(await send(f, f.start(), THREE)), "Try the smaller version");
});

test("FDP-6 the output settings card: short title, the defaults line apart, no Coming later, Use defaults and run is the primary with the two other buttons", async () => {
  const f = await make(pretend(), { settings: {} });
  const s = await tap(f, await toAssumed(f), "Run it now");
  const c = last(s);
  assert.equal(c.settingKey, "output");
  assert.equal(c.text, C.OUT_TITLE);
  assert.deepEqual(c.lines, [C.DEFAULTS]);
  assert.doesNotMatch(JSON.stringify(c), /Coming later|Before it runs/);
  assert.deepEqual([...c.buttons].sort(), ["Full app", "Quick web prototype", C.USE].sort());
  assert.equal(c.buttons.length, 3);
  const { partsOf } = await adapterMod();
  const choices = labelsOf(partsOf(c));
  assert.equal(choices.filter((x) => x.primary).map((x) => x.label).join(), C.USE);
  assert.ok(!choices.some((x) => x.variant === "quiet"), "Use defaults is not quiet on the output card");
  assert.equal(partsOf(c).find((p) => p.kind === "ChoiceButtons").payload.prompt, `${C.OUT_TITLE}\n${C.DEFAULTS}`, "the defaults line is its own line");
  const stack = last(await tap(f, s, "Full app"));
  await checkPrimary(stack, "Expo / React Native");
  const sc = labelsOf(partsOf(stack));
  assert.deepEqual(sc.filter((x) => x.variant === "quiet").map((x) => x.label), [C.USE], "the stack card keeps its quiet Use defaults");
});

test("FDP-6 tapping Use defaults and run queues exactly one run, even tapped twice in the same moment", async () => {
  const r = pretend();
  const f = await make(r, { settings: {} });
  const s = await tap(f, await toAssumed(f), "Run it now");
  await Promise.all([tap(f, s, C.USE), tap(f, s, C.USE)]);
  assert.equal(r.submits.length, 1);
});

// ---- FDP-7 vague ----
for (const text of ["app", "a thing"]) {
  test(`FDP-7 the input ${JSON.stringify(text)} gives the I-need-a-bit-more card with Add detail and Start over, and none of the restate words`, async () => {
    const r = pretend();
    const f = await make(r);
    const s = await send(f, f.start(), text);
    assert.deepEqual(stepsOf(s), ["first", "vague"]);
    const c = last(s);
    assert.equal(c.kind, "InfoCard");
    assert.equal(c.tone, "warning");
    assert.equal(c.text, C.vagueHead);
    assert.deepEqual(c.lines, [C.vague1, C.vague2]);
    assert.deepEqual(c.buttons, ["Add detail", "Start over"]);
    assert.equal(c.primary, "Add detail");
    assert.doesNotMatch(textOf(c) + c.buttons.join(), /Not said|Works when|Looks right|Fix it|Run it now/);
    assert.equal(s.queued, 0);
    assert.equal(r.submits.length, 0);
  });
}

test("FDP-7 Add detail shows the vague placeholder and the next typed text is read as a fresh idea; Start over gives the first card", async () => {
  const f = await make();
  const v = await send(f, f.start(), "app");
  const detail = await tap(f, v, "Add detail");
  assert.equal(last(detail).placeholder, C.detail);
  assert.deepEqual(last(detail).buttons, []);
  assert.ok(!textOf(last(detail)).includes("Looks right"));
  const fresh = await send(f, detail, EX[2]);
  assert.equal(last(fresh).step, "restate");
  assert.equal(last(fresh).fields.find((x) => x.id === "user").value, "my small crew");
  assert.equal(last(await tap(f, v, "Start over")).step, "first");
});

test("FDP-7 counter-case: a user with no features ('A pantry list for my wife') is not vague and reaches the restate card", async () => {
  const f = await make();
  assert.equal(last(await send(f, f.start(), "A pantry list for my wife")).step, "restate");
});

test("FDP-7 a feature with no user ('A tracker that can log a habit') is not vague either", async () => {
  const f = await make();
  const s = await send(f, f.start(), "A tracker that can log a habit, show a streak and send a reminder.");
  assert.equal(last(s).step, "restate");
});

// ---- FDP-8 too big ----
test("FDP-8 'sign-in and payments and a database' is too big at send: no restate card, the warning, the smaller-version line, buttons and one primary", async () => {
  const r = pretend();
  const f = await make(r);
  const s = await send(f, f.start(), THREE);
  assert.deepEqual(stepsOf(s), ["first", "no", "no-choice"]);
  const [no, choice] = s.cards.slice(1);
  assert.equal(no.kind, "InfoCard");
  assert.equal(no.tone, "warning");
  assert.equal(no.text, C.bigHead);
  assert.deepEqual(no.lines, ["It needs sign-in, payments and a server and a database, which is more than a first version can do."]);
  assert.equal(choice.kind, "ChoiceButtons");
  assert.equal(choice.text, C.smaller);
  assert.deepEqual(choice.buttons, ["Try the smaller version", "Start over"]);
  assert.equal(choice.primary, "Try the smaller version");
  assert.doesNotMatch(JSON.stringify(s.cards), /accounts|backend|I'd skip this one|Looks right/);
  assert.equal(s.queued, 0);
  assert.equal(r.submits.length, 0);
});

test("FDP-8 two reasons read 'sign-in and payments'", async () => {
  const f = await make();
  const s = await send(f, f.start(), TWO);
  assert.deepEqual(stepsOf(s), ["first", "no", "no-choice"]);
  assert.deepEqual(s.cards[1].lines, ["It needs sign-in and payments, which is more than a first version can do."]);
});

test("FDP-8 Try the smaller version queues exactly one run (also when tapped twice) and writes the left-out list into the idea", async () => {
  const r = pretend();
  const f = await make(r);
  const s = await send(f, f.start(), THREE);
  const [a] = await Promise.all([tap(f, s, "Try the smaller version"), tap(f, s, "Try the smaller version")]);
  assert.equal(r.submits.length, 1);
  assert.equal(a.queued, 1);
  assert.match(r.submits[0], /Not in v1: sign-in, payments, sharing and anything that needs the internet/);
});

test("FDP-8 the three examples never trigger the too-big card", async () => {
  const f = await make();
  for (const text of EX) assert.ok(!stepsOf(await send(f, f.start(), text)).includes("no"), text);
});

test("FDP-8 a refused text (a key, or too long) is the refused card, not the too-big or vague card", async () => {
  const f = await make();
  assert.equal(last(await send(f, f.start(), `my key is ${SECRET} and payments and sign-in`)).step, "refused");
  assert.equal(last(await send(f, f.start(), "?!?!")).step, "refused");
  assert.equal(last(await send(f, f.start(), "a".repeat(20_481))).step, "refused");
});

// ---- FDP-14 empty ----
test("FDP-14 empty or whitespace-only input sends nothing and shows no vague card (flow and adapter)", async () => {
  const f = await make();
  const start = f.start();
  for (const blank of ["", " ", "   ", "\n\t "]) {
    const s = await send(f, start, blank);
    assert.equal(JSON.stringify(s), JSON.stringify(start), JSON.stringify(blank));
  }
  const { createFrontDoorAdapter } = await adapterMod();
  const adapter = createFrontDoorAdapter({ runner: pretend(), sender: "demo", allowedSenders: ["demo"], now, sleep: async () => undefined });
  const events = [];
  for await (const e of adapter.stream({ messages: [{ id: "1", role: "user", parts: [{ type: "text", text: "   " }], status: "done", at: 0 }], signal: new AbortController().signal })) events.push(e);
  assert.doesNotMatch(JSON.stringify(events), /I need a bit more|too big|Looks right/);
});

// ---- FDP-10 run rows ----
test("FDP-10 the timeline rows read Done once the next state starts, Working on the current one and Waiting after, never 'Queued: Working' later", async () => {
  const { createFrontDoorAdapter } = await adapterMod();
  const msg = (i, text) => ({ id: String(i), role: "user", parts: [{ type: "text", text }], status: "done", at: 0 });
  const adapter = createFrontDoorAdapter({ runner: pretend(), sender: "demo", allowedSenders: ["demo"], now, sleep: async () => undefined });
  const signal = new AbortController().signal;
  const collect = async (g) => { const o = []; for await (const e of g) o.push(e); return o; };
  await collect(adapter.stream({ messages: [msg(1, EX[0])], signal }));
  await collect(adapter.stream({ messages: [msg(1, EX[0]), msg(2, "Run it now")], signal }));
  const msgs = [msg(1, EX[0]), msg(2, "Run it now")];
  const ev = await collect(adapter.stream({ messages: msgs, signal })); // a retry replays the same events
  const bodies = ev.filter((e) => (e.type === "component" || e.type === "component-update") && e.payload?.title === "Run timeline").map((e) => e.payload.body.split("\n"));
  assert.ok(bodies.length >= 3, `timeline updates seen: ${bodies.length}`);
  const rowsOf = (b) => Object.fromEntries(b.filter((l) => /^(Queued|Specifying|Building|Checking|Done):/.test(l)).map((l) => l.split(": ")));
  const second = bodies.map(rowsOf).find((r) => r.Specifying === "Working");
  assert.ok(second, `a state where Specifying is Working: ${JSON.stringify(bodies)}`);
  assert.equal(second.Queued, "Done");
  for (const k of ["Building", "Checking", "Done"]) assert.equal(second[k], "Waiting", k);
  let seenSpecifying = false;
  for (const b of bodies.map(rowsOf)) {
    if (b.Specifying === "Working" || b.Specifying === "Done") seenSpecifying = true;
    if (seenSpecifying) assert.notEqual(b.Queued, "Working", "Queued is Done after the second state");
  }
});
