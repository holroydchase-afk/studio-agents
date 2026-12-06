// CL-6/CL-7 support (building-blocks SPEC-LEAN-CORE-WAVE1, "Paired studio-agents PR" item 1): 16 tools are studio-only.
// They stay in studio-agents (its own CI and runs use them) but a product repo no longer receives them from
// studio-sync (templates/manifest.json) or scripts/sync-tools.sh, and the manifest retires their old dests so
// an existing repo's copy is removed on its next sync (see tests/studio-sync-retired.test.mjs).
// Run: node --test tests/studio-only-tools.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const STUDIO_ONLY = [
  "agent-scorecard", "check-logs", "check-triage", "eval-miss-cases", "eval-miss-score", "eval-pipeline",
  "eval-protocol", "feedback-guard", "feedback-merge-check", "portfolio-drift", "product-review", "release-train",
  "studio-scorecard", "studio-sync", "triage-report", "ux-build-eval",
];
const manifest = () => JSON.parse(readFileSync(join(root, "templates", "manifest.json"), "utf8"));
const work = () => mkdtempSync(join(tmpdir(), "studioonly-"));

test("CL-6 there are exactly 16 studio-only names in this test (guard against a typo in the list)", () => {
  assert.equal(new Set(STUDIO_ONLY).size, 16);
});

test("CL-6 manifest: no entry ships any of the 16 (by src or by dest)", () => {
  const shipped = manifest().entries.filter((e) => STUDIO_ONLY.some((n) => new RegExp(`(^|/)${n}\\.(mjs|ts)$`).test(e.src) || new RegExp(`(^|/)${n}\\.(mjs|ts)$`).test(e.dest)));
  assert.deepEqual(shipped.map((e) => e.dest), []);
});

test("CL-6 the 16 still live in studio-agents itself (tools/ or templates/scripts/)", () => {
  const missing = STUDIO_ONLY.filter((n) => !["tools", "templates/scripts"].some((d) => existsSync(join(root, d, `${n}.mjs`))));
  assert.deepEqual(missing, []);
});

test("CL-7 manifest.retired lists scripts/<name>.mjs for each of the 16, so an existing repo's copy goes", () => {
  const retired = new Set(manifest().retired ?? []);
  const missing = STUDIO_ONLY.map((n) => `scripts/${n}.mjs`).filter((d) => !retired.has(d));
  assert.deepEqual(missing, []);
});

test("CL-6 a fresh studio-sync into an empty repo writes none of the 16 and records none", async () => {
  const { syncRepo } = await import("../tools/studio-sync.mjs");
  const t = work();
  const res = await syncRepo({ source: root, target: t, sha: "test" });
  const all = [...res.updated, ...res.seeded, ...res.unchanged];
  const leaked = all.filter((d) => STUDIO_ONLY.some((n) => d === `scripts/${n}.mjs`));
  assert.deepEqual(leaked, [], "shipped to a product repo");
  assert.ok(all.includes("scripts/agent-guard.mjs"), "sanity: ordinary tools still sync");
  const rec = JSON.parse(readFileSync(join(t, ".studio-sync.json"), "utf8"));
  assert.deepEqual(Object.keys(rec.files).filter((d) => STUDIO_ONLY.some((n) => d === `scripts/${n}.mjs`)), []);
  for (const n of STUDIO_ONLY) assert.equal(existsSync(join(t, "scripts", `${n}.mjs`)), false, `${n} was copied`);
});

test("CL-6 no retained managed tool imports a studio-only one (a sync would pull it back as a dependency)", async () => {
  const { syncRepo } = await import("../tools/studio-sync.mjs");
  const t = work();
  await syncRepo({ source: root, target: t, sha: "test" });
  const text = (f) => readFileSync(join(t, f), "utf8");
  const rec = JSON.parse(text(".studio-sync.json"));
  const bad = [];
  for (const d of Object.keys(rec.files).filter((f) => /\.mjs$/.test(f))) {
    for (const n of STUDIO_ONLY) if (new RegExp(`["']\\./${n}\\.mjs["']`).test(text(d))) bad.push(`${d} imports ${n}`);
  }
  assert.deepEqual(bad, []);
});

test("CL-6 scripts/sync-tools.sh with no names copies none of the 16 but still copies the rest", () => {
  const t = work();
  const r = spawnSync("bash", [join(root, "scripts", "sync-tools.sh"), t], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const present = STUDIO_ONLY.filter((n) => existsSync(join(t, "scripts", `${n}.mjs`)));
  assert.deepEqual(present, []);
  assert.ok(existsSync(join(t, "scripts", "agent-guard.mjs")), "sanity: agent-guard.mjs still ships");
  assert.ok(existsSync(join(t, "scripts", "qa-cycle.mjs")), "sanity: qa-cycle.mjs still ships");
});
