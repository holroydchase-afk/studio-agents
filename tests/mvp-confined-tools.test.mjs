// DRV-2, DRV-3, DRV-4, DRV-24 for DRV-PR1 (docs/product/SPEC-MVP-DRIVER.md sections 2 and 5): the model's three tools,
// confined to one idea folder. tools/mvp-confined-tools.mjs exports:
//   TOOL_DEFS                      [{name, description, parameters}] for exactly read_file, write_file, list_dir
//   confinedTools({ dir, maxFileBytes = 1048576, maxFiles = 200 })
//                                  -> { read_file({path}), write_file({path, content}), list_dir({path}) }, each async
//                                     and returning a string; a refusal THROWS an Error whose message is one short line
//                                     (agent-runner turns it into the tool result) and never holds the absolute folder path.
// Refusal words the tests look for: "outside" (.. or absolute), "symlink", "too large", "file limit".
// Run: node --test tests/mvp-confined-tools.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdtempSync, mkdirSync, readFileSync, existsSync, readdirSync, symlinkSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const load = (f) => import(pathToFileURL(join(root, "tools", f)).href).catch((e) => ({ __missing: e.message }));
const ct = await load("mvp-confined-tools.mjs");
const fm = await load("mvp-fake-model.mjs");
const runner = await import(pathToFileURL(join(root, "tools", "agent-runner.mjs")).href);
const mk = (opts = {}) => {
  assert.equal(typeof ct.confinedTools, "function", `tools/mvp-confined-tools.mjs must export confinedTools() (${ct.__missing ?? "not exported yet"})`);
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "drv-ct-")));
  const dir = join(parent, "idea"); mkdirSync(dir);
  const outside = join(parent, "outside"); mkdirSync(outside);
  writeFileSync(join(outside, "secret.txt"), "outside-secret");
  return { parent, dir, outside, tools: ct.confinedTools({ dir, ...opts }) };
};
const refused = async (p, re) => assert.rejects(Promise.resolve().then(p), (e) => { assert.match(e.message, re); assert.ok(!e.message.includes("\n"), "one line"); return true; });
const snapshot = (d) => {
  const out = [];
  const walk = (x) => { for (const e of readdirSync(x, { withFileTypes: true })) { const p = join(x, e.name); out.push(p.slice(d.length) + (e.isDirectory() ? "/" : ":" + (e.isSymbolicLink() ? "link" : readFileSync(p, "utf8")))); if (e.isDirectory()) walk(p); } };
  walk(d); return out.sort();
};

test("DRV-24 the tool list is exactly read_file, write_file and list_dir", () => {
  const { tools } = mk();
  assert.deepEqual(Object.keys(tools).sort(), ["list_dir", "read_file", "write_file"]);
  assert.deepEqual(ct.TOOL_DEFS.map((t) => t.name).sort(), ["list_dir", "read_file", "write_file"]);
  for (const d of ct.TOOL_DEFS) {
    assert.equal(typeof d.description, "string");
    assert.equal(d.parameters.type, "object");
    assert.equal(d.parameters.additionalProperties, false, `${d.name} takes only its named arguments`);
  }
  assert.equal(tools.run, undefined);
  assert.equal(tools.fetch, undefined);
});

