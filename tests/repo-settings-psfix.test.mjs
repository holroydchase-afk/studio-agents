// Privacy and security review fixes PS-R1, PS-R3, PS-R5, PS-R6, PS-R8 (docs/reviews/2026-12-04-privacy-security-repo-settings.md).
// Offline, fake fetch, throwaway key. Written first; red until the fixes land.
// Run: node --test tests/repo-settings-psfix.test.mjs
// PINNED (spec leaves open):
//   PS-R3 setup.js: no element (textContent, value, innerHTML, attributes) ever holds the pem; click on #copy writes the pem
//         to navigator.clipboard once, sets #status to a message containing "copied", then drops the pem (a second click copies nothing).
//   PS-R6 run() writes `::add-mask::<value>` lines through its `err` (stderr, not `out`: stdout is posted to a public issue) when env.GITHUB_ACTIONS is set (changed by PS-R6b, tests/repo-settings-maskleak.test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseConfig, repoEntry, convergedState, fakeGitHub, runTool, makeKey, pemOf, fakeToken } from "./fixtures/repo-settings-kit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(join(root, "tools", "apply-repo-settings.mjs")).href);
const cfgWith = (name, extra) => ({ apply_enabled: true, repos: [repoEntry(name, extra)] });

// ---- PS-R1
test("PS-R1 control: security_and_analysis enabled is accepted", () => {
  assert.deepEqual(mod.validateConfig(cfgWith("alpha")).errors, []);
});
for (const k of ["secret_scanning", "secret_scanning_push_protection"]) {
  test(`PS-R1 ${k}: "disabled" is rejected by validateConfig, naming the key`, () => {
    const r = mod.validateConfig(cfgWith("alpha", { security_and_analysis: { [k]: "disabled" } }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.includes(k)), r.errors.join("; "));
  });
}
test("PS-R1 a config with security_and_analysis disabled sends 0 calls and exits 1", async () => {
  const gh = fakeGitHub({ alpha: convergedState("alpha") });
  const r = await runTool(mod, { config: cfgWith("alpha", { security_and_analysis: { secret_scanning: "disabled" } }), argv: ["--apply"], fetch: gh.fetch });
  assert.equal(r.code, 1);
  assert.equal(gh.calls.length, 0);
});

// ---- PS-R3
const pemText = pemOf(makeKey());
const body = pemText.split("\n")[1];
function stub() {
  const els = {}, attrs = [], writes = [], logs = [];
  const mk = (id) => ({ id, textContent: "", value: "", hidden: false, innerHTML: "", listeners: {}, style: {},
    addEventListener(t, f) { this.listeners[t] = f; }, setAttribute(k, v) { attrs.push([id, k, String(v)]); }, select() {} });
  const document = { getElementById: (id) => (els[id] ??= mk(id)), addEventListener() {}, querySelector: () => null };
  const fetch = async () => new Response(JSON.stringify({ id: 12345, slug: "x", pem: pemText }), { status: 201 });
  const store = (init) => ({ getItem: (k) => init[k] ?? null, setItem() {}, removeItem() {} });
  const c = (n) => (...a) => logs.push([n, ...a].map(String).join(" "));
  const navigator = { clipboard: { writeText: async (t) => { writes.push(String(t)); } } };
  return { els, attrs, writes, logs, env: { document, location: { search: "?code=abc&state=zzz", href: "http://localhost:8080/setup.html?code=abc&state=zzz", origin: "http://localhost:8080", pathname: "/setup.html" }, fetch, localStorage: store({}), sessionStorage: store({ "app-manifest-state": "zzz" }), console: { log: c("log"), info: c("info"), warn: c("warn"), error: c("error"), debug: c("debug") }, navigator } };
}
const holders = (s) => [
  ...Object.entries(s.els).flatMap(([id, el]) => ["textContent", "value", "innerHTML"].filter((k) => String(el[k]).includes(body)).map((k) => `${id}.${k}`)),
  ...s.attrs.filter(([, , v]) => v.includes(body)).map(([id, k]) => `${id}[${k}]`),
];
const load = async () => (await import(pathToFileURL(join(root, "docs", "github-app", "setup.js")).href)).init;
const clickCopy = async (s) => { const el = s.els.copy; const f = el.listeners.click ?? el.onclick; assert.equal(typeof f, "function", "#copy must have a click handler"); await f({ type: "click" }); };

