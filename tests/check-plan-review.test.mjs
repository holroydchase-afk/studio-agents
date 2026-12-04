// Failing-first tests for tools/check-plan-review.ts (docs/product/SPEC-PLAN-REVIEW.md, PLN-1..12, 16, 17, 18).
// The tool does not exist yet. PLN-13..15 (skill, standard section 4, README and agent-audit) are check() lines in tests/check.sh.
//
// INTERFACE (from the spec)
//   CLI: node tools/check-plan-review.ts <review.md> [--json]   (Node 22 type stripping, so no flags)
//   exit 0 valid; 1 invalid, one reason per line on stderr; 2 usage error or unreadable file.
//   The LAST ```plan-review block wins. Lines: verdict (Go|Fix first|Stop), seats, reviewer (fresh-context | other-model <name>),
//   challenge (non-empty), good and bad (non-empty, <= 60 words each), learn (non-empty, <= 30 words), run (non-empty: a command, "tap: ..." or "none: <reason>"), then PLN-R<n> | fix | done when.
//   Each of verdict, seats, reviewer, challenge, run appears exactly once. Fix lines: at most 3; Go 0; Fix first 1-3; Stop exactly 1.
//   fix <= 25 words, done when <= 15 words, IDs unique.
// ASSUMPTION for PLN-11: --json prints one JSON object with string fields verdict, reviewer, challenge, run and an array
//   `fixes` of {id, fix, doneWhen}. Engineer: if you pick other names, change this file and say so in the PR.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "check-plan-review.ts");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "check-plan-review-test-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

const FENCE = "`".repeat(3);
const words = (n) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const fixLine = (id, fix = "Add a rollback step to the plan", done = "A rollback command is in the plan") => `PLN-R${id} | ${fix} | ${done}`;

