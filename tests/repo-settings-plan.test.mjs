// RSA-5..RSA-8, RSA-12, RSA-25 and RSA-31 (docs/product/SPEC-REPO-SETTINGS.md): the planner, dry run, offline, apply gates.
// Offline: a stateful FAKE GitHub behind the fetch seam. Red until tools/apply-repo-settings.mjs exists.
// Run: node --test tests/repo-settings-plan.test.mjs
//
// PINNED API (see repo-settings-config.test.mjs for the config shape):
//   plan(config) -> [{ repo:"owner/name", item, method, path, body? }]  pure, 0 fetch. Items in order per repo, only those configured:
//     edit, vulnerability_alerts, automated_security_fixes, security_and_analysis, pages, environment:<name>, ruleset:<name>
//   run({ configText, argv:["--apply"|"--offline"], env:{GH_TOKEN|APP_ID+APP_PRIVATE_KEY, GITHUB_REF}, fetch, out, err })
//     -> { code, text, rows:[{repo,item,status}] }. text is the markdown table "| repo | item | status |" (repo column owner/name).
//     Status words: "would change", "already ok", "changed", "visibility mismatch", "skipped: <reason>", "error: <msg>".
//     fetch(url, init) gets a full https://api.github.com URL, init { method, headers:{Authorization:"Bearer ..."}, body: JSON string }.
//     Exit codes: 0 ok, 1 any error row or rejected config, 2 usage (no credentials, apply off main).
//   Online run with GH_TOKEN uses it as is; with APP_ID+APP_PRIVATE_KEY it mints per repo via tools/gh-app-token.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseConfig, repoEntry, convergedState, driftedState, fakeGitHub, runTool, isWrite, OWNER } from "./fixtures/repo-settings-kit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(join(root, "tools", "apply-repo-settings.mjs")).href).catch((e) => ({ __missing: e.message }));
const need = () => {
  assert.equal(typeof mod.plan, "function", `tools/apply-repo-settings.mjs must export plan() and run() (${mod.__missing ?? "not exported yet"})`);
  assert.equal(typeof mod.run, "function", "run() must be exported");
  return mod;
};
const ITEMS = ["edit", "vulnerability_alerts", "automated_security_fixes", "security_and_analysis", "pages", "environment:github-pages", "ruleset:protect-default"];

