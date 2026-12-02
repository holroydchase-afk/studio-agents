// Failing-first tests for the MVP-o-matic first-run findings (docs/evals/mvp-first-run/findings.md), written by qa-tdd.
// FIRSTRUN-1..n, each named for its finding. Red until the engineer fixes the tools; nothing here changes product code.
//   EF-MV-1 run-receipt --blind card prints the dependency count      EF-MV-2 mvp-gates loader child gets the browser path
//   EF-MV-3 run-receipt says "not measured" for tokens                 EF-MV-4 run-receipt --gates reads mvp-gates --json
//   EF-MV-6 run-receipt --deps skips blanks, comments, table frames    EF-MV-7 mvp-sandbox init creates a missing --root
//   EF-MV-5 (doc line in the pipeline skill) is pinned by FIRSTRUN-30.
// Rule decided for EF-MV-3: total tokens 0 across all five stages = "not measured"; any total above 0 = measured.
// Fake secrets are built by concatenation only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RECEIPT = path.join(ROOT, "tools", "run-receipt.mjs");
const GATES = path.join(ROOT, "tools", "mvp-gates.mjs");
const SANDBOX = path.join(ROOT, "tools", "mvp-sandbox.mjs");
const SKILL = path.join(ROOT, "plugins", "studio", "skills", "pipeline", "SKILL.md");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "first-run-")));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const q = JSON.stringify;

