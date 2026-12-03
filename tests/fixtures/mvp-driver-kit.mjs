// Shared test kit for tests/mvp-driver*.test.mjs (DRV-PR2, docs/product/SPEC-MVP-DRIVER.md). Not a test file.
// It builds a private sandbox, a stages file, a per-stage fake model (tools/mvp-fake-model.mjs) and an `exec` double.
//
// PINNED API of tools/mvp-driver.mjs (the spec is silent on most of this; see QA-R1 in the run log):
//   runDriver({ root, slug, stages, exec, transport, adapters?, now, env, tools?, io?, resume?, maxTotalUsd?, maxMinutes?,
//               target?, buildTarget? }) -> Promise<{ outcome, stopped, stop_reason }>
//     stages        PATH of the stages file (same file the CLI's --stages takes)
//     exec          async ({ file, args, cwd, env }) -> { status, stdout, stderr }: the ONLY way the driver starts any child
//                   process (pipeline-run, mvp-intake, run-receipt, mvp-gates, prove, npm ci, the web export): argv array, no shell
//     transport     the agent-runner transport for every model request; now() returns a Date; env is the host's env (holds the key)
//     resume        true = continue from the ledger; maxTotalUsd (default: sum of stage caps), maxMinutes (default 300)
//     target        "web" (default) | "native" | any key of the build table; buildTarget: extra/override table entries, each
//                   async ({ dir, env, io }) -> { artifact }; the table is { web, native } merged under buildTarget
//   A refusal REJECTS with an Error whose message is one line (no stack frames, no idea text, no key) and `exitCode`:
//     1 refused (kill-switch is NOT a refusal: it resolves), 2 usage error (bad option value, bad stages file).
//   Files: ideas/SLUG/{INTAKE.json, ledger.json, gates.json, receipt.json, spec.md, qa.md, app/, run/}; run/ holds transcripts and
//   ideas/SLUG/.gitignore has a line "run/". receipt.json = run-receipt --json plus { target, artifact, settings? }.
// CLI: node tools/mvp-driver.mjs run SLUG --root DIR --stages FILE [--resume] [--max-total-usd N] [--max-minutes N] [--target T]
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync, readdirSync, lstatSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = join(here, "..", "..");
export const tool = (f) => join(REPO, "tools", f);
const load = (f) => import(pathToFileURL(tool(f)).href).catch((e) => ({ __missing: e.message }));
export const fm = await load("mvp-fake-model.mjs");
export const ct = await load("mvp-confined-tools.mjs");
export const front = await import(pathToFileURL(tool("mvp-front-door.mjs")).href);
export const driverModule = await load("mvp-driver.mjs");
export const needDriver = () => {
  assert.equal(typeof driverModule.runDriver, "function", `tools/mvp-driver.mjs must export runDriver() (${driverModule.__missing ?? "not exported yet"})`);
  return driverModule.runDriver;
};

// Built at run time so no tracked file holds a key-shaped string.
export const KEY = "fakekey" + "-DRV2aaaa3333bbbb4444";
export const KEY_ENV = "DRV_FAKE_API_KEY";
export const HOST = "api.fake-model.example";
export const STAGES = ["staff-pm", "tests-pre", "build", "verify", "pr"];
export const MODEL = { "staff-pm": "fake-staff-pm-model", "tests-pre": "fake-tests-pre-model", build: "fake-build-model", verify: "fake-verify-model", pr: "fake-pr-model", grader: "fake-grader-model" };
const STAGE_OF = Object.fromEntries(Object.entries(MODEL).map(([s, m]) => [m, s]));
export const TURN_TOKENS = 180; // the fake model's default usage: 120 in + 60 out
export const TURN_USD = 0.00024; // at the prices below (1 and 2 per million)

export const SPEC = [
  "```spec", "verdict: ready", "bet: a visitor describes a small app and gets a working one; the example app opens and counts",
  "step: M1.1 | write the example app | the example test passes | 1 session",
  "criterion: EX-1 | auto | Given a new counter, then it shows 0",
  "risk: none beyond the example | EX-1", "handoff: qa-tdd | failing test for EX-1 | red for the right reason", "```",
].join("\n");
export const BAD_SPEC = "Scoped.\n\n```spec\nverdict: ready\n```";
export const TEST_TURN = { tool_calls: [{ name: "write_file", arguments: { path: "test/app.test.mjs", content: "import { test } from \"node:test\";\ntest(\"EX-1 a new counter shows 0\", () => {});\n" } }] };

