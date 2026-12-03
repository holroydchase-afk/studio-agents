// DRV-29, DRV-30 (client side) and the rest of DRV-PR5: the real GitHub `io` for githubQueueRunner
// (docs/product/SPEC-MVP-DRIVER.md section 3 "Real io for githubQueueRunner", section 6 row DRV-PR5, criteria DRV-29 and DRV-30).
// Pure Node, offline: every test runs against a FAKE GitHub HTTP double (tests/fixtures/fake-github.mjs) injected through the `fetch` seam.
// No network, no real token: fake tokens are built at run time from parts. Written first; red until tools/github-io.mjs exists.
// Run: node --test tests/github-io.test.mjs
//
// PINNED API (the spec leaves the module path and names open; each pin is a QA-R in the run log):
//   tools/github-io.mjs exports createGithubIo(options) -> io
//     options  { token, owner, repo, allowedLogin?, branch?, baseUrl?, fetch?, sleep?, now?, maxRetries?, maxRetryWaitSec?,
//                maxReadBytes?, maxWriteBytes?, userAgent? }
//       token            required string, 20..255 chars, no whitespace or control characters; else throws code "bad-config"
//       owner, repo      required, /^[A-Za-z0-9_.-]+$/ and not "." or ".."; the ONLY repo the io ever talks to
//       allowedLogin     the one GitHub login allowed to tap Run (compared case-insensitively); needed by runTap only
//       branch           optional; omitted = the repo's default branch (contents calls send no ref/branch, the tap asks GET /repos/O/R once)
//       baseUrl          optional; only "https://api.github.com" (default) is accepted, anything else throws "bad-config"
//       fetch            the transport seam, fetch(url, init) -> Response-like; default globalThis.fetch. Every call passes redirect: "manual"
//       sleep(ms)        injected wait for rate limits (default setTimeout); now() -> ms epoch (default Date.now)
//       maxRetries 3     retries after a 429/rate-limited 403 or a 409 (so at most 4 attempts); maxRetryWaitSec 60 (a longer wait throws at once)
//       maxReadBytes 5242880, maxWriteBytes 1048576 (UTF-8 bytes; exactly the limit is fine, one more throws before any request)
//     io.exists(path) -> boolean            file or directory; 404 = false
//     io.readFile(path) -> string | null    404 = null; "" for an empty file (never null); a directory throws "invalid"; over 1 MiB uses the raw media type
//     io.listDir(path) -> string[]          names, sorted; 404 = []; follows Link rel="next" on api.github.com for this repo only; a file throws "invalid"
//     io.writeFile(path, text) -> undefined create or update (reads the sha, then PUT with it); a 409 re-reads the sha and retries
//     io.createFile(path, text) -> boolean  ONE PUT with no sha and no preflight GET: true created; false ONLY on 422 whose message says "sha"
//                                           (already exists); any other 422 throws "invalid"; a 409 retries then throws "conflict"
//     io.runTap({ slug, workflow = "run.yml" }) -> { ok: true }
//                                           GET /user (the caller's token), the login must equal allowedLogin else throws "not-allowed" with NO dispatch;
//                                           then POST .../actions/workflows/WORKFLOW/dispatches { ref: default branch, inputs: { slug } }
//   Errors: Error with .code in bad-config | bad-path | unauthorized | forbidden | not-found | conflict | invalid | rate-limited | redirect |
//     too-large | server | network | not-allowed, .status when there was a response, a ONE-LINE message of at most 200 chars, never the token,
//     never the response body verbatim. A rate limit error has .retryAfter (seconds).
//   Paths: relative, "/"-separated, no empty, "." or ".." segment, no backslash, no NUL, no percent-escape of those, no ".git" segment, no leading
//     or trailing "/"; checked before any request (code "bad-path"). Each segment is URL-encoded in the request.
//   Commits: one file per commit, message "status: <path>" (no content, no token), on the default branch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inspect } from "node:util";
import { fakeGithub } from "./fixtures/fake-github.mjs";
import { front, dirIo } from "./fixtures/mvp-driver-kit.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const mod = await import(pathToFileURL(join(REPO_ROOT, "tools", "github-io.mjs")).href).catch((e) => ({ __missing: e.message }));
const need = () => {
  assert.equal(typeof mod.createGithubIo, "function", `tools/github-io.mjs must export createGithubIo() (${mod.__missing ?? "not exported yet"})`);
  return mod.createGithubIo;
};

// Built at run time so no tracked file holds a token-shaped string (tools/check-private.mjs would flag one).
const TOKEN = ["github", "pat", "11FAKEDRVPR5", "abcdefghij0123456789", "zzTAILmarker"].join("_");
const OTHER = ["github", "pat", "11OTHERLOGIN", "klmnopqrst9876543210", "yyTAILother"].join("_");
const CHASE = "chase-login";
const OWNER = "sandbox-owner";
const REPO = "sandbox-repo";

function rig(over = {}) {
  const g = fakeGithub({ tokens: { [TOKEN]: CHASE, [OTHER]: "someone-else" }, ...(over.double || {}) });
  const sleeps = [];
  const io = need()({ token: TOKEN, owner: OWNER, repo: REPO, allowedLogin: CHASE, fetch: g.fetch, sleep: async (ms) => { sleeps.push(ms); }, now: () => 1_700_000_000_000, ...(over.io || {}) });
  return { g, io, sleeps };
}
const rejection = async (p) => { try { await p; } catch (e) { return e; } return assert.fail("expected a rejection"); };
const secretsOf = (t) => [t, Buffer.from(t).toString("base64"), t.slice(-14), t.slice(11, 30)];
function leaks(value, secrets = secretsOf(TOKEN)) {
  const parts = [];
  try { parts.push(String(value)); } catch { /* ignore */ }
  if (value && typeof value === "object") {
    parts.push(value.message ?? "", value.stack ?? "", inspect(value, { depth: 6 }));
    try { parts.push(JSON.stringify(value, Object.getOwnPropertyNames(value))); } catch { /* ignore */ }
    if (value.cause) parts.push(String(value.cause), inspect(value.cause, { depth: 6 }));
  } else parts.push(JSON.stringify(value) ?? "");
  const all = parts.join("\n");
  return secrets.filter((s) => all.includes(s));
}
const oneLine = (e) => assert.ok(typeof e.message === "string" && e.message.length > 0 && e.message.length <= 200 && !/[\r\n]/.test(e.message), `one-line message under 200 chars, got ${JSON.stringify(e.message)}`);
const puts = (g) => g.requests.filter((r) => r.method === "PUT");
const gets = (g) => g.requests.filter((r) => r.method === "GET");

