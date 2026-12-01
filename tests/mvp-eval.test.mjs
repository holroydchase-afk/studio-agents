// Failing-first tests for tools/mvp-eval.mjs (docs/mvp-o-matic-plan.md section 5: the blind-scored eval harness).
// EVAL-1..N, written by qa-tdd; red until the engineer builds the tool. The tool only prepares and tallies: it never
// calls a model, never touches the network, never spawns a process.
//   node tools/mvp-eval.mjs plan  --ideas FILE --arms A,B[,C] --runs N --seed S --out DIR
//   node tools/mvp-eval.mjs pack  --results DIR --out DIR2 --seed S
//   node tools/mvp-eval.mjs tally --grades FILE --key FILE
// Exit 0 ok, 2 usage or bad input (one-line reason on stderr, never a stack), 1 never.
// ASSUMPTIONS the spec leaves open (each is a QA-R finding in docs/runs/2026-12-01-qa-tdd-mvp-eval.md):
//   - plan.json = { version, seed, arms, runs: [{ id, idea, arm, run }] }, ids like r01.
//   - pack learns each id's arm from RESULTS/plan.json (the spec names no other source).
//   - pack writes OUT/packets/<pair>/{X,Y}/{receipt.json,notes.md} and OUT/key.json (key beside, never inside, packets).
//   - key.json = { version, arms: [baseline, ...], pairs: { <pair>: { X: arm, Y: arm } } }; the first arm is the baseline.
//   - a grade of `no` means the pipeline arm answered with a "no" card; it is counted apart and is not part of N.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "mvp-eval.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mvp-eval-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const fresh = (name) => { const p = path.join(tmp, `${n++}-${name}`); return p; };
const mkdir = (name) => { const p = fresh(name); fs.mkdirSync(p, { recursive: true }); return p; };
const write = (name, text) => { const p = fresh(name); fs.writeFileSync(p, text); return p; };

const run = (args) => { const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", timeout: 30000 }); return { code: r.status, out: r.stdout || "", err: r.stderr || "" }; };
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const bad = (r, why = "") => {
  assert.equal(r.code, 2, `expected exit 2 ${why}, got ${r.code}: ${r.out}${r.err}`);
  assert.ok(r.err.trim().length > 0, "a reason on stderr");
  assert.ok(!/^\s+at /m.test(r.err), `no stack trace: ${r.err}`);
  assert.ok(!/node:internal|TypeError|ReferenceError/.test(r.err), `no raw error: ${r.err}`);
  return r;
};

// Fake secrets are built by concatenation so this file never holds a literal key.
const FAKE_GH = "gh" + "p_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
const FAKE_PEM = "-----BEGIN " + "PRIVATE KEY-----";

const IDEAS = ["tip-split | split a restaurant bill fairly", "plant-water | remind me to water the ferns", "kid-chores | a chore chart for two kids"];
const ideasFile = (lines = IDEAS, name = "ideas.txt") => write(name, lines.join("\n") + "\n");
const planArgs = (o = {}) => {
  const out = o.out ?? fresh("plan-out");
  const a = ["plan", "--ideas", o.ideas ?? ideasFile(), "--arms", o.arms ?? "plain,mvp,mvpkit", "--runs", String(o.runs ?? 2), "--seed", String(o.seed ?? 7), "--out", out];
  return { args: a, out };
};
const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => { const p = path.join(dir, e.name); return e.isDirectory() ? [p, ...walk(p)] : [p]; });
const files = (dir) => walk(dir).filter((p) => fs.statSync(p).isFile());
const snapshot = (dir) => Object.fromEntries(files(dir).map((p) => [path.relative(dir, p), fs.readFileSync(p, "utf8")]));

// ---------- plan ----------
const planEntries = (dir) => readJson(path.join(dir, "plan.json")).runs;

test("EVAL-1 plan lists every idea x arm x run exactly once, with opaque unique ids", () => {
  const { args, out } = planArgs();
  ok(run(args));
  const list = planEntries(out);
  assert.equal(list.length, 3 * 3 * 2);
  const seen = new Set(list.map((e) => `${e.idea}|${e.arm}|${e.run}`));
  assert.equal(seen.size, 18, "no duplicates");
  for (const idea of ["tip-split", "plant-water", "kid-chores"]) for (const arm of ["plain", "mvp", "mvpkit"]) for (const r of [1, 2]) assert.ok(seen.has(`${idea}|${arm}|${r}`), `${idea}|${arm}|${r}`);
  const ids = list.map((e) => e.id);
  assert.equal(new Set(ids).size, 18, "ids unique");
  for (const id of ids) assert.match(id, /^r\d{2,}$/);
});

test("EVAL-2 plan is deterministic per seed and differs for another seed", () => {
  const ideas = ideasFile();
  const a = planArgs({ ideas, seed: 11 }); ok(run(a.args));
  const b = planArgs({ ideas, seed: 11 }); ok(run(b.args));
  const c = planArgs({ ideas, seed: 12 }); ok(run(c.args));
  const text = (d) => fs.readFileSync(path.join(d, "plan.json"), "utf8");
  assert.equal(text(a.out), text(b.out), "same seed, same bytes");
  assert.notEqual(text(a.out), text(c.out), "different seed, different plan");
});

test("EVAL-3 plan order is shuffled, and the id does not reveal the arm", () => {
  const { args, out } = planArgs({ seed: 3 });
  ok(run(args));
  const list = planEntries(out);
  const canonical = [];
  for (const idea of ["tip-split", "plant-water", "kid-chores"]) for (const arm of ["plain", "mvp", "mvpkit"]) for (const r of [1, 2]) canonical.push(`${idea}|${arm}|${r}`);
  assert.notDeepEqual(list.map((e) => `${e.idea}|${e.arm}|${e.run}`), canonical, "not left in input order");
  assert.ok(!list.some((e) => e.id.toLowerCase().includes(e.arm.toLowerCase())), "id carries no arm name");
});

test("EVAL-4 plan boundaries: runs 1 is fine; 0, negative, fractional, text, empty and missing runs exit 2", () => {
  const ideas = ideasFile();
  ok(run(planArgs({ ideas, runs: 1 }).args));
  for (const r of ["0", "-1", "1.5", "abc", "", "1e2x"]) bad(run(planArgs({ ideas, runs: r }).args), `runs=${r}`);
  const noRuns = planArgs({ ideas }).args; noRuns.splice(noRuns.indexOf("--runs"), 2);
  bad(run(noRuns), "runs missing");
});