// Build a review. `over` replaces a header line's value; a value of null drops the line. `fixes` are raw lines.
function review({ verdict = "Fix first", seats = "staff-pm-mentor, principal-engineer-mentor", reviewer = "fresh-context",
  challenge = "Everyone assumes the night shift finishes before Chase wakes", run = "node tools/check-spec.mjs docs/product/SPEC-X.md",
  good = "One checker keeps every review the same shape, because a fixed block is cheap for Chase to read",
  bad = "The checker validates shape only, so a confident but wrong review still passes",
  learn = "A gate that checks form is only as good as the reviewer's independence",
  fixes = [fixLine(1)], extra = [] } = {}) {
  const head = [["verdict", verdict], ["seats", seats], ["reviewer", reviewer], ["challenge", challenge], ["good", good], ["bad", bad], ["learn", learn], ["run", run]]
    .filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`);
  return `Plan review.\n\n${FENCE}plan-review\n${[...head, ...extra, ...fixes].join("\n")}\n${FENCE}\n`;
}
const GO = (o = {}) => review({ verdict: "Go", fixes: [], ...o });

let n = 0;
function cli(text, args = []) {
  assert.ok(fs.existsSync(TOOL), "tools/check-plan-review.ts is missing");
  const f = path.join(tmp, `r${n++}.md`); fs.writeFileSync(f, text);
  return run([f, ...args]);
}
function run(args) {
  assert.ok(fs.existsSync(TOOL), "tools/check-plan-review.ts is missing");
  const r = spawnSync(process.execPath, [TOOL, ...args], { encoding: "utf8", timeout: 30000 });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "" };
}
const lines = (s) => s.split("\n").filter((l) => l.trim());
const valid = (r) => { assert.equal(r.code, 0, r.err); assert.equal(r.err, ""); };
const invalid = (r, re) => { assert.equal(r.code, 1, `expected exit 1, got ${r.code}: ${r.err}`); if (re) assert.match(r.err, re); assert.ok(lines(r.err).length >= 1); };

test("PLN-1 a valid Fix first block passes, silently", () => valid(cli(review())));
test("PLN-1 a valid Go block (no fixes) passes", () => valid(cli(GO())));
test("PLN-1 a valid Stop block with one fix passes", () => valid(cli(review({ verdict: "Stop" }))));
test("PLN-1 three fixes (the cap) pass", () => valid(cli(review({ fixes: [fixLine(1), fixLine(2), fixLine(3)] }))));
test("PLN-1 other-model with a name passes", () => valid(cli(review({ reviewer: "other-model gpt-grader" }))));

test("PLN-2 no plan-review block fails", () => invalid(cli("Looks fine to me.\n"), /plan-review/i));
test("PLN-2 an unclosed block fails", () => invalid(cli(`${FENCE}plan-review\nverdict: Go\n`), /plan-review|close/i));
test("PLN-2 an empty file fails with a reason, not a crash", () => { const r = cli(""); invalid(r, /plan-review/i); assert.doesNotMatch(r.err, /at .*\.ts:\d+|TypeError/); });

test("PLN-3 four fix lines fail", () => invalid(cli(review({ fixes: [1, 2, 3, 4].map((i) => fixLine(i)) })), /fix/i));
test("PLN-4 Go with a fix line fails", () => invalid(cli(GO({ fixes: [fixLine(1)] })), /go/i));
test("PLN-5 Fix first with no fix line fails", () => invalid(cli(review({ fixes: [] })), /fix/i));
test("PLN-5 Stop with no fix line (the reason) fails", () => invalid(cli(review({ verdict: "Stop", fixes: [] })), /stop|fix/i));
test("PLN-5 Stop with two fix lines fails", () => invalid(cli(review({ verdict: "Stop", fixes: [fixLine(1), fixLine(2)] })), /stop/i));

test("PLN-6 a missing run line fails", () => invalid(cli(review({ run: null })), /run/i));
test("PLN-6 an empty run line fails", () => invalid(cli(review({ run: "" })), /run/i));
test("PLN-6 run 'none:' with no reason fails", () => invalid(cli(review({ run: "none:" })), /run|none|reason/i));
test("PLN-6 run 'tap: <one tap>' passes", () => valid(cli(review({ run: "tap: Approve the PR in the queue" }))));
test("PLN-6 run 'none: <reason>' passes for a plan with nothing runnable", () => valid(cli(review({ run: "none: a naming plan, nothing executes" }))));
test("PLN-6 two run lines fail (exactly one)", () => invalid(cli(review({ extra: ["run: npm test"] })), /run/i));

test("PLN-7 a verdict outside Go, Fix first, Stop fails", () => invalid(cli(review({ verdict: "Maybe" })), /verdict/i));
test("PLN-7 a missing verdict fails", () => invalid(cli(review({ verdict: null })), /verdict/i));
test("PLN-7 two verdict lines fail", () => invalid(cli(review({ extra: ["verdict: Stop"] })), /verdict/i));
test("PLN-7 a missing seats line fails", () => invalid(cli(review({ seats: null })), /seats/i));

test("PLN-8 duplicate PLN-R ids fail", () => invalid(cli(review({ fixes: [fixLine(1), fixLine(1)] })), /duplicate|unique|PLN-R1/i));

test("PLN-9 the last block counts: valid first, invalid last fails", () => invalid(cli(GO() + "\nRevised:\n" + review({ verdict: "Maybe" })), /verdict/i));
test("PLN-9 the last block counts: invalid first, valid last passes", () => valid(cli(review({ verdict: "Maybe" }) + "\nRevised:\n" + GO())));

test("PLN-10 a fix of 26 words fails", () => invalid(cli(review({ fixes: [fixLine(1, words(26))] })), /25|words|fix/i));
test("PLN-10 a fix of exactly 25 words passes (boundary)", () => valid(cli(review({ fixes: [fixLine(1, words(25))] }))));
test("PLN-10 a done-when of 16 words fails", () => invalid(cli(review({ fixes: [fixLine(1, undefined, words(16))] })), /15|words|done/i));
test("PLN-10 a done-when of exactly 15 words passes (boundary)", () => valid(cli(review({ fixes: [fixLine(1, undefined, words(15))] }))));
test("PLN-10 a fix line missing its done-when part fails", () => invalid(cli(review({ fixes: ["PLN-R1 | Add a rollback step"] })), /done|PLN-R1|fix/i));

test("PLN-11 --json prints the parsed block", () => {
  const r = cli(review({ fixes: [fixLine(1), fixLine(2, "Name the owner", "An owner is named")] }), ["--json"]);
  assert.equal(r.code, 0, r.err);
  const d = JSON.parse(r.out);
  assert.equal(d.verdict, "Fix first");
  assert.equal(d.reviewer, "fresh-context");
  assert.ok(d.challenge && d.run);
  assert.deepEqual(d.fixes.map((f) => f.id), ["PLN-R1", "PLN-R2"]);
  assert.equal(d.fixes[1].fix, "Name the owner");
  assert.equal(d.fixes[1].doneWhen, "An owner is named");
});
test("PLN-11 --json works before the file argument too", () => {
  const f = path.join(tmp, "jsonfirst.md"); fs.writeFileSync(f, GO());
  const r = run(["--json", f]); assert.equal(r.code, 0, r.err); assert.equal(JSON.parse(r.out).verdict, "Go");
});
test("PLN-11 --json on an invalid block still exits 1 with reasons on stderr", () => invalid(cli(review({ verdict: "Maybe" }), ["--json"]), /verdict/i));

test("PLN-12 no arguments exits 2", () => { const r = run([]); assert.equal(r.code, 2); assert.ok(r.err.trim()); });
test("PLN-12 an unreadable file exits 2", () => assert.equal(run([path.join(tmp, "does-not-exist.md")]).code, 2));
test("PLN-12 two files exits 2", () => { const f = path.join(tmp, "two.md"); fs.writeFileSync(f, GO()); assert.equal(run([f, f]).code, 2); });
test("PLN-12 --json alone (no file) exits 2", () => assert.equal(run(["--json"]).code, 2));

test("PLN-16 a missing reviewer line fails", () => invalid(cli(review({ reviewer: null })), /reviewer/i));
test("PLN-16 reviewer 'self' fails", () => invalid(cli(review({ reviewer: "self" })), /reviewer/i));
test("PLN-16 reviewer 'same-thread' fails", () => invalid(cli(review({ reviewer: "same-thread" })), /reviewer/i));
test("PLN-16 reviewer 'other-model' with no name fails", () => invalid(cli(review({ reviewer: "other-model" })), /reviewer|name/i));
test("PLN-16 two reviewer lines fail", () => invalid(cli(review({ extra: ["reviewer: self"] })), /reviewer/i));

test("PLN-17 a missing challenge line fails", () => invalid(cli(review({ challenge: null })), /challenge/i));
test("PLN-17 an empty challenge fails", () => invalid(cli(review({ challenge: "" })), /challenge/i));
test("PLN-17 a whitespace-only challenge fails", () => invalid(cli(review({ challenge: "   " })), /challenge/i));
test("PLN-17 two challenge lines fail", () => invalid(cli(review({ extra: ["challenge: another one"] })), /challenge/i));

for (const k of ["good", "bad"]) {
  test(`PLN-18 a missing ${k} line fails`, () => invalid(cli(review({ [k]: null })), new RegExp(k, "i")));
  test(`PLN-18 an empty ${k} line fails`, () => invalid(cli(review({ [k]: "" })), new RegExp(k, "i")));
  test(`PLN-18 a whitespace-only ${k} line fails`, () => invalid(cli(review({ [k]: "   " })), new RegExp(k, "i")));
  test(`PLN-18 ${k} of 61 words fails`, () => invalid(cli(review({ [k]: words(61) })), new RegExp(`${k}|60|words`, "i")));
  test(`PLN-18 ${k} of exactly 60 words passes (boundary, not the old 25)`, () => valid(cli(review({ [k]: words(60) }))));
  test(`PLN-18 two ${k} lines fail (exactly one)`, () => invalid(cli(review({ extra: [`${k}: another`] })), new RegExp(k, "i")));
}
test("PLN-18 a missing learn line fails", () => invalid(cli(review({ learn: null })), /learn/i));
test("PLN-18 an empty learn line fails", () => invalid(cli(review({ learn: "" })), /learn/i));
test("PLN-18 learn of 31 words fails", () => invalid(cli(review({ learn: words(31) })), /learn|30|words/i));
test("PLN-18 learn of exactly 30 words passes (boundary)", () => valid(cli(review({ learn: words(30) }))));
test("PLN-18 two learn lines fail (exactly one)", () => invalid(cli(review({ extra: ["learn: again"] })), /learn/i));
test("PLN-18 Go with good, bad and learn but no fixes still passes", () => valid(cli(GO())));
test("PLN-18 --json carries good, bad and learn", () => {
  const r = cli(review(), ["--json"]); assert.equal(r.code, 0, r.err);
  const d = JSON.parse(r.out);
  assert.match(d.good, /fixed block/); assert.match(d.bad, /shape only/); assert.match(d.learn, /independence/);
});

test("one reason per broken rule, one per line (bad verdict + missing run + missing challenge)", () => {
  const r = cli(review({ verdict: "Maybe", run: null, challenge: null }));
  assert.equal(r.code, 1);
  const l = lines(r.err);
  assert.ok(l.length >= 3, r.err);
  for (const k of [/verdict/i, /run/i, /challenge/i]) assert.ok(l.some((x) => k.test(x)), `no line for ${k}: ${r.err}`);
});

// ---- Independent QA pass (qa-tdd, Dec 4). Append-only; tool not fixed. ----
test("QA-PLN-R1 a trailing unclosed plan-review block after a valid one fails (the last block counts)", () =>
  invalid(cli(GO() + `\nRevised, but I forgot to close it:\n${FENCE}plan-review\nverdict: Stop\n`), /plan-review|close/i));
test("QA-PLN-R2 an unclosed earlier block must not swallow a valid last block", () =>
  valid(cli(`${FENCE}plan-review\nverdict: Stop\n\nDraft abandoned.\n\n` + GO())));
test("QA-PLN-R3 many unclosed fences finish fast (no quadratic scan)", () => {
  const f = path.join(tmp, "huge.md"); fs.writeFileSync(f, `${FENCE}plan-review\n`.repeat(40000));
  const t0 = Date.now(); const r = run([f]);
  assert.equal(r.code, 1);
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms for a ~600 KB file`);
});
test("QA-PLN-R4 a seats line naming no known mentor seat fails", () =>
  invalid(cli(review({ seats: "banana" })), /seats/i));