// ---------- construction, allow-list, transport ----------
test("DRV-PR5-1 createGithubIo exists and returns the io the front door needs (exists, readFile, listDir, writeFile, createFile, runTap) without any request", () => {
  const { io, g } = rig();
  for (const f of ["exists", "readFile", "listDir", "writeFile", "createFile", "runTap"]) assert.equal(typeof io[f], "function", f);
  assert.equal(g.requests.length, 0, "building the io makes no request");
  assert.doesNotThrow(() => front.githubQueueRunner({ io }));
});

test("DRV-PR5-2 bad config is refused before any request and the message never holds the token: token shape, owner and repo names, base URL", async () => {
  const make = need();
  const g = fakeGithub({ tokens: { [TOKEN]: CHASE } });
  const base = { token: TOKEN, owner: OWNER, repo: REPO, fetch: g.fetch };
  const bad = [
    { token: undefined }, { token: "" }, { token: "short" }, { token: 12345 }, { token: `${TOKEN} ` }, { token: `${TOKEN}\n` }, { token: `${TOKEN}\u0000x` }, { token: "x".repeat(256) },
    { owner: "" }, { owner: "a/b" }, { owner: "a b" }, { owner: ".." }, { owner: undefined }, { repo: "r/../x" }, { repo: "." }, { repo: "r?x=1" }, { repo: "" }, { repo: "r#f" },
    { baseUrl: "http://api.github.com" }, { baseUrl: "https://evil.example" }, { baseUrl: "https://api.github.com.evil.example" }, { baseUrl: "https://api.github.com@evil.example" },
    { baseUrl: "https://api.github.com:8443" }, { baseUrl: "https://api.github.com/repos/other/repo" }, { baseUrl: "https://API.GITHUB.COM.evil.example" },
  ];
  for (const b of bad) {
    let e;
    try { make({ ...base, ...b }); } catch (x) { e = x; }
    assert.ok(e, `refused: ${JSON.stringify(Object.keys(b))} ${String(Object.values(b)[0]).slice(0, 30)}`);
    assert.equal(e.code, "bad-config");
    assert.deepEqual(leaks(e), []);
  }
  assert.doesNotThrow(() => make({ ...base, baseUrl: "https://api.github.com" }));
  assert.doesNotThrow(() => make({ ...base, baseUrl: "https://api.github.com/" }));
  assert.equal(g.requests.length + g.offHost.length, 0);
});

test("DRV-PR5-3 allow-list: every request goes to https://api.github.com under /repos/OWNER/REPO (or GET /user), with redirect manual, the token only in the Authorization header and the GitHub headers set", async () => {
  const { io, g } = rig();
  g.put("ideas/a/README.md", "# A");
  await io.exists("ideas/a/README.md"); await io.readFile("ideas/a/README.md"); await io.listDir("ideas");
  await io.writeFile("ideas/a/INTAKE.json", "{}"); await io.createFile("ideas/b/README.md", "# B"); await io.runTap({ slug: "a" });
  assert.ok(g.requests.length >= 7);
  for (const r of g.requests) {
    assert.equal(r.host, "api.github.com");
    assert.ok(r.path === "/user" || r.path === `/repos/${OWNER}/${REPO}` || r.path.startsWith(`/repos/${OWNER}/${REPO}/`), r.path);
    assert.equal(r.redirect, "manual", "redirects are never followed by the transport");
    assert.match(r.headers.authorization, new RegExp(`^(Bearer|token) ${TOKEN}$`));
    assert.ok(r.headers["user-agent"] && r.headers["user-agent"].length > 2, "GitHub requires a User-Agent");
    assert.equal(r.headers["x-github-api-version"], "2022-11-28");
    assert.match(r.headers.accept, /application\/vnd\.github(\.raw)?(\+json)?/);
    assert.ok(!r.url.includes(TOKEN) && !JSON.stringify(r.body ?? "").includes(TOKEN), "token only in the header");
    if (r.method === "PUT" || r.method === "POST") assert.match(r.headers["content-type"], /application\/json/);
  }
  assert.deepEqual(g.offHost, []);
});

test("DRV-PR5-4 redirects are never followed: a 307 to another host and a same-host 301 (renamed repo) both throw code redirect, nothing is sent off-host, the token stays home", async () => {
  const { io, g } = rig();
  g.fail({ status: 307, headers: { location: "https://evil.example/steal" }, body: "" });
  let e = await rejection(io.readFile("ideas/a/README.md"));
  assert.equal(e.code, "redirect"); oneLine(e); assert.deepEqual(leaks(e), []);
  g.fail({ status: 301, headers: { location: "https://api.github.com/repositories/1234/contents/ideas/a/README.md" }, body: "" });
  e = await rejection(io.readFile("ideas/a/README.md"));
  assert.equal(e.code, "redirect");
  g.fail({ status: 302, headers: { location: "http://api.github.com/x" }, body: "" });
  e = await rejection(io.createFile("ideas/z/README.md", "# Z"));
  assert.equal(e.code, "redirect");
  g.fail({ status: 308, headers: { location: "https://evil.example/post" }, body: "" });
  e = await rejection(io.runTap({ slug: "z" }).catch((x) => { throw x; }));
  assert.ok(["redirect"].includes(e.code), "the tap refuses a redirect too");
  assert.deepEqual(g.offHost, [], "no request ever left api.github.com");
  assert.equal(g.files().size, 0, "nothing written after a redirect");
});

// ---------- paths ----------
test("DRV-PR5-5 a bad path is refused with code bad-path before any request: empty, absolute, dot segments, backslash, NUL, percent-escaped dots, .git, trailing slash, other types", async () => {
  const { io, g } = rig();
  const paths = ["", "/abs", "../x", "ideas/../../x", "a/./b", "a//b", "a\\b", "%2e%2e/x", "a/%2E%2E/b", "a/%2e/b", "x\u0000y", "ideas/..", ".git/config", "ideas/.git/x", "ideas/", ".", "..", "a/b/", undefined, null, 5, {}, ["a"]];
  for (const p of paths) {
    for (const op of ["exists", "readFile", "listDir", "writeFile", "createFile"]) {
      const e = await rejection(io[op](p, "text"));
      assert.equal(e.code, "bad-path", `${op}(${JSON.stringify(p)})`);
      oneLine(e);
    }
  }
  assert.equal(g.requests.length, 0, "no request for a bad path (so a path can never reach another repo or the git data)");
});