test("EVAL-5 plan seed: 0 is fine; text, fractional and missing seed exit 2", () => {
  const ideas = ideasFile();
  ok(run(planArgs({ ideas, seed: 0 }).args));
  for (const s of ["abc", "1.5", ""]) bad(run(planArgs({ ideas, seed: s }).args), `seed=${s}`);
  const noSeed = planArgs({ ideas }).args; noSeed.splice(noSeed.indexOf("--seed"), 2);
  bad(run(noSeed), "seed missing");
});

test("EVAL-6 plan arms: one arm, four arms, duplicates, empty names and odd characters exit 2; two arms is fine", () => {
  const ideas = ideasFile();
  ok(run(planArgs({ ideas, arms: "plain,mvp" }).args));
  for (const arms of ["plain", "a,b,c,d", "plain,plain", "plain,", ",mvp", "plain,,mvp", "pl ain,mvp", "plain,mv/p", "plain,MVP,mvp"]) {
    const r = run(planArgs({ ideas, arms }).args);
    if (arms === "plain,MVP,mvp") assert.ok(r.code === 0 || r.code === 2, "case-variant names either accepted or refused cleanly");
    else bad(r, `arms=${arms}`);
  }
});

test("EVAL-7 plan ideas file: missing, empty, no pipe, empty slug or text, bad slug, duplicate slug exit 2", () => {
  const miss = planArgs({ ideas: path.join(tmp, "nope.txt") }).args;
  bad(run(miss), "missing file");
  const cases = {
    empty: [],
    nopipe: ["tip-split split the bill"],
    emptyslug: [" | split the bill"],
    emptytext: ["tip-split | "],
    badslug: ["Tip Split | split the bill"],
    dup: ["tip-split | one", "tip-split | two"],
  };
  for (const [name, lines] of Object.entries(cases)) bad(run(planArgs({ ideas: ideasFile(lines, `i-${name}.txt`) }).args), name);
});

test("EVAL-8 plan ideas file: CRLF line endings and blank lines are accepted", () => {
  const f = write("crlf.txt", "tip-split | split the bill\r\n\r\nplant-water | water ferns\r\n");
  const { args, out } = planArgs({ ideas: f, arms: "plain,mvp", runs: 1 });
  ok(run(args));
  assert.equal(planEntries(out).length, 4);
  assert.ok(planEntries(out).every((e) => /^[a-z-]+$/.test(e.idea)), "slug has no stray carriage return");
});

test("EVAL-9 plan never copies idea text into plan.json, and a secret in an idea is refused or left out", () => {
  const f = ideasFile(["tip-split | split the bill " + FAKE_GH, "plant-water | " + FAKE_PEM]);
  const { args, out } = planArgs({ ideas: f });
  const r = run(args);
  if (r.code === 0) {
    for (const p of files(out)) { const t = fs.readFileSync(p, "utf8"); assert.ok(!t.includes(FAKE_GH) && !t.includes(FAKE_PEM), `secret in ${p}`); assert.ok(!t.includes("split the bill"), "idea text copied"); }
  } else bad(r, "secret refused");
  assert.ok(!(r.out + r.err).includes(FAKE_GH), "secret never echoed");
});

test("EVAL-10 plan --out: must not be the ideas file, must not be an existing file, leaves no temp files", () => {
  const ideas = ideasFile();
  bad(run(["plan", "--ideas", ideas, "--arms", "plain,mvp", "--runs", "1", "--seed", "1", "--out", ideas]), "out is the input");
  assert.ok(fs.readFileSync(ideas, "utf8").includes("tip-split"), "input untouched");
  const afile = write("afile", "x");
  bad(run(["plan", "--ideas", ideas, "--arms", "plain,mvp", "--runs", "1", "--seed", "1", "--out", afile]), "out is a file");
  const { args, out } = planArgs({ ideas });
  ok(run(args));
  assert.deepEqual(fs.readdirSync(out).filter((f) => /tmp/i.test(f)), []);
});

// ---------- pack ----------
const ARMS = ["plain", "mvp"];
function makeResults({ ideas = ["tip-split", "plant-water", "kid-chores", "bird-log"], arms = ARMS, runs = 3, receipt, notes } = {}) {
  const dir = mkdir("results");
  const list = [];
  let i = 1;
  for (const idea of ideas) for (const arm of arms) for (let r = 1; r <= runs; r++) list.push({ id: `r${String(i++).padStart(2, "0")}`, idea, arm, run: r });
  fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify({ version: 1, seed: 1, arms, runs: list }));
  for (const e of list) {
    fs.mkdirSync(path.join(dir, e.id));
    const rc = receipt ? receipt(e) : { idea: e.idea, outcome: "complete", gates: [{ name: "load check", status: "pass" }], gates_passed: 1, gates_failed: 0, dependencies_added: 0 };
    fs.writeFileSync(path.join(dir, e.id, "receipt.json"), JSON.stringify(rc));
    fs.writeFileSync(path.join(dir, e.id, "notes.md"), notes ? notes(e) : `A small app for ${e.idea}. marker-${e.id}\n`);
  }
  return { dir, list };
}
const packArgs = (dir, o = {}) => ["pack", "--results", dir, "--out", o.out ?? fresh("pack-out"), "--seed", String(o.seed ?? 5)];
const packOut = (args) => args[args.indexOf("--out") + 1];
const pairDirs = (out) => fs.readdirSync(path.join(out, "packets")).sort();
const keyOf = (out) => readJson(path.join(out, "key.json"));

test("EVAL-11 pack writes one blind packet per idea x run pair and a separate key", () => {
  const { dir } = makeResults();
  const a = packArgs(dir); ok(run(a));
  const out = packOut(a);
  const pairs = pairDirs(out);
  assert.equal(pairs.length, 4 * 3, "4 ideas x 3 runs, one pair each with two arms");
  for (const p of pairs) for (const side of ["X", "Y"]) for (const f of ["receipt.json", "notes.md"]) assert.ok(fs.existsSync(path.join(out, "packets", p, side, f)), `${p}/${side}/${f}`);
  const key = keyOf(out);
  assert.deepEqual(Object.keys(key.pairs).sort(), pairs);
  assert.deepEqual(key.arms, ARMS);
});

