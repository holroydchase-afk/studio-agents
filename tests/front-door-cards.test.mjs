// M4.2 red tests for FDT-3..9 (plus the model part of FDT-12/13/23 and the boundary set) on the two pure card models.
// Docs: docs/product/SPEC-FRONT-DOOR-TOPBAR.md sections 3.1, 3.2, 4, 6. Written by qa-tdd before the build:
// red until apps/front-door/src/cards.ts exists. Loaded the way apps/front-door/tests/flow.test.mjs loads flow.ts
// (a direct dynamic import of the .ts; Node strips the types).
//
// The API these tests pin (the engineer builds exactly this; ask qa-tdd before changing it). Pure: no React, no I/O, no clock,
// no random. Imports only from ../../../tools/. Never mutates its inputs. Never throws on a bad ledger, stage or idea file.
//
//   timelineCard(ledger, ideaFile, opts = {}) -> card
//     ledger   = the JSON of `pipeline-run status --json` (M4.1): { stopped, stop_reason, stages: { "staff-pm", "tests-pre", "build",
//                "verify", "pr": { state: pending|started|done|skipped, model, tokens, rounds, started_at, finished_at,
//                duration_min (raw minutes or null), duration_reason } } }. Any other value (null, a string, {}) is "no ledger yet".
//     ideaFile = the text of ideas/<id>/README.md as toIdeaFile writes it, or any non-string (then nothing is left out).
//     opts     = { stopped?: boolean, stopReason?: string } overrides the ledger's own stopped and stop_reason (the runner's word wins).
//     card = { kind: "timeline", rows, leftOut, assumed, whyStopped }   (UX-R3: assumed is its own list, see below)
//       rows: always 5, in order, one per ledger stage in ledger order (row i is the i-th stage; QA-R2 asks staff-pm to confirm
//             this mapping against STAGE_MAP): [{ label, status, duration }]
//         label    = Queued, Specifying, Building, Checking, Done
//         status   = Waiting (pending) | Working (started) | Done (done) | Skipped (skipped) | "Stopped here" (the first stage that is
//                    not done or skipped, only when the run is stopped) | "I can't read this stage" (missing stage, state not one of the
//                    four, or duration_min that is neither null nor a finite number >= 0)
//         duration = "time not recorded" when duration_min is null or the row is unreadable-or-missing; "under a minute" below 0.5 min
//                    (30 seconds); otherwise `about ${Math.round(min)} min`. Each row rounds on its own; there is no total and no sum.
//       leftOut: string[]. UX-R3 (replaces the older "Not in v1 first, then I assumed" mix): ONLY the "Not in v1" items (inline
//                `Not in v1: a, b, c` split on commas, or a `## Not in v1` heading with `- ` bullets). At most 5 lines, each at
//                most 120 characters, then `and ${total - 5} more` when there are more than 5. None at all is exactly
//                ["Nothing left out."]. An "I assumed" line is never in leftOut.
//       assumed: string[]. UX-R3: each `- ` line under `## I assumed` except the "Nothing: ..." placeholder, in file order, same
//                caps as leftOut (5 lines, 120 characters, then `and ${total - 5} more`). None at all is [] (no placeholder).
//       whyStopped: null when the run is not stopped. Otherwise plan-limit -> "The plan's usage limit was reached. It will resume when
//                the plan allows.", kill-switch -> "Runs are switched off.", anything else the reason clipped to 200 characters and
//                never a key-shaped value (sk- plus 24 letters); a missing reason still gives a non-empty sentence.
//
//   morningCard(receipt, runnerLabel, opts = {}) -> card
//     receipt = the run-receipt JSON (tools/run-receipt.mjs --json) plus optional screenshots [{ src, description, theme }] and
//               optional app_link (an https string). Unreadable receipt: throws Error("I can't read that receipt.") like resultCard.
//     runnerLabel = the config's display label. It is accepted and never shown: the runner line comes from the receipt (FDT-23).
//     card = { kind: "morning", headline, shots, receipt, runLine, phoneLine, actions } with the keys in exactly this order
//       headline  = resultCard(receipt, { gates: receipt.gates }).headline (the contract's headlines stay)
//       shots     = at most 3 of [{ src, description, theme }]; one without a non-empty description is dropped before the cap
//       receipt   = { timeLine, roundsLine, tokensLine, gates, dependencies }, keys in this order
//         timeLine   = receipt.elapsed_min rounded once: "time not recorded" (null, NaN, negative, not a number), "under a minute"
//                      below 0.5, else `about ${Math.round(min)} min`. Never the sum of the stage rows.
//         roundsLine = "1 round" | `${n} rounds` | "rounds not recorded"
//         tokensLine = "tokens: not measured" (0, null, not a number) | `tokens: ${n.toLocaleString("en-US")}`
//         gates      = one `${status} ${name}` string per gate
//         dependencies = [{ name, reason }], reason "reason not given" when empty
//       runLine   = `Run by: ${models}`, the distinct stage models of the receipt in stage order joined with ", ";
//                   "Run by: model not recorded" when there are none
//       phoneLine = resultCard's phoneLine ("Phone proof pending." until the phone-proof gate passes)
//       actions   = ["Start over"], plus "Open the app" (after it) only when app_link is a non-empty string
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resultCard, toIdeaFile } from "../tools/mvp-front-door.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(root, "apps/front-door/src/cards.ts");
async function load() { return import("../apps/front-door/src/cards.ts"); }

