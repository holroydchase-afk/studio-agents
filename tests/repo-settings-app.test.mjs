// RSA-21..RSA-24 and RSA-26 (docs/product/SPEC-REPO-SETTINGS.md): the GitHub App manifest, the localhost setup page, the workflow.
// Offline. Plain text and regex for YAML and HTML (no parser dependency). Red until the files exist.
// Run: node --test tests/repo-settings-app.test.mjs
//
// PINNED (spec leaves open):
//   docs/github-app/setup.js is an ES module exporting init({ document, location, fetch, localStorage, sessionStorage, console }) -> Promise.
//     Elements by id: "status" (textContent), "app-id" (textContent), "pem" (textarea .value), "copy" (button).
//     The state saved before the redirect is sessionStorage key "app-manifest-state". The conversion call is
//     POST https://api.github.com/app-manifests/<code>/conversions. location.search carries ?code=..&state=..
//   Workflow job ids: "plan" (pull_request, --offline, no secrets) and "apply" (main only, environment repo-settings).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeKey, pemOf } from "./fixtures/repo-settings-kit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const rd = (p) => { const f = join(root, p); assert.ok(existsSync(f), `${p} must exist (not written yet)`); return readFileSync(f, "utf8"); };

test("RSA-21 manifest: parses, private, no events, no hook, permissions exactly administration/pages/environments write + contents/metadata read", () => {
  const m = JSON.parse(rd("docs/github-app/manifest.json"));
  assert.equal(m.public, false);
  assert.deepEqual(m.default_events ?? [], []);
  assert.ok(!m.hook_attributes || m.hook_attributes.active !== true, "no active hook");
  assert.deepEqual(m.default_permissions, { administration: "write", pages: "write", environments: "write", contents: "read", metadata: "read" });
  for (const k of ["secrets", "actions", "workflows"]) assert.ok(!(k in m.default_permissions), k);
});

// ---- setup.js with a stub document
const pemText = pemOf(makeKey());
async function load() {
  const f = join(root, "docs", "github-app", "setup.js");
  assert.ok(existsSync(f), "docs/github-app/setup.js must exist (not written yet)");
  const mod = await import(pathToFileURL(f).href);
  assert.equal(typeof mod.init, "function", "setup.js must export init()");
  return mod;
}
function stub({ search, saved, reply }) {
  const els = {};
  const document = { getElementById: (id) => (els[id] ??= { id, textContent: "", value: "", hidden: false, disabled: false, innerHTML: "", addEventListener() {}, setAttribute() {}, style: {} }), addEventListener() {}, querySelector: () => null };
  const sets = [], logs = [], fetches = [];
  const store = (init) => ({ getItem: (k) => init?.[k] ?? null, setItem: (k, v) => sets.push([k, String(v)]), removeItem() {} });
  const fetch = async (url, init = {}) => { fetches.push({ url: String(url), method: (init.method ?? "GET").toUpperCase() }); return reply ? reply() : new Response("{}", { status: 404 }); };
  const mk = (n) => (...a) => logs.push([n, ...a].map(String).join(" "));
  const console = { log: mk("log"), info: mk("info"), warn: mk("warn"), error: mk("error"), debug: mk("debug") };
  return { env: { document, location: { search, href: `http://localhost:8080/setup.html${search}`, origin: "http://localhost:8080" }, fetch, localStorage: store(), sessionStorage: store(saved === undefined ? {} : { "app-manifest-state": saved }), console }, els, sets, logs, fetches };
}
const status = (s) => (s.els.status?.textContent ?? "");

for (const [label, saved] of [["a state that differs", "other"], ["no saved state", undefined]]) {
  test(`RSA-22 redirect with code abc and ${label}: 0 fetch calls and the page says the state does not match`, async () => {
    const { init } = await load();
    const s = stub({ search: "?code=abc&state=zzz", saved });
    await init(s.env);
    assert.equal(s.fetches.length, 0);
    assert.match(status(s), /state does not match/i);
  });
}
test("RSA-22 redirect with code abc and no state in the URL: 0 fetch calls", async () => {
  const { init } = await load();
  const s = stub({ search: "?code=abc", saved: "zzz" });
  await init(s.env);
  assert.equal(s.fetches.length, 0);
});
test("RSA-22 matching state: exactly 1 POST to /app-manifests/abc/conversions", async () => {
  const { init } = await load();
  const s = stub({ search: "?code=abc&state=zzz", saved: "zzz", reply: () => new Response(JSON.stringify({ id: 12345, pem: pemText }), { status: 201 }) });
  await init(s.env);
  assert.deepEqual(s.fetches, [{ url: "https://api.github.com/app-manifests/abc/conversions", method: "POST" }]);
});