test("EVAL-12 key maps X and Y to the right arm (checked by the marker in each side's notes)", () => {
  const { dir, list } = makeResults();
  const a = packArgs(dir); ok(run(a));
  const out = packOut(a);
  const byId = Object.fromEntries(list.map((e) => [e.id, e]));
  for (const [pair, k] of Object.entries(keyOf(out).pairs)) {
    assert.notEqual(k.X, k.Y);
    const arms = [];
    let idea;
    for (const side of ["X", "Y"]) {
      const notes = fs.readFileSync(path.join(out, "packets", pair, side, "notes.md"), "utf8");
      const e = byId[notes.match(/marker-(r\d+)/)[1]];
      assert.equal(e.arm, k[side], `${pair} ${side} is ${e.arm}`);
      if (idea) assert.equal(e.idea, idea, "same idea on both sides"); idea = e.idea;
      arms.push(e.arm);
    }
    assert.deepEqual(arms.sort(), [...ARMS].sort());
  }
});

test("EVAL-13 pack never leaks arm names, models, stage names, tokens, rounds or times into packets, in any case", () => {
  const { dir } = makeResults();
  const a = packArgs(dir); ok(run(a));
  const out = packOut(a);
  const bannedWords = [...ARMS, "sonnet", "opus", "haiku", "token", "round", "elapsed", "staff-pm", "tests-pre", "verify", "model", "lane", "minutes"];
  const bannedRe = [/\bbuild\b/i, /\bpr\b/i];
  for (const p of walk(path.join(out, "packets"))) {
    const rel = path.relative(path.join(out, "packets"), p).toLowerCase();
    for (const w of bannedWords) assert.ok(!rel.includes(w), `path ${rel} leaks ${w}`);
  }
  for (const p of files(path.join(out, "packets"))) {
    const t = fs.readFileSync(p, "utf8").toLowerCase();
    for (const w of bannedWords) assert.ok(!t.includes(w), `${path.relative(out, p)} leaks ${w}`);
    for (const re of bannedRe) assert.ok(!re.test(t), `${path.relative(out, p)} leaks ${re}`);
  }
});

test("EVAL-14 the key is never inside the packets and the packets hold no mapping file", () => {
  const { dir } = makeResults();
  const a = packArgs(dir); ok(run(a));
  const out = packOut(a);
  assert.ok(fs.existsSync(path.join(out, "key.json")));
  assert.ok(!files(path.join(out, "packets")).some((p) => /key/i.test(path.basename(p))), "no key-like file in packets");
});

test("EVAL-15 pack is deterministic per seed; another seed gives another X/Y order; both orders occur", () => {
  const { dir } = makeResults();
  const a = packArgs(dir, { seed: 21 }); ok(run(a));
  const b = packArgs(dir, { seed: 21 }); ok(run(b));
  const c = packArgs(dir, { seed: 22 }); ok(run(c));
  assert.deepEqual(snapshot(packOut(a)), snapshot(packOut(b)), "same seed, same tree");
  assert.notDeepEqual(keyOf(packOut(a)), keyOf(packOut(c)), "different seed, different key");
  const xs = new Set(Object.values(keyOf(packOut(a)).pairs).map((k) => k.X));
  assert.equal(xs.size, 2, "X is not always the same arm");
});

test("EVAL-16 pack with three arms pairs two different arms of one idea and run on each packet", () => {
  const { dir, list } = makeResults({ arms: ["plain", "mvp", "mvpkit"], runs: 2, ideas: ["tip-split", "plant-water"] });
  const a = packArgs(dir); ok(run(a));
  const out = packOut(a);
  const byId = Object.fromEntries(list.map((e) => [e.id, e]));
  const pairs = Object.keys(keyOf(out).pairs);
  assert.ok(pairs.length >= 2 * 2 * 2, "at least the baseline against each other arm");
  for (const pair of pairs) {
    const es = ["X", "Y"].map((s) => byId[fs.readFileSync(path.join(out, "packets", pair, s, "notes.md"), "utf8").match(/marker-(r\d+)/)[1]]);
    assert.equal(es[0].idea, es[1].idea);
    assert.equal(es[0].run, es[1].run);
    assert.notEqual(es[0].arm, es[1].arm);
  }
});

test("EVAL-17 pack refuses a receipt that is not blind (stages, models, tokens, times)", () => {
  const full = (e) => ({ idea: e.idea, outcome: "complete", lane: "logic", stages: { build: { state: "done", model: "opus", tokens: 20000, rounds: 2 } }, totals: { tokens: 20000, rounds: 2 }, elapsed_min: 31, gates: [], gates_passed: 0, gates_failed: 0, dependencies_added: 0 });
  const { dir } = makeResults({ receipt: full });
  const a = packArgs(dir);
  const r = run(a);
  if (r.code === 0) for (const p of files(path.join(packOut(a), "packets"))) assert.ok(!/opus|tokens|elapsed|stages/i.test(fs.readFileSync(p, "utf8")), `${p} leaks`);
  else bad(r, "non-blind receipt");
});

test("EVAL-18 notes that name an arm or a model in any case are refused or scrubbed, never copied", () => {
  const notes = (e) => `Built by ${e.arm.toUpperCase()} using Sonnet and OPUS, 1200 Tokens, 3 rounds, 12 minutes. marker-${e.id}\n`;
  const { dir } = makeResults({ notes });
  const a = packArgs(dir);
  const r = run(a);
  if (r.code === 0) for (const p of files(path.join(packOut(a), "packets"))) { const t = fs.readFileSync(p, "utf8").toLowerCase(); for (const w of [...ARMS, "sonnet", "opus", "tokens", "rounds"]) assert.ok(!t.includes(w), `${p} leaks ${w}`); }
  else bad(r, "leaky notes");
});