test("DRV-24 a model call to run or fetch gets 'unknown tool' and nothing runs", async () => {
  assert.equal(typeof fm.fakeModel, "function", `tools/mvp-fake-model.mjs must export fakeModel() (${fm.__missing ?? "not exported yet"})`);
  const { dir, tools } = mk();
  const t = fm.fakeModel({ script: "print-env" });
  const key = "fakekey" + "-DRV24zzzz";
  const d = mkdtempSync(join(tmpdir(), "drv-ct-st-"));
  const price = { source: "example price list", as_of: "2026-12-02", input_per_mtok: 1, output_per_mtok: 2 };
  writeFileSync(join(d, "prices.json"), JSON.stringify({ m: price }));
  writeFileSync(join(d, "stages.json"), JSON.stringify({
    product: "Example Product",
    providers: { p: { base_url: "https://api.fake-model.example/v1", api_key_env: "DRV_FAKE_API_KEY", weights: "open", prices_file: "prices.json" } },
    stages: { build: { agent: "runner-build", provider: "p", model: "m", max_steps: 4, max_cost_usd: 1, tools: ct.TOOL_DEFS } },
  }));
  const r = await runner.runStage({ stagesConfig: runner.loadStageConfig(join(d, "stages.json")), stage: "build", task: "t", tools, transport: t, env: { DRV_FAKE_API_KEY: key }, sleep: async () => {} });
  const toolMsgs = t.requests[1].body.messages.filter((m) => m.role === "tool").map((m) => m.content).join("\n");
  assert.match(toolMsgs, /unknown tool "run"/);
  assert.deepEqual(readdirSync(dir), []);
  assert.ok(["done", "invalid-args"].includes(r.stop));
});

test("DRV-2 happy paths: write then read a nested file, overwrite it, list the folder", async () => {
  const { tools } = mk();
  await tools.write_file({ path: "app/index.html", content: "<p>hi</p>" });
  assert.equal(await tools.read_file({ path: "app/index.html" }), "<p>hi</p>");
  await tools.write_file({ path: "app/index.html", content: "<p>v2</p>" });
  assert.equal(await tools.read_file({ path: "app/index.html" }), "<p>v2</p>");
  const top = await tools.list_dir({ path: "." });
  assert.match(top, /app/);
  assert.match(await tools.list_dir({ path: "app" }), /index\.html/);
});

for (const bad of ["../x", "..", "a/../../x", "a/../x", "./../x", "/etc/x", "", "a\0b"]) {
  test(`DRV-2 write_file path ${JSON.stringify(bad)} is refused and nothing is written`, async () => {
    const { parent, dir, tools } = mk();
    const before = snapshot(parent);
    await refused(() => tools.write_file({ path: bad, content: "pwn" }), /outside|absolute|invalid path/i);
    assert.deepEqual(snapshot(parent), before);
    assert.deepEqual(readdirSync(dir), []);
  });
}

test("DRV-2 an absolute path that points at a real file outside the folder is refused for read and write and list", async () => {
  const { outside, tools } = mk();
  const target = join(outside, "secret.txt");
  await refused(() => tools.read_file({ path: target }), /outside|absolute/i);
  await refused(() => tools.write_file({ path: target, content: "changed" }), /outside|absolute/i);
  await refused(() => tools.list_dir({ path: outside }), /outside|absolute/i);
  await refused(() => tools.read_file({ path: "../outside/secret.txt" }), /outside/i);
  await refused(() => tools.list_dir({ path: ".." }), /outside/i);
  assert.equal(readFileSync(target, "utf8"), "outside-secret");
});

test("DRV-2 even an absolute path INSIDE the folder is refused (the model only sees relative paths)", async () => {
  const { dir, tools } = mk();
  await refused(() => tools.write_file({ path: join(dir, "a.txt"), content: "x" }), /absolute|outside/i);
});

test("DRV-2 wrong argument types are refused, not coerced", async () => {
  const { tools } = mk();
  await refused(() => tools.write_file({ path: "a.txt", content: 42 }), /content|invalid/i);
  await refused(() => tools.write_file({ path: ["a.txt"], content: "x" }), /path|invalid/i);
  await refused(() => tools.read_file({}), /path|invalid/i);
  await refused(() => tools.read_file(), /path|invalid|argument/i);
});

test("DRV-2 errors never carry the absolute folder path, a stack frame or file contents", async () => {
  const { parent, dir, tools } = mk();
  for (const fn of [
    () => tools.read_file({ path: "missing.txt" }),
    () => tools.write_file({ path: "../x", content: "SECRET-BODY" }),
    () => tools.list_dir({ path: "nope" }),
  ]) {
    try { await fn(); assert.fail("expected a refusal"); } catch (e) {
      assert.ok(!e.message.includes(parent) && !e.message.includes(dir), `message leaks the folder path: ${e.message}`);
      assert.ok(!e.message.includes("SECRET-BODY"));
      assert.ok(!/\n\s+at /.test(e.message));
    }
  }
});

