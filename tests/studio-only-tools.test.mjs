// CL-6/CL-7 support (building-blocks SPEC-LEAN-CORE-WAVE1, "Paired studio-agents PR" item 1): 13 tools are studio-only (check-logs, feedback-guard and check-triage are NOT: product repos call them, so they keep shipping).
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
  "agent-scorecard", "eval-miss-cases", "eval-miss-score", "eval-pipeline",
  "eval-protocol", "feedback-merge-check", "portfolio-drift", "product-review", "release-train",
  "studio-scorecard", "studio-sync", "triage-report", "ux-build-eval",
];
const manifest = () => JSON.parse(readFileSync(join(root, "templates", "manifest.json"), "utf8"));
const work = () => mkdtempSync(join(tmpdir(), "studioonly-"));

test("CL-6 there are exactly 13 studio-only names in this test (guard against a typo in the list)", () => {
  assert.equal(new Set(STUDIO_ONLY).size, 13)
  assert.ok(!STUDIO_ONLY.includes("check-logs"), "check-logs must stay shipped");
});

test("CL-6 manifest: no entry ships any of the 13 (by src or by dest)", () => {
  const shipped = manifest().entries.filter((e) => STUDIO_ONLY.some((n) => new RegExp(`(^|/)${n}\\.(mjs|ts)$`).test(e.src) || new RegExp(`(^|/)${n}\\.(mjs|ts)$`).test(e.dest)));
  assert.deepEqual(shipped.map((e) => e.dest), []);
});

test("CL-6 the 13 still live in studio-agents itself (tools/ or templates/scripts/)", () => {
  const missing = STUDIO_ONLY.filter((n) => !["tools", "templates/scripts"].some((d) => existsSync(join(root, d, `${n}.mjs`))));
  assert.deepEqual(missing, []);
});

test("CL-7 manifest.retired lists scripts/<name>.mjs for each of the 13, so an existing repo's copy goes", () => {
  const retired = new Set(manifest().retired ?? []);
  const missing = STUDIO_ONLY.map((n) => `scripts/${n}.mjs`).filter((d) => !retired.has(d));
  assert.deepEqual(missing, []);
});

