// M5.1 red tests for FDX-1..7 on the pure settings module (docs/product/SPEC-FRONT-DOOR-SETTINGS.md).
// Written by qa-tdd before the build: red until apps/front-door/src/settings.ts exists.
//
// The API these tests pin (the engineer builds exactly this; ask qa-tdd before changing it):
//   Values (stored, lower case):  output "full-app" | "web-prototype" | "prototype-first" (coming later)
//                                 stack  "expo" | "html" | "nextjs"        hosting "ours" | "rented-box" (coming later)
//   defaultSettings(partial?) -> { output, stack, hosting, picked: string[] }   no output -> full-app; stack follows output unless given
//   applyChoice(settings, key, value, { capabilities? }) -> { ok, settings, reason? }
//       key is "output" | "stack" | "hosting". Never throws, never changes its input. ok:false returns the input settings unchanged.
//       An explicit pick is recorded once in settings.picked (the key names, no repeats) and sticks; unpicked settings are
//       recomputed from the output type. capabilities lists the stacks the runner can build; absent = all three, [] = none.
//   validateSettings(value, { capabilities?, prototypeFirst? }) -> { ok, settings?, reason? }
//       null, non-objects and unknown values are { ok:false } with 0 throws; missing keys are filled from defaults;
//       "rented-box" and "prototype-first" (while prototypeFirst is not true) are refused with a reason containing "coming later";
//       a key-shaped string is refused and is never echoed.
//   settingsLine(settings) -> "Settings: Full app, Expo / React Native, hosted by us."  (a refused or key-shaped value is never shown)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SECRET = "sk-abcdefghijklmnopqrstuvwx";
async function load() { return import("../src/settings.ts"); }
const pick = (s) => ({ output: s.output, stack: s.stack, hosting: s.hosting });
const FULL_EXPO = { output: "full-app", stack: "expo", hosting: "ours" };

test("FDX-1 defaultSettings with no output is a full app on Expo hosted by us; a web prototype defaults to plain HTML", async () => {
  const { defaultSettings } = await load();
  assert.deepEqual(pick(defaultSettings()), FULL_EXPO);
  assert.deepEqual(pick(defaultSettings({})), FULL_EXPO);
  assert.deepEqual(pick(defaultSettings({ output: "web-prototype" })), { output: "web-prototype", stack: "html", hosting: "ours" });
  assert.deepEqual(defaultSettings().picked, [], "nothing is picked yet");
});

test("FDX-1 boundary: defaultSettings given null, an unknown output or junk never throws and falls back to the full-app defaults", async () => {
  const { defaultSettings } = await load();
  for (const bad of [null, undefined, "banana", 7, [], { output: "banana" }, { output: null }]) {
    let s;
    assert.doesNotThrow(() => { s = defaultSettings(bad); }, `defaultSettings(${JSON.stringify(bad)})`);
    assert.deepEqual(pick(s), FULL_EXPO, JSON.stringify(bad));
  }
});

test("FDX-2 a stack picked on purpose sticks when the output changes later; an unpicked stack follows the output", async () => {
  const { defaultSettings, applyChoice } = await load();
  const a = applyChoice(defaultSettings(), "stack", "nextjs");
  assert.equal(a.ok, true);
  const b = applyChoice(a.settings, "output", "web-prototype");
  assert.equal(b.ok, true);
  assert.equal(b.settings.stack, "nextjs", "the explicit pick sticks");
  assert.equal(b.settings.output, "web-prototype");
  const c = applyChoice(defaultSettings(), "output", "web-prototype");
  assert.equal(c.settings.stack, "html", "only the output was picked, so the stack is recomputed");
  const d = applyChoice(c.settings, "output", "full-app");
  assert.equal(d.settings.stack, "expo", "and it is recomputed again when the output changes back");
});

test("FDX-3 validateSettings refuses an unknown output and null with 0 throws, and fills a partial one from the defaults", async () => {
  const { validateSettings } = await load();
  let a, b, c;
  assert.doesNotThrow(() => { a = validateSettings({ output: "banana", stack: "expo", hosting: "ours" }); });
  assert.doesNotThrow(() => { b = validateSettings(null); });
  assert.doesNotThrow(() => { c = validateSettings({ stack: "nextjs" }); });
  assert.equal(a.ok, false);
  assert.ok(typeof a.reason === "string" && a.reason.trim() && !a.reason.includes("\n"), "one short line of reason");
  assert.doesNotMatch(a.reason, /coming later/, "an unknown value is not a coming-later value");
  assert.equal(b.ok, false);
  assert.equal(c.ok, true);
  assert.deepEqual(pick(c.settings), { output: "full-app", stack: "nextjs", hosting: "ours" });
});

test("FDX-3 boundary: odd values (a number, an array, text, an unknown stack, a wrong type, __proto__) are refused or ignored with 0 throws", async () => {
  const { validateSettings } = await load();
  for (const bad of [undefined, 0, -1, NaN, "full-app", [], [FULL_EXPO], true, () => 1]) {
    let r;
    assert.doesNotThrow(() => { r = validateSettings(bad); }, String(bad));
    assert.equal(r.ok, false, `validateSettings(${String(bad)})`);
  }
  for (const bad of [{ stack: "svelte" }, { hosting: "banana" }, { output: 3 }, { stack: ["expo"] }, { stack: "EXPO" }, { stack: " expo" }]) {
    assert.equal(validateSettings(bad).ok, false, JSON.stringify(bad));
  }
  assert.doesNotThrow(() => validateSettings(JSON.parse('{"__proto__":{"polluted":1},"stack":"html"}')));
  assert.equal({}.polluted, undefined, "no prototype pollution");
});

