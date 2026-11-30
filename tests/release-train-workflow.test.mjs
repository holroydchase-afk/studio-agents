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
test("TRAINWF-7 (QA-R1) the deploy dispatch is checked and only a run created after it counts", () => {
  assert.match(code, /if ! gh workflow run pages\.yml/);
  assert.match(code, /createdAt/);
  assert.match(code, /since=/);
});
test("TRAINWF-8 (QA-R2) pages.yml is matched exactly", () => {
  assert.doesNotMatch(code, /grep -q 'pages\\\.yml\$'/);
  assert.match(code, /grep -qx '\.github\/workflows\/pages\.yml'/);
});
test("TRAINWF-9 (QA-R3) any Merge after text that cannot be parsed holds the PR", () => {
  assert.match(code, /unparseable Merge after/);
  assert.match(code, /grep -ioE '\^\[\[:space:\]>\*_-\]\*merge after/);
});
test("TRAINWF-10 (QA-R4) verify retries before failing", () => {
  assert.match(code, /for try in 1 2 3 4 5/);
});
test("TRAINWF-11 (QA-R5) dry run says would merge", () => {
  assert.match(code, /Would merge/);
});
test("TRAINWF-12 (QA-R6, QA-R7) the Merge after parse reads the whole line and every number", async () => {
  const { spawnSync } = await import("node:child_process");
  const line = code.split("\n").find((l) => l.includes("lines=$(jq -r .body"));
  assert.ok(line, "parse line exists");
  assert.doesNotMatch(line, /\[\^\\n\]/, "[^\\n] excludes the letter n in grep -E");
  const run = (body) => {
    const script = `d=$(jq -n --arg b "$BODY" '{body:$b}')\n${line.trim()}\nnums=$(grep -oE '(^|[^[:alnum:]/#])#[0-9]+' <<<"$lines" | grep -oE '[0-9]+' | tr '\\n' ' ' || true)\necho "$nums"`;
    return spawnSync("bash", ["-c", script], { env: { ...process.env, BODY: body }, encoding: "utf8" }).stdout.trim();
  };
  assert.equal(run("Merge after: #12 and #13"), "12 13");
  assert.equal(run("intro\n**Merge after:** #5, #7\nmore"), "5 7");
  assert.equal(run("no dependency"), "");
});