test("RSA-5 plan() is deterministic, ordered per repo in file order, and makes 0 fetch calls", () => {
  const m = need();
  const orig = globalThis.fetch;
  let hit = 0;
  globalThis.fetch = async () => { hit++; throw new Error("network"); };
  try {
    const cfg = baseConfig(["alpha", "beta"]);
    const a = m.plan(cfg), b = m.plan(cfg);
    assert.deepEqual(a, b);
    assert.deepEqual(a.map((c) => `${c.repo}|${c.item}`), ["alpha", "beta"].flatMap((n) => ITEMS.map((i) => `${OWNER}/${n}|${i}`)));
    for (const c of a) { assert.equal(typeof c.method, "string"); assert.match(c.path, /^\/repos\/holroydchase-afk\//); }
  } finally { globalThis.fetch = orig; }
  assert.equal(hit, 0);
});
test("RSA-5 plan() leaves out items a repo does not configure", () => {
  const m = need();
  const cfg = baseConfig(["alpha"]);
  delete cfg.repos[0].pages; delete cfg.repos[0].environments; delete cfg.repos[0].ruleset;
  assert.deepEqual(m.plan(cfg).map((c) => c.item), ["edit", "vulnerability_alerts", "automated_security_fixes", "security_and_analysis"]);
});

test("RSA-6 no flags: GET calls only, a table with repo, item, status; a differing description shows would change", async () => {
  const m = need();
  const st = convergedState("alpha"); st.repo.description = "stale";
  const gh = fakeGitHub({ alpha: st });
  const r = await runTool(m, { config: baseConfig(["alpha"], { apply_enabled: true }), fetch: gh.fetch });
  assert.ok(gh.calls.length > 0);
  assert.equal(gh.writes().length, 0, "dry run writes nothing");
  assert.match(r.text, /\|\s*repo\s*\|\s*item\s*\|\s*status\s*\|/);
  const row = r.rows.find((x) => x.item === "edit");
  assert.equal(row.repo, `${OWNER}/alpha`);
  assert.equal(row.status, "would change");
  assert.ok(r.rows.filter((x) => x.item !== "edit").every((x) => x.status === "already ok"));
  assert.equal(r.code, 0);
  assert.equal(st.repo.description, "stale");
});

test("RSA-7 --offline prints the intended calls, exits 0, 0 fetch calls, needs no token", async () => {
  const m = need();
  let calls = 0;
  const r = await runTool(m, { config: baseConfig(["alpha"]), argv: ["--offline"], env: {}, fetch: async () => { calls++; throw new Error("no network"); } });
  assert.equal(calls, 0);
  assert.equal(r.code, 0);
  for (const c of m.plan(baseConfig(["alpha"]))) assert.ok(r.text.includes(`${c.method} ${c.path}`), `offline output lists ${c.method} ${c.path}`);
});

test('RSA-8 apply_enabled false plus --apply: 0 writes, says "apply disabled in config, dry run only", exit 0', async () => {
  const m = need();
  const gh = fakeGitHub({ alpha: driftedState() });
  const r = await runTool(m, { config: baseConfig(["alpha"], { apply_enabled: false }), argv: ["--apply"], fetch: gh.fetch });
  assert.equal(gh.writes().length, 0);
  assert.ok((r.text + r.stdout).includes("apply disabled in config, dry run only"));
  assert.equal(r.code, 0);
  assert.ok(r.rows.some((x) => x.status === "would change"));
});
test("RSA-8 apply_enabled true plus --apply: writes are allowed", async () => {
  const m = need();
  const gh = fakeGitHub({ alpha: driftedState() });
  const r = await runTool(m, { config: baseConfig(["alpha"], { apply_enabled: true }), argv: ["--apply"], fetch: gh.fetch });
  assert.ok(gh.writes().length > 0);
  assert.equal(r.code, 0);
});

test('RSA-12 skip with skip_reason: row says "skipped: mid-migration", 0 calls for it, exit stays 0', async () => {
  const m = need();
  const cfg = baseConfig(["alpha", "beta"]);
  cfg.repos[0].skip = true; cfg.repos[0].skip_reason = "mid-migration";
  const gh = fakeGitHub({ alpha: driftedState(), beta: convergedState("beta") });
  const r = await runTool(m, { config: cfg, argv: ["--apply"], fetch: gh.fetch });
  assert.ok(r.rows.some((x) => x.repo === `${OWNER}/alpha` && x.status === "skipped: mid-migration"));
  assert.equal(gh.calls.filter((c) => c.path.startsWith("/repos/holroydchase-afk/alpha")).length, 0);
  assert.equal(r.code, 0);
});

test("RSA-25 --apply with GITHUB_REF refs/heads/feature-x exits 2 'apply runs from main only', 0 calls", async () => {
  const m = need();
  const gh = fakeGitHub({ alpha: driftedState() });
  const r = await runTool(m, { config: baseConfig(["alpha"]), argv: ["--apply"], env: { GH_TOKEN: "x".repeat(20), GITHUB_REF: "refs/heads/feature-x" }, fetch: gh.fetch });
  assert.equal(r.code, 2);
  assert.match(r.stdout + r.stderr + r.text, /apply runs from main only/);
  assert.equal(gh.calls.length, 0);
});
test("RSA-25 --apply with GITHUB_REF refs/heads/main proceeds", async () => {
  const m = need();
  const gh = fakeGitHub({ alpha: driftedState() });
  const r = await runTool(m, { config: baseConfig(["alpha"]), argv: ["--apply"], env: { GH_TOKEN: "x".repeat(20), GITHUB_REF: "refs/heads/main" }, fetch: gh.fetch });
  assert.equal(r.code, 0);
  assert.ok(gh.writes().length > 0);
});

for (const argv of [["--apply"], []]) {
  test(`RSA-31 signed out (no GH_TOKEN, no App credentials) with ${argv.join(" ") || "an online dry run"}: exit 2 naming the variable, 0 calls`, async () => {
    const m = need();
    const gh = fakeGitHub({ alpha: driftedState() });
    const r = await runTool(m, { config: baseConfig(["alpha"]), argv, env: {}, fetch: gh.fetch });
    assert.equal(r.code, 2);
    assert.match(r.stdout + r.stderr + r.text, /GH_TOKEN/);
    assert.equal(gh.calls.length, 0);
  });
}
test("RSA-31 an owner other than holroydchase-afk is rejected before any call", async () => {
  const m = need();
  const cfg = baseConfig(["alpha"]);
  cfg.repos[0].owner = "someone-else";
  assert.equal(m.validateConfig(cfg).ok, false);
  assert.match(m.validateConfig(cfg).errors.join("\n"), /owner/);
  const gh = fakeGitHub({ alpha: driftedState() });
  const r = await runTool(m, { config: cfg, argv: ["--apply"], fetch: gh.fetch });
  assert.equal(r.code, 1);
  assert.equal(gh.calls.length, 0);
});