test("PS-R3 after the conversion no element holds the pem, and the App ID is shown", async () => {
  const s = stub();
  await (await load())(s.env);
  assert.match(s.els["app-id"].textContent, /12345/);
  assert.deepEqual(holders(s), []);
});
test("PS-R3 clicking Copy writes the pem to the clipboard once, says copied, and still renders no pem", async () => {
  const s = stub();
  await (await load())(s.env);
  await clickCopy(s);
  assert.deepEqual(s.writes, [pemText]);
  assert.match(s.els.status.textContent, /copied/i);
  assert.deepEqual(holders(s), []);
  assert.ok(!s.logs.some((l) => l.includes(body)));
});
test("PS-R3 the key is cleared on copy: a second click copies nothing of the pem", async () => {
  const s = stub();
  await (await load())(s.env);
  await clickCopy(s);
  await clickCopy(s);
  assert.ok(s.writes.slice(1).every((w) => !w.includes(body)), "second click must not re-copy the key");
  assert.deepEqual(holders(s), []);
});
test("PS-R3 a clipboard failure never falls back to showing the key", async () => {
  const s = stub();
  s.env.navigator.clipboard.writeText = async () => { throw new Error("denied"); };
  await (await load())(s.env);
  await clickCopy(s);
  assert.deepEqual(holders(s), []);
});

// ---- PS-R5
for (const bad of [".", "..", "..."]) {
  test(`PS-R5 repo name "${bad}" is rejected by validateConfig`, () => {
    const r = mod.validateConfig(cfgWith("alpha", { repo: bad }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => /repo/.test(e)), r.errors.join("; "));
  });
}
test("PS-R5 control: a normal dotted name like .github is accepted", () => {
  assert.deepEqual(mod.validateConfig(cfgWith("alpha", { repo: ".github" })).errors, []);
});
for (const bad of ["11/../../collaborators", 1.5, -3, 0, "abc"]) {
  test(`PS-R5 a ruleset id of ${JSON.stringify(bad)} from GitHub never reaches a request path`, async () => {
    const st = convergedState("alpha");
    st.rulesets = [{ id: 11, name: "protect-default", target: "branch", enforcement: "active", rules: ["deletion"] }];
    const gh = fakeGitHub({ alpha: st });
    const fetch = async (url, init = {}) => {
      const u = new URL(url);
      if ((init.method ?? "GET") === "GET" && u.pathname.endsWith("/rulesets")) return new Response(JSON.stringify([{ id: bad, name: "protect-default" }]), { status: 200 });
      return gh.fetch(url, init);
    };
    await runTool(mod, { config: baseConfig(["alpha"]), argv: ["--apply"], fetch });
    for (const c of gh.calls) {
      assert.ok(!c.url.includes(".."), `raw url ${c.url}`);
      if (c.url.includes("/rulesets/")) assert.match(c.url, /\/rulesets\/[1-9]\d*(\?.*)?$/, c.url);
    }
  });
}

