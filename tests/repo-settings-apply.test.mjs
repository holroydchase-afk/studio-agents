// RSA-9..RSA-11 and RSA-13..RSA-17 (docs/product/SPEC-REPO-SETTINGS.md): the executor against a stateful FAKE GitHub.
// Offline; red until tools/apply-repo-settings.mjs exists. The fake mirrors endpoint shapes, not real GitHub (RSA-28 proves that).
// Run: node --test tests/repo-settings-apply.test.mjs
//
// PINNED REQUESTS (spec names none): repo edit PATCH /repos/o/r (only differing fields; merge_commit_only -> allow_merge_commit true,
//   allow_squash_merge false, allow_rebase_merge false); topics PUT /topics {names}; PUT /vulnerability-alerts; PUT /automated-security-fixes;
//   security_and_analysis PATCH /repos/o/r {security_and_analysis:{secret_scanning:{status}}}; Pages GET /pages, POST or PUT {build_type};
//   environment GET /environments/N, PUT {wait_timer, reviewers:[{type,id}], deployment_branch_policy:{protected_branches:false,custom_branch_policies:true}},
//   then POST /environments/N/deployment-branch-policies {name:"main",type:"branch"}; rulesets GET /rulesets?per_page=30&page=N (Link rel next),
//   GET /rulesets/ID, PUT /rulesets/ID or POST /rulesets with {name,target:"branch",enforcement:"active",conditions,rules:[{type}]}.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseConfig, convergedState, driftedState, fakeGitHub, runTool, isWrite, fakeToken, fakePat, makeKey, pemOf, OWNER } from "./fixtures/repo-settings-kit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(join(root, "tools", "apply-repo-settings.mjs")).href).catch((e) => ({ __missing: e.message }));
const need = () => {
  assert.equal(typeof mod.run, "function", `tools/apply-repo-settings.mjs must export run() (${mod.__missing ?? "not exported yet"})`);
  return mod;
};
const APPLY = ["--apply"];

test("RSA-9 converged state: --apply twice says already ok every row and records 0 writes both times", async () => {
  const m = need();
  const gh = fakeGitHub({ alpha: convergedState("alpha") });
  for (let i = 0; i < 2; i++) {
    const r = await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, fetch: gh.fetch });
    assert.ok(r.rows.length >= 7);
    assert.ok(r.rows.every((x) => x.status === "already ok"), JSON.stringify(r.rows.filter((x) => x.status !== "already ok")));
    assert.equal(r.code, 0);
  }
  assert.equal(gh.writes().length, 0);
});
test("RSA-9 only the description differs: exactly 1 PATCH, its body holds only description", async () => {
  const m = need();
  const st = convergedState("alpha"); st.repo.description = "old words";
  const gh = fakeGitHub({ alpha: st });
  const r = await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, fetch: gh.fetch });
  const w = gh.writes();
  assert.equal(w.length, 1);
  assert.equal(w[0].method, "PATCH");
  assert.deepEqual(w[0].body, { description: "desc alpha" });
  assert.equal(r.rows.find((x) => x.item === "edit").status, "changed");
  assert.equal(st.repo.description, "desc alpha");
});

const walk = (v, f) => { if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { f(k); walk(x, f); } };
test("RSA-10 everything differs: 0 DELETE, 0 forbidden paths, 0 PATCH bodies touching private, visibility, archived or name", async () => {
  const m = need();
  const gh = fakeGitHub({ alpha: driftedState() });
  const r = await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, fetch: gh.fetch });
  assert.equal(r.code, 0);
  assert.ok(gh.writes().length >= 7, "every item wrote");
  assert.equal(gh.calls.filter((c) => c.method === "DELETE").length, 0);
  for (const c of gh.calls) for (const bad of ["collaborators", "secrets", "transfer", "branches", "actions"]) assert.ok(!c.path.includes(bad), `${c.method} ${c.path} must not contain ${bad}`);
  for (const c of gh.calls.filter((x) => x.method === "PATCH")) walk(c.body, (k) => assert.ok(!/^(private|visibility|archived|name)$/.test(k), `PATCH body key ${k}`));
});

test('RSA-11 expect_visibility public but the repo is private: "visibility mismatch", 0 writes there, others still run, exit 1', async () => {
  const m = need();
  const priv = driftedState(); priv.repo.private = true;
  const gh = fakeGitHub({ alpha: priv, beta: driftedState() });
  const r = await runTool(m, { config: baseConfig(["alpha", "beta"]), argv: APPLY, fetch: gh.fetch });
  assert.ok(r.rows.some((x) => x.repo === `${OWNER}/alpha` && x.status === "visibility mismatch"));
  assert.equal(gh.writes().filter((c) => c.path.includes("/alpha")).length, 0);
  assert.ok(gh.writes().filter((c) => c.path.includes("/beta")).length > 0, "beta still applied");
  assert.equal(r.code, 1);
});

