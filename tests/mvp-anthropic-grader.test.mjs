// DRV-88..93 (ANT-PR3) for tools/agent-runner.mjs (loader), tools/mvp-driver.mjs (receipt, ledger, verify-receipt) and tools/mvp-front-door.mjs (card):
// the same-family grader refusal, the interim override and its label, the swap path, and the family mislabel guard. Spec:
// docs/product/SPEC-MVP-ANTHROPIC.md section 3.6. Offline: stages files are loaded with the real loader; whole runs use the injected fake Messages
// endpoint; no real network, no real key. PINNED API: see tests/fixtures/anthropic-kit.mjs. Run: node --test tests/mvp-anthropic-grader.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { front, tool, sh } from "./fixtures/mvp-driver-kit.mjs";
import { anthStages, rewrite, aRig, rejects, snapshot, LABEL, STAGES } from "./fixtures/anthropic-kit.mjs";

let strayFetch = 0;
globalThis.fetch = () => { strayFetch++; throw new Error("network is off in tests"); };
after(() => { assert.equal(strayFetch, 0, "no global fetch"); });

const { loadStageConfig, ConfigError } = await import(pathToFileURL(join(import.meta.dirname, "..", "tools", "agent-runner.mjs")).href);
const refused = (file, re) => assert.throws(() => loadStageConfig(file), (e) => e instanceof ConfigError && (re ? re.test(e.message) : true));
const REAL = { "staff-pm": "claude-opus-5-5", "tests-pre": "claude-sonnet-5-5", build: "claude-sonnet-5-5", verify: "claude-opus-5-5", pr: "claude-sonnet-5-5", grader: "claude-fable-5-2" };
const onAnthropic = (c) => { c.stages.grader = { agent: "runner-grader", provider: "anthropic", model: c.stages.grader.model.startsWith("claude") ? c.stages.grader.model : "claude-qa-grader", max_steps: 2, max_cost_usd: 1 }; };

// ---------- DRV-88 same family is refused by default ----------
test("DRV-88 grader claude-fable-5-2 (family anthropic) with builders claude-opus-5-5 and claude-sonnet-5-5 and no override: refused at load, exit 2, 0 requests, nothing written", async () => {
  const { file } = anthStages({ models: REAL, mutate: onAnthropic });
  refused(file, /grader|famil/i);
  const r = aRig({ stagesOpts: { mutate: onAnthropic } });
  const before = snapshot(r.root);
  await rejects(r.run(), 2, "same family, no override");
  assert.equal(r.transport.log.length, 0);
  assert.deepEqual(snapshot(r.root), before);
});

test("DRV-88 a grader whose family is openrouter-qwen loads (that is the swap path)", () => {
  const { file } = anthStages({ graderFamily: "openrouter-qwen" });
  assert.doesNotThrow(() => loadStageConfig(file));
});

test("DRV-88 the family of ANY of staff-pm, tests-pre or build equal to the grader's is refused; a verify or pr stage in the grader's family is not part of the rule (spec-literal)", () => {
  const only = (x) => (c) => {
    for (const s of STAGES) c.stages[s] = s === x
      ? { ...c.stages[s] }
      : { ...c.stages[s], provider: "other", model: "qwen-test-builder" };
    c.stages.grader = { agent: "runner-grader", provider: "anthropic", model: "claude-qa-grader", max_steps: 2, max_cost_usd: 1 };
  };
  for (const x of ["staff-pm", "tests-pre", "build"]) refused(anthStages({ mutate: only(x) }).file, /grader|famil/i);
  for (const x of ["verify", "pr"]) assert.doesNotThrow(() => loadStageConfig(anthStages({ mutate: only(x) }).file), `${x} alone in the grader's family loads`);
});

test("DRV-88 (regression) an existing stages file with no family fields at all still loads (the check only compares declared families)", async () => {
  const kit = await import("./fixtures/mvp-driver-kit.mjs");
  assert.doesNotThrow(() => loadStageConfig(kit.stagesFile()));
});

// ---------- DRV-89 the override ----------
test("DRV-89 interim_same_family_grader true at the top level lets the same-family file load", () => {
  assert.doesNotThrow(() => loadStageConfig(anthStages({ models: REAL, interim: true }).file));
});

