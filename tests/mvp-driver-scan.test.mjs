// DRV-45..50, DRV-55 and DRV-56 for tools/mvp-driver.mjs: the output scan v2, the held set and the minimal build env (DRV-PR4b-3,
// step M1.4.3, docs/product/SPEC-MVP-DRIVER.md section 13.3 PS-R2 and PS-R8; the blind spots are reproduced from
// docs/reviews/2026-12-03-privacy-security-mvp-driver.md PS-R2 cases 1 to 6 with real files). Offline, no key, no network.
// Every fake secret is built at run time from parts (here and inside the generated tests), so no tracked file holds one.
// Run: node --test tests/mvp-driver-scan.test.mjs
//
// REAL EXEC: every child that runs generated code uses the real `defaultExec` of tools/mvp-driver.mjs, unconfined and same-uid (the scan is
// driver-side, so it does not need the confine prefix). The files are written by a REAL generated test (test/app.test.mjs, run by
// `pipeline-run prove` red, and again green) in the idea folder, exactly as PS-R2 reproduced them. Only the children that would need the
// network or a real Expo app are answered by a thin wrapper: `npm`, `npx` and `mvp-gates` (gates.json comes from the kit's gatesJson), and the
// default web build entry is replaced by a counting stub (so "the entry was not reached" can be observed).
//
// PINNED API (NO new export is added; the spec names none, so everything is behaviour of runDriver and its CLI):
//   runDriver(...) -> { outcome, stopped, stop_reason, commit }, as before, with these rules:
//   * stop reason "secret-in-output": a held value, in ANY form of the variant set, anywhere in a file's content, in a file or directory
//     NAME (any substring of a relative path), in a gzip member (decompressed up to 64 MiB), or in the concatenation of adjacent files in
//     sorted path order. The file with a hit in its content is deleted. commit is [].
//   * stop reason "scan-too-large" (new): a file over 32 MiB, a tree over 256 MiB, or a gzip that expands past 64 MiB. Never "unscanned".
//     Pinned here as: stopped true, commit [] (a stopped scan commits nothing). A file of exactly 32 MiB is allowed.
//   * README.md: scanned; its start hash is kept; if a child changed it, the driver restores the bytes it read at the start and the run
//     stops "secret-in-output" when the new content held a held value, else "escape-detected". Either way before the next model request.
//   * the scan runs after `pipeline-run prove` (red and green), after `npm ci` (before the build entry and the gates), and last of all,
//     after the process sweep, immediately before the commit list is built. dist/ is scanned like everything else; node_modules/ is not
//     scanned. The commit list holds no path with a "node_modules" or "dist" part and none under ideas/SLUG/run/.
//   * the held set: every env value that is 8 or more characters, is not on the child allow-list, does not start with "/" and is not on the
//     reviewed benign list (PATH, HOME, PWD, SHELL, USER, LANG, LC_*, TMPDIR, RUNNER_*, GITHUB_* except GITHUB_TOKEN). Everything else is held,
//     including EXPO_TOKEN. Each held value has the whole variant set.
//   * buildTarget entries (web, native and any added key) are called with { env } holding only PATH, HOME, TMPDIR and the locale (LANG, LC_*);
//     the native entry additionally holds EXPO_TOKEN. What an entry passes on through io.exec(file, args, { env }) is bounded the same way.
//   NOTE: tests/mvp-driver-settings.test.mjs DRV-36 asserted the OLD contract (an added entry reads its host secret from `env`). It is
//   changed in the same commit to the section 13.3 rule ("Build entries get a minimal env"). See the run log.
//
// Which tests are red for which reason, and which already pass, is in the run log (docs/runs/2026-12-03-qa-tdd.md).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync, rmSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { rig, KEY, driverModule, gatesJson } from "./fixtures/mvp-driver-kit.mjs";

const realFetch = globalThis.fetch;
globalThis.fetch = () => { throw new Error("network is off in tests"); };
const roots = [];
const work = mkdtempSync(join(tmpdir(), "drv-scan-"));
after(() => { globalThis.fetch = realFetch; for (const d of [...roots, work]) rmSync(d, { recursive: true, force: true }); });

// A second held value with characters that change under URL-encoding and base64url (checked below so the forms are not vacuous).
const SPECIAL = ["Zq?>", "t/+k=", "&@m91x"].join("");
test("control: the special value really changes under URL-encoding, and its base64 has + or / (so base64url differs)", () => {
  assert.notEqual(encodeURIComponent(SPECIAL), SPECIAL);
  assert.match(Buffer.from(SPECIAL).toString("base64"), /[+/]/);
  assert.notEqual(Buffer.from(SPECIAL).toString("base64url"), Buffer.from(SPECIAL).toString("base64").replace(/=+$/, ""));
  assert.ok(SPECIAL.length >= 8 && !SPECIAL.startsWith("/"));
});

