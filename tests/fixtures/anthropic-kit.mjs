// Shared kit for tests/mvp-anthropic-*.test.mjs (docs/product/SPEC-MVP-ANTHROPIC.md, ANT-PR1..4, DRV-74..95). Not a test file.
// Offline: every Anthropic reply comes from an INJECTED transport (a fake Messages endpoint); no real network, no real key. Every key here is
// obviously fake and built at run time from parts.
//
// PINNED API (the spec is silent on these; QA-R1 in docs/runs/2026-12-04-qa-tdd.md; the engineer may propose a change, the tests then change with it):
//   stages file  provider: { base_url (origin only, no path; the runner adds "/v1/messages"), api_key_env, weights, prices_file,
//                            protocol: "openai-chat" (default) | "anthropic-messages", family: "anthropic" | "openai" | ... (optional on legacy files) }
//                stage:    { ..., max_tokens? (default 8192 for the Messages protocol) }
//                top level { spend: { weekly_usd, per_run_usd }, interim_same_family_grader?: true }
//   runDriver({ ..., spendLedger: FILE })  CLI: --spend-ledger FILE. FILE = { week: "YYYY-Www", entries: [ {week, run, stage, provider, model,
//                protocol, cost_micro_usd (integer), input_tokens, output_tokens, prices_as_of, prices_verified, interim_same_family_grader?} ] }.
//                A run appends one entry per model call to FILE before the next call. The key interim_same_family_grader is present (true) only
//                for an interim run, plus the words in `label`.
//   receipt.json gains  spend: { week, run_usd, run_micro_usd, week_usd_after, weekly_cap_usd, per_run_cap_usd }, prices_as_of, prices_verified,
//                and, for a run whose stages file has a grader stage, grader: { family, model, interim, public_claim, score? }.
//   front door  resultCard(receipt, gates).costLine (string) and .graderLine (string, only when receipt.grader has a score).
//   CLI         node tools/mvp-driver.mjs verify-receipt FILE   exit 1 when grader.interim and grader.public_claim are both true, else 0.
//   shipped     hosts/stages.anthropic.json and hosts/prices.anthropic.json.
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fm, ct, sandbox, addIdea, IDEA, execDouble, clock, readJson, needDriver, STAGES } from "./mvp-driver-kit.mjs";

export { STAGES, clock, allText, snapshot, cliRun } from "./mvp-driver-kit.mjs";
export const AKEY = ["fakeant", "ANT1aaaa2222bbbb3333"].join("-");
export const AKEY_ENV = "ANTHROPIC_MVP_API_KEY";
export const AHOST = "api.anthropic.com";
export const LABEL = "interim, same-family grader";
export const CLAUDE_IDS = ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
// One distinct synthetic model id per stage so the router can tell the stages apart (each has a price row in the test prices file).
export const AMODEL = { "staff-pm": "claude-qa-staff-pm", "tests-pre": "claude-qa-tests-pre", build: "claude-qa-build", verify: "claude-qa-verify", pr: "claude-qa-pr", grader: "claude-qa-grader" };
const STAGE_OF = Object.fromEntries(Object.entries(AMODEL).map(([s, m]) => [m, s]));
export const WED = "2026-12-02T09:00:00.000Z"; // ISO week 2026-W49

export const CUT_SPEC = ["Not worth it.", "", "```spec", "verdict: cut", "bet: nobody asked for this", "step: M0.1 | drop it | nothing built | 0.5 session",
  "cut: This idea | no user asked and it costs a session", "risk: none | M0.1", "handoff: engineer | nothing to build | none", "```"].join("\n");