test("DRV-89 any other value is refused: \"true\", 1, \"yes\", an array, an object; false does not open the door either", () => {
  for (const v of ["true", 1, "yes", [true], { v: true }, false]) {
    const { file } = anthStages({ interim: true });
    rewrite(file, (c) => { c.interim_same_family_grader = v; });
    refused(file, undefined);
  }
});

test("DRV-89 the key inside a stage or inside a provider is refused even on an otherwise valid file (it only counts at the top level)", () => {
  for (const place of ["stage", "grader-stage", "provider"]) {
    const { file } = anthStages({});
    rewrite(file, (c) => {
      if (place === "stage") c.stages.build.interim_same_family_grader = true;
      else if (place === "grader-stage") c.stages.grader.interim_same_family_grader = true;
      else c.providers.anthropic.interim_same_family_grader = true;
    });
    refused(file, /interim_same_family_grader/);
  }
  const { file } = anthStages({ interim: true });
  rewrite(file, (c) => { delete c.interim_same_family_grader; c.stages.grader.interim_same_family_grader = true; });
  refused(file, undefined);
});

test("DRV-89 a grader with the SAME model id as a builder is refused even with the override", async () => {
  for (const s of ["staff-pm", "tests-pre", "build"]) {
    const { file } = anthStages({ interim: true, mutate: (c) => { c.stages.grader.model = c.stages[s].model; } });
    refused(file, /model/i);
  }
  const r = aRig({ stagesOpts: { interim: true, mutate: (c) => { c.stages.grader.model = c.stages.build.model; } } });
  await rejects(r.run(), 2, "same model id, override on");
  assert.equal(r.transport.log.length, 0);
});

test("DRV-89 through the driver: a non-true override value is exit 2 with 0 requests", async () => {
  const r = aRig({ stagesOpts: { interim: true, mutate: (c) => { c.interim_same_family_grader = "true"; } } });
  await rejects(r.run(), 2, "string true");
  assert.equal(r.transport.log.length, 0);
});

// ---------- DRV-90 the label ----------
const has = (t) => t.includes(LABEL);
test("DRV-90 with the override: receipt.grader is { interim true, public_claim false }, and the exact words appear in the receipt, every spend-ledger entry and the pipeline ledger", async () => {
  const r = aRig({ stagesOpts: { interim: true } });
  const res = await r.run();
  assert.equal(res.outcome, "complete");
  const g = r.receipt().grader;
  assert.ok(g, "receipt.grader exists");
  assert.equal(g.interim, true);
  assert.equal(g.public_claim, false);
  assert.equal(g.family, "anthropic");
  assert.equal(g.model, "claude-qa-grader");
  assert.ok(has(r.receiptText()), "the receipt carries the exact words");
  const rows = r.entries();
  assert.ok(rows.length >= 5);
  for (const e of rows) { assert.equal(e.interim_same_family_grader, true); assert.ok(has(JSON.stringify(e)), "every ledger entry carries the exact words"); }
  assert.ok(has(r.text("ledger.json")), "the pipeline ledger's stage rows carry the exact words");
});

test("DRV-90 without the override none of those carries the words, and receipt.grader is not interim", async () => {
  const r = aRig({});
  assert.equal((await r.run()).outcome, "complete");
  assert.ok(!has(r.receiptText()));
  assert.ok(!has(readFileSync(r.ledgerPath, "utf8")));
  assert.ok(!has(r.text("ledger.json")));
  const g = r.receipt().grader;
  assert.ok(!g || g.interim !== true, "no interim flag without the override");
  for (const e of r.entries()) assert.notEqual(e.interim_same_family_grader, true);
});