test("DRV-PR5-6 segments are URL-encoded: spaces, unicode, # and ? stay inside the path, and round trip", async () => {
  const { io, g } = rig();
  const p = "ideas/my idea #1?/résumé 日本.md";
  assert.equal(await io.createFile(p, "# hi"), true);
  assert.equal(await io.readFile(p), "# hi");
  const r = g.requests.find((x) => x.method === "PUT");
  assert.ok(r.path.endsWith("/ideas/my%20idea%20%231%3F/r%C3%A9sum%C3%A9%20%E6%97%A5%E6%9C%AC.md"), r.path);
  assert.deepEqual(r.query, {}, "# and ? did not turn into a fragment or query");
  assert.equal(g.text(p), "# hi");
});

// ---------- read ----------
test("DRV-PR5-7 readFile and exists: a file's text (unicode, newline-wrapped base64), \"\" for an empty file, null and false on 404, a directory exists but is not a file", async () => {
  const { io, g } = rig();
  g.put("ideas/a/README.md", "héllo ✓ 日本\r\nline two\n");
  g.put("ideas/a/empty.txt", "");
  assert.equal(await io.readFile("ideas/a/README.md"), "héllo ✓ 日本\r\nline two\n");
  assert.equal(await io.readFile("ideas/a/empty.txt"), "", "empty is \"\", never null (the front door reads null as missing)");
  assert.equal(await io.readFile("ideas/a/nope.json"), null);
  assert.equal(await io.exists("ideas/a/README.md"), true);
  assert.equal(await io.exists("ideas/a/empty.txt"), true);
  assert.equal(await io.exists("ideas/a/nope.json"), false);
  assert.equal(await io.exists("ideas/a"), true);
  const e = await rejection(io.readFile("ideas/a"));
  assert.equal(e.code, "invalid");
  assert.equal(await io.readFile("nothing/here/at/all.json"), null);
});

test("DRV-PR5-8 large and awkward content: 1.5 MB reads whole (raw media type), over maxReadBytes throws too-large without downloading, base64 edges (0..3 bytes, 100k multibyte chars) round trip", async () => {
  const { io, g } = rig();
  const big = "x".repeat(1_500_000);
  g.put("big.txt", big);
  assert.equal((await io.readFile("big.txt")).length, 1_500_000);
  assert.ok(g.requests.some((r) => /application\/vnd\.github\.raw/.test(r.headers.accept)), "a file over 1 MiB is fetched with the raw media type");
  g.put("huge.txt", "y".repeat(5_300_000));
  const before = g.requests.length;
  const e = await rejection(io.readFile("huge.txt"));
  assert.equal(e.code, "too-large"); oneLine(e);
  assert.ok(g.requests.slice(before).every((r) => !/vnd\.github\.raw/.test(r.headers.accept)), "the size from the metadata stops the download");
  for (const s of ["", "a", "ab", "abc", "abcd", "é", "日", "😀"]) { assert.equal(await io.createFile(`edge/${Buffer.from(s).length}-${[...s].length}-${s.length}.txt`, s), true); }
  assert.equal(g.text("edge/0-0-0.txt"), "");
  assert.equal(await io.readFile("edge/4-1-2.txt"), "😀");
  const multi = "日本語✓é😀".repeat(15_000);
  await io.writeFile("multi.txt", multi);
  assert.equal(g.text("multi.txt"), multi);
  assert.equal(await io.readFile("multi.txt"), multi);
});

test("DRV-PR5-9 write limits: exactly maxWriteBytes is written, one byte more and a non-string throw before any request, and a smaller custom limit is honoured", async () => {
  const { io, g } = rig();
  await io.writeFile("ok.txt", "a".repeat(1_048_576));
  const n = g.requests.length;
  for (const op of ["writeFile", "createFile"]) {
    assert.equal((await rejection(io[op]("too.txt", "a".repeat(1_048_577)))).code, "too-large");
    assert.equal((await rejection(io[op]("mb.txt", "é".repeat(524_289)))).code, "too-large", "limit counts UTF-8 bytes, not characters");
    for (const bad of [undefined, null, 5, {}, Buffer.from("x")]) assert.equal((await rejection(io[op]("t.txt", bad))).code, "invalid");
  }
  assert.equal(g.requests.length, n);
  const small = rig({ io: { maxWriteBytes: 10 } });
  assert.equal(await small.io.createFile("a.txt", "0123456789"), true);
  assert.equal((await rejection(small.io.createFile("b.txt", "01234567890"))).code, "too-large");
});

// ---------- list ----------
test("DRV-PR5-10 listDir: sorted names of files and folders, [] for a missing folder, pages followed through Link rel=next, a file path throws", async () => {
  const { io, g } = rig({ double: { pageSize: 30 } });
  for (let i = 0; i < 75; i++) g.put(`ideas/idea-${String(i).padStart(3, "0")}/README.md`, "# x");
  g.put("ideas/zz.md", "z");
  const names = await io.listDir("ideas");
  assert.equal(names.length, 76);
  assert.deepEqual(names, [...names].sort());
  assert.equal(names[0], "idea-000"); assert.equal(names.at(-1), "zz.md");
  assert.equal(new Set(names).size, 76, "no page is read twice");
  assert.equal(gets(g).filter((r) => r.path.endsWith("/contents/ideas")).length, 3);
  assert.deepEqual(await io.listDir("ideas/missing"), []);
  assert.deepEqual(await io.listDir("ideas/idea-000"), ["README.md"]);
  assert.equal((await rejection(io.listDir("ideas/zz.md"))).code, "invalid");
});

test("DRV-PR5-11 pagination cannot be steered: a Link to another host, another repo, plain http or a loop is refused (no off-host request), and a loop ends", async () => {
  for (const link of ["<https://evil.example/repos/sandbox-owner/sandbox-repo/contents/ideas?page=2>; rel=\"next\"", "<https://api.github.com/repos/other-owner/other-repo/contents/ideas?page=2>; rel=\"next\"", "<http://api.github.com/repos/sandbox-owner/sandbox-repo/contents/ideas?page=2>; rel=\"next\""]) {
    const { io, g } = rig();
    g.put("ideas/a/README.md", "x");
    g.fail({ match: (r) => r.method === "GET" && r.path.endsWith("/contents/ideas"), status: 200, headers: { link, "content-type": "application/json" }, body: [{ type: "dir", name: "a", path: "ideas/a" }] });
    const e = await rejection(io.listDir("ideas"));
    assert.ok(["redirect", "invalid", "bad-path"].includes(e.code), e.code);
    assert.deepEqual(g.offHost, []);
    assert.equal(g.requests.filter((r) => r.path.includes("other-repo")).length, 0);
  }
  const { io, g } = rig();
  g.put("ideas/a/README.md", "x");
  g.fail({ times: 1000, match: (r) => r.method === "GET" && r.path.endsWith("/contents/ideas"), status: 200, headers: { link: `<https://api.github.com/repos/${OWNER}/${REPO}/contents/ideas?page=1>; rel="next"` }, body: [{ type: "dir", name: "a", path: "ideas/a" }] });
  const e = await rejection(io.listDir("ideas"));
  assert.ok(["invalid", "server"].includes(e.code));
  assert.ok(g.requests.length < 150, `a Link loop must end (made ${g.requests.length} requests)`);
});