test("RSA-13 repo 2 403 on PATCH, repo 3 404 on GET: repo 1 applied, an error row each, exit 1", async () => {
  const m = need();
  const gh = fakeGitHub({ a1: driftedState(), a2: driftedState(), a3: "missing" }, { fail: [{ method: "PATCH", re: /\/a2$/, status: 403, message: "Forbidden" }] });
  const r = await runTool(m, { config: baseConfig(["a1", "a2", "a3"]), argv: APPLY, fetch: gh.fetch });
  assert.equal(gh.states.a1.repo.description, "desc a1", "repo 1 applied");
  const errs = r.rows.filter((x) => x.status.startsWith("error"));
  assert.ok(errs.some((x) => x.repo === `${OWNER}/a2`));
  assert.ok(errs.some((x) => x.repo === `${OWNER}/a3`));
  assert.ok(r.rows.filter((x) => x.repo === `${OWNER}/a1`).every((x) => !x.status.startsWith("error")));
  assert.equal(r.code, 1);
});

const pagesCfg = (bt) => baseConfig(["alpha"], {}).repos.map((e) => { e.pages = { build_type: bt }; return e; });
test("RSA-14 Pages: GET 404 sends one POST build_type workflow", async () => {
  const m = need();
  const st = convergedState("alpha"); st.pages = null;
  const gh = fakeGitHub({ alpha: st });
  await runTool(m, { config: { apply_enabled: true, repos: pagesCfg("workflow") }, argv: APPLY, fetch: gh.fetch });
  const w = gh.writes().filter((c) => c.path.endsWith("/pages"));
  assert.equal(w.length, 1);
  assert.equal(w[0].method, "POST");
  assert.equal(w[0].body.build_type, "workflow");
});
test("RSA-14 Pages: configured legacy with another type live sends one PUT; already workflow sends 0 writes", async () => {
  const m = need();
  const st = convergedState("alpha"); st.pages = { build_type: "workflow" };
  const gh = fakeGitHub({ alpha: st });
  await runTool(m, { config: { apply_enabled: true, repos: pagesCfg("legacy") }, argv: APPLY, fetch: gh.fetch });
  const w = gh.writes().filter((c) => c.path.endsWith("/pages"));
  assert.equal(w.length, 1);
  assert.equal(w[0].method, "PUT");
  assert.equal(w[0].body.build_type, "legacy");
  const st2 = convergedState("alpha");
  const gh2 = fakeGitHub({ alpha: st2 });
  await runTool(m, { config: { apply_enabled: true, repos: pagesCfg("workflow") }, argv: APPLY, fetch: gh2.fetch });
  assert.equal(gh2.writes().filter((c) => c.path.endsWith("/pages")).length, 0);
});

test("RSA-15 environment with 1 reviewer and wait_timer 5: adding main keeps both in the PUT, adds the branch policy once, rerun writes nothing", async () => {
  const m = need();
  const st = convergedState("alpha");
  st.environments["github-pages"] = { wait_timer: 5, reviewers: [{ type: "User", id: 42 }], custom: false, branches: [] };
  const gh = fakeGitHub({ alpha: st });
  const r = await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, fetch: gh.fetch });
  assert.equal(r.code, 0);
  const put = gh.writes().find((c) => c.method === "PUT" && c.path.endsWith("/environments/github-pages"));
  assert.ok(put, "environment PUT sent");
  assert.equal(put.body.wait_timer, 5);
  assert.ok(put.body.reviewers.some((x) => x.type === "User" && x.id === 42), "reviewer preserved");
  assert.equal(put.body.deployment_branch_policy.custom_branch_policies, true);
  assert.equal(gh.writes().filter((c) => c.method === "POST" && c.path.endsWith("/deployment-branch-policies")).length, 1);
  assert.deepEqual(st.environments["github-pages"].branches, ["main"]);
  const before = gh.writes().length;
  await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, fetch: gh.fetch });
  assert.equal(gh.writes().length, before, "second run sends 0 writes");
  assert.equal(st.environments["github-pages"].wait_timer, 5);
});
test("RSA-15 a missing environment is created (PUT) and gets the main branch policy", async () => {
  const m = need();
  const st = convergedState("alpha"); st.environments = {};
  const gh = fakeGitHub({ alpha: st });
  await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, fetch: gh.fetch });
  assert.ok(gh.writes().some((c) => c.method === "PUT" && c.path.endsWith("/environments/github-pages")));
  assert.deepEqual(st.environments["github-pages"].branches, ["main"]);
});