const sh = (tool, args, env = {}, drop = []) => {
  const e = { ...process.env, ...env };
  for (const k of drop) delete e[k];
  const r = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8", timeout: 120000, env: e, cwd: tmp });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const write = (name, text) => { const p = path.join(tmp, `${n++}-${name}`); fs.writeFileSync(p, text); return p; };
const stage = (state, model, tokens, rounds, extra = {}) => ({ state, model, tokens, rounds, failures: 0, bugs: {}, ...extra });
function ledgerObj(tokens = [4000, 3000, 20000, 2500, 1500], models = ["sonnet", "opus", "opus", "haiku", "sonnet"]) {
  const [a, b, c, d, e] = tokens;
  return { version: 1, lane: "logic", touches: "non-live", stopped: false, stop_reason: null, stages: {
    "staff-pm": stage("done", models[0], a, 1), "tests-pre": stage("done", models[1], b, 0), build: stage("done", models[2], c, 2),
    verify: { ...stage("done", models[3], d, 1), verdict: "green" }, pr: stage("done", models[4], e, 0) } };
}
const ledger = (o = ledgerObj()) => write("ledger.json", JSON.stringify(o));
const receipt = (args) => sh(RECEIPT, args);
const okr = (r) => { assert.equal(r.code, 0, `exit ${r.code}: ${r.out}${r.err}`); return r; };

// ---- EF-MV-1: the --blind markdown card prints a count ----
const depsFile = (k) => write("deps.txt", Array.from({ length: k }, (_, i) => `pkg-${i} | needed for thing ${i}`).join("\n") + (k ? "\n" : ""));
for (const [k, label] of [[0, "0 added"], [1, "1 added"], [3, "3 added"]]) {
  test(`FIRSTRUN-${k === 0 ? 1 : k === 1 ? 2 : 3} EF-MV-1 --blind card with ${k} dependencies prints "- ${label}" and never [object Object]`, () => {
    const r = okr(receipt(["--ledger", ledger(), "--deps", depsFile(k), "--blind", "--idea", "Pantry"]));
    assert.doesNotMatch(r.out, /\[object Object\]/);
    assert.match(r.out, new RegExp(`^- ${label}$`, "m"));
    const j = JSON.parse(okr(receipt(["--ledger", ledger(), "--deps", depsFile(k), "--blind", "--json"])).out);
    assert.equal(j.dependencies_added, k, "the JSON path already prints the count: keep it");
  });
}
test("FIRSTRUN-4 EF-MV-1 --blind card with no --deps flag at all says 0 added", () => {
  const r = okr(receipt(["--ledger", ledger(), "--blind"]));
  assert.match(r.out, /^- 0 added$/m);
  assert.doesNotMatch(r.out, /\[object Object\]/);
});
test("FIRSTRUN-5 EF-MV-1 the non-blind card still lists each dependency with its reason", () => {
  const r = okr(receipt(["--ledger", ledger(), "--deps", depsFile(3)]));
  for (let i = 0; i < 3; i++) assert.match(r.out, new RegExp(`- pkg-${i}: needed for thing ${i}`));
});

// ---- EF-MV-3: not measured ----
const ZERO = [0, 0, 0, 0, 0];
test("FIRSTRUN-6 EF-MV-3 rule: total tokens 0 across all stages = not measured; the card says so and never prints '0 tokens'", () => {
  const r = okr(receipt(["--ledger", ledger(ledgerObj(ZERO))]));
  assert.doesNotMatch(r.out, /\b0 tokens/);
  assert.match(r.out, /tokens[^\n]*not measured/i);
  const totals = r.out.split("## Totals")[1];
  assert.match(totals, /not measured/i);
  assert.match(totals, /\d+ rounds/, "rounds are still shown");
});
test("FIRSTRUN-7 EF-MV-3 --json for a zero-token ledger says tokens_measured false and totals.tokens null, never 0", () => {
  const j = JSON.parse(okr(receipt(["--ledger", ledger(ledgerObj(ZERO)), "--json"])).out);
  assert.equal(j.tokens_measured, false);
  assert.equal(j.totals.tokens, null);
  for (const s of Object.values(j.stages)) assert.equal(s.tokens, null, "per-stage tokens are not claimed either");
  assert.equal(typeof j.totals.rounds, "number");
});
test("FIRSTRUN-8 EF-MV-3 a ledger with real tokens (total above 0) is measured: numbers and tokens_measured true", () => {
  const r = okr(receipt(["--ledger", ledger()]));
  assert.doesNotMatch(r.out, /not measured/i);
  assert.match(r.out, /31000 tokens/);
  const j = JSON.parse(okr(receipt(["--ledger", ledger(), "--json"])).out);
  assert.equal(j.tokens_measured, true);
  assert.equal(j.totals.tokens, 31000);
});
test("FIRSTRUN-9 EF-MV-3 boundary: total of exactly 1 token is measured; one stage at 0 inside a measured run still prints 0 tokens", () => {
  const j = JSON.parse(okr(receipt(["--ledger", ledger(ledgerObj([0, 0, 1, 0, 0])), "--json"])).out);
  assert.equal(j.tokens_measured, true);
  assert.equal(j.totals.tokens, 1);
  assert.equal(j.stages["staff-pm"].tokens, 0);
  assert.match(okr(receipt(["--ledger", ledger(ledgerObj([0, 0, 1, 0, 0]))])).out, /staff-pm: done on sonnet, 0 tokens/);
});
test("FIRSTRUN-10 EF-MV-3 model null: the stage line has no 'on ...'; a recorded model is kept ('on sonnet')", () => {
  const none = okr(receipt(["--ledger", ledger(ledgerObj(ZERO, [null, null, null, null, null]))])).out;
  assert.doesNotMatch(none, /\bon (sonnet|opus|haiku|null|undefined)\b/);
  assert.match(none, /^- build: done, /m);
  const kept = okr(receipt(["--ledger", ledger(ledgerObj(ZERO))])).out;
  assert.match(kept, /^- build: done on opus, /m);
  assert.match(kept, /^- staff-pm: done on sonnet, /m);
});
test("FIRSTRUN-11 EF-MV-3 --blind output is unchanged by the zero-token rule (no tokens, no 'not measured', no models)", () => {
  const r = okr(receipt(["--ledger", ledger(ledgerObj(ZERO)), "--blind"]));
  assert.doesNotMatch(r.out, /not measured|tokens|sonnet|opus|haiku/i);
  const a = okr(receipt(["--ledger", ledger(ledgerObj(ZERO)), "--blind", "--idea", "x"])).out;
  const b = okr(receipt(["--ledger", ledger(ledgerObj([4000, 3000, 20000, 2500, 1500])), "--blind", "--idea", "x"])).out;
  assert.equal(a, b, "blind card must not reveal whether tokens were measured");
  const jb = okr(receipt(["--ledger", ledger(ledgerObj(ZERO)), "--blind", "--json"])).out;
  assert.doesNotMatch(jb, /tokens|measured/i);
});

// ---- EF-MV-4: --gates reads the mvp-gates --json shape ----
const gatesJson = (extra = {}) => JSON.stringify({ runs: 3, gates: [
  { name: "typecheck", status: "pass", detail: "passed" }, { name: "tests", status: "pass", detail: "3 of 3 runs passed" },
  { name: "web-load", status: "fail", detail: "the loader threw or timed out" }, { name: "expo-go", status: "pending", detail: "no scripts/check-expo-go.sh" },
  { name: "phone-proof", status: "pending", detail: "needs Expo token" }], ...extra }, null, 2) + "\n";
test("FIRSTRUN-12 EF-MV-4 --gates accepts the mvp-gates --json shape and counts pass, fail and pending", () => {
  const j = JSON.parse(okr(receipt(["--ledger", ledger(), "--gates", write("g.json", gatesJson()), "--json"])).out);
  assert.deepEqual(j.gates.map((g) => [g.name, g.status]), [["typecheck", "pass"], ["tests", "pass"], ["web-load", "fail"], ["expo-go", "pending"], ["phone-proof", "pending"]]);
  assert.equal(j.gates_passed, 2); assert.equal(j.gates_failed, 1); assert.equal(j.outcome, "partial");
});
test("FIRSTRUN-13 EF-MV-4 the JSON gates file never leaks its detail text onto the card", () => {
  const r = okr(receipt(["--ledger", ledger(), "--gates", write("g.json", gatesJson())]));
  assert.doesNotMatch(r.out, /loader threw|3 of 3 runs|check-expo-go/);
  assert.match(r.out, /- web-load: fail/);
});
test("FIRSTRUN-14 EF-MV-4 a JSON gates file with a byte-order mark and CRLF is read", () => {
  const j = JSON.parse(okr(receipt(["--ledger", ledger(), "--gates", write("g.json", "﻿" + gatesJson().replace(/\n/g, "\r\n")), "--json"])).out);
  assert.equal(j.gates.length, 5);
});
test("FIRSTRUN-15 EF-MV-4 the line format still works unchanged", () => {
  const j = JSON.parse(okr(receipt(["--ledger", ledger(), "--gates", write("g.txt", "typecheck | pass\nweb-load | fail\nphone-proof | pending\n"), "--json"])).out);
  assert.equal(j.gates.length, 3); assert.equal(j.gates_failed, 1);
});
test("FIRSTRUN-16 EF-MV-4 a malformed JSON gates file (bad status, no gates array, empty name, broken JSON) exits 2 with a one-line reason and no stack", () => {
  const bad = [
    JSON.stringify({ runs: 3, gates: [{ name: "typecheck", status: "maybe" }] }), JSON.stringify({ runs: 3 }),
    JSON.stringify({ gates: [{ name: "", status: "pass" }] }), JSON.stringify({ gates: "pass" }), '{"gates": [',
  ];
  for (const body of bad) {
    const r = receipt(["--ledger", ledger(), "--gates", write("g.json", body)]);
    assert.equal(r.code, 2, body); assert.equal(r.out, "");
    assert.doesNotMatch(r.err, /\n\s+at |SyntaxError|node:internal/); assert.match(r.err, /gate/i);
  }
});
test("FIRSTRUN-17 EF-MV-4 end to end: mvp-gates --json --out FILE feeds run-receipt --gates FILE", () => {
  const app = path.join(tmp, `app-${n++}`); fs.mkdirSync(app);
  const ok0 = `node -e ${q("process.exit(0)")}`;
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "tiny", version: "1.0.0", scripts: { typecheck: ok0, test: ok0 } }));
  const out = path.join(tmp, `gates-${n++}.json`);
  const g = sh(GATES, ["--app", app, "--runs", "1", "--json", "--out", out]);
  assert.equal(g.code, 0, g.err);
  const j = JSON.parse(okr(receipt(["--ledger", ledger(), "--gates", out, "--json"])).out);
  assert.equal(j.gates.length, 8);
  assert.equal(j.gates.find((x) => x.name === "typecheck").status, "pass");
  assert.equal(j.gates.find((x) => x.name === "web-load").status, "fail", "no export:web script = fail");
});

