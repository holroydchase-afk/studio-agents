// Failing-first tests for tools/top-bar-grade.mjs (docs/product/SPEC-TOP-BAR-RUBRIC.md: TBR-1..TBR-9, rules TBR-R1..R9).
// Written by qa-tdd; red until the engineer builds the tool. Plain Node, no network, zero dependencies.
// The CLI contract these tests assume is now stated in docs/product/SPEC-TOP-BAR-RUBRIC.md ("CLI contract"); where this header and the spec differ, the spec wins.
//   node tools/top-bar-grade.mjs parse --rubric FILE [--json]
//   node tools/top-bar-grade.mjs prompt --rubric FILE --set-a DIR --set-b DIR [--lane NAME] [--seed S]
//   node tools/top-bar-grade.mjs record --in FILE --out FILE
//   node tools/top-bar-grade.mjs check-family --grader MODEL --generator MODEL
//   node tools/top-bar-grade.mjs noise --in FILE
//   node tools/top-bar-grade.mjs median --in FILE
//   node tools/top-bar-grade.mjs agreement --agree N --total N [--json]
//   node tools/top-bar-grade.mjs check-baseline --pins FILE --target NAME --sha SHA
// Exit codes (assumed, mirrors tools/mvp-gates.mjs): 0 ok, 1 a verdict that says no (noise fails, family clash, moved SHA, record refused),
//   2 bad or missing input. One-line reason on stderr, never a stack. Verdict words go on stdout for exit 1 from noise/check-*.
//   record: refusals exit 2 with the missing/bad field named on the one stderr line, and write nothing (an existing --out stays untouched).
// Assumed (spec silent, each is a QA-R finding in the report):
//   - The rubric file is docs/product/SPEC-TOP-BAR-RUBRIC.md itself (parsed from its table and TBR-R lines). It holds thirteen rules, TBR-R1..R13 (TBR-1 now says R1 to R13),
//     the test follows the file.
//   - A "set" is a directory with manifest.json {arm, author_text, receipt, shots:[{file, mode}]} plus the image files. Dir names and the
//     manifest's arm and author_text must never reach the prompt; sets show as "Set A" / "Set B".
//   - Banned criteria in a prompt (TBR-R1, R2): grandparent, elder*, "easy view", "larger-than-standard", "bigger controls".
//   - Receipts reach only lanes whose Reader includes B (TBR-R3); --lane selects one lane's prompt.
//   - record input is JSON {n, arm, grader_model, generator_model, rubric_version, votes:"2-1", scores:{lane:int}}; votes is three votes (TBR-R4).
//   - Model family is the vendor prefix of the name: claude*, gpt*, qwen*, llama*, gemini*, mistral*; a "vendor/" prefix and case are ignored.
//   - agreement 95% interval is a standard binomial interval (Wilson or Clopper-Pearson, the test accepts either); --json gives {agree,total,low,high,claim,gate}; claim is always model-graded (intake #229).
//   - noise input is {runs:[{lane:score x7} x5]}; median input is {lane:[a,b,c]}; both exit 2 on the wrong run count.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "top-bar-grade.mjs");
const SPEC = path.join(ROOT, "docs", "product", "SPEC-TOP-BAR-RUBRIC.md");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "top-bar-grade-")));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const LANES = [
  "Visual design",
  "Interaction and states",
  "Story of the run and product judgment",
  "Accessibility (mainstream)",
  "Architecture and contracts",
  "Test and CI rigor",
  "Honesty and scale",
];
const READER_A_ONLY = ["Visual design", "Interaction and states", "Story of the run and product judgment"];
const RECEIPT_MARK = "RCPT-MARKER-5521";
const AUTHOR_MARK = "AUTHOR-PITCH-MARKER-8842";
const BANNED = /grandparent|elder|easy view|larger[- ]than[- ]standard|bigger controls/i;

