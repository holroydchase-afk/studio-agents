// D3 + D2 of the one-key audit, as corrected by Chase on Dec 14: model agnostic. Any keys; each seat goes to its own provider
// when that key is set; OpenRouter is only the fallback; any single key is enough. Roles (reviewer, grader, planner) are asked for
// by role, never by vendor, and the card says whether the pick is cross-family.
//   resolveRole(roster, role, env) -> {seat, provider, family, same_family, cross_family} | {absent:true, role}
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const loadCall = () => import(pathToFileURL(path.join(ROOT, "tools", "model-call.mjs")).href);
const loadRoster = () => import(pathToFileURL(path.join(ROOT, "tools", "roster-preset.mjs")).href);
const k = (t) => ["fk", t, "0123456789abcdef"].join("-");
const KEYS = { ANTHROPIC_API_KEY: k("ant"), GEMINI_API_KEY: k("gem"), OPENROUTER_API_KEY: k("orr"), XAI_API_KEY: k("xai"), DASHSCOPE_API_KEY: k("dsc") };
const only = (...n) => Object.fromEntries(n.map((x) => [x, KEYS[x]]));
const ok = (b) => new Response(JSON.stringify(b), { status: 200 });

test("RL-1 D3: a Claude seat exists and routes to the Anthropic Messages API with its own key header", async () => {
  const { resolveRoute, buildRequest } = await loadCall();
  const env = only("ANTHROPIC_API_KEY");
  const r = resolveRoute("claude", env);
  assert.equal(r.ok, true); assert.equal(r.provider, "anthropic"); assert.equal(r.host, "api.anthropic.com");
  const req = buildRequest(r, { prompt: "hi", system: "be brief", maxTokens: 50, env });
  assert.equal(req.url, "https://api.anthropic.com/v1/messages");
  assert.equal(req.headers["x-api-key"], KEYS.ANTHROPIC_API_KEY); assert.ok(req.headers["anthropic-version"]);
  assert.equal(req.headers.Authorization, undefined);
  const b = JSON.parse(req.body);
  assert.equal(b.max_tokens, 50); assert.equal(b.system, "be brief"); assert.deepEqual(b.messages, [{ role: "user", content: "hi" }]);
  assert.ok(!req.url.includes(KEYS.ANTHROPIC_API_KEY));
});

test("RL-2 the Anthropic key is read from ANTHROPIC_MVP_API_KEY too, and a Claude seat never falls to OpenRouter while a Claude key exists", async () => {
  const { resolveRoute } = await loadCall();
  assert.equal(resolveRoute("claude", { ANTHROPIC_MVP_API_KEY: k("mvp") }).provider, "anthropic");
  assert.equal(resolveRoute("claude", { ...only("ANTHROPIC_API_KEY", "OPENROUTER_API_KEY") }).provider, "anthropic");
  const orOnly = resolveRoute("claude", only("OPENROUTER_API_KEY"));
  assert.equal(orOnly.provider, "openrouter"); assert.match(orOnly.model, /^anthropic\/claude/);
  assert.equal(resolveRoute("claude", {}).exit, 3);
});