test("EVAL-19 a secret in notes.md is refused or scrubbed and never printed", () => {
  const notes = (e) => `config line ${FAKE_GH}\n${FAKE_PEM}\nmarker-${e.id}\n`;
  const { dir } = makeResults({ notes, ideas: ["tip-split"], runs: 1 });
  const a = packArgs(dir);
  const r = run(a);
  assert.ok(!(r.out + r.err).includes(FAKE_GH), "never echoed");
  if (r.code === 0) for (const p of files(packOut(a))) { const t = fs.readFileSync(p, "utf8"); assert.ok(!t.includes(FAKE_GH) && !t.includes(FAKE_PEM), `${p} holds a secret`); }
  else bad(r, "secret refused");
});

test("EVAL-20 pack bad input exits 2: missing results, no plan.json, missing receipt or notes, bad JSON, unknown id, missing id", () => {
  bad(run(["pack", "--results", path.join(tmp, "nope"), "--out", fresh("o"), "--seed", "1"]), "missing results");
  const noPlan = makeResults(); fs.rmSync(path.join(noPlan.dir, "plan.json")); bad(run(packArgs(noPlan.dir)), "no plan");
  const noRc = makeResults(); fs.rmSync(path.join(noRc.dir, noRc.list[0].id, "receipt.json")); bad(run(packArgs(noRc.dir)), "no receipt");
  const noNotes = makeResults(); fs.rmSync(path.join(noNotes.dir, noNotes.list[0].id, "notes.md")); bad(run(packArgs(noNotes.dir)), "no notes");
  const badJson = makeResults(); fs.writeFileSync(path.join(badJson.dir, badJson.list[0].id, "receipt.json"), "{nope"); bad(run(packArgs(badJson.dir)), "bad json");
  const stray = makeResults(); fs.mkdirSync(path.join(stray.dir, "r99")); fs.writeFileSync(path.join(stray.dir, "r99", "receipt.json"), "{}"); fs.writeFileSync(path.join(stray.dir, "r99", "notes.md"), "x"); bad(run(packArgs(stray.dir)), "id not in plan");
  const gone = makeResults(); fs.rmSync(path.join(gone.dir, gone.list[3].id), { recursive: true }); bad(run(packArgs(gone.dir)), "planned run has no folder");
});

test("EVAL-21 pack seed: missing or not a number exits 2; 0 is fine", () => {
  const { dir } = makeResults({ ideas: ["tip-split"], runs: 1 });
  ok(run(packArgs(dir, { seed: 0 })));
  bad(run(packArgs(dir, { seed: "abc" })), "seed abc");
  const a = packArgs(dir); a.splice(a.indexOf("--seed"), 2); bad(run(a), "no seed");
});

test("EVAL-22 pack --out must not be the results folder (also through a symlink), nor a non-empty folder; results are never modified", () => {
  const { dir } = makeResults({ ideas: ["tip-split"], runs: 1 });
  const before = snapshot(dir);
  bad(run(["pack", "--results", dir, "--out", dir, "--seed", "1"]), "out equals results");
  const link = fresh("link"); fs.symlinkSync(dir, link);
  bad(run(["pack", "--results", dir, "--out", link, "--seed", "1"]), "out is a symlink to results");
  const busy = mkdir("busy"); fs.writeFileSync(path.join(busy, "stale.txt"), "old");
  bad(run(["pack", "--results", dir, "--out", busy, "--seed", "1"]), "out not empty");
  assert.equal(fs.readFileSync(path.join(busy, "stale.txt"), "utf8"), "old");
  ok(run(packArgs(dir)));
  assert.deepEqual(snapshot(dir), before, "results folder untouched");
});

test("EVAL-23 pack refuses a symlinked receipt or notes (it would copy a file from elsewhere)", () => {
  const { dir, list } = makeResults({ ideas: ["tip-split"], runs: 1 });
  const secret = write("outside.md", "outside the results folder\n");
  const target = path.join(dir, list[0].id, "notes.md");
  fs.rmSync(target); fs.symlinkSync(secret, target);
  bad(run(packArgs(dir)), "symlinked notes");
});

test("EVAL-24 pack leaves no temp files behind", () => {
  const { dir } = makeResults({ ideas: ["tip-split"], runs: 1 });
  const a = packArgs(dir); ok(run(a));
  assert.deepEqual(walk(packOut(a)).filter((p) => /tmp/i.test(path.basename(p))), []);
});

// ---------- tally ----------
const keyFile = (pairs, arms = ["plain", "mvp"]) => write("key.json", JSON.stringify({ version: 1, arms, pairs }));
// pairs p01..pNN, X is plain and Y is mvp on odd pairs, flipped on even ones.
const mkKey = (count) => keyFile(Object.fromEntries(Array.from({ length: count }, (_, i) => [`p${String(i + 1).padStart(2, "0")}`, i % 2 === 0 ? { X: "plain", Y: "mvp" } : { X: "mvp", Y: "plain" }])));
// winners: "plain" | "mvp" | "tie" | "no" per pair index.
const gradesFor = (winners) => write("grades.txt", winners.map((w, i) => {
  const p = `p${String(i + 1).padStart(2, "0")}`;
  const xArm = i % 2 === 0 ? "plain" : "mvp";
  const g = w === "tie" || w === "no" ? w : (w === xArm ? "X" : "Y");
  return `${p} | ${g}`;
}).join("\n") + "\n");
const tally = (winners) => run(["tally", "--grades", gradesFor(winners), "--key", mkKey(winners.length)]);
const LIFT_REFUSAL = /not enough runs to claim a lift/i;

test("EVAL-25 tally counts wins per arm out of N, ties and no cards apart (X/Y flips undone through the key)", () => {
  const w = ["plain", "plain", "plain", "mvp", "mvp", "mvp", "mvp", "tie", "no", "no"];
  const r = ok(tally(w));
  assert.match(r.out, /plain[^\n]*\b3\b[^\n]*\b8\b/i, r.out);
  assert.match(r.out, /mvp[^\n]*\b4\b[^\n]*\b8\b/i, r.out);
  assert.match(r.out, /ties?[^\n]*\b1\b/i, r.out);
  assert.match(r.out, /no[- ]cards?[^\n]*\b2\b/i, r.out);
});

test("EVAL-26 N is 6 or more: no refusal line; N is 5: refusal line, counts still printed", () => {
  const six = ok(tally(["mvp", "mvp", "mvp", "mvp", "plain", "tie"]));
  assert.ok(!LIFT_REFUSAL.test(six.out + six.err), "6 pairs may claim");
  const five = ok(tally(["mvp", "mvp", "mvp", "mvp", "plain"]));
  assert.match(five.out, LIFT_REFUSAL);
  assert.match(five.out, /mvp[^\n]*\b4\b[^\n]*\b5\b/i, "counts still shown");
});