const run = (args, { input, env = {}, cwd } = {}) => {
  const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", input, timeout: 60000, env: { ...process.env, ...env }, cwd: cwd || tmp });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const noStack = (r) => assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/, `stack trace leaked: ${r.err}`);
const ok = (r) => { assert.equal(r.code, 0, `expected exit 0, got ${r.code}: ${r.out}${r.err}`); return r; };
const fail = (r, code, re) => {
  assert.equal(r.code, code, `expected exit ${code}, got ${r.code}: ${r.out}${r.err}`);
  noStack(r);
  if (code === 2) {
    assert.equal(r.err.trim().split("\n").length, 1, `one-line reason expected: ${r.err}`);
    assert.ok(r.err.trim().length > 0);
  }
  if (re) assert.match(r.err + r.out, re);
};
const wjson = (name, obj) => { const p = path.join(tmp, `${n++}-${name}`); fs.writeFileSync(p, JSON.stringify(obj)); return p; };
const wtext = (name, s) => { const p = path.join(tmp, `${n++}-${name}`); fs.writeFileSync(p, s); return p; };
const specText = () => fs.readFileSync(SPEC, "utf8");

// a screenshot set dir. The dir name carries the arm label on purpose: it must never leak.
function mkSet(arm, { author = AUTHOR_MARK, receipt = RECEIPT_MARK } = {}) {
  const d = path.join(tmp, `set-${n++}-arm-${arm}`);
  fs.mkdirSync(d, { recursive: true });
  const shots = ["light", "dark", "large-text"].map((mode, i) => ({ file: `s${i + 1}.png`, mode }));
  for (const s of shots) fs.writeFileSync(path.join(d, s.file), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  fs.writeFileSync(path.join(d, "manifest.json"), JSON.stringify({ arm, author_text: `${author} ${arm}`, receipt: `${receipt} ${arm}`, shots }));
  fs.writeFileSync(path.join(d, "README.md"), `${author} readme ${arm}\n`);
  return d;
}

// a valid score record; `o` overrides, a key set to undefined is removed
const rec = (o = {}) => {
  const r = {
    n: 6, arm: "arm-claude-kit", grader_model: "qwen3-235b", generator_model: "claude-sonnet-5-5", rubric_version: "1.0", votes: "2-1",
    scores: Object.fromEntries(LANES.map((l) => [l, 7])),
    ...o,
  };
  for (const k of Object.keys(r)) if (r[k] === undefined) delete r[k];
  return r;
};

test("TBR-0 the tool exists at tools/top-bar-grade.mjs", () => {
  assert.ok(fs.existsSync(TOOL), "tools/top-bar-grade.mjs is not built yet");
});

test("TBR-0 the tool is zero-dependency: only node: imports, no package.json deps for it", () => {
  assert.ok(fs.existsSync(TOOL), "tools/top-bar-grade.mjs is not built yet");
  const src = fs.readFileSync(TOOL, "utf8");
  const specs = [...src.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)["']([^"']+)["']/g)].map((m) => m[1]);
  for (const s of specs) assert.ok(s.startsWith("node:") || s.startsWith("./") || s.startsWith("../"), `non-node import: ${s}`);
  assert.doesNotMatch(src, /\bfetch\s*\(|node:https?|node:net\b|XMLHttpRequest/, "no network calls");
});

test("TBR-0 usage: no command, an unknown command, a missing flag all exit 2 with a one-line reason", () => {
  fail(run([]), 2);
  fail(run(["bogus"]), 2);
  fail(run(["parse"]), 2, /--rubric/);
  fail(run(["parse", "--rubric", path.join(tmp, "nope.md")]), 2);
});

// ---- TBR-1 rubric parsing ----

test("TBR-1 the real rubric parses: seven lanes in order, readers, anchors 2/5/8, thirteen TBR-R rules", () => {
  const j = JSON.parse(ok(run(["parse", "--rubric", SPEC, "--json"])).out);
  assert.deepEqual(j.lanes.map((l) => l.name), LANES);
  for (const l of j.lanes) {
    for (const k of ["2", "5", "8"]) assert.ok(typeof l.anchors[k] === "string" && l.anchors[k].length > 3, `${l.name} anchor ${k}`);
    assert.ok(["A", "B", "A and B"].includes(l.reader), `${l.name} reader ${l.reader}`);
  }
  const vd = j.lanes[0];
  assert.match(vd.anchors["8"], /^Clear hierarchy, restrained palette/);
  assert.match(vd.anchors["2"], /^Default look/);
  assert.equal(j.lanes[3].reader, "A and B");
  assert.equal(j.lanes[4].reader, "B");
  assert.deepEqual(j.rules.map((r) => r.id), Array.from({ length: 13 }, (_, i) => `TBR-R${i + 1}`));
  for (const r of j.rules) assert.ok(r.text.length > 10);
});

test("TBR-1 the 10 column is aspirational and never required: a lane without it still parses", () => {
  const t = specText().replace(/(\| Visual design \|[^\n]*\|)\s*Distinct, delightful, nothing to fix\s*\|/, "$1 |");
  assert.notEqual(t, specText(), "fixture edit did not apply");
  const j = JSON.parse(ok(run(["parse", "--rubric", wtext("no10.md", t), "--json"])).out);
  assert.equal(j.lanes.length, 7);
});

test("TBR-1 a rubric with six lanes is refused and the reason says seven", () => {
  const t = specText().split("\n").filter((l) => !l.startsWith("| Honesty and scale")).join("\n");
  fail(run(["parse", "--rubric", wtext("six.md", t)]), 2, /seven|7/i);
});

test("TBR-1 a lane missing its anchor 8 is refused and the lane is named", () => {
  const t = specText().replace(/(\| Test and CI rigor \| B \| [^|]*\|[^|]*\|)[^|]*\|/, "$1 |");
  assert.notEqual(t, specText(), "fixture edit did not apply");
  fail(run(["parse", "--rubric", wtext("no8.md", t)]), 2, /Test and CI rigor/);
});

test("TBR-1 a rubric with no rules is refused", () => {
  const t = specText().split("\n").filter((l) => !/^- TBR-R\d/.test(l)).join("\n");
  fail(run(["parse", "--rubric", wtext("norules.md", t)]), 2, /rule/i);
});

test("TBR-1 parsing is read-only and byte-stable", () => {
  const before = specText();
  const a = ok(run(["parse", "--rubric", SPEC, "--json"])).out;
  const b = ok(run(["parse", "--rubric", SPEC, "--json"])).out;
  assert.equal(a, b);
  assert.equal(specText(), before);
});

// ---- TBR-2 / TBR-4 prompt builder ----

test("TBR-2 the prompt has every lane and its 2/5/8 anchors, and two sets shown as Set A and Set B", () => {
  const p = ok(run(["prompt", "--rubric", SPEC, "--set-a", mkSet("hearth-easy"), "--set-b", mkSet("mainstream-kit")])).out;
  for (const l of LANES) assert.ok(p.includes(l), `lane ${l} missing`);
  assert.match(p, /Clear hierarchy, restrained palette/);
  assert.match(p, /Set A/);
  assert.match(p, /Set B/);
  assert.match(p, /light/i);
  assert.match(p, /dark/i);
  assert.match(p, /large[- ]text/i);
});

test("TBR-2 the prompt carries no arm label, no author text, no dir name and no path (TBR-R3)", () => {
  const a = mkSet("hearth-easy");
  const b = mkSet("mainstream-kit");
  const p = ok(run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", b])).out;
  for (const bad of ["hearth-easy", "mainstream-kit", AUTHOR_MARK, tmp, path.basename(a), path.basename(b)]) {
    assert.ok(!p.includes(bad), `prompt leaked ${JSON.stringify(bad)}`);
  }
});

test("TBR-2 the prompt carries none of the banned criteria (TBR-R1, R2), even though the rubric file words them", () => {
  assert.match(specText(), /Easy view/, "premise: the rubric text itself names Easy view");
  const p = ok(run(["prompt", "--rubric", SPEC, "--set-a", mkSet("x1"), "--set-b", mkSet("x2")])).out;
  assert.doesNotMatch(p, BANNED);
});

test("TBR-2 a banned criterion planted in the rubric is stripped from the prompt", () => {
  const t = specText().replace("Consistent but generic", "Consistent but generic; bigger controls for grandparents score higher");
  assert.notEqual(t, specText());
  const p = ok(run(["prompt", "--rubric", wtext("planted.md", t), "--set-a", mkSet("p1"), "--set-b", mkSet("p2")])).out;
  assert.doesNotMatch(p, BANNED);
});

test("TBR-2 receipts reach Reader B lanes only (TBR-R3): absent for a Reader A lane, present for Reader B", () => {
  const a = mkSet("r1");
  const b = mkSet("r2");
  for (const lane of READER_A_ONLY) {
    const p = ok(run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", b, "--lane", lane])).out;
    assert.ok(!p.includes(RECEIPT_MARK), `${lane} must not see receipts`);
    assert.ok(p.includes(lane));
  }
  for (const lane of ["Architecture and contracts", "Test and CI rigor", "Honesty and scale", "Accessibility (mainstream)"]) {
    const p = ok(run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", b, "--lane", lane])).out;
    assert.ok(p.includes(RECEIPT_MARK), `${lane} should see receipts`);
    assert.ok(!p.includes("r1") || !/\barm\b.*r1/.test(p), "no arm label even with receipts");
  }
});

test("TBR-2 an unknown --lane, a set without manifest.json and a missing set dir exit 2", () => {
  const a = mkSet("e1");
  fail(run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", mkSet("e2"), "--lane", "Vibes"]), 2, /lane/i);
  const bare = path.join(tmp, `bare-${n++}`);
  fs.mkdirSync(bare);
  fail(run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", bare]), 2, /manifest/i);
  fail(run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", path.join(tmp, "gone")]), 2);
  fail(run(["prompt", "--rubric", SPEC, "--set-a", a]), 2, /--set-b/);
});

test("TBR-4 the same input twice gives byte-identical prompts, across cwd, TZ and locale", () => {
  const a = mkSet("d1");
  const b = mkSet("d2");
  const args = ["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", b, "--seed", "7"];
  const one = ok(run(args)).out;
  const two = ok(run(args)).out;
  const three = ok(run(args, { cwd: os.tmpdir(), env: { TZ: "Pacific/Kiritimati", LC_ALL: "tr_TR.UTF-8" } })).out;
  assert.ok(one.length > 500);
  assert.equal(two, one);
  assert.equal(three, one);
  assert.doesNotMatch(one, /\b20\d\d-\d\d-\d\d/, "no timestamp in a reproducible prompt");
});

test("TBR-4 without --seed the prompt is still deterministic (order shuffle is seeded, never random)", () => {
  const a = mkSet("s1");
  const b = mkSet("s2");
  const args = ["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", b];
  assert.equal(ok(run(args)).out, ok(run(args)).out);
});

test("TBR-4 an input that differs changes the prompt (the determinism test is not vacuous)", () => {
  const a = mkSet("v1");
  const b = mkSet("v2");
  const one = ok(run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", b, "--seed", "1"])).out;
  const two = ok(run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", b, "--seed", "1", "--lane", "Visual design"])).out;
  assert.notEqual(one, two);
});

test("TBR-4 prompting never writes into the set dirs or the rubric", () => {
  const a = mkSet("w1");
  const b = mkSet("w2");
  const snap = (d) => fs.readdirSync(d).sort().map((f) => f + ":" + fs.readFileSync(path.join(d, f)).toString("hex")).join("|");
  const before = [snap(a), snap(b), specText()];
  ok(run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", b]));
  assert.deepEqual([snap(a), snap(b), specText()], before);
});

// ---- TBR-3 score record ----

test("TBR-3 a complete record is written with n, arm, grader model, rubric version and the vote split (TBR-R6)", () => {
  const out = path.join(tmp, `rec-${n++}.json`);
  ok(run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec()), "--out", out]));
  const w = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(w.n, 6);
  assert.equal(w.arm, "arm-claude-kit");
  assert.equal(w.grader_model, "qwen3-235b");
  assert.equal(w.rubric_version, "1.0");
  assert.equal(w.votes, "2-1");
});

for (const field of ["n", "arm", "grader_model", "rubric_version", "votes", "generator_model"]) {
  test(`TBR-3 a record without ${field} is refused, the field is named and nothing is written`, () => {
    const out = path.join(tmp, `rec-${n++}.json`);
    fail(run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec({ [field]: undefined })), "--out", out]), 2, new RegExp(field));
    assert.ok(!fs.existsSync(out), "refused record must not create the file");
  });
}

test("TBR-3 empty, blank and wrong-typed fields are refused like missing ones", () => {
  const bad = [
    { arm: "" }, { arm: "   " }, { grader_model: "" }, { rubric_version: "" }, { n: 0 }, { n: -3 }, { n: 1.5 }, { n: "six" }, { n: null },
    { votes: "abc" }, { votes: "2-2" }, { votes: "4-0" }, { votes: "1-1" }, { votes: "3-0-0" }, { votes: "-1-4" },
  ];
  for (const o of bad) {
    const out = path.join(tmp, `rec-${n++}.json`);
    fail(run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec(o)), "--out", out]), 2);
    assert.ok(!fs.existsSync(out), `wrote a record for ${JSON.stringify(o)}`);
  }
});

test("TBR-3 the vote split is three votes: 3-0, 2-1, 1-2 and 0-3 are accepted", () => {
  for (const v of ["3-0", "2-1", "1-2", "0-3"]) {
    const out = path.join(tmp, `rec-${n++}.json`);
    ok(run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec({ votes: v })), "--out", out]));
    assert.equal(JSON.parse(fs.readFileSync(out, "utf8")).votes, v);
  }
});

