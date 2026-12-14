// Failing-first tests for tools/roster-preset.mjs (D7, one-key audit): one shipped roster preset is the single source
// of truth for seats, model ids, families, labels and price ceilings. model-call.mjs reads it; no id lives in code.
//   loadPreset() -> preset            mergeRoster(preset, override) -> roster (override layered over preset, never mutates)
//   resolveSeat(roster, seat) -> {family, label, prefer, routes}|null
//   cardFamilies(roster, seatNames) -> {families, cross_family}   (from the seats actually picked, not from keys)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = () => import(pathToFileURL(path.join(ROOT, "tools", "roster-preset.mjs")).href);
const loadCall = () => import(pathToFileURL(path.join(ROOT, "tools", "model-call.mjs")).href);
const key = ["fk", "orr", "0123456789abcdef"].join("-");
const okFetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: "hi" } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { status: 200 });

test("RP-1 the shipped preset names every seat with family, label, routes and a price ceiling", async () => {
  const { loadPreset } = await load();
  const p = loadPreset();
  for (const s of ["gemini", "gemini-hydrogen", "qwen", "grok"]) {
    const seat = p.seats[s];
    assert.ok(seat, s);
    assert.match(seat.family, /^[a-z]+$/);
    assert.match(seat.label, /^by:/);
    assert.ok(seat.prefer.length > 0);
    for (const r of Object.values(seat.routes)) assert.ok(r.model_id && typeof r.verified === "boolean");
  }
  assert.ok(p.ceiling_usd_per_m.in > 0 && p.ceiling_usd_per_m.out > 0);
});

test("RP-2 an override changes one seat's model id without touching the preset or other seats", async () => {
  const { loadPreset, mergeRoster } = await load();
  const p = loadPreset();
  const before = JSON.stringify(p);
  const r = mergeRoster(p, { seats: { qwen: { routes: { openrouter: { model_id: "qwen/qwen-next" } } } } });
  assert.equal(r.seats.qwen.routes.openrouter.model_id, "qwen/qwen-next");
  assert.equal(r.seats.qwen.routes.openrouter.verified, true, "untouched fields stay");
  assert.equal(r.seats.grok.routes.openrouter.model_id, p.seats.grok.routes.openrouter.model_id);
  assert.equal(JSON.stringify(p), before, "preset not mutated");
});

test("RP-3 a bad override is refused, never half-applied", async () => {
  const { loadPreset, mergeRoster } = await load();
  const p = loadPreset();
  for (const bad of [null, [], { seats: { qwen: { routes: { openrouter: { model_id: "../x" } } } } }, { seats: { qwen: { family: "" } } }, { seats: { nope: {} } }, { ceiling_usd_per_m: { in: -1 } }])
    assert.throws(() => mergeRoster(p, bad), /roster/i, JSON.stringify(bad));
});

test("RP-4 OUTBOUND: changing only the override changes the model id in the request, no source edit", async () => {
  const { resolveRoute, buildRequest } = await loadCall();
  const env = { OPENROUTER_API_KEY: key };
  const base = JSON.parse(buildRequest(resolveRoute("qwen", env), { prompt: "p", env }).body).model;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "roster-"));
  const file = path.join(dir, "override.json");
  fs.writeFileSync(file, JSON.stringify({ seats: { qwen: { routes: { openrouter: { model_id: "qwen/swapped-id" } } } } }));
  const env2 = { ...env, STUDIO_ROSTER_OVERRIDE: file };
  const swapped = JSON.parse(buildRequest(resolveRoute("qwen", env2), { prompt: "p", env: env2 }).body).model;
  assert.notEqual(base, swapped);
  assert.equal(swapped, "qwen/swapped-id");
});

test("RP-5 a missing or broken override file is a refusal that says so, not a silent fallback", async () => {
  const { resolveRoute } = await loadCall();
  const r = resolveRoute("qwen", { OPENROUTER_API_KEY: key, STUDIO_ROSTER_OVERRIDE: "/nonexistent/override.json" });
  assert.equal(r.ok, false);
  assert.match(r.reason, /roster override/i);
});

test("RP-6 one-family roster still yields a valid card, flagged not cross-family from the seats picked", async () => {
  const { loadPreset, mergeRoster, cardFamilies } = await load();
  const one = mergeRoster(loadPreset(), { seats: { qwen: { family: "alibaba" }, grok: { family: "alibaba" } } });
  const c = cardFamilies(one, ["qwen", "grok"]);
  assert.deepEqual(c.families, ["alibaba"]);
  assert.equal(c.cross_family, false);
  const two = cardFamilies(loadPreset(), ["qwen", "grok"]);
  assert.equal(two.cross_family, true);
  assert.throws(() => cardFamilies(loadPreset(), ["qwen", "ghost"]), /unknown seat/i);
  assert.throws(() => cardFamilies(loadPreset(), []), /seat/i);
});

test("RP-7 LEAK GUARD: model-call.mjs holds no model id, family or price table", () => {
  const src = fs.readFileSync(path.join(ROOT, "tools", "model-call.mjs"), "utf8");
  const preset = JSON.parse(fs.readFileSync(path.join(ROOT, "hosts", "roster.preset.json"), "utf8"));
  const ids = Object.values(preset.seats).flatMap((s) => Object.values(s.routes).map((r) => r.model_id));
  for (const id of ids) assert.equal(src.includes(id), false, `model id ${id} must live only in hosts/roster.preset.json`);
  assert.equal(/USD_(IN|OUT)_PER_M\s*=\s*\d/.test(src), false, "price ceilings come from the preset");
  assert.equal(/\bconst ALIASES\s*=/.test(src), false);
});

test("RP-8 behavior unchanged: default routes and the cost ceiling match the shipped preset", async () => {
  const { resolveRoute, estimateCost } = await loadCall();
  const { loadPreset } = await load();
  const p = loadPreset();
  const r = resolveRoute("grok", { OPENROUTER_API_KEY: key });
  assert.equal(r.model, p.seats.grok.routes.openrouter.model_id);
  const est = estimateCost(r, { prompt: "abcd", maxTokens: 1000 });
  assert.equal(est.maxUsd, (1 * p.ceiling_usd_per_m.in + 1000 * p.ceiling_usd_per_m.out) / 1e6);
  void okFetch;
});