test("FDX-4 hosting rented-box and output prototype-first are refused as coming later, and the settings stay unchanged", async () => {
  const { validateSettings, applyChoice, defaultSettings } = await load();
  for (const bad of [{ hosting: "rented-box" }, { output: "prototype-first" }]) {
    const r = validateSettings(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.reason, /coming later/i);
    assert.equal(r.settings, undefined, "no half-applied settings come back");
  }
  const s = defaultSettings();
  const frozen = JSON.parse(JSON.stringify(s));
  for (const [k, v] of [["hosting", "rented-box"], ["output", "prototype-first"]]) {
    const r = applyChoice(s, k, v);
    assert.equal(r.ok, false);
    assert.match(r.reason, /coming later/i);
    assert.deepEqual(r.settings, frozen, "the returned settings equal the input");
  }
  assert.deepEqual(s, frozen, "the input is not changed");
  assert.equal(validateSettings({ output: "prototype-first" }, { prototypeFirst: true }).ok, true, "allowed once R3 lands");
});

test("FDX-5 a stack the runner cannot build is refused by capabilities; one with no capabilities builds nothing; absent means all", async () => {
  const { applyChoice, defaultSettings, validateSettings } = await load();
  const s = defaultSettings();
  const r = applyChoice(s, "stack", "nextjs", { capabilities: ["expo"] });
  assert.equal(r.ok, false);
  assert.deepEqual(pick(r.settings), FULL_EXPO, "unchanged");
  assert.equal(applyChoice(s, "stack", "expo", { capabilities: ["expo"] }).ok, true);
  assert.equal(validateSettings({ stack: "nextjs" }, { capabilities: ["expo"] }).ok, false);
  let none;
  assert.doesNotThrow(() => { none = applyChoice(s, "stack", "expo", { capabilities: [] }); });
  assert.equal(none.ok, false, "a runner with no capabilities can build no stack");
  assert.equal(applyChoice(s, "stack", "nextjs").ok, true, "no capabilities given means all three");
});

test("FDX-6 the same choice twice returns an equal object and records 1 pick; the input object is not changed", async () => {
  const { applyChoice, defaultSettings } = await load();
  const s = defaultSettings();
  const before = JSON.stringify(s);
  const one = applyChoice(s, "stack", "nextjs");
  const two = applyChoice(one.settings, "stack", "nextjs");
  assert.equal(JSON.stringify(s), before, "the input is not changed");
  assert.deepEqual(two.settings, one.settings);
  assert.deepEqual(two.settings.picked, ["stack"], "1 pick recorded");
  assert.notEqual(two.settings, one.settings, "a new object, not the old one");
  const frozen = Object.freeze({ ...defaultSettings(), picked: Object.freeze([]) });
  assert.doesNotThrow(() => applyChoice(frozen, "output", "web-prototype"), "a frozen input is fine");
});

test("FDX-6 boundary: an unknown key or non-string value is refused with 0 throws and changes nothing", async () => {
  const { applyChoice, defaultSettings } = await load();
  const s = defaultSettings();
  for (const [k, v] of [["colour", "red"], ["stack", "banana"], ["stack", null], ["stack", undefined], ["output", 5], ["__proto__", "x"], [null, "html"]]) {
    let r;
    assert.doesNotThrow(() => { r = applyChoice(s, k, v); }, `${String(k)}=${String(v)}`);
    assert.equal(r.ok, false);
    assert.deepEqual(r.settings, s);
  }
});

test("FDX-7 settingsLine reads exactly as the spec says for a full app on Expo and a prototype on plain HTML", async () => {
  const { settingsLine, defaultSettings } = await load();
  assert.equal(settingsLine(defaultSettings()), "Settings: Full app, Expo / React Native, hosted by us.");
  assert.equal(settingsLine(defaultSettings({ output: "web-prototype" })), "Settings: Quick web prototype, plain HTML, hosted by us.");
  assert.equal(settingsLine({ output: "web-prototype", stack: "nextjs", hosting: "ours" }), "Settings: Quick web prototype, Next.js, hosted by us.");
  assert.equal(settingsLine({ output: "full-app", stack: "html", hosting: "ours" }), "Settings: Full app, plain HTML, hosted by us.");
});

test("FDX-7 a key-shaped string as a value is refused and appears in 0 places", async () => {
  const { settingsLine, validateSettings, applyChoice, defaultSettings } = await load();
  for (const key of ["output", "stack", "hosting"]) {
    const bad = { ...FULL_EXPO, [key]: SECRET };
    const v = validateSettings(bad);
    assert.equal(v.ok, false, key);
    assert.ok(!JSON.stringify(v).includes(SECRET), `validate result echoes the key (${key})`);
    const line = settingsLine(bad);
    assert.ok(!String(line).includes(SECRET), `settingsLine echoes the key (${key})`);
    const a = applyChoice(defaultSettings(), key, SECRET);
    assert.equal(a.ok, false);
    assert.ok(!JSON.stringify(a).includes(SECRET), `applyChoice echoes the key (${key})`);
  }
});

test("FDX-7 boundary: settingsLine of null or junk never throws and is never a half-built line", async () => {
  const { settingsLine } = await load();
  for (const bad of [null, undefined, {}, "x", 3, { output: "banana", stack: "expo", hosting: "ours" }]) {
    let line;
    assert.doesNotThrow(() => { line = settingsLine(bad); }, JSON.stringify(bad));
    assert.equal(typeof line, "string");
    assert.doesNotMatch(line, /undefined|null|banana|\[object/);
  }
});

test("FDX-1..7 the module is pure: no I/O, no network, no clock and no React imports (core stays testable in Node)", () => {
  const src = readFileSync(new URL("../src/settings.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /from\s+["'](?:node:)?(?:fs|http|https|net|child_process)["']|\bfetch\(|Date\.now|new Date\(|from\s+["']react/);
});
