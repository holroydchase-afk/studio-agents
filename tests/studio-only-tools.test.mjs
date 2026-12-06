// CL-6/CL-7 support (building-blocks SPEC-LEAN-CORE-WAVE1, "Paired studio-agents PR" item 1): 15 tools are studio-only (check-logs is NOT one: five product repos call it, so it keeps shipping).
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
  "agent-scorecard", "check-triage", "eval-miss-cases", "eval-miss-score", "eval-pipeline",
  "eval-protocol", "feedback-guard", "feedback-merge-check", "portfolio-drift", "product-review", "release-train",
  "studio-scorecard", "studio-sync", "triage-report", "ux-build-eval",
];
const manifest = () => JSON.parse(readFileSync(join(root, "templates", "manifest.json"), "utf8"));
const work = () => mkdtempSync(join(tmpdir(), "studioonly-"));

test("CL-6 there are exactly 15 studio-only names in this test (guard against a typo in the list)", () => {
  assert.equal(new Set(STUDIO_ONLY).size, 15)
  assert.ok(!STUDIO_ONLY.includes("check-logs"), "check-logs must stay shipped");
});

test("CL-6 manifest: no entry ships any of the 15 (by src or by dest)", () => {
  const shipped = manifest().entries.filter((e) => STUDIO_ONLY.some((n) => new RegExp(`(^|/)${n}\\.(mjs|ts)$`).test(e.src) || new RegExp(`(^|/)${n}\\.(mjs|ts)$`).test(e.dest)));
  assert.deepEqual(shipped.map((e) => e.dest), []);
});

test("CL-6 the 15 still live in studio-agents itself (tools/ or templates/scripts/)", () => {
  const missing = STUDIO_ONLY.filter((n) => !["tools", "templates/scripts"].some((d) => existsSync(join(root, d, `${n}.mjs`))));
  assert.deepEqual(missing, []);
});

test("CL-7 manifest.retired lists scripts/<name>.mjs for each of the 15, so an existing repo's copy goes", () => {
  const retired = new Set(manifest().retired ?? []);
  const missing = STUDIO_ONLY.map((n) => `scripts/${n}.mjs`).filter((d) => !retired.has(d));
  assert.deepEqual(missing, []);
});

test("CL-6 a fresh studio-sync into an empty repo writes none of the 15 and records none", async () => {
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

test("CL-6 scripts/sync-tools.sh with no names copies none of the 15 but still copies the rest", () => {
  const t = work();
  const r = spawnSync("bash", [join(root, "scripts", "sync-tools.sh"), t], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const present = STUDIO_ONLY.filter((n) => existsSync(join(t, "scripts", `${n}.mjs`)));
  assert.deepEqual(present, []);
  assert.ok(existsSync(join(t, "scripts", "agent-guard.mjs")), "sanity: agent-guard.mjs still ships");
  assert.ok(existsSync(join(t, "scripts", "qa-cycle.mjs")), "sanity: qa-cycle.mjs still ships");
});

// ---- check-logs keeps shipping (engineer audit: crew-clock, ccwatts, role-radar, charlie and hearth call it) ----
const SHIPPED_GUARDS = ["scripts/check-logs.mjs"];

test("CL-6 check-logs stays shipped: a managed manifest entry copies templates/scripts/check-logs.mjs to scripts/", () => {
  const e = manifest().entries.filter((x) => x.dest === "scripts/check-logs.mjs");
  assert.equal(e.length, 1, "no manifest entry ships scripts/check-logs.mjs");
  assert.equal(e[0].src, "templates/scripts/check-logs.mjs");
  assert.equal(e[0].policy, "managed");
});

test("CL-7 check-logs is not in manifest.retired or manifest.ignore (a retired path would delete product repos' copy)", () => {
  const m = manifest();
  assert.deepEqual((m.retired ?? []).filter((d) => /check-logs/.test(d)), []);
  assert.deepEqual((m.ignore ?? []).filter((d) => /check-logs/.test(d)), []);
});

test("CL-6 scripts/sync-tools.sh does not list check-logs as studio-only", () => {
  const sh = readFileSync(join(root, "scripts", "sync-tools.sh"), "utf8");
  const line = sh.split("\n").find((l) => l.startsWith("STUDIO_ONLY="));
  assert.ok(line, "STUDIO_ONLY= line not found");
  assert.ok(!/\bcheck-logs\b/.test(line), "check-logs is listed studio-only in sync-tools.sh");
  assert.equal(line.trim().replace(/^STUDIO_ONLY="|"$/g, "").split(/\s+/).filter(Boolean).length, 15);
});

test("CL-6 a fresh studio-sync into an empty repo writes scripts/check-logs.mjs and records it", async () => {
  const { syncRepo } = await import("../tools/studio-sync.mjs");
  const t = work();
  const res = await syncRepo({ source: root, target: t, sha: "test" });
  assert.ok([...res.updated, ...res.seeded, ...res.unchanged].includes("scripts/check-logs.mjs"), "not synced");
  assert.ok(existsSync(join(t, "scripts", "check-logs.mjs")), "file missing in target");
  assert.ok("scripts/check-logs.mjs" in JSON.parse(readFileSync(join(t, ".studio-sync.json"), "utf8")).files, "not recorded");
});

test("CL-7 retired has exactly 15 entries", () => {
  assert.equal((manifest().retired ?? []).length, 15);
});

test("CL-7 retired contains no script that install-rules.sh installs or docs/studio-standard.md tells repos to use", () => {
  const retired = new Set(manifest().retired ?? []);
  const installed = [...readFileSync(join(root, "scripts", "install-rules.sh"), "utf8").matchAll(/^install_one\s+\S+\s+(scripts\/[\w.-]+)\s*$/gm)].map((m) => m[1]);
  assert.ok(installed.includes("scripts/check-logs.mjs"), "sanity: install-rules.sh parse found check-logs");
  const std = readFileSync(join(root, "docs", "studio-standard.md"), "utf8");
  const named = [...std.matchAll(/\bscripts\/[\w-]+\.(?:mjs|sh|ts)\b/g)].map((m) => m[0]);
  assert.ok(named.includes("scripts/check-logs.mjs"), "sanity: studio-standard parse found check-logs");
  const clash = [...new Set([...installed, ...named, ...SHIPPED_GUARDS])].filter((d) => retired.has(d));
  assert.deepEqual(clash, [], "retired but required by install-rules.sh or studio-standard.md");
});