test("RL-3 D2: Gemini goes direct when its key is set, and through OpenRouter when only an OpenRouter key exists", async () => {
  const { resolveRoute } = await loadCall();
  for (const a of ["gemini", "gemini-hydrogen"]) {
    assert.equal(resolveRoute(a, only("GEMINI_API_KEY", "OPENROUTER_API_KEY")).provider, "google", a);
    const r = resolveRoute(a, only("OPENROUTER_API_KEY"));
    assert.equal(r.ok, true, a); assert.equal(r.provider, "openrouter", a); assert.match(r.model, /^google\//);
    assert.equal(resolveRoute(a, {}).exit, 3, a);
  }
});

test("RL-4 Anthropic replies parse: text, usage, truncation and empty are told apart", async () => {
  const { parseResponse, callModel } = await loadCall();
  const p = parseResponse("anthropic", { content: [{ type: "text", text: "a" }, { type: "text", text: "b" }], usage: { input_tokens: 4, output_tokens: 2 }, stop_reason: "end_turn" });
  assert.equal(p.text, "ab"); assert.deepEqual(p.usage, { input: 4, output: 2, total: 6 }); assert.equal(p.finishReason, null);
  assert.equal(parseResponse("anthropic", { content: [], stop_reason: "max_tokens" }).finishReason, "MAX_TOKENS");
  const r = await callModel({ alias: "claude", prompt: "x", maxTokens: 10, env: only("ANTHROPIC_API_KEY"), fetchImpl: async () => ok({ content: [{ type: "text", text: "pong" }], usage: { input_tokens: 1, output_tokens: 1 } }) });
  assert.equal(r.status, "ok"); assert.equal(r.text, "pong"); assert.equal(r.provider, "anthropic");
  const cut = await callModel({ alias: "claude", prompt: "x", maxTokens: 10, env: only("ANTHROPIC_API_KEY"), fetchImpl: async () => ok({ content: [], stop_reason: "max_tokens" }) });
  assert.equal(cut.status, "not-run"); assert.match(cut.reason, /token cap/);
});

test("RL-5 the key never appears in a refusal or a result (scrubbed)", async () => {
  const { callModel } = await loadCall();
  const env = only("ANTHROPIC_API_KEY");
  const r = await callModel({ alias: "claude", prompt: "x", env, fetchImpl: async () => ok({ content: [{ type: "text", text: `echo ${KEYS.ANTHROPIC_API_KEY}` }] }) });
  assert.equal(JSON.stringify(r).includes(KEYS.ANTHROPIC_API_KEY), false);
});

test("RL-6 D3: roles resolve from roster data; a Claude-only environment gets a Claude reviewer, same family, not cross-family", async () => {
  const { loadPreset, resolveRole } = await loadRoster();
  const roster = loadPreset();
  const r = resolveRole(roster, "reviewer", only("ANTHROPIC_API_KEY"), { ownerFamily: "anthropic" });
  assert.equal(r.seat, "claude"); assert.equal(r.provider, "anthropic");
  assert.equal(r.same_family, true); assert.equal(r.cross_family, false);
});

test("RL-7 with more than one family available the reviewer is from a different family than the owner, and the card says cross-family", async () => {
  const { loadPreset, resolveRole } = await loadRoster();
  const r = resolveRole(loadPreset(), "reviewer", only("ANTHROPIC_API_KEY", "GEMINI_API_KEY"), { ownerFamily: "anthropic" });
  assert.equal(r.family, "google"); assert.equal(r.cross_family, true); assert.equal(r.same_family, false);
  const viaOr = resolveRole(loadPreset(), "reviewer", only("ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"), { ownerFamily: "anthropic" });
  assert.equal(viaOr.cross_family, true, "OpenRouter lets another family review a Claude build");
});

test("RL-8 no usable key for any seat of a role is reported absent, never faked; an unknown role throws", async () => {
  const { loadPreset, resolveRole } = await loadRoster();
  assert.deepEqual(resolveRole(loadPreset(), "reviewer", {}, {}), { absent: true, role: "reviewer" });
  assert.throws(() => resolveRole(loadPreset(), "janitor", only("ANTHROPIC_API_KEY"), {}), /unknown role/i);
});

test("RL-9 an override can reassign a role to other seats with no source edit; a role naming an unknown seat is refused", async () => {
  const { loadPreset, mergeRoster, resolveRole } = await loadRoster();
  const r = mergeRoster(loadPreset(), { roles: { reviewer: ["grok"] } });
  assert.equal(resolveRole(r, "reviewer", only("XAI_API_KEY"), {}).seat, "grok");
  assert.throws(() => mergeRoster(loadPreset(), { roles: { reviewer: ["ghost"] } }), /roster/i);
  assert.throws(() => mergeRoster(loadPreset(), { roles: { __proto__x: [], constructor: ["grok"] } }), /roster/i);
});

test("RL-10 a Claude call is priced at its own ceiling (15 in, 75 out per million), not the cheap default", async () => {
  const { resolveRoute, estimateCost } = await loadCall();
  const est = estimateCost(resolveRoute("claude", only("ANTHROPIC_API_KEY")), { prompt: "abcd", maxTokens: 1000 });
  assert.equal(est.maxUsd, (1 * 15 + 1000 * 75) / 1e6);
});

test("RL-11 QA-R1 a raw anthropic:id is priced at the Claude route's ceiling, same as the alias", async () => {
  const { resolveRoute, estimateCost } = await loadCall();
  const env = only("ANTHROPIC_API_KEY");
  const a = estimateCost(resolveRoute("claude", env), { prompt: "x".repeat(4000), maxTokens: 4096 });
  const raw = estimateCost(resolveRoute("anthropic:claude-sonnet-5-5", env), { prompt: "x".repeat(4000), maxTokens: 4096 });
  assert.equal(raw.maxUsd, a.maxUsd);
});

test("RL-12 QA-R2 the OpenRouter Claude route carries the same ceiling, so the fallback is not under-priced", async () => {
  const { resolveRoute, estimateCost } = await loadCall();
  const direct = estimateCost(resolveRoute("claude", only("ANTHROPIC_API_KEY")), { prompt: "abcd", maxTokens: 1000 });
  const viaOr = estimateCost(resolveRoute("claude", only("OPENROUTER_API_KEY")), { prompt: "abcd", maxTokens: 1000 });
  assert.equal(viaOr.maxUsd, direct.maxUsd);
  const raw = estimateCost(resolveRoute("openrouter:anthropic/claude-sonnet-5.5", only("OPENROUTER_API_KEY")), { prompt: "abcd", maxTokens: 1000 });
  assert.equal(raw.maxUsd, direct.maxUsd);
});

test("RL-13 QA-R3 no owner family given (undefined, null or empty) means no cross-family claim", async () => {
  const { loadPreset, resolveRole } = await loadRoster();
  for (const ownerFamily of [undefined, null, ""]) {
    const r = resolveRole(loadPreset(), "reviewer", only("ANTHROPIC_API_KEY", "GEMINI_API_KEY"), { ownerFamily });
    assert.equal(r.cross_family, false, String(ownerFamily)); assert.equal(r.same_family, false, String(ownerFamily));
  }
});

test("RL-14 QA-R4 the privacy note and usage name every host a call can reach, including api.anthropic.com", async () => {
  const { PRIVACY_NOTE } = await loadCall();
  for (const h of ["generativelanguage.googleapis.com", "openrouter.ai", "dashscope-intl.aliyuncs.com", "api.x.ai", "api.anthropic.com"]) assert.ok(PRIVACY_NOTE.includes(h), h);
});