// ---------- stages and prices files ----------
export function anthStages(o = {}) {
  const {
    protocol = "anthropic-messages", base_url = "https://api.anthropic.com", key_env = AKEY_ENV, family = "anthropic", models = AMODEL,
    inPrice = 1, outPrice = 1, spend = { weekly_usd: 60, per_run_usd: 15 }, interim = false, graderFamily = "qwen", maxTokens, caps = {}, steps = 8,
    systemPad = 0, mutate, priceExtra = {}, verified = false,
  } = o;
  const dir = mkdtempSync(join(tmpdir(), "ant-stages-"));
  const row = { input_per_mtok: inPrice, output_per_mtok: outPrice, source: "test price list (not real prices)", as_of: "2026-12-04", verified };
  const rows = { ...Object.fromEntries(Object.values(models).map((m) => [m, row])), ...priceExtra };
  writeFileSync(join(dir, "prices.anthropic.json"), JSON.stringify(rows));
  writeFileSync(join(dir, "prices.other.json"), JSON.stringify({ "qwen-test-grader": { input_per_mtok: 1, output_per_mtok: 1, source: "test", as_of: "2026-12-04" }, "qwen-test-builder": { input_per_mtok: 1, output_per_mtok: 1, source: "test", as_of: "2026-12-04" } }));
  if (systemPad) writeFileSync(join(dir, "system.md"), "x".repeat(systemPad));
  const stage = (s) => ({
    agent: `runner-${s}`, provider: "anthropic", model: models[s], max_steps: steps, max_cost_usd: caps[s] ?? 1, tools: ct.TOOL_DEFS,
    ...(maxTokens ? { max_tokens: maxTokens } : {}), ...(systemPad ? { system_prompt_file: "system.md" } : {}),
  });
  const cfg = {
    product: "Example Product",
    ...(spend === null ? {} : { spend }),
    ...(interim ? { interim_same_family_grader: true } : {}),
    providers: {
      anthropic: { base_url, api_key_env: key_env, weights: "closed-api", prices_file: "prices.anthropic.json", protocol, family },
      other: { base_url: "https://other-models.example.test/v1", api_key_env: "OTHER_MODELS_API_KEY", weights: "open", prices_file: "prices.other.json", protocol: "openai-chat", family: graderFamily },
    },
    stages: Object.fromEntries(STAGES.map((s) => [s, stage(s)])),
  };
  cfg.stages.grader = interim
    ? { agent: "runner-grader", provider: "anthropic", model: models.grader, max_steps: 2, max_cost_usd: 1 }
    : { agent: "runner-grader", provider: "other", model: "qwen-test-grader", max_steps: 2, max_cost_usd: 1 };
  if (mutate) mutate(cfg);
  const file = join(dir, "stages.json");
  writeFileSync(file, JSON.stringify(cfg));
  return { file, cfg, dir };
}
export const rewrite = (file, f) => { const c = JSON.parse(readFileSync(file, "utf8")); f(c); writeFileSync(file, JSON.stringify(c)); };

// ---------- a fake Anthropic Messages endpoint ----------
const hdr = (h, name) => { for (const [k, v] of Object.entries(h || {})) if (k.toLowerCase() === name) return v; return undefined; };
export { hdr };
// Raw replies in order: each is { status, body } or a function (req) => { status, body }. Records every request.
export function scripted(replies) {
  let i = 0;
  const t = async (req) => {
    t.requests.push(structuredClone({ url: req.url, method: req.method, headers: req.headers, body: req.body }));
    const r = replies[i++];
    if (!r) return { status: 500, body: { type: "error", error: { type: "api_error", message: "script exhausted" } } };
    return typeof r === "function" ? r(req) : r;
  };
  t.requests = [];
  return t;
}
export const msg = (content, { stop = "end_turn", usage = { input_tokens: 100, output_tokens: 50 } } = {}) => ({
  status: 200, body: { id: "msg_fake", type: "message", role: "assistant", model: "claude-qa-build", content, stop_reason: stop, ...(usage ? { usage } : {}) },
});
export const text = (t) => ({ type: "text", text: t });
export const toolUse = (id, name, input) => ({ type: "tool_use", id, name, input });

