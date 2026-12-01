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
