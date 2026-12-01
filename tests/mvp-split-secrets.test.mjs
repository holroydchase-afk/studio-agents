// Failing-first tests for the split-secret follow-up (HARD-13..19 covered intake and gates; sandbox and eval were left on one-line scans).
// SPLIT-1..8, written by qa-tdd.
//   mvp-sandbox: `new SLUG --root DIR --idea-file F` refuses a split secret, exit 1, "line N looks like a secret (value not shown)".
//   mvp-eval:    `plan --ideas F` (an idea line) and `pack --results D` (notes.md) refuse a split secret, exit 2, same wording.
//   Shared code: tools/secret-patterns.mjs exports joinStep and joinedViews; intake, sandbox and eval import them, no local copy.
// Pinned where the brief is silent:
//   - Eval plan: a continuation line has no `slug |`, so today it fails with the "each idea line must be" message; the test needs the
//     secret message, so the split scan must run on the whole file before the per-line shape check.
//   - Sandbox and eval share the exit code they already use for a secret (1 and 2). Intake's is 1 (HARD-13 pins it).
//   - tools/mvp-gates.mjs also carries its own joinStep copy; SPLIT-8 does not require it to change (QA-R1).
// Fake secrets are built by concatenation at runtime: no literal key, token or `name = "value"` sits in this file.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SANDBOX = path.join(ROOT, "tools", "mvp-sandbox.mjs");
const EVAL = path.join(ROOT, "tools", "mvp-eval.mjs");
const PATTERNS = path.join(ROOT, "tools", "secret-patterns.mjs");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mvp-split-")));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const fresh = (name) => path.join(tmp, `${n++}-${name}`);
const S = (...parts) => parts.join("");
const GH = S("gh", "p_");
const F1 = S("a1B2c3D4e5", "a1B2c3D4e5");
const F2 = S("Zq9xLm4Rt7", "WvB2nK5pQ8");
const PW = S("hunt", "er2", "hunt", "er2");
const TV = S("abcdefgh", "12345678");
const TOKEN = S("api", "_key"), PWORD = S("pass", "word"), SECR = S("sec", "ret");
const FRAGS = [F1, F2, PW, TV, S("abcd", "efgh"), S("efghijkl"), S("Zq9x"), S("Lm4Rt7WvB2nK")];

// each style: the lines as they sit in a file
const CASES = {
  "2-part plus": [`const t = "${GH}" +`, `  "${F1}${F2}";`],
  "plus at start of next line": [`const t = "${GH}"`, `  + "${F1}${F2}";`],
  "single quotes": [`const t = '${GH}' +`, `  '${F1}${F2}';`],
  "backticks": ["const t = `" + GH + "` +", "  `" + F1 + F2 + "`;"],
  "3-part": [`const t = "${GH}" +`, `  "${F1}" +`, `  "${F2}";`],
  "backslash continuation": [`${TOKEN}=${S("Zq9x")}\\`, `${S("Lm4Rt7WvB2nK")}`],
  "key colon then value": [`${PWORD}:`, `  "${PW}"`],
  "key equals then value": [`${TOKEN} =`, `  "${TV}"`],
  "3-line keyword": [`${SECR} =`, `  "${S("abcd", "efgh")}" +`, `  "${S("efghijkl")}";`],
};
const CLEAN = {
  prose: ["A small app to split a restaurant bill.", "Two friends, one table, no accounts."],
  "hello world": [`const g = "hello" +`, `  "world";`],
  "token then call": [`${TOKEN} =`, "  getKey()"],
  "password then comment": [`${PWORD}:`, "  # asked on the sign-in screen"],
};

const sb = (args) => { const r = spawnSync(process.execPath, [SANDBOX, ...args], { encoding: "utf8", timeout: 30000 }); return { code: r.status, out: r.stdout || "", err: r.stderr || "" }; };
const ev = (args) => { const r = spawnSync(process.execPath, [EVAL, ...args], { encoding: "utf8", timeout: 30000 }); return { code: r.status, out: r.stdout || "", err: r.stderr || "" }; };
const noFrag = (r, why) => { const s = r.out + r.err; for (const f of FRAGS) assert.ok(!s.includes(f), `${why}: fragment printed`); assert.ok(!s.includes(GH + F1), `${why}: joined secret printed`); assert.doesNotMatch(r.err, /\n\s+at |node:internal/, `${why}: stack`); };