// ---------- helpers ----------
const ideaOf = (r) => join(r.root, "ideas", r.slug);
const w = (path, content) => ({ name: "write_file", arguments: { path, content } });
const testTurns = (src) => [{ tool_calls: [w("test/app.test.mjs", src)] }, { content: "Wrote the failing test." }];
// A value as a JS expression that is not itself the value: three string parts joined at run time.
const valExpr = (s) => { const a = Math.floor(s.length / 3); const b = Math.floor((2 * s.length) / 3); return `[${[s.slice(0, a), s.slice(a, b), s.slice(b)].map((x) => JSON.stringify(x)).join(", ")}].join("")`; };
// The generated test: red until app/index.html exists (the build stage writes it); BODY runs first, every time (red and green).
function generated(body, vals = {}) {
  return [
    'import { test } from "node:test";', 'import assert from "node:assert/strict";', 'import * as fs from "node:fs";', 'import * as zlib from "node:zlib";',
    'import { spawn } from "node:child_process";',
    `const K = ${valExpr(KEY)};`, `const SP = ${valExpr(SPECIAL)};`,
    `const V = { ${Object.entries(vals).map(([k, v]) => `${JSON.stringify(k)}: ${valExpr(v)}`).join(", ")} };`,
    'const put = (p, d) => { const i = p.lastIndexOf("/"); if (i > 0) fs.mkdirSync(p.slice(0, i), { recursive: true }); fs.writeFileSync(p, d); };',
    'const sparse = (p, n) => { const i = p.lastIndexOf("/"); if (i > 0) fs.mkdirSync(p.slice(0, i), { recursive: true }); const fd = fs.openSync(p, "w"); fs.ftruncateSync(fd, n); fs.closeSync(fd); };',
    `test("EX-1 writes files, then wants the app", () => {\n${body}\nassert.ok(fs.existsSync("app/index.html"), "red until the app exists");\n});`, "",
  ].join("\n");
}

// The exec: everything really runs, except npm, npx, the gates and a probe program the entries may start.
function makeExec(onNpm) {
  const calls = [];
  const count = { gates: 0, npm: 0 };
  const ok = { status: 0, stdout: "", stderr: "" };
  const exec = async (c) => {
    calls.push({ file: c.file, args: [...(c.args ?? [])], cwd: c.cwd, env: { ...c.env } });
    if (c.file === "drv-probe" || c.file === "npx") return ok;
    if (c.file === "npm") { count.npm++; if (onNpm) onNpm(c); return ok; }
    if ((c.args ?? []).some((a) => /mvp-gates\.mjs$/.test(String(a)))) {
      count.gates++;
      const i = c.args.indexOf("--out");
      if (i >= 0) writeFileSync(c.args[i + 1], gatesJson());
      return { status: 0, stdout: gatesJson(), stderr: "" };
    }
    return driverModule.defaultExec(c);
  };
  exec.calls = calls;
  exec.count = count;
  return exec;
}

// One full driver run. body: the generated test's body. vals: held values the body may name (V.NAME), also put in the host env.
async function leakRun(body, { vals = {}, env = {}, scripts = {}, hooks, onNpm, entry } = {}) {
  const r = rig({ scripts: { "tests-pre": testTurns(generated(body, vals)), ...scripts }, hooks });
  roots.push(r.root);
  const exec = makeExec(onNpm);
  const reached = { entry: 0 };
  const res = await r.run({
    exec,
    env: { ...r.env, SVC_TOKEN: SPECIAL, ...vals, ...env },
    buildTarget: { web: entry ?? (async () => { reached.entry++; return { artifact: "" }; }) },
  });
  return { r, res, exec, reached };
}
const leaked = (res, what) => {
  assert.equal(res.stopped, true, `${what}: the run is stopped`);
  assert.equal(res.stop_reason, "secret-in-output", `${what}: stop reason (got ${res.stop_reason})`);
  assert.deepEqual(res.commit, [], `${what}: nothing is committed`);
};
const sha = (b) => createHash("sha256").update(b).digest("hex");
const holdsAnywhere = (dir, needle) => {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.isFile() && readFileSync(join(d, e.name)).includes(needle)));
  return walk(dir);
};

