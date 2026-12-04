// Engineer's additions for SPEC-REPO-SETTINGS (a NEW file; qa-tdd's repo-settings-*.test.mjs are untouched):
//  - QA-R4: what --apply does with GITHUB_REF unset, and with refs that merely look like main
//  - the inline manifest in docs/github-app/setup.js equals manifest.json
//  - the JWT signature check of RSA-18 and RSA-19 again, with the public KeyObject passed straight to verify()
//    (qa-tdd's version calls createPublicKey() on a public KeyObject, which throws on Node 22)
// Run: node --test tests/repo-settings-engineer.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseConfig, driftedState, fakeGitHub, fakeToken, runTool, makeKey, pemOf } from "./fixtures/repo-settings-kit.mjs";
import * as tool from "../tools/apply-repo-settings.mjs";
import { createAppJwt } from "../tools/gh-app-token.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("QA-R4 --apply with GITHUB_REF unset (a laptop run) is allowed and writes", async () => {
  const gh = fakeGitHub({ alpha: driftedState() });
  const r = await runTool(tool, { config: baseConfig(["alpha"]), argv: ["--apply"], env: { GH_TOKEN: fakeToken() }, fetch: gh.fetch });
  assert.equal(r.code, 0);
  assert.ok(gh.writes().length > 0);
});
for (const ref of ["refs/heads/main-evil", "refs/tags/main", "refs/pull/1/merge", "main"]) {
  test(`QA-R4 --apply with GITHUB_REF ${ref} exits 2 with 0 calls`, async () => {
    const gh = fakeGitHub({ alpha: driftedState() });
    const r = await runTool(tool, { config: baseConfig(["alpha"]), argv: ["--apply"], env: { GH_TOKEN: fakeToken(), GITHUB_REF: ref }, fetch: gh.fetch });
    assert.equal(r.code, 2);
    assert.equal(gh.calls.length, 0);
  });
}

test("the inline MANIFEST in setup.js equals docs/github-app/manifest.json", async () => {
  const { MANIFEST } = await import(pathToFileURL(join(root, "docs", "github-app", "setup.js")).href);
  assert.deepEqual(MANIFEST, JSON.parse(readFileSync(join(root, "docs", "github-app", "manifest.json"), "utf8")));
});

test("RSA-18/19 the JWT signature verifies against the public key, plain and with backslash-n newlines", () => {
  const keys = makeKey();
  const pem = pemOf(keys);
  for (const privateKey of [pem, pem.trim().replace(/\n/g, "\\n")]) {
    const [h, p, s] = createAppJwt({ appId: 12345, privateKey, now: () => Date.parse("2026-12-04T10:00:00Z") }).split(".");
    assert.ok(verify("RSA-SHA256", Buffer.from(`${h}.${p}`), keys.publicKey, Buffer.from(s, "base64url")));
  }
});
