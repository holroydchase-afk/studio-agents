// CL-7 (building-blocks SPEC-LEAN-CORE-WAVE1, "Paired studio-agents PR" item 2): a `retired` list in the sync.
// A target file listed as retired is deleted only when its hash equals the hash recorded in .studio-sync.json;
// a locally edited copy is kept with the warning "kept, edited locally". Without this, a product repo's delete
// of a retired file is restored (or never happens) on the next sync.
// Formats these tests fix (the spec was silent):
//   - templates/manifest.json gets a top-level `"retired": ["scripts/x.mjs", ...]` (dest paths inside the target repo).
//   - syncRepo() returns two more lists of dest strings: `removed` (deleted, and dropped from .studio-sync.json)
//     and `kept` (retired but not deleted: edited locally, or never recorded so the hash can't be proven).
//   - CLI prints `removed <dest>` and `kept <dest> (kept, edited locally)`; keeping is a warning, exit 0, not a conflict.
//   - --check writes and deletes nothing, and exits 1 while a deletion is pending.
//   - a retired path that escapes the target repo (../ or absolute) is refused: exit 2, nothing outside is touched.
// Run: node --test tests/studio-sync-retired.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, copyFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const realTool = join(root, "tools", "studio-sync.mjs");
const work = () => mkdtempSync(join(tmpdir(), "ssretired-"));
const put = (base, rel, text) => { mkdirSync(dirname(join(base, rel)), { recursive: true }); writeFileSync(join(base, rel), text); };
const get = (base, rel) => readFileSync(join(base, rel), "utf8");
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const git = (cwd, ...a) => spawnSync("git", a, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });

const OLD = "export const old = 1;\n";
// A source repo whose manifest retires scripts/old.mjs (a file earlier syncs shipped).
function fakeSource(retired = ["scripts/old.mjs"]) {
  const d = work();
  put(d, "tools/a.mjs", "export const a = 1;\n");
  put(d, "templates/manifest.json", JSON.stringify({
    entries: [{ src: "tools/a.mjs", dest: "scripts/a.mjs", policy: "managed" }],
    ignore: [],
    retired,
  }, null, 2));
  if (existsSync(realTool)) copyFileSync(realTool, join(d, "tools", "studio-sync.mjs"));
  git(d, "init", "-q"); git(d, "add", "."); git(d, "commit", "-q", "-m", "one");
  return d;
}
// A target that an earlier sync filled: scripts/old.mjs on disk and recorded with its hash.
function targetWithOld(text = OLD) {
  const t = work();
  put(t, "scripts/old.mjs", text);
  put(t, ".studio-sync.json", JSON.stringify({ sha: "prev", syncedAt: "2026-01-01T00:00:00.000Z", files: { "scripts/old.mjs": { hash: sha256(OLD) } } }, null, 2) + "\n");
  return t;
}
const cli = (source, ...args) => spawnSync("node", [join(source, "tools", "studio-sync.mjs"), ...args], { encoding: "utf8" });
const record = (t) => JSON.parse(get(t, ".studio-sync.json"));
const out = (r) => (r.stdout ?? "") + (r.stderr ?? "");

test("CL-7 a retired file whose hash equals the recorded one is deleted and dropped from .studio-sync.json", () => {
  const s = fakeSource(), t = targetWithOld();
  const r = cli(s, t, "--json");
  assert.equal(r.status, 0, out(r));
  assert.equal(existsSync(join(t, "scripts/old.mjs")), false, "retired file should be deleted");
  assert.equal("scripts/old.mjs" in record(t).files, false, "retired file should be unlisted");
  assert.deepEqual(JSON.parse(r.stdout).removed, ["scripts/old.mjs"]);
  assert.equal(existsSync(join(t, "scripts/a.mjs")), true, "other managed files still sync");
});

test("CL-7 a retired file edited locally is kept with the warning 'kept, edited locally'", () => {
  const s = fakeSource(), t = targetWithOld(OLD + "// local tweak\n");
  const r = cli(s, t);
  assert.equal(r.status, 0, "a kept file is a warning, not a conflict: " + out(r));
  assert.equal(get(t, "scripts/old.mjs"), OLD + "// local tweak\n", "local edit must survive");
  assert.match(out(r), /scripts\/old\.mjs/);
  assert.match(out(r), /kept, edited locally/);
});

test("CL-7 a kept edited file keeps its record, so the next sync still warns and never deletes it", () => {
  const s = fakeSource(), t = targetWithOld(OLD + "// local tweak\n");
  cli(s, t);
  assert.equal(record(t).files["scripts/old.mjs"].hash, sha256(OLD), "recorded hash must stay the old one");
  const r2 = cli(s, t, "--json");
  assert.equal(r2.status, 0, out(r2));
  assert.deepEqual(JSON.parse(r2.stdout).kept, ["scripts/old.mjs"]);
  assert.equal(get(t, "scripts/old.mjs"), OLD + "// local tweak\n");
});

test("CL-7 a retired file the record never saw is kept (its hash cannot be proven), not deleted", () => {
  const s = fakeSource(), t = work();
  put(t, "scripts/old.mjs", OLD);
  const r = cli(s, t, "--json");
  assert.equal(r.status, 0, out(r));
  assert.equal(get(t, "scripts/old.mjs"), OLD);
  assert.deepEqual(JSON.parse(r.stdout).kept, ["scripts/old.mjs"]);
});