// ---------- DRV-91 the swap path ----------
test("DRV-91 edit only the grader stage to a non-Claude provider and delete the override: it loads, the run completes, and no output contains the word interim", async () => {
  const a = anthStages({ interim: true });
  const edit = (c) => {
    delete c.interim_same_family_grader;
    c.stages.grader = { agent: "runner-grader", provider: "other", model: "qwen-test-grader", max_steps: 2, max_cost_usd: 1 };
  };
  const before = JSON.parse(readFileSync(a.file, "utf8"));
  rewrite(a.file, edit);
  const after2 = JSON.parse(readFileSync(a.file, "utf8"));
  assert.deepEqual(Object.keys(before).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after2[k])).sort(), ["interim_same_family_grader", "stages"], "only the override and the stages block changed");
  for (const s of STAGES) assert.deepEqual(before.stages[s], after2.stages[s], `${s} unchanged`);
  assert.doesNotThrow(() => loadStageConfig(a.file));

  const r = aRig({ stagesOpts: { interim: true } });
  rewrite(r.stages, edit);
  assert.equal((await r.run()).outcome, "complete");
  const texts = [r.receiptText(), readFileSync(r.ledgerPath, "utf8"), r.text("ledger.json")];
  for (const t of texts) assert.doesNotMatch(t, /interim/i, "no output contains 'interim'");
});

// ---------- DRV-92 the card and the public-claim check ----------
const interimReceipt = (over = {}) => ({
  outcome: "complete", stopped: false, totals: { tokens: 500, rounds: 3 }, spend: { run_micro_usd: 12000 },
  grader: { family: "anthropic", model: "claude-qa-grader", interim: true, public_claim: false, score: 82, ...over },
});
test("DRV-92 the front door card shows 82 with 'interim, same-family grader' beside it", () => {
  const card = front.resultCard(interimReceipt(), { gates: [] });
  const t = JSON.stringify(card);
  assert.ok(has(t), "the label is on the card");
  assert.match(t, new RegExp(`82[^]{0,80}${LABEL}|${LABEL}[^]{0,80}82`), "the score and the label are side by side");
  assert.match(String(card.graderLine), /82/);
  assert.ok(has(String(card.graderLine)));
});
test("DRV-92 a score from a non-interim grader shows without the label (control)", () => {
  const card = front.resultCard(interimReceipt({ interim: false }), { gates: [] });
  assert.match(String(card.graderLine), /82/);
  assert.ok(!has(String(card.graderLine)));
});

const verify = (receipt) => {
  const f = join(mkdtempSync(join(tmpdir(), "ant-rcpt-")), "receipt.json");
  writeFileSync(f, typeof receipt === "string" ? receipt : JSON.stringify(receipt));
  return sh([tool("mvp-driver.mjs"), "verify-receipt", f]);
};
test("DRV-92 verify-receipt: interim true with public_claim true exits 1 with one line; interim with public_claim false, no grader and a non-interim public claim exit 0", () => {
  const bad = verify(interimReceipt({ public_claim: true }));
  assert.equal(bad.code, 1, bad.err);
  assert.equal(bad.err.trim().split("\n").length, 1);
  assert.equal(verify(interimReceipt()).code, 0);
  assert.equal(verify({ outcome: "complete" }).code, 0);
  assert.equal(verify(interimReceipt({ interim: false, public_claim: true })).code, 0);
});
test("DRV-92 (QA-added) verify-receipt refuses what it cannot read: invalid JSON, a missing file, and a public_claim that is not a boolean never pass as 0", () => {
  assert.equal(verify(interimReceipt()).code, 0, "control: a valid receipt passes (so the refusals below are not just an unknown subcommand)");
  assert.notEqual(verify("{not json").code, 0);
  assert.notEqual(sh([tool("mvp-driver.mjs"), "verify-receipt", join(tmpdir(), "no-such-receipt.json")]).code, 0);
  assert.notEqual(verify(interimReceipt({ public_claim: "yes" })).code, 0, "a truthy string public_claim on an interim receipt is not a pass");
  assert.ok(!existsSync(join(tmpdir(), "no-such-receipt.json")));
});

// ---------- DRV-93 the mislabel guard ----------
test("DRV-93 claude-opus-5-5 declared with family openai is refused at load, exit 2, 0 requests; any claude- id under another family likewise", async () => {
  refused(anthStages({ models: REAL, family: "openai" }).file, /famil|claude/i);
  const r = aRig({ stagesOpts: { family: "openai" } });
  await rejects(r.run(), 2, "claude id under openai");
  assert.equal(r.transport.log.length, 0);
  refused(anthStages({ family: "qwen" }).file, /famil|claude/i);
});
test("DRV-93 the guard is only for claude- ids: a non-Claude model under a non-anthropic family loads", () => {
  assert.doesNotThrow(() => loadStageConfig(anthStages({}).file), "the grader qwen-test-grader under family qwen loads");
});
