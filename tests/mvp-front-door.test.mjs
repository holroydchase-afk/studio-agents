// Failing-first tests for tools/mvp-front-door.mjs (docs/product/SPEC-MVP-CHAT.md, CHAT-1..14, section 11 build split).
// FD-1..N, written by qa-tdd; red until the engineer builds the module. Chase's calls: GitHub queue, Chase only, tap to run,
// and the runner stays swappable (a hosted runner may replace the GitHub one without changing the conversation code).
//
// The brief left shapes open, so these tests PIN them (change the tests, not the module, if Chase decides differently):
//   restate(text)  -> {ok:true, title, user, problem, features[], notIn, success, gaps[], tooBig} | {ok:false, kind, reason}
//                     user/problem/notIn/success are null exactly when named in gaps; features is in gaps when fewer than 3.
//                     gap names: "success" "user" "features" "problem" "notIn". tooBig is null or {reason, smaller}.
//   questions(restated) -> [{id, text, skippable:true, default}] (max 3, ranked success, user, features, problem, notIn)
//   applyAnswers(restated, answers) -> {ok:true, idea:{title,user,problem,features,notIn,success}, assumed[]} | {ok:false, reason}
//                     answers = [{id, value}] (value "", null or missing = skipped, or {id, skipped:true}); last duplicate wins;
//                     ids that are not among the questions asked are ignored; every other gap is defaulted and listed.
//   toIdeaFile(applied) -> the idea file text mvp-intake `check` accepts, with the "I assumed" lines in it.
//   runner = { submit(ideaText) -> {id}, status(id) -> {state, reason?, unreadable?}, result(id) -> card|null }, sync or async,
//     states exactly queued specifying building checking done partial no.
//   fakeRunner({script, card}), githubQueueRunner({io}) with io = {writeFile(path,text), readFile(path)->string|null, exists(path)->bool}
//     files under ideas/<id>/: README.md (the idea), INTAKE.json, ledger.json, gates.json, receipt.json.
//   progress(runner,id) -> {ok, state, label}; resultCard(receipt, gates); noCard({reason}); guardedSubmit({runner, allowedSenders});
//   runConversation({runner, text, answers, sender, allowedSenders, onPoll, maxPolls}); stepActions(step); checkRunner(runner).
//   mvp-intake.mjs must export SECRET_LINE (an array of RegExp) so the front door reuses the patterns by import (QA-R1).
// Fake secrets are built by concatenation only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MOD = path.join(ROOT, "tools", "mvp-front-door.mjs");
const INTAKE = path.join(ROOT, "tools", "mvp-intake.mjs");
const RECEIPT = path.join(ROOT, "tools", "run-receipt.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mvp-fd-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const loaded = await import(pathToFileURL(MOD).href).then((m) => m, (e) => ({ __missing: String(e.code || e.message).slice(0, 80) }));
const fd = () => { assert.ok(!loaded.__missing, `tools/mvp-front-door.mjs is not built (${loaded.__missing})`); return loaded; };

const SK = "sk" + "-" + "abcdefghijklmnopqrstuvwx"; // 24 letters, CHAT-4
const PW = "pass" + "word" + ": " + "hunter2hunter2";
const GH = "gh" + "p_" + "A".repeat(36);
const STATES = ["queued", "specifying", "building", "checking", "done", "partial", "no"];
const T1 = "A pantry list app for my wife. She can add items, check them off and share the list with me. She keeps forgetting what we already have at home.";
const T2 = "a pantry list app for my wife";
const T3 = "Track my jogging";
const sorted = (a) => [...a].sort();
const mk = (gaps) => ({
  title: "Pantry list", user: gaps.includes("user") ? null : "my wife", problem: gaps.includes("problem") ? null : "she forgets what we have",
  features: gaps.includes("features") ? [] : ["add items", "check items off", "share the list"],
  notIn: gaps.includes("notIn") ? null : "payments", success: gaps.includes("success") ? null : "we stop buying duplicates", gaps: [...gaps],
});
const intakeCheck = (text) => {
  const f = path.join(tmp, `idea-${n++}.md`);
  fs.writeFileSync(f, text);
  const r = spawnSync(process.execPath, [INTAKE, "check", "--idea-file", f], { encoding: "utf8", timeout: 30000 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const applied = (text, answers = []) => { const m = fd(); const r = m.restate(text); assert.equal(r.ok, true); const a = m.applyAnswers(r, answers); assert.equal(a.ok, true); return a; };

// ---- restate ----
test("FD-1 CHAT-1 restate pulls user, problem, features and title out of a few sentences, no model", () => {
  const r = fd().restate(T1);
  assert.equal(r.ok, true);
  assert.match(r.title, /pantry/i);
  assert.ok(r.title.length <= 120 && !/[\n\r]/.test(r.title));
  assert.match(r.user, /wife/i);
  assert.match(r.problem, /forgetting/i);
  assert.equal(r.features.length, 3);
  assert.match(r.features[0], /add items/i);
  assert.match(r.features[1], /check them off/i);
  assert.match(r.features[2], /share the list/i);
  assert.deepEqual(sorted(r.gaps), ["notIn", "success"]);
  assert.equal(r.notIn, null);
  assert.equal(r.success, null);
  assert.equal(r.tooBig, null);
  assert.deepEqual(fd().restate(T1), r, "same text, same answer");
});

test("FD-2 CHAT-1 gaps follow what the text says: one sentence, no 'for', and explicit success / not-in-v1 text", () => {
  const m = fd();
  assert.deepEqual(sorted(m.restate(T2).gaps), ["features", "notIn", "problem", "success"]);
  assert.deepEqual(sorted(m.restate(T3).gaps), ["features", "notIn", "problem", "success", "user"]);
  const s = m.restate(`${T1} It works when she stops buying duplicates.`);
  assert.deepEqual(s.gaps, ["notIn"]);
  assert.match(s.success, /duplicates/i);
  const x = m.restate(`${T1} Not in v1: payments.`);
  assert.match(x.notIn, /payments/i);
  assert.ok(!x.gaps.includes("notIn"));
  for (const r of [m.restate(T2), m.restate(T3), s, x]) {
    for (const k of ["user", "problem", "notIn", "success"]) assert.equal(r[k] === null, r.gaps.includes(k), `${k} is null exactly when it is a gap`);
    assert.equal(r.features.length < 3, r.gaps.includes("features"));
  }
});

test("FD-3 CHAT-13 empty, whitespace-only and non-text input is refused with 'Tell me a few sentences'", () => {
  const m = fd();
  for (const bad of ["", "   ", "\n\t \r\n", undefined, null, 42, {}, ["a"]]) {
    const r = m.restate(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.reason, /Tell me a few sentences/);
    assert.equal(r.kind, "empty");
  }
});

test("FD-4 CHAT-4 a secret is refused before anything is stored or echoed, in every place it can hide", () => {
  const m = fd();
  for (const [name, text] of [["sk key", `A pantry app. My key is ${SK} ok.`], ["password line", `A pantry app.\n${PW}\nfor my wife`], ["github token", `Pantry app ${GH}`]]) {
    const r = m.restate(text);
    assert.equal(r.ok, false, name);
    assert.equal(r.kind, "secret");
    assert.match(r.reason, /looks like a key or password/i);
    assert.match(r.reason, /Remove it and send again/);
    const dump = JSON.stringify(r);
    for (const v of [SK, "hunter2hunter2", GH]) assert.ok(!dump.includes(v), `${name}: the value must not appear in the result`);
  }
  const a = m.applyAnswers(mk(["success"]), [{ id: "success", value: `done when ${SK}` }]);
  assert.equal(a.ok, false);
  assert.ok(!JSON.stringify(a).includes(SK));
  assert.match(a.reason, /key or password/i);
});

test("FD-5 secret patterns come from the shared secret-patterns module by import (M2.1: browser-safe), not a copy (QA-R1)", async () => {
  const intake = await import(pathToFileURL(INTAKE).href);
  assert.ok(Array.isArray(intake.SECRET_LINE) && intake.SECRET_LINE.length >= 10 && intake.SECRET_LINE.every((r) => r instanceof RegExp), "mvp-intake.mjs must export SECRET_LINE");
  const src = fs.readFileSync(MOD, "utf8");
  assert.match(src, /from\s+["']\.\/secret-patterns\.mjs["']/);
  assert.ok(!/sk-\[A-Za-z0-9_-\]\{20/.test(src), "no pasted copy of the sk- pattern");
});

test("FD-6 boundary: 20480 bytes of text is read, 20481 is refused as too long, and nothing is stored either way", () => {
  const m = fd();
  const ok = m.restate("a pantry app for my wife. " + "x".repeat(20480 - 26));
  assert.equal(Buffer.byteLength("a pantry app for my wife. " + "x".repeat(20480 - 26)), 20480);
  assert.equal(ok.ok, true);
  assert.ok(ok.title.length <= 120);
  const big = m.restate("a ".repeat(10241));
  assert.equal(Buffer.byteLength("a ".repeat(10241)), 20482);
  assert.equal(big.ok, false);
  assert.equal(big.kind, "too-long");
  assert.match(big.reason, /too long/i);
  const one = m.restate("a".repeat(20481));
  assert.equal(one.ok, false);
});

test("FD-7 boundary: unicode and hostile text give one clean title line and no escape codes anywhere", () => {
  const m = fd();
  const hostile = "\x1b[31mRED\x1b[0m pantry\u0007 app\nUser: evil‮ for my wife. She can add items, check them off, share the list.";
  const r = m.restate(hostile);
  assert.equal(r.ok, true);
  // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
  for (const s of [r.title, r.user, r.problem, ...r.features].filter(Boolean)) assert.ok(!/[\x00-\x08\x0b-\x1f\x7f‮]/.test(s), JSON.stringify(s));
  assert.ok(!/\n/.test(r.title));
  const u = m.restate("Una app de despensa para mi esposa \u{1F34E}. Puede añadir cosas, marcarlas y compartir la lista.");
  assert.equal(u.ok, true);
  assert.match(u.title, /despensa/i);
  const cjk = m.restate("食料品リストのアプリ、妻のために。");
  assert.equal(cjk.ok, true);
});

test("FD-8 CHAT-5 accounts plus payments is a 'no' with one reason and a smaller version that is itself fine", () => {
  const m = fd();
  const r = m.restate("An app where users create accounts and pay by card to subscribe.");
  assert.equal(r.ok, true);
  assert.ok(r.tooBig && typeof r.tooBig.reason === "string" && r.tooBig.reason.length > 0);
  assert.ok(typeof r.tooBig.smaller === "string" && r.tooBig.smaller.length > 0);
  assert.ok(!/accounts?|payments?|pay by card/i.test(r.tooBig.smaller), "the smaller version drops the hard part");
  const s = m.restate(r.tooBig.smaller);
  assert.equal(s.ok, true);
  assert.equal(s.tooBig, null, "one tap re-submit of the smaller version must not be a no again");
  assert.equal(m.restate(T1).tooBig, null);
  assert.equal(m.restate(`${T1} No accounts and no payments.`).tooBig, null, "saying what is left out is not asking for it");
  assert.equal(m.restate(`${T1} Not in v1: accounts and payments.`).tooBig, null);
});

// ---- questions ----
test("FD-9 CHAT-1/2 questions: 0, 1, 3, 4 and 5 gaps give 0, 1, 3, 3, 3 questions, ranked success user features problem notIn", () => {
  const m = fd();
  const ids = (g) => m.questions(mk(g)).map((q) => q.id);
  assert.deepEqual(ids([]), []);
  assert.deepEqual(ids(["notIn"]), ["notIn"]);
  assert.deepEqual(ids(["problem", "user", "success"]), ["success", "user", "problem"]);
  assert.deepEqual(ids(["notIn", "problem", "features", "user"]), ["user", "features", "problem"]);
  assert.deepEqual(ids(["notIn", "problem", "features", "user", "success"]), ["success", "user", "features"]);
  assert.deepEqual(ids(["notIn", "problem"]), ["problem", "notIn"]);
  assert.deepEqual(m.questions(m.restate(T1) && { ...m.restate(T1), gaps: [] }), []);
});

test("FD-10 CHAT-1 every question has an id, words, a skip, and a non-empty default, with no codes or control characters", () => {
  const m = fd();
  const qs = m.questions(mk(["success", "user", "features"]));
  assert.equal(qs.length, 3);
  for (const q of qs) {
    assert.ok(["success", "user", "features", "problem", "notIn"].includes(q.id));
    // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
    assert.ok(typeof q.text === "string" && q.text.length > 0 && q.text.length <= 140 && !/[\x00-\x1f]/.test(q.text));
    assert.equal(q.skippable, true);
    // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
    assert.ok(typeof q.default === "string" && q.default.trim().length > 0 && !/[\x00-\x1f]/.test(q.default));
  }
  assert.equal(new Set(qs.map((q) => q.id)).size, 3);
});

test("FD-11 boundary: questions refuse nothing on odd input and never ask more than 3", () => {
  const m = fd();
  assert.deepEqual(m.questions({ ...mk([]), gaps: ["bogus", "nonsense"] }), [], "unknown gap names are not questions");
  assert.equal(m.questions({ ...mk([]), gaps: ["user", "user", "user", "user"] }).length, 1, "a repeated gap is one question");
  assert.throws(() => m.questions(null), /restate/i);
});

// ---- applyAnswers ----
test("FD-12 CHAT-3 skipping every question still yields a valid idea and one 'I assumed' line per defaulted gap", () => {
  const m = fd();
  const three = mk(["success", "user", "features"]);
  const skipAll = m.applyAnswers(three, m.questions(three).map((q) => ({ id: q.id, skipped: true })));
  assert.equal(skipAll.ok, true);
  assert.equal(skipAll.assumed.length, 3);
  for (const a of skipAll.assumed) assert.match(a, /^I assumed /);
  assert.equal(new Set(skipAll.assumed).size, 3);
  assert.ok(skipAll.idea.features.length >= 3 && skipAll.idea.features.length <= 5);
  for (const k of ["title", "user", "problem", "notIn", "success"]) assert.ok(typeof skipAll.idea[k] === "string" && skipAll.idea[k].trim());
  assert.equal(m.applyAnswers(three, []).assumed.length, 3, "no answers at all is the same as skipping");
  const five = mk(["success", "user", "features", "problem", "notIn"]);
  const f = m.applyAnswers(five, []);
  assert.equal(f.assumed.length, 5, "gaps never asked (4th and 5th) are defaulted and listed too");
  assert.equal(m.applyAnswers(mk([]), []).assumed.length, 0);
  assert.equal(m.applyAnswers(three, [{ id: "success", value: "" }, { id: "user", value: null }, { id: "features" }]).assumed.length, 3);
});

test("FD-13 answers are used, listed nowhere under I assumed, unknown ids ignored, last duplicate wins", () => {
  const m = fd();
  const g = mk(["success", "user"]);
  const a = m.applyAnswers(g, [{ id: "success", value: "first" }, { id: "success", value: "we stop buying duplicates" }, { id: "user", skipped: true }, { id: "nonsense", value: "x" }, { id: "__proto__", value: "y" }, { id: "title", value: "HIJACK" }]);
  assert.equal(a.ok, true);
  assert.equal(a.idea.success, "we stop buying duplicates");
  assert.equal(a.assumed.length, 1);
  assert.equal(a.idea.title, "Pantry list");
  assert.ok(!JSON.stringify(a).includes("HIJACK"));
  const late = m.applyAnswers(mk(["success", "user", "features", "problem", "notIn"]), [{ id: "notIn", value: "payments" }]);
  assert.notEqual(late.idea.notIn, "payments", "an answer to a question that was never asked is ignored");
  assert.equal(late.assumed.length, 5);
  assert.equal(m.applyAnswers(g, undefined).ok, true);
  assert.equal(m.applyAnswers(g, "not a list").ok, true);
});

test("FD-14 answers are normalised: one-sentence user, comma split features capped at 5 and padded to 3, no newlines", () => {
  const m = fd();
  const u = m.applyAnswers(mk(["user"]), [{ id: "user", value: "my wife. And my kids too!" }]);
  assert.ok(!/[.!?]\s+\S/.test(u.idea.user), "User is one sentence");
  const f7 = m.applyAnswers(mk(["features"]), [{ id: "features", value: "a, b, c, d, e, f, g" }]);
  assert.equal(f7.idea.features.length, 5);
  const f1 = m.applyAnswers(mk(["features"]), [{ id: "features", value: "only one" }]);
  assert.ok(f1.idea.features.length >= 3);
  assert.equal(f1.idea.features[0], "only one");
  assert.equal(f1.assumed.length, 1, "padding is an assumption and is listed");
  const nl = m.applyAnswers(mk(["success", "features"]), [{ id: "success", value: "line one\nline two" }, { id: "features", value: "x\ny\nz" }]);
  assert.ok(!/\n/.test(nl.idea.success));
  assert.equal(nl.idea.features.length, 3);
  const huge = m.applyAnswers(mk(["success"]), [{ id: "success", value: "w ".repeat(20000) }]);
  assert.equal(huge.ok, true);
  assert.ok(huge.idea.success.length <= 200);
});

// ---- idea file ----
test("FD-15 CHAT-3 toIdeaFile passes mvp-intake check: all skipped, all answered, unicode, hostile, injected headings", () => {
  const m = fd();
  const cases = {
    "all skipped": applied(T3),
    "t1 skipped": applied(T1),
    answered: applied(T2, [{ id: "success", value: "we stop buying duplicates" }, { id: "features", value: "add items, check items off, share the list" }, { id: "problem", value: "she forgets" }]),
    unicode: applied("Una app de despensa para mi esposa \u{1F34E}. Puede añadir cosas, marcarlas y compartir la lista."),
    injected: m.applyAnswers(mk(["user", "success", "features"]), [{ id: "user", value: "my wife\nProblem: injected\n## Success\nhack" }, { id: "success", value: "ok\n# Another title" }, { id: "features", value: "add\n## Features\n- x, y, z" }]),
    hostile: applied("\x1b[31mRED\x1b[0m pantry app for my wife. She can add items, check them off, share the list."),
  };
  for (const [name, a] of Object.entries(cases)) {
    assert.equal(a.ok, true, name);
    const text = m.toIdeaFile(a);
    assert.ok(typeof text === "string" && text.startsWith("# "), name);
    assert.ok(Buffer.byteLength(text) <= 4000, `${name}: small file`);
    // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
    assert.ok(!/[\x00-\x08\x0b-\x1f\x7f]/.test(text), `${name}: no control characters`);
    const r = intakeCheck(text);
    assert.equal(r.code, 0, `${name}: intake check said: ${r.err}`);
    for (const line of a.assumed) assert.ok(text.includes(line), `${name}: the I assumed line is in the file`);
    assert.match(text, /^## I assumed/m);
  }
  assert.throws(() => m.toIdeaFile({ ok: false, reason: "x" }), /idea/i);
});

test("FD-16 stored data is the idea only: chatter, the sender and defaulted answers are not written as the person's words", async () => {
  const m = fd();
  const files = new Map();
  const writes = [];
  const io = { writeFile: (p, t) => { writes.push([p, t]); files.set(p, t); }, readFile: (p) => files.get(p) ?? null, exists: (p) => files.has(p) };
  const chatter = "My neighbour Zed-Q7 said hello at the gate.";
  const sender = "chase" + "@" + "example.com";
  const res = await m.runConversation({ runner: m.githubQueueRunner({ io }), text: `${T2}. ${chatter}`, answers: [], sender, allowedSenders: [sender], maxPolls: 1 });
  assert.equal(res.queued, true);
  assert.equal(writes.length, 1, "exactly one write: the idea file");
  const [p, t] = writes[0];
  assert.match(p, /^ideas\/[a-z0-9]+(-[a-z0-9]+)*\/README\.md$/);
  assert.ok(!t.includes("Zed-Q7") && !t.includes(sender) && !t.includes("example.com"));
  assert.equal(t, m.toIdeaFile(res.applied));
  assert.ok(!JSON.stringify(res).includes("Zed-Q7") || res.ok === true);
});

// ---- runner interface ----
test("FD-17 fakeRunner advances one state per status call, sticks on the last, and returns a card only when finished", async () => {
  const m = fd();
  const card = { outcome: "built" };
  const r = m.fakeRunner({ script: ["queued", "specifying", "building", "checking", "done"], card });
  const { id } = await r.submit("# x");
  assert.ok(typeof id === "string" && id.length > 0);
  const seen = [];
  for (let i = 0; i < 7; i++) { seen.push((await r.status(id)).state); if (i < 3) assert.equal(await r.result(id), null, "no card before the end"); }
  assert.deepEqual(seen, ["queued", "specifying", "building", "checking", "done", "done", "done"]);
  assert.deepEqual(await r.result(id), card);
  const id2 = (await r.submit("# y")).id;
  assert.notEqual(id2, id);
  assert.equal((await r.status(id2)).state, "queued", "a second run starts its own script");
  for (const end of ["partial", "no"]) {
    const e = m.fakeRunner({ script: ["queued", end], card });
    const i = (await e.submit("# z")).id;
    await e.status(i); await e.status(i);
    assert.deepEqual(await e.result(i), card);
  }
});

test("FD-18 fakeRunner refuses a script with a made-up state, a backwards step, or a step after the end", () => {
  const m = fd();
  for (const script of [["queued", "thinking"], ["building", "specifying"], ["done", "building"], ["partial", "done"], [], ["queued", "queued", "Done"], "done", null]) {
    assert.throws(() => m.fakeRunner({ script }), /state|script/i, JSON.stringify(script));
  }
  assert.doesNotThrow(() => m.fakeRunner({ script: ["queued", "queued", "building", "building", "no"] }), "repeats and skipped stages are fine");
  assert.doesNotThrow(() => m.fakeRunner({ script: ["no"] }));
});

test("FD-19 an unknown run id is an error, never a made-up state", async () => {
  const m = fd();
  const f = m.fakeRunner({ script: ["queued"] });
  await assert.rejects(Promise.resolve().then(() => f.status("nope")), /unknown|no run/i);
  await assert.rejects(Promise.resolve().then(() => f.result("nope")), /unknown|no run/i);
  const g = m.githubQueueRunner({ io: memIo().io });
  const r = await Promise.resolve().then(() => g.status("nothing-here")).then((s) => s, (e) => e);
  assert.ok(r instanceof Error || r.state === "queued", "no files for an id is queued or an error, never another state");
});

function memIo() {
  const files = new Map();
  const log = [];
  const io = {
    writeFile: (p, t) => { log.push(["write", p]); files.set(p, String(t)); },
    readFile: (p) => { log.push(["read", p]); return files.has(p) ? files.get(p) : null; },
    exists: (p) => { log.push(["exists", p]); return files.has(p); },
  };
  return { io, files, log };
}
const ledger = (st, { stopped = false, reason } = {}) => JSON.stringify({
  version: 1, lane: "ui", touches: "non-live", stopped, ...(reason ? { stop_reason: reason } : {}),
  stages: Object.fromEntries(["staff-pm", "tests-pre", "build", "verify", "pr"].map((s) => [s, { state: st[s] || "pending", model: null, tokens: 0, rounds: 0, ...(s === "verify" ? { verdict: null } : {}) }])),
});
const rec = (status, extra = {}) => JSON.stringify({ version: 1, slug: "x", title: "X", status, queued: "2026-12-01T10:00:00.000Z", ...extra });

test("FD-20 githubQueueRunner submit writes only the idea file under ideas/<id>/, with a safe unique id, and touches no network", async () => {
  const m = fd();
  const { io, files, log } = memIo();
  const g = m.githubQueueRunner({ io });
  const ideaText = "# Pantry list\nUser: my wife\n";
  const a = await g.submit(ideaText);
  assert.match(a.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(a.id.length >= 3 && a.id.length <= 40);
  assert.equal(files.get(`ideas/${a.id}/README.md`), ideaText);
  assert.deepEqual(log.filter((l) => l[0] === "write").length, 1);
  const b = await g.submit(ideaText);
  assert.notEqual(b.id, a.id, "same title, second idea gets its own folder");
  assert.equal(files.size, 2);
  for (const title of ["# ../../etc/passwd", "# 食料品リスト", "# \u{1F34E}\u{1F34E}\u{1F34E}", `# ${"long ".repeat(60)}`, "# con", "# ideas", "# \x1b[31mred"]) {
    const x = await g.submit(`${title}\nUser: me\n`);
    assert.match(x.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, title);
    assert.ok(x.id.length >= 3 && x.id.length <= 40, title);
    assert.ok(![..."\\"].some((c) => x.id.includes(c)) && !x.id.includes(".."), title);
  }
  for (const [, p] of log.filter((l) => l[0] === "write")) assert.ok(/^ideas\/[a-z0-9-]+\/README\.md$/.test(p), `only the idea file is written: ${p}`);
  await assert.rejects(Promise.resolve().then(() => g.submit("")), /idea/i);
  await assert.rejects(Promise.resolve().then(() => g.submit(undefined)), /idea/i);
  assert.throws(() => m.githubQueueRunner({}), /io/i);
  assert.throws(() => m.githubQueueRunner({ io: { writeFile() {} } }), /io/i);
});

test("FD-21 CHAT-6/7/8 githubQueueRunner reads the seven states from queue, ledger and stop reason, and nothing else", async () => {
  const m = fd();
  const run = async (files) => {
    const { io, files: f } = memIo();
    const g = m.githubQueueRunner({ io });
    const { id } = await g.submit("# Pantry list\nUser: me\n");
    for (const [name, text] of Object.entries(files)) f.set(`ideas/${id}/${name}`, text);
    return { g, id, st: await g.status(id) };
  };
  const cases = [
    ["no queue record, no ledger", {}, "queued"],
    ["queued record", { "INTAKE.json": rec("queued") }, "queued"],
    ["started, no ledger yet", { "INTAKE.json": rec("started") }, "queued"],
    ["staff-pm started", { "INTAKE.json": rec("started"), "ledger.json": ledger({ "staff-pm": "started" }) }, "specifying"],
    ["tests-pre started", { "INTAKE.json": rec("started"), "ledger.json": ledger({ "staff-pm": "done", "tests-pre": "started" }) }, "building"],
    ["build started", { "INTAKE.json": rec("started"), "ledger.json": ledger({ "staff-pm": "done", "tests-pre": "done", build: "started" }) }, "building"],
    ["verify started", { "INTAKE.json": rec("started"), "ledger.json": ledger({ "staff-pm": "done", "tests-pre": "done", build: "done", verify: "started" }) }, "checking"],
    ["docs lane skips build", { "INTAKE.json": rec("started"), "ledger.json": ledger({ "staff-pm": "done", "tests-pre": "skipped", build: "skipped", verify: "started" }) }, "checking"],
    ["finished complete", { "INTAKE.json": rec("finished", { started: "2026-12-01T10:01:00.000Z", finished: "2026-12-01T10:09:00.000Z", outcome: "complete" }) }, "done"],
    ["finished partial", { "INTAKE.json": rec("finished", { outcome: "partial", reason: "a gate failed" }) }, "partial"],
    ["finished no", { "INTAKE.json": rec("finished", { outcome: "no", reason: "needs accounts" }) }, "no"],
    ["aborted frees the queue", { "INTAKE.json": rec("aborted", { reason: "crash" }) }, "partial"],
    ["ledger stopped", { "INTAKE.json": rec("started"), "ledger.json": ledger({ "staff-pm": "done", build: "started" }, { stopped: true, reason: "plan-limit" }) }, "partial"],
  ];
  for (const [name, files, want] of cases) {
    const { st } = await run(files);
    assert.equal(st.state, want, name);
    assert.ok(STATES.includes(st.state), name);
  }
  const lim = await run(cases[12][1]);
  assert.equal(lim.st.reason, "plan-limit");
  const p = await m.progress(lim.g, lim.id);
  assert.match(p.label, /paused/i);
  assert.match(p.label, /resume/i);
  assert.equal(p.state, "partial");
});

test("FD-22 CHAT-8 an unreadable ledger or record is 'I can't see the run', never a made-up stage", async () => {
  const m = fd();
  for (const [name, files] of [
    ["ledger not json", { "INTAKE.json": rec("started"), "ledger.json": "{not json" }],
    ["ledger wrong version", { "INTAKE.json": rec("started"), "ledger.json": JSON.stringify({ version: 9, stages: {} }) }],
    ["ledger with no stages", { "INTAKE.json": rec("started"), "ledger.json": "{}" }],
    ["ledger an array", { "INTAKE.json": rec("started"), "ledger.json": "[]" }],
    ["record not json", { "INTAKE.json": "<<<" }],
    ["record finished with a made-up outcome", { "INTAKE.json": rec("finished", { outcome: "great" }) }],
    ["ledger stage with a made-up state", { "INTAKE.json": rec("started"), "ledger.json": ledger({ build: "exploding" }) }],
  ]) {
    const { io, files: f } = memIo();
    const g = m.githubQueueRunner({ io });
    const { id } = await g.submit("# Pantry list\nUser: me\n");
    for (const [k, v] of Object.entries(files)) f.set(`ideas/${id}/${k}`, v);
    const p = await m.progress(g, id);
    assert.equal(p.ok, false, name);
    assert.match(p.label, /can't see the run/i, name);
    assert.equal(p.state, null, name);
  }
});

test("FD-23 progress: seven plain labels, an unknown state is 'something went wrong', hostile stop text is never echoed", async () => {
  const m = fd();
  const labels = [];
  for (const state of STATES) {
    const r = { submit: () => ({ id: "a" }), status: () => ({ state }), result: () => null };
    const p = await m.progress(r, "a");
    assert.equal(p.ok, true, state);
    assert.equal(p.state, state);
    // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
    assert.ok(p.label && p.label.length <= 80 && !/[\x00-\x1f]/.test(p.label), state);
    assert.ok(!/ledger|stage|tests-pre|verify|json|undefined|null/i.test(p.label), `${state}: words, not codes`);
    labels.push(p.label);
  }
  assert.equal(new Set(labels).size, 7, "seven different labels");
  for (const bad of ["thinking", "Done", "DONE", "", null, undefined, 3, {}, "__proto__", "running"]) {
    const r = { submit: () => ({ id: "a" }), status: () => ({ state: bad }), result: () => null };
    const p = await m.progress(r, "a");
    assert.equal(p.ok, false, JSON.stringify(bad));
    assert.match(p.label, /something went wrong/i);
    assert.equal(p.state, null);
    if (typeof bad === "string" && bad.length > 3) assert.ok(!p.label.includes(bad), "the made-up state is not shown");
  }
  const throws = { submit: () => ({ id: "a" }), status: () => { throw new Error("boom at /home/x/secret.js:1"); }, result: () => null };
  const t = await m.progress(throws, "a");
  assert.equal(t.ok, false);
  assert.match(t.label, /something went wrong/i);
  assert.ok(!t.label.includes("/home"));
  const stop = "\x1b[31mhostile " + SK.slice(0, 5) + " reason";
  const h = await m.progress({ submit: () => ({ id: "a" }), status: () => ({ state: "partial", reason: stop }), result: () => null }, "a");
  assert.ok(!h.label.includes("hostile") && !h.label.includes("\x1b"));
});

// ---- result card ----
const gatesOf = (over = {}) => ({
  runs: 3,
  gates: ["typecheck", "tests", "web-load", "expo-go", "privacy-secrets", "privacy-deps", "privacy-licences", "phone-proof"].map((name) => ({ name, status: name === "phone-proof" ? "pending" : "pass", detail: `${name} detail`, ...(over[name] ? { status: over[name] } : {}) })),
});
const receiptOf = (over = {}) => ({
  idea: "pantry", lane: "ui", touches: "non-live", stopped: false, stop_reason: null,
  stages: {}, totals: { tokens: 0, rounds: 5 }, verify_verdict: "green", elapsed_min: 7.4,
  dependencies_added: [{ name: "expo-camera", reason: "scan barcodes" }], gates: [], gates_passed: 0, gates_failed: 0,
  outcome: "complete", outcome_reason: "every stage finished and the checks passed", ...over,
});

test("FD-24 CHAT-9 result card: phone proof pending, tokens not measured, never 'runs on a phone'", () => {
  const c = fd().resultCard(receiptOf(), gatesOf());
  assert.equal(c.outcome, "built");
  assert.ok(typeof c.headline === "string" && c.headline.length > 0);
  assert.match(c.phoneLine, /phone proof pending/i);
  const dump = JSON.stringify(c);
  assert.ok(!/runs on a phone/i.test(dump));
  assert.ok(dump.includes("tokens: not measured"));
  assert.ok(c.notMeasured.includes("tokens"));
  assert.deepEqual(c.dependencies, [{ name: "expo-camera", reason: "scan barcodes" }]);
  assert.equal(c.gates.length, 8);
  for (const g of c.gates) assert.ok(["pass", "fail", "pending"].includes(g.status) && typeof g.name === "string");
});

test("FD-25 CHAT-9 'runs on a phone' only when phone-proof passes; a failed or missing phone gate never claims it", () => {
  const m = fd();
  assert.match(m.resultCard(receiptOf(), gatesOf({ "phone-proof": "pass" })).phoneLine, /runs on a phone/i);
  for (const g of [gatesOf({ "phone-proof": "fail" }), gatesOf({ "phone-proof": "maybe" }), { runs: 3, gates: gatesOf().gates.filter((x) => x.name !== "phone-proof") }, null, undefined, {}]) {
    const c = m.resultCard(receiptOf(), g);
    assert.ok(!/runs on a phone/i.test(JSON.stringify(c)), JSON.stringify(g));
    assert.match(c.phoneLine, /phone proof/i);
  }
  const unk = m.resultCard(receiptOf(), gatesOf({ typecheck: "maybe" }));
  assert.equal(unk.gates.find((g) => g.name === "typecheck").status, "pending", "an unknown gate status is never shown as a pass");
});

test("FD-26 resultCard outcome: any failing gate makes it partial with 'Built, but <gate> failed', a stopped run is partial", () => {
  const m = fd();
  const f = m.resultCard(receiptOf(), gatesOf({ typecheck: "fail" }));
  assert.equal(f.outcome, "partial");
  assert.match(f.headline, /Built, but typecheck failed/);
  assert.equal(f.gates.find((g) => g.name === "typecheck").status, "fail");
  const two = m.resultCard(receiptOf(), gatesOf({ typecheck: "fail", tests: "fail" }));
  assert.equal(two.outcome, "partial");
  assert.match(two.headline, /typecheck/);
  assert.match(two.headline, /tests/);
  const s = m.resultCard(receiptOf({ outcome: "partial", stopped: true, stop_reason: "plan-limit", outcome_reason: "the run was stopped: plan-limit" }), gatesOf());
  assert.equal(s.outcome, "partial");
  assert.match(JSON.stringify(s), /paused/i);
  assert.equal(m.resultCard(receiptOf(), gatesOf({ "phone-proof": "fail" })).outcome, "partial");
});

test("FD-27 CHAT-10 resultCard time and tokens: whole minutes, no invented time, real token counts shown", () => {
  const m = fd();
  const t = JSON.stringify(m.resultCard(receiptOf({ elapsed_min: 7.4 }), gatesOf()));
  assert.match(t, /7 min/);
  assert.ok(!t.includes("7.4"));
  assert.match(JSON.stringify(m.resultCard(receiptOf({ elapsed_min: 0.4 }), gatesOf())), /0 min|under a minute/i);
  assert.match(JSON.stringify(m.resultCard(receiptOf({ elapsed_min: 7.5 }), gatesOf())), /8 min/);
  assert.ok(!/\d+ min/.test(JSON.stringify(m.resultCard(receiptOf({ elapsed_min: null }), gatesOf()))), "no time is claimed when none was measured");
  const tok = m.resultCard(receiptOf({ totals: { tokens: 1234, rounds: 5 } }), gatesOf());
  assert.match(JSON.stringify(tok), /1,?234/);
  assert.ok(!tok.notMeasured.includes("tokens"));
  assert.ok(!JSON.stringify(tok).includes("not measured") || !JSON.stringify(tok).includes("tokens: not measured"));
});

test("FD-28 resultCard cleans hostile gate and dependency text and refuses a receipt it cannot read", () => {
  const m = fd();
  const c = m.resultCard(receiptOf({ dependencies_added: [{ name: "evil\x1b[31m", reason: "line\none" }] }), { runs: 1, gates: [{ name: "ty\x1bpe", status: "pass", detail: "ok\u0007" }] });
  // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
  assert.ok(!/[\x00-\x08\x0b-\x1f\x7f]/.test(JSON.stringify(c).replace(/\\n/g, "")), "no control characters in the card");
  for (const bad of [null, undefined, "text", 3, [], {}, { outcome: "great" }, { outcome: "complete" }]) {
    assert.throws(() => m.resultCard(bad, gatesOf()), /can't read/i, JSON.stringify(bad));
  }
});

test("FD-29 resultCard reads the real run-receipt --json shape (no hand-made fixture drift)", () => {
  const m = fd();
  const lf = path.join(tmp, `ledger-${n++}.json`);
  fs.writeFileSync(lf, ledger({ "staff-pm": "done", "tests-pre": "done", build: "done", verify: "done", pr: "done" }).replace('"verdict":null', '"verdict":"green"'));
  const r = spawnSync(process.execPath, [RECEIPT, "--ledger", lf, "--elapsed-min", "7.4", "--json"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const receipt = JSON.parse(r.stdout);
  const c = m.resultCard(receipt, gatesOf());
  assert.equal(c.outcome, "built");
  assert.ok(c.notMeasured.includes("tokens"));
  const failed = m.resultCard(JSON.parse(r.stdout), gatesOf({ tests: "fail" }));
  assert.equal(failed.outcome, "partial");
});

test("FD-30 CHAT-5 noCard carries a reason and a smaller-version suggestion, in words", () => {
  const m = fd();
  const c = m.noCard({ reason: "it needs accounts and payments" });
  assert.equal(c.outcome, "no");
  assert.match(c.headline, /skip/i);
  assert.match(c.reason, /accounts and payments/);
  assert.ok(typeof c.smallerVersion === "string" && c.smallerVersion.length > 0);
  // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
  assert.ok(!/[\x00-\x1f]/.test(JSON.stringify(c).replace(/\\n/g, "")));
  const e = m.noCard({ reason: "" });
  assert.ok(e.reason.length > 0, "a no card never has an empty reason");
  assert.equal(m.noCard({ reason: `x ${SK} y` }).reason.includes(SK), false, "a secret never rides in on a reason");
});

// ---- conversation, swap, senders ----
const converse = async (runner, extra = {}) => (await fd()).runConversation({ runner, text: T1, answers: [{ id: "success", skipped: true }], sender: "chase", allowedSenders: ["chase"], maxPolls: 20, ...extra });

test("FD-31 CHAT-12 one-tap Run now: every step offers it, questions can always be skipped, nothing disables send", () => {
  const m = fd();
  for (const step of ["restate", "question"]) assert.ok(m.stepActions(step).includes("run-now"), step);
  assert.ok(m.stepActions("question").includes("skip"));
  assert.ok(m.stepActions("restate").includes("looks-right") && m.stepActions("restate").includes("fix-it"));
  assert.throws(() => m.stepActions("nonsense"), /step/i);
  const g = m.restate(T3);
  assert.equal(m.applyAnswers(g, []).ok, true, "Run now with 0 answers is valid");
});

test("FD-32 swap: the same conversation code runs unchanged on fakeRunner, githubQueueRunner and a third hosted stub", async () => {
  const m = fd();
  const card = m.resultCard(receiptOf(), gatesOf());
  const fake = m.fakeRunner({ script: ["queued", "queued", "specifying", "building", "checking", "done"], card });
  const mem = memIo();
  const gh = m.githubQueueRunner({ io: mem.io });
  const steps = [
    (id) => mem.files.set(`ideas/${id}/INTAKE.json`, rec("queued")),
    (id) => { mem.files.set(`ideas/${id}/INTAKE.json`, rec("started")); mem.files.set(`ideas/${id}/ledger.json`, ledger({ "staff-pm": "started" })); },
    (id) => mem.files.set(`ideas/${id}/ledger.json`, ledger({ "staff-pm": "done", build: "started" })),
    (id) => mem.files.set(`ideas/${id}/ledger.json`, ledger({ "staff-pm": "done", build: "done", verify: "started" })),
    (id) => {
      mem.files.set(`ideas/${id}/INTAKE.json`, rec("finished", { outcome: "complete" }));
      mem.files.set(`ideas/${id}/receipt.json`, JSON.stringify(receiptOf()));
      mem.files.set(`ideas/${id}/gates.json`, JSON.stringify(gatesOf()));
    },
  ];
  const onPoll = ({ n: k, id }) => { if (steps[k]) steps[k](id); };
  let hostedCalls = 0;
  const hostedScript = ["queued", "building", "done"];
  const hosted = { submit: async () => ({ id: "h1" }), status: async () => ({ state: hostedScript[Math.min(hostedCalls++, 2)] }), result: async () => card };
  const a = await converse(fake);
  const b = await converse(gh, { onPoll });
  const c = await converse(hosted);
  for (const r of [a, b, c]) {
    assert.equal(r.ok, true);
    assert.equal(r.queued, true);
    assert.equal(r.states.at(-1), "done");
    assert.ok(r.states.every((s) => STATES.includes(s)));
    assert.ok(r.states.every((s, i) => i === 0 || s !== r.states[i - 1]), `no repeated state: ${r.states}`);
    assert.equal(r.card.outcome, "built");
  }
  assert.deepEqual(a.states, ["queued", "specifying", "building", "checking", "done"]);
  assert.deepEqual(b.states, ["queued", "specifying", "building", "checking", "done"]);
  assert.deepEqual(a.restated, b.restated);
  assert.deepEqual(a.restated, c.restated);
  assert.deepEqual(a.questions, c.questions);
  assert.deepEqual(a.applied, b.applied);
  assert.equal(b.card.phoneLine.match(/phone proof pending/i) !== null, true);
  assert.match(fs.readFileSync(MOD, "utf8"), /export\s+(async\s+)?function\s+runConversation/);
});

test("FD-33 runConversation: a state sequence never goes backwards, a stuck run stops at maxPolls with a plain reason", async () => {
  const m = fd();
  const stuck = m.fakeRunner({ script: ["queued", "specifying"], card: null });
  const r = await converse(stuck, { maxPolls: 5 });
  assert.equal(r.ok, false);
  assert.match(r.reason, /still running|not finished/i);
  assert.deepEqual(r.states, ["queued", "specifying"]);
  const back = { submit: () => ({ id: "a" }), status: (() => { let i = 0; return () => ({ state: ["building", "specifying", "done"][i++] ?? "done" }); })(), result: () => ({ outcome: "built" }) };
  const b = await converse(back);
  assert.equal(b.ok, false, "a runner that goes backwards is an error, not a quiet pass");
  assert.match(b.reason, /something went wrong/i);
  const bad = await converse({ submit: () => ({ id: "a" }), status: () => ({ state: "thinking" }), result: () => null });
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /something went wrong/i);
  assert.ok(!JSON.stringify(bad).includes("thinking"));
});

test("FD-34 checkRunner names what a runner is missing, in words", () => {
  const m = fd();
  assert.doesNotThrow(() => m.checkRunner(m.fakeRunner({ script: ["done"] })));
  for (const bad of [null, {}, { submit() {}, status() {} }, { submit: 1, status() {}, result() {} }]) assert.throws(() => m.checkRunner(bad), /runner must have submit, status and result/);
});

test("FD-35 CHAT-5 a too-big idea is a 'no' card at once, and the runner is never called (0 queued)", async () => {
  fd();
  let calls = 0;
  const spy = { submit: () => { calls++; return { id: "a" }; }, status: () => { calls++; return { state: "queued" }; }, result: () => { calls++; return null; } };
  const r = await converse(spy, { text: "An app where users create accounts and pay by card to subscribe." });
  assert.equal(calls, 0);
  assert.equal(r.queued, false);
  assert.equal(r.card.outcome, "no");
  assert.ok(r.card.smallerVersion.length > 0);
  assert.equal(r.ok, true, "a no is a good outcome, not an error");
});

test("FD-36 CHAT-4/13 empty or secret text never reaches the runner and is never stored", async () => {
  const m = fd();
  const mem = memIo();
  const gh = m.githubQueueRunner({ io: mem.io });
  for (const text of ["", "  \n ", `pantry app for my wife ${SK}`]) {
    const r = await converse(gh, { text });
    assert.equal(r.ok, false);
    assert.equal(r.queued, false);
    assert.ok(!JSON.stringify(r).includes(SK));
  }
  assert.equal(mem.log.length, 0, "no read, write or exists call at all");
  const r2 = await converse(gh, { answers: [{ id: "success", value: `done when ${SK}` }] });
  assert.equal(r2.ok, false);
  assert.equal(mem.files.size, 0, "a secret in an answer stops the send before any file is written");
  assert.ok(!JSON.stringify(r2).includes(SK));
});

test("FD-37 Chase-only v1: allowedSenders is checked by the submit wrapper, others are refused in words and nothing is stored", async () => {
  const m = fd();
  const mem = memIo();
  const gh = m.githubQueueRunner({ io: mem.io });
  const submit = m.guardedSubmit({ runner: gh, allowedSenders: ["chase"] });
  const ok = await submit("chase", "# Pantry\nUser: me\n");
  assert.equal(ok.ok, true);
  assert.ok(ok.id);
  const before = mem.files.size;
  for (const who of ["stranger", "Chase", "chase ", "", undefined, null, 7, "chase\u0000", "cha" + "se@example.com"]) {
    const r = await submit(who, "# Pantry\nUser: me\n");
    assert.equal(r.ok, false, JSON.stringify(who));
    assert.match(r.reason, /only .* can send|not allowed|for now/i);
    if (typeof who === "string" && who.length > 2) assert.ok(!r.reason.includes(who), "the sender is not echoed");
  }
  assert.equal(mem.files.size, before, "nothing stored for a refused sender");
  for (const none of [[], undefined, null, "chase", {}]) {
    const closed = m.guardedSubmit({ runner: gh, allowedSenders: none });
    assert.equal((await closed("chase", "# P\nUser: me\n")).ok, false, `allowedSenders ${JSON.stringify(none)} refuses everyone`);
  }
  const s = await submit("chase", `# Pantry\nUser: me\nProblem: ${PW}\n`);
  assert.equal(s.ok, false);
  assert.ok(!JSON.stringify(s).includes("hunter2"));
  assert.equal(mem.files.size, before);
});

// ---- the demo CLI ----
const cli = (args) => { const r = spawnSync(process.execPath, [MOD, ...args], { encoding: "utf8", timeout: 30000 }); return { code: r.status, out: r.stdout || "", err: r.stderr || "" }; };

test("FD-38 demo CLI prints a scripted fake conversation for humans: deterministic per seed, plain, exit 0", () => {
  fd();
  const a = cli(["demo", "--seed", "alpha"]);
  assert.equal(a.code, 0, a.err);
  assert.equal(a.err, "");
  assert.equal(cli(["demo", "--seed", "alpha"]).out, a.out, "same seed, same output");
  assert.match(a.out, /Tell me the idea in a few sentences/);
  assert.match(a.out, /Here's what I heard/);
  assert.match(a.out, /I assumed/);
  assert.match(a.out, /phone proof pending/i);
  assert.ok(!/runs on a phone/i.test(a.out));
  // eslint-disable-next-line no-control-regex -- the test asserts that control characters are absent or stripped
  assert.ok(!/\x1b/.test(a.out));
  assert.ok(a.out.split("\n").length <= 80, "short enough to read");
  for (const seed of ["0", "1", "x".repeat(40), "éè"]) assert.equal(cli(["demo", "--seed", seed]).code, 0, seed);
});

test("FD-39 demo CLI boundaries: bad usage is exit 2 with one plain line and no stack", () => {
  fd();
  for (const args of [[], ["demo"], ["demo", "--seed"], ["demo", "--seed", ""], ["demo", "--seed", "x".repeat(41)], ["demo", "--seed", "a", "extra"], ["nonsense"], ["demo", "--seed", "a", "--bogus"], ["demo", "--seed", "\x1b[31m"]]) {
    const r = cli(args);
    assert.equal(r.code, 2, JSON.stringify(args));
    assert.ok(r.err.trim().length > 0 && r.err.trim().split("\n").length <= 2 && !/\n\s+at /.test(r.err), `plain reason for ${JSON.stringify(args)}: ${r.err}`);
    assert.equal(r.out, "");
  }
});

test("FD-40 the module is pure: no network, no child process, no file system, no model, imports the intake patterns", () => {
  const src = fs.readFileSync(MOD, "utf8");
  for (const re of [/child_process/, /node:fs|from\s+["']fs["']/, /node:net|node:http|node:https|node:dgram|node:tls/, /\bfetch\s*\(/, /XMLHttpRequest|WebSocket|EventSource/, /anthropic|openai|claude-\d|api\.github\.com|gh api/i, /process\.env/]) {
    assert.ok(!re.test(src), `must not match ${re}`);
  }
  assert.ok(src.length > 500, "module exists and is not empty");
});