test("QA-PLN-R5 reviewer 'other-model self' is not independent and fails", () =>
  invalid(cli(review({ reviewer: "other-model self" })), /reviewer/i));
test("QA-PLN-R6 a file saved with a UTF-8 BOM still has its block found", () =>
  valid(cli("\ufeff" + GO().replace(/^Plan review\.\n\n/, ""))));
test("QA-PLN-R7 a learn line that is only a hedge fails (spec: no hedging like 'could be' alone)", () =>
  invalid(cli(review({ learn: "could be" })), /learn|hedg/i));

// PLN-19 (SPM-R1): canary records. Expected green at the time of writing (records already exist).
test("PLN-19 canary reviews pass the checker; flawed is Stop, sound is not Stop with at most 1 fix; README table exists", () => {
  const dir = path.join(ROOT, "docs", "reviews", "canary");
  const flawed = run([path.join(dir, "flawed-review.md"), "--json"]);
  const sound = run([path.join(dir, "sound-review.md"), "--json"]);
  assert.equal(flawed.code, 0, flawed.err);
  assert.equal(sound.code, 0, sound.err);
  assert.equal(JSON.parse(flawed.out).verdict, "Stop");
  const s = JSON.parse(sound.out);
  assert.notEqual(s.verdict, "Stop");
  assert.ok(s.fixes.length <= 1);
  const readme = fs.readFileSync(path.join(dir, "README.md"), "utf8");
  assert.match(readme, /^\| Plan \| Review \| Expected \| Got \|/m);
});
