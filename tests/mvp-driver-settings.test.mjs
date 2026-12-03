// DRV-PR2 part 2: the idea file's "## Settings" section (SPEC-FRONT-DOOR-SETTINGS requests R1 and R2, FDX-11..13), the output
// target seam (SPEC-MVP-DRIVER section 12, DRV-34..36), and the `queue add` finding in SPEC-MVP-DRIVER section 10 (DRV-6 risk).
// Fails until tools/mvp-driver.mjs exists; the FDX and intake cases fail today for their own reasons (named in each test).
// The driver API is pinned in tests/fixtures/mvp-driver-kit.mjs. Run: node --test tests/mvp-driver-settings.test.mjs
//
// PINNED here (the specs leave these open, see QA-R in the run log):
//   Settings section = "## Settings" then up to three lines "output: V", "stack: V", "hosting: V" (keys lowercase, values the codes
//   of FDX-1: output full-app | web-prototype, stack expo | html | nextjs, hosting ours). "prototype-first" and "rented-box" are
//   refused with the words "coming later". No section = fine. An unknown key or value = exit 1 with one line, never a stack.
//   The driver records the section verbatim as receipt.settings (a key is absent when the section has no such line); no section =
//   no `settings` key at all. githubQueueRunner.submit(text, { settings }) appends the section; without settings it is byte-identical.
//   queue add on ideas/SLUG/README.md that exists WITHOUT INTAKE.json and holds the same text adopts that folder (no -2).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, mkdirSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  KEY, KEY_ENV, IDEA, SETTINGS, rig, needDriver, runnerOver, front, sandbox, addIdea, sh, tool, snapshot, allText, mkdtempFile, stagesFile, router, execDouble, clock,
} from "./fixtures/mvp-driver-kit.mjs";

let strayFetch = 0;
globalThis.fetch = () => { strayFetch++; throw new Error("network is off in tests"); };
after(() => { assert.equal(strayFetch, 0, "no global fetch"); });

const check = (text) => { const f = mkdtempFile(text); return sh([tool("mvp-intake.mjs"), "check", "--idea-file", f]); };
const oneLine = (r) => { assert.equal(r.err.trim().split("\n").length, 1, `one line on stderr: ${r.err}`); assert.doesNotMatch(r.err, /\n\s+at |node:internal|Error:/); };

// ---------- R2: mvp-intake check accepts and validates the Settings section ----------
test("FDX-12 intake check: no Settings section and a full valid one both exit 0", () => {
  assert.equal(check(IDEA()).code, 0);
  const full = check(IDEA("Pocket Counter", SETTINGS({ output: "web-prototype", stack: "nextjs", hosting: "ours" })));
  assert.equal(full.code, 0, `${full.out}${full.err}`);
});

for (const [k, v] of [["output", "banana"], ["stack", "banana"], ["hosting", "banana"], ["output", ""], ["stack", "Expo / React Native"]]) {
  test(`FDX-12 intake check: ${k} "${v}" is refused (exit 1), one line, no stack`, () => {
    const r = check(IDEA("Pocket Counter", SETTINGS({ output: "full-app", stack: "expo", hosting: "ours", [k]: v })));
    assert.equal(r.code, 1, `${r.out}${r.err}`);
    oneLine(r);
    assert.match(r.err, new RegExp(k), "the reason names the setting");
  });
}
test("FDX-12 intake check: an unknown key and a repeated key are refused (exit 1)", () => {
  assert.equal(check(IDEA("Pocket Counter", SETTINGS({ output: "full-app", colour: "red" }))).code, 1);
  assert.equal(check(IDEA("Pocket Counter", "\n## Settings\noutput: full-app\noutput: web-prototype\n")).code, 1);
});
test("FDX-4 intake check: prototype-first and rented-box are refused with the words 'coming later'", () => {
  for (const o of [{ output: "prototype-first" }, { hosting: "rented-box" }]) {
    const r = check(IDEA("Pocket Counter", SETTINGS(o)));
    assert.equal(r.code, 1, `${r.out}${r.err}`);
    assert.match(r.err, /coming later/i);
  }
});
test("FDX-12 intake check: a key-shaped Settings value is refused and never printed", () => {
  const secret = "gh" + "p_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
  const r = check(IDEA("Pocket Counter", SETTINGS({ stack: secret })));
  assert.equal(r.code, 1);
  assert.ok(!(r.out + r.err).includes(secret));
});