const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];
const LABELS = ["Queued", "Specifying", "Building", "Checking", "Done"];
const secs = (s) => s / 60;
const count = (text, needle) => text.split(needle).length - 1;
const PLAN = "The plan's usage limit was reached. It will resume when the plan allows.";
const KEY = "sk-" + "abcdefghijklmnopqrstuvwx";
const CANT = "I can't read this stage";
const NOT_REC = "time not recorded";

function stage(state, min, extra = {}) {
  const row = { state, model: "sonnet", tokens: 0, rounds: 0, started_at: null, finished_at: null, duration_min: min === undefined ? null : min, duration_reason: min == null ? "no times recorded" : null };
  return { ...row, ...extra };
}
// per: array of 5 stage objects, or a function of the index
function ledger(per, extra = {}) {
  const stages = {};
  STAGES.forEach((s, i) => { stages[s] = typeof per === "function" ? per(i) : per[i]; });
  return { lane: "ui", touches: "non-live", stopped: false, stop_reason: null, stages, ...extra };
}
const allDone = (min) => ledger(() => stage("done", min));
// stopped at stage i (0-based): earlier stages done, stage i in `at` state, later ones pending
function stoppedAt(i, reason, at = "started") {
  return ledger((k) => (k < i ? stage("done", 1) : k === i ? stage(at) : stage("pending")), { stopped: true, stop_reason: reason });
}
const GATES = [{ name: "typecheck", status: "pass", detail: "" }, { name: "phone-proof", status: "pending", detail: "" }];
function receipt(over = {}) {
  const stages = {};
  for (const s of STAGES) stages[s] = { state: "done", model: "sonnet", tokens: null, rounds: 0 };
  return { idea: "demo", lane: "ui", touches: "non-live", stopped: false, stop_reason: null, stages, totals: { tokens: 0, rounds: 2 }, elapsed_min: 7.4,
    dependencies_added: [{ name: "left-pad", reason: "" }], gates: GATES, outcome: "complete", outcome_reason: "demo", ...over };
}
function deepFreeze(o) { if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; }
const bullets = (n, p = "item") => Array.from({ length: n }, (_, i) => `- ${p}${i + 1}`).join("\n");
const ideaWithNotIn = (n) => `# Pantry\nUser: my wife\nProblem: she forgets\n\n## Features\n1. add\n\n${n ? `## Not in v1\n${bullets(n, "skip")}\n` : ""}\n## I assumed\n- Nothing: every part is in your words.\n`;

test("FDT-3 the module exists at apps/front-door/src/cards.ts and exports both models", async () => {
  assert.ok(existsSync(SRC), "apps/front-door/src/cards.ts is missing");
  const m = await load();
  assert.equal(typeof m.timelineCard, "function");
  assert.equal(typeof m.morningCard, "function");
});

test("FDT-3 stage durations of 29 and 31 seconds read 'under a minute' and 'about 1 min'", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(ledger((i) => stage("done", i === 2 ? secs(29) : i === 3 ? secs(31) : 1)), "");
  assert.equal(c.rows[2].duration, "under a minute");
  assert.equal(c.rows[3].duration, "about 1 min");
});