// ---------- write and create ----------
test("DRV-PR5-12 status files are committed to the default branch only: a custom default branch gets the commit, no ref or branch for another branch is ever sent, other branches are untouched", async () => {
  const { io, g } = rig({ double: { defaultBranch: "trunk" } });
  g.addBranch("idea/foo");
  g.put("ideas/foo/app/App.tsx", "app", "idea/foo");
  await io.writeFile("ideas/foo/INTAKE.json", "{\"version\":1}");
  await io.writeFile("ideas/foo/INTAKE.json", "{\"version\":1,\"status\":\"started\"}");
  await io.createFile("ideas/bar/README.md", "# bar");
  assert.equal(g.text("ideas/foo/INTAKE.json", "trunk"), "{\"version\":1,\"status\":\"started\"}");
  assert.equal(g.files("idea/foo").size, 1, "the idea branch is not touched");
  assert.ok(g.commits.length === 3 && g.commits.every((c) => c.branch === "trunk"));
  for (const r of g.requests) { assert.ok(r.query.ref === undefined || r.query.ref === "trunk"); if (r.method === "PUT") assert.ok(r.body.branch === undefined || r.body.branch === "trunk"); }
  assert.ok(g.commits.every((c) => c.message === `status: ${c.path}`), "commit message is 'status: <path>', no content, no token");
});

test("DRV-PR5-13 writeFile creates then updates (sha read first), keeps exact bytes, and a 409 re-reads the sha and retries; a stuck 409 throws conflict after a few tries", async () => {
  const { io, g } = rig();
  await io.writeFile("ideas/a/ledger.json", "{\"a\":1}");
  assert.equal(g.text("ideas/a/ledger.json"), "{\"a\":1}");
  const first = g.files().get("ideas/a/ledger.json").sha;
  await io.writeFile("ideas/a/ledger.json", "{\"a\":2}\n");
  assert.equal(g.text("ideas/a/ledger.json"), "{\"a\":2}\n");
  assert.equal(g.commits.at(-1).sha, first, "the update carries the sha it read");
  assert.equal(g.commits.at(-1).created, false);
  g.fail({ match: (r) => r.method === "PUT", status: 409, body: { message: "ideas/a/ledger.json does not match abc" } });
  const readsBefore = gets(g).length;
  await io.writeFile("ideas/a/ledger.json", "{\"a\":3}");
  assert.equal(g.text("ideas/a/ledger.json"), "{\"a\":3}");
  assert.ok(gets(g).length - readsBefore >= 2, "the sha is read again after a 409");
  g.fail({ times: 50, match: (r) => r.method === "PUT", status: 409, body: { message: "conflict" } });
  const putsBefore = puts(g).length;
  const e = await rejection(io.writeFile("ideas/a/ledger.json", "{\"a\":4}"));
  assert.equal(e.code, "conflict"); assert.equal(e.status, 409); oneLine(e);
  assert.ok(puts(g).length - putsBefore <= 4, "at most 1 + maxRetries attempts");
  assert.equal(g.text("ideas/a/ledger.json"), "{\"a\":3}");
});

test("DRV-29 createFile is an exclusive create: one PUT with no sha and no preflight read; true when created, false (file untouched) when the API says 422 sha wasn't supplied", async () => {
  const { io, g } = rig();
  assert.equal(await io.createFile("ideas/a/README.md", "# A"), true);
  assert.equal(g.requests.length, 1, "exactly one request: no GET first");
  assert.equal(g.requests[0].method, "PUT");
  assert.equal(g.requests[0].body.sha, undefined, "no sha in a create");
  assert.equal(g.requests[0].body.content, Buffer.from("# A").toString("base64"), "plain base64 of the UTF-8 bytes");
  assert.equal(g.commits[0].created, true);
  const shaBefore = g.files().get("ideas/a/README.md").sha;
  assert.equal(await io.createFile("ideas/a/README.md", "# OVERWRITE"), false);
  assert.equal(g.text("ideas/a/README.md"), "# A", "an existing file is never overwritten");
  assert.equal(g.files().get("ideas/a/README.md").sha, shaBefore);
});

test("DRV-29 only an \"already exists\" 422 is false: any other 422, a 404 repo, 401 and 403 throw (never a false that would pick the next name and hide the failure)", async () => {
  const { io, g } = rig();
  g.fail({ status: 422, body: { message: "content is not valid Base64" } });
  assert.equal((await rejection(io.createFile("ideas/a/README.md", "x"))).code, "invalid");
  g.fail({ status: 422, body: { message: "path contains a malformed path component" } });
  assert.equal((await rejection(io.createFile("ideas/a/README.md", "x"))).code, "invalid");
  g.fail({ status: 404, body: { message: "Not Found" } });
  assert.equal((await rejection(io.createFile("ideas/a/README.md", "x"))).code, "not-found");
  g.fail({ status: 401, body: { message: "Bad credentials" } });
  assert.equal((await rejection(io.createFile("ideas/a/README.md", "x"))).code, "unauthorized");
  g.fail({ status: 403, body: { message: "Resource not accessible by personal access token" } });
  assert.equal((await rejection(io.createFile("ideas/a/README.md", "x"))).code, "forbidden");
  assert.equal(g.files().size, 0);
});

test("DRV-29 createFile on a 409 (the branch moved) retries and still ends true or false correctly; a stuck 409 throws conflict, never false", async () => {
  const { io, g } = rig();
  g.fail({ match: (r) => r.method === "PUT", status: 409, body: { message: "is at abc but expected def" } });
  assert.equal(await io.createFile("ideas/a/README.md", "# A"), true);
  assert.equal(g.commits.length, 1, "one commit, the retry did not double write");
  g.fail({ match: (r) => r.method === "PUT", status: 409, body: { message: "is at abc but expected def" } });
  assert.equal(await io.createFile("ideas/a/README.md", "# again"), false, "after the retry the API says it exists");
  g.fail({ times: 50, match: (r) => r.method === "PUT", status: 409, body: { message: "stuck" } });
  const e = await rejection(io.createFile("ideas/b/README.md", "# B"));
  assert.equal(e.code, "conflict");
});

test("DRV-29 two createFile calls for the same path at once: exactly one true and one false, and the first writer's text wins", async () => {
  const { io, g } = rig();
  const res = await Promise.all([io.createFile("ideas/a/README.md", "# first"), io.createFile("ideas/a/README.md", "# second")]);
  assert.deepEqual([...res].sort(), [false, true]);
  assert.equal(g.text("ideas/a/README.md"), res[0] ? "# first" : "# second");
  assert.equal(g.commits.length, 1);
});