test("TBR-3 scores must cover all seven lanes as integers 1 to 10", () => {
  const lanesMinus = Object.fromEntries(LANES.slice(1).map((l) => [l, 7]));
  const cases = [
    { scores: lanesMinus },
    { scores: { ...rec().scores, "Visual design": 0 } },
    { scores: { ...rec().scores, "Visual design": 11 } },
    { scores: { ...rec().scores, "Visual design": 7.5 } },
    { scores: { ...rec().scores, "Visual design": "high" } },
    { scores: { ...rec().scores, "Made up lane": 5 } },
    { scores: undefined },
  ];
  for (const o of cases) {
    const out = path.join(tmp, `rec-${n++}.json`);
    fail(run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec(o)), "--out", out]), 2);
    assert.ok(!fs.existsSync(out));
  }
  const edge = path.join(tmp, `rec-${n++}.json`);
  ok(run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec({ scores: Object.fromEntries(LANES.map((l, i) => [l, i % 2 ? 1 : 10])) })), "--out", edge]));
});

test("TBR-3 a refused record leaves an existing --out file untouched; a missing or malformed --in exits 2", () => {
  const out = path.join(tmp, `rec-${n++}.json`);
  fs.writeFileSync(out, "ORIGINAL");
  fail(run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec({ arm: undefined })), "--out", out]), 2);
  assert.equal(fs.readFileSync(out, "utf8"), "ORIGINAL");
  fail(run(["record", "--rubric", SPEC, "--in", path.join(tmp, "gone.json"), "--out", out]), 2);
  fail(run(["record", "--rubric", SPEC, "--in", wtext("junk.json", "{not json"), "--out", out]), 2);
  fail(run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec())]), 2, /--out/);
});