test("FDT-3 boundaries 0, 29, 30, 31, 59, 60, 89, 90 seconds round per row", async () => {
  const { timelineCard } = await load();
  const table = [[0, "under a minute"], [29, "under a minute"], [30, "about 1 min"], [31, "about 1 min"], [59, "about 1 min"], [60, "about 1 min"], [89, "about 1 min"], [90, "about 2 min"], [3600, "about 60 min"]];
  for (const [s, want] of table) {
    const c = timelineCard(allDone(secs(s)), "");
    for (const r of c.rows) assert.equal(r.duration, want, `${s} seconds`);
  }
});

test("FDT-3 FDT-2 null times read 'time not recorded' 5 times, never '0 min'", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(allDone(null), "");
  assert.equal(c.rows.length, 5);
  for (const r of c.rows) assert.equal(r.duration, NOT_REC);
  assert.equal(count(JSON.stringify(c), "0 min"), 0);
  assert.equal(count(JSON.stringify(c), NOT_REC), 5);
});

test("FDT-3 a time that crossed midnight arrives as 5 minutes and reads 'about 5 min'; a backwards clock reads 'time not recorded'", async () => {
  const { timelineCard } = await load();
  const mid = stage("done", 5, { started_at: "2026-12-01T23:58:00Z", finished_at: "2026-12-02T00:03:00Z" });
  const back = stage("done", null, { started_at: "2026-12-02T00:03:00Z", finished_at: "2026-12-01T23:58:00Z", duration_reason: "finished before it started (the clock went backwards)" });
  const c = timelineCard(ledger((i) => (i === 1 ? mid : i === 2 ? back : stage("done", 1))), "");
  assert.equal(c.rows[1].duration, "about 5 min");
  assert.equal(c.rows[2].duration, NOT_REC);
  assert.equal(c.rows[2].status, "Done");
});

test("FDT-4 three stages of 0.4 min each read 'under a minute' and the timeline prints no sum of rows", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(ledger((i) => (i >= 1 && i <= 3 ? stage("done", 0.4) : stage("done", null))), "");
  for (const i of [1, 2, 3]) assert.equal(c.rows[i].duration, "under a minute");
  const text = JSON.stringify(c);
  assert.equal(count(text, "under a minute"), 3);
  assert.equal(count(text, "about"), 0, "a sum of rows (1.2 min) would print 'about 1 min'");
  assert.equal(count(text, "1.2"), 0);
  assert.ok(!("total" in c), "the timeline has no total");
});

test("FDT-4 the morning total is the receipt's own elapsed value rounded once, not the rows", async () => {
  const { morningCard } = await load();
  assert.equal(morningCard(receipt({ elapsed_min: 1.2 }), "Claude").receipt.timeLine, "about 1 min");
  // rows would sum to 1.2 (about 1 min); the receipt says 3, and the card must say 3
  const rows = Object.fromEntries(STAGES.map((s) => [s, { state: "done", model: "sonnet", tokens: null, rounds: 0, duration_min: 0.4 }]));
  assert.equal(morningCard(receipt({ elapsed_min: 3, stages: rows }), "Claude").receipt.timeLine, "about 3 min");
});

test("FDT-4 morning time boundaries: 0, 0.49, 0.5, 0.98, 1, 1.5, null, NaN, negative, a string", async () => {
  const { morningCard } = await load();
  const table = [[0, "under a minute"], [0.49, "under a minute"], [0.5, "about 1 min"], [0.98, "about 1 min"], [1, "about 1 min"], [1.5, "about 2 min"],
    [null, NOT_REC], [Number.NaN, NOT_REC], [-1, NOT_REC], ["7", NOT_REC], [undefined, NOT_REC]];
  for (const [m, want] of table) assert.equal(morningCard(receipt({ elapsed_min: m }), "Claude").receipt.timeLine, want, String(m));
});

test("FDT-5 stopped at checking with plan-limit: rows 1-3 Done, row 4 'Stopped here', row 5 Waiting, plan-limit text", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(stoppedAt(3, "plan-limit"), "");
  assert.deepEqual(c.rows.map((r) => r.label), LABELS);
  assert.deepEqual(c.rows.map((r) => r.status), ["Done", "Done", "Done", "Stopped here", "Waiting"]);
  assert.equal(c.whyStopped, PLAN);
});

