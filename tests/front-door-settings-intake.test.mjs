// FDX-12 (docs/product/SPEC-FRONT-DOOR-SETTINGS.md 3 and 6, request R2): mvp-intake check accepts an idea file with a
// "## Settings" section of 3 labelled lines and refuses an unknown value, exit 1 with a one-line reason on stderr.
// Written by qa-tdd before the build. tools/mvp-intake.mjs is NOT edited by the front-door thread (top-bar thread owns it);
// until it changes, the refusal tests are red and the accepting ones are green on purpose (they guard against the Settings
// section making every run fail: the spec's second risk).
// Pinned section layout (same as the flow writes): "## Settings" then "Output: <label>", "Stack: <label>", "Hosting: <label>".
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "node:module";
import { fakeRunner, resultCard } from "../tools/mvp-front-door.mjs";

register("data:text/javascript," + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  try { return await next(spec, ctx); } catch (e) { if (/^\\.\\.?\\//.test(spec) && !/\\.\\w+$/.test(spec)) return next(spec + ".ts", ctx); throw e; }
}`));

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = join(ROOT, "tools", "mvp-intake.mjs");
const tmp = mkdtempSync(join(tmpdir(), "fdx12-"));
process.on("exit", () => rmSync(tmp, { recursive: true, force: true }));
let n = 0;

const BASE = [
  "# Dog Walker Week View",
  "User: A solo dog walker who wants to see this week's bookings at a glance.",
  "Problem: Bookings live in text threads, so double bookings happen.",
  "Features:",
  "- See this week's bookings", "- Add a booking in two taps", "- Mark a walk done",
  "Not in v1: Payments, accounts, a backend, real client data.",
  "Success: She opens it Monday and sees the week without asking anyone.",
].join("\n") + "\n";
const SETTINGS = (o = "Full app", s = "Expo / React Native", h = "Hosted by us") => `\n## Settings\nOutput: ${o}\nStack: ${s}\nHosting: ${h}\n`;
const check = (text) => {
  const f = join(tmp, `idea-${n++}.txt`);
  writeFileSync(f, text);
  const r = spawnSync(process.execPath, [TOOL, "check", "--idea-file", f], { encoding: "utf8", timeout: 30000 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
};
const refused = (r, why) => {
  assert.equal(r.code, 1, `${why}: expected exit 1, got ${r.code}: ${r.out}${r.err}`);
  assert.equal(r.err.trim().split("\n").length, 1, `one-line reason expected: ${r.err}`);
  assert.doesNotMatch(r.err, /\n\s+at |node:internal/, "no stack trace");
};

test("FDX-12 an idea file with a valid '## Settings' section passes intake (exit 0), for each allowed combination", () => {
  for (const [o, s, h] of [["Full app", "Expo / React Native", "Hosted by us"], ["Quick web prototype", "Plain HTML", "Hosted by us"], ["Quick web prototype", "Next.js", "Hosted by us"], ["Full app", "Plain HTML", "Hosted by us"]]) {
    const r = check(BASE + SETTINGS(o, s, h));
    assert.equal(r.code, 0, `${o} / ${s} / ${h}: ${r.out}${r.err}`);
  }
});

test("FDX-12 the idea file the flow really writes passes intake with its Settings section", async () => {
  const { createFlow } = await import("../apps/front-door/src/flow.ts");
  const submits = [];
  const inner = fakeRunner({ script: ["queued", "done"], card: resultCard({ idea: "d", outcome: "complete", stopped: false, stop_reason: null, totals: { tokens: 0, rounds: 1 }, elapsed_min: 1, dependencies_added: [], outcome_reason: "d" }, { gates: [] }) });
  const runner = { submit: (t) => { submits.push(t); return inner.submit(t); }, status: (i) => inner.status(i), result: (i) => inner.result(i) };
  const f = createFlow({ runner, sender: "demo", allowedSenders: ["demo"], now: () => 0, settings: {} });
  let s = await f.step(f.start(), { type: "send", text: "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap." });
  s = await f.step(s, { type: "tap", label: "Looks right" });
  s = await f.step(s, { type: "tap", label: "Run it now" });
  s = await f.step(s, { type: "tap", label: "Use defaults and run" });
  assert.equal(submits.length, 1);
  assert.match(submits[0], /\n## Settings\n/, "the flow wrote a Settings section");
  const r = check(submits[0]);
  assert.equal(r.code, 0, `${r.out}${r.err}`);
});

test("FDX-12 a Settings value of banana is refused with exit 1 and a one-line reason, on each of the three lines", () => {
  refused(check(BASE + SETTINGS("banana")), "output banana");
  refused(check(BASE + SETTINGS(undefined, "banana")), "stack banana");
  refused(check(BASE + SETTINGS(undefined, undefined, "banana")), "hosting banana");
});

test("FDX-12 a coming-later value (Rented box, Prototype first, then full app) is refused as intake, not accepted silently", () => {
  refused(check(BASE + SETTINGS(undefined, undefined, "Rented box")), "rented box");
  refused(check(BASE + SETTINGS("Prototype first, then full app")), "prototype first");
});

test("FDX-12 boundary: a missing line, a repeated section and a key-shaped value are each refused with a one-line reason", () => {
  refused(check(BASE + "\n## Settings\nOutput: Full app\nStack: Expo / React Native\n"), "hosting line missing");
  refused(check(BASE + SETTINGS() + SETTINGS()), "section twice");
  refused(check(BASE + SETTINGS(undefined, "sk-abcdefghijklmnopqrstuvwx")), "key-shaped value");
});

test("FDX-12 the refusal reason does not repeat a key-shaped value", () => {
  const r = check(BASE + SETTINGS(undefined, "sk-abcdefghijklmnopqrstuvwx"));
  assert.ok(!(r.out + r.err).includes("sk-abcdefghijklmnopqrstuvwx"));
});

test("FDX-12 an idea file with no Settings section still passes (older callers, FDX-13)", () => {
  assert.equal(check(BASE).code, 0);
});