// ---- TBR-6 grader family != generator family ----

test("TBR-6 check-family refuses a grader in the same family as the generator", () => {
  const same = [
    ["claude-opus-5-5", "claude-sonnet-5-5"],
    ["Claude-Opus-5-5", "claude-haiku-4"],
    ["anthropic/claude-opus-5-5", "claude-sonnet-5-5"],
    ["qwen3-235b", "Qwen2.5-72B-Instruct"],
    ["llama-3.3-70b", "meta-llama/Llama-3.1-8B"],
    ["gpt-5", "gpt-4o"],
  ];
  for (const [g, a] of same) {
    const r = run(["check-family", "--grader", g, "--generator", a]);
    fail(r, 1, /famil/i);
  }
});

test("TBR-6 check-family allows a grader from a different family", () => {
  const diff = [
    ["gpt-5", "claude-sonnet-5-5"],
    ["claude-opus-5-5", "qwen3-235b"],
    ["qwen3-235b", "llama-3.3-70b"],
    ["gemini-2.5-pro", "mistral-large"],
  ];
  for (const [g, a] of diff) ok(run(["check-family", "--grader", g, "--generator", a]));
});

test("TBR-6 an unknown model family is refused rather than guessed, and missing flags exit 2", () => {
  fail(run(["check-family", "--grader", "mystery-model-1", "--generator", "claude-sonnet-5-5"]), 2, /famil/i);
  fail(run(["check-family", "--grader", "gpt-5"]), 2, /--generator/);
  fail(run(["check-family", "--generator", "gpt-5"]), 2, /--grader/);
});

test("TBR-6 record refuses to score when grader and generator share a family, and writes nothing", () => {
  const out = path.join(tmp, `rec-${n++}.json`);
  const r = run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec({ grader_model: "claude-opus-5-5", generator_model: "claude-sonnet-5-5" })), "--out", out]);
  fail(r, 1, /famil/i);
  assert.ok(!fs.existsSync(out));
});

// ---- TBR-7 noise floor ----

const runsOf = (laneSpread = {}) => {
  // 5 runs of 7 lanes; lane value goes base .. base+spread across the runs
  const runs = Array.from({ length: 5 }, () => ({}));
  for (const l of LANES) {
    const s = laneSpread[l] ?? 0;
    for (let i = 0; i < 5; i++) runs[i][l] = 5 + (i === 0 ? s : 0);
  }
  return runs;
};

test("TBR-7 five scorings with a lane spread of 2 fail the noise check and name that lane only", () => {
  const r = run(["noise", "--in", wjson("noise.json", { runs: runsOf({ "Test and CI rigor": 2 }) })]);
  assert.equal(r.code, 1, r.out + r.err);
  noStack(r);
  const failing = r.out.split("\n").filter((l) => /fail/i.test(l));
  assert.equal(failing.length, 1, `exactly one failing lane line: ${r.out}`);
  assert.match(failing[0], /Test and CI rigor/);
  assert.match(failing[0], /2/);
});

test("TBR-7 a spread of exactly 1 passes (at most 1 point), a spread of 0 passes", () => {
  ok(run(["noise", "--in", wjson("noise.json", { runs: runsOf({ "Visual design": 1, "Story of the run and product judgment": 1 }) })]));
  ok(run(["noise", "--in", wjson("noise.json", { runs: runsOf() })]));
});

test("TBR-7 spread is max minus min over the five runs, whatever the order, and every failing lane is named", () => {
  const runs = runsOf();
  runs[4]["Visual design"] = 3;
  runs[2]["Visual design"] = 7;
  runs[3]["Honesty and scale"] = 8;
  const r = run(["noise", "--in", wjson("noise.json", { runs })]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Visual design/);
  assert.match(r.out, /Honesty and scale/);
  assert.match(r.out, /4/, "Visual design spread is 4");
});

test("TBR-7 not exactly five runs, a missing lane, an out-of-range or fractional score exit 2", () => {
  const r5 = runsOf();
  fail(run(["noise", "--in", wjson("noise.json", { runs: r5.slice(0, 4) })]), 2, /5|five/i);
  fail(run(["noise", "--in", wjson("noise.json", { runs: [...r5, r5[0]] })]), 2, /5|five/i);
  const miss = runsOf();
  delete miss[2]["Story of the run and product judgment"];
  fail(run(["noise", "--in", wjson("noise.json", { runs: miss })]), 2, /Story of the run/);
  for (const bad of [0, 11, 5.5, "5", null]) {
    const x = runsOf();
    x[1]["Visual design"] = bad;
    fail(run(["noise", "--in", wjson("noise.json", { runs: x })]), 2, /Visual design/);
  }
});

// ---- median of 3 ----

test("TBR-R5 each lane score is the median of 3 grader runs, reported with min and max", () => {
  const input = { "Visual design": [3, 9, 5], "Story of the run and product judgment": [8, 8, 2], "Honesty and scale": [2, 9, 9], "Test and CI rigor": [7, 7, 7] };
  const j = JSON.parse(ok(run(["median", "--in", wjson("m.json", input)])).out);
  assert.deepEqual(j["Visual design"], { median: 5, min: 3, max: 9 });
  assert.deepEqual(j["Story of the run and product judgment"], { median: 8, min: 2, max: 8 });
  assert.deepEqual(j["Honesty and scale"], { median: 9, min: 2, max: 9 });
  assert.deepEqual(j["Test and CI rigor"], { median: 7, min: 7, max: 7 });
});