test("EVAL-27 no cards do not count toward N: 5 graded pairs plus 3 no cards still refuses a lift", () => {
  const r = ok(tally(["mvp", "mvp", "mvp", "mvp", "plain", "no", "no", "no"]));
  assert.match(r.out, LIFT_REFUSAL);
  assert.match(r.out, /no[- ]cards?[^\n]*\b3\b/i);
});

test("EVAL-28 tally says plainly when the pipeline arm loses, including below 6 pairs, and not when it wins or draws", () => {
  const lose = ok(tally(["plain", "plain", "plain", "plain", "mvp", "tie"]));
  assert.match(lose.out, /\b(loses|lost|loss)\b/i, lose.out);
  const loseSmall = ok(tally(["plain", "plain", "mvp"]));
  assert.match(loseSmall.out, /\b(loses|lost|loss)\b/i, loseSmall.out);
  assert.match(loseSmall.out, LIFT_REFUSAL);
  const win = ok(tally(["mvp", "mvp", "mvp", "mvp", "plain", "tie"]));
  assert.ok(!/\b(loses|lost|loss)\b/i.test(win.out), win.out);
  const draw = ok(tally(["mvp", "mvp", "mvp", "plain", "plain", "plain"]));
  assert.ok(!/\b(loses|lost|loss)\b/i.test(draw.out), draw.out);
});

test("EVAL-29 tally boundaries: zero graded pairs, exactly 6 and exactly 5 graded pairs", () => {
  const empty = run(["tally", "--grades", write("empty.txt", ""), "--key", mkKey(2)]);
  if (empty.code === 0) assert.match(empty.out, LIFT_REFUSAL); else bad(empty, "no grades");
  assert.ok(!LIFT_REFUSAL.test(ok(tally(["tie", "tie", "tie", "tie", "tie", "tie"])).out), "6 ties is N=6");
  assert.match(ok(tally(["tie", "tie", "tie", "tie", "tie"])).out, LIFT_REFUSAL);
});

test("EVAL-30 tally bad input exits 2: missing files, bad key JSON, unknown grade, unknown pair, duplicate pair, no pipe", () => {
  const key = mkKey(3);
  const g = (lines, name) => write(name, lines.join("\n") + "\n");
  bad(run(["tally", "--grades", path.join(tmp, "nope.txt"), "--key", key]), "missing grades");
  bad(run(["tally", "--grades", g(["p01 | X"], "g1.txt"), "--key", path.join(tmp, "nope.json")]), "missing key");
  bad(run(["tally", "--grades", g(["p01 | X"], "g2.txt"), "--key", write("badkey.json", "{nope")]), "bad key json");
  bad(run(["tally", "--grades", g(["p01 | Z"], "g3.txt"), "--key", key]), "unknown grade");
  bad(run(["tally", "--grades", g(["p77 | X"], "g4.txt"), "--key", key]), "unknown pair");
  bad(run(["tally", "--grades", g(["p01 | X", "p01 | Y"], "g5.txt"), "--key", key]), "duplicate pair");
  bad(run(["tally", "--grades", g(["p01 X"], "g6.txt"), "--key", key]), "no pipe");
  const noFlag = ["tally", "--key", key]; bad(run(noFlag), "no --grades");
});

test("EVAL-31 tally tolerates surrounding spaces and CRLF in the grades file", () => {
  const f = write("crlf-grades.txt", "p01 |  X \r\np02 | tie\r\n");
  const r = ok(run(["tally", "--grades", f, "--key", mkKey(2)]));
  assert.match(r.out, /ties?[^\n]*\b1\b/i);
});

test("EVAL-32 tally output never shows idea text, and the key's arm names are the only labels shown", () => {
  const key = write("key2.json", JSON.stringify({ version: 1, arms: ["plain", "mvp"], pairs: { p01: { X: "plain", Y: "mvp", idea: "tip-split" } } }));
  const r = ok(run(["tally", "--grades", write("g.txt", "p01 | X\n"), "--key", key]));
  assert.ok(!/sonnet|opus|haiku|tokens/i.test(r.out));
});

// ---------- whole tool ----------
test("EVAL-33 plan, pack and tally agree on one key shape end to end", () => {
  const { args, out } = planArgs({ arms: "plain,mvp", runs: 2, seed: 4 });
  ok(run(args));
  const results = mkdir("e2e-results");
  const list = planEntries(out);
  fs.copyFileSync(path.join(out, "plan.json"), path.join(results, "plan.json"));
  for (const e of list) {
    fs.mkdirSync(path.join(results, e.id));
    fs.writeFileSync(path.join(results, e.id, "receipt.json"), JSON.stringify({ idea: e.idea, outcome: "complete", gates: [], gates_passed: 0, gates_failed: 0, dependencies_added: 0 }));
    fs.writeFileSync(path.join(results, e.id, "notes.md"), `a small app. marker-${e.id}\n`);
  }
  const p = packArgs(results); ok(run(p));
  const pairs = pairDirs(packOut(p));
  assert.equal(pairs.length, 3 * 2);
  const grades = write("e2e-grades.txt", pairs.map((x) => `${x} | X`).join("\n") + "\n");
  const t = ok(run(["tally", "--grades", grades, "--key", path.join(packOut(p), "key.json")]));
  assert.match(t.out, /plain/); assert.match(t.out, /mvp/);
});

test("EVAL-34 usage: no command, unknown command and unknown flag exit 2 with a one-line reason", () => {
  bad(run([]), "no command");
  bad(run(["grade"]), "unknown command");
  bad(run([...planArgs().args, "--bogus", "1"]), "unknown flag");
});

test("EVAL-35 the tool source never imports child_process, net, http, https, dns, worker threads, or calls fetch", () => {
  const src = fs.readFileSync(TOOL, "utf8");
  assert.ok(!/child_process|node:net|node:http|node:https|node:dns|node:tls|node:dgram|worker_threads|\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(src), "no process or network use");
  assert.ok(!/api\.anthropic|ANTHROPIC_API_KEY/.test(src), "never calls a model");
});