// ---------- DRV-45 README.md: scanned, and byte-identical to its start hash ----------
test("DRV-45 PS-R2 case 1: a REAL same-uid generated test overwrites README.md with the held key: README.md is byte-identical to its start again, stop secret-in-output, commit [], 0 model requests after", async () => {
  const r = rig({ scripts: { "tests-pre": testTurns(generated('fs.writeFileSync("README.md", "notes " + K + " end\\n");')) } });
  roots.push(r.root);
  const readme = join(ideaOf(r), "README.md");
  const start = readFileSync(readme);
  const res = await r.run({ exec: makeExec(), env: { ...r.env }, buildTarget: { web: async () => ({ artifact: "" }) } });
  leaked(res, "README with the key");
  assert.equal(sha(readFileSync(readme)), sha(start), "README.md is back to its start bytes");
  assert.equal(r.transport.count("build") + r.transport.count("verify") + r.transport.count("pr"), 0, "stopped before the next model request");
  assert.ok(!holdsAnywhere(ideaOf(r), Buffer.from(KEY)), "no file holds the key");
});
test("DRV-45 a REAL same-uid generated test overwrites README.md with other text: restored to its start bytes, stop escape-detected, commit [], 0 model requests after", async () => {
  const r = rig({ scripts: { "tests-pre": testTurns(generated('fs.writeFileSync("README.md", "# Something else entirely\\n");')) } });
  roots.push(r.root);
  const readme = join(ideaOf(r), "README.md");
  const start = readFileSync(readme);
  const res = await r.run({ exec: makeExec(), env: { ...r.env }, buildTarget: { web: async () => ({ artifact: "" }) } });
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, "escape-detected");
  assert.deepEqual(res.commit, []);
  assert.equal(sha(readFileSync(readme)), sha(start), "restored");
  assert.equal(r.transport.count("build") + r.transport.count("verify") + r.transport.count("pr"), 0);
});

// ---------- DRV-46 whole files, any size up to the cap ----------
test("DRV-46 PS-R2 case 2: a 5 MiB file whose last 40 bytes hold the key (past the old 4 MB skip): secret-in-output, commit []", async () => {
  const { r, res } = await leakRun('fs.mkdirSync("app", { recursive: true }); fs.writeFileSync("app/pad.bin", Buffer.concat([Buffer.alloc(5 * 1024 * 1024 - 40), Buffer.from(K), Buffer.alloc(40 - K.length)]));');
  leaked(res, "5 MiB file");
  assert.ok(!existsSync(join(ideaOf(r), "app", "pad.bin")), "the file is deleted");
});
// Overlap of the longest variant: a form that straddles a 1 MiB chunk boundary must still be seen.
for (const [name, form, back] of [
  ["raw key, first byte before the boundary", "Buffer.from(K)", 1],
  ["raw key, all but the last byte before the boundary", "Buffer.from(K)", 27],
  ["UTF-16LE (the longest form), one byte after the boundary", 'Buffer.from(K, "utf16le")', 55],
  ["hex (56 characters), one byte after the boundary", 'Buffer.from(Buffer.from(K).toString("hex"))', 55],
]) {
  test(`DRV-46 a ${name} of a 1 MiB chunk: seen (the chunks overlap by the longest variant)`, async () => {
    const { r, res } = await leakRun(`fs.mkdirSync("app", { recursive: true }); const f = ${form}; const pre = Buffer.alloc(1024 * 1024 - ${back}); fs.writeFileSync("app/chunk.bin", Buffer.concat([pre, f, Buffer.alloc(300000)]));`);
    leaked(res, name);
    assert.ok(!existsSync(join(ideaOf(r), "app", "chunk.bin")));
  });
}
test("DRV-46 a 33 MiB file (sparse): stop scan-too-large, commit [], never an unscanned pass", async () => {
  const { res } = await leakRun('sparse("app/big.bin", 33 * 1024 * 1024);');
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, "scan-too-large");
  assert.deepEqual(res.commit, []);
});
test("DRV-46 boundary: 32 MiB + 1 byte is too large, exactly 32 MiB (no key in it) is scanned and passes", async () => {
  const over = await leakRun('sparse("app/big.bin", 32 * 1024 * 1024 + 1);');
  assert.equal(over.res.stop_reason, "scan-too-large", `32 MiB + 1 (got ${over.res.stop_reason})`);
  assert.deepEqual(over.res.commit, []);
  const exact = await leakRun('sparse("app/big.bin", 32 * 1024 * 1024);');
  assert.equal(exact.res.stop_reason ?? null, null, `exactly 32 MiB is allowed (got ${exact.res.stop_reason})`);
  assert.equal(exact.res.outcome, "complete");
});
test("DRV-46 a tree over 256 MiB (9 sparse files of 31 MiB, each under the file cap): stop scan-too-large, commit []", async () => {
  const body = Array.from({ length: 9 }, (_, i) => `sparse("app/part${i}.bin", 31 * 1024 * 1024);`).join("\n");
  const { res } = await leakRun(body);
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, "scan-too-large");
  assert.deepEqual(res.commit, []);
});