test("TBR-R5 median refuses anything but three runs per lane, and out-of-range scores", () => {
  fail(run(["median", "--in", wjson("m.json", { "Visual design": [5, 6] })]), 2, /3|three/i);
  fail(run(["median", "--in", wjson("m.json", { "Visual design": [5, 6, 7, 8] })]), 2, /3|three/i);
  fail(run(["median", "--in", wjson("m.json", { "Visual design": [5, 6, 11] })]), 2);
  fail(run(["median", "--in", wjson("m.json", { "Visual design": [5, 6, 0] })]), 2);
  fail(run(["median", "--in", wjson("m.json", { "Visual design": [5, 6, 6.5] })]), 2);
  fail(run(["median", "--in", wjson("m.json", { "Not a lane": [5, 6, 7] })]), 2, /lane/i);
  fail(run(["median", "--in", wtext("m.json", "nope")]), 2);
});

test("TBR-R5 median does not depend on the order of the three runs", () => {
  const perms = [[2, 5, 9], [9, 5, 2], [5, 9, 2], [5, 2, 9]];
  for (const p of perms) {
    const j = JSON.parse(ok(run(["median", "--in", wjson("m.json", { "Visual design": p })])).out);
    assert.deepEqual(j["Visual design"], { median: 5, min: 2, max: 9 });
  }
});

// ---- TBR-5 agreement and interval wording (TBR-R5, R8) ----

const GATE = "pending: taste-sheet agreement, threshold to be set once there are enough marks";
// Intake #229 (Chase, Dec 2): the daily taste sheet replaces the 20 blind pairs; the 16-of-20 bar is retired.
// The old tests asserting 16/19/20 of 20 => "consistent with" are replaced on purpose, by that decision (not a weakened test).

test("TBR-5 15 of 20 says '15 of 20', shows the 95 percent interval, and refuses 'top bar', 'calibrated' and 'consistent with'", () => {
  const r = ok(run(["agreement", "--agree", "15", "--total", "20"]));
  assert.match(r.out, /15 of 20/);
  assert.match(r.out, /95\s?%/);
  assert.match(r.out, /\d{2}(\.\d+)?\s?%?\s*(to|-|–)\s*\d{2}(\.\d+)?\s?%/, `an interval like 53% to 89%: ${r.out}`);
  assert.doesNotMatch(r.out, /top bar|calibrated|consistent with|proven/i);
});

test("TBR-5 #229 text output prints the pending gate line, no 80 percent line, no 'rubric is revised'", () => {
  for (const [a, t] of [[15, 20], [16, 20], [20, 20], [12, 12], [0, 20]]) {
    const r = ok(run(["agreement", "--agree", String(a), "--total", String(t)]));
    assert.ok(r.out.includes(`Agreement gate: ${GATE}.`), `${a}/${t}: ${r.out}`);
    assert.match(r.out, new RegExp(`${a} of ${t}`));
    assert.doesNotMatch(r.out, /consistent with|proven|calibrated|top bar/i, `${a}/${t}`);
    assert.doesNotMatch(r.out, /revised/i, `${a}/${t}`);
    assert.doesNotMatch(r.out, /80\s?(%|percent)/i, `${a}/${t}`);
    assert.match(r.out, /model-graded/i, `${a}/${t}`);
  }
});

test("TBR-5 --json gives the interval numbers, claim 'model-graded' and the exact gate string", () => {
  const j15 = JSON.parse(ok(run(["agreement", "--agree", "15", "--total", "20", "--json"])).out);
  assert.equal(j15.agree, 15);
  assert.equal(j15.total, 20);
  assert.ok(j15.low > 0.45 && j15.low < 0.56, `low ${j15.low}`);
  assert.ok(j15.high > 0.86 && j15.high < 0.93, `high ${j15.high}`);
  const j16 = JSON.parse(ok(run(["agreement", "--agree", "16", "--total", "20", "--json"])).out);
  assert.ok(j16.low > 0.54 && j16.low < 0.6, `low ${j16.low}`);
  assert.ok(j16.high > 0.91 && j16.high < 0.95, `high ${j16.high}`);
  for (const j of [j15, j16]) {
    assert.equal(j.claim, "model-graded");
    assert.equal(j.gate, GATE);
  }
});

test("TBR-5 boundaries: 0, 15, 16, 19, 20 of 20, 12 of 12, 1 of 1 never pass; claim always model-graded, interval sane", () => {
  for (const [a, t] of [[0, 20], [15, 20], [16, 20], [19, 20], [20, 20], [12, 12], [1, 1], [25, 40]]) {
    const j = JSON.parse(ok(run(["agreement", "--agree", String(a), "--total", String(t), "--json"])).out);
    assert.equal(j.claim, "model-graded", `${a}/${t}`);
    assert.equal(j.gate, GATE, `${a}/${t}`);
    assert.ok(!/consistent with|proven|calibrated|top bar/i.test(JSON.stringify(j)), `${a}/${t}`);
    assert.ok(j.low >= 0 && j.high <= 1 && j.low <= a / t && a / t <= j.high, JSON.stringify(j));
  }
  const j = JSON.parse(ok(run(["agreement", "--agree", "20", "--total", "20", "--json"])).out);
  assert.ok(j.high > 0.99 && j.low > 0.8 && j.low < 0.87, JSON.stringify(j));
  const z = JSON.parse(ok(run(["agreement", "--agree", "0", "--total", "20", "--json"])).out);
  assert.ok(z.low >= 0 && z.low < 0.01 && z.high > 0.13 && z.high < 0.2, JSON.stringify(z));
});

test("TBR-5 bad counts exit 2: negative, fractional, text, agree above total, zero total, missing flags", () => {
  for (const [a, t] of [["-1", "20"], ["1.5", "20"], ["x", "20"], ["21", "20"], ["0", "0"], ["5", "-5"], ["", "20"]]) {
    fail(run(["agreement", "--agree", a, "--total", t]), 2);
  }
  fail(run(["agreement", "--total", "20"]), 2, /--agree/);
  fail(run(["agreement", "--agree", "5"]), 2, /--total/);
});

// ---- TBR-8 moved baseline SHA (TBR-R9) ----

