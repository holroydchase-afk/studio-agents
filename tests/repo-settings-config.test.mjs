// RSA-1..RSA-4 and RSA-27 (docs/product/SPEC-REPO-SETTINGS.md): the config schema, the seed file and the doc lines.
// Offline, no network. Written first; red until tools/apply-repo-settings.mjs and settings/repo-settings.json exist.
// Run: node --test tests/repo-settings-config.test.mjs
//
// PINNED API (spec leaves names open; each pin is a QA-R in the run log):
//   tools/apply-repo-settings.mjs exports validateConfig(obj) -> { ok, errors: string[] } and
//     validateConfigText(text) -> { ok, errors, config }  (JSON.parse inside; empty or invalid JSON -> ok false)
//   run({ configText, argv, env, fetch, out, err }) -> Promise<{ code, text, rows }>; a rejected config gives code 1, 0 fetch calls
//   Config: { apply_enabled, repos: [{ owner, repo, expect_visibility, skip?, skip_reason?, edit:{description,topics,
//     delete_branch_on_merge,allow_auto_merge,merge_commit_only}, vulnerability_alerts, automated_security_fixes,
//     security_and_analysis:{secret_scanning,secret_scanning_push_protection}, pages:{build_type},
//     environments:[{name,deployment_branches:[..]}], ruleset:{name,rules:[..]} }] }
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseConfig, runTool } from "./fixtures/repo-settings-kit.mjs";
import { scanText } from "../tools/check-private.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(join(root, "tools", "apply-repo-settings.mjs")).href).catch((e) => ({ __missing: e.message }));
const need = () => {
  assert.equal(typeof mod.validateConfig, "function", `tools/apply-repo-settings.mjs must export validateConfig() (${mod.__missing ?? "not exported yet"})`);
  return mod;
};
const SEED = join(root, "settings", "repo-settings.json");
const seedText = () => {
  assert.ok(existsSync(SEED), "settings/repo-settings.json must exist (seed file not written yet)");
  return readFileSync(SEED, "utf8");
};

test("RSA-1 the seed validates: 13 repos, all owner holroydchase-afk, all expect_visibility public, no private repo names", () => {
  const m = need();
  const text = seedText();
  const r = m.validateConfigText(text);
  assert.deepEqual(r.errors, []);
  assert.equal(r.ok, true);
  const cfg = JSON.parse(text);
  assert.equal(cfg.repos.length, 13);
  for (const e of cfg.repos) {
    assert.equal(e.owner, "holroydchase-afk");
    assert.equal(e.expect_visibility, "public", e.repo);
  }
  for (const name of ["atlas-portfolio", "mvp-sandbox", "balzout"]) assert.equal(text.split(name).length - 1, 0, `${name} must not appear`);
  assert.equal(cfg.apply_enabled, false, "the seed starts with apply_enabled false");
});

const bad = (mutate) => { const c = baseConfig(["alpha"]); mutate(c); return c; };
const CASES = [
  ["collaborators key", bad((c) => { c.repos[0].collaborators = []; }), "repos[0].collaborators"],
  ["private key", bad((c) => { c.repos[0].private = true; }), "repos[0].private"],
  ["top-level typo repoz", { apply_enabled: false, repoz: [] }, "repoz"],
];
for (const [label, cfg, path] of CASES) {
  test(`RSA-2 rejects ${label} with the key path, 0 fetch calls, exit 1`, async () => {
    const m = need();
    const r = m.validateConfig(cfg);
    assert.equal(r.ok, false);
    assert.ok(r.errors.join("\n").includes(path), `errors name ${path}: ${r.errors.join(" | ")}`);
    let calls = 0;
    const res = await runTool(m, { config: cfg, argv: ["--apply"], fetch: async () => { calls++; throw new Error("no"); } });
    assert.equal(calls, 0);
    assert.equal(res.code, 1);
  });
}
for (const [label, text] of [["an empty file", ""], ["invalid JSON", "{ nope"], ["whitespace only", "  \n"]]) {
  test(`RSA-2 rejects ${label}: not ok, 0 fetch calls, exit 1`, async () => {
    const m = need();
    assert.equal(m.validateConfigText(text).ok, false);
    let calls = 0;
    const res = await runTool(m, { configText: text, fetch: async () => { calls++; throw new Error("no"); } });
    assert.equal(calls, 0);
    assert.equal(res.code, 1);
  });
}
test('RSA-2 "repos": [] exits 1 with "no repos" and 0 fetch calls', async () => {
  const m = need();
  let calls = 0;
  const res = await runTool(m, { config: { apply_enabled: false, repos: [] }, fetch: async () => { calls++; throw new Error("no"); } });
  assert.equal(calls, 0);
  assert.equal(res.code, 1);
  assert.match(res.stdout + res.stderr + res.text, /no repos/);
});

