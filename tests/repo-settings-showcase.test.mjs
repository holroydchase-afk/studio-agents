// RSA-32..RSA-38 (docs/product/SPEC-REPO-SETTINGS.md, Dec 15 showcase repos): homepage, private vulnerability reporting,
// and the pull_request and required_status_checks ruleset rules. Offline, fake GitHub. Written first, red until the tool supports them.
// Run: node --test tests/repo-settings-showcase.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseConfig, convergedState, fakeGitHub, runTool } from "./fixtures/repo-settings-kit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(join(root, "tools", "apply-repo-settings.mjs")).href);
const showcase = (over = {}) => {
  const c = baseConfig(["alpha"]);
  Object.assign(c.repos[0], over);
  return c;
};
const PR_RULE = { type: "pull_request", parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false } };

test("RSA-32 edit.homepage validates as a string; a non-string is rejected with the key path", () => {
  assert.equal(mod.validateConfig(showcase({ edit: { ...baseConfig(["alpha"]).repos[0].edit, homepage: "https://example.org/x/" } })).ok, true);
  const r = mod.validateConfig(showcase({ edit: { homepage: 5 } }));
  assert.equal(r.ok, false);
  assert.match(r.errors.join("\n"), /repos\[0\]\.edit\.homepage/);
});

test("RSA-32 a differing homepage sends one PATCH holding only homepage; converged says already ok", async () => {
  const c = showcase({ edit: { ...baseConfig(["alpha"]).repos[0].edit, homepage: "https://example.org/x/" } });
  const st = convergedState("alpha"); st.repo.homepage = "https://old.example/";
  const gh = fakeGitHub({ alpha: st });
  const r = await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  const w = gh.writes();
  assert.equal(w.length, 1);
  assert.deepEqual(w[0].body, { homepage: "https://example.org/x/" });
  assert.equal(r.code, 0);
  const again = await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.ok(again.rows.every((x) => x.status === "already ok"));
});

test("RSA-33 private_vulnerability_reporting accepts only true (this tool never turns protection off)", () => {
  assert.equal(mod.validateConfig(showcase({ private_vulnerability_reporting: true })).ok, true);
  const r = mod.validateConfig(showcase({ private_vulnerability_reporting: false }));
  assert.equal(r.ok, false);
  assert.match(r.errors.join("\n"), /private_vulnerability_reporting/);
});

test("RSA-33 private vulnerability reporting off: dry run says would change with 0 writes; --apply sends exactly one PUT; rerun is already ok", async () => {
  const c = showcase({ private_vulnerability_reporting: true });
  const st = convergedState("alpha");
  const gh = fakeGitHub({ alpha: st });
  const dry = await runTool(mod, { config: c, fetch: gh.fetch });
  assert.equal(gh.writes().length, 0);
  assert.equal(dry.rows.find((x) => x.item === "private_vulnerability_reporting").status, "would change");
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  const w = gh.writes();
  assert.equal(w.length, 1);
  assert.equal(w[0].method, "PUT");
  assert.match(w[0].path, /\/repos\/holroydchase-afk\/alpha\/private-vulnerability-reporting$/);
  const again = await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.ok(again.rows.every((x) => x.status === "already ok"));
});

test("RSA-34 ruleset rules may now include pull_request and required_status_checks; update and unknown rules are still rejected", () => {
  const ok = showcase({ ruleset: { name: "protect-default", rules: ["deletion", "non_fast_forward", "pull_request", "required_status_checks"], required_checks: ["test"] } });
  assert.deepEqual(mod.validateConfig(ok).errors, []);
  const bad = mod.validateConfig(showcase({ ruleset: { name: "protect-default", rules: ["deletion", "update"] } }));
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join("\n"), /only deletion, non_fast_forward, pull_request and required_status_checks/);
});

test("RSA-34 required_status_checks needs a non-empty required_checks list of names, and required_checks without that rule is rejected", () => {
  const none = mod.validateConfig(showcase({ ruleset: { name: "p", rules: ["required_status_checks"] } }));
  assert.equal(none.ok, false);
  assert.match(none.errors.join("\n"), /required_checks/);
  const stray = mod.validateConfig(showcase({ ruleset: { name: "p", rules: ["deletion"], required_checks: ["test"] } }));
  assert.equal(stray.ok, false);
  assert.match(stray.errors.join("\n"), /required_checks/);
});

test("RSA-35 a new ruleset POSTs pull_request with 0 required approvals (so a solo maintainer is never locked out) and the named checks", async () => {
  const c = showcase({ ruleset: { name: "protect-default", rules: ["deletion", "non_fast_forward", "pull_request", "required_status_checks"], required_checks: ["test", "browser"] } });
  const st = convergedState("alpha"); st.rulesets = [];
  const gh = fakeGitHub({ alpha: st });
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  const post = gh.writes().find((x) => x.method === "POST" && x.path.endsWith("/rulesets"));
  assert.ok(post, "a ruleset was created");
  const rules = post.body.rules;
  assert.deepEqual(rules.find((r) => r.type === "pull_request"), PR_RULE);
  const rsc = rules.find((r) => r.type === "required_status_checks");
  assert.deepEqual(rsc.parameters.required_status_checks.map((x) => x.context).sort(), ["browser", "test"]);
  assert.equal(rsc.parameters.strict_required_status_checks_policy, false);
  assert.deepEqual(rules.filter((r) => r.type === "deletion" || r.type === "non_fast_forward").map((r) => Object.keys(r)), [["type"], ["type"]]);
});

test("RSA-36 an existing ruleset with the same rules and checks is already ok (0 writes); a changed check list is one PUT that keeps bypass actors", async () => {
  const c = showcase({ ruleset: { name: "protect-default", rules: ["pull_request", "required_status_checks"], required_checks: ["test"] } });
  const st = convergedState("alpha");
  st.rulesets = [{ id: 11, name: "protect-default", target: "branch", enforcement: "active", rules: ["pull_request", "required_status_checks"], raw: [PR_RULE, { type: "required_status_checks", parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: "test" }] } }] }];
  const gh = fakeGitHub({ alpha: st });
  const same = await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.equal(gh.writes().length, 0);
  assert.ok(same.rows.find((x) => x.item.startsWith("ruleset")).status === "already ok");
  c.repos[0].ruleset.required_checks = ["test", "browser"];
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  const w = gh.writes();
  assert.equal(w.length, 1);
  assert.equal(w[0].method, "PUT");
  assert.deepEqual(w[0].body.rules.find((r) => r.type === "required_status_checks").parameters.required_status_checks.map((x) => x.context).sort(), ["browser", "test"]);
});

test("RSA-37 the old safety limits still hold: still 0 DELETE and no write to visibility, name, collaborators or secrets", async () => {
  const c = showcase({ private_vulnerability_reporting: true, edit: { ...baseConfig(["alpha"]).repos[0].edit, homepage: "https://example.org/" }, ruleset: { name: "p", rules: ["pull_request", "required_status_checks"], required_checks: ["test"] } });
  const st = convergedState("alpha"); st.rulesets = [];
  const gh = fakeGitHub({ alpha: st });
  await runTool(mod, { config: c, argv: ["--apply"], fetch: gh.fetch });
  assert.equal(gh.calls.filter((x) => x.method === "DELETE").length, 0);
  for (const x of gh.calls) for (const bad of ["collaborators", "secrets", "transfer", "branches", "actions"]) assert.ok(!x.path.includes(bad), x.path);
  for (const x of gh.calls.filter((y) => y.method === "PATCH")) for (const k of Object.keys(x.body)) assert.ok(!/^(private|visibility|archived|name)$/.test(k), k);
});