// ---- PS-R6
const mintFetch = (gh, seen) => async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith("/installation")) { seen.jwt = String(init.headers?.Authorization ?? "").replace(/^Bearer /, ""); return new Response(JSON.stringify({ id: 77 }), { status: 200 }); }
  if (u.endsWith("/app/installations/77/access_tokens")) return new Response(JSON.stringify({ token: fakeToken() }), { status: 201 });
  return gh.fetch(url, init);
};
const mintEnv = (extra = {}) => ({ APP_ID: "12345", APP_PRIVATE_KEY: pemOf(makeKey()), ...extra });
test("PS-R6 under GITHUB_ACTIONS the installation token and the App JWT are each masked with ::add-mask:: before the table", async () => {
  const gh = fakeGitHub({ alpha: convergedState("alpha") });
  const seen = {};
  const r = await runTool(mod, { config: baseConfig(["alpha"]), argv: [], env: mintEnv({ GITHUB_ACTIONS: "true" }), fetch: mintFetch(gh, seen) });
  // PS-R6b: masks moved from stdout (posted to a public issue) to the err channel (stderr).
  const lines = r.stderr.split("\n");
  const mask = (v) => lines.findIndex((l) => l === `::add-mask::${v}`);
  assert.match(seen.jwt, /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.ok(mask(fakeToken()) >= 0, "installation token not masked");
  assert.ok(mask(seen.jwt) >= 0, "App JWT not masked");
  assert.ok(r.stdout.split("\n").some((l) => l.startsWith("| repo")), "table still on stdout");
});
test("PS-R6 outside GITHUB_ACTIONS no ::add-mask:: line is printed", async () => {
  const gh = fakeGitHub({ alpha: convergedState("alpha") });
  const r = await runTool(mod, { config: baseConfig(["alpha"]), argv: [], env: mintEnv(), fetch: mintFetch(gh, {}) });
  assert.ok(!r.stdout.includes("::add-mask::"));
});
test("PS-R6 redact() hides an App JWT shape (three base64url parts starting eyJ)", () => {
  const jwt = ["eyJhbGciOiJSUzI1NiJ9", "eyJpYXQiOjE3NjQ4NDAwMDB9", "c2lnbmF0dXJlLXBhcnQtMTIzNDU2"].join(".");
  const out = mod.redact(`oops ${jwt} end`);
  assert.ok(!out.includes(jwt) && out.includes("[redacted]"), out);
});
test("PS-R6 an uncaught exception carrying a token or JWT is redacted on stderr and stdout, exit code non-zero", () => {
  const dir = mkdtempSync(join(tmpdir(), "psr6-"));
  const tok = fakeToken();
  const jwt = ["eyJhbGciOiJSUzI1NiJ9", "eyJpYXQiOjE3NjQ4NDAwMDB9", "c2lnbmF0dXJlLXBhcnQtMTIzNDU2"].join(".");
  // Preload: the first console.log throws, which escapes run() into the CLI's top level.
  const pre = join(dir, "pre.mjs");
  writeFileSync(pre, `let n = 0; const o = console.log; console.log = (...a) => { if (n++ === 0) throw new Error("boom " + process.env.PS_TOK + " " + process.env.PS_JWT); return o(...a); };\n`);
  const r = spawnSync(process.execPath, ["--import", pathToFileURL(pre).href, join(root, "tools", "apply-repo-settings.mjs"), "--offline"], { encoding: "utf8", env: { ...process.env, PS_TOK: tok, PS_JWT: jwt, GH_TOKEN: tok } });
  const all = r.stdout + r.stderr;
  assert.ok(!all.includes(tok), "token leaked");
  assert.ok(!all.includes(jwt), "JWT leaked");
  assert.ok(all.includes("[redacted]"), "expected a redacted error message, got: " + all.slice(0, 300));
  assert.notEqual(r.status, 0);
});

// ---- PS-R8
for (const name of ["repo-settings", "Repo-Settings"]) {
  test(`PS-R8 an environments entry named ${name} is rejected (the gate must not manage itself)`, () => {
    const r = mod.validateConfig(cfgWith("alpha", { environments: [{ name, deployment_branches: ["main"] }] }));
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => /environments/.test(e) && /repo-settings/i.test(e)), r.errors.join("; "));
  });
}
test("PS-R8 control: github-pages environment is still accepted", () => {
  assert.deepEqual(mod.validateConfig(cfgWith("alpha", { environments: [{ name: "github-pages", deployment_branches: ["main"] }] })).errors, []);
});