test("DRV-29 submit over this io: a taken id makes the runner pick -2, then -3; the old idea is untouched; every write is a create with no sha", async () => {
  const { io, g } = rig();
  g.put("ideas/my-idea/README.md", "# My idea\nold");
  const runner = front.githubQueueRunner({ io });
  const a = await runner.submit("# My idea\nSecond one");
  assert.equal(a.id, "my-idea-2");
  const b = await runner.submit("# My idea\nThird one");
  assert.equal(b.id, "my-idea-3");
  assert.equal(g.text("ideas/my-idea/README.md"), "# My idea\nold");
  assert.equal(g.text("ideas/my-idea-2/README.md"), "# My idea\nSecond one");
  assert.ok(puts(g).every((r) => r.body.sha === undefined));
  const [x, y] = await Promise.all([runner.submit("# Race\none"), runner.submit("# Race\ntwo")]);
  assert.notEqual(x.id, y.id);
});

// ---------- errors ----------
test("DRV-PR5-14 error handling: 401 unauthorized, a permission 403 forbidden (no retry), 404 is null/false/[], 500 server, a thrown fetch is network; each has .code, one line, no body echo", async () => {
  const { io, g } = rig();
  g.fail({ status: 401, body: { message: "Bad credentials" } });
  let e = await rejection(io.readFile("a.txt")); assert.equal(e.code, "unauthorized"); assert.equal(e.status, 401); oneLine(e);
  const n = g.requests.length;
  g.fail({ status: 403, body: { message: "Resource not accessible by personal access token\nsecret details\n" + "z".repeat(5000) } });
  e = await rejection(io.readFile("a.txt")); assert.equal(e.code, "forbidden"); oneLine(e);
  assert.equal(g.requests.length - n, 1, "a permission 403 is not retried");
  assert.ok(!e.message.includes("secret details") && !e.message.includes("zzzz"), "the response body is not echoed");
  g.fail({ status: 500, body: { message: "boom" } });
  e = await rejection(io.writeFile("a.txt", "x")); assert.equal(e.code, "server"); assert.equal(e.status, 500);
  g.fail({ status: 502, body: "<html>bad gateway</html>" });
  e = await rejection(io.readFile("a.txt")); assert.equal(e.code, "server");
  g.fail({ network: "getaddrinfo ENOTFOUND api.github.com" });
  e = await rejection(io.exists("a.txt")); assert.equal(e.code, "network"); oneLine(e);
  g.fail({ status: 200, body: "not json at all" });
  e = await rejection(io.readFile("a.txt")); assert.ok(["invalid", "server"].includes(e.code));
  g.fail({ status: 200, body: { type: "file", encoding: "base64", content: "!!!not base64!!!", size: 3 } });
  e = await rejection(io.readFile("a.txt")); assert.equal(e.code, "invalid");
  g.fail({ status: 404, body: { message: "Not Found" } });
  assert.equal(await io.readFile("a.txt"), null);
});

test("DRV-PR5-15 rate limits: 429 and a rate-limited 403 wait the retry-after seconds then succeed; x-ratelimit-reset is honoured; a wait over the cap or a stuck limit throws rate-limited; a retried write is committed once", async () => {
  const { io, g, sleeps } = rig();
  g.put("a.txt", "A");
  g.fail({ status: 429, headers: { "retry-after": "2" } });
  assert.equal(await io.readFile("a.txt"), "A");
  assert.deepEqual(sleeps, [2000]);
  g.fail({ status: 403, headers: { "retry-after": "3", "x-ratelimit-remaining": "0" }, body: { message: "You have exceeded a secondary rate limit" } });
  assert.equal(await io.readFile("a.txt"), "A");
  assert.deepEqual(sleeps, [2000, 3000]);
  g.fail({ status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(1_700_000_005) }, body: { message: "API rate limit exceeded" } });
  assert.equal(await io.readFile("a.txt"), "A");
  assert.ok(sleeps[2] >= 4000 && sleeps[2] <= 7000, `waited until the reset time, got ${sleeps[2]}`);
  const slept = sleeps.length;
  g.fail({ status: 429, headers: { "retry-after": "3600" } });
  let e = await rejection(io.readFile("a.txt"));
  assert.equal(e.code, "rate-limited"); assert.equal(e.retryAfter, 3600); oneLine(e);
  assert.equal(sleeps.length, slept, "a wait over maxRetryWaitSec is not slept");
  g.fail({ times: 100, status: 429, headers: { "retry-after": "1" } });
  const n = g.requests.length;
  e = await rejection(io.readFile("a.txt"));
  assert.equal(e.code, "rate-limited");
  assert.ok(g.requests.length - n <= 4, "gives up after maxRetries");
  const g2 = rig();
  g2.g.fail({ match: (r) => r.method === "PUT", status: 429, headers: { "retry-after": "1" } });
  assert.equal(await g2.io.createFile("ideas/a/README.md", "# A"), true);
  assert.equal(g2.g.commits.length, 1);
  const g3 = rig();
  g3.g.fail({ match: (r) => r.method === "POST", status: 429, headers: { "retry-after": "1" } });
  await g3.io.runTap({ slug: "a" });
  assert.equal(g3.g.dispatches.length, 1, "the tap is dispatched once after a 429");
});

test("DRV-PR5-16 maxRetries and maxRetryWaitSec are options: maxRetries 0 means a single attempt", async () => {
  const { io, g, sleeps } = rig({ io: { maxRetries: 0 } });
  g.fail({ status: 429, headers: { "retry-after": "1" } });
  const e = await rejection(io.readFile("a.txt"));
  assert.equal(e.code, "rate-limited");
  assert.equal(g.requests.length, 1); assert.deepEqual(sleeps, []);
  const w = rig({ io: { maxRetryWaitSec: 1 } });
  w.g.fail({ status: 429, headers: { "retry-after": "2" } });
  assert.equal((await rejection(w.io.readFile("a.txt"))).code, "rate-limited");
});