test("CL-7 a retired file already gone from the target is a quiet no-op (no error, nothing recorded)", () => {
  const s = fakeSource(), t = work();
  put(t, ".studio-sync.json", JSON.stringify({ sha: "prev", files: { "scripts/old.mjs": { hash: sha256(OLD) } } }) + "\n");
  const r = cli(s, t, "--json");
  assert.equal(r.status, 0, out(r));
  const res = JSON.parse(r.stdout);
  assert.deepEqual(res.removed, []);
  assert.deepEqual(res.kept, []);
  assert.equal("scripts/old.mjs" in record(t).files, false, "a stale record entry for a gone retired file is cleaned up");
});

test("CL-8 sync twice: run 2 after a retirement reports 0 changes and exits 0", () => {
  const s = fakeSource(), t = targetWithOld();
  assert.equal(cli(s, t).status, 0);
  const r2 = cli(s, t, "--json");
  assert.equal(r2.status, 0, out(r2));
  const res = JSON.parse(r2.stdout);
  assert.deepEqual([res.updated, res.removed, res.kept, res.conflicts, res.seeded], [[], [], [], [], []]);
  const r3 = cli(s, t, "--check");
  assert.equal(r3.status, 0, "--check is clean after the retirement: " + out(r3));
});

test("CL-7 --check writes and deletes nothing, and exits 1 while a deletion is pending", () => {
  const s = fakeSource(), t = targetWithOld();
  const before = get(t, ".studio-sync.json");
  const r = cli(s, t, "--check");
  assert.equal(r.status, 1, out(r));
  assert.match(out(r), /would remove scripts\/old\.mjs/);
  assert.equal(get(t, "scripts/old.mjs"), OLD, "--check must not delete");
  assert.equal(get(t, ".studio-sync.json"), before, "--check must not touch the record");
});

test("CL-7 a retired path that escapes the target repo is refused and nothing outside it is deleted", () => {
  const s = fakeSource(["../outside.txt"]);
  const base = work(), t = join(base, "repo");
  mkdirSync(t, { recursive: true });
  put(base, "outside.txt", "keep me\n");
  put(t, ".studio-sync.json", JSON.stringify({ sha: "prev", files: { "../outside.txt": { hash: sha256("keep me\n") } } }) + "\n");
  const r = cli(s, t);
  assert.equal(r.status, 2, "an unsafe retired path must stop the sync: " + out(r));
  assert.equal(get(base, "outside.txt"), "keep me\n");
});

test("CL-7 a retired directory path is not deleted recursively (only files with a recorded hash)", () => {
  const s = fakeSource(["scripts"]);
  const t = work();
  put(t, "scripts/mine.mjs", "export const mine = 1;\n");
  const r = cli(s, t);
  assert.ok(existsSync(join(t, "scripts/mine.mjs")), "a product's own script must survive: " + out(r));
});

test("CL-7 the real manifest declares a retired list of dest strings, none of them also a live entry", () => {
  const m = JSON.parse(readFileSync(join(root, "templates", "manifest.json"), "utf8"));
  assert.ok(Array.isArray(m.retired) && m.retired.length > 0, "templates/manifest.json needs a non-empty `retired` array");
  for (const d of m.retired) assert.equal(typeof d, "string");
  const live = new Set(m.entries.map((e) => e.dest));
  const both = m.retired.filter((d) => live.has(d));
  assert.deepEqual(both, [], `retired and still shipped: ${both.join(", ")}`);
});

test("ARCH-R3 a retired file with no recorded hash says 'kept (no recorded hash)', not 'edited locally'", () => {
  const s = fakeSource(), t = work();
  put(t, "scripts/old.mjs", OLD);
  const r = cli(s, t);
  assert.equal(r.status, 0, out(r));
  assert.match(out(r), /scripts\/old\.mjs.*kept \(no recorded hash\)/);
  assert.doesNotMatch(out(r), /edited locally/);
});

test("ARCH-R3 a recorded-but-edited retired file still says 'kept, edited locally'", () => {
  const s = fakeSource(), t = targetWithOld(OLD + "// local tweak\n");
  const r = cli(s, t);
  assert.match(out(r), /scripts\/old\.mjs.*kept, edited locally/);
  assert.doesNotMatch(out(r), /no recorded hash/);
});

test("ARCH-R4 a retired path whose parent directory is a symlink out of the target never deletes the outside file", () => {
  const s = fakeSource();
  const base = work(), t = join(base, "repo"), outside = join(base, "outside");
  mkdirSync(t, { recursive: true });
  put(outside, "old.mjs", OLD);
  symlinkSync(outside, join(t, "scripts"), "dir");
  put(t, ".studio-sync.json", JSON.stringify({ sha: "prev", files: { "scripts/old.mjs": { hash: sha256(OLD) } } }) + "\n");
  const r = cli(s, t);
  assert.equal(existsSync(join(outside, "old.mjs")), true, "file outside the target was deleted through a symlinked parent: " + out(r));
  assert.equal(get(outside, "old.mjs"), OLD);
});
