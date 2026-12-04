// PS-R6b: the ::add-mask:: lines must never reach the stream the workflow posts to a PUBLIC issue.
// The workflow runs `node tools/apply-repo-settings.mjs --apply > $RUNNER_TEMP/table.md` and posts that file, so anything on
// stdout is published. Mask lines (raw token / App JWT) must go to stderr (the runner reads them there).
// Run: node --test tests/repo-settings-maskleak.test.mjs
// PINNED: run() sends mask lines through its `err` callback (stderr), never `out`; the CLI wires err to process.stderr
//         for masks (the other error lines may stay on stdout, they are redacted).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseConfig, convergedState, fakeGitHub, runTool, makeKey, pemOf, fakeToken } from "./fixtures/repo-settings-kit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(join(root, "tools", "apply-repo-settings.mjs")).href);
const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]+/;

const mintFetch = (gh, seen) => async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith("/installation")) { seen.jwt = String(init.headers?.Authorization ?? "").replace(/^Bearer /, ""); return new Response(JSON.stringify({ id: 77 }), { status: 200 }); }
  if (u.endsWith("/app/installations/77/access_tokens")) return new Response(JSON.stringify({ token: fakeToken() }), { status: 201 });
  return gh.fetch(url, init);
};

test("PS-R6b run() under GITHUB_ACTIONS: the table stream (out) has no ::add-mask:: line, no token, no JWT", async () => {
  const gh = fakeGitHub({ alpha: convergedState("alpha") });
  const seen = {};
  const r = await runTool(mod, { config: baseConfig(["alpha"]), argv: [], env: { APP_ID: "12345", APP_PRIVATE_KEY: pemOf(makeKey()), GITHUB_ACTIONS: "true" }, fetch: mintFetch(gh, seen) });
  assert.match(seen.jwt, JWT, "test setup: the tool should have minted a JWT");
  assert.ok(!r.stdout.includes("::add-mask::"), "mask line on the table stream");
  assert.ok(!r.stdout.includes(fakeToken()), "raw token on the table stream");
  assert.ok(!r.stdout.includes(seen.jwt) && !JWT.test(r.stdout), "JWT on the table stream");
  assert.ok(!r.text.includes("::add-mask::"), "mask line in the returned text");
  // The runner must still see the masks, on the err channel.
  assert.ok(r.stderr.split("\n").includes(`::add-mask::${fakeToken()}`), "installation token not masked on err");
  assert.ok(r.stderr.split("\n").includes(`::add-mask::${seen.jwt}`), "App JWT not masked on err");
});

test("PS-R6b the CLI writes ::add-mask:: lines to stderr and none to stdout", () => {
  const dir = mkdtempSync(join(tmpdir(), "psr6b-"));
  const cfg = join(dir, "cfg.json");
  writeFileSync(cfg, JSON.stringify(baseConfig(["alpha"])));
  const pre = join(dir, "pre.mjs");
  // Stub fetch in the child: App JWT -> installation 77 -> fake token; everything else is an empty 200.
  writeFileSync(pre, `const tok = process.env.PS_TOK;
globalThis.fetch = async (url) => { const u = String(url);
  if (u.endsWith("/installation")) return new Response(JSON.stringify({ id: 77 }), { status: 200 });
  if (u.endsWith("/access_tokens")) return new Response(JSON.stringify({ token: tok }), { status: 201 });
  return new Response(JSON.stringify({ private: false }), { status: 200 }); };\n`);
  const tok = fakeToken();
  const env = { PATH: process.env.PATH, PS_TOK: tok, GITHUB_ACTIONS: "true", APP_ID: "12345", APP_PRIVATE_KEY: pemOf(makeKey()) };
  const r = spawnSync(process.execPath, ["--import", pathToFileURL(pre).href, join(root, "tools", "apply-repo-settings.mjs"), "--config", cfg], { encoding: "utf8", env });
  assert.ok(!r.stdout.includes("::add-mask::"), "mask line on stdout (the workflow posts stdout to a public issue): " + r.stdout.slice(0, 200));
  assert.ok(!r.stdout.includes(tok), "raw token on stdout");
  assert.ok(!JWT.test(r.stdout), "JWT on stdout");
  assert.ok(r.stderr.includes(`::add-mask::${tok}`), "token mask line missing from stderr: " + r.stderr.slice(0, 200));
  assert.match(r.stderr, /::add-mask::eyJ[\w-]+\.[\w-]+\.[\w-]+/, "JWT mask line missing from stderr");
});

test("PS-R6b workflow: stdout goes to table.md and stderr is not merged into it (guard, green today)", () => {
  const wf = readFileSync(join(root, ".github", "workflows", "repo-settings.yml"), "utf8");
  const line = wf.split("\n").find((l) => /node\s+tools\/apply-repo-settings\.mjs\s+--apply/.test(l));
  assert.ok(line, "tool invocation not found");
  assert.match(line, /(^|[^2&])>\s*"?\$RUNNER_TEMP\/table\.md"?/, line);
  assert.ok(!/2>&1|&>|>&\s*"?\$RUNNER_TEMP|2>\s*"?\$RUNNER_TEMP\/table\.md/.test(line), "stderr merged into table.md: " + line);
});