// ---- sandbox ----
function sandboxFor(lines) {
  const root = path.join(tmp, `${n++}-root`);
  const init = sb(["init", "--root", root, "--private-confirmed"]);
  assert.equal(init.code, 0, init.out + init.err);
  const idea = fresh("idea.txt");
  fs.writeFileSync(idea, lines.join("\n") + "\n");
  return { root, idea };
}
const sbNew = (lines, slug = "split-case") => { const c = sandboxFor(lines); const r = sb(["new", slug, "--root", c.root, "--idea-file", c.idea]); return { ...r, root: c.root, slug }; };

const misses = [];
const flush = () => { const m = misses.splice(0); assert.deepEqual(m, [], "split secrets let through"); };

test("SPLIT-1 sandbox new refuses every split style (+, + at start, quotes, backticks, 3-part, backslash, key then value): exit 1, line 1, value never printed, nothing created", () => {
  for (const [name, lines] of Object.entries(CASES)) {
    const r = sbNew(lines, "leaky-" + n);
    if (r.code !== 1 || !/line 1 looks like a secret \(value not shown\)/.test(r.err)) misses.push(`sandbox exit ${r.code}: ${name}`);
    else { noFrag(r, name); if (fs.existsSync(path.join(r.root, "ideas", r.slug))) misses.push(`sandbox created a folder: ${name}`); }
  }
  flush();
});

test("SPLIT-2 sandbox names the line the split starts on when it is not line 1", () => {
  const r = sbNew(["fine first line", "also fine", ...CASES["2-part plus"]], "late-split");
  assert.equal(r.code, 1, r.out + r.err);
  assert.match(r.err, /line 3 looks like a secret \(value not shown\)/);
  noFrag(r, "late split");
});

test("SPLIT-3 sandbox still accepts clean look-alikes (prose, \"hello\" + \"world\", `token =` then a call, `password:` then a comment)", () => {
  for (const [name, lines] of Object.entries(CLEAN)) {
    const r = sbNew(lines, "clean-" + n);
    if (r.code !== 0) misses.push(`sandbox refused clean sample (exit ${r.code}): ${name}: ${r.err.trim()}`);
  }
  flush();
});

// ---- eval ----
const planOut = () => fresh("plan-out");
const evPlan = (ideaLines) => {
  const f = fresh("ideas.txt");
  fs.writeFileSync(f, ideaLines.join("\n") + "\n");
  return ev(["plan", "--ideas", f, "--arms", "plain,mvp", "--runs", "1", "--seed", "3", "--out", planOut()]);
};
function results(notesText) {
  const dir = fresh("results"); fs.mkdirSync(dir);
  const runs = ["plain", "mvp"].map((arm, i) => ({ id: `r0${i + 1}`, idea: "tip-split", arm, run: 1 }));
  fs.writeFileSync(path.join(dir, "plan.json"), JSON.stringify({ version: 1, seed: 1, arms: ["plain", "mvp"], runs }));
  for (const e of runs) {
    fs.mkdirSync(path.join(dir, e.id));
    fs.writeFileSync(path.join(dir, e.id, "receipt.json"), JSON.stringify({ idea: e.idea, outcome: "complete", gates: [{ name: "load check", status: "pass" }], gates_passed: 1, gates_failed: 0, dependencies_added: 0 }));
    fs.writeFileSync(path.join(dir, e.id, "notes.md"), e.id === "r01" ? notesText : `A small app. marker-${e.id}\n`);
  }
  return dir;
}
const evPack = (lines) => ev(["pack", "--results", results(lines.join("\n") + "\n"), "--out", fresh("pack-out"), "--seed", "5"]);

