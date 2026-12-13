// CL-8 (building-blocks SPEC-LEAN-CORE-WAVE1, "Paired studio-agents PR" item 3): check-private upstreams building-blocks'
// rule that fails a staged `ref-*.png` (reference screenshots of other sites stay outside public repos, SITE-6).
// Contract (copied from the building-blocks implementation so the two files hash the same):
//   - matched by file name before the binary/image skip: /(^|\/)ref-[^/]*\.png$/i, any folder, any case
//   - CLI line `file:1: reference screenshot: (keep ref-*.png outside the repo)`, exit 1; the image bytes are never read
//   - studio-checks.json "private.skip" does not exempt it
// Run: node --test tests/check-private-ref.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { bbReferenceFile } from "./helpers/bb-reference.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const tool = join(root, "tools", "check-private.mjs");
const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...a) => spawnSync("git", a, { cwd, encoding: "utf8", env: gitEnv });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function repo(files, { config } = {}) {
  const d = mkdtempSync(join(tmpdir(), "chkref-"));
  git(d, "init", "-q");
  for (const [rel, body] of Object.entries(files)) { mkdirSync(dirname(join(d, rel)), { recursive: true }); writeFileSync(join(d, rel), body); }
  if (config) writeFileSync(join(d, "studio-checks.json"), JSON.stringify(config));
  git(d, "add", "-A");
  return d;
}
const run = (cwd, args = []) => {
  const r = spawnSync("node", [tool, ...args], { cwd, encoding: "utf8", env: { ...process.env, STUDIO_CHECKS: "", PRIVATE_DENYLIST: "" } });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
};

test("CL-8 a staged ref-x.png fails check-private --staged with the reference screenshot line", () => {
  const d = repo({ "ref-x.png": PNG });
  const r = run(d, ["--staged"]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ref-x\.png:1: reference screenshot:/);
});

test("CL-8 the rule applies in any folder and any letter case", () => {
  const d = repo({ "docs/shots/ref-button.png": PNG, "a/b/REF-Card.PNG": PNG });
  const r = run(d, ["--staged"]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /docs\/shots\/ref-button\.png:1: reference screenshot/);
  assert.match(r.out, /a\/b\/REF-Card\.PNG:1: reference screenshot/);
});

test("CL-8 a full scan (no --staged) flags a tracked ref-*.png too", () => {
  const d = repo({ "ref-y.png": PNG });
  const r = run(d);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /ref-y\.png:1: reference screenshot/);
});

test("CL-8 near misses pass: other names, other extensions, ref- only mid-name, a folder named like one", () => {
  const d = repo({
    "shots/button.png": PNG, "shots/reference.png": PNG, "shots/ref.png": PNG, "shots/my-ref-x.png": PNG,
    "shots/ref-x.jpg": PNG, "shots/ref-x.png.txt": "notes\n", "ref-dir.png/readme.txt": "notes\n",
  });
  const r = run(d, ["--staged"]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /check-private: clean/);
});

test("CL-8 studio-checks.json private.skip does not exempt a ref-*.png", () => {
  const d = repo({ "fixtures/ref-z.png": PNG }, { config: { private: { skip: ["^fixtures/"] } } });
  const r = run(d, ["--staged"]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /fixtures\/ref-z\.png:1: reference screenshot/);
});

test("CL-8 --staged looks at the index: an unstaged ref-*.png does not fail, a staged one in the same repo does", () => {
  const d = repo({ "ok.txt": "fine\n" });
  mkdirSync(join(d, "x"), { recursive: true });
  writeFileSync(join(d, "x", "ref-late.png"), PNG);
  assert.equal(run(d, ["--staged"]).code, 0, "not staged yet");
  git(d, "add", "x/ref-late.png");
  assert.equal(run(d, ["--staged"]).code, 1, "staged now");
});

test("CL-8 the studio copy hashes the same as building-blocks' committed scripts/check-private.mjs (skips when that checkout is absent)", (t) => {
  const bb = process.env.BUILDING_BLOCKS_DIR || join(root, "..", "building-blocks");
  const theirs = bbReferenceFile(bb, "scripts/check-private.mjs");
  if (!theirs) return t.skip("building-blocks checkout not found; set BUILDING_BLOCKS_DIR to compare");
  const h = (b) => createHash("sha256").update(b).digest("hex");
  assert.equal(h(readFileSync(tool)), h(theirs), "tools/check-private.mjs must match building-blocks' committed copy so its next sync is a no-op");
});
