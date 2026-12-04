// RSA-18..RSA-20 (docs/product/SPEC-REPO-SETTINGS.md): tools/gh-app-token.mjs, RS256 App JWT and installation token. node:crypto only.
// Offline, fake fetch, a throwaway RSA key generated here. Red until tools/gh-app-token.mjs exists.
// Run: node --test tests/repo-settings-token.test.mjs
//
// PINNED API: tools/gh-app-token.mjs exports
//   createAppJwt({ appId, privateKey, now }) -> string   now() -> ms epoch (default Date.now); throws on a bad key, message names APP_PRIVATE_KEY
//   mintInstallationToken({ appId, privateKey, owner, repo, fetch, now }) -> Promise<string>  (the installation token)
//   fetch(url, init) with full https://api.github.com URLs, init { method, headers:{Authorization:"Bearer <jwt>"}, body: JSON string }
import { test } from "node:test";
import assert from "node:assert/strict";
import { verify } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeKey, pemOf, fakeToken } from "./fixtures/repo-settings-kit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(join(root, "tools", "gh-app-token.mjs")).href).catch((e) => ({ __missing: e.message }));
const need = () => {
  assert.equal(typeof mod.createAppJwt, "function", `tools/gh-app-token.mjs must export createAppJwt() (${mod.__missing ?? "not exported yet"})`);
  assert.equal(typeof mod.mintInstallationToken, "function", "mintInstallationToken() must be exported");
  return mod;
};
const NOW = Date.parse("2026-12-04T10:00:00Z");
const b64 = (s) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
const keys = makeKey();
const pem = pemOf(keys);

test("RSA-18 JWT: RS256 header, iss 12345, iat 60 s before now, exp 540 s after, signature verifies", () => {
  const m = need();
  const jwt = m.createAppJwt({ appId: 12345, privateKey: pem, now: () => NOW });
  const [h, p, s] = jwt.split(".");
  assert.equal(jwt.split(".").length, 3);
  assert.deepEqual(b64(h), { alg: "RS256", typ: "JWT" });
  const pl = b64(p);
  const sec = NOW / 1000;
  assert.equal(pl.iss, "12345");
  assert.equal(pl.iat, sec - 60);
  assert.equal(pl.exp, sec + 540);
  assert.ok(pl.exp - pl.iat <= 600);
  assert.ok(verify("RSA-SHA256", Buffer.from(`${h}.${p}`), keys.publicKey, Buffer.from(s, "base64url")));
});
test("RSA-18 a string App ID gives the same iss", () => {
  const m = need();
  assert.equal(b64(m.createAppJwt({ appId: "12345", privateKey: pem, now: () => NOW }).split(".")[1]).iss, "12345");
});

test("RSA-19 a key whose newlines are the two characters backslash n is accepted and signs verifiably", () => {
  const m = need();
  const flat = pem.trim().replace(/\n/g, "\\n");
  assert.ok(!flat.includes("\n") && flat.includes("\\n"));
  const jwt = m.createAppJwt({ appId: 12345, privateKey: flat, now: () => NOW });
  const [h, p, s] = jwt.split(".");
  assert.ok(verify("RSA-SHA256", Buffer.from(`${h}.${p}`), keys.publicKey, Buffer.from(s, "base64url")));
});
for (const [label, bad] of [["empty", ""], ["garbage", "zzGARBAGEkeyMaterial0123456789"], ["whitespace", "   "]]) {
  test(`RSA-19 an ${label} key is refused naming APP_PRIVATE_KEY, with 0 characters of the key`, () => {
    const m = need();
    let err;
    try { m.createAppJwt({ appId: 12345, privateKey: bad, now: () => NOW }); } catch (e) { err = e; }
    assert.ok(err, "must throw");
    assert.match(err.message, /APP_PRIVATE_KEY/);
    if (bad.trim()) assert.ok(!err.message.includes(bad.trim().slice(0, 8)));
  });
}

function fakeFetch({ installStatus = 200 } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: (init.method ?? "GET").toUpperCase(), headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined });
    if (String(url).endsWith("/repos/o/r/installation")) return installStatus === 200 ? new Response(JSON.stringify({ id: 77 }), { status: 200 }) : new Response(JSON.stringify({ message: "Not Found" }), { status: installStatus });
    if (String(url).endsWith("/app/installations/77/access_tokens")) return new Response(JSON.stringify({ token: fakeToken(), expires_at: "2026-12-04T11:00:00Z" }), { status: 201 });
    return new Response("{}", { status: 404 });
  };
  return { fetch, calls };
}
test("RSA-20 minting for o/r makes exactly 2 calls: GET installation with the Bearer JWT, POST access_tokens with repositories [r]", async () => {
  const m = need();
  const f = fakeFetch();
  const tok = await m.mintInstallationToken({ appId: 12345, privateKey: pem, owner: "o", repo: "r", fetch: f.fetch, now: () => NOW });
  assert.equal(tok, fakeToken());
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].method, "GET");
  assert.equal(f.calls[0].url, "https://api.github.com/repos/o/r/installation");
  assert.match(f.calls[0].headers.Authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal(f.calls[1].method, "POST");
  assert.equal(f.calls[1].url, "https://api.github.com/app/installations/77/access_tokens");
  assert.deepEqual(f.calls[1].body, { repositories: ["r"] });
  assert.match(f.calls[1].headers.Authorization, /^Bearer /);
});
test('RSA-20 a 404 on the installation lookup says "app not installed on o/r" and the POST is never made', async () => {
  const m = need();
  const f = fakeFetch({ installStatus: 404 });
  await assert.rejects(m.mintInstallationToken({ appId: 12345, privateKey: pem, owner: "o", repo: "r", fetch: f.fetch, now: () => NOW }), /app not installed on o\/r/i);
  assert.equal(f.calls.length, 1);
});
test("RSA-20 both tool files import only node: modules, and no package.json appears", () => {
  for (const f of ["gh-app-token.mjs", "apply-repo-settings.mjs"]) {
    const p = join(root, "tools", f);
    assert.ok(existsSync(p), `tools/${f} must exist`);
    const src = readFileSync(p, "utf8");
    const specs = [...src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g)].map((x) => x[1]);
    for (const s of specs) assert.ok(s.startsWith("node:") || s === "./gh-app-token.mjs", `${f} imports ${s}`);
    assert.ok(!/\brequire\s*\(/.test(src));
  }
  assert.ok(!existsSync(join(root, "package.json")), "package.json must stay absent (unchanged)");
});