// ---- EF-MV-6: --deps parses like DEPS.md ----
const depsJson = (body) => JSON.parse(okr(receipt(["--ledger", ledger(), "--deps", write("DEPS.md", body), "--json"])).out).dependencies_added;
test("FIRSTRUN-18 EF-MV-6 blank lines, # headings and # comments are ignored", () => {
  const d = depsJson("# Dependencies\n\n## Runtime\n# a comment\nreact | UI\n\n   \n## Dev\ntypescript | types\n");
  assert.deepEqual(d.map((x) => x.name), ["react", "typescript"]);
});
test("FIRSTRUN-19 EF-MV-6 a markdown table: header, separator and rows (with leading and trailing pipes) give only the real rows", () => {
  const d = depsJson("| Name | Reason |\n|---|---|\n| `react` | UI library |\n| left-pad | pads strings | with a pipe | inside |\n");
  assert.deepEqual(d.map((x) => x.name), ["react", "left-pad"]);
  assert.equal(d[0].reason, "UI library");
  assert.match(d[1].reason, /^pads strings/);
});
test("FIRSTRUN-20 EF-MV-6 separator variants with colons and spaces are ignored too", () => {
  const d = depsJson("| Package | Why |\n| :--- | ---: |\n|:-:|:-:|\n| zod | validation |\n");
  assert.deepEqual(d.map((x) => x.name), ["zod"]);
});
test("FIRSTRUN-21 EF-MV-6 a name with no reason still fails with the one-line error naming its line number (after skipped lines)", () => {
  for (const [body, line] of [["# deps\n\nreact | UI\nleft-pad |\n", 4], ["# deps\n\nsolo-name\n", 3], ["| Name | Reason |\n|---|---|\n| lonely |  |\n", 3]]) {
    const r = receipt(["--ledger", ledger(), "--deps", write("DEPS.md", body)]);
    assert.equal(r.code, 2, body); assert.equal(r.out, "");
    assert.equal(r.err.trim().split("\n")[0], `dependency line ${line} needs "name | reason" with both filled in`);
  }
});
test("FIRSTRUN-22 EF-MV-6 a DEPS.md with only headings and a table frame yields zero dependencies and the blind count is 0 added", () => {
  const f = write("DEPS.md", "# Dependencies\n| Name | Reason |\n|---|---|\n");
  assert.deepEqual(JSON.parse(okr(receipt(["--ledger", ledger(), "--deps", f, "--json"])).out).dependencies_added, []);
  assert.match(okr(receipt(["--ledger", ledger(), "--deps", f, "--blind"])).out, /^- 0 added$/m);
});