test("CL-6 a fresh studio-sync into an empty repo writes none of the 13 and records none", async () => {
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

test("CL-6 scripts/sync-tools.sh with no names copies none of the 13 but still copies the rest", () => {
  const t = work();
  const r = spawnSync("bash", [join(root, "scripts", "sync-tools.sh"), t], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const present = STUDIO_ONLY.filter((n) => existsSync(join(t, "scripts", `${n}.mjs`)));
  assert.deepEqual(present, []);
  assert.ok(existsSync(join(t, "scripts", "agent-guard.mjs")), "sanity: agent-guard.mjs still ships");
  assert.ok(existsSync(join(t, "scripts", "qa-cycle.mjs")), "sanity: qa-cycle.mjs still ships");
});

// ---- check-logs keeps shipping (engineer audit: crew-clock, ccwatts, role-radar, charlie and hearth call it) ----
const SHIPPED_GUARDS = ["scripts/check-logs.mjs", "scripts/feedback-guard.mjs", "scripts/check-triage.mjs"];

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
  assert.equal(line.trim().replace(/^STUDIO_ONLY="|"$/g, "").split(/\s+/).filter(Boolean).length, 13);
});

test("CL-6 a fresh studio-sync into an empty repo writes scripts/check-logs.mjs and records it", async () => {
  const { syncRepo } = await import("../tools/studio-sync.mjs");
  const t = work();
  const res = await syncRepo({ source: root, target: t, sha: "test" });
  assert.ok([...res.updated, ...res.seeded, ...res.unchanged].includes("scripts/check-logs.mjs"), "not synced");
  assert.ok(existsSync(join(t, "scripts", "check-logs.mjs")), "file missing in target");
  assert.ok("scripts/check-logs.mjs" in JSON.parse(readFileSync(join(t, ".studio-sync.json"), "utf8")).files, "not recorded");
});

test("CL-7 retired has exactly 13 entries", () => {
  assert.equal((manifest().retired ?? []).length, 13);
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

// ---- ARCH-R2: feedback-guard and check-triage keep shipping (add-feedback.sh and docs/feedback-loop.md need them) ----
for (const n of ["feedback-guard", "check-triage"]) {
  test(`ARCH-R2 ${n} stays shipped: a managed manifest entry copies tools/${n}.mjs to scripts/`, () => {
    const e = manifest().entries.filter((x) => x.dest === `scripts/${n}.mjs`);
    assert.equal(e.length, 1, `no manifest entry ships scripts/${n}.mjs`);
    assert.equal(e[0].policy, "managed");
    assert.ok(existsSync(join(root, e[0].src)), "entry src missing");
  });
  test(`ARCH-R2 ${n} is not in manifest.retired, manifest.ignore or the sync-tools.sh STUDIO_ONLY line`, () => {
    const m = manifest();
    assert.deepEqual((m.retired ?? []).filter((d) => d === `scripts/${n}.mjs`), []);
    assert.deepEqual((m.ignore ?? []).filter((d) => d.endsWith(`/${n}.mjs`) && !d.startsWith("tools/")), []);
    const line = readFileSync(join(root, "scripts", "sync-tools.sh"), "utf8").split("\n").find((l) => l.startsWith("STUDIO_ONLY="));
    assert.ok(!new RegExp(`\\b${n}\\b`).test(line), `${n} listed studio-only in sync-tools.sh`);
  });
}

test("ARCH-R2 retired is exactly the other 13 studio-only tools", () => {
  assert.deepEqual([...(manifest().retired ?? [])].sort(), STUDIO_ONLY.map((n) => `scripts/${n}.mjs`).sort());
});

// ---- generic guard: nothing shipped may depend on a retired file ----
test("ARCH-R2 generic: no templates/scripts/* or shipped tool imports a retired file", async () => {
  const { readdirSync } = await import("node:fs");
  const m = manifest();
  const retired = new Set(m.retired ?? []);
  const files = readdirSync(join(root, "templates", "scripts")).map((f) => ({ name: f, path: join(root, "templates", "scripts", f) }));
  for (const e of m.entries) if (/\.(mjs|ts)$/.test(e.src)) files.push({ name: e.dest, path: join(root, e.src) });
  const bad = [];
  for (const f of files) {
    if (!/\.(mjs|ts|js)$/.test(f.path)) continue;
    for (const x of readFileSync(f.path, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']\.\/([\w.-]+\.(?:mjs|ts|js))["']/g)) {
      if (retired.has(`scripts/${x[1]}`)) bad.push(`${f.name} imports retired scripts/${x[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test("ARCH-R2 generic: nothing add-feedback.sh, install-rules.sh or sync-tools.sh-by-name installs is retired", () => {
  const retired = new Set(manifest().retired ?? []);
  const installed = [];
  const add = readFileSync(join(root, "scripts", "add-feedback.sh"), "utf8");
  for (const x of add.matchAll(/sync-tools\.sh"\s+"\$repo"\s+([\w -]+)/g)) for (const n of x[1].trim().split(/\s+/)) installed.push(`scripts/${n}.mjs`);
  for (const x of add.matchAll(/^put\s+\S+\s+(scripts\/[\w.-]+)\s*$/gm)) installed.push(x[1]);
  for (const x of readFileSync(join(root, "scripts", "install-rules.sh"), "utf8").matchAll(/^install_one\s+\S+\s+(scripts\/[\w.-]+)\s*$/gm)) installed.push(x[1]);
  assert.ok(installed.includes("scripts/feedback-guard.mjs") && installed.includes("scripts/feedback-gate.mjs"), "sanity: parse found add-feedback installs");
  assert.deepEqual(installed.filter((d) => retired.has(d)), []);
});