test("FDT-5 stopped at each of the five stages, started or still pending, marks exactly that row", async () => {
  const { timelineCard } = await load();
  for (let i = 0; i < 5; i++) for (const at of ["started", "pending"]) {
    const c = timelineCard(stoppedAt(i, "plan-limit", at), "");
    const want = LABELS.map((_, k) => (k < i ? "Done" : k === i ? "Stopped here" : "Waiting"));
    assert.deepEqual(c.rows.map((r) => r.status), want, `stopped at ${i} (${at})`);
  }
});

test("FDT-5 a running (not stopped) ledger reads Working and Waiting, and has no stop text", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(ledger((i) => (i < 2 ? stage("done", 1) : i === 2 ? stage("started") : stage("pending"))), "");
  assert.deepEqual(c.rows.map((r) => r.status), ["Done", "Done", "Working", "Waiting", "Waiting"]);
  assert.equal(c.whyStopped, null);
  assert.ok(!JSON.stringify(c).includes("Stopped here"));
});

test("FDT-5 kill switch, an unknown reason, a missing reason and a key-shaped reason all give plain words", async () => {
  const { timelineCard } = await load();
  assert.equal(timelineCard(stoppedAt(2, "kill-switch"), "").whyStopped, "Runs are switched off.");
  assert.equal(timelineCard(stoppedAt(2, "the build host lost power"), "").whyStopped, "the build host lost power");
  const long = timelineCard(stoppedAt(2, "x".repeat(500)), "").whyStopped;
  assert.ok(long.length <= 200, `reason clipped to 200, got ${long.length}`);
  for (const r of [null, undefined, ""]) {
    const w = timelineCard(stoppedAt(2, r), "").whyStopped;
    assert.equal(typeof w, "string");
    assert.ok(w.trim().length > 0 && !/null|undefined/.test(w), `missing reason gave ${w}`);
  }
  const k = timelineCard(stoppedAt(2, `failed with ${KEY}`), "");
  assert.ok(!JSON.stringify(k).includes(KEY), "a key-shaped reason is never shown");
});

test("FDT-5 opts.stopped and opts.stopReason override the ledger's own fields", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(ledger((i) => (i < 3 ? stage("done", 1) : i === 3 ? stage("started") : stage("pending"))), "", { stopped: true, stopReason: "kill-switch" });
  assert.equal(c.rows[3].status, "Stopped here");
  assert.equal(c.whyStopped, "Runs are switched off.");
});

test("FDT-6 the stop reason appears once per card and the word 'almost' appears 0 times, stopped or finished", async () => {
  const { timelineCard, morningCard } = await load();
  const stopped = timelineCard(stoppedAt(3, "plan-limit"), "Not in v1: sharing");
  assert.equal(count(JSON.stringify(stopped), PLAN), 1);
  assert.equal(count(JSON.stringify(stopped).toLowerCase(), "almost"), 0);
  const done = timelineCard(allDone(1), "");
  assert.equal(done.whyStopped, null);
  assert.equal(count(JSON.stringify(done).toLowerCase(), "almost"), 0);
  const m = morningCard(receipt({ stopped: true, stop_reason: "plan-limit", outcome: "partial", outcome_reason: "the run was stopped: plan-limit" }), "Claude");
  assert.equal(count(JSON.stringify(m).toLowerCase(), "almost"), 0);
  assert.equal(count(JSON.stringify(m), "Paused, will resume."), 1, "the morning card names the stop once, in the headline (QA test bug: the pinned shape has no raw plan-limit field)");
});

test("FDT-6 a partial run says what was built and what was not, from the row states", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(stoppedAt(2, "plan-limit"), "");
  assert.equal(c.rows.filter((r) => r.status === "Done").length, 2);
  assert.equal(c.rows.filter((r) => r.status === "Waiting").length, 2);
});

test("FDT-7 seven Not-in-v1 items show 5 lines and 'and 2 more'", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(allDone(1), ideaWithNotIn(7));
  assert.equal(c.leftOut.length, 6);
  assert.deepEqual(c.leftOut.slice(0, 5), ["skip1", "skip2", "skip3", "skip4", "skip5"]);
  assert.equal(c.leftOut[5], "and 2 more");
});

test("FDT-7 an idea file with nothing left out shows 'Nothing left out.'", async () => {
  const { timelineCard } = await load();
  assert.deepEqual(timelineCard(allDone(1), ideaWithNotIn(0)).leftOut, ["Nothing left out."]);
  assert.deepEqual(timelineCard(allDone(1), "Not in v1: \n\n## I assumed\n- Nothing: every part is in your words.\n").leftOut, ["Nothing left out."]);
});