test("TBR-8 a baseline target with the same pinned SHA is accepted", () => {
  const sha = "a".repeat(40);
  const pins = wjson("pins.json", { "building-blocks": sha, "front-door": "b".repeat(40) });
  ok(run(["check-baseline", "--pins", pins, "--target", "building-blocks", "--sha", sha]));
});

test("TBR-8 a moved SHA is rejected as a new baseline, naming the target", () => {
  const pins = wjson("pins.json", { "building-blocks": "a".repeat(40) });
  const r = run(["check-baseline", "--pins", pins, "--target", "building-blocks", "--sha", "c".repeat(40)]);
  assert.equal(r.code, 1, r.out + r.err);
  noStack(r);
  assert.match(r.out + r.err, /new baseline/i);
  assert.match(r.out + r.err, /building-blocks/);
});

test("TBR-8 bad input: a short or non-hex SHA, an unpinned target, a missing pins file exit 2; SHA case does not matter", () => {
  const pins = wjson("pins.json", { "building-blocks": "a".repeat(40) });
  for (const bad of ["abc123", "z".repeat(40), "", "a".repeat(41)]) fail(run(["check-baseline", "--pins", pins, "--target", "building-blocks", "--sha", bad]), 2);
  fail(run(["check-baseline", "--pins", pins, "--target", "unpinned", "--sha", "a".repeat(40)]), 2, /unpinned/);
  fail(run(["check-baseline", "--pins", path.join(tmp, "gone.json"), "--target", "x", "--sha", "a".repeat(40)]), 2);
  ok(run(["check-baseline", "--pins", pins, "--target", "building-blocks", "--sha", "A".repeat(40)]));
});

// ---- privacy and safety ----

test("no command echoes author text, receipts or file contents on stderr, and none touches the network or writes outside --out", () => {
  const a = mkSet("pr1");
  const b = mkSet("pr2");
  const before = fs.readdirSync(tmp).length;
  const r = run(["prompt", "--rubric", SPEC, "--set-a", a, "--set-b", b, "--lane", "Nope"]);
  assert.equal(r.err.includes(AUTHOR_MARK), false);
  assert.equal(r.err.includes(RECEIPT_MARK), false);
  ok(run(["parse", "--rubric", SPEC, "--json"], { env: { HTTPS_PROXY: "http://127.0.0.1:1", HTTP_PROXY: "http://127.0.0.1:1" } }));
  assert.equal(fs.readdirSync(tmp).length, before, "no stray files in the working dir");
});

// ---- TBR-9 (manual) ----

test.skip("TBR-9 (manual) 3 outside reviewers give the 60-second and 20-minute reads on the hero app", () => {
  // Steps: 1) a staff PM and an engineer, neither Chase, open the hero app on a phone for 60 seconds, then the repo for 20 minutes.
  // 2) Their notes are filed beside the model scores in docs/evals/mvp-top-bar/.
  // 3) Disagreements with the model scores are listed.
  // Expected: notes for 3 reviewers exist, each with both reads, and a disagreements section.
});

// ---- QA-R3: machine-readable rubric version (TBR-R6, TBR-3) ----
// Contract: docs/product/SPEC-TOP-BAR-RUBRIC.md, "CLI contract" section.

test("TBR-R6 the rubric file carries a machine-readable 'Rubric version: X.Y' line", () => {
  assert.match(specText(), /^Rubric version: \d+\.\d+$/m);
});

test("TBR-R6 parse reports the version from that line, and refuses a rubric without one", () => {
  const j = JSON.parse(ok(run(["parse", "--rubric", SPEC, "--json"])).out);
  assert.equal(j.version, "1.0");
  const t = specText().replace(/^Rubric version: .*$/m, "");
  assert.notEqual(t, specText());
  fail(run(["parse", "--rubric", wtext("nover.md", t)]), 2, /version/i);
  const t2 = specText().replace(/^Rubric version: .*$/m, "Rubric version: 2.3");
  assert.equal(JSON.parse(ok(run(["parse", "--rubric", wtext("v23.md", t2), "--json"])).out).version, "2.3");
});

test("TBR-R6 a record whose rubric_version differs from the rubric file is refused and writes nothing", () => {
  const out = path.join(tmp, `rec-${n++}.json`);
  fail(run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec({ rubric_version: "2.0" })), "--out", out]), 2, /rubric_version/);
  assert.ok(!fs.existsSync(out));
  const t2 = specText().replace(/^Rubric version: .*$/m, "Rubric version: 2.0");
  ok(run(["record", "--rubric", wtext("v2.md", t2), "--in", wjson("r.json", rec({ rubric_version: "2.0" })), "--out", out]));
  assert.ok(fs.existsSync(out));
});

test("TBR-R6 record without --rubric exits 2", () => {
  fail(run(["record", "--in", wjson("r.json", rec()), "--out", path.join(tmp, `rec-${n++}.json`)]), 2, /--rubric/);
});

// ---- TBR-10 objective floor (TBR-R10) ----

const checksOk = () => ({
  accessibility: { axe: [], contrast_failures: 0, target_failures: 0 },
  tests: { runs: ["pass", "pass", "pass"] },
  architecture: { boundaries_without_schema: 0 },
  lint: { off_token_count: 0 },
});
const capIn = (raw = {}, checks = {}) => wjson("cap.json", { raw: { ...Object.fromEntries(LANES.map((l) => [l, 8])), ...raw }, checks: { ...checksOk(), ...checks } });
const cap = (raw, checks) => JSON.parse(ok(run(["cap", "--in", capIn(raw, checks)])).out).lanes;

test("TBR-10 one serious axe violation and a grader 8 for accessibility reports 5 with the raw 8 shown", () => {
  const l = cap({}, { accessibility: { axe: [{ impact: "serious" }], contrast_failures: 0, target_failures: 0 } });
  const a = l["Accessibility (mainstream)"];
  assert.equal(a.raw, 8);
  assert.equal(a.reported, 5);
  assert.equal(a.capped, true);
  assert.ok(a.reasons.length >= 1 && /axe|serious/i.test(a.reasons.join(" ")));
});

