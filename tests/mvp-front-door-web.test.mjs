// FDS-22 / M2.1 (docs/product/SPEC-FRONT-DOOR-SCREENS.md): the front-door contract must be browser-safe.
// Written by qa-tdd before the build; red until tools/secret-patterns.mjs exists and Buffer/process are gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as fd from "../tools/mvp-front-door.mjs";
import * as intake from "../tools/mvp-intake.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ENTRY = resolve(here, "../tools/mvp-front-door.mjs");
const NODE_ONLY = /^(node:)?(fs|fs\/promises|path|url|os|child_process|process|buffer|crypto|util|module|worker_threads)$/;
const TOO_LONG = "That is too long. Keep it to a few sentences.";

// Static imports, re-exports and dynamic import("literal") of one source file.
function specifiers(src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
  const out = new Set();
  for (const m of code.matchAll(/\b(?:import|export)\s*(?:[\w*${}\s,]*?\s*from\s*)?["']([^"']+)["']/g)) out.add(m[1]);
  for (const m of code.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) out.add(m[1]);
  for (const m of code.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)) out.add(m[1]);
  return [...out];
}

function graph(entry) {
  const seen = new Map();
  const walk = (file) => {
    if (seen.has(file)) return;
    const specs = specifiers(readFileSync(file, "utf8"));
    seen.set(file, specs);
    for (const s of specs) if (s.startsWith(".")) walk(resolve(dirname(file), s));
  };
  walk(entry);
  return seen;
}

test("FDS-22 the import graph of mvp-front-door.mjs has no node:fs, node:path or node:url, directly or transitively", () => {
  const g = graph(ENTRY);
  const bad = [];
  for (const [file, specs] of g) for (const s of specs) if (NODE_ONLY.test(s)) bad.push(`${file.replace(resolve(here, ".."), "")} imports ${s}`);
  assert.deepEqual(bad, []);
});

test("FDS-22 the front door takes its secret patterns from tools/secret-patterns.mjs, a pure module with no imports", () => {
  const file = resolve(here, "../tools/secret-patterns.mjs");
  assert.ok(existsSync(file), "tools/secret-patterns.mjs must exist");
  const src = readFileSync(file, "utf8");
  assert.deepEqual(specifiers(src), [], "the pattern module must import nothing");
  assert.doesNotMatch(src, /\b(process|Buffer|console|require)\b/, "the pattern module must not touch process, Buffer, console or require");
  assert.ok(graph(ENTRY).get(ENTRY).some((s) => /secret-patterns\.mjs$/.test(s)), "mvp-front-door.mjs must import it");
});

test("FDS-22 mvp-intake.mjs still exports SECRET_LINE, and it is the same list the pure module exports", async () => {
  const pure = await import(pathToFileURL(resolve(here, "../tools/secret-patterns.mjs")).href);
  assert.ok(Array.isArray(pure.SECRET_LINE) && pure.SECRET_LINE.length > 0);
  assert.equal(intake.SECRET_LINE, pure.SECRET_LINE, "re-exported, not copied");
  assert.ok(intake.SECRET_LINE.every((re) => re instanceof RegExp));
});