test("FDT-7 boundaries 1, 5, 6 items: no 'and N more' until the 6th", async () => {
  const { timelineCard } = await load();
  assert.equal(timelineCard(allDone(1), ideaWithNotIn(1)).leftOut.length, 1);
  const five = timelineCard(allDone(1), ideaWithNotIn(5)).leftOut;
  assert.equal(five.length, 5);
  assert.ok(!five.some((l) => /^and \d+ more$/.test(l)));
  const six = timelineCard(allDone(1), ideaWithNotIn(6)).leftOut;
  assert.equal(six.length, 6);
  assert.equal(six[5], "and 1 more");
});

test("FDT-7 the inline 'Not in v1: a, b, c' line that toIdeaFile writes is read, with 7 items", async () => {
  const { timelineCard } = await load();
  const file = toIdeaFile({ ok: true, idea: { title: "Pantry", user: "my wife", problem: "she forgets", features: ["add items"], notIn: "sharing, sign-in, search, tags, export, dark mode, widgets", success: "one tap" }, assumed: [] });
  const c = timelineCard(allDone(1), file);
  assert.deepEqual(c.leftOut.slice(0, 5), ["sharing", "sign-in", "search", "tags", "export"]);
  assert.equal(c.leftOut[5], "and 2 more");
});

test("UX-R3 (replaces FDT-7 'I assumed lines count too') assumed lines are their own list: 7 not-in + 3 assumed gives leftOut 5 + 'and 2 more' and assumed of 3", async () => {
  const { timelineCard } = await load();
  const file = ideaWithNotIn(7).replace("- Nothing: every part is in your words.", "- It is for one person\n- Lists are plain text\n- No sign-in");
  const c = timelineCard(allDone(1), file);
  assert.equal(c.leftOut.length, 6);
  assert.deepEqual(c.leftOut.slice(0, 5), ["skip1", "skip2", "skip3", "skip4", "skip5"]);
  assert.equal(c.leftOut[5], "and 2 more", "the spec criterion's own arithmetic: 7 not-in items, 5 shown (this closes the old QA-R1)");
  assert.deepEqual(c.assumed, ["It is for one person", "Lists are plain text", "No sign-in"]);
  for (const line of c.assumed) assert.ok(!c.leftOut.includes(line), `an assumed line leaked into leftOut: ${line}`);
  const only = timelineCard(allDone(1), ideaWithNotIn(0).replace("- Nothing: every part is in your words.", "- It is for one person"));
  assert.deepEqual(only.leftOut, ["Nothing left out."], "only assumed lines: nothing is left out");
  assert.deepEqual(only.assumed, ["It is for one person"]);
});

test("UX-R3 the 'Nothing' placeholder is not an assumed line: assumed is [] when nothing was assumed, never a placeholder string", async () => {
  const { timelineCard } = await load();
  assert.deepEqual(timelineCard(allDone(1), ideaWithNotIn(2)).assumed, []);
  assert.deepEqual(timelineCard(allDone(1), "Not in v1: a\n\n## I assumed\n- Nothing: every part is in your words.\n").assumed, []);
});

test("UX-R3 assumed boundaries 1, 5, 6 lines: 'and N more' only from the 6th, each line at most 120 characters", async () => {
  const { timelineCard } = await load();
  const withAssumed = (n) => ideaWithNotIn(0).replace("- Nothing: every part is in your words.", bullets(n, "assume"));
  assert.equal(timelineCard(allDone(1), withAssumed(1)).assumed.length, 1);
  const five = timelineCard(allDone(1), withAssumed(5)).assumed;
  assert.equal(five.length, 5);
  assert.ok(!five.some((l) => /^and \d+ more$/.test(l)));
  const six = timelineCard(allDone(1), withAssumed(6)).assumed;
  assert.equal(six.length, 6);
  assert.equal(six[5], "and 1 more");
  const long = timelineCard(allDone(1), ideaWithNotIn(0).replace("- Nothing: every part is in your words.", `- ${"z".repeat(500)}`)).assumed;
  assert.ok(long[0].length <= 120, `line was ${long[0].length} long`);
});

test("UX-R3 a missing or non-string idea file leaves assumed empty too, and the card has the keys kind, rows, leftOut, assumed, whyStopped", async () => {
  const { timelineCard } = await load();
  for (const f of [undefined, null, 42, {}, []]) assert.deepEqual(timelineCard(allDone(1), f).assumed, []);
  assert.deepEqual(Object.keys(timelineCard(allDone(1), "")), ["kind", "rows", "leftOut", "assumed", "whyStopped"]);
});

