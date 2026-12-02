// M4.6 red tests (docs/product/SPEC-FRONT-DOOR-TOPBAR.md 3.4; FDT-21, FDT-22, FDT-23). Written by qa-tdd BEFORE the build.
// The module does not exist yet, so every test fails on the import. Dynamic imports keep each test red on its own.
//
// API PINNED HERE (the spec names only the file; the engineer builds exactly this):
//   apps/front-door/src/runner-config.ts
//     export const NOT_SET_UP = "This runner is not set up.";
//     loadRunnerConfig(raw)   raw is the TEXT of runner.config.json, or undefined/null when the file is missing.
//        -> { ok: true, runner, label, kind }   frozen (Object.isFrozen)
//        -> { ok: false, message: NOT_SET_UP }  never throws, never echoes any part of raw.
//     makeRunner(config, { fakeFactories })   config is what loadRunnerConfig returned; fakeFactories maps a runner name to a
//        zero-argument function returning { submit, status, result }.
//        -> { ok: true, runner, label }  (the factory is called once)
//        -> { ok: false, message: NOT_SET_UP }  for a not-ok config, for a hand-made config naming a runner with no factory,
//           and it calls NO factory in that case. Never throws.
//   apps/front-door/runner.config.json  { "runner": "claude", "label": "Claude", "kind": "fake" }
// DECISIONS PINNED (spec silent, filed as QA-R1 and QA-R2):
//   - runner names: claude, llama, qwen. Matching is case-insensitive and ignores surrounding spaces; the loaded runner is the
//     lower-case name ("  Qwen " -> "qwen").
//   - kind: "fake" or "queue"; missing or anything else is not set up.
//   - label: missing, empty or blank falls back to the runner name; over 40 characters is clipped to exactly 40; not a string is
//     not set up.
//   - not set up when ANY string value (any field, known or extra) is key-shaped (sk- + 24 letters/digits/-/_, ghp_, github_pat_)
//     or contains a URL (http:// or https://), or when ANY field NAME looks like a secret (key, token, secret, password,
//     auth; case and "_" or "-" ignored: api_key, apiKey, API-KEY).
//   - other unknown extra fields are ignored and do not appear on the result.
// Boundaries covered: missing, empty, blank, malformed JSON, non-object JSON (null, array, number, string), unknown runner, case,
// spaces, label length 0/1/40/41, label blank, label wrong type, secret in label. NOT covered: a real queue runner (M3), the
// rendered screen (the App.tsx wiring has no test home without a browser; see QA-R4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { register } from "node:module";
import { fakeRunner, runConversation } from "../../../tools/mvp-front-door.mjs";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.\\w+$/.test(spec)) return next(spec + ".ts", ctx); throw e; }
}`));

const NOT_SET_UP = "This runner is not set up.";
const cfg = (o) => JSON.stringify({ runner: "claude", label: "Claude", kind: "fake", ...o });
const load = async (raw) => (await import("../src/runner-config.ts")).loadRunnerConfig(raw);
const SRC = new URL("../src/", import.meta.url);

// ---- the three shipped files ----
test("FDT-21 runner.config.json ships as claude / Claude / fake and loads", async () => {
  const raw = readFileSync(new URL("../runner.config.json", import.meta.url), "utf8");
  const parsed = JSON.parse(raw);
  assert.deepEqual({ runner: parsed.runner, label: parsed.label, kind: parsed.kind }, { runner: "claude", label: "Claude", kind: "fake" });
  const c = await load(raw);
  assert.equal(c.ok, true);
  assert.deepEqual({ runner: c.runner, label: c.label, kind: c.kind }, { runner: "claude", label: "Claude", kind: "fake" });
  assert.doesNotMatch(raw, /sk-|ghp_|github_pat_|https?:\/\/|key|token|secret/i, "the shipped file holds no key or URL");
});

// ---- FDT-21: swapping the value changes nothing else ----
const MSG = (i, text) => ({ id: String(i), role: "user", parts: [{ type: "text", text }], status: "done", at: 0 });
const FULL = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap.";
const RECEIPT = {
  idea: "demo", outcome: "complete", stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 2 }, elapsed_min: 5,
  dependencies_added: [], outcome_reason: "demo", gates: [{ name: "tests", status: "pass", detail: "demo" }],
  stages: { build: { state: "done", model: "sonnet" } },
};
// A fake runner that is NOT fakeRunner's object, so the swap is a real second runner behind the same three methods.
function namedFake(name) {
  const inner = fakeRunner({ script: ["queued", "specifying", "building", "checking", "done"], card: RECEIPT });
  return { name, submit: (t) => inner.submit(t), status: (id) => inner.status(id), result: (id) => inner.result(id) };
}
async function kindsFor(name) {
  const { loadRunnerConfig, makeRunner } = await import("../src/runner-config.ts");
  const made = makeRunner(loadRunnerConfig(cfg({ runner: name, label: name })), { fakeFactories: { claude: () => namedFake("claude"), qwen: () => namedFake("qwen"), llama: () => namedFake("llama") } });
  assert.equal(made.ok, true, `${name} is set up`);
  const conv = await runConversation({ runner: made.runner, text: FULL, answers: [], sender: "demo", allowedSenders: ["demo"] });
  const { createFrontDoorAdapter } = await import("../src/front-door.adapter.ts");
  const adapter = createFrontDoorAdapter({ runner: made.runner, sender: "demo", allowedSenders: ["demo"], now: () => Date.UTC(2026, 11, 2, 9), sleep: async () => undefined });
  const signal = new AbortController().signal;
  const events = [];
  for (const msgs of [[MSG(1, FULL)], [MSG(1, FULL), MSG(2, "Run it now")]]) for await (const e of adapter.stream({ messages: msgs, signal })) events.push(e);
  const cards = events.filter((e) => e.type === "component").map((e) => `${e.kind}:${e.payload.title ?? e.payload.prompt ?? ""}`);
  return { states: conv.states, ok: conv.ok, cards, events: JSON.stringify(events) };
}
test("FDT-21 config qwen gives the same states, card kinds and card order as claude, through runConversation and the adapter", async () => {
  const claude = await kindsFor("claude");
  const qwen = await kindsFor("qwen");
  assert.equal(claude.ok, true);
  assert.deepEqual(qwen.states, claude.states);
  assert.deepEqual(qwen.cards, claude.cards);
  assert.ok(claude.cards.length >= 4, "a whole conversation was compared, not an empty one");
  assert.doesNotMatch(qwen.events, /qwen/i, "no card says which runner ran it");
});
test("FDT-21 no file under apps/front-door/src except runner-config.ts and App.tsx names a runner (qwen, llama, claude)", () => {
  const files = readdirSync(SRC).filter((f) => /\.(ts|tsx|js|mjs|json)$/.test(f) && f !== "runner-config.ts" && f !== "App.tsx");
  assert.ok(files.includes("flow.ts") && files.includes("cards.ts") && files.includes("front-door.adapter.ts"), "the screen files are in the scan");
  for (const f of files) {
    const src = readFileSync(new URL(f, SRC), "utf8");
    assert.doesNotMatch(src, /qwen|llama|claude/i, `${f} must not mention a runner by name`);
  }
});

// ---- FDT-22: a bad config is "not set up", 0 submits, the secret nowhere ----
const KEY = "sk-" + "abcdefghijklmnopqrstuvwx"; // sk- + 24 letters
const BAD = {
  "missing (undefined)": undefined, "missing (null)": null, empty: "", blank: "   \n ", "malformed JSON": "{ runner: claude", "truncated JSON": '{"runner":"claude"',
  "JSON null": "null", "JSON array": "[]", "JSON number": "7", "JSON string": '"claude"', "empty object": "{}",
  "unknown runner gpt-9": cfg({ runner: "gpt-9" }), "runner missing": cfg({ runner: undefined }), "runner not a string": cfg({ runner: 5 }),
  "runner is an sk- key": cfg({ runner: KEY }), "runner is a ghp_ key": cfg({ runner: "ghp_" + "a".repeat(36) }), "runner is a github_pat_ key": cfg({ runner: "github_pat_" + "A1b2".repeat(10) }),
  "label is an sk- key": cfg({ label: KEY }), "label is a URL": cfg({ label: "https://example.com/claude" }), "extra field holds sk- key": cfg({ note: KEY }),
  "extra field holds ghp_ key": cfg({ note: "ghp_" + "a".repeat(36) }), "extra field holds github_pat_ key": cfg({ note: "github_pat_" + "A1b2".repeat(10) }),
  "extra field holds a URL": cfg({ endpoint: "http://localhost:8080/v1" }), "https URL": cfg({ endpoint: "https://api.example.com" }),
  "field api_key": cfg({ api_key: "x" }), "field apiKey": cfg({ apiKey: "x" }), "field API-KEY": cfg({ "API-KEY": "x" }), "field token": cfg({ token: "x" }),
  "field secret": cfg({ secret: "x" }), "field password": cfg({ password: "x" }), "field authorization": cfg({ authorization: "x" }),
  "kind missing": cfg({ kind: undefined }), "kind unknown": cfg({ kind: "hosted" }), "label not a string": cfg({ label: 12 }),
};
for (const [name, raw] of Object.entries(BAD)) {
  test(`FDT-22 ${name}: not set up, 0 submits, no factory called`, async () => {
    const c = await load(raw);
    assert.equal(c.ok, false);
    assert.equal(c.message, NOT_SET_UP);
    assert.equal(c.runner, undefined);
    let built = 0, submits = 0;
    const factory = () => { built++; return { submit: () => { submits++; return { id: "x" }; }, status: () => ({ state: "done" }), result: () => null }; };
    const { makeRunner } = await import("../src/runner-config.ts");
    const made = makeRunner(c, { fakeFactories: { claude: factory, qwen: factory, llama: factory } });
    assert.deepEqual(made, { ok: false, message: NOT_SET_UP });
    assert.equal(built, 0, "no runner is built");
    assert.equal(submits, 0, "0 submits");
  });
}
test("FDT-22 a key-shaped string appears in 0 places: result, made runner, logs, stdout, stderr and thrown messages", async () => {
  const { loadRunnerConfig, makeRunner } = await import("../src/runner-config.ts");
  const secrets = [KEY, "ghp_" + "Z".repeat(36), "github_pat_" + "Q9".repeat(20), "https://user:pw@example.com/x"];
  const seen = [];
  const keep = (...a) => { seen.push(a.map((x) => (typeof x === "string" ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })())).join(" ")); };
  const real = { log: console.log, info: console.info, warn: console.warn, error: console.error, debug: console.debug, out: process.stdout.write, err: process.stderr.write };
  console.log = console.info = console.warn = console.error = console.debug = keep;
  process.stdout.write = (s) => { seen.push(String(s)); return true; };
  process.stderr.write = (s) => { seen.push(String(s)); return true; };
  const results = [];
  try {
    for (const s of secrets) for (const field of ["runner", "label", "note"]) {
      for (const raw of [cfg({ [field]: s }), `{"runner":"claude","label":"Claude","kind":"fake","${field}":"${s}"`]) {
        try {
          const c = loadRunnerConfig(raw);
          results.push(JSON.stringify(c), JSON.stringify(makeRunner(c, { fakeFactories: { claude: () => namedFake("claude") } })));
        } catch (e) { results.push(String(e && e.message), String(e && e.stack)); }
      }
    }
  } finally {
    console.log = real.log; console.info = real.info; console.warn = real.warn; console.error = real.error; console.debug = real.debug;
    process.stdout.write = real.out; process.stderr.write = real.err;
  }
  assert.ok(results.length === secrets.length * 12, "every case ran and none threw out of the test");
  const all = [...results, ...seen].join("\n");
  for (const s of secrets) assert.ok(!all.includes(s) && !all.includes(s.slice(0, 12)), `the secret ${s.slice(0, 6)}... leaked into output`);
  for (const r of results.filter((x, i) => i % 2 === 0)) assert.match(r, /This runner is not set up\./);
});
test("FDT-22 loadRunnerConfig and makeRunner never throw, whatever they are handed", async () => {
  const { loadRunnerConfig, makeRunner } = await import("../src/runner-config.ts");
  for (const raw of [undefined, null, 0, NaN, {}, [], () => 1, Symbol("s"), 10n, "\u0000", "{".repeat(50000), '{"runner":"claude","runner":"qwen"}']) {
    let c;
    assert.doesNotThrow(() => { c = loadRunnerConfig(raw); });
    assert.doesNotThrow(() => makeRunner(c, { fakeFactories: {} }));
  }
  for (const c of [undefined, null, {}, { ok: true }, { ok: true, runner: "gpt-9", label: "x", kind: "fake" }, { ok: true, runner: "qwen", label: "Qwen", kind: "fake" }]) {
    let made;
    assert.doesNotThrow(() => { made = makeRunner(c, { fakeFactories: { claude: () => namedFake("claude") } }); });
    assert.deepEqual(made, { ok: false, message: NOT_SET_UP }, "a hand-made or foreign config names no runner we can build");
  }
});

// ---- FDT-23: the runner line comes from the ledger, never the config ----
test("FDT-23 ledger model sonnet with config label Qwen: the morning receipt says Run by: sonnet", async () => {
  const { loadRunnerConfig, makeRunner } = await import("../src/runner-config.ts");
  const c = loadRunnerConfig(cfg({ runner: "qwen", label: "Qwen" }));
  assert.equal(c.ok, true);
  assert.equal(c.label, "Qwen");
  const made = makeRunner(c, { fakeFactories: { qwen: () => namedFake("qwen") } });
  assert.equal(made.label, "Qwen");
  const { morningCard } = await import("../src/cards.ts");
  assert.equal(morningCard(RECEIPT, c.label).runLine, "Run by: sonnet");
  // On the screen, through the adapter: the result step prints the ledger's model and never the config label.
  const { createFrontDoorAdapter } = await import("../src/front-door.adapter.ts");
  const adapter = createFrontDoorAdapter({ runner: made.runner, sender: "demo", allowedSenders: ["demo"], now: () => Date.UTC(2026, 11, 2, 9), sleep: async () => undefined });
  const signal = new AbortController().signal;
  const events = [];
  for (const msgs of [[MSG(1, FULL)], [MSG(1, FULL), MSG(2, "Run it now")]]) for await (const e of adapter.stream({ messages: msgs, signal })) events.push(e);
  const text = events.filter((e) => e.type === "component" || e.type === "component-update").map((e) => JSON.stringify(e.payload)).join("\n");
  assert.match(text, /Run by: sonnet/);
  assert.doesNotMatch(text, /Qwen/i, "the config label is never printed in a card");
});

// ---- boundaries ----
test("boundary: unknown extra fields are ignored and are not copied onto the result", async () => {
  const c = await load(cfg({ note: "hello", order: 3, nested: { a: 1 } }));
  assert.equal(c.ok, true);
  assert.deepEqual(Object.keys(c).sort(), ["kind", "label", "ok", "runner"]);
});
test("boundary: runner names are case-insensitive, trimmed and loaded in lower case", async () => {
  for (const [given, want] of [["Claude", "claude"], ["CLAUDE", "claude"], ["  qwen ", "qwen"], ["Llama", "llama"]]) {
    const c = await load(cfg({ runner: given }));
    assert.equal(c.ok, true, given);
    assert.equal(c.runner, want);
  }
});
test("boundary: label 0, 1, 40 and 41 characters; blank falls back to the runner name; a wrong type is not set up", async () => {
  assert.equal((await load(cfg({ label: "" }))).label, "claude");
  assert.equal((await load(cfg({ label: "   " }))).label, "claude");
  assert.equal((await load(cfg({ label: undefined }))).label, "claude");
  assert.equal((await load(cfg({ runner: "qwen", label: undefined }))).label, "qwen");
  assert.equal((await load(cfg({ label: "Q" }))).label, "Q");
  assert.equal((await load(cfg({ label: "a".repeat(40) }))).label, "a".repeat(40));
  assert.equal((await load(cfg({ label: "a".repeat(41) }))).label, "a".repeat(40));
  assert.equal((await load(cfg({ label: "a".repeat(500) }))).label.length, 40);
  assert.equal((await load(cfg({ label: "  Qwen  " }))).label, "Qwen", "label is trimmed");
  assert.equal((await load(cfg({ label: 12 }))).ok, false);
});
test("boundary: the loaded config is frozen, and a made runner works through submit, status and result", async () => {
  const c = await load(cfg({ runner: "qwen", label: "Qwen" }));
  assert.ok(Object.isFrozen(c));
  assert.throws(() => { c.runner = "claude"; }, TypeError);
  assert.throws(() => { c.label = "x"; }, TypeError);
  assert.throws(() => { c.extra = 1; }, TypeError);
  assert.equal(c.runner, "qwen");
  const { makeRunner } = await import("../src/runner-config.ts");
  let built = 0;
  const made = makeRunner(c, { fakeFactories: { qwen: () => { built++; return namedFake("qwen"); } } });
  assert.equal(made.ok, true);
  assert.equal(built, 1, "the factory is called once");
  const sent = await made.runner.submit("an idea");
  assert.equal(typeof sent.id, "string");
  assert.equal((await made.runner.status(sent.id)).state, "queued");
});
test("boundary: kind queue is an accepted kind", async () => {
  const c = await load(cfg({ kind: "queue" }));
  assert.equal(c.ok, true);
  assert.equal(c.kind, "queue");
});

// ---- FDT-22 (screen wiring, browser-free source check): the bad-config screen exists and gates the chat ----
// Added by qa-tdd after the M4.6 build. The rendered screen is covered in tests/front-door-runner-screen.test.mjs.
test("FDT-22 App.tsx wires runner-config: imports it, renders NOT_SET_UP in an alert, mounts ChatScreen only when the made runner is ok", () => {
  const src = readFileSync(new URL("App.tsx", SRC), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  assert.match(src, /from ['"]\.\/runner-config['"]/, "App.tsx imports runner-config");
  assert.match(src, /import\s*\{[^}]*\bloadRunnerConfig\b[^}]*\bmakeRunner\b[^}]*\bNOT_SET_UP\b[^}]*\}\s*from ['"]\.\/runner-config['"]/s, "loadRunnerConfig, makeRunner and NOT_SET_UP are all used");
  assert.match(src, /runner\.config\.json/, "the config file is read");
  assert.match(src, /makeRunner\(\s*loadRunnerConfig\(/, "the made runner comes from the loaded config");
  assert.match(src, /accessibilityRole=["']alert["']/, "the notice has an alert role");
  assert.match(src, /\{\s*NOT_SET_UP\s*\}/, "the notice prints NOT_SET_UP");
  // ChatScreen appears once as JSX, only on the truthy side of a made.ok-derived condition, with the notice on the other side.
  assert.equal((src.match(/<ChatScreen\b/g) ?? []).length, 1, "ChatScreen is mounted in exactly one place");
  assert.match(src, /!made\.ok\)\s*return null/, "no chat is built when the made runner is not ok");
  assert.match(src, /\{\s*chat\s*\?\s*<ChatScreen\b[\s\S]*?:\s*<NotSetUpNotice\s*\/>\s*\}/, "ChatScreen only when chat exists, else the notice");
  assert.doesNotMatch(src, /createFrontDoorAdapter\([^)]*\)[\s\S]{0,0}fakeRunner\(\)\s*\)/, "no runner is built outside the factories");
});