test('RSA-3 a ruleset rule "update" or an unknown one is rejected with "only deletion, non_fast_forward, pull_request and required_status_checks" (pull_request opened up by RSA-34)', () => {
  const m = need();
  for (const rule of ["update", "creation"]) {
    const r = m.validateConfig(bad((c) => { c.repos[0].ruleset.rules = ["deletion", rule]; }));
    assert.equal(r.ok, false, rule);
    assert.match(r.errors.join("\n"), /only deletion, non_fast_forward, pull_request and required_status_checks/);
  }
  assert.equal(m.validateConfig(baseConfig(["alpha"])).ok, true, "the two allowed rules pass");
});
test("RSA-3 skip true with no skip_reason is rejected; with a reason it passes", () => {
  const m = need();
  const r = m.validateConfig(bad((c) => { c.repos[0].skip = true; }));
  assert.equal(r.ok, false);
  assert.match(r.errors.join("\n"), /skip_reason/);
  assert.equal(m.validateConfig(bad((c) => { c.repos[0].skip = true; c.repos[0].skip_reason = "mid-migration"; })).ok, true);
});

test("RSA-4 building-blocks: Pages from workflow and a github-pages environment with deployment branch main", () => {
  const cfg = JSON.parse(seedText());
  const bb = cfg.repos.find((e) => e.repo === "building-blocks");
  assert.ok(bb, "building-blocks entry exists");
  assert.equal(bb.pages.build_type, "workflow");
  const env = bb.environments.find((e) => e.name === "github-pages");
  assert.ok(env, "github-pages environment");
  assert.ok(env.deployment_branches.includes("main"));
});
test('RSA-4 the energy-scanner description is the photo-to-aura meaning, not "bedtime"', () => {
  const es = JSON.parse(seedText()).repos.find((e) => e.repo === "energy-scanner");
  assert.ok(es, "energy-scanner entry exists");
  assert.ok(es.edit.description.length > 0);
  assert.doesNotMatch(es.edit.description, /bedtime/i);
});
test("RSA-4 the seed holds 0 secrets, emails, links or ids (check-private scan)", () => {
  const hits = scanText(seedText());
  assert.deepEqual(hits, []);
});

test("RSA-27 studio-standard section 2 names settings/repo-settings.json", () => {
  const t = readFileSync(join(root, "docs", "studio-standard.md"), "utf8");
  const sec = t.slice(t.indexOf("## 2. "), t.indexOf("## 2a."));
  assert.ok(sec.length > 0);
  assert.ok(sec.includes("repo-settings.json"), "section 2 must point to repo-settings.json");
});
test("RSA-27 the README tools line lists apply-repo-settings and gh-app-token as built, tested on fakes", () => {
  const lines = readFileSync(join(root, "README.md"), "utf8").split("\n");
  const l = lines.find((x) => x.includes("apply-repo-settings"));
  assert.ok(l, "README has a line naming apply-repo-settings");
  assert.ok(l.includes("gh-app-token"), "the same line lists gh-app-token");
  assert.match(l, /built, tested on fakes/);
  assert.doesNotMatch(l, /applies settings/i);
});
test("RSA-27 HANDOFF marks apply-repo-settings.sh superseded", () => {
  const l = readFileSync(join(root, "HANDOFF.md"), "utf8").split("\n").find((x) => x.includes("apply-repo-settings.sh"));
  assert.ok(l, "HANDOFF names apply-repo-settings.sh");
  assert.match(l, /superseded/i);
});
