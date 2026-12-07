// SBX-SYNC-1..7: one source of truth for the tools the private mvp-sandbox repo runs (drift found in the Dec 7 audit:
// the sandbox's pipeline-run.mjs and feedback-merge-check.mjs were stale copies of an older layout).
// Usage under test: bash scripts/sync-mvp-sandbox.sh <sandbox clone> [--check]
// List of roots: templates/mvp-sandbox-tools.txt (one tool name per line, # comments); imports are followed like sync-tools.sh.
// Exit 0 clean or synced; 1 --check found drift (missing, differing or extra files); 2 usage error.
// Run: node --test tests/mvp-sandbox-sync.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(root, "scripts", "sync-mvp-sandbox.sh");
const listFile = join(root, "templates", "mvp-sandbox-tools.txt");
const sandbox = () => { const d = mkdtempSync(join(tmpdir(), "sbx-")); mkdirSync(join(d, "tools")); return d; };
const run = (...a) => spawnSync("bash", [script, ...a], { cwd: root, encoding: "utf8" });
const roots = () => readFileSync(listFile, "utf8").split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean);
const closure = () => {
  const seen = new Set(); const q = roots();
  while (q.length) {
    const t = q.shift(); if (seen.has(t)) continue; seen.add(t);
    const src = readFileSync(join(root, "tools", `${t}.mjs`), "utf8");
    for (const m of src.matchAll(/(?:from|spawns) "\.\/([A-Za-z0-9_-]+)\.mjs"/g)) q.push(m[1]);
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
    for (const m of src.matchAll(/from "\.\/([A-Za-z0-9_-]+)\.mjs"/g)) assert.ok(existsSync(join(d, "tools", `${m[1]}.mjs`)), `${t} imports missing ${m[1]}`);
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
  assert.match(out, /merge-check\.mjs/);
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