test("FDS-22 mvp-front-door.mjs source does not use Buffer", () => {
  const code = readFileSync(ENTRY, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");
  assert.doesNotMatch(code, /\bBuffer\b/);
});

// Load the real module graph in a vm context that has neither Buffer nor process (a browser-like global),
// with only TextEncoder provided, then run restate there. Node builtins cannot be linked.
function inBrowserLikeContext(inputs) {
  const script = `
    import vm from "node:vm";
    import { readFileSync } from "node:fs";
    import { fileURLToPath, pathToFileURL } from "node:url";
    import { resolve, dirname } from "node:path";
    const entry = ${JSON.stringify(ENTRY)};
    const inputs = ${JSON.stringify(inputs)};
    const ctx = vm.createContext({ TextEncoder, TextDecoder, URL });
    const mods = new Map();
    const load = (file) => {
      if (mods.has(file)) return mods.get(file);
      const m = new vm.SourceTextModule(readFileSync(file, "utf8"), { context: ctx, identifier: pathToFileURL(file).href });
      mods.set(file, m);
      return m;
    };
    const linker = (spec, ref) => {
      if (!spec.startsWith(".")) throw new Error("cannot link " + spec + " in a browser-like context");
      return load(resolve(dirname(fileURLToPath(ref.identifier)), spec));
    };
    const out = { typeofBuffer: vm.runInContext("typeof Buffer", ctx), typeofProcess: vm.runInContext("typeof process", ctx) };
    try {
      const m = load(entry);
      await m.link(linker);
      await m.evaluate();
      out.results = inputs.map((s) => { const r = m.namespace.restate(s); return { ok: r.ok, kind: r.kind, reason: r.reason }; });
    } catch (e) { out.error = String(e && e.message || e); }
    process.stdout.write(JSON.stringify(out));
  `;
  const r = spawnSync(process.execPath, ["--experimental-vm-modules", "--no-warnings", "--input-type=module", "-e", script], { encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const bytes = (s) => new TextEncoder().encode(s).length;
// The real limit is MAX_BYTES = 20480 (FD-6 pins 20480 ok, 20481 refused). The spec line says "20,001 bytes", which is
// under the limit and would be accepted today: filed as QA-R1. The tests use the real boundary, 20481.
const A20001 = "a".repeat(20481);
const E20001 = "é".repeat(10240) + "a"; // 10,241 characters but 20,481 bytes: counts bytes, not characters
const A20480 = "a".repeat(20480);
const E20480 = "é".repeat(10240);

test("FDS-22 baseline: the size cases are what the test says they are, and restate in Node already agrees", () => {
  assert.equal(bytes(A20001), 20481);
  assert.equal(bytes(E20001), 20481);
  assert.equal(bytes(A20480), 20480);
  assert.equal(bytes(E20480), 20480);
  assert.equal(fd.restate(A20001).reason, TOO_LONG);
  assert.equal(fd.restate(E20001).reason, TOO_LONG);
  assert.equal(fd.restate(A20480).ok, true);
  assert.equal(fd.restate(E20480).ok, true);
});

test("FDS-22 restate runs with no Buffer and no process: 20,481 bytes (one over the limit) gives the too-long refusal, 20,480 bytes is still ok", () => {
  const out = inBrowserLikeContext([A20001, E20001, A20480, E20480, "A tiny app for my dad."]);
  assert.equal(out.typeofBuffer, "undefined");
  assert.equal(out.typeofProcess, "undefined");
  assert.equal(out.error, undefined, `the module must load and run without Buffer, process or node builtins: ${out.error}`);
  const [a, e, a2, e2, small] = out.results;
  assert.deepEqual({ ok: a.ok, kind: a.kind, reason: a.reason }, { ok: false, kind: "too-long", reason: TOO_LONG });
  assert.deepEqual({ ok: e.ok, kind: e.kind, reason: e.reason }, { ok: false, kind: "too-long", reason: TOO_LONG });
  assert.equal(a2.ok, true);
  assert.equal(e2.ok, true);
  assert.equal(small.ok, true);
});

// createFile contract: it resolves true when it created the file; only a literal false means "already exists".
function fakeIo(createFile) {
  const files = new Map();
  const calls = [];
  const io = {
    exists: async (p) => files.has(p),
    writeFile: async (p, t) => { files.set(p, t); },
    readFile: async (p) => files.get(p) ?? null,
    createFile: async (p, t) => {
      calls.push(p);
      const r = createFile(p, calls.length);
      if (r !== false) files.set(p, t);
      return r;
    },
  };
  return { io, files, calls };
}
const IDEA = "# Porch Light\nUser: dad\nA tiny app that tells me when the porch light is on.";

test("FDS-22b createFile returning true: one submit writes one idea at the first free path", async () => {
  const { io, files, calls } = fakeIo(() => true);
  const r = await fd.githubQueueRunner({ io }).submit(IDEA);
  assert.equal(r.id, "porch-light");
  assert.deepEqual(calls, ["ideas/porch-light/README.md"]);
  assert.equal(files.size, 1);
  assert.equal(files.get("ideas/porch-light/README.md"), IDEA);
});

test("FDS-22b createFile returning undefined (created, nothing reported): submit succeeds once and writes one idea", async () => {
  const { io, files, calls } = fakeIo(() => undefined);
  const r = await fd.githubQueueRunner({ io }).submit(IDEA);
  assert.equal(r.id, "porch-light", "undefined is not 'already exists'");
  assert.equal(calls.length, 1, "createFile must be called once, not retried at -2, -3 ...");
  assert.equal(files.size, 1, "exactly one idea written");
});

test("FDS-22b createFile returning false then true: the first name is taken, the second is created, one idea written", async () => {
  const { io, files, calls } = fakeIo((_p, n) => (n === 1 ? false : true));
  const r = await fd.githubQueueRunner({ io }).submit(IDEA);
  assert.equal(r.id, "porch-light-2");
  assert.deepEqual(calls, ["ideas/porch-light/README.md", "ideas/porch-light-2/README.md"]);
  assert.equal(files.size, 1);
});

test("FDS-22b createFile returning false then undefined: undefined still counts as created at the second name", async () => {
  const { io, files, calls } = fakeIo((_p, n) => (n === 1 ? false : undefined));
  const r = await fd.githubQueueRunner({ io }).submit(IDEA);
  assert.equal(r.id, "porch-light-2");
  assert.equal(calls.length, 2);
  assert.equal(files.size, 1);
});

test("FDS-22b two submits of the same title through an undefined-returning createFile keep both ideas with different ids", async () => {
  const taken = new Set();
  const { io, files } = fakeIo(() => undefined);
  const raw = io.createFile;
  io.createFile = async (p, t) => { if (taken.has(p)) return false; taken.add(p); return raw(p, t); };
  const runner = fd.githubQueueRunner({ io });
  const a = await runner.submit(IDEA);
  const b = await runner.submit(IDEA);
  assert.notEqual(a.id, b.id);
  assert.equal(files.size, 2);
});

// M2.2: under Metro `process` exists but `process.argv` is undefined. The CLI entry guard must not throw on load.
// FDS-23 is loaded in a vm context whose process object has no argv. FDS_MODULE_OVERRIDE lets qa-tdd point the
// same check at a temp copy of the module to prove the test is red against the old `process.argv[1]` line.
function loadWithArgvlessProcess(file) {
  const script = `
    import vm from "node:vm";
    import { readFileSync } from "node:fs";
    import { fileURLToPath, pathToFileURL } from "node:url";
    import { resolve, dirname } from "node:path";
    const entry = ${JSON.stringify(file)};
    const ctx = vm.createContext({ TextEncoder, TextDecoder, URL, process: {} });
    const mods = new Map();
    const load = (f) => {
      if (mods.has(f)) return mods.get(f);
      const m = new vm.SourceTextModule(readFileSync(f, "utf8"), { context: ctx, identifier: pathToFileURL(f).href });
      mods.set(f, m);
      return m;
    };
    const linker = (spec, ref) => {
      if (!spec.startsWith(".")) throw new Error("cannot link " + spec);
      return load(resolve(dirname(fileURLToPath(ref.identifier)), spec));
    };
    const out = { hasArgv: vm.runInContext("typeof process.argv", ctx) };
    try {
      const m = load(entry);
      await m.link(linker);
      await m.evaluate();
      out.restateOk = m.namespace.restate("A tiny app for my dad.").ok;
    } catch (e) { out.error = String(e && e.message || e); }
    process.stdout.write(JSON.stringify(out));
  `;
  const r = spawnSync(process.execPath, ["--experimental-vm-modules", "--no-warnings", "--input-type=module", "-e", script], { encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test("FDS-23 the module loads in a context whose process object has no argv (Metro), without throwing, and restate still works", () => {
  const file = process.env.FDS_MODULE_OVERRIDE || ENTRY;
  const out = loadWithArgvlessProcess(file);
  assert.equal(out.hasArgv, "undefined", "the context's process must lack argv");
  assert.equal(out.error, undefined, `loading must not throw when process.argv is undefined: ${out.error}`);
  assert.equal(out.restateOk, true);
});
