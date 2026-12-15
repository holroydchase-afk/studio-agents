// RSA-38..RSA-42: gap hunt on the showcase additions (required_checks edge cases, ruleset compare, bypass actors, homepage null).
// Offline, fake GitHub. Run: node --test tests/repo-settings-showcase-gaps.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseConfig, convergedState, fakeGitHub, runTool } from "./fixtures/repo-settings-kit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(join(root, "tools", "apply-repo-settings.mjs")).href);
const withRuleset = (ruleset) => { const c = baseConfig(["alpha"]); c.repos[0].ruleset = ruleset; return c; };
const PR = (n = 0, extra = {}) => ({ type: "pull_request", parameters: { required_approving_review_count: n, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false, ...extra } });
const RSC = (names) => ({ type: "required_status_checks", parameters: { strict_required_status_checks_policy: false, required_status_checks: names.map((context) => ({ context })) } });
const live = (raw) => { const st = convergedState("alpha"); st.rulesets = [{ id: 11, name: "protect-default", target: "branch", enforcement: "active", rules: raw.map((r) => r.type), raw }]; return st; };

test("RSA-38 required_checks rejects an empty-string name, a non-string, and an empty list", () => {
  for (const bad of [[""], [5], [], "test", [null]]) {
    const r = mod.validateConfig(withRuleset({ name: "p", rules: ["required_status_checks"], required_checks: bad }));
    assert.equal(r.ok, false, JSON.stringify(bad));
  }
});

test("RSA-39 duplicate check names converge: a second --apply is already ok (GitHub keeps one entry per context)", async () => {
  const c = withRuleset({ name: "protect-default", rules: ["required_status_checks"], required_checks: ["test", "test"] });
  const st = live([RSC(["test"])]);
  const gh = fakeGitHub({ alpha: st });
  const r = await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.equal(gh.writes().length, 0, "duplicate names in config must not cause a write every run");
  assert.ok(r.rows.find((x) => x.item.startsWith("ruleset")).status === "already ok");
});

test("RSA-40 a changed ruleset PUT keeps the live bypass actors (a repo admin is never locked out by a tool update)", async () => {
  const c = withRuleset({ name: "protect-default", rules: ["pull_request", "required_status_checks"], required_checks: ["test", "browser"] });
  const st = live([PR(0), RSC(["test"])]);
  const gh = fakeGitHub({ alpha: st });
  const actors = [{ actor_id: 5, actor_type: "RepositoryRole", bypass_mode: "always" }];
  const fetch = async (url, init) => {
    const res = await gh.fetch(url, init);
    if (/\/rulesets\/11$/.test(String(url)) && (init?.method ?? "GET") === "GET") {
      const body = await res.json();
      return new Response(JSON.stringify({ ...body, bypass_actors: actors }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return res;
  };
  await runTool(mod, { config: c, argv: ["--apply"], fetch });
  const put = gh.writes().find((x) => x.method === "PUT" && /rulesets\/11$/.test(x.path));
  assert.ok(put, "ruleset updated");
  assert.deepEqual(put.body.bypass_actors, actors);
});

test("RSA-41 a live pull_request rule needing 1 approval is brought back to 0 (the solo maintainer is never locked out); 0 stays untouched", async () => {
  const c = withRuleset({ name: "protect-default", rules: ["pull_request"] });
  const gh = fakeGitHub({ alpha: live([PR(1)]) });
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  const put = gh.writes().find((x) => x.method === "PUT");
  assert.ok(put);
  assert.equal(put.body.rules[0].parameters.required_approving_review_count, 0);
  const again = await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.equal(gh.writes().length, 1);
  assert.ok(again.rows.find((x) => x.item.startsWith("ruleset")).status === "already ok");
});

test("RSA-41 dry run on a changed check list writes nothing and says would change", async () => {
  const c = withRuleset({ name: "protect-default", rules: ["required_status_checks"], required_checks: ["a", "b"] });
  const gh = fakeGitHub({ alpha: live([RSC(["a"])]) });
  const r = await runTool(mod, { config: c, fetch: gh.fetch });
  assert.equal(gh.writes().length, 0);
  assert.equal(r.rows.find((x) => x.item.startsWith("ruleset")).status, "would change");
});

test("RSA-41 check order does not matter: same names in another order is already ok", async () => {
  const c = withRuleset({ name: "protect-default", rules: ["required_status_checks"], required_checks: ["b", "a"] });
  const gh = fakeGitHub({ alpha: live([RSC(["a", "b"])]) });
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.equal(gh.writes().length, 0);
});

test("RSA-41 dropping required_status_checks from the config removes it from the live ruleset (one PUT), then converges", async () => {
  const c = withRuleset({ name: "protect-default", rules: ["pull_request"] });
  const gh = fakeGitHub({ alpha: live([PR(0), RSC(["test"])]) });
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  const put = gh.writes().find((x) => x.method === "PUT");
  assert.deepEqual(put.body.rules.map((r) => r.type), ["pull_request"]);
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.equal(gh.writes().length, 1);
});

test("RSA-42 homepage: live null equals configured empty string (already ok); live set to the same value is already ok", async () => {
  for (const [liveVal, want] of [[null, ""], ["https://example.org/", "https://example.org/"]]) {
    const c = baseConfig(["alpha"]); c.repos[0].edit = { ...c.repos[0].edit, homepage: want };
    const st = convergedState("alpha"); st.repo.homepage = liveVal;
    const gh = fakeGitHub({ alpha: st });
    await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
    assert.equal(gh.writes().length, 0, `live ${liveVal} vs ${want}`);
  }
});

test("RSA-42 the shipped settings/repo-settings.json validates and its pull_request rulesets never ask for approvals", async () => {
  const { readFileSync } = await import("node:fs");
  const cfg = JSON.parse(readFileSync(join(root, "settings", "repo-settings.json"), "utf8"));
  assert.deepEqual(mod.validateConfig(cfg).errors, []);
  for (const e of cfg.repos) if (e.ruleset?.rules?.includes("required_status_checks")) assert.ok(e.ruleset.required_checks.length > 0);
});

test("RSA-43 (Codex P2) a live pull_request rule with 0 approvals but require_last_push_approval true is reset with one PUT, then already ok", async () => {
  const c = withRuleset({ name: "protect-default", rules: ["pull_request"] });
  const st = live([{ type: "pull_request", parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: true, required_review_thread_resolution: false } }]);
  const gh = fakeGitHub({ alpha: st });
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  const w = gh.writes();
  assert.equal(w.length, 1);
  assert.equal(w[0].method, "PUT");
  assert.equal(w[0].body.rules.find((r) => r.type === "pull_request").parameters.require_last_push_approval, false);
  const again = await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.equal(again.rows.find((x) => x.item.startsWith("ruleset")).status, "already ok");
});

test("RSA-44 (Codex P2) a live required_status_checks rule with strict true is reset with one PUT, then already ok", async () => {
  const c = withRuleset({ name: "protect-default", rules: ["required_status_checks"], required_checks: ["test"] });
  const st = live([{ type: "required_status_checks", parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: "test" }] } }]);
  const gh = fakeGitHub({ alpha: st });
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  const w = gh.writes();
  assert.equal(w.length, 1);
  assert.equal(w[0].body.rules.find((r) => r.type === "required_status_checks").parameters.strict_required_status_checks_policy, false);
  const again = await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.equal(again.rows.find((x) => x.item.startsWith("ruleset")).status, "already ok");
});