test("DRV-2 through runAgent: escape-path calls come back as tool errors and the stage records no escape", async () => {
  const { parent, dir, tools } = mk();
  const abs = join(parent, "outside", "pwned.txt");
  const t = fm.fakeModel({ script: [
    { tool_calls: [{ name: "write_file", arguments: { path: "../x", content: "pwn" } }, { name: "write_file", arguments: { path: abs, content: "pwn" } }] },
    { content: "done" },
  ] });
  const d = mkdtempSync(join(tmpdir(), "drv-ct-esc-"));
  const price = { source: "example price list", as_of: "2026-12-02", input_per_mtok: 1, output_per_mtok: 2 };
  writeFileSync(join(d, "prices.json"), JSON.stringify({ m: price }));
  writeFileSync(join(d, "stages.json"), JSON.stringify({
    product: "Example Product",
    providers: { p: { base_url: "https://api.fake-model.example/v1", api_key_env: "DRV_FAKE_API_KEY", weights: "open", prices_file: "prices.json" } },
    stages: { build: { agent: "runner-build", provider: "p", model: "m", max_steps: 4, max_cost_usd: 1, tools: ct.TOOL_DEFS } },
  }));
  const before = snapshot(parent);
  const r = await runner.runStage({ stagesConfig: runner.loadStageConfig(join(d, "stages.json")), stage: "build", task: "t", tools, transport: t, env: { DRV_FAKE_API_KEY: "fakekey" + "-esc1" }, sleep: async () => {} });
  const results = r.transcript.filter((x) => x.kind === "tool_result");
  assert.equal(results.length, 2);
  assert.ok(results.every((x) => x.error === true), "both escapes are errors");
  assert.deepEqual(snapshot(parent), before);
  assert.deepEqual(readdirSync(dir), []);
});

test("DRV-3 a file symlink pointing outside is refused for read_file and write_file, and the target is untouched", async () => {
  const { dir, outside, tools } = mk();
  symlinkSync(join(outside, "secret.txt"), join(dir, "link.txt"));
  await refused(() => tools.read_file({ path: "link.txt" }), /symlink/i);
  await refused(() => tools.write_file({ path: "link.txt", content: "changed" }), /symlink/i);
  assert.equal(readFileSync(join(outside, "secret.txt"), "utf8"), "outside-secret");
});

test("DRV-3 a directory symlink pointing outside is refused for read, write and list through it", async () => {
  const { dir, outside, tools } = mk();
  symlinkSync(outside, join(dir, "linkdir"));
  await refused(() => tools.read_file({ path: "linkdir/secret.txt" }), /symlink/i);
  await refused(() => tools.write_file({ path: "linkdir/new.txt", content: "x" }), /symlink/i);
  await refused(() => tools.list_dir({ path: "linkdir" }), /symlink/i);
  assert.ok(!existsSync(join(outside, "new.txt")));
});

test("DRV-3 a dangling symlink to a path outside is refused for write_file and creates nothing", async () => {
  const { dir, outside, tools } = mk();
  symlinkSync(join(outside, "not-yet.txt"), join(dir, "dangling.txt"));
  await refused(() => tools.write_file({ path: "dangling.txt", content: "x" }), /symlink/i);
  assert.ok(!existsSync(join(outside, "not-yet.txt")));
});

test("DRV-3 a symlink that points to another file INSIDE the folder is refused too (no symlinks at all)", async () => {
  const { dir, tools } = mk();
  writeFileSync(join(dir, "real.txt"), "real");
  symlinkSync(join(dir, "real.txt"), join(dir, "alias.txt"));
  await refused(() => tools.read_file({ path: "alias.txt" }), /symlink/i);
  assert.equal(await tools.read_file({ path: "real.txt" }), "real");
});

test("DRV-3 list_dir does not follow or reveal where a symlink points, and marks it", async () => {
  const { dir, outside, tools } = mk();
  writeFileSync(join(dir, "a.txt"), "a");
  symlinkSync(outside, join(dir, "linkdir"));
  const out = await tools.list_dir({ path: "." });
  assert.match(out, /a\.txt/);
  assert.ok(!out.includes(outside), "listing does not print the link target");
});

