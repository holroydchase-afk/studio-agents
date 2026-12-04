// PS-R26..R29 (privacy-security fourth pass on #246, 2026-12-04): the Anthropic arm with a REAL key. Offline; no network, no real key.
// Run: node --test tests/mvp-anthropic-ps.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { KEY_ENV, tool, stagesFile, addIdea, sandbox, IDEA } from "./fixtures/mvp-driver-kit.mjs";
import { anthStages } from "./fixtures/anthropic-kit.mjs";

const ROOT = join(import.meta.dirname, "..");
const { loadStageConfig, ConfigError } = await import(pathToFileURL(join(ROOT, "tools", "agent-runner.mjs")).href);
const { messagesUsage } = await import(pathToFileURL(join(ROOT, "tools", "agent-protocol-messages.mjs")).href);

// PS-R26 (P2): a Messages provider that omits `family` must not step round the same-family grader rule (DRV-88) or its label.
test("PS-R26 a provider on the Messages protocol with NO family field is still family anthropic: a same-family grader is refused without the override", () => {
  const { file } = anthStages({
    models: { "staff-pm": "claude-opus-5-5", "tests-pre": "claude-sonnet-5-5", build: "claude-sonnet-5-5", verify: "claude-opus-5-5", pr: "claude-sonnet-5-5", grader: "claude-fable-5-2" },
    mutate: (c) => { delete c.providers.anthropic.family; c.stages.grader = { agent: "runner-grader", provider: "anthropic", model: "claude-fable-5-2", max_steps: 2, max_cost_usd: 1 }; },
  });
  assert.throws(() => loadStageConfig(file), (e) => e instanceof ConfigError && /famil/i.test(e.message));
});
test("PS-R26 a family that contradicts the protocol's own is refused (Messages protocol, family openai), whatever the model id says", () => {
  const NC = { "staff-pm": "zeta-1", "tests-pre": "zeta-2", build: "zeta-3", verify: "zeta-4", pr: "zeta-5", grader: "zeta-6" };
  const { file } = anthStages({ models: NC, family: "openai" });
  assert.throws(() => loadStageConfig(file), (e) => e instanceof ConfigError && /famil/i.test(e.message));
});

// PS-R27 (P2): cache WRITES cost 1.25x (5 min) or 2x (1 h) the input price; charging them as plain input undercharges. Charge the top multiplier.
test("PS-R27 cache creation tokens are charged at the highest write multiplier (2x input); cache reads stay at plain input (an overstatement)", () => {
  const u = messagesUsage({ usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000 } });
  assert.deepEqual(u, { input: 10 + 200 + 1000, output: 5 });
});

// PS-R20 (P2, part): the unconfined fake path with a REAL-looking key in the process env lets a child read the key from /proc.
const tmp = () => mkdtempSync(join(tmpdir(), "drv-ps26-"));
const REALISH = ["sk", "ant", "api03", "FAKEFAKEFAKEFAKEFAKE"].join("-");
test("PS-R20 the fake path with no confine prefix refuses (exit 2, one line, no key) when a model key variable holds a real-looking sk-ant- key; with a prefix it is not refused for that", () => {
  const box = sandbox();
  const slug = addIdea(box, IDEA());
  const f = join(tmp(), "fake.json");
  writeFileSync(f, JSON.stringify("happy"));
  const go = (extra) => spawnSync(process.execPath, [tool("mvp-driver.mjs"), "run", slug, "--root", box, "--stages", stagesFile(), "--fake-model-if-present", f, ...extra],
    { encoding: "utf8", timeout: 120000, killSignal: "SIGKILL", env: { PATH: process.env.PATH, [KEY_ENV]: REALISH } });
  const a = go([]);
  assert.equal(a.status, 2, a.stderr.slice(0, 200));
  assert.equal(a.stderr.trim().split("\n").length, 1);
  assert.ok(!a.stderr.includes(REALISH) && !a.stdout.includes(REALISH));
  const pf = join(tmp(), "prefix.json");
  writeFileSync(pf, JSON.stringify(["env", "--"]));
  const b = go(["--confine-prefix-file", pf]);
  assert.ok(!/real-looking|sk-ant/.test(b.stderr), `with a prefix it is not refused for the key: ${b.stderr.slice(0, 200)}`);
});

// PS-R28 (P2): the ledger step of the push job must refuse a ledger that shrinks, edits an earlier entry, or holds a bad cost, and a non-string week.
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
function ledgerScript() {
  const t = readFileSync(join(ROOT, "hosts", "github-actions.yml"), "utf8");
  const i = t.indexOf("Write the spend ledger to the spend-ledger branch");
  const m = /script: \|\n((?: {12}.*\n|\n)+)/.exec(t.slice(i));
  assert.ok(m, "the ledger script is found");
  return m[1].split("\n").map((l) => l.slice(12)).join("\n");
}
const E = (c, o = {}) => ({ week: "2026-W49", run: "r", stage: "build", provider: "anthropic", model: "m", protocol: "anthropic-messages", cost_micro_usd: c, input_tokens: 1, output_tokens: 1, prices_as_of: "2026-12-04", prices_verified: false, ...o });
async function pushWith(newLedger, existing) {
  const dir = mkdtempSync(join(tmpdir(), "drv-ps28-"));
  writeFileSync(join(dir, "spend-ledger.json"), typeof newLedger === "string" ? newLedger : JSON.stringify(newLedger));
  const calls = { put: [], failed: [] };
  const github = { rest: { repos: {
    getBranch: async () => ({}),
    getContent: async () => { if (!existing) { const e = new Error("nf"); e.status = 404; throw e; } return { data: { sha: "abc", content: Buffer.from(JSON.stringify(existing)).toString("base64") } }; },
    createOrUpdateFileContents: async (a) => { calls.put.push(a); },
  }, git: {} } };
  const core = { info() {}, setFailed: (m) => calls.failed.push(m) };
  const fn = new AsyncFunction("github", "context", "core", "require", "process", ledgerScript());
  await fn(github, { repo: { owner: "o", repo: "r" } }, core, (n) => (n === "fs" ? { ...require_fs(), existsSync: () => true } : require_fs()), { env: { RUNNER_TEMP: dir } });
  return calls;
}
const require_fs = () => ({ existsSync: () => true, readFileSync: (p, enc) => readFileSync(p, enc) });
test("PS-R28 an appended ledger is written; a shrunk one, an edited earlier entry, a bad cost and a non-string week are refused and nothing is written", async () => {
  const old = { week: "2026-W49", entries: [E(5000), E(7000)] };
  const ok = await pushWith({ week: "2026-W49", entries: [...old.entries, E(9)] }, old);
  assert.equal(ok.put.length, 1, `append is written: ${ok.failed}`);
  for (const [why, led] of [
    ["shrunk", { week: "2026-W49", entries: [old.entries[0]] }],
    ["emptied", { week: "2026-W49", entries: [] }],
    ["edited down", { week: "2026-W49", entries: [E(1), old.entries[1]] }],
    ["negative cost", { week: "2026-W49", entries: [...old.entries, E(-5)] }],
    ["fractional cost", { week: "2026-W49", entries: [...old.entries, E(1.5)] }],
    ["entry not an object", { week: "2026-W49", entries: [...old.entries, "x"] }],
    ["week as an array", { week: ["2026-W49"], entries: [...old.entries, E(9)] }],
  ]) {
    const r = await pushWith(led, old);
    assert.equal(r.put.length, 0, `${why}: nothing written`);
    assert.ok(r.failed.length >= 1, `${why}: the step fails loudly`);
  }
});