// ---- EF-MV-2: the loader child gets the browser path, and still no secrets ----
const GHP = "ghp_" + "a1B2c3D4e5".repeat(4);
const SK = "sk-" + "Zq9xLm4Rt7WvB2nK".repeat(2);
const OKS = `node -e ${q("process.exit(0)")}`;
function gateApp() {
  const base = path.join(tmp, `gapp-${n++}`); const app = path.join(base, "app"); fs.mkdirSync(app, { recursive: true });
  const exp = `node -e ${q("const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/index.html','<html></html>')")}`;
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "x", version: "1.0.0", scripts: { typecheck: OKS, test: OKS, "export:web": exp } }));
  const side = path.join(base, "side"); fs.mkdirSync(side);
  return { app, side };
}
const envLoader = (side) => {
  const p = path.join(side, "env-loader.mjs");
  fs.writeFileSync(p, `import fs from "node:fs";\nexport default async () => { fs.writeFileSync(${q(path.join(side, "seen.json"))}, JSON.stringify(process.env)); return { ok: true }; };\n`);
  return p;
};
const seenEnv = (side) => JSON.parse(fs.readFileSync(path.join(side, "seen.json"), "utf8"));
test("FIRSTRUN-23 EF-MV-2 the loader child receives PLAYWRIGHT_BROWSERS_PATH from the parent", () => {
  const { app, side } = gateApp(); const where = path.join(tmp, "pw-browsers-marker");
  const r = sh(GATES, ["--app", app, "--runs", "1"], { MVP_GATES_LOADER: envLoader(side), PLAYWRIGHT_BROWSERS_PATH: where });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^web-load \| pass$/m);
  assert.equal(seenEnv(side).PLAYWRIGHT_BROWSERS_PATH, where);
});
test("FIRSTRUN-24 EF-MV-2 with PLAYWRIGHT_BROWSERS_PATH unset in the parent, the loader child gets the explicit default <real HOME>/.cache/ms-playwright (GP2-11, reverses \"not invented\")", () => {
  const { app, side } = gateApp();
  const r = sh(GATES, ["--app", app, "--runs", "1"], { MVP_GATES_LOADER: envLoader(side) }, ["PLAYWRIGHT_BROWSERS_PATH"]);
  assert.equal(r.code, 0, r.err);
  assert.equal(seenEnv(side).PLAYWRIGHT_BROWSERS_PATH, path.join(process.env.HOME, ".cache", "ms-playwright"));
});
test("FIRSTRUN-25 EF-MV-2 secrets (GITHUB_TOKEN, EXPO_TOKEN, API keys, PLAYWRIGHT-named secrets) still do not reach the loader even when the browser path is passed", () => {
  const { app, side } = gateApp();
  const secrets = { GITHUB_TOKEN: GHP, ANTHROPIC_API_KEY: SK, EXPO_TOKEN: "expo" + "tok".repeat(8), PLAYWRIGHT_API_TOKEN: "pw" + "tok".repeat(8), PLAYWRIGHT_SECRET: "pw" + "sec".repeat(8) };
  const r = sh(GATES, ["--app", app, "--runs", "1"], { ...secrets, MVP_GATES_LOADER: envLoader(side), PLAYWRIGHT_BROWSERS_PATH: path.join(tmp, "pw-b") });
  assert.equal(r.code, 0, r.err);
  const raw = fs.readFileSync(path.join(side, "seen.json"), "utf8");
  for (const [k, v] of Object.entries(secrets)) assert.ok(!raw.includes(v) && !raw.includes(k), `${k} reached the loader`);
  assert.match(raw, /PLAYWRIGHT_BROWSERS_PATH/);
  assert.ok(!(r.out + r.err).includes(GHP));
});
test("FIRSTRUN-26 EF-MV-2 the npm children (typecheck, test, export:web) still get no tokens, and no browser path leaks a secret value to them", () => {
  const { app } = gateApp(); const f = path.join(tmp, `npm-env-${n++}`);
  const dump = `node -e ${q(`require('fs').appendFileSync(${q(f)},JSON.stringify(process.env)+'\\n')`)}`;
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "x", version: "1.0.0", scripts: { typecheck: dump, test: dump, "export:web": OKS } }));
  const secrets = { GITHUB_TOKEN: GHP, EXPO_TOKEN: "expo" + "tok".repeat(8) };
  sh(GATES, ["--app", app, "--runs", "1"], secrets);
  const raw = fs.readFileSync(f, "utf8");
  assert.ok(raw.length > 0);
  for (const [k, v] of Object.entries(secrets)) assert.ok(!raw.includes(v) && !raw.includes(k), `${k} reached an npm child`);
});