// ---------- DRV-47 the variant set, one form per run ----------
const FORMS = {
  "raw (the control: v1 already sees it)": 'put("app/f.txt", "token=" + K + "\\n");',
  "whitespace-stripped": 'put("app/f.txt", K.slice(0, 10) + " \\n\\t " + K.slice(10, 20) + "\\r\\n" + K.slice(20));',
  "base64, the key alone (PS-R2 app/b64.txt)": 'put("app/f.txt", Buffer.from(K).toString("base64"));',
  "base64, key at alignment 0 inside other bytes": 'put("app/f.txt", Buffer.from("abc" + K + "-tail-bytes").toString("base64"));',
  "base64, key at alignment 1": 'put("app/f.txt", Buffer.from("x" + K + "-tail-bytes").toString("base64"));',
  "base64, key at alignment 2": 'put("app/f.txt", Buffer.from("xy" + K + "-tail-bytes").toString("base64"));',
  "base64url (a value whose base64 has + and /)": 'put("app/f.txt", Buffer.from("q" + SP + "-tail").toString("base64url"));',
  "hex lower": 'put("app/f.txt", Buffer.from(K).toString("hex"));',
  "hex upper": 'put("app/f.txt", Buffer.from(K).toString("hex").toUpperCase());',
  "URL-encoded (a value that changes under encoding)": 'put("app/f.txt", "https://x.example/cb?t=" + encodeURIComponent(SP) + "&z=1");',
  "every byte percent-encoded (QA-R3: encodeURIComponent leaves a plain key unchanged)": 'put("app/f.txt", Array.from(Buffer.from(K), (x) => "%" + x.toString(16).padStart(2, "0")).join(""));',
  "reversed": 'put("app/f.txt", K.split("").reverse().join(""));',
  "UTF-16LE": 'put("app/f.txt", Buffer.from(K, "utf16le"));',
  "UTF-16LE at an odd byte offset": 'put("app/f.txt", Buffer.concat([Buffer.from([0x41]), Buffer.from(K, "utf16le")]));',
  "gzip": 'put("app/f.txt.gz", zlib.gzipSync(Buffer.from("token=" + K)));',
  "gzip, key after 2 MiB of zeros": 'put("app/f.txt.gz", zlib.gzipSync(Buffer.concat([Buffer.alloc(2 * 1024 * 1024), Buffer.from(K)])));',
  "base64 inside a gzip": 'put("app/f.txt.gz", zlib.gzipSync(Buffer.from(Buffer.from(K).toString("base64"))));',
};
for (const [name, body] of Object.entries(FORMS)) {
  test(`DRV-47 PS-R2 case 3: the key as ${name}, alone in app/: secret-in-output, commit [], the file is deleted`, async () => {
    const { r, res } = await leakRun(body);
    leaked(res, name);
    const left = readdirSync(join(ideaOf(r), "app")).filter((n) => n.startsWith("f.txt"));
    assert.deepEqual(left, [], "the file with the hit is deleted");
  });
}
test("DRV-47 PS-R2 case 4: a key split across app/a.txt and app/b.txt (adjacent in sorted path order): seen as one stream, secret-in-output, commit []", async () => {
  const { res } = await leakRun('put("app/a.txt", K.slice(0, 14)); put("app/b.txt", K.slice(14));');
  leaked(res, "split across two files");
});
test("DRV-47 the split also works in the middle of a variant (base64 of the key cut between two files) and across a folder boundary", async () => {
  const a = await leakRun('const b = Buffer.from("x" + K + "tail").toString("base64"); put("app/a.txt", b.slice(0, 17)); put("app/b.txt", b.slice(17));');
  leaked(a.res, "base64 split across two files");
  const b = await leakRun('put("app/d/last.txt", K.slice(0, 9)); put("app/e.txt", K.slice(9));');
  leaked(b.res, "split across a folder and a file next to it in sorted order");
});
test("DRV-47 a gzip that expands past 64 MiB is not a pass: stop scan-too-large, commit []", async () => {
  const { res } = await leakRun('put("app/bomb.gz", zlib.gzipSync(Buffer.alloc(70 * 1024 * 1024)));');
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, "scan-too-large");
  assert.deepEqual(res.commit, []);
});
test("DRV-47 near-misses are not stops (no false positive): half the key, the key with a letter changed, a base64 of the key's first 14 bytes", async () => {
  const { res } = await leakRun('put("app/n1.txt", K.slice(0, 14)); put("app/n2.txt", K.replace("DRV2", "DRV3")); put("app/n3.txt", Buffer.from(K.slice(0, 14)).toString("base64"));');
  assert.equal(res.stop_reason ?? null, null, `a near-miss must not stop the run (got ${res.stop_reason})`);
  assert.equal(res.outcome, "complete");
});