const rs = (id, name, rules = ["deletion", "non_fast_forward"]) => ({ id, name, target: "branch", enforcement: "active", rules });
test("RSA-16 31 rulesets over 2 pages, protect-default on page 2 and equal: 0 writes, page 2 was fetched", async () => {
  const m = need();
  const st = convergedState("alpha");
  st.rulesets = [...Array.from({ length: 30 }, (_, i) => rs(100 + i, `other-${i}`, ["deletion"])), rs(11, "protect-default")];
  const gh = fakeGitHub({ alpha: st });
  const r = await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, fetch: gh.fetch });
  assert.equal(gh.writes().length, 0);
  assert.ok(gh.calls.some((c) => /page=2/.test(c.query)), "followed Link rel next");
  assert.equal(r.rows.find((x) => x.item === "ruleset:protect-default").status, "already ok");
});
test("RSA-16 same name with an extra update rule: 1 PUT with only the two rules; other rulesets untouched", async () => {
  const m = need();
  const st = convergedState("alpha");
  st.rulesets = [rs(7, "keep-me", ["update"]), rs(11, "protect-default", ["deletion", "non_fast_forward", "update"])];
  const gh = fakeGitHub({ alpha: st });
  await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, fetch: gh.fetch });
  const w = gh.writes();
  assert.equal(w.length, 1);
  assert.equal(w[0].method, "PUT");
  assert.ok(w[0].path.endsWith("/rulesets/11"));
  assert.deepEqual(w[0].body.rules.map((x) => x.type).sort(), ["deletion", "non_fast_forward"]);
  assert.equal(gh.calls.filter((c) => c.path.endsWith("/rulesets/7") && isWrite(c)).length, 0);
});
test("RSA-16 ruleset absent: 1 POST", async () => {
  const m = need();
  const st = convergedState("alpha"); st.rulesets = [rs(7, "keep-me", ["update"])];
  const gh = fakeGitHub({ alpha: st });
  await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, fetch: gh.fetch });
  const w = gh.writes();
  assert.equal(w.length, 1);
  assert.equal(w[0].method, "POST");
  assert.ok(w[0].path.endsWith("/rulesets"));
  assert.equal(w[0].body.name, "protect-default");
  assert.deepEqual(w[0].body.rules.map((x) => x.type).sort(), ["deletion", "non_fast_forward"]);
});

const shapes = () => [
  ["ghs_ token", fakeToken()],
  ["github_pat_ token", fakePat()],
  ["PEM block", ["-----BEGIN ", "PRIVATE KEY-----\nMIIEvQIBADANBgkq\n-----END ", "PRIVATE KEY-----"].join("")],
];
for (const [label, secret] of shapes()) {
  test(`RSA-17 an error containing a ${label} never reaches stdout, stderr or the table; shows [redacted]`, async () => {
    const m = need();
    const gh = fakeGitHub({ alpha: driftedState() }, { throwOn: (c) => (c.method === "GET" ? new Error(`boom ${secret} end`) : undefined) });
    const r = await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, env: { GH_TOKEN: fakeToken() }, fetch: gh.fetch });
    const all = [r.stdout, r.stderr, r.text, JSON.stringify(r.rows)].join("\n");
    const needle = secret.includes("BEGIN") ? "MIIEvQIBADANBgkq" : secret;
    assert.ok(!all.includes(needle), "secret leaked");
    assert.ok(all.includes("[redacted]"));
    assert.equal(r.code, 1);
  });
}
test("RSA-17 a 401 on token mint: 0 writes, the message names APP_ID or APP_PRIVATE_KEY, never their values", async () => {
  const m = need();
  const pem = pemOf(makeKey());
  const gh = fakeGitHub({ alpha: driftedState() }, { fail: [{ method: "GET", re: /\/installation$/, status: 401, message: "Bad credentials" }] });
  const r = await runTool(m, { config: baseConfig(["alpha"]), argv: APPLY, env: { APP_ID: "12345", APP_PRIVATE_KEY: pem }, fetch: gh.fetch });
  assert.equal(gh.writes().length, 0);
  assert.notEqual(r.code, 0);
  const all = [r.stdout, r.stderr, r.text].join("\n");
  assert.match(all, /APP_ID|APP_PRIVATE_KEY/);
  assert.ok(!all.includes(pem.split("\n")[1]), "key body must not appear");
  assert.ok(!all.includes("12345") || /APP_ID/.test(all));
});