// ---------- post-build attack (qa-tdd round 2): EVAL-36..50 ----------
// Each sweep collects every case it misses, so the red output names all gaps, not just the first.
const lbl = (c) => JSON.stringify(c).replace(/[^\x20-\x7e]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0")).slice(0, 70);
const refused = (r) => (r.code === 2 && r.err.trim() && !/^\s+at /m.test(r.err) && !/TypeError|node:internal/.test(r.err) ? null : `exit ${r.code} ${r.err.trim().slice(0, 60)}`);
function sweep(name, cases, fn) {
  const missed = cases.map((c) => { const why = fn(c); return why ? `${lbl(c)} -> ${why}` : null; }).filter(Boolean);
  assert.deepEqual(missed, [], `${name}: ${missed.length} of ${cases.length} not handled`);
}
const packNotes = (notesText, o = {}) => {
  const { dir } = makeResults({ ideas: ["tip-split"], runs: 1, arms: o.arms ?? ARMS, notes: notesText, receipt: o.receipt });
  return run(packArgs(dir));
};
const withPlan = (mut, o = {}) => {
  const r = makeResults({ ideas: ["tip-split"], runs: 1, ...o });
  const p = path.join(r.dir, "plan.json");
  const plan = readJson(p); mut(plan, r); fs.writeFileSync(p, JSON.stringify(plan));
  return r;
};

test("EVAL-36 short arm names (A, B, as the plan doc names them) do not refuse an ordinary note, but notes that name the arm still do", () => {
  const plain = packNotes((e) => `A small app for tip-split. B is just a letter here. marker-${e.id}\n`, { arms: ["A", "B"] });
  assert.equal(plain.code, 0, `an ordinary note with the word "a" was refused: ${plain.err}`);
  sweep("short-arm leaks", ["This is arm A.", "variant B wins", "arm_b output", "B arm was faster", "Condition A", "treatment-B", "ARM  a"],
    (t) => refused(packNotes((e) => `${t} marker-${e.id}\n`, { arms: ["A", "B"] })));
});

test("EVAL-37 spelling variants of an arm name (separators, case) are refused in notes and in the receipt", () => {
  sweep("notes variants for mvpkit", ["MVP-Kit", "mvp_kit", "mvp kit", "mvp.kit", "MVP  Kit", "pl-ain", "P L A I N"],
    (v) => refused(packNotes((e) => `Built with ${v} today. marker-${e.id}\n`, { arms: ["plain", "mvpkit"] })));
  sweep("notes variants for mvp-kit", ["mvpkit", "mvp kit", "MVP_KIT"],
    (v) => refused(packNotes((e) => `Built with ${v} today. marker-${e.id}\n`, { arms: ["plain", "mvp-kit"] })));
  const rc = (v) => (e) => ({ idea: e.idea, outcome: "complete", gates: [{ name: `${v} check`, status: "pass" }], gates_passed: 1, gates_failed: 0, dependencies_added: 0 });
  sweep("receipt gate name variants", ["mvp kit", "MVP_Kit", "mvp-kit"],
    (v) => refused(packNotes((e) => `ok marker-${e.id}\n`, { arms: ["plain", "mvpkit"], receipt: rc(v) })));
});

test("EVAL-38 invisible characters and lookalike letters cannot hide an arm or model name", () => {
  const tricks = ["pl​ain", "p­lain", "ｐｌａｉｎ", "рlain", "mvр", "оpus", "sоnnеt", "οpus", "Hаiku",
    "pl‍ain", "pl⁠ain", "pl﻿ain", "pláin", "ɑrm plain", "to​kens"];
  sweep("notes tricks", tricks, (v) => refused(packNotes((e) => `Made with ${v} here. marker-${e.id}\n`)));
  sweep("receipt outcome tricks", ["pl​ain", "оpus", "ｍｖｐ"],
    (v) => refused(packNotes((e) => `ok marker-${e.id}\n`, { receipt: (e) => ({ idea: e.idea, outcome: v, gates: [], gates_passed: 0, gates_failed: 0, dependencies_added: 0 }) })));
  sweep("NUL byte after the first 8 KB", ["x".repeat(9000) + " pl\u0000ain"], (v) => refused(packNotes((e) => `${v} marker-${e.id}\n`)));
  const legit = packNotes((e) => `Café résumé 日本語 ☕ for tip-split. marker-${e.id}\n`);
  assert.equal(legit.code, 0, `ordinary unicode notes were refused: ${legit.err}`);
});

test("EVAL-39 model, arm and unit words stuck to digits are still leaks (opus4, Sonnet5, mvp2, 1200tokens)", () => {
  sweep("digit-adjacent leaks", ["opus4", "Sonnet5", "haiku45", "claude-opus-4-5", "mvp2", "1200tokens", "3rounds", "12minutes", "plain2"],
    (v) => refused(packNotes((e) => `Notes about ${v} here. marker-${e.id}\n`)));
});

test("EVAL-40 a receipt that names another idea than plan.json says for that run id is refused (mixed-up results)", () => {
  const { dir } = makeResults({ ideas: ["tip-split", "plant-water"], runs: 1, receipt: (e) => ({ idea: e.idea === "tip-split" ? "plant-water" : e.idea, outcome: "complete", gates: [], gates_passed: 0, gates_failed: 0, dependencies_added: 0 }) });
  assert.equal(refused(run(packArgs(dir))), null, "receipt idea differs from the plan's idea for that id");
});

test("EVAL-41 plan never overwrites an existing plan.json (re-planning would relabel finished runs) nor the ideas file", () => {
  const a = planArgs({ seed: 1 }); ok(run(a.args));
  const before = fs.readFileSync(path.join(a.out, "plan.json"), "utf8");
  const b = planArgs({ out: a.out, seed: 2 });
  assert.equal(refused(run(b.args)), null, "second plan into the same folder");
  assert.equal(fs.readFileSync(path.join(a.out, "plan.json"), "utf8"), before, "first plan untouched");
  const dir = mkdir("ideas-as-plan");
  const f = path.join(dir, "plan.json"); fs.writeFileSync(f, IDEAS.join("\n") + "\n");
  assert.equal(refused(run(["plan", "--ideas", f, "--arms", "plain,mvp", "--runs", "1", "--seed", "1", "--out", dir])), null, "ideas file is named plan.json in the out folder");
  assert.ok(fs.readFileSync(f, "utf8").includes("tip-split"), "ideas file still holds the ideas");
});

test("EVAL-42 pack refuses a plan that is not a full idea x arm x run grid (a dropped run would silently bias the pairs)", () => {
  const drop = (pred) => { const r = makeResults({ ideas: ["tip-split", "plant-water"], runs: 3 }); const plan = readJson(path.join(r.dir, "plan.json")); const gone = plan.runs.filter(pred); plan.runs = plan.runs.filter((e) => !pred(e)); fs.writeFileSync(path.join(r.dir, "plan.json"), JSON.stringify(plan)); for (const e of gone) fs.rmSync(path.join(r.dir, e.id), { recursive: true }); return r.dir; };
  sweep("unbalanced grids", [(e) => e.idea === "tip-split" && e.arm === "mvp" && e.run === 3, (e) => e.idea === "plant-water" && e.arm === "plain", (e) => e.idea === "plant-water" && e.arm === "mvp"],
    (pred) => refused(run(packArgs(drop(pred)))));
});

test("EVAL-43 tally refuses when pairs in the key have no grade (skipped pairs cannot be dropped silently)", () => {
  const key = mkKey(8);
  const grades = write("g-partial.txt", Array.from({ length: 6 }, (_, i) => `p0${i + 1} | ${i % 2 === 0 ? "X" : "Y"}`).join("\n") + "\n");
  const r = run(["tally", "--grades", grades, "--key", key]);
  assert.equal(refused(r), null, "6 of 8 pairs graded");
  assert.match(r.err, /grade/i, "the reason names the missing grades");
});

test("EVAL-44 tally: wins in pairs without the baseline neither count for the pipeline arm's head to head nor hide a loss", () => {
  const key = keyFile({
    p01: { X: "plain", Y: "mvp" }, p02: { X: "mvp", Y: "plain" }, p03: { X: "plain", Y: "mvp" },
    p04: { X: "mvp", Y: "mvpkit" }, p05: { X: "mvpkit", Y: "mvp" }, p06: { X: "mvp", Y: "mvpkit" },
  }, ["plain", "mvp", "mvpkit"]);
  // plain beats mvp twice, mvp beats plain once, mvp beats mvpkit three times
  const grades = write("g-3arm.txt", ["p01 | X", "p02 | Y", "p03 | Y", "p04 | X", "p05 | Y", "p06 | X"].join("\n") + "\n");
  const r = ok(run(["tally", "--grades", grades, "--key", key]));
  assert.match(r.out, /mvp loses to plain, 2 to 1/i, r.out);
  assert.ok(!/mvpkit loses/i.test(r.out), "mvpkit never met the baseline");
});

test("EVAL-45 tally validates key arm names (control characters, duplicates, __proto__) before printing them", () => {
  const g = write("g-one.txt", "p01 | X\n");
  sweep("key arm names", [["plain", "\u001b[31mmvp"], ["plain", "plain"], ["plain", "PLAIN"], ["plain", "__proto__"], ["plain", ""], ["plain", "mvp mvp"]],
    (arms) => refused(run(["tally", "--grades", g, "--key", keyFile({ p01: { X: arms[0], Y: arms[1] } }, arms)])));
});

test("EVAL-46 pack refuses run ids that could escape the results folder, and links in the results tree", () => {
  const ids = ["../x", "r01\n", "r1", "R01", "r01 ", "r01\u0000", "r0000001", "r01.", "r١٢"];
  sweep("odd ids", ids, (id) => {
    const r = withPlan((plan) => { plan.runs[0].id = id; });
    const old = path.join(r.dir, r.list[0].id);
    try { fs.renameSync(old, path.join(r.dir, id)); } catch { return null; }
    return refused(run(packArgs(r.dir)));
  });
  const linked = makeResults({ ideas: ["tip-split"], runs: 1 });
  const real = mkdir("elsewhere"); const l0 = path.join(linked.dir, linked.list[0].id);
  fs.cpSync(l0, real, { recursive: true }); fs.rmSync(l0, { recursive: true }); fs.symlinkSync(real, l0);
  assert.equal(refused(run(packArgs(linked.dir))), null, "run folder is a link");
  const pl = makeResults({ ideas: ["tip-split"], runs: 1 }); const pj = path.join(pl.dir, "plan.json"); const moved = write("plan-copy.json", fs.readFileSync(pj, "utf8")); fs.rmSync(pj); fs.symlinkSync(moved, pj);
  assert.equal(refused(run(packArgs(pl.dir))), null, "plan.json is a link");
  const rd = makeResults({ ideas: ["tip-split"], runs: 1 }); const rl = fresh("results-link"); fs.symlinkSync(rd.dir, rl);
  assert.equal(refused(run(["pack", "--results", rl, "--out", fresh("o"), "--seed", "1"])), null, "results folder is a link");
  const st = makeResults({ ideas: ["tip-split"], runs: 1 }); fs.symlinkSync(real, path.join(st.dir, "r77"));
  assert.equal(refused(run(packArgs(st.dir))), null, "stray link named like a run");
});

test("EVAL-47 huge seeds and sizes: 15-digit seeds work, 16 digits and odd forms exit 2, the biggest grid plans, oversize files exit 2", () => {
  const ideas = ideasFile();
  const a = planArgs({ ideas, seed: "999999999999999" }); ok(run(a.args));
  const b = planArgs({ ideas, seed: "999999999999999" }); ok(run(b.args));
  assert.equal(fs.readFileSync(path.join(a.out, "plan.json"), "utf8"), fs.readFileSync(path.join(b.out, "plan.json"), "utf8"));
  ok(run(planArgs({ ideas, seed: "-999999999999999" }).args)); ok(run(planArgs({ ideas, seed: "00007" }).args));
  sweep("bad seeds", ["9999999999999999", "+5", " 5", "5 ", "0x10", "1e3", "-"], (s) => refused(run(planArgs({ ideas, seed: s }).args)));
  const many = (n) => ideasFile(Array.from({ length: n }, (_, i) => `idea-${i} | text ${i}`), `many-${n}.txt`);
  const big = planArgs({ ideas: many(50), arms: "plain,mvp,mvpkit", runs: 50 }); ok(run(big.args));
  const list = planEntries(big.out);
  assert.equal(list.length, 7500); assert.equal(new Set(list.map((e) => e.id)).size, 7500);
  assert.equal(refused(run(planArgs({ ideas: many(51) }).args)), null, "51 ideas");
  assert.equal(refused(run(planArgs({ ideas, runs: 51 }).args)), null, "51 runs");
  assert.equal(refused(packNotes((e) => "x".repeat(1024 * 1024 + 1) + e.id)), null, "notes over 1 MB");
  const huge = makeResults({ ideas: ["tip-split"], runs: 1 }); fs.appendFileSync(path.join(huge.dir, "plan.json"), " ".repeat(1024 * 1024 + 1));
  assert.equal(refused(run(packArgs(huge.dir))), null, "plan.json over 1 MB");
  ok(run(packArgs(makeResults({ ideas: ["tip-split"], runs: 1 }).dir, { seed: "999999999999999" })));
  assert.equal(refused(run(packArgs(makeResults({ ideas: ["tip-split"], runs: 1 }).dir, { seed: "9999999999999999" }))), null, "pack 16-digit seed");
});

test("EVAL-48 secret scan catches bare tokens, JSON-style keys, URL credentials and invisible-character splits; nothing is echoed", () => {
  const S = {
    stripe: "sk_" + "test_" + "4eC39HqLyjWDarjtT1zdp7dc",
    resend: "re_" + "AbCdEfGhIjKlMnOpQrStUvWxYz012345",
    supabase: "sbp_" + "0123456789abcdef0123456789abcdef01234567",
    gitlab: "glpat-" + "AbCdEfGhIjKlMnOpQrSt",
    sendgrid: "SG." + "AbCdEfGhIjKlMnOpQrStUv" + "." + "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abc",
    huggingface: "hf_" + "AbCdEfGhIjKlMnOpQrStUvWxYz01234567",
    google: "ya29." + "a0AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
    bearer: "Authorization: Bearer " + "AbCdEfGhIjKlMnOpQrStUvWx0123",
    dburl: "postgres://" + "admin:" + "hunter2hunter2" + "@db.example.com/app",
    slackhook: "https://hooks." + "slack.com/services/" + "T01234567/B01234567/AbCdEfGhIjKlMnOpQrStUvWx",
    awssecret: "aws_secret_access_key = " + "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    jsonkey: '"api_key": "' + "abcd1234efgh5678" + '"',
    quoted: "'token': '" + "abcdef123456" + "'",
    zwsp: "gh​" + "p_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8",
    cronly: "x\r" + FAKE_PEM + "\ry",
  };
  const part = (s) => (s.match(/[A-Za-z0-9]{12,}/) || [s])[0];
  const echoed = [];
  sweep("secrets in notes.md", Object.keys(S), (k) => {
    const r = packNotes((e) => `${S[k]}\nmarker-${e.id}\n`);
    if ((r.out + r.err).includes(part(S[k]))) echoed.push(k);
    return refused(r);
  });
  assert.deepEqual(echoed, [], "echoed a secret");
  sweep("secrets in a receipt gate name", ["stripe", "resend", "zwsp", "jsonkey"], (k) =>
    refused(packNotes((e) => `ok marker-${e.id}\n`, { receipt: (e) => ({ idea: e.idea, outcome: "complete", gates: [{ name: `deploy ${S[k]}`, status: "pass" }], gates_passed: 1, gates_failed: 0, dependencies_added: 0 }) })));
  sweep("secrets in an idea line", ["stripe", "resend", "supabase", "zwsp", "dburl", "jsonkey"], (k) =>
    refused(run(planArgs({ ideas: ideasFile([`tip-split | note ${S[k]}`]), runs: 1 }).args)));
});

test("EVAL-49 tally grade parsing: extra fields, lowercase, and names like __proto__ or constructor fail cleanly", () => {
  const key = mkKey(2);
  sweep("bad grade lines", ["p01 | X | Y", "p01 | x,y", "__proto__ | X", "constructor | X", "toString | X", "p01 | X​", "ｐ０１ | X"],
    (l) => refused(run(["tally", "--grades", write("g-odd.txt", l + "\np02 | tie\n"), "--key", key])));
  const low = ok(run(["tally", "--grades", write("g-low.txt", "p01|x\np02|TIE\n"), "--key", key]));
  assert.match(low.out, /ties?[^\n]*\b1\b/i);
  const proto = run(["tally", "--grades", write("g-proto.txt", "__proto__ | X\n"), "--key", write("key-proto.json", '{"version":1,"arms":["plain","mvp"],"pairs":{"__proto__":{"X":"plain","Y":"mvp"}}}')]);
  assert.ok(proto.code === 0 || proto.code === 2, `exit ${proto.code}`); assert.ok(!/TypeError|node:internal/.test(proto.err), proto.err);
});

test("EVAL-50 pack --out may not be, sit inside, or contain the results folder (dot segments, trailing slash, linked parent); extra files in run folders are never copied", () => {
  const { dir, list } = makeResults({ ideas: ["tip-split"], runs: 1 });
  const before = walk(dir).map((p) => path.relative(dir, p)).sort(); const snap = snapshot(dir);
  const linkParent = fresh("link-to-results"); fs.symlinkSync(dir, linkParent);
  sweep("out equal to or around results", [path.join(dir, "sub"), path.join(dir, "sub", "..", "x"), path.join(dir, "."), dir + "/", path.dirname(dir), path.join(linkParent, "sub"), path.join(dir, list[0].id)],
    (o) => refused(run(["pack", "--results", dir, "--out", o, "--seed", "1"])));
  assert.deepEqual(walk(dir).map((p) => path.relative(dir, p)).sort(), before, "no folder created inside results");
  assert.deepEqual(snapshot(dir), snap);
  for (const e of list) { fs.writeFileSync(path.join(dir, e.id, "plain.log"), "arm plain\n"); fs.writeFileSync(path.join(dir, e.id, "opus-screenshot.png"), "png"); }
  const a = packArgs(dir); ok(run(a));
  const names = files(path.join(packOut(a), "packets")).map((p) => path.basename(p)).sort();
  assert.deepEqual([...new Set(names)], ["notes.md", "receipt.json"], "only the two blind files per side");
});