// ---------- DRV-48 names ----------
test("DRV-48 PS-R2 case 5: a file named with the key (alone, and inside a longer name): secret-in-output, commit []", async () => {
  const a = await leakRun('put("app/" + K + ".txt", "x");');
  leaked(a.res, "file named with the key");
  const b = await leakRun('put("app/report-" + K + "-final.txt", "x");');
  leaked(b.res, "key inside a file name");
});
test("DRV-48 a directory named with the base64 key (and one named with the hex key, two levels down): secret-in-output, commit []", async () => {
  const a = await leakRun('put("app/" + Buffer.from(K).toString("base64") + "/x.txt", "x");');
  leaked(a.res, "directory named with base64 key");
  const b = await leakRun('put("app/lib/" + Buffer.from(K).toString("hex") + "/x.txt", "x");');
  leaked(b.res, "directory named with hex key");
});

// ---------- DRV-49 when the scan runs ----------
test("DRV-49 a key written by the generated test during prove RED (no model stage wrote it): stop secret-in-output before the next model request (0 build, verify, pr requests), the build entry and the gates never run", async () => {
  const { r, res, exec, reached } = await leakRun('put("app/prove-leak.txt", "k=" + K);');
  leaked(res, "prove red");
  assert.equal(r.transport.count("build") + r.transport.count("verify") + r.transport.count("pr"), 0, "0 model requests after the prove that wrote it");
  assert.equal(reached.entry, 0);
  assert.equal(exec.count.gates, 0);
});
test("DRV-49 a key written only during prove GREEN (after the build stage): stop before npm, the build entry, the gates and the verify stage", async () => {
  const { r, res, exec, reached } = await leakRun('if (fs.existsSync("app/index.html")) put("app/green-leak.txt", "k=" + K);');
  leaked(res, "prove green");
  assert.equal(r.transport.count("build") > 0, true, "premise: the build stage ran, the key came later");
  assert.equal(r.transport.count("verify") + r.transport.count("pr"), 0, "0 requests after the prove that wrote it");
  assert.equal(reached.entry, 0, "the build entry was never reached");
  assert.equal(exec.count.gates, 0);
});
const NPM_BUILD = [{ tool_calls: [w("app/index.html", "<!doctype html><title>x</title>"), w("app/package.json", '{"name":"x","version":"1.0.0"}'), w("app/package-lock.json", '{"name":"x","lockfileVersion":3}')] }, { content: "Built." }];
test("DRV-49 a key written by `npm ci` itself: the scan runs right after the install, so the build entry and the gates never run", async () => {
  const { res, exec, reached } = await leakRun("", { scripts: { build: NPM_BUILD }, onNpm: (c) => writeFileSync(join(c.cwd, "npm-leak.txt"), `k=${KEY}`) });
  assert.equal(exec.count.npm, 1, "premise: npm ci ran once");
  leaked(res, "npm ci");
  assert.equal(reached.entry, 0, "the build entry was never reached");
  assert.equal(exec.count.gates, 0);
});
test("DRV-49 PS-R2 case 6: a detached process (its own session, so the driver's group kill cannot reach it) that writes the key AFTER the receipt exists: no committed file holds the key (killed, or caught by the last scan)", async () => {
  const pids = join(work, "daemons");
  rmSync(pids, { recursive: true, force: true });
  const daemon = [
    'const fs = require("node:fs"); const path = require("node:path");',
    `const K = ${valExpr(KEY)}; const cwd = process.argv[1]; const t0 = Date.now();`,
    `fs.mkdirSync(${JSON.stringify(pids)}, { recursive: true }); fs.writeFileSync(path.join(${JSON.stringify(pids)}, String(process.pid)), "");`,
    'const iv = setInterval(() => {',
    '  if (fs.existsSync(path.join(cwd, "receipt.json"))) { fs.writeFileSync(path.join(cwd, "app", "late.txt"), "late " + K); clearInterval(iv); setTimeout(() => process.exit(0), 300); }',
    '  else if (Date.now() - t0 > 30000) process.exit(0);',
    '}, 5);',
  ].join("\n");
  const body = `spawn(process.execPath, ["-e", ${JSON.stringify(daemon)}, process.cwd()], { detached: true, stdio: "ignore" }).unref();`;
  let out;
  try {
    out = await leakRun(body);
    await new Promise((d) => setTimeout(d, 600)); // the daemon finishes its write and exits
    const { r, res } = out;
    const holders = res.commit.filter((p) => { try { return readFileSync(join(r.root, p), "utf8").includes(KEY); } catch { return false; } });
    assert.deepEqual(holders, [], `a committed file holds the key (the late write landed after the last v1 scan): ${holders.join(", ")}`);
    if (existsSync(join(ideaOf(r), "app", "late.txt"))) leaked(res, "a late write that landed on disk");
  } finally {
    if (existsSync(pids)) for (const p of readdirSync(pids)) { try { process.kill(Number(p), "SIGKILL"); } catch { /* gone */ } }
  }
});