test("TBR-10 critical axe, a contrast failure or a target failure each cap accessibility; minor and moderate do not", () => {
  for (const acc of [
    { axe: [{ impact: "critical" }], contrast_failures: 0, target_failures: 0 },
    { axe: [], contrast_failures: 1, target_failures: 0 },
    { axe: [], contrast_failures: 0, target_failures: 2 },
    { axe: [{ impact: "minor" }, { impact: "serious" }], contrast_failures: 0, target_failures: 0 },
  ]) assert.equal(cap({}, { accessibility: acc })["Accessibility (mainstream)"].reported, 5, JSON.stringify(acc));
  for (const acc of [{ axe: [{ impact: "minor" }, { impact: "moderate" }], contrast_failures: 0, target_failures: 0 }, { axe: [], contrast_failures: 0, target_failures: 0 }]) {
    const a = cap({}, { accessibility: acc })["Accessibility (mainstream)"];
    assert.equal(a.reported, 8);
    assert.equal(a.capped, false);
  }
});

test("TBR-10 a red or flaky suite in 3 runs caps Test and CI rigor; three greens do not", () => {
  for (const runs of [["fail", "fail", "fail"], ["pass", "fail", "pass"], ["pass", "pass", "fail"]]) {
    assert.equal(cap({}, { tests: { runs } })["Test and CI rigor"].reported, 5, runs.join());
  }
  assert.equal(cap({})["Test and CI rigor"].reported, 8);
});

test("TBR-10 a stage boundary without schema validation caps Architecture; off-token lint above 0 caps Visual design", () => {
  assert.equal(cap({}, { architecture: { boundaries_without_schema: 1 } })["Architecture and contracts"].reported, 5);
  assert.equal(cap({}, { lint: { off_token_count: 3 } })["Visual design"].reported, 5);
  assert.equal(cap({}, { lint: { off_token_count: 0 } })["Visual design"].reported, 8);
});

test("TBR-10 a cap only lowers: raw 5 and raw 4 stay, and only the failing lane is touched", () => {
  const l = cap({ "Accessibility (mainstream)": 4, "Test and CI rigor": 5 }, {
    accessibility: { axe: [{ impact: "critical" }], contrast_failures: 0, target_failures: 0 },
    tests: { runs: ["fail", "pass", "pass"] },
  });
  assert.equal(l["Accessibility (mainstream)"].reported, 4);
  assert.equal(l["Test and CI rigor"].reported, 5);
  for (const lane of ["Interaction and states", "Honesty and scale", "Architecture and contracts", "Visual design"]) {
    assert.equal(l[lane].reported, 8);
    assert.equal(l[lane].raw, 8);
    assert.equal(l[lane].capped, false);
  }
  assert.equal(Object.keys(l).length, 7);
});

test("TBR-10 bad cap input exits 2: missing raw lane, bad score, bad impact, not 3 runs, negative counts", () => {
  const raw = Object.fromEntries(LANES.map((l) => [l, 8]));
  const bad = [
    { raw: { ...raw, "Visual design": undefined }, checks: checksOk() },
    { raw: { ...raw, "Visual design": 11 }, checks: checksOk() },
    { raw, checks: { ...checksOk(), accessibility: { axe: [{ impact: "huge" }], contrast_failures: 0, target_failures: 0 } } },
    { raw, checks: { ...checksOk(), tests: { runs: ["pass", "pass"] } } },
    { raw, checks: { ...checksOk(), lint: { off_token_count: -1 } } },
    { raw, checks: { ...checksOk(), architecture: { boundaries_without_schema: 1.5 } } },
    { raw },
  ];
  for (const b of bad) fail(run(["cap", "--in", wjson("cap.json", b)]), 2);
});

// ---- TBR-11 sealed set (TBR-R11) ----

import { createHash } from "node:crypto";
const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const IDEAS = { "idea-1": "A pantry check app", "idea-2": "A plant watering reminder", "idea-3": "Ünïcode idea ✓" };

test("TBR-11 seal writes the sha256 of each idea's text and nothing else", () => {
  const out = path.join(tmp, `sealed-${n++}.json`);
  ok(run(["seal", "--ideas", wjson("ideas.json", IDEAS), "--out", out]));
  const s = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(s, Object.fromEntries(Object.entries(IDEAS).map(([k, v]) => [k, sha(v)])));
  assert.doesNotMatch(fs.readFileSync(out, "utf8"), /pantry|plant/i, "idea text must not be in the sealed file");
});

test("TBR-11 unchanged ideas match their sealed hashes", () => {
  const sealed = wjson("sealed.json", Object.fromEntries(Object.entries(IDEAS).map(([k, v]) => [k, sha(v)])));
  ok(run(["check-sealed", "--sealed", sealed, "--ideas", wjson("ideas.json", IDEAS)]));
});

test("TBR-11 an idea whose hash differs from the sealed one is rejected, naming it (even a one-character or whitespace change)", () => {
  const sealed = wjson("sealed.json", Object.fromEntries(Object.entries(IDEAS).map(([k, v]) => [k, sha(v)])));
  for (const edit of [(s) => s + ".", (s) => s + " ", (s) => s.toLowerCase()]) {
    const r = run(["check-sealed", "--sealed", sealed, "--ideas", wjson("ideas.json", { ...IDEAS, "idea-2": edit(IDEAS["idea-2"]) })]);
    assert.equal(r.code, 1, r.out + r.err);
    noStack(r);
    assert.match(r.out + r.err, /idea-2/);
    assert.match(r.out + r.err, /reject/i);
  }
});

test("TBR-11 a swapped-in or missing idea is rejected; bad files exit 2", () => {
  const sealed = wjson("sealed.json", Object.fromEntries(Object.entries(IDEAS).map(([k, v]) => [k, sha(v)])));
  const { "idea-3": _x, ...fewer } = IDEAS;
  assert.equal(run(["check-sealed", "--sealed", sealed, "--ideas", wjson("ideas.json", fewer)]).code, 1);
  assert.equal(run(["check-sealed", "--sealed", sealed, "--ideas", wjson("ideas.json", { ...IDEAS, "idea-9": "extra" })]).code, 1);
  fail(run(["check-sealed", "--sealed", path.join(tmp, "gone.json"), "--ideas", wjson("ideas.json", IDEAS)]), 2);
  fail(run(["check-sealed", "--sealed", wtext("bad.json", "{"), "--ideas", wjson("ideas.json", IDEAS)]), 2);
  fail(run(["seal", "--ideas", wjson("ideas.json", { a: 5 }), "--out", path.join(tmp, `sealed-${n++}.json`)]), 2);
});