test("SPLIT-4 eval plan refuses a split secret across idea lines: exit 2 with the secret message (not the shape message), value never printed", () => {
  for (const [name, lines] of Object.entries(CASES)) {
    const r = evPlan(["tip-split | split a restaurant bill " + lines[0], ...lines.slice(1)]);
    if (r.code !== 2 || !/looks like a secret \(value not shown\)/.test(r.err)) misses.push(`eval plan exit ${r.code}, "${r.err.trim().slice(0, 60)}": ${name}`);
    else noFrag(r, name);
  }
  flush();
});

test("SPLIT-5 eval pack refuses a split secret in notes.md (checkNoSecret): exit 2, names notes.md and the line, value never printed", () => {
  for (const [name, lines] of Object.entries(CASES)) {
    const r = evPack(["Some notes.", ...lines]);
    if (r.code !== 2 || !/r01\/notes\.md line 2 looks like a secret \(value not shown\)/.test(r.err)) misses.push(`eval pack exit ${r.code}, "${r.err.trim().slice(0, 70)}": ${name}`);
    else noFrag(r, name);
  }
  flush();
});

test("SPLIT-6 eval still accepts clean look-alikes in notes.md and a plain idea list", () => {
  for (const [name, lines] of Object.entries(CLEAN)) {
    const r = evPack(lines);
    if (r.code !== 0) misses.push(`eval pack refused clean notes (exit ${r.code}): ${name}: ${r.err.trim()}`);
  }
  const p = evPlan(["tip-split | split a restaurant bill fairly", "plant-water | remind me to water the ferns"]);
  if (p.code !== 0) misses.push(`eval plan refused clean ideas: ${p.err.trim()}`);
  flush();
});

// ---- shared helper ----
test("SPLIT-7 tools/secret-patterns.mjs exports joinStep and joinedViews, pure and browser-safe, and they join every split style", async () => {
  const src = fs.readFileSync(PATTERNS, "utf8");
  assert.doesNotMatch(src, /^\s*import\s/m, "pure module: no imports");
  assert.doesNotMatch(src, /\bprocess\.|\bBuffer\b|require\(/, "no runtime globals");
  const m = await import(pathToFileURL(PATTERNS).href);
  assert.equal(typeof m.joinStep, "function", "joinStep exported");
  assert.equal(typeof m.joinedViews, "function", "joinedViews exported");
  assert.ok(Array.isArray(m.SECRET_LINE), "SECRET_LINE still exported");
  for (const [name, lines] of Object.entries(CASES)) {
    const views = m.joinedViews(lines, 0);
    assert.ok(views.some(([t]) => m.SECRET_LINE.some((re) => re.test(t))), `a joined view of "${name}" matches SECRET_LINE`);
  }
  for (const [name, lines] of Object.entries(CLEAN)) {
    const views = m.joinedViews(lines, 0);
    assert.ok(!views.some(([t]) => m.SECRET_LINE.some((re) => re.test(t))), `no joined view of clean "${name}" matches`);
  }
  assert.deepEqual(m.joinedViews(["only one line"], 0), []);
});

test("SPLIT-8 intake, sandbox and eval import the shared helper from secret-patterns and carry no copy of joinStep or its constants", () => {
  for (const t of ["mvp-intake", "mvp-sandbox", "mvp-eval"]) {
    const src = fs.readFileSync(path.join(ROOT, "tools", `${t}.mjs`), "utf8");
    assert.match(src, /import\s*\{[^}]*\bjoinedViews\b[^}]*\}\s*from\s*["']\.\/secret-patterns\.mjs["']/, `${t} imports joinedViews from ./secret-patterns.mjs`);
    assert.doesNotMatch(src, /function\s+joinStep\b/, `${t} carries its own joinStep`);
    assert.doesNotMatch(src, /function\s+joinedViews\b/, `${t} carries its own joinedViews`);
    assert.doesNotMatch(src, /\bJOIN_SPAN\b|\bKEY_END\b/, `${t} carries its own join constants`);
  }
});