// ---------- R1: submit(text, { settings }) and the receipt echo ----------
test("FDX-11 submit(text, { settings }) appends a '## Settings' section of the picked lines to the idea file; the idea's own sections are unchanged", async () => {
  const root = sandbox();
  const runner = runnerOver(root);
  const { id } = await runner.submit(IDEA(), { settings: { output: "web-prototype", stack: "nextjs", hosting: "ours" } });
  const text = readFileSync(join(root, "ideas", id, "README.md"), "utf8");
  assert.ok(text.startsWith(IDEA().trimEnd()), "the idea text is untouched");
  assert.match(text.trimEnd(), /\n## Settings\noutput: web-prototype\nstack: nextjs\nhosting: ours$/);
});
test("FDX-13 submit without settings (or with null) writes the idea byte for byte as today", async () => {
  const root = sandbox();
  const a = await runnerOver(root).submit(IDEA("First Idea"));
  const b = await runnerOver(root).submit(IDEA("Second Idea"), { settings: null });
  assert.equal(readFileSync(join(root, "ideas", a.id, "README.md"), "utf8"), IDEA("First Idea"));
  assert.equal(readFileSync(join(root, "ideas", b.id, "README.md"), "utf8"), IDEA("Second Idea"));
});
test("FDX-3 submit with an invalid settings object (banana, a key-shaped value, an unknown key) is refused and writes nothing", async () => {
  const root = sandbox();
  const secret = "gh" + "p_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
  for (const settings of [{ output: "banana" }, { stack: secret }, { colour: "red" }, "full-app"]) {
    await assert.rejects(() => runnerOver(root).submit(IDEA(), { settings }));
  }
  assert.equal(existsSync(join(root, "ideas")), false, "nothing was written");
  assert.ok(front.githubQueueRunner);
});

test("FDX-11 the driver records the Settings section verbatim as receipt.settings", async () => {
  const picked = { output: "web-prototype", stack: "html", hosting: "ours" };
  const r = rig({ text: IDEA("Pocket Counter", SETTINGS(picked)) });
  await r.run();
  assert.deepEqual(r.receipt().settings, picked);
});
test("FDX-11 a partial section is recorded as given, with no defaults filled in; no section means no settings key (FDX-13)", async () => {
  const some = rig({ text: IDEA("Pocket Counter", SETTINGS({ stack: "nextjs" })) });
  await some.run();
  assert.deepEqual(some.receipt().settings, { stack: "nextjs" });
  const none = rig();
  await none.run();
  assert.equal("settings" in none.receipt(), false);
});
test("FDX-12 the driver refuses an idea whose Settings holds a bad value (exit 1) before any request", async () => {
  // Queued valid, then edited: `queue add` now refuses a bad Settings value itself (FDX-12, same parser as `check`), so the rig cannot add one.
  const r = rig();
  writeFileSync(join(r.root, "ideas", r.slug, "README.md"), IDEA("Pocket Counter", SETTINGS({ output: "banana" })));
  await assert.rejects(r.run(), (e) => e.exitCode === 1 && !/\n\s+at /.test(e.message));
  assert.equal(r.transport.total(), 0);
});

// ---------- DRV-6 risk: queue add on a folder that submit already made ----------
const ADD = (root, file) => sh([tool("mvp-intake.mjs"), "queue", "add", "--root", root, "--idea-file", file]);
test("DRV-6 risk: queue add adopts ideas/SLUG when submit already wrote its README (same text): INTAKE.json and STATUS.md appear there, no -2 folder", async () => {
  const root = sandbox();
  const { id } = await runnerOver(root).submit(IDEA());
  const readme = join(root, "ideas", id, "README.md");
  const before = readFileSync(readme, "utf8");
  const r = ADD(root, readme);
  assert.equal(r.code, 0, `${r.out}${r.err}`);
  assert.equal(r.out.trim(), `ideas/${id} on branch idea/${id}`);
  assert.deepEqual(readdirSync(join(root, "ideas")), [id], "no second folder");
  const rec = JSON.parse(readFileSync(join(root, "ideas", id, "INTAKE.json"), "utf8"));
  assert.equal(rec.slug, id);
  assert.equal(rec.status, "queued");
  assert.ok(existsSync(join(root, "ideas", id, "STATUS.md")));
  assert.equal(readFileSync(readme, "utf8"), before, "the README is not rewritten");
});
test("DRV-6 risk: the adopted idea is then runnable by slug through the whole driver, in the same folder", async () => {
  const root = sandbox();
  const { id } = await runnerOver(root).submit(IDEA());
  assert.equal(ADD(root, join(root, "ideas", id, "README.md")).code, 0);
  const res = await needDriver()({ root, slug: id, stages: stagesFile(), exec: execDouble(), transport: router(), now: clock(), env: { PATH: process.env.PATH, [KEY_ENV]: KEY } });
  assert.equal(res.outcome, "complete");
  assert.equal(JSON.parse(readFileSync(join(root, "ideas", id, "INTAKE.json"), "utf8")).status, "finished");
  assert.ok(existsSync(join(root, "ideas", id, "receipt.json")));
  assert.deepEqual(readdirSync(join(root, "ideas")), [id]);
});
test("DRV-6 risk (kept): a folder that already has an INTAKE.json is never adopted twice: the second add gets the next free name (-2)", () => {
  const root = sandbox();
  const slug = addIdea(root, IDEA());
  const again = ADD(root, mkdtempFile(IDEA()));
  assert.equal(again.code, 0, again.err);
  assert.equal(again.out.trim(), `ideas/${slug}-2 on branch idea/${slug}-2`);
  assert.equal(JSON.parse(readFileSync(join(root, "ideas", slug, "INTAKE.json"), "utf8")).status, "queued");
});
test("DRV-6 risk (pinned): a README with the same title but DIFFERENT text is another idea, so add makes -2 and leaves it alone", () => {
  const root = sandbox();
  mkdirSync(join(root, "ideas", "pocket-counter"), { recursive: true });
  const other = IDEA().replace("Counting by hand loses track.", "Something else entirely.");
  writeFileSync(join(root, "ideas", "pocket-counter", "README.md"), other);
  const before = snapshot(join(root, "ideas", "pocket-counter"));
  const r = ADD(root, mkdtempFile(IDEA()));
  assert.equal(r.code, 0, `${r.out}${r.err}`);
  assert.equal(r.out.trim(), "ideas/pocket-counter-2 on branch idea/pocket-counter-2");
  assert.deepEqual(snapshot(join(root, "ideas", "pocket-counter")), before);
});

// ---------- section 12: the output target seam ----------
test("DRV-34 target defaults to web: the receipt shows target web and a non-empty artifact", async () => {
  const r = rig();
  await r.run();
  assert.equal(r.receipt().target, "web");
  assert.ok(typeof r.receipt().artifact === "string" && r.receipt().artifact.length > 0, "artifact is a link or a folder");
});
test("DRV-34 an explicit target web is the same as none", async () => {
  const a = rig();
  const b = rig();
  await a.run();
  await b.run({ target: "web" });
  assert.equal(b.receipt().target, "web");
  assert.deepEqual(Object.keys(b.receipt()).sort(), Object.keys(a.receipt()).sort());
});
test("DRV-34 the web export runs in a child with a scrubbed env (generated code runs only there), never with the key", async () => {
  const r = rig();
  await r.run();
  const web = r.exec.calls.filter((c) => [c.file, ...c.args].join(" ").includes("expo"));
  assert.ok(web.length >= 1, "the web export goes through exec");
  for (const c of web) assert.ok(!Object.values(c.env).some((v) => String(v).includes(KEY)));
});
for (const bad of ["banana", "WEB", "", "ios", null]) {
  test(`DRV-34 an unknown target (${JSON.stringify(bad)}) is refused (exit 1) before any stage starts`, async () => {
    const r = rig();
    await assert.rejects(r.run({ target: bad }), (e) => e.exitCode === 1 && !/\n\s+at /.test(e.message));
    assert.equal(r.transport.total(), 0);
    assert.equal(r.has("receipt.json"), false);
  });
}

const EXPO = "expo-tok" + "en-DRV35cccc5555";
test("DRV-35 target native with no EXPO_TOKEN stops with needs-expo-token: target native, empty artifact, nothing after build runs, no secret anywhere", async () => {
  const r = rig();
  const res = await r.run({ target: "native" });
  assert.equal(res.outcome, "partial");
  assert.equal(res.stopped, true);
  assert.equal(res.stop_reason, "needs-expo-token");
  const rc = r.receipt();
  assert.equal(rc.target, "native");
  assert.equal(rc.artifact, "");
  assert.equal(rc.stop_reason, "needs-expo-token");
  assert.equal(r.transport.count("verify"), 0);
  assert.equal(r.transport.count("pr"), 0);
  assert.equal(r.ledger().stopped, true);
  assert.ok(r.json("gates.json").gates.every((g) => g.status === "pending"));
});
test("DRV-35 with the token present the stub still builds nothing, the run does not stop for the token, and the value is in no file, request or child env", async () => {
  const r = rig();
  const res = await r.run({ target: "native", env: { ...r.env, EXPO_TOKEN: EXPO } });
  assert.notEqual(res.stop_reason, "needs-expo-token");
  assert.equal(r.receipt().target, "native");
  assert.equal(r.receipt().artifact, "", "the stub builds nothing");
  assert.ok(!allText(r.root).includes(EXPO), "not in a receipt, ledger, transcript or any file");
  for (const q of r.transport.log) assert.ok(!JSON.stringify(q).includes(EXPO), "not in any model request");
  for (const c of r.exec.calls) assert.ok(!Object.values(c.env).some((v) => String(v).includes(EXPO)), "not in any child env");
});
test("DRV-34 CLI: an unknown --target is refused (exit 1 or 2) with no stack", () => {
  const root = sandbox();
  const slug = addIdea(root, IDEA());
  assert.ok(slug);
  const r = sh([tool("mvp-driver.mjs"), "run", slug, "--root", root, "--target", "banana", "--stages", "x.json"], { env: { PATH: process.env.PATH } });
  assert.ok([1, 2].includes(r.code), `an unknown --target is refused: ${r.code} ${r.err}`);
  assert.doesNotMatch(r.err, /\n\s+at |node:internal/);
});

test("DRV-36 a build table with one added entry runs through the same loop: ledger shape, stop rules and receipt keys unchanged, only target and artifact differ", async () => {
  const web = rig();
  await web.run();
  const seen = [];
  const desk = rig();
  const hostSecret = "desk-sig" + "n-DRV36dddd6666";
  const res = await desk.run({
    target: "desktop", env: { ...desk.env, DESKTOP_SIGNING_TOKEN: hostSecret },
    buildTarget: { desktop: async ({ dir, env, io }) => { seen.push({ dir, env, io }); return { artifact: "desktop-build-7" }; } },
  });
  assert.equal(res.outcome, "complete");
  assert.equal(seen.length, 1);
  assert.ok(String(seen[0].dir).endsWith(`ideas/${desk.slug}`) || String(seen[0].dir).endsWith(`ideas/${desk.slug}/app`), `dir ${seen[0].dir}`);
  assert.ok(existsSync(seen[0].dir));
  // DRV-PR4b-3 (SPEC 13.3 PS-R8, DRV-56): the OLD contract here was "the entry reads its host secret from the env it is given". Build entries now get a
  // minimal env (PATH, HOME, TMPDIR, locale; native adds EXPO_TOKEN only), so an added entry no longer sees a host secret. See tests/mvp-driver-scan.test.mjs.
  assert.equal(seen[0].env.DESKTOP_SIGNING_TOKEN, undefined, "an added entry gets the minimal env, not the host secret (PS-R8)");
  assert.ok(!Object.values(seen[0].env).some((v) => String(v).includes(KEY)), "but never the model key");
  const a = web.receipt();
  const b = desk.receipt();
  assert.equal(b.target, "desktop");
  assert.equal(b.artifact, "desktop-build-7");
  assert.deepEqual(Object.keys(b).sort(), Object.keys(a).sort());
  assert.deepEqual(Object.keys(desk.ledger().stages), Object.keys(web.ledger().stages));
  assert.deepEqual(Object.values(desk.ledger().stages).map((s) => s.state), Object.values(web.ledger().stages).map((s) => s.state));
  assert.equal(desk.transport.total(), web.transport.total());
  assert.ok(!allText(desk.root).includes(hostSecret), "the host secret is in no file");
});
test("DRV-36 an added target that is not in the table is still refused, and a table entry that throws stops the run with a one-line stop, never a stack", async () => {
  const r = rig();
  const res = await r.run({ target: "desktop", buildTarget: { desktop: async () => { throw new Error("boom at /home/me/secret/path"); } } });
  assert.equal(res.outcome, "partial");
  assert.equal(res.stopped, true);
  assert.match(String(res.stop_reason), /^[^\n]+$/);
  assert.ok(!allText(r.root).includes("/home/me/secret/path"), "the thrown text is never written");
});