// ---------- the run tap ----------
test("DRV-30 run tap: GET /user then POST workflow_dispatch on run.yml with ref = the repo's default branch and inputs { slug }, using the caller's own token; the guard double records Chase as the actor", async () => {
  const { io, g } = rig({ double: { defaultBranch: "trunk", guardLogin: CHASE } });
  assert.deepEqual(await io.runTap({ slug: "my-idea" }), { ok: true });
  const posts = g.requests.filter((r) => r.method === "POST");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, `/repos/${OWNER}/${REPO}/actions/workflows/run.yml/dispatches`);
  assert.deepEqual(posts[0].body, { ref: "trunk", inputs: { slug: "my-idea" } });
  assert.match(posts[0].headers.authorization, new RegExp(TOKEN));
  const order = g.requests.map((r) => `${r.method} ${r.path}`);
  assert.ok(order.indexOf("GET /user") >= 0 && order.indexOf("GET /user") < order.indexOf(`POST ${posts[0].path}`), "the actor is checked before the dispatch");
  assert.deepEqual(g.dispatches.map((d) => [d.workflow, d.actor]), [["run.yml", CHASE]]);
  assert.equal(g.runs[0].status, "queued");
  assert.equal(g.files().size, 0, "the tap writes nothing");
});

test("DRV-30 a token of another login is stopped by the client actor check: code not-allowed, message says not allowed, and no dispatch request is made; the workflow guard double would also fail that actor first-step", async () => {
  const g = fakeGithub({ tokens: { [TOKEN]: CHASE, [OTHER]: "someone-else" }, guardLogin: CHASE });
  const mk = need();
  const io = mk({ token: OTHER, owner: OWNER, repo: REPO, allowedLogin: CHASE, fetch: g.fetch, sleep: async () => {} });
  const e = await rejection(io.runTap({ slug: "my-idea" }));
  assert.equal(e.code, "not-allowed"); assert.match(e.message, /not allowed/i); oneLine(e);
  assert.deepEqual(leaks(e, secretsOf(OTHER)), []);
  assert.equal(g.requests.filter((r) => r.method === "POST").length, 0, "nothing was dispatched");
  assert.equal(g.runs.length, 0, "no run, so no stage starts");
  // the double's own guard: a dispatch by the other login (if it ever got through) is a failed first step with no stage started
  const raw = await g.fetch(`https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/run.yml/dispatches`, { method: "POST", headers: { authorization: `Bearer ${OTHER}`, accept: "application/vnd.github+json" }, body: JSON.stringify({ ref: "main", inputs: { slug: "x" } }) });
  assert.equal(raw.status, 204);
  assert.deepEqual([g.runs[0].status, g.runs[0].reason], ["failed", "not allowed"]);
});

test("DRV-30 actor check details: login compare ignores case only; a lookalike or padded login is refused; a missing allowedLogin refuses the tap with bad-config and makes no request", async () => {
  for (const [login, ok] of [["CHASE-LOGIN", true], ["chase-login ", false], ["chase-log1n", false], ["chase-logín", false], ["", false]]) {
    const g = fakeGithub({ tokens: { [TOKEN]: login } });
    const io = need()({ token: TOKEN, owner: OWNER, repo: REPO, allowedLogin: CHASE, fetch: g.fetch, sleep: async () => {} });
    if (ok) { assert.deepEqual(await io.runTap({ slug: "a" }), { ok: true }); assert.equal(g.dispatches.length, 1); }
    else { assert.equal((await rejection(io.runTap({ slug: "a" }))).code, "not-allowed", JSON.stringify(login)); assert.equal(g.dispatches.length, 0); }
  }
  const g = fakeGithub({ tokens: { [TOKEN]: CHASE } });
  const io = need()({ token: TOKEN, owner: OWNER, repo: REPO, fetch: g.fetch });
  const e = await rejection(io.runTap({ slug: "a" }));
  assert.equal(e.code, "bad-config");
  assert.equal(g.requests.length, 0);
});

test("DRV-30 tap input is validated before any request: slug (lowercase words and dashes, 1 to 40 chars) and workflow file name", async () => {
  const { io, g } = rig();
  for (const slug of ["", " ", "../x", "A", "a b", "a--b", "-a", "a-", "a/b", "x".repeat(41), undefined, null, 5, {}, "a\nb", "a;b", "idea\u0000"]) {
    assert.equal((await rejection(io.runTap({ slug }))).code, "bad-path", `slug ${JSON.stringify(slug)}`);
  }
  for (const workflow of ["../x.yml", "run.yml/../x", "run", "a b.yml", "x.yml?ref=1", "", "run.yml#", "a/b.yml"]) {
    assert.equal((await rejection(io.runTap({ slug: "a", workflow }))).code, "bad-path", `workflow ${JSON.stringify(workflow)}`);
  }
  assert.equal((await rejection(io.runTap())).code, "bad-path");
  assert.equal(g.requests.length, 0);
  assert.deepEqual(await io.runTap({ slug: "a", workflow: "run-idea.yaml" }).catch((e) => e.code), "not-found", "another workflow file name is used as given (the double only has run.yml)");
});

test("DRV-30 tap failures map to codes with no token: 404 workflow missing, 403 token without actions write, 422 bad ref or inputs, 401, 5xx; a failed tap never reads as ok", async () => {
  const mk = () => rig({ double: { workflows: ["run.yml"] } });
  let r = mk(); r.g.fail({ match: (x) => x.method === "POST", status: 404, body: { message: "Not Found" } });
  let e = await rejection(r.io.runTap({ slug: "a" })); assert.equal(e.code, "not-found"); assert.equal(e.status, 404); oneLine(e);
  r = mk(); r.g.fail({ match: (x) => x.method === "POST", status: 403, body: { message: "Resource not accessible by personal access token" } });
  e = await rejection(r.io.runTap({ slug: "a" })); assert.equal(e.code, "forbidden");
  r = mk(); r.g.fail({ match: (x) => x.method === "POST", status: 422, body: { message: `Unexpected inputs provided: ["x"] ${TOKEN}` } });
  e = await rejection(r.io.runTap({ slug: "a" })); assert.equal(e.code, "invalid"); assert.deepEqual(leaks(e), []);
  r = mk(); r.g.fail({ match: (x) => x.path === "/user", status: 401, body: { message: "Bad credentials" } });
  e = await rejection(r.io.runTap({ slug: "a" })); assert.equal(e.code, "unauthorized");
  assert.equal(r.g.requests.filter((x) => x.method === "POST").length, 0);
  r = mk(); r.g.fail({ match: (x) => x.method === "POST", status: 500, body: { message: "boom" } });
  e = await rejection(r.io.runTap({ slug: "a" })); assert.equal(e.code, "server");
  assert.equal(r.g.dispatches.length, 0);
});

