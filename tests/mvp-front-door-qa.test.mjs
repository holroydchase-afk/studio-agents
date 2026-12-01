// Post-build probes for tools/mvp-front-door.mjs, written by qa-tdd after reading the engineer's diff.
// QAFD-1..4 pin the bugs filed as QA-R1..QA-R4 (red until fixed). Fake secrets are built by concatenation only.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fd from "../tools/mvp-front-door.mjs";

const KEY = ["to", "ken=", "abcdefgh", "12345678"].join("");
const PW = ["pass", "word=", "hunter2", "hunter2"].join("");
const tick = (ms = 3) => new Promise((r) => setTimeout(r, ms));

test("QAFD-1 (QA-R1) two sends with the same title at the same moment get two different ids and keep both ideas", async () => {
  const files = new Map();
  const io = {
    exists: async (p) => { await tick(); return files.has(p); },
    writeFile: async (p, t) => { await tick(); files.set(p, t); },
    readFile: async (p) => files.get(p) ?? null,
  };
  const runner = fd.githubQueueRunner({ io });
  const [a, b] = await Promise.all([runner.submit("# Same Title\nUser: a\nIDEA-ONE"), runner.submit("# Same Title\nUser: b\nIDEA-TWO")]);
  assert.notEqual(a.id, b.id, "two ideas must not share one id");
  const texts = [...files.values()].join("\n");
  assert.match(texts, /IDEA-ONE/);
  assert.match(texts, /IDEA-TWO/);
});

test("QAFD-2 (QA-R2) a secret deep in a long answer is refused by applyAnswers with the secret message", () => {
  const r = fd.restate("A tiny app for my dad.");
  const value = `add\n${"x".repeat(5000)}\n${KEY}`;
  const a = fd.applyAnswers(r, [{ id: "features", value }]);
  assert.equal(a.ok, false);
  assert.match(a.reason, /key or password/);
});

test("QAFD-3 (QA-R3) a secret split across two lines of an answer is refused by applyAnswers, not by a later vague failure", () => {
  const r = fd.restate("A tiny app for my dad.");
  const a = fd.applyAnswers(r, [{ id: "problem", value: "to" + "ken:\nabcdefgh12345678" }]);
  assert.equal(a.ok, false);
  assert.match(a.reason, /key or password/);
});

test("QAFD-4 (QA-R4) a result card never shows a secret that a gate detail or receipt reason carries", () => {
  const card = fd.resultCard(
    { outcome: "complete", totals: { tokens: 5, rounds: 1 }, stopped: false, outcome_reason: `ok ${KEY}`, dependencies_added: [{ name: "x", reason: PW }] },
    { gates: [{ name: "tests", status: "fail", detail: PW }] },
  );
  const text = JSON.stringify(card);
  assert.doesNotMatch(text, /abcdefgh12345678/);
  assert.doesNotMatch(text, /hunter2hunter2/);
});

test("QAFD-5 (PS-R3) importing mvp-intake.mjs from a script whose filename is a suffix of it does not run the intake CLI", async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join, resolve } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const { pathToFileURL } = await import("node:url");
  const dir = mkdtempSync(join(tmpdir(), "qafd5-"));
  try {
    const script = join(dir, "intake.mjs");
    const target = pathToFileURL(resolve("tools/mvp-intake.mjs")).href;
    writeFileSync(script, `import ${JSON.stringify(target)};\nconsole.log("imported-only");\n`);
    const r = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 20000 });
    assert.equal(r.stdout.trim(), "imported-only");
    assert.equal(r.stderr, "", "the intake CLI must not have run");
    assert.equal(r.status, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("QAFD-6 (PS-R6) the demo CLI refuses a seed with anything but letters, digits, space, underscore or hyphen", async () => {
  for (const seed of ["sk-" + "a".repeat(24) + "!", "a<b>", "pass:word", "a/b", "a.b", "x\"y", "a=b"]) {
    const r = await fd.main(["demo", "--seed", seed]);
    assert.equal(r.code, 2, seed);
    assert.equal(r.out, "");
  }
  for (const seed of ["alpha", "my seed_1-x", "éè"]) assert.equal((await fd.main(["demo", "--seed", seed])).code, 0, seed);
});