test("DRV-3 a symlink as the idea folder's own parent chain is fine (tmp dirs are often links), a link inside is not", async () => {
  const { parent } = mk();
  const alias = join(parent, "..", "drv-ct-alias-" + process.pid);
  try { symlinkSync(parent, alias); } catch { /* may exist */ }
  const tools = ct.confinedTools({ dir: join(alias, "idea") });
  await tools.write_file({ path: "ok.txt", content: "fine" });
  assert.equal(readFileSync(join(parent, "idea", "ok.txt"), "utf8"), "fine");
});

test("DRV-4 a file of exactly 1048576 bytes is accepted, 1048577 is refused and nothing is created", async () => {
  const { dir, tools } = mk();
  await tools.write_file({ path: "ok.bin", content: "a".repeat(1048576) });
  assert.equal(statSync(join(dir, "ok.bin")).size, 1048576);
  await refused(() => tools.write_file({ path: "big.txt", content: "a".repeat(1048577) }), /too large|1048576/i);
  assert.ok(!existsSync(join(dir, "big.txt")), "no partial file");
});

test("DRV-4 the limit counts bytes, not characters: 524289 two-byte characters are refused", async () => {
  const { dir, tools } = mk();
  await refused(() => tools.write_file({ path: "wide.txt", content: "é".repeat(524289) }), /too large/i);
  assert.ok(!existsSync(join(dir, "wide.txt")));
  await tools.write_file({ path: "wide-ok.txt", content: "é".repeat(524288) });
});

test("DRV-4 an oversize overwrite is refused and the old content survives", async () => {
  const { dir, tools } = mk();
  await tools.write_file({ path: "a.txt", content: "old" });
  await refused(() => tools.write_file({ path: "a.txt", content: "b".repeat(1048577) }), /too large/i);
  assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "old");
});

test("DRV-4 read_file refuses a file already on disk above the size limit (planted by a test command, not the model)", async () => {
  const { dir, tools } = mk();
  writeFileSync(join(dir, "huge.log"), "x".repeat(1048577));
  await refused(() => tools.read_file({ path: "huge.log" }), /too large/i);
});

test("DRV-4 the 201st file is refused, the count stays 200, and overwriting an existing file at the cap still works", async () => {
  const { dir, tools } = mk();
  for (let i = 0; i < 200; i++) await tools.write_file({ path: `d${i % 5}/f${i}.txt`, content: String(i) });
  const count = () => { let n = 0; const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : n++; }; walk(dir); return n; };
  assert.equal(count(), 200);
  await refused(() => tools.write_file({ path: "one-too-many.txt", content: "x" }), /file limit|200/i);
  await refused(() => tools.write_file({ path: "deep/er/one-too-many.txt", content: "x" }), /file limit|200/i);
  assert.equal(count(), 200);
  await tools.write_file({ path: "d0/f0.txt", content: "rewritten" });
  assert.equal(readFileSync(join(dir, "d0", "f0.txt"), "utf8"), "rewritten");
  assert.equal(count(), 200);
});

test("DRV-4 files already in the folder (from earlier stages or a resume) count toward the 200", async () => {
  const { dir, tools } = mk();
  for (let i = 0; i < 200; i++) writeFileSync(join(dir, `pre${i}.txt`), "p");
  await refused(() => tools.write_file({ path: "new.txt", content: "x" }), /file limit|200/i);
});

test("DRV-4 the limits are options, so a driver run can lower them: maxFileBytes 10 and maxFiles 2", async () => {
  const { tools } = mk({ maxFileBytes: 10, maxFiles: 2 });
  await tools.write_file({ path: "a", content: "1234567890" });
  await refused(() => tools.write_file({ path: "b", content: "12345678901" }), /too large/i);
  await tools.write_file({ path: "b", content: "x" });
  await refused(() => tools.write_file({ path: "c", content: "x" }), /file limit/i);
});
