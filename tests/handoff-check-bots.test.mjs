// HC-R1 (tech-debt sweep, Dec 13): dependabot PRs can never touch HANDOFF.md, so handoff-check failed on every
// one of them (studio-agents 259, pm-tools 101). The workflow must skip bot PRs, as agents-check already does.
// Both copies (this repo's and the template product repos install) must agree. Run: node --test tests/handoff-check-bots.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
for (const rel of [".github/workflows/handoff-check.yml", "templates/handoff-check.yml"]) {
  test(`HC-R1 ${rel} skips dependabot PRs and keeps the [skip handoff] escape`, () => {
    const y = readFileSync(join(root, rel), "utf8");
    const cond = y.match(/^\s+if:\s*(.+)$/m)?.[1] ?? "";
    assert.match(cond, /\[skip handoff\]/, "keeps the title escape");
    assert.match(cond, /github\.actor\s*!=\s*'dependabot\[bot\]'/, "exempts dependabot");
  });
}