// Changed by PS-R3 (privacy review Dec 4): the pem is no longer shown in a textarea; it is held in a closure and copied by the button.
// The new behaviour is pinned in tests/repo-settings-psfix.test.mjs.
test("RSA-23 a conversion reply shows the App ID and never renders the pem anywhere (PS-R3), never in storage or console, only api.github.com contacted", async () => {
  const { init } = await load();
  const s = stub({ search: "?code=abc&state=zzz", saved: "zzz", reply: () => new Response(JSON.stringify({ id: 12345, slug: "x", pem: pemText }), { status: 201 }) });
  await init(s.env);
  assert.match(s.els["app-id"].textContent, /12345/);
  assert.ok(s.els.copy, "a Copy button exists");
  const body = pemText.split("\n")[1];
  for (const [id, el] of Object.entries(s.els)) for (const k of ["textContent", "value", "innerHTML"]) assert.ok(!String(el[k]).includes(body), `${id}.${k} must not hold the pem`);
  assert.ok(!s.sets.some(([, v]) => v.includes(body)), "storage must not hold the pem");
  assert.ok(!s.logs.some((l) => l.includes(body)), "console must not hold the pem");
  for (const f of s.fetches) assert.equal(new URL(f.url).host, "api.github.com");
});
test("RSA-23 a 404 conversion says the code was used or expired", async () => {
  const { init } = await load();
  const s = stub({ search: "?code=abc&state=zzz", saved: "zzz", reply: () => new Response(JSON.stringify({ message: "Not Found" }), { status: 404 }) });
  await init(s.env);
  assert.match(status(s), /used or expired/i);
});
test("RSA-23 setup.html: no external script or style source, connect-src limited to api.github.com, loads setup.js, has no pem textarea (PS-R3) and a Copy button", () => {
  const h = rd("docs/github-app/setup.html");
  assert.ok(!/<script[^>]+src=["']?(https?:)?\/\//i.test(h), "no external script");
  assert.ok(!/<link[^>]+href=["']?(https?:)?\/\//i.test(h), "no external style");
  assert.ok(!/@import\s+url\(\s*["']?https?:/i.test(h));
  const m = h.match(/connect-src\s+([^;"']+)/);
  assert.ok(m, "a connect-src directive");
  assert.equal(m[1].trim(), "https://api.github.com");
  assert.match(h, /src=["']setup\.js["']/);
  assert.ok(!/<textarea/i.test(h), "PS-R3: no textarea that could render the key");
  assert.match(h, /id=["']copy["']/);
  assert.match(h, /never committed|not committed|never commit/i, "says on screen the key is never committed");
});

// ---- workflow (text checks)
const yml = () => rd(".github/workflows/repo-settings.yml");
const strip = (t) => t.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
function job(text, id) {
  const lines = strip(text).split("\n");
  const start = lines.findIndex((l) => new RegExp(`^  ${id}:\\s*$`).test(l));
  assert.ok(start >= 0, `workflow has a job "${id}"`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (/^ {2}[\w-]+:\s*$/.test(lines[i])) { end = i; break; }
  return lines.slice(start, end).join("\n");
}
test("RSA-24 the plan job (pull_request) references 0 secrets and runs only --offline", () => {
  const t = yml();
  assert.match(strip(t), /pull_request:/);
  const p = job(t, "plan");
  assert.ok(!/secrets\./.test(p.replace(/secrets\.GITHUB_TOKEN/g, "")), "no secrets in the plan job");
  assert.ok(!/environment:/.test(p));
  assert.ok(p.includes("--offline"));
  assert.ok(!p.includes("--apply"));
});
test("RSA-24 the apply job: main only, environment repo-settings, contents read, concurrency without cancel, no pull_request_target", () => {
  const t = yml(), c = strip(t);
  const a = job(t, "apply");
  assert.match(a, /if:.*refs\/heads\/main/);
  assert.match(a, /environment:\s*repo-settings\s*$/m);
  assert.match(a, /permissions:[\s\S]*contents:\s*read/);
  assert.ok(!/contents:\s*write/.test(c), "never contents: write");
  assert.match(a, /concurrency:[\s\S]*group:\s*\S+/);
  assert.match(a, /cancel-in-progress:\s*false/);
  assert.ok(!/pull_request_target/.test(c));
});
test("RSA-24 the private key appears on exactly one line, inside one step's env block", () => {
  const lines = strip(yml()).split("\n");
  const idx = lines.map((l, i) => (/secrets\.APP_PRIVATE_KEY/.test(l) ? i : -1)).filter((i) => i >= 0);
  assert.equal(idx.length, 1);
  const ind = (l) => l.length - l.trimStart().length;
  let j = idx[0] - 1;
  while (j >= 0 && ind(lines[j]) >= ind(lines[idx[0]])) j--;
  assert.match(lines[j].trim(), /^env:$/, "the key sits under an env: block");
  assert.ok(lines.filter((l) => /APP_PRIVATE_KEY/.test(l)).length <= 2);
});
test("RSA-24 check-actions-pinned exits 0 on the workflow", () => {
  rd(".github/workflows/repo-settings.yml");
  const r = spawnSync("node", ["tools/check-actions-pinned.mjs", ".github/workflows/repo-settings.yml"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('RSA-26 the workflow posts the redacted table to the "Repo settings log" issue with gh and the workflow token, then fails on an error row', () => {
  const c = strip(yml());
  assert.ok(c.includes("Repo settings log"));
  assert.match(c, /gh issue (create|comment)/);
  assert.match(c, /gh issue (list|view)/, "finds the issue, creating it when absent");
  assert.match(c, /--body-file/, "posts the tool's own redacted table, not raw logs");
  assert.match(c, /apply-repo-settings\.mjs[^\n]*(>|\btee\b)/, "the table is captured from the tool");
  assert.match(c, /GH_TOKEN:\s*\$\{\{\s*(github\.token|secrets\.GITHUB_TOKEN)\s*\}\}/);
  assert.match(c, /issues:\s*write/);
  const post = c.search(/gh issue comment/);
  const fail = c.search(/exit\s+("?\$|1\b)/);
  assert.ok(post >= 0 && fail > post, "the non-zero exit comes after the post");
});