// ---------- the token never leaks ----------
test("DRV-PR5-17 the token never appears in a thrown error (message, stack, cause, fields) for 401, 403, 404, 409, 422, 429, 500, redirects, bad JSON and a network error that quotes the token; a body that echoes the token is scrubbed", async () => {
  const echo = `request failed for Authorization: Bearer ${TOKEN} (${TOKEN})`;
  const cases = [
    (g) => g.fail({ status: 401, body: { message: echo } }), (g) => g.fail({ status: 403, body: { message: echo } }), (g) => g.fail({ status: 404, body: { message: echo } }),
    (g) => g.fail({ times: 9, status: 409, body: { message: echo } }), (g) => g.fail({ status: 422, body: { message: echo } }),
    (g) => g.fail({ times: 9, status: 429, headers: { "retry-after": "999" }, body: { message: echo } }), (g) => g.fail({ status: 500, body: echo }),
    (g) => g.fail({ status: 301, headers: { location: `https://evil.example/?t=${TOKEN}` }, body: echo }), (g) => g.fail({ status: 200, body: echo }),
    (g) => g.fail({ network: echo }), (g) => g.fail({ status: 502, body: { message: echo, documentation_url: `https://x/${TOKEN}` } }),
  ];
  for (const arm of cases) {
    for (const op of [(io) => io.readFile("a.txt"), (io) => io.writeFile("a.txt", "x"), (io) => io.createFile("a/b.txt", "x"), (io) => io.listDir("a"), (io) => io.exists("a.txt"), (io) => io.runTap({ slug: "a" })]) {
      const { io, g } = rig(); arm(g);
      let err = null;
      try { await op(io); } catch (e) { err = e; }
      if (err) { assert.deepEqual(leaks(err), [], `leaked in ${err.code}: ${err.message}`); oneLine(err); }
    }
  }
});

test("DRV-PR5-18 no token in the io object, in logs or console during any call, in any file or commit message of the sandbox, or in the URL", async () => {
  const seen = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug, out: process.stdout.write, err: process.stderr.write };
  for (const k of ["log", "error", "warn", "info", "debug"]) console[k] = (...a) => { seen.push(a.map(String).join(" ")); };
  process.stdout.write = (c) => { seen.push(String(c)); return true; }; process.stderr.write = (c) => { seen.push(String(c)); return true; };
  let io, g;
  try {
    ({ io, g } = rig());
    g.fail({ status: 403, body: { message: `leak ${TOKEN}` } });
    await io.readFile("a.txt").catch(() => {});
    await io.createFile("ideas/a/README.md", "# A"); await io.writeFile("ideas/a/INTAKE.json", "{}"); await io.runTap({ slug: "a" });
    await io.listDir("ideas"); await io.exists("ideas/a");
  } finally {
    for (const k of ["log", "error", "warn", "info", "debug"]) console[k] = orig[k];
    process.stdout.write = orig.out; process.stderr.write = orig.err;
  }
  assert.deepEqual(leaks(seen.join("\n")), [], "nothing logged or printed holds the token");
  for (const view of [JSON.stringify(io), inspect(io, { depth: 8, showHidden: true }), Object.keys(io).join(), String(io)]) assert.deepEqual(leaks(view), []);
  for (const k of Reflect.ownKeys(io)) assert.notEqual(typeof io[k] === "string" ? io[k] : "", TOKEN);
  assert.deepEqual(leaks(g.everyTextStored()), [], "no file or commit message in the sandbox holds the token");
  assert.ok(g.requests.every((r) => !r.url.includes(TOKEN)));
});

