// SBX-SYNC-1..7: one source of truth for the tools the private mvp-sandbox repo runs (drift found in the Dec 7 audit:
// the sandbox's pipeline-run.mjs and feedback-merge-check.mjs were stale copies of an older layout).
// Usage under test: bash scripts/sync-mvp-sandbox.sh <sandbox clone> [--check]
// List of roots: templates/mvp-sandbox-tools.txt (one tool name per line, # comments); imports are followed like sync-tools.sh.
// Exit 0 clean or synced; 1 --check found drift (missing, differing or extra files); 2 usage error.
// Run: node --test tests/mvp-sandbox-sync.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync, symlinkSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts", "sync-mvp-sandbox.sh");
const listFile = join(root, "templates", "mvp-sandbox-tools.txt");
const sandbox = () => { const d = mkdtempSync(join(tmpdir(), "sbx-")); mkdirSync(join(d, "tools")); return d; };
const run = (...a) => spawnSync("bash", [script, ...a], { cwd: root, encoding: "utf8" });
const roots = () => readFileSync(listFile, "utf8").split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean);
// static imports, spawns comments and dynamic import("./x.mjs"), either quote (QA-R4)
const IMPORT = /(?:from|spawns|import\() *["']\.\/([A-Za-z0-9_-]+)\.mjs["']/g;
const closure = () => {
  const seen = new Set(); const q = roots();
  while (q.length) {
    const t = q.shift(); if (seen.has(t)) continue; seen.add(t);
    const src = readFileSync(join(root, "tools", `${t}.mjs`), "utf8");
    for (const m of src.matchAll(IMPORT)) q.push(m[1]);
  }
  return [...seen].sort();
};

test("SBX-SYNC-1 the list exists, every root is a real studio tool, and it never lists a studio-only tool", () => {
  assert.ok(existsSync(listFile), "templates/mvp-sandbox-tools.txt is missing");
  for (const t of roots()) assert.ok(existsSync(join(root, "tools", `${t}.mjs`)), `${t} is not a tool`);
  assert.ok(roots().includes("mvp-driver"));
  assert.ok(!roots().includes("feedback-merge-check"), "feedback-merge-check is studio-only");
});

test("SBX-SYNC-2 sync copies the roots and everything they import, byte for byte (merge-check.mjs included)", () => {
  const d = sandbox();
  const r = run(d);
  assert.equal(r.status, 0, r.stderr);
  const want = closure();
  assert.ok(want.includes("merge-check"), "pipeline-run imports merge-check; the closure must carry it");
  for (const t of want) assert.equal(readFileSync(join(d, "tools", `${t}.mjs`), "utf8"), readFileSync(join(root, "tools", `${t}.mjs`), "utf8"), t);
});

test("SBX-SYNC-3 every synced tool still loads in the sandbox (no missing neighbour)", () => {
  const d = sandbox(); run(d);
  for (const t of closure()) {
    const r = spawnSync(process.execPath, ["--check", join(d, "tools", `${t}.mjs`)], { encoding: "utf8" });
    assert.equal(r.status, 0, `${t}: ${r.stderr}`);
    const src = readFileSync(join(d, "tools", `${t}.mjs`), "utf8");
    for (const m of src.matchAll(IMPORT)) assert.ok(existsSync(join(d, "tools", `${m[1]}.mjs`)), `${t} imports missing ${m[1]}`);
  }
});

test("SBX-SYNC-4 --check is silent and exits 0 right after a sync", () => {
  const d = sandbox(); run(d);
  const r = run(d, "--check");
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("SBX-SYNC-5 --check exits 1 and names the file for a differing, a missing and an extra tool; it changes nothing", () => {
  const d = sandbox(); run(d);
  writeFileSync(join(d, "tools", "pipeline-run.mjs"), "// stale copy\n");
  writeFileSync(join(d, "tools", "feedback-merge-check.mjs"), "// old studio-only copy\n");
  const gone = join(d, "tools", "merge-check.mjs");
  spawnSync("rm", [gone]);
  const r = run(d, "--check");
  assert.equal(r.status, 1);
  const out = r.stdout + r.stderr;
  assert.match(out, /pipeline-run\.mjs/);
  assert.match(out, /missing: tools\/merge-check\.mjs/);
  assert.match(out, /extra: tools\/feedback-merge-check\.mjs/);
  assert.match(out, /feedback-merge-check\.mjs/);
  assert.equal(readFileSync(join(d, "tools", "pipeline-run.mjs"), "utf8"), "// stale copy\n");
  assert.ok(!existsSync(gone));
});

test("SBX-SYNC-6 a plain sync repairs that drift, removes the extra studio tool and leaves the sandbox's own files alone", () => {
  const d = sandbox(); run(d);
  writeFileSync(join(d, "tools", "pipeline-run.mjs"), "// stale copy\n");
  writeFileSync(join(d, "tools", "feedback-merge-check.mjs"), "// old\n");
  writeFileSync(join(d, "stages.json"), "{}\n");
  assert.equal(run(d).status, 0);
  assert.equal(run(d, "--check").status, 0);
  assert.ok(!existsSync(join(d, "tools", "feedback-merge-check.mjs")));
  assert.equal(readFileSync(join(d, "stages.json"), "utf8"), "{}\n");
  assert.deepEqual(readdirSync(join(d, "tools")).map((f) => f.replace(/\.mjs$/, "")).sort(), closure());
});

test("SBX-SYNC-7 usage errors exit 2 and write nothing: no folder, a folder with no tools/ dir, an unknown flag", () => {
  assert.equal(run().status, 2);
  const bare = mkdtempSync(join(tmpdir(), "sbx-bare-"));
  assert.equal(run(bare).status, 2);
  assert.ok(!existsSync(join(bare, "tools")));
  assert.equal(run(sandbox(), "--nope").status, 2);
});

// A tiny fake studio root, so the script can be run against a list and tools we control.
function fakeStudio(list, tools) {
  const d = mkdtempSync(join(tmpdir(), "sbx-studio-"));
  mkdirSync(join(d, "scripts")); mkdirSync(join(d, "tools")); mkdirSync(join(d, "templates"));
  copyFileSync(script, join(d, "scripts", "sync-mvp-sandbox.sh"));
  if (list !== null) writeFileSync(join(d, "templates", "mvp-sandbox-tools.txt"), list);
  for (const [n, t] of Object.entries(tools)) writeFileSync(join(d, "tools", `${n}.mjs`), t);
  return d;
}
const runIn = (studio, ...a) => spawnSync("bash", [join(studio, "scripts", "sync-mvp-sandbox.sh"), ...a], { encoding: "utf8" });

test("SBX-SYNC-8 (QA-R1) an empty, comment-only or missing list is a usage error: exit 2, the sandbox keeps every tool", () => {
  for (const list of ["", "# nothing\n\n", null]) {
    const studio = fakeStudio(list, { a: "export const a = 1;\n" });
    const d = sandbox(); writeFileSync(join(d, "tools", "own.mjs"), "// keep\n");
    for (const flags of [[], ["--check"]]) {
      const r = runIn(studio, d, ...flags);
      assert.equal(r.status, 2, `${JSON.stringify(list)} ${flags}: ${r.stdout}${r.stderr}`);
    }
    assert.equal(readFileSync(join(d, "tools", "own.mjs"), "utf8"), "// keep\n");
  }
});

test("SBX-SYNC-9 (QA-R2) a list line with a path or a glob is refused (exit 2) and writes nothing", () => {
  for (const bad of ["../scripts/x", "a/b", "*", "a b"]) {
    const studio = fakeStudio(`a\n${bad}\n`, { a: "export const a = 1;\n" });
    const d = sandbox();
    assert.equal(runIn(studio, d).status, 2, bad);
    assert.deepEqual(readdirSync(join(d, "tools")), [], bad);
  }
});

test("SBX-SYNC-10 (QA-R3) a symlink in the sandbox tools/ is drift, and a sync replaces it without writing through it", () => {
  const studio = fakeStudio("a\n", { a: "export const a = 1;\n" });
  const d = sandbox(); const outside = join(mkdtempSync(join(tmpdir(), "sbx-out-")), "target.mjs");
  writeFileSync(outside, "export const a = 1;\n"); // identical bytes: a byte compare alone would call this clean
  symlinkSync(outside, join(d, "tools", "a.mjs"));
  const c = runIn(studio, d, "--check");
  assert.equal(c.status, 1);
  assert.match(c.stdout + c.stderr, /symlink: tools\/a\.mjs/);
  writeFileSync(outside, "// precious\n");
  assert.equal(runIn(studio, d).status, 0);
  assert.equal(readFileSync(outside, "utf8"), "// precious\n");
  assert.equal(readFileSync(join(d, "tools", "a.mjs"), "utf8"), "export const a = 1;\n");
  assert.equal(runIn(studio, d, "--check").status, 0);
});

test("SBX-SYNC-11 (QA-R4) dynamic import() and single-quoted imports are followed, so a tool only reached that way still arrives", () => {
  const studio = fakeStudio("a\n", {
    a: 'const b = await import("./b.mjs");\nimport { c } from \'./c.mjs\';\nexport { b, c };\n',
    b: "export const b = 1;\n", c: "export const c = 1;\n",
  });
  const d = sandbox();
  assert.equal(runIn(studio, d).status, 0);
  assert.deepEqual(readdirSync(join(d, "tools")).sort(), ["a.mjs", "b.mjs", "c.mjs"]);
});

test("SBX-SYNC-12 (QA-R5c) the synced driver actually starts in the sandbox layout (every import resolves), not just parses", () => {
  const d = sandbox(); run(d);
  const r = spawnSync(process.execPath, [join(d, "tools", "mvp-driver.mjs")], { encoding: "utf8", cwd: d });
  assert.doesNotMatch(r.stderr, /ERR_MODULE_NOT_FOUND|Cannot find module/);
  assert.match(r.stdout + r.stderr, /usage/i);
});

test("SBX-SYNC-13 (QA-R6) a sandbox path with spaces works; non-mjs files and folders in tools/ are left alone; --check writes nothing", () => {
  const base = mkdtempSync(join(tmpdir(), "sbx sp-")); const d = join(base, "my sandbox"); mkdirSync(join(d, "tools", "sub"), { recursive: true });
  writeFileSync(join(d, "tools", "notes.txt"), "keep"); writeFileSync(join(d, "tools", "sub", "x.mjs"), "keep");
  assert.equal(run(d, "--check").status, 1);
  assert.deepEqual(readdirSync(join(d, "tools")).sort(), ["notes.txt", "sub"]);
  assert.equal(run(d).status, 0);
  assert.equal(readFileSync(join(d, "tools", "notes.txt"), "utf8"), "keep");
  assert.equal(readFileSync(join(d, "tools", "sub", "x.mjs"), "utf8"), "keep");
  assert.equal(run(d, "--check").status, 0);
});