test("FDT-7 each line is short (at most 120 characters) and a missing or non-string idea file leaves nothing out", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(allDone(1), `## Not in v1\n- ${"y".repeat(500)}\n`);
  assert.ok(c.leftOut[0].length <= 120, `line was ${c.leftOut[0].length} long`);
  for (const f of [undefined, null, 42, {}, []]) assert.deepEqual(timelineCard(allDone(1), f).leftOut, ["Nothing left out."]);
});

test("FDT-8 a build stage with state 'banana' and tokens 'x' reads 'I can't read this stage'; the other 4 rows render; nothing throws", async () => {
  const { timelineCard } = await load();
  const bad = ledger((i) => (i === 2 ? { state: "banana", model: "sonnet", tokens: "x", rounds: 0 } : stage("done", 1)));
  let c;
  assert.doesNotThrow(() => { c = timelineCard(bad, ""); });
  assert.equal(c.rows.length, 5);
  assert.equal(c.rows[2].status, CANT);
  assert.deepEqual(c.rows.filter((_, i) => i !== 2).map((r) => r.status), ["Done", "Done", "Done", "Done"]);
  assert.deepEqual(c.rows.map((r) => r.label), LABELS);
});

test("FDT-8 a duration that is a string, NaN, negative or infinite makes that row unreadable and nothing else", async () => {
  const { timelineCard } = await load();
  for (const d of ["x", Number.NaN, -3, Infinity, {}, []]) {
    const c = timelineCard(ledger((i) => stage("done", i === 1 ? d : 1)), "");
    assert.equal(c.rows[1].status, CANT, `duration ${String(d)}`);
    assert.equal(c.rows.filter((r) => r.status === CANT).length, 1);
  }
});

test("FDT-8 stage counts other than 5: missing stages are unreadable rows, extra stages are ignored, always 5 rows", async () => {
  const { timelineCard } = await load();
  const three = { stopped: false, stop_reason: null, stages: { "staff-pm": stage("done", 1), "tests-pre": stage("done", 1), build: stage("started") } };
  const a = timelineCard(three, "");
  assert.equal(a.rows.length, 5);
  assert.deepEqual(a.rows.map((r) => r.status), ["Done", "Done", "Working", CANT, CANT]);
  const seven = ledger(() => stage("done", 1));
  seven.stages.extra1 = stage("done", 1);
  seven.stages.extra2 = stage("done", 1);
  const b = timelineCard(seven, "");
  assert.equal(b.rows.length, 5);
  assert.deepEqual(b.rows.map((r) => r.label), LABELS);
  const none = timelineCard({ stopped: false, stop_reason: null, stages: {} }, "");
  assert.equal(none.rows.length, 5);
});

test("FDT-8 no ledger yet (null, undefined, a string, an array, {}) is 5 Waiting rows, not an error", async () => {
  const { timelineCard } = await load();
  for (const l of [null, undefined, "nope", [], {}, 7]) {
    let c;
    assert.doesNotThrow(() => { c = timelineCard(l, ""); }, String(l));
    assert.equal(c.kind, "timeline");
    assert.deepEqual(c.rows.map((r) => r.label), LABELS);
    assert.deepEqual(c.rows.map((r) => r.status), Array(5).fill("Waiting"));
    assert.deepEqual(c.rows.map((r) => r.duration), Array(5).fill(NOT_REC));
  }
});

test("FDT-8 a skipped stage reads 'Skipped' and a running stage with no finish time has a words-only duration (QA-R3)", async () => {
  const { timelineCard } = await load();
  const c = timelineCard(ledger((i) => (i === 1 ? stage("skipped") : i === 2 ? stage("started", null, { duration_reason: "not finished yet" }) : stage("pending"))), "");
  assert.equal(c.rows[1].status, "Skipped");
  assert.equal(c.rows[2].status, "Working");
  assert.ok(c.rows[2].duration.trim().length > 0 && !/0 min|null|undefined/.test(c.rows[2].duration));
});

