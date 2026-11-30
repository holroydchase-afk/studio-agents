// TRAINWF: templates/workflows/release-train.yml ships labeled PRs from GitHub Actions, no session needed.
// Run: node --test tests/release-train-workflow.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const yml = readFileSync(join(root, "templates/workflows/release-train.yml"), "utf8");
const code = yml.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

test("TRAINWF-1 runs nightly on a schedule and by hand, with a dry-run input", () => {
  assert.match(code, /schedule:\s*\n\s*- cron: ['"]17 5 \* \* \*['"]/);
  assert.match(code, /workflow_dispatch:[\s\S]*?dry_run:/);
});
test("TRAINWF-2 uses only the repo's own token with the permissions it needs", () => {
  assert.match(code, /contents: write/);
  assert.match(code, /pull-requests: write/);
  assert.match(code, /actions: write/);
  assert.doesNotMatch(code, /secrets\.(?!GITHUB_TOKEN)/);
});
test("TRAINWF-3 merges only labeled, non-draft, green, mergeable PRs, oldest first, with merge commits", () => {
  assert.match(code, /--label release-train/);
  assert.match(code, /isDraft/);
  assert.match(code, /statusCheckRollup/);
  assert.match(code, /mergeable/);
  assert.match(code, /do-not-merge/);
  assert.match(code, /gh pr merge[^\n]*--merge/);
  assert.doesNotMatch(code, /--squash|--rebase|--admin|--delete-branch|push --force|push -f/);
  assert.match(code, /sort_by\(\.createdAt\)/);
});
test("TRAINWF-4 honors Merge after: #N", () => {
  assert.match(code, /Merge after/i);
});
test("TRAINWF-5 starts a fresh deploy after merging (GITHUB_TOKEN merges do not trigger push workflows), never a re-run", () => {
  assert.match(code, /gh workflow run pages\.yml/);
  assert.doesNotMatch(code, /gh run rerun|rerun-failed-jobs/);
});
test("TRAINWF-6 writes the release note to the job summary", () => {
  assert.match(code, /GITHUB_STEP_SUMMARY/);
  assert.match(code, /Merged/);
  assert.match(code, /Held/);
});