export const IDEA = (title = "Pocket Counter", extra = "") => [
  `# ${title}`, "User: A hobbyist who tallies things.", "Problem: Counting by hand loses track.", "",
  "## Features", "1. Add one", "2. Reset", "3. Show the total", "",
  "Not in v1: accounts", "Success: the total shows after three taps", extra, "",
].join("\n");
export const SETTINGS = (o) => `\n## Settings\n${Object.entries(o).map(([k, v]) => `${k}: ${v}`).join("\n")}\n`;

export function stagesFile({ caps = {}, steps = 6 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "drv-stages-"));
  const price = { source: "example price list", as_of: "2026-12-02", input_per_mtok: 1, output_per_mtok: 2 };
  writeFileSync(join(dir, "prices.json"), JSON.stringify(Object.fromEntries(Object.values(MODEL).map((m) => [m, price]))));
  const stage = (s) => ({ agent: `runner-${s}`, provider: "fake", model: MODEL[s], max_steps: steps, max_cost_usd: caps[s] ?? 1, tools: ct.TOOL_DEFS || [] });
  const cfg = {
    product: "Example Product",
    providers: { fake: { base_url: `https://${HOST}/v1`, api_key_env: KEY_ENV, weights: "open", prices_file: "prices.json" } },
    stages: Object.fromEntries(STAGES.map((s) => [s, stage(s)])),
  };
  cfg.stages.grader = { agent: "runner-grader", provider: "fake", model: MODEL.grader, max_steps: 2, max_cost_usd: 1 };
  const file = join(dir, "stages.json");
  writeFileSync(file, JSON.stringify(cfg));
  return file;
}

// One fakeModel per stage, routed by the model id in the request, so each stage can misbehave on its own.
export function router(scripts = {}, hooks = {}) {
  const per = Object.fromEntries(STAGES.map((s) => [s, fm.fakeModel({ script: scripts[s] ?? "happy", stage: s })]));
  const transport = async (req) => {
    const stage = STAGE_OF[req.body && req.body.model];
    assert.ok(stage && per[stage], `a request for an unknown model reached the transport: ${req.body && req.body.model}`);
    transport.log.push({ stage, host: new URL(req.url).hostname, headers: req.headers, body: JSON.stringify(req.body) });
    const res = await per[stage](req);
    if (hooks.after) await hooks.after(stage, per[stage].requests.length);
    return res;
  };
  transport.log = [];
  transport.count = (stage) => transport.log.filter((r) => r.stage === stage).length;
  transport.total = () => transport.log.length;
  return transport;
}

export const GATE_NAMES = ["typecheck", "tests", "web-load", "expo-go", "privacy-secrets", "privacy-deps", "privacy-licences", "phone-proof"];
export const gatesJson = () => JSON.stringify({ runs: 3, gates: GATE_NAMES.map((name) => ({ name, status: name === "phone-proof" ? "pending" : "pass", detail: "" })) });
export const ENV_OK = (k) => k === "PATH" || k === "HOME" || k === "TMPDIR" || k === "LANG" || k.startsWith("LC_");

// Real node children (the studio tools and the generated test) run for real; mvp-gates is stubbed (it needs a real Expo app);
// every other program (npm ci, npx expo export) is a no-op success. Every call is recorded.
export function execDouble() {
  const calls = [];
  const exec = async ({ file, args = [], cwd, env }) => {
    calls.push({ file, args: [...args], cwd, env: { ...env } });
    if (args.some((a) => /mvp-gates\.mjs$/.test(a))) {
      const i = args.indexOf("--out");
      if (i >= 0 && args[i + 1]) writeFileSync(args[i + 1], gatesJson());
      return { status: 0, stdout: gatesJson(), stderr: "" };
    }
    if (file === process.execPath || file === "node") {
      const r = spawnSync(file, args, { cwd, env, encoding: "utf8", timeout: 120000 });
      return { status: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "" };
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  exec.calls = calls;
  return exec;
}

export function clock(start = "2026-12-03T09:00:00.000Z") {
  let t = Date.parse(start);
  const now = () => new Date(t);
  now.advance = (ms) => { t += ms; };
  return now;
}

export const sh = (args, opts = {}) => {
  const r = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 60000, ...opts });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};

