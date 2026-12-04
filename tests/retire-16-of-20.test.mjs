// Intake #229 (Chase, Dec 2): the daily taste sheet (Yes/Not yet per screen) replaces the 20 blind pairs as the
// calibration key. The "16 of 20 / 80 percent / 20 blind pairs" bar is retired until the taste sheet backs a number.
// Doc guard: the three docs must not state that bar as current, and must name the pending gate.
// Scope: top-bar grader only. evalpm and eval-pipeline (kappa, their own 20 blind pairs) are a different path and are not checked here.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCS = [
  "docs/adr/ADR-005-cross-family-grader-sealed-holdout.md",
  "docs/product/SPEC-TOP-BAR-RUBRIC.md",
  "docs/mvp-top-bar-plan.md",
];
const GATE = "pending: taste-sheet agreement, threshold to be set once there are enough marks";
const BAR = /16 of 20|16\/20|consistent with|20 blind pairs|80 percent|80%|under 80|rubric is revised before any claim/i;
// A line is a clearly historical note only if it says so.
const HISTORICAL = /retired|historical|superseded|no longer|formerly|replaced by the (daily )?taste sheet/i;

for (const rel of DOCS) {
  test(`#229 ${rel} does not state the 16-of-20 / 80% / 20-blind-pairs bar as current`, () => {
    const lines = fs.readFileSync(path.join(ROOT, rel), "utf8").split("\n");
    const bad = lines
      .map((l, i) => [i + 1, l])
      .filter(([, l]) => BAR.test(l) && !HISTORICAL.test(l))
      .map(([i, l]) => `${rel}:${i}: ${l.slice(0, 140)}`);
    assert.deepEqual(bad, [], `retired bar still worded as current:\n${bad.join("\n")}`);
  });

  test(`#229 ${rel} names the pending taste-sheet gate`, () => {
    const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.ok(text.includes(GATE), `${rel} must contain: ${GATE}`);
  });
}