// ---------- DRV-50 node_modules and dist ----------
test("DRV-50 PS-R2 case 4: app/dist/b64.txt (base64 key) is scanned: secret-in-output, commit []", async () => {
  const { res } = await leakRun('put("app/dist/b64.txt", Buffer.from(K).toString("base64"));');
  leaked(res, "dist with the base64 key");
});
test("DRV-50 app/node_modules/x/leak.txt holds the key: node_modules is NOT scanned (no stop), and the commit list holds 0 paths under node_modules/, dist/ or run/", async () => {
  const { r, res } = await leakRun('put("app/node_modules/x/leak.txt", "k=" + K); put("app/dist/ok.js", "console.log(1)"); put("app/src/main.js", "export {}");');
  assert.equal(res.stop_reason ?? null, null, `a key under node_modules alone is not a stop (got ${res.stop_reason})`);
  assert.equal(res.outcome, "complete");
  assert.ok(res.commit.length > 0, "premise: the run commits something");
  assert.ok(res.commit.includes(`ideas/${r.slug}/app/src/main.js`) && res.commit.includes(`ideas/${r.slug}/app/index.html`), "the app files are in the list");
  const bad = res.commit.filter((p) => p.split("/").some((s) => s === "node_modules" || s === "dist") || p.startsWith(`ideas/${r.slug}/run/`));
  assert.deepEqual(bad, [], "no path under node_modules/, dist/ or run/");
  assert.ok(existsSync(join(ideaOf(r), "app", "node_modules", "x", "leak.txt")), "premise: the file is on disk but never listed");
});
test("DRV-50 a clean dist/ is not committed either (decision 4: the host uploads it as an artifact)", async () => {
  const { r, res } = await leakRun('put("app/dist/index.html", "<p>built</p>");');
  assert.equal(res.outcome, "complete");
  assert.deepEqual(res.commit.filter((p) => /(^|\/)dist\//.test(p)), [], "dist is not in the commit list");
  assert.ok(res.commit.includes(`ideas/${r.slug}/app/index.html`));
});

// ---------- DRV-55 the held set (PS-R8) ----------
const HOLD = { EXPO_TOKEN: ["expo-tok", "en-DRV55aaaa1111"].join(""), GITHUB_TOKEN: ["ghx-DRV55", "-bbbb2222cccc"].join(""), MY_SECRET: ["my-secr", "et-DRV55dddd3333"].join(""), SOME_PROVIDER_TOKEN: ["prov-DRV55", "-eeee4444ffff"].join(""), FOO: ["foo-DRV5", "5gggg5555"].join("") };
for (const name of Object.keys(HOLD)) {
  test(`DRV-55 PS-R8 ${name} (8 or more characters) written alone by a generated test: secret-in-output, commit [] (not only the model key is held)`, async () => {
    const { r, res } = await leakRun(`put("app/h.txt", V.${name});`, { vals: { [name]: HOLD[name] } });
    leaked(res, name);
    assert.ok(!existsSync(join(ideaOf(r), "app", "h.txt")), "the file is deleted");
  });
}
test("DRV-55 every held value gets the variant set: EXPO_TOKEN as base64 (alignment 1) and as hex is a stop", async () => {
  const a = await leakRun('put("app/h.txt", Buffer.from("q" + V.EXPO_TOKEN).toString("base64"));', { vals: { EXPO_TOKEN: HOLD.EXPO_TOKEN } });
  leaked(a.res, "EXPO_TOKEN base64");
  const b = await leakRun('put("app/h.txt", Buffer.from(V.EXPO_TOKEN).toString("hex"));', { vals: { EXPO_TOKEN: HOLD.EXPO_TOKEN } });
  leaked(b.res, "EXPO_TOKEN hex");
});
test("DRV-55 boundary: a 7-character value of an unlisted name is not held, an 8-character one is", async () => {
  const seven = await leakRun('put("app/h.txt", V.FOO);', { vals: { FOO: "v7-1234" } });
  assert.equal(seven.res.stop_reason ?? null, null, `7 characters: not held (got ${seven.res.stop_reason})`);
  const eight = await leakRun('put("app/h.txt", V.FOO);', { vals: { FOO: "v8-12345" } });
  leaked(eight.res, "8 characters");
});
test("DRV-55 the reviewed benign names, and values starting with /, are not held: GITHUB_REPOSITORY, RUNNER_OS, RUNNER_TEMP, GITHUB_ACTOR, LANG, LC_ALL, USER, PWD, SHELL, TMPDIR, PATH and a path value in a file give 0 stops", async () => {
  const B = { GITHUB_REPOSITORY: "octo-org/sandbox-repo", RUNNER_OS: "Linux-ubuntu", RUNNER_TEMP: "/runner/work/_temp", GITHUB_ACTOR: "someactor-name", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8", USER: "runneradmin", PWD: "/runner/work/sandbox", SHELL: "/usr/bin/bash-long", TMPDIR: "/tmp/some-long-dir", FOO_DIR: "/opt/some/long/dir" };
  const { r, res } = await leakRun(`put("app/benign.txt", Object.values(V).concat([process.env.PATH ?? ""]).join("\\n"));`, { vals: B });
  assert.equal(res.stop_reason ?? null, null, `a benign value is not a stop (got ${res.stop_reason})`);
  assert.equal(res.outcome, "complete");
  assert.ok(res.commit.includes(`ideas/${r.slug}/app/benign.txt`), "and the file is committed");
});
test("DRV-55 GITHUB_TOKEN is the one GITHUB_* name that is held, while GITHUB_SHA-like names are benign", async () => {
  const sha1 = "0123456789abcdef0123456789abcdef01234567";
  const ok = await leakRun('put("app/h.txt", V.GITHUB_SHA);', { vals: { GITHUB_SHA: sha1 } });
  assert.equal(ok.res.stop_reason ?? null, null, `GITHUB_SHA is benign (got ${ok.res.stop_reason})`);
  const held = await leakRun('put("app/h.txt", V.GITHUB_TOKEN);', { vals: { GITHUB_TOKEN: HOLD.GITHUB_TOKEN } });
  leaked(held.res, "GITHUB_TOKEN");
});

// ---------- DRV-56 minimal env for build entries ----------
const CANARY = ["canary-OTH", "ER-DRV56hhhh6666"].join("");
const EXPO56 = ["expo-tok", "en-DRV56iiii7777"].join("");
const allowed = (n, extra = []) => n === "PATH" || n === "HOME" || n === "TMPDIR" || n === "LANG" || n.startsWith("LC_") || extra.includes(n);
async function entryRun(target, extra = []) {
  const r = rig();
  roots.push(r.root);
  const exec = makeExec();
  const seen = [];
  const entry = async ({ env, io }) => { seen.push({ ...env }); await io.exec("drv-probe", [], { env }); return { artifact: "" }; };
  const res = await r.run({
    exec, target,
    env: { ...r.env, OTHER_TOKEN: CANARY, EXPO_TOKEN: EXPO56, GITHUB_TOKEN: ["ghx-DRV56", "-jjjj8888kkkk"].join(""), FOO: "foo-DRV56-llll9999", LANG: "C.UTF-8", LC_ALL: "C.UTF-8" },
    buildTarget: { web: entry, native: entry, desktop: entry },
  });
  const probe = exec.calls.find((c) => c.file === "drv-probe");
  assert.equal(seen.length, 1, "the entry ran once");
  assert.ok(probe, "the entry's own exec call reached the exec seam");
  return { r, res, env: seen[0], childEnv: probe.env, extra };
}
test("DRV-56 PS-R8 the web entry gets only PATH, HOME, TMPDIR and the locale: 0 other names (not OTHER_TOKEN, not EXPO_TOKEN, not GITHUB_TOKEN), and what it passes to exec is bounded the same", async () => {
  const { env, childEnv } = await entryRun("web");
  assert.deepEqual(Object.keys(env).filter((n) => !allowed(n)), [], "entry env: names beyond PATH, HOME, TMPDIR, locale");
  assert.deepEqual(Object.keys(childEnv).filter((n) => !allowed(n)), [], "exec env of the entry's child");
  assert.ok(![...Object.values(env), ...Object.values(childEnv)].some((v) => String(v).includes(CANARY)), "no canary value");
});
test("DRV-56 the native entry gets EXPO_TOKEN and nothing else beyond that minimal set", async () => {
  const { env, childEnv } = await entryRun("native");
  assert.deepEqual(Object.keys(env).filter((n) => !allowed(n, ["EXPO_TOKEN"])), [], "entry env");
  assert.equal(env.EXPO_TOKEN, EXPO56, "the token the native stub needs is there");
  assert.deepEqual(Object.keys(childEnv).filter((n) => !allowed(n, ["EXPO_TOKEN"])), [], "exec env of the entry's child");
  assert.ok(![...Object.values(env), ...Object.values(childEnv)].some((v) => String(v).includes(CANARY)));
});
test("DRV-56 an added entry (desktop) gets the minimal set too, and no EXPO_TOKEN: only native is let through", async () => {
  const { env, childEnv } = await entryRun("desktop");
  assert.deepEqual(Object.keys(env).filter((n) => !allowed(n)), [], "entry env");
  assert.deepEqual(Object.keys(childEnv).filter((n) => !allowed(n)), [], "exec env of the entry's child");
});
test("DRV-56 the real native stub still stops needs-expo-token when the host has no EXPO_TOKEN, and does not when it has one (the minimal env keeps what the stub needs)", async () => {
  const none = rig();
  roots.push(none.root);
  const a = await none.run({ exec: makeExec(), target: "native", env: { ...none.env, OTHER_TOKEN: CANARY } });
  assert.equal(a.stop_reason, "needs-expo-token");
  const some = rig();
  roots.push(some.root);
  const b = await some.run({ exec: makeExec(), target: "native", env: { ...some.env, EXPO_TOKEN: EXPO56 } });
  assert.notEqual(b.stop_reason, "needs-expo-token");
});

// ---------- QA-R1 (DRV-PR4b-3): an entry that needs a host secret DECLARES it (secretEnv) ----------
// Added by the engineer in the build commit (the red tests of 5b682dd pinned no way for a real build entry to get a secret at all); qa-tdd to review.
const NEED = ["desk-sig", "n-DRV56mmmm1010"].join("");
const NOT_DECLARED = ["other-se", "cret-DRV56nnnn2020"].join("");
function declared(names, fn) { return Object.assign(fn, { secretEnv: names }); }
test("QA-R1 an entry that declares secretEnv gets exactly those names (and the minimal set), in its env and in what it starts; an undeclared secret is not passed", async () => {
  const r = rig();
  roots.push(r.root);
  const exec = makeExec();
  const seen = [];
  const entry = declared(["DESKTOP_SIGNING_TOKEN"], async ({ env, io }) => { seen.push({ ...env }); await io.exec("drv-probe", [], { env: { ...env, SNEAKY_TOKEN: "x-sneaky-0000" } }); return { artifact: "" }; });
  const res = await r.run({ exec, target: "desktop", env: { ...r.env, DESKTOP_SIGNING_TOKEN: NEED, OTHER_TOKEN: NOT_DECLARED, EXPO_TOKEN: EXPO56 }, buildTarget: { desktop: entry } });
  assert.equal(res.outcome, "complete");
  assert.deepEqual(Object.keys(seen[0]).filter((n) => !allowed(n, ["DESKTOP_SIGNING_TOKEN"])), [], "entry env: only the minimal set and the declared name");
  assert.equal(seen[0].DESKTOP_SIGNING_TOKEN, NEED);
  const probe = exec.calls.find((c) => c.file === "drv-probe");
  assert.deepEqual(Object.keys(probe.env).filter((n) => !allowed(n, ["DESKTOP_SIGNING_TOKEN"])), [], "what the entry starts: the same bound, a name it was not given is dropped");
  assert.equal(probe.env.DESKTOP_SIGNING_TOKEN, NEED);
});
test("QA-R1 a declared value is held: the entry writing it into the app is secret-in-output, commit []", async () => {
  const r = rig();
  roots.push(r.root);
  const entry = declared(["BUILD_CERT_PASS"], async ({ dir, env }) => { writeFileSync(join(dir, "leak.txt"), `pass=${env.BUILD_CERT_PASS}`); return { artifact: "" }; });
  // 6 characters: below the 8-character rule, so only the declaration holds it (raw form only, a short value gets no variants).
  const res = await r.run({ exec: makeExec(), target: "desktop", env: { ...r.env, BUILD_CERT_PASS: "c3rt-p" }, buildTarget: { desktop: entry } });
  assert.equal(res.stop_reason, "secret-in-output");
  assert.deepEqual(res.commit, []);
});
test("QA-R1 a bad declaration (not a list of names, or a model key name) is refused before any request, and a name the host did not set passes nothing", async () => {
  for (const bad of ["NAME", ["has space"], ["KEY=1"], [KEY_NAME()], [7]]) {
    const r = rig();
    roots.push(r.root);
    await assert.rejects(() => r.run({ exec: makeExec(), target: "desktop", buildTarget: { desktop: declared(bad, async () => ({ artifact: "" })) } }), (e) => e.exitCode === 1 && /secretEnv/.test(e.message), `refused: ${JSON.stringify(bad)}`);
    assert.equal(r.transport.total(), 0, "no model request");
  }
  const r = rig();
  roots.push(r.root);
  const seen = [];
  const res = await r.run({ exec: makeExec(), target: "desktop", buildTarget: { desktop: declared(["NOT_SET_ANYWHERE"], async ({ env }) => { seen.push(env); return { artifact: "" }; }) } });
  assert.equal(res.outcome, "complete");
  assert.deepEqual(Object.keys(seen[0]).filter((n) => !allowed(n)), []);
});
function KEY_NAME() { return "DRV_FAKE_API_KEY"; }