test("TBR-11 held-out scores are read once: the first read passes, the second is refused", () => {
  const state = path.join(tmp, `state-${n++}.json`);
  ok(run(["read-held-out", "--state", state, "--set", "heldout-v1"]));
  const r = run(["read-held-out", "--state", state, "--set", "heldout-v1"]);
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.out + r.err, /once|already/i);
  ok(run(["read-held-out", "--state", state, "--set", "heldout-v2"]));
});

test("TBR-11 a fix round after a read marks the set spent; a spent set is refused for the claim and for reading", () => {
  const state = path.join(tmp, `state-${n++}.json`);
  ok(run(["count-claim", "--state", state, "--set", "heldout-v1"]));
  ok(run(["read-held-out", "--state", state, "--set", "heldout-v1"]));
  ok(run(["count-claim", "--state", state, "--set", "heldout-v1"]));
  ok(run(["fix-round", "--state", state, "--set", "heldout-v1"]));
  const c = run(["count-claim", "--state", state, "--set", "heldout-v1"]);
  assert.equal(c.code, 1, c.out + c.err);
  assert.match(c.out + c.err, /spent/i);
  assert.match(c.out + c.err, /development/i);
  assert.equal(run(["read-held-out", "--state", state, "--set", "heldout-v1"]).code, 1);
  ok(run(["count-claim", "--state", state, "--set", "heldout-v2"]));
});

test("TBR-11 a fix round before any read leaves the set unspent", () => {
  const state = path.join(tmp, `state-${n++}.json`);
  ok(run(["fix-round", "--state", state, "--set", "heldout-v1"]));
  ok(run(["count-claim", "--state", state, "--set", "heldout-v1"]));
  ok(run(["read-held-out", "--state", state, "--set", "heldout-v1"]));
});

test("TBR-11 a corrupt state file exits 2 and is not overwritten; a refused read does not change the state", () => {
  const bad = wtext("state.json", "{corrupt");
  fail(run(["read-held-out", "--state", bad, "--set", "s"]), 2);
  assert.equal(fs.readFileSync(bad, "utf8"), "{corrupt");
  const state = path.join(tmp, `state-${n++}.json`);
  ok(run(["read-held-out", "--state", state, "--set", "s"]));
  const before = fs.readFileSync(state, "utf8");
  run(["read-held-out", "--state", state, "--set", "s"]);
  assert.equal(fs.readFileSync(state, "utf8"), before);
});

// ---- TBR-12 grader independence in practice (TBR-R12) ----

const recOut = () => path.join(tmp, `rec-${n++}.json`);
const doRec = (o, extra = []) => { const out = recOut(); const r = run(["record", "--rubric", SPEC, "--in", wjson("r.json", rec(o)), "--out", out, ...extra]); return { r, out }; };

test("TBR-12 Claude output with a Claude grader in the same record is refused naming the family, nothing written", () => {
  const { r, out } = doRec({ grader_model: "claude-opus-5-5", generator_model: "claude-sonnet-5-5" });
  fail(r, 1, /claude/i);
  assert.ok(!fs.existsSync(out));
});

test("TBR-12 a mixed panel is accepted only when every member is outside the generator family; the offender is named", () => {
  const good = doRec({ grader_model: undefined, grader_models: ["gpt-5", "qwen3-235b"] });
  ok(good.r);
  const w = JSON.parse(fs.readFileSync(good.out, "utf8"));
  assert.deepEqual(w.grader_families, ["gpt", "qwen"]);
  assert.equal(w.generator_family, "claude");
  const bad = doRec({ grader_model: undefined, grader_models: ["gpt-5", "claude-opus-5-5"] });
  fail(bad.r, 1, /claude-opus-5-5|claude/i);
  assert.ok(!fs.existsSync(bad.out));
});

test("TBR-12 a record has exactly one of grader_model or grader_models, and an empty panel is refused", () => {
  fail(doRec({ grader_models: ["gpt-5"] }).r, 2, /grader/i);
  fail(doRec({ grader_model: undefined, grader_models: [] }).r, 2, /grader/i);
  fail(doRec({ grader_model: undefined, grader_models: [""] }).r, 2, /grader/i);
  fail(doRec({ grader_model: undefined }).r, 2, /grader/i);
});

test("TBR-12 open-weight arms are graded by a Claude grader; another model of the same open-weight family is refused", () => {
  ok(doRec({ generator_model: "qwen3-235b", grader_model: "claude-opus-5-5" }).r);
  ok(doRec({ generator_model: "llama-3.3-70b", grader_model: "claude-opus-5-5" }).r);
  fail(doRec({ generator_model: "qwen3-235b", grader_model: "Qwen2.5-72B" }).r, 1, /qwen/i);
});

test("TBR-12 every written record names the family of the grader and of the generator (TBR-R12)", () => {
  const { r, out } = doRec({ generator_model: "llama-3.3-70b", grader_model: "claude-opus-5-5" });
  ok(r);
  const w = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(w.generator_family, "llama");
  assert.deepEqual(w.grader_families, ["claude"]);
});

test("TBR-12 the family list is config: a custom --families file changes who counts as the same family", () => {
  const fam = wjson("families.json", { acme: ["acme-", "roadrunner-"], claude: ["claude"] });
  fail(doRec({ grader_model: "acme-big", generator_model: "roadrunner-7" }, ["--families", fam]).r, 1, /acme/i);
  ok(doRec({ grader_model: "acme-big", generator_model: "claude-sonnet-5-5" }, ["--families", fam]).r);
  // with the default table acme-* is unknown, so it is refused rather than guessed
  fail(doRec({ grader_model: "acme-big", generator_model: "roadrunner-7" }).r, 2, /famil/i);
  const c = run(["check-family", "--grader", "acme-big", "--generator", "roadrunner-7", "--families", fam]);
  fail(c, 1, /famil/i);
  fail(run(["check-family", "--grader", "a", "--generator", "b", "--families", wtext("bad.json", "[")]), 2);
});