test("FDT-9 tokens 0, 2 rounds, a pending phone-proof gate and 1 dependency with no reason", async () => {
  const { morningCard } = await load();
  const c = morningCard(receipt(), "Claude");
  assert.equal(c.kind, "morning");
  assert.equal(c.receipt.tokensLine, "tokens: not measured");
  assert.equal(c.receipt.roundsLine, "2 rounds");
  assert.equal(c.phoneLine, "Phone proof pending.");
  assert.deepEqual(c.receipt.dependencies, [{ name: "left-pad", reason: "reason not given" }]);
  assert.deepEqual(c.receipt.gates, ["pass typecheck", "pending phone-proof"]);
});

test("FDT-9 order: headline, screenshots, receipt, runner line, phone line, actions", async () => {
  const { morningCard } = await load();
  assert.deepEqual(Object.keys(morningCard(receipt(), "Claude")), ["kind", "headline", "shots", "receipt", "runLine", "phoneLine", "actions"]);
  assert.deepEqual(Object.keys(morningCard(receipt(), "Claude").receipt), ["timeLine", "roundsLine", "tokensLine", "gates", "dependencies"]);
});

test("FDT-9 tokens boundaries: 0, null, 1, 1234, 1234567, NaN, a string, negative", async () => {
  const { morningCard } = await load();
  const table = [[0, "tokens: not measured"], [null, "tokens: not measured"], [1, "tokens: 1"], [1234, "tokens: 1,234"], [1234567, "tokens: 1,234,567"],
    [Number.NaN, "tokens: not measured"], ["9", "tokens: not measured"], [-5, "tokens: not measured"]];
  for (const [t, want] of table) assert.equal(morningCard(receipt({ totals: { tokens: t, rounds: 2 } }), "Claude").receipt.tokensLine, want, String(t));
});

test("FDT-9 rounds boundaries: 0, 1, 2, null, NaN", async () => {
  const { morningCard } = await load();
  const table = [[0, "0 rounds"], [1, "1 round"], [2, "2 rounds"], [null, "rounds not recorded"], [Number.NaN, "rounds not recorded"]];
  for (const [r, want] of table) assert.equal(morningCard(receipt({ totals: { tokens: 0, rounds: r } }), "Claude").receipt.roundsLine, want, String(r));
});

test("FDT-9 the phone line follows the phone-proof gate exactly as the contract's resultCard does (pending, pass, fail, absent)", async () => {
  const { morningCard } = await load();
  const mk = (st) => (st === null ? [{ name: "typecheck", status: "pass", detail: "" }] : [{ name: "phone-proof", status: st, detail: "" }]);
  for (const st of ["pending", "pass", "fail", null]) {
    const r = receipt({ gates: mk(st) });
    assert.equal(morningCard(r, "Claude").phoneLine, resultCard(r, { gates: r.gates }).phoneLine, String(st));
  }
  assert.equal(morningCard(receipt({ gates: mk("pass") }), "Claude").phoneLine, "Runs on a phone: phone proof passed.");
});

test("FDT-9 the headline is the contract's headline for a clean run, a failed gate, a stopped run and a skipped idea", async () => {
  const { morningCard } = await load();
  const cases = [receipt(), receipt({ gates: [{ name: "typecheck", status: "fail", detail: "" }] }),
    receipt({ stopped: true, stop_reason: "plan-limit", outcome: "partial" }), receipt({ outcome: "no", outcome_reason: "too big" })];
  for (const r of cases) assert.equal(morningCard(r, "Claude").headline, resultCard(r, { gates: r.gates }).headline);
});

test("FDT-9 no gates, no dependencies and a dependency with a reason", async () => {
  const { morningCard } = await load();
  const c = morningCard(receipt({ gates: [], dependencies_added: [{ name: "zod", reason: "validates the contract" }] }), "Claude");
  assert.deepEqual(c.receipt.gates, []);
  assert.deepEqual(c.receipt.dependencies, [{ name: "zod", reason: "validates the contract" }]);
  const none = morningCard(receipt({ dependencies_added: [] }), "Claude");
  assert.deepEqual(none.receipt.dependencies, []);
  assert.equal(morningCard(receipt({ gates: undefined }), "Claude").phoneLine, "Phone proof pending.");
});

test("FDT-23 the runner line comes from the receipt's stage models, never from the config label", async () => {
  const { morningCard } = await load();
  const c = morningCard(receipt(), "Qwen");
  assert.equal(c.runLine, "Run by: sonnet");
  assert.equal(count(JSON.stringify(c), "Qwen"), 0);
  const k = morningCard(receipt(), KEY);
  assert.equal(count(JSON.stringify(k), KEY), 0, "a key-shaped label is never shown");
  assert.equal(k.runLine, "Run by: sonnet");
});