export function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "drv-box-"));
  writeFileSync(join(root, ".mvp-sandbox.json"), JSON.stringify({ version: 1, private: true }));
  return root;
}
export function addIdea(root, text) {
  const dir = mkdtempSync(join(tmpdir(), "drv-idea-"));
  const f = join(dir, "idea.md");
  writeFileSync(f, text);
  const r = sh([tool("mvp-intake.mjs"), "queue", "add", "--root", root, "--idea-file", f]);
  assert.equal(r.code, 0, `queue add failed: ${r.out}${r.err}`);
  const m = /^ideas\/([a-z0-9-]+) on branch/.exec(r.out.trim());
  assert.ok(m, `unexpected queue add output: ${r.out}`);
  return m[1];
}
export function mkdtempFile(text, name = "idea.md") {
  const f = join(mkdtempSync(join(tmpdir(), "drv-file-")), name);
  writeFileSync(f, text);
  return f;
}
export const queueNext = (root) => { const r = sh([tool("mvp-intake.mjs"), "queue", "next", "--root", root]); assert.equal(r.code, 0, r.err); return r.out.trim(); };
export const pr = (args) => { const r = sh([tool("pipeline-run.mjs"), ...args]); return r; };

export const readJson = (root, slug, name) => JSON.parse(readFileSync(join(root, "ideas", slug, name), "utf8"));
export const has = (root, slug, name) => existsSync(join(root, "ideas", slug, name));

export function dirIo(root) {
  return {
    exists: async (p) => existsSync(join(root, p)),
    readFile: async (p) => (existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : null),
    writeFile: async (p, t) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), t); },
  };
}
export const runnerOver = (root) => front.githubQueueRunner({ io: dirIo(root) });

// relative path -> sha256 of every file under dir, skipping nothing; symlinks are recorded by name only
export function snapshot(dir, skip = () => false) {
  const out = {};
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      const rel = relative(dir, p);
      if (skip(rel)) continue;
      const st = lstatSync(p);
      if (st.isDirectory()) { out[`${rel}/`] = "dir"; walk(p); } else out[rel] = st.isSymbolicLink() ? "link" : createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}
export function allText(dir) {
  let s = "";
  const walk = (d) => { for (const e of readdirSync(d)) { const p = join(d, e); const st = lstatSync(p); if (st.isDirectory()) walk(p); else if (st.isFile()) s += `\n${readFileSync(p, "utf8")}`; } };
  walk(dir);
  return s;
}

// A ready-to-run rig: a sandbox with one queued idea, a stages file, a routed fake model, an exec double and a clock.
export function rig({ title = "Pocket Counter", text, scripts, hooks, caps, steps, started = false } = {}) {
  const root = sandbox();
  const slug = addIdea(root, text ?? IDEA(title));
  if (started) queueNext(root);
  const stages = stagesFile({ caps, steps });
  const transport = router(scripts, hooks);
  const exec = execDouble();
  const now = clock();
  const env = { PATH: process.env.PATH, [KEY_ENV]: KEY };
  const r = {
    root, slug, stages, transport, exec, now, env,
    opts: { root, slug, stages, exec, transport, now, env },
    run: (extra = {}) => needDriver()({ ...r.opts, ...extra }),
    json: (name) => readJson(root, slug, name),
    has: (name) => has(root, slug, name),
    ledger: () => readJson(root, slug, "ledger.json"),
    receipt: () => readJson(root, slug, "receipt.json"),
    text: (name) => readFileSync(join(root, "ideas", slug, name), "utf8"),
  };
  return r;
}
export const cliRun = (args, { env = { PATH: process.env.PATH, [KEY_ENV]: KEY }, cwd } = {}) => sh([tool("mvp-driver.mjs"), ...args], { env, cwd });