// A per-stage router for whole driver runs: wraps tools/mvp-fake-model.mjs (same scripts and misbehaviours, OpenAI shape inside) and
// translates to and from the Messages shape. Routed by the model id in the request body.
export function anthropicRouter(scripts = {}, hooks = {}) {
  const per = Object.fromEntries(STAGES.map((s) => [s, typeof scripts[s] === "string" && scripts[s] === "error-echo-key" ? null : fm.fakeModel({ script: scripts[s] ?? "happy", stage: s })]));
  const transport = async (req) => {
    const stage = STAGE_OF[req.body && req.body.model];
    assert.ok(stage, `a request for an unknown model reached the transport: ${req.body && req.body.model}`);
    const key = hdr(req.headers, "x-api-key") || "";
    transport.log.push({ stage, host: new URL(req.url).hostname, url: req.url, method: req.method, headers: req.headers, body: req.body, text: JSON.stringify(req.body) });
    const n = transport.count(stage);
    if (hooks.before) await hooks.before(stage, n, transport.total());
    if (scripts[stage] === "error-echo-key") return { status: 500, body: { type: "error", error: { type: "api_error", message: `invalid x-api-key: ${key}` } } };
    const oai = { url: req.url, method: req.method, headers: { Authorization: `Bearer ${key}` }, body: { model: req.body.model, messages: req.body.messages || [] } };
    const res = await per[stage](oai);
    if (res.status !== 200) return { status: res.status, body: { type: "error", error: { type: "overloaded_error", message: "scripted" } } };
    const m = res.body.choices[0].message;
    const content = [];
    if (m.content) content.push({ type: "text", text: m.content });
    for (const c of m.tool_calls || []) content.push({ type: "tool_use", id: c.id, name: c.function.name, input: JSON.parse(c.function.arguments) });
    const u = res.body.usage;
    return { status: 200, body: { id: "msg_fake", type: "message", role: "assistant", model: req.body.model, content, stop_reason: (m.tool_calls || []).length ? "tool_use" : "end_turn", ...(u ? { usage: { input_tokens: u.prompt_tokens, output_tokens: u.completion_tokens } } : {}) } };
  };
  transport.log = [];
  transport.count = (stage) => transport.log.filter((r) => r.stage === stage).length - 1; // called after push: calls BEFORE this one
  transport.total = () => transport.log.length;
  transport.sent = (stage) => transport.log.filter((r) => r.stage === stage).length;
  return transport;
}

// ---------- ledger files ----------
export const entry = (o = {}) => ({
  week: "2026-W49", run: "0123abcd", stage: "build", provider: "anthropic", model: "claude-qa-build", protocol: "anthropic-messages",
  cost_micro_usd: 1000, input_tokens: 10, output_tokens: 10, prices_as_of: "2026-12-04", prices_verified: false, ...o,
});
export function ledgerFile(week = "2026-W49", entries = []) {
  const dir = mkdtempSync(join(tmpdir(), "ant-ledger-"));
  const file = join(dir, `${week}.json`);
  writeFileSync(file, JSON.stringify({ week, entries }));
  return file;
}
export const spentEntry = (usd, week = "2026-W49") => entry({ week, cost_micro_usd: Math.round(usd * 1e6) });
export const readEntries = (file) => JSON.parse(readFileSync(file, "utf8")).entries;

// ---------- a ready rig: sandbox + queued idea + anthropic stages + routed fake + exec double + clock + ledger ----------
export function aRig(o = {}) {
  const { scripts, hooks, start = WED, week = "2026-W49", entries = [], title = "Pocket Counter", text: ideaText, stagesOpts = {}, ledger } = o;
  const root = sandbox();
  const slug = addIdea(root, ideaText ?? IDEA(title));
  const st = anthStages(stagesOpts);
  const transport = anthropicRouter(scripts, hooks);
  const exec = execDouble();
  const now = clock(start);
  const env = { PATH: process.env.PATH, [AKEY_ENV]: AKEY };
  const ledgerPath = ledger === undefined ? ledgerFile(week, entries) : ledger;
  const r = {
    root, slug, stages: st.file, stagesDir: st.dir, transport, exec, now, env, ledgerPath,
    opts: { root, slug, stages: st.file, exec, transport, now, env, spendLedger: ledgerPath },
    run: (extra = {}) => needDriver()({ ...r.opts, ...extra }),
    receipt: () => readJson(root, slug, "receipt.json"),
    receiptText: () => readFileSync(join(root, "ideas", slug, "receipt.json"), "utf8"),
    text: (name) => readFileSync(join(root, "ideas", slug, name), "utf8"),
    entries: () => readEntries(ledgerPath),
  };
  return r;
}
export const rejects = async (p, exitCode, why = "") => {
  let err = null;
  try { await p; } catch (e) { err = e; }
  assert.ok(err, `expected a refusal (reject), but it resolved: ${why}`);
  assert.equal(err.exitCode, exitCode, `exitCode ${err.exitCode}, wanted ${exitCode}: ${err.message} (${why})`);
  assert.equal(String(err.message).split("\n").length, 1, "one line");
  assert.doesNotMatch(String(err.stack), /\n\s+at /, "no stack frames");
  assert.ok(!String(err.message).includes(AKEY), "no key in the error");
  return err;
};
export const mkdir = (p) => mkdirSync(p, { recursive: true });
