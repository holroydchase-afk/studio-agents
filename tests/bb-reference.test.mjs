// CL-8-R1 (studio-agents issue 265): the "hash matches building-blocks" check must compare against building-blocks'
// COMMITTED copy (HEAD of the checkout), never its working tree, so a checkout parked on a feature branch or with
// local edits cannot fail the studio suite. Run: node --test tests/bb-reference.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bbReferenceFile } from "./helpers/bb-reference.mjs";

const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...a) => spawnSync("git", a, { cwd, encoding: "utf8", env });
function bb(committed, working) {
  const d = mkdtempSync(join(tmpdir(), "bbref-"));
  git(d, "init", "-q");
  mkdirSync(join(d, "scripts"), { recursive: true });
  writeFileSync(join(d, "scripts", "x.mjs"), committed);
  git(d, "add", "-A"); git(d, "commit", "-qm", "c");
  if (working !== undefined) writeFileSync(join(d, "scripts", "x.mjs"), working);
  return d;
}

test("CL-8-R1 reads the committed copy even when the working tree was edited", () => {
  assert.equal(bbReferenceFile(bb("committed\n", "edited locally\n"), "scripts/x.mjs").toString(), "committed\n");
});
test("CL-8-R1 returns null when the checkout is absent or has no such file", () => {
  assert.equal(bbReferenceFile(join(tmpdir(), "no-such-bb-dir"), "scripts/x.mjs"), null);
  assert.equal(bbReferenceFile(bb("a\n"), "scripts/missing.mjs"), null);
});
test("CL-8-R1 prefers origin/main when the checkout has that ref", () => {
  const d = bb("old\n");
  git(d, "branch", "-M", "feature");
  writeFileSync(join(d, "scripts", "x.mjs"), "feature commit\n"); git(d, "commit", "-qam", "f");
  git(d, "update-ref", "refs/remotes/origin/main", git(d, "rev-parse", "HEAD~1").stdout.trim());
  assert.equal(bbReferenceFile(d, "scripts/x.mjs").toString(), "old\n");
});