test("FDT-23 mixed models are listed once each in stage order; none recorded says so; fewer than 5 stages still works", async () => {
  const { morningCard } = await load();
  const mixed = receipt();
  mixed.stages.build.model = "opus";
  assert.equal(morningCard(mixed, "x").runLine, "Run by: sonnet, opus");
  const none = receipt();
  for (const s of STAGES) none.stages[s].model = null;
  assert.equal(morningCard(none, "x").runLine, "Run by: model not recorded");
  const two = receipt({ stages: { "staff-pm": { state: "done", model: "haiku", tokens: null, rounds: 0 }, build: { state: "done", model: "haiku", tokens: null, rounds: 0 } } });
  assert.equal(morningCard(two, "x").runLine, "Run by: haiku");
  assert.equal(morningCard(receipt({ stages: undefined }), "x").runLine, "Run by: model not recorded");
});

test("FDT-12 FDT-13 screenshots (model part): 0, 1, 3 and 4 shots, an undescribed one dropped, Start over always, 'Open the app' only with a link", async () => {
  const { morningCard } = await load();
  const shot = (n, d = `screen ${n}`) => ({ src: `shots/${n}.png`, description: d, theme: n % 2 ? "light" : "dark" });
  assert.deepEqual(morningCard(receipt(), "x").shots, []);
  assert.equal(morningCard(receipt({ screenshots: [shot(1)] }), "x").shots.length, 1);
  assert.equal(morningCard(receipt({ screenshots: [shot(1), shot(2), shot(3)] }), "x").shots.length, 3);
  const four = morningCard(receipt({ screenshots: [shot(1), shot(2, ""), shot(3), shot(4)] }), "x").shots;
  assert.equal(four.length, 3);
  assert.deepEqual(four.map((s) => s.src), ["shots/1.png", "shots/3.png", "shots/4.png"]);
  for (const s of four) { assert.ok(s.description.length > 0); assert.ok(["light", "dark"].includes(s.theme)); }
  const noDesc = morningCard(receipt({ screenshots: [shot(1, "   ")] }), "x").shots;
  assert.equal(noDesc.length, 0, "whitespace is not a description");
  assert.deepEqual(morningCard(receipt(), "x").actions, ["Start over"]);
  assert.deepEqual(morningCard(receipt({ app_link: "https://example.com/app" }), "x").actions, ["Start over", "Open the app"]);
  assert.deepEqual(morningCard(receipt({ app_link: "" }), "x").actions, ["Start over"]);
});

test("FDT-9 a receipt that cannot be read throws the contract's sentence, like resultCard", async () => {
  const { morningCard } = await load();
  for (const bad of [null, undefined, "x", [], {}, { outcome: "banana", totals: {}, stopped: false }]) {
    assert.throws(() => morningCard(bad, "x"), /I can't read that receipt\./, String(bad));
  }
});

test("FDT-3 FDT-9 both models are pure: same input twice gives equal output, frozen inputs are accepted, no clock or random", async () => {
  const { timelineCard, morningCard } = await load();
  const l = deepFreeze(stoppedAt(3, "plan-limit"));
  const f = deepFreeze(ideaWithNotIn(7));
  assert.deepEqual(timelineCard(l, f), timelineCard(l, f));
  const r = deepFreeze(receipt());
  assert.deepEqual(morningCard(r, "Claude"), morningCard(r, "Claude"));
});

test("FDT-3 FDT-9 cards.ts is browser-safe: no React, no node:, no fetch, no clock or random, imports only from tools/, no keys", () => {
  assert.ok(existsSync(SRC), "apps/front-door/src/cards.ts is missing");
  const src = readFileSync(SRC, "utf8");
  const specs = [...src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
  for (const s of specs) assert.match(s, /^(\.\.\/){3}tools\/[\w.-]+\.mjs$/, `import "${s}" is not from tools/`);
  for (const bad of [/\breact\b/i, /\bnode:/, /\bfetch\s*\(/, /\bDate\b/, /Math\.random/, /\bprocess\b/, /\brequire\s*\(/, /\bXMLHttpRequest\b/, /localStorage/, /sk-[A-Za-z0-9]{8,}/]) {
    assert.ok(!bad.test(src), `cards.ts must not match ${bad}`);
  }
});