// ---- EF-MV-7: sandbox init creates a missing root ----
const init = (root) => sh(SANDBOX, ["init", "--root", root, "--private-confirmed"]);
const marker = (root) => JSON.parse(fs.readFileSync(path.join(root, ".mvp-sandbox.json"), "utf8"));
test("FIRSTRUN-27 EF-MV-7 init creates a --root that does not exist (single level, parent exists) and writes the marker", () => {
  const root = path.join(tmp, `sb-${n++}`);
  const r = init(root);
  assert.equal(r.code, 0, r.err);
  assert.equal(marker(root).private, true);
});
test("FIRSTRUN-28 EF-MV-7 init does NOT create missing parents: a/b/c with no a is refused (exit 2, one line) and nothing is created (spec change, SAFETY-8..12)", () => {
  const base = path.join(tmp, `nest-${n++}`); fs.mkdirSync(base);
  const root = path.join(base, "a", "b", "c");
  const r = init(root);
  assert.equal(r.code, 2, r.out + r.err);
  assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/);
  assert.equal(r.err.trim().split("\n").length, 1);
  assert.deepEqual(fs.readdirSync(base), [], "no parent folder may be created");
});
test("FIRSTRUN-29 EF-MV-7 init refuses a --root that is a file (exit 2, one line, no stack) and does not touch it", () => {
  const f = write("a-file.txt", "keep me");
  const r = init(f);
  assert.equal(r.code, 2, r.out + r.err);
  assert.doesNotMatch(r.err, /\n\s+at |Error:|node:internal/);
  assert.equal(r.err.trim().split("\n").length, 1);
  assert.equal(fs.readFileSync(f, "utf8"), "keep me");
});
test("FIRSTRUN-30 EF-MV-7 init never follows a symlink --root (to a folder, or dangling) and writes nothing through it", () => {
  const base = path.join(tmp, `ln-${n++}`); fs.mkdirSync(path.join(base, "target"), { recursive: true });
  const link = path.join(base, "link"); fs.symlinkSync(path.join(base, "target"), link);
  const r = init(link);
  assert.ok([1, 2].includes(r.code), `exit ${r.code}`);
  assert.doesNotMatch(r.err, /\n\s+at |node:internal/);
  assert.deepEqual(fs.readdirSync(path.join(base, "target")), []);
  const dangling = path.join(base, "dangling"); fs.symlinkSync(path.join(base, "nowhere"), dangling);
  const d = init(dangling);
  assert.ok([1, 2].includes(d.code), `exit ${d.code}`);
  assert.equal(fs.existsSync(path.join(base, "nowhere")), false, "a dangling link must not be created through");
});
test("FIRSTRUN-31 EF-MV-7 init refuses a missing --root nested under a symlinked parent and writes nothing in the target", () => {
  const base = path.join(tmp, `lp-${n++}`); fs.mkdirSync(path.join(base, "target"), { recursive: true });
  fs.symlinkSync(path.join(base, "target"), path.join(base, "via"));
  const r = init(path.join(base, "via", "newroot"));
  assert.ok([1, 2].includes(r.code), `exit ${r.code}`);
  assert.deepEqual(fs.readdirSync(path.join(base, "target")), []);
});
test("FIRSTRUN-32 EF-MV-7 init without --private-confirmed on a missing root creates nothing; init twice is still refused by the marker", () => {
  const root = path.join(tmp, `np-${n++}`);
  const r = sh(SANDBOX, ["init", "--root", root]);
  assert.equal(r.code, 2);
  assert.equal(fs.existsSync(root), false, "no folder before the confirmation is checked");
  assert.equal(init(root).code, 0);
  assert.equal(init(root).code, 1);
});
test("FIRSTRUN-33 EF-MV-7 other commands keep refusing a missing root: new and status do not create it", () => {
  const root = path.join(tmp, `ms-${n++}`);
  assert.ok([1, 2].includes(sh(SANDBOX, ["new", "my-idea", "--root", root]).code));
  assert.ok([1, 2].includes(sh(SANDBOX, ["status", "--root", root]).code));
  assert.equal(fs.existsSync(root), false);
});

// ---- EF-MV-5: the doc line, written by the engineer ----
test("FIRSTRUN-34 EF-MV-5 the pipeline skill's gates step says DEPS.md lists every dependency, including dev ones", () => {
  const t = fs.readFileSync(SKILL, "utf8");
  const gatesStep = t.split(/\n(?=\d+\. \*\*)/).find((s) => /^\d+\. \*\*Gates/.test(s)) || "";
  assert.ok(gatesStep, "gates step found");
  assert.match(gatesStep, /DEPS\.md/);
  assert.match(gatesStep, /dev(elopment)?\s*dependenc|devDependenc|including dev/i);
  assert.match(gatesStep, /name \| reason/);
});
