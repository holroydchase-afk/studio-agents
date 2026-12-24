// Tests for the extract-to-shared skill and tools/extract-inventory.mjs (studio-agents issue 284, code EXS).
// Written test-first by qa-tdd: red until the engineer adds the skill, the tool, the README line and the architect row.
// Every tool test asserts the tool file exists first, so a missing tool is the red reason and never a vacuous exit 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "extract-inventory.mjs");
const SKILL = path.join(ROOT, "plugins", "studio", "skills", "extract-to-shared", "SKILL.md");
const README = path.join(ROOT, "README.md");
const ARCHITECT = path.join(ROOT, "plugins", "studio", "agents", "architect.md");

function write(dir, rel, text) {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}
function snapshot(dir) {
  const out = {};
  const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); fs.statSync(p).isDirectory() ? walk(p) : (out[p] = fs.readFileSync(p, "utf8")); } };
  walk(dir);
  return out;
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "exs-"));
  const product = path.join(root, "product");
  const lib = path.join(root, "lib");
  fs.mkdirSync(product); fs.mkdirSync(lib);
  // twin with 2 differing lines (one line changed -> one only-in-a, one only-in-b) and 1 product-word line
  write(product, "ui/Button.ts", "a\nb\nHearth thing\nd\n");
  write(lib, "src/Button.ts", "a\nb\nGeneric thing\nd\n");
  // no twin, 2 product-word lines (case-insensitive)
  write(product, "ui/Avatar.ts", "family one\nFAMILY two\nplain\n");
  // other extension: only with --ext
  write(product, "ui/Style.css", "x\n");
  // ignored
  write(product, "node_modules/pkg/Skip.ts", "x\n");
  write(product, ".hidden/Skip2.ts", "x\n");
  write(product, "ui/__tests__/Skip3.ts", "x\n");
  write(product, "ui/Button.test.ts", "x\n");
  return { root, product, lib };
}
function run(args) {
  assert.ok(fs.existsSync(TOOL), "tools/extract-inventory.mjs is missing (the engineer builds it)");
  const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8" });
  return { ...r, out: `${r.stdout}${r.stderr}` };
}
const row = (out, file) => out.split("\n").find((l) => l.startsWith(`| ${file} `));
const cells = (line) => line.split("|").slice(1, -1).map((c) => c.trim());
const frontmatter = (text) => {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  return m ? m[1] : "";
};
const fmField = (fm, key) => (fm.match(new RegExp(`^${key}: *(.*)$`, "m")) || [])[1];

test("EXS-1 report is a markdown table with the five columns", () => {
  const f = fixture();
  const r = run(["--product", f.product, "--lib", f.lib, "--words", "Hearth,family"]);
  assert.equal(r.status, 0, r.out);
  assert.ok(r.stdout.includes("| Product file | Lines | Product-word lines | Library twin | Differing lines |"), r.out);
  assert.match(r.stdout, /^\|---\|---\|---\|---\|---\|$/m);
});

test("EXS-2 a same-named library twin is found, with its path and differing-line count", () => {
  const f = fixture();
  const r = run(["--product", f.product, "--lib", f.lib, "--words", "Hearth"]);
  const c = cells(row(r.stdout, path.join("ui", "Button.ts")) || "");
  assert.equal(c[1], "5", "line count (trailing newline counts as a last empty line)");
  assert.equal(c[2], "1", "product-word lines");
  assert.equal(c[3], path.join("src", "Button.ts"));
  assert.equal(c[4], "2", "one changed line = one only in each file");
});

test("EXS-3 no twin prints 'none' and '-', and product words match case-insensitively", () => {
  const f = fixture();
  const r = run(["--product", f.product, "--lib", f.lib, "--words", "family"]);
  const c = cells(row(r.stdout, path.join("ui", "Avatar.ts")) || "");
  assert.equal(c[2], "2");
  assert.equal(c[3], "none");
  assert.equal(c[4], "-");
});

test("EXS-4 default extensions are ts and tsx; --ext widens the filter", () => {
  const f = fixture();
  write(f.product, "ui/Card.tsx", "x\n");
  const d = run(["--product", f.product, "--lib", f.lib]);
  assert.ok(row(d.stdout, path.join("ui", "Card.tsx")), "tsx is on by default");
  assert.equal(row(d.stdout, path.join("ui", "Style.css")), undefined, "css is off by default");
  const c = run(["--product", f.product, "--lib", f.lib, "--ext", "css"]);
  assert.ok(row(c.stdout, path.join("ui", "Style.css")), "css with --ext css");
  assert.equal(row(c.stdout, path.join("ui", "Button.ts")), undefined, "ts off when --ext css");
});

test("EXS-5 node_modules, dotfolders, __tests__ and *.test.* files are ignored", () => {
  const f = fixture();
  const r = run(["--product", f.product, "--lib", f.lib]);
  for (const n of ["Skip.ts", "Skip2.ts", "Skip3.ts", "Button.test.ts"]) assert.ok(!r.stdout.includes(n), `${n} should be ignored`);
});

test("EXS-6 missing --product or --lib exits 2 with a usage line", () => {
  const f = fixture();
  for (const args of [[], ["--product", f.product], ["--lib", f.lib]]) {
    const r = run(args);
    assert.equal(r.status, 2, r.out);
    assert.match(r.out, /usage/i);
  }
});

test("EXS-7 the tool only reports: it changes no file in either folder", () => {
  const f = fixture();
  const before = [snapshot(f.product), snapshot(f.lib)];
  const r = run(["--product", f.product, "--lib", f.lib, "--words", "Hearth,family", "--ext", "ts,tsx,css"]);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual([snapshot(f.product), snapshot(f.lib)], before);
});

test("EXS-8 SKILL.md exists with name extract-to-shared and a description", () => {
  assert.ok(fs.existsSync(SKILL), "plugins/studio/skills/extract-to-shared/SKILL.md is missing");
  const fm = frontmatter(fs.readFileSync(SKILL, "utf8"));
  assert.equal(fmField(fm, "name"), "extract-to-shared");
  assert.ok((fmField(fm, "description") || "").trim().length > 0, "description is empty");
});

test("EXS-9 the skill has the 9 steps, the sha-pin step, the old-keys-survive step and a Limits section", () => {
  assert.ok(fs.existsSync(SKILL), "SKILL.md is missing");
  const text = fs.readFileSync(SKILL, "utf8");
  for (let i = 1; i <= 9; i++) assert.match(text, new RegExp(`^${i}\\. \\*\\*`, "m"), `step ${i} missing`);
  assert.match(text, /40-character sha/i, "sha-pin step");
  assert.match(text, /old key names/i, "old-keys-survive step");
  assert.match(text, /^## Limits/m, "Limits section");
  assert.ok(text.includes("extract-inventory"), "step 1 names the tool");
});

test("EXS-10 README Skills line lists extract-to-shared", () => {
  const line = fs.readFileSync(README, "utf8").split("\n").filter((l) => /^Skills/.test(l)).join("\n");
  assert.ok(line.includes("extract-to-shared"), "README Skills line does not list extract-to-shared");
});

test("EXS-11 the architect 'Reusable blocks' row names the skill as the procedure", () => {
  const row = fs.readFileSync(ARCHITECT, "utf8").split("\n").find((l) => l.startsWith("| Reusable blocks"));
  assert.ok(row, "Reusable blocks row not found");
  assert.ok(row.includes("extract-to-shared"), "row does not name extract-to-shared");
});