test("DRV-PR5-19 the module source is plain and quiet: no env reads, no console, no eval, no filesystem or process access, no token-shaped literal", () => {
  assert.ok(existsSync(join(REPO_ROOT, "tools", "github-io.mjs")), "tools/github-io.mjs exists");
  const src = readFileSync(join(REPO_ROOT, "tools", "github-io.mjs"), "utf8");
  assert.ok(!/process\.env|process\.argv/.test(src), "the token comes in as an option, never read from the environment inside the module");
  assert.ok(!/\bconsole\./.test(src), "no logging at all");
  assert.ok(!/\beval\(|new Function\(/.test(src));
  assert.ok(!/from\s+["'](node:)?(fs|child_process|net|http|https|dns)["']/.test(src), "no fs, child_process or raw sockets: all I/O is the injected fetch");
  assert.ok(!/\bgh[pousr]_\w{20,}|\bgithub_pat_\w+/.test(src));
  assert.ok(!/https?:\/\/(?!api\.github\.com)[a-z0-9.-]+\.[a-z]{2,}/i.test(src.replace(/\/\/.*$/gm, "")), "no other host is named in code");
});

// ---------- public demo ----------
test("DRV-PR5-20 the public demo never holds the io or a token: apps/front-door and the browser-safe front door module do not import tools/github-io.mjs, name createGithubIo, or carry a token or Authorization header", () => {
  const files = [];
  const walk = (d) => { for (const e of readdirSync(d)) { if (e === "node_modules" || e === ".expo" || e === "dist") continue; const p = join(d, e); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
  walk(join(REPO_ROOT, "apps", "front-door"));
  files.push(join(REPO_ROOT, "tools", "mvp-front-door.mjs"));
  for (const f of files) {
    if (/package-lock\.json$|\.png$|\.jpg$/.test(f)) continue;
    const t = readFileSync(f, "utf8");
    const rel = relative(REPO_ROOT, f);
    assert.ok(!/github-io|createGithubIo/.test(t) || /\/tests\//.test(rel), `${rel} must not reference the real GitHub io`);
    assert.ok(!/\bgh[pousr]_\w{20,}|\bgithub_pat_\w+/.test(t), `${rel} holds a token-shaped string`);
    assert.ok(!/api\.github\.com/.test(t) || /\/tests\//.test(rel), `${rel} must not name the GitHub API host`);
  }
  const cfg = JSON.parse(readFileSync(join(REPO_ROOT, "apps", "front-door", "runner.config.json"), "utf8"));
  assert.equal(cfg.kind, "fake", "the shipped demo config stays on the recorded run");
  assert.ok(!Object.keys(cfg).some((k) => /token|secret|key/i.test(k)));
});

// ---------- contract: the same runner over the directory io and over the GitHub io double ----------
const RECEIPT = (o = {}) => JSON.stringify({ outcome: "complete", stopped: false, stop_reason: null, outcome_reason: "", elapsed_min: 12, totals: { tokens: 1200, rounds: 4 }, dependencies_added: [{ name: "left-pad", reason: "pads" }], ...o });
const GATES = JSON.stringify({ runs: 3, gates: ["typecheck", "tests", "web-load", "expo-go", "privacy-secrets", "privacy-deps", "privacy-licences", "phone-proof"].map((name) => ({ name, status: name === "phone-proof" ? "pending" : "pass", detail: "" })) });
const LEDGER = (states, extra = {}) => JSON.stringify({ version: 1, stages: Object.fromEntries(Object.entries(states).map(([k, v]) => [k, { state: v }])), ...extra });
const INTAKE = (o) => JSON.stringify({ version: 1, ...o });
const R = "# Idea\nbody";
const SCENARIOS = {
  queued: { "README.md": R },
  "queued-with-intake": { "README.md": R, "INTAKE.json": INTAKE({ status: "queued" }) },
  specifying: { "README.md": R, "ledger.json": LEDGER({ "staff-pm": "started" }) },
  building: { "README.md": R, "ledger.json": LEDGER({ "staff-pm": "done", "tests-pre": "done", build: "started" }) },
  checking: { "README.md": R, "ledger.json": LEDGER({ "staff-pm": "done", "tests-pre": "done", build: "done", verify: "started" }) },
  done: { "README.md": R, "INTAKE.json": INTAKE({ status: "finished", outcome: "complete" }), "receipt.json": RECEIPT(), "gates.json": GATES },
  partial: { "README.md": R, "INTAKE.json": INTAKE({ status: "finished", outcome: "partial", reason: "step-limit" }), "receipt.json": RECEIPT({ outcome: "partial", stopped: true, stop_reason: "step-limit", totals: { tokens: 0, rounds: 1 }, elapsed_min: null }), "gates.json": GATES },
  failedgate: { "README.md": R, "INTAKE.json": INTAKE({ status: "finished", outcome: "partial" }), "receipt.json": RECEIPT({ outcome: "partial" }), "gates.json": GATES.replace('"tests","status":"pass"', '"tests","status":"fail"') },
  no: { "README.md": R, "INTAKE.json": INTAKE({ status: "finished", outcome: "no", reason: "needs a backend this sandbox does not have" }) },
  stopped: { "README.md": R, "ledger.json": LEDGER({ "staff-pm": "done", build: "started" }, { stopped: true, stop_reason: "plan-limit" }) },
  aborted: { "README.md": R, "INTAKE.json": INTAKE({ status: "aborted", reason: "kill-switch" }) },
  "bad-json": { "README.md": R, "INTAKE.json": "{not json" },
  "bad-ledger": { "README.md": R, "ledger.json": "[]" },
  "done-no-receipt": { "README.md": R, "INTAKE.json": INTAKE({ status: "finished", outcome: "complete" }) },
  "empty-intake": { "README.md": R, "INTAKE.json": "" },
};

function overBoth(files) {
  const root = mkdtempSync(join(tmpdir(), "ghio-"));
  const g = fakeGithub({ tokens: { [TOKEN]: CHASE } });
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, "ideas", "demo", rel);
    mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text);
    g.put(`ideas/demo/${rel}`, text);
  }
  const gio = need()({ token: TOKEN, owner: OWNER, repo: REPO, allowedLogin: CHASE, fetch: g.fetch, sleep: async () => {} });
  return { dir: front.githubQueueRunner({ io: dirIo(root) }), gh: front.githubQueueRunner({ io: gio }), root, g };
}

test("DRV-PR5-21 contract: githubQueueRunner returns the same status and card over the GitHub io double as over the directory io, for every driver output the front door reads", async () => {
  for (const [name, files] of Object.entries(SCENARIOS)) {
    const { dir, gh } = overBoth(files);
    assert.deepEqual(await gh.status("demo"), await dir.status("demo"), `status: ${name}`);
    assert.deepEqual(await gh.result("demo"), await dir.result("demo"), `result: ${name}`);
  }
  const { dir, gh } = overBoth(SCENARIOS.done);
  assert.equal((await gh.status("demo")).state, "done");
  assert.equal((await gh.result("demo")).outcome, "built");
  for (const bad of ["nope", "../x", "", "A", "ideas/demo", 5, undefined]) {
    const a = await rejection(gh.status(bad)); const b = await rejection(dir.status(bad));
    assert.equal(a.message, b.message, `status(${JSON.stringify(bad)}) fails the same way`);
  }
});

test("DRV-PR5-22 contract: submit writes the same files and returns the same ids over both ios (same title twice, a settings section, a name that falls back to a hash, a reserved name), and refuses a secret before any request", async () => {
  const { dir, gh, root, g } = overBoth({ "README.md": R });
  const ideas = ["# Fresh one\nthing", "# Fresh one\nanother", "# Fresh one\nthird", "# ab\nshort title", "# Con\nreserved", "# Ünïcode Títle ✓\nx", "no heading at all"];
  for (const t of ideas) {
    const a = await dir.submit(t); const b = await gh.submit(t);
    assert.deepEqual(b, a, `same id for ${JSON.stringify(t.slice(0, 20))}`);
    assert.equal(g.text(`ideas/${b.id}/README.md`), readFileSync(join(root, "ideas", a.id, "README.md"), "utf8"));
  }
  const s = await gh.submit("# With settings\nx", { settings: undefined });
  assert.ok(s.id);
  const before = g.requests.length;
  const key = ["sk", "ant", "api03", "a".repeat(30)].join("-");
  const e = await rejection(gh.submit(`# Leaky\n${key}`));
  assert.match(e.message, /key or password/);
  assert.equal(g.requests.length, before, "a secret-bearing idea makes no request");
  assert.deepEqual(leaks(g.everyTextStored(), [key]), []);
  assert.equal((await rejection(gh.submit("   "))).message, (await rejection(dir.submit("   "))).message);
});

test("DRV-PR5-23 contract: a full conversation (submit, poll through the seven states, result card) runs on the GitHub io double and ends on the same card as the directory io", async () => {
  const steps = [
    {}, { "ledger.json": LEDGER({ "staff-pm": "started" }) }, { "ledger.json": LEDGER({ "staff-pm": "done", build: "started" }) },
    { "ledger.json": LEDGER({ "staff-pm": "done", build: "done", verify: "started" }) },
    { "INTAKE.json": INTAKE({ status: "finished", outcome: "complete" }), "receipt.json": RECEIPT(), "gates.json": GATES },
  ];
  const { dir, gh, root, g } = overBoth({ "README.md": R });
  const idD = (await dir.submit("# Walk through\nx")).id; const idG = (await gh.submit("# Walk through\nx")).id;
  assert.equal(idG, idD);
  const seen = { d: [], g: [] };
  for (const files of steps) {
    for (const [rel, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, "ideas", idD, rel)), { recursive: true }); writeFileSync(join(root, "ideas", idD, rel), text);
      g.put(`ideas/${idG}/${rel}`, text);
    }
    seen.d.push((await dir.status(idD)).state); seen.g.push((await gh.status(idG)).state);
  }
  assert.deepEqual(seen.g, seen.d);
  assert.deepEqual(seen.g, ["queued", "specifying", "building", "checking", "done"]);
  assert.deepEqual(await gh.result(idG), await dir.result(idD));
});
