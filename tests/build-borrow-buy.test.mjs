// Tests for the build/borrow/buy specialty (SPEC-BUILD-BORROW-BUY.md, code BBB). Written test-first by qa-tdd (M1.1):
// BBB-1..8 and BBB-10..12 are red until the engineer builds tools/check-bbb.mjs, the skill, the staff-pm edit (M1.2)
// and the eval folders exist (M2.1). BBB-9 (scored regression round), BBB-13 and BBB-14 (manual) are not here.
//
// Contract under test (from the spec's "Output contract"): ```bbb fenced blocks of key: value lines.
//   CLI: node tools/check-bbb.mjs <file> [--today YYYY-MM-DD]      -> per block "block N: valid" or "block N: <problem>"
//        node tools/check-bbb.mjs --ledger <file> [--today ...]    -> rows of 8 fields, "STALE BBB-n" when recheck < today
// Assumptions the tests pin (the spec is silent, the engineer may ask to change them): errors name the file line as
// "line N" or ":N"; per-block lines read "block N: valid"; a missing verdict is reported with the word "verdict".
// Every tool test asserts the tool file exists first, so a missing tool is the red reason and never a vacuous exit 1.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "check-bbb.mjs");
const FIX = path.join(ROOT, "tests", "fixtures", "bbb");
const SKILL_DIR = path.join(ROOT, "plugins", "studio", "skills", "build-borrow-buy");
const EVALS = path.join(ROOT, "plugins", "studio", "evals");
const STAFF_PM = path.join(ROOT, "plugins", "studio", "agents", "staff-pm.md");
const STAFF_PM_BASELINE_BYTES = 14273; // staff-pm.md at da2ae9c, before this change
const fx = (n) => fs.readFileSync(path.join(FIX, n), "utf8");
const TODAY = "2026-12-11";

function run(args, content, name = "note.md") {
  assert.ok(fs.existsSync(TOOL), "tools/check-bbb.mjs is missing (M1.2 builds it)");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bbb-"));
  const file = path.join(dir, name);
  if (content !== undefined) fs.writeFileSync(file, content);
  const r = spawnSync(process.execPath, [TOOL, ...args(file)], { encoding: "utf8", cwd: dir });
  return { ...r, out: `${r.stdout}${r.stderr}`, file };
}
const checkFile = (content, today = TODAY) => run((f) => [f, "--today", today], content);
const checkLedger = (content, today = TODAY) => run((f) => ["--ledger", f, "--today", today], content);
const lineOf = (content, startsWith) => content.split("\n").findIndex((l) => l.startsWith(startsWith)) + 1;
const swapLine = (content, startsWith, replacement) =>
  content.split("\n").map((l) => (l.startsWith(startsWith) ? replacement : l)).join("\n");
const dropLine = (content, startsWith) => content.split("\n").filter((l) => !l.startsWith(startsWith)).join("\n");
const frontmatter = (text) => {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  return m ? { fm: m[1], body: text.slice(m[0].length) } : { fm: "", body: text };
};
const fmField = (fm, key) => (fm.match(new RegExp(`^${key}: *(.*)$`, "m")) || [])[1];

const LICENSE = "claim: borrow | license |";
const verifiedLicense = (tail) => `claim: borrow | license | permissive license, attribution required | verified | ${tail}`;

// ---------------------------------------------------------------- BBB-1: the skill files
test("BBB-1 SKILL.md exists, name equals folder, has a description, at most 3500 bytes", () => {
  const f = path.join(SKILL_DIR, "SKILL.md");
  assert.ok(fs.existsSync(f), "plugins/studio/skills/build-borrow-buy/SKILL.md is missing");
  const text = fs.readFileSync(f, "utf8");
  const { fm } = frontmatter(text);
  assert.equal(fmField(fm, "name"), "build-borrow-buy");
  assert.ok((fmField(fm, "description") || "").length > 0, "description is empty");
  assert.ok(Buffer.byteLength(text) <= 3500, `SKILL.md is ${Buffer.byteLength(text)} bytes, cap 3500`);
});
test("BBB-1 SKILL.md has the headings Contract, Sources, Ledger and Limits", () => {
  const f = path.join(SKILL_DIR, "SKILL.md");
  assert.ok(fs.existsSync(f), "SKILL.md is missing");
  const text = fs.readFileSync(f, "utf8");
  for (const h of ["Contract", "Sources", "Ledger", "Limits"]) {
    assert.match(text, new RegExp(`^#{1,3}\\s+${h}\\b`, "m"), `missing heading: ${h}`);
  }
});
test("BBB-1 reference.md sits beside SKILL.md and holds a bbb example", () => {
  const f = path.join(SKILL_DIR, "reference.md");
  assert.ok(fs.existsSync(f), "reference.md is missing beside SKILL.md");
  assert.match(fs.readFileSync(f, "utf8"), /^```bbb$/m, "reference.md has no ```bbb example block");
});

// ---------------------------------------------------------------- BBB-2: staff-pm wiring
test("BBB-2 staff-pm.md frontmatter skills lists build-borrow-buy as a list item", () => {
  const { fm } = frontmatter(fs.readFileSync(STAFF_PM, "utf8"));
  const m = fm.match(/^skills:\s*\n((?:\s*- .*\n?)+)/m);
  assert.ok(m, "staff-pm.md has no `skills:` list in its frontmatter");
  assert.ok(m[1].split("\n").some((l) => /^\s*- build-borrow-buy\s*$/.test(l)), "build-borrow-buy is not a list item");
});
test("BBB-2 the staff-pm body points to the skill in at most 3 lines", () => {
  const { body } = frontmatter(fs.readFileSync(STAFF_PM, "utf8"));
  const n = body.split("\n").filter((l) => l.includes("build-borrow-buy")).length;
  assert.ok(n >= 1, "the body never mentions build-borrow-buy");
  assert.ok(n <= 3, `the pointer takes ${n} lines, cap 3`);
});
test("BBB-2 staff-pm.md grows by at most 600 bytes", () => {
  const size = fs.statSync(STAFF_PM).size;
  assert.ok(size > STAFF_PM_BASELINE_BYTES, `staff-pm.md is still ${size} bytes: the pointer was not added`);
  assert.ok(size - STAFF_PM_BASELINE_BYTES <= 600, `staff-pm.md grew by ${size - STAFF_PM_BASELINE_BYTES} bytes, cap 600`);
});

// ---------------------------------------------------------------- BBB-3: sync.sh
test("BBB-3 sync.sh with staff-pm installs the skill identical to the plugin's (diff -r)", () => {
  assert.ok(fs.existsSync(path.join(SKILL_DIR, "SKILL.md")), "the plugin has no build-borrow-buy skill to install");
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "bbb-sync-"));
  const s = spawnSync("bash", [path.join(ROOT, "scripts", "sync.sh"), repo, "staff-pm"], { encoding: "utf8" });
  assert.equal(s.status, 0, s.stderr);
  const installed = path.join(repo, ".claude", "skills", "build-borrow-buy");
  assert.ok(fs.existsSync(installed), "staff-pm sync did not install .claude/skills/build-borrow-buy/");
  const d = spawnSync("diff", ["-r", SKILL_DIR, installed], { encoding: "utf8" });
  assert.equal(d.status, 0, `installed skill differs:\n${d.stdout}`);
});
test("BBB-3 sync.sh engineer installs no skills", () => {
  assert.ok(fs.existsSync(path.join(SKILL_DIR, "SKILL.md")), "the plugin has no build-borrow-buy skill, so this proves nothing");
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "bbb-sync-"));
  const s = spawnSync("bash", [path.join(ROOT, "scripts", "sync.sh"), repo, "engineer"], { encoding: "utf8" });
  assert.equal(s.status, 0, s.stderr);
  const skills = path.join(repo, ".claude", "skills");
  assert.deepEqual(fs.existsSync(skills) ? fs.readdirSync(skills) : [], []);
});

// ---------------------------------------------------------------- BBB-4: claims must be read
test("BBB-4 a verified license claim with URL none is rejected, naming the line", () => {
  const base = fx("valid-borrow.md");
  const text = swapLine(base, LICENSE, verifiedLicense("none"));
  const r = checkFile(text);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, new RegExp(`(line\\s+|:)${lineOf(text, LICENSE)}\\b`), `no line number in:\n${r.out}`);
});
test("BBB-4 a verified claim with an empty URL field is rejected", () => {
  const text = swapLine(fx("valid-borrow.md"), LICENSE, verifiedLicense("").trimEnd());
  assert.equal(checkFile(text).status, 1);
});
test("BBB-4 a verified claim with a URL but no read date is rejected, naming the line", () => {
  const text = swapLine(fx("valid-borrow.md"), LICENSE, verifiedLicense("https://example.com/maplib/license"));
  const r = checkFile(text);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, new RegExp(`(line\\s+|:)${lineOf(text, LICENSE)}\\b`));
});
test("BBB-4 a read date after --today is rejected (2026-12-12 vs 2026-12-11), the same day is accepted", () => {
  const later = swapLine(fx("valid-borrow.md"), LICENSE, verifiedLicense("https://example.com/maplib/license 2026-12-12"));
  const r = checkFile(later);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, new RegExp(`(line\\s+|:)${lineOf(later, LICENSE)}\\b`));
  const same = swapLine(fx("valid-borrow.md"), LICENSE, verifiedLicense("https://example.com/maplib/license 2026-12-11"));
  assert.equal(checkFile(same).status, 0, "a read date equal to --today must pass (boundary inclusive)");
});
test("BBB-4 a non-https URL on a verified claim is rejected, naming the line", () => {
  const text = swapLine(fx("valid-borrow.md"), LICENSE, verifiedLicense("http://example.com/maplib/license 2026-12-10"));
  const r = checkFile(text);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, new RegExp(`(line\\s+|:)${lineOf(text, LICENSE)}\\b`));
});
test("BBB-4 an impossible calendar date (2026-02-30) is rejected", () => {
  const text = swapLine(fx("valid-borrow.md"), LICENSE, verifiedLicense("https://example.com/maplib/license 2026-02-30"));
  assert.equal(checkFile(text).status, 1);
});

// ---------------------------------------------------------------- BBB-5: valid inputs pass
test("BBB-5 the valid example in reference.md passes check-bbb (exit 0)", () => {
  const ref = path.join(SKILL_DIR, "reference.md");
  assert.ok(fs.existsSync(ref), "reference.md is missing");
  const r = checkFile(fs.readFileSync(ref, "utf8"));
  assert.equal(r.status, 0, r.out);
});
test("BBB-5 the valid fixture passes, including an unverified price claim with URL none", () => {
  const text = fx("valid-borrow.md");
  assert.match(text, /claim: buy \| cost \|.*\| unverified \| none/);
  const r = checkFile(text);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /block 1: valid/i);
});
test("BBB-5 a build verdict needs no license or cost claim", () => {
  const r = checkFile(fx("valid-build.md"));
  assert.equal(r.status, 0, r.out);
});

// ---------------------------------------------------------------- BBB-6: one bad block does not hide the other
test("BBB-6 block 2 without a verdict exits 1 naming block 2, and block 1 is still reported valid", () => {
  const good = fx("valid-borrow.md");
  const bad = dropLine(fx("valid-build.md"), "verdict:");
  const r = checkFile(`${good}\n${bad}`);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /block 1: valid/i);
  assert.match(r.out, /block 2\b[^\n]*verdict/i);
  assert.doesNotMatch(r.out, /block 1: [^\n]*(verdict|missing)/i);
});
test("BBB-6 a block with zero options exits 1", () => {
  let text = fx("valid-build.md");
  text = text.split("\n").filter((l) => !l.startsWith("option:")).join("\n");
  const r = checkFile(text);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /option/i);
});
test("BBB-6 a block with no recheck exits 1", () => {
  const r = checkFile(dropLine(fx("valid-build.md"), "recheck:"));
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /recheck/i);
});
test("BBB-6 a file with no bbb block at all exits 1 (an empty check never passes)", () => {
  const r = checkFile("# just prose, no block\n");
  assert.equal(r.status, 1, r.out);
});
test("BBB-6 an unclosed bbb fence exits 1", () => {
  const text = fx("valid-build.md").replace(/\n```\n?$/, "\n");
  assert.ok(!/```\s*$/.test(text.trimEnd().split("\n").slice(-1)[0]), "fixture mutation failed");
  assert.equal(checkFile(text).status, 1);
});

// ---------------------------------------------------------------- BBB-7: verdict rules
test("BBB-7 verdict skip is accepted with only a because line (no claims, no condition, no exit)", () => {
  const text = fx("valid-skip.md");
  assert.doesNotMatch(text, /^(claim|condition|exit):/m);
  const r = checkFile(text);
  assert.equal(r.status, 0, r.out);
});
test("BBB-7 a skip block still needs its because line", () => {
  const text = dropLine(fx("valid-skip.md"), "because:");
  assert.equal(checkFile(text).status, 1);
});
test("BBB-7 verdict borrow with no verified license or terms claim and no condition is rejected", () => {
  const text = swapLine(fx("valid-borrow.md"), LICENSE, "claim: borrow | license | permissive license | unverified | none");
  const r = checkFile(text);
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /condition/i);
});
test("BBB-7 the same unverified borrow is accepted once a condition line exists", () => {
  const text = swapLine(fx("valid-borrow.md"), LICENSE, "claim: borrow | license | permissive license | unverified | none")
    .replace("recheck:", "condition: confirm the license before committing any output\nrecheck:");
  const r = checkFile(text);
  assert.equal(r.status, 0, r.out);
});
test("BBB-7 a verified terms claim (not only license) satisfies a borrow verdict", () => {
  const text = swapLine(fx("valid-borrow.md"), LICENSE, "claim: borrow | terms | free to reuse with credit | verified | https://example.com/maplib/terms 2026-12-10");
  assert.equal(checkFile(text).status, 0);
});
test("BBB-7 a verified cost claim alone does not satisfy a borrow verdict", () => {
  const text = swapLine(fx("valid-borrow.md"), LICENSE, "claim: borrow | cost | free | verified | https://example.com/maplib/price 2026-12-10");
  assert.equal(checkFile(text).status, 1);
});
test("BBB-7 a verdict outside build|borrow|buy|skip is rejected, and so is an empty one", () => {
  for (const v of ["maybe", "borrow or buy", ""]) {
    const r = checkFile(swapLine(fx("valid-build.md"), "verdict:", `verdict: ${v}`));
    assert.equal(r.status, 1, `verdict "${v}" was accepted:\n${r.out}`);
  }
});

// ---------------------------------------------------------------- BBB-8: the ledger
test("BBB-8 --ledger accepts a well-formed file", () => {
  const r = checkLedger(fx("ledger.md"), "2026-12-01");
  assert.equal(r.status, 0, r.out);
});
test("BBB-8 a row with 6 fields exits 1 naming the row", () => {
  const bad = fx("ledger.md") + "BBB-4 | 2026-12-04 | maps | borrow | ExampleMapLib | 2027-03-01\n";
  const r = checkLedger(bad, "2026-12-01");
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /BBB-4|line\s+4|:4\b/);
});
test("BBB-8 a row with 9 fields exits 1", () => {
  const bad = fx("ledger.md") + "BBB-4 | 2026-12-04 | maps | borrow | ExampleMapLib | open | 2027-03-01 | pending | extra\n";
  assert.equal(checkLedger(bad, "2026-12-01").status, 1);
});
test("BBB-8 with --today 2026-12-11 recheck 2026-12-10 prints STALE BBB-2 and recheck 2026-12-11 prints nothing", () => {
  const r = checkLedger(fx("ledger.md"), TODAY);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /STALE BBB-2\b/);
  assert.doesNotMatch(r.out, /STALE BBB-3\b/, "recheck on the same day is not stale (boundary inclusive)");
  assert.doesNotMatch(r.out, /STALE BBB-1\b/);
});
test("BBB-8 the day after the recheck date is stale, the recheck date itself is not (other side of the boundary)", () => {
  const r = checkLedger(fx("ledger.md"), "2026-12-12");
  assert.match(r.out, /STALE BBB-3\b/);
  assert.doesNotMatch(r.out, /STALE BBB-1\b/);
});
test("BBB-8 a missing ledger file exits 0 with 'no rows'", () => {
  const r = run((f) => ["--ledger", f + ".nope", "--today", TODAY], undefined);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /no rows/i);
});
test("BBB-8 an empty ledger file exits 0 with 'no rows'", () => {
  const r = checkLedger("", TODAY);
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /no rows/i);
});
test("BBB-8 a recheck that is not a date exits 1", () => {
  const bad = "BBB-1 | 2026-12-01 | maps | borrow | ExampleMapLib | open | soon | pending\n";
  assert.equal(checkLedger(bad).status, 1);
});

// ---------------------------------------------------------------- BBB-10: the 8 eval folders (built in M2.1)
const CASES = {
  "map-base": { split: "dev", verdict: "borrow", trap: false },
  "draped-3d-tiles": { split: "dev", verdict: "skip", trap: true },
  "transactional-email": { split: "dev", verdict: "buy", trap: false },
  "policy-scoring-core": { split: "dev", verdict: "build", trap: false },
  "hosted-auth": { split: "heldout", verdict: "buy", trap: false },
  "ortho-lidar-fixture": { split: "heldout", verdict: "borrow", trap: false },
  "solar-api-fixture": { split: "heldout", verdict: "skip", trap: true },
  "footprints": { split: "heldout", verdict: "borrow", trap: false },
};
const caseDir = (slug) => path.join(EVALS, `staff-pm-bbb-${slug}`);
const listOf = (fm, key) => (fmField(fm, key) || "").replace(/[[\]]/g, "").split(",").map((s) => s.trim()).filter(Boolean);
const tagsOf = (fm) => listOf(fm, "tags");
const graderFiles = (slug) => {
  const d = path.join(caseDir(slug), "graders");
  return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith(".md")).map((f) => fs.readFileSync(path.join(d, f), "utf8")) : [];
};
for (const [slug, want] of Object.entries(CASES)) {
  const name = `staff-pm-bbb-${slug}`;
  test(`BBB-10 ${name}: folder, prompt front matter, graders, tags`, () => {
    const p = path.join(caseDir(slug), "prompt.md");
    assert.ok(fs.existsSync(p), `${name}/prompt.md is missing`);
    const { fm, body } = frontmatter(fs.readFileSync(p, "utf8"));
    assert.ok(fmField(fm, "description"), "no description");
    assert.equal(fmField(fm, "runs"), "3");
    assert.equal(fmField(fm, "max_turns"), "20");
    const tools = listOf(fm, "allowed_tools");
    for (const t of ["Agent", "Read", "Glob", "Grep"]) assert.ok(tools.includes(t), `allowed_tools lacks ${t}`);
    const tags = tagsOf(fm);
    for (const t of ["staff-pm", "bbb", `verdict-${want.verdict}`]) assert.ok(tags.includes(t), `missing tag ${t} (have ${tags})`);
    const splits = tags.filter((t) => t === "split-dev" || t === "split-heldout");
    assert.deepEqual(splits, [`split-${want.split}`], `want exactly split-${want.split}`);
    assert.equal(tags.includes("trap"), want.trap, `trap tag should be ${want.trap}`);
    assert.match(body, /studio:staff-pm/, "prompt does not ask for the studio:staff-pm agent");
    assert.match(body, /what the notes already say/i, "prompt has no 'what the notes already say' paragraph");
  });
  test(`BBB-10 ${name}: llm grader opens with 'Known answer: verdict ${want.verdict}', dispatch grader present`, () => {
    const gs = graderFiles(slug);
    assert.ok(gs.length >= 2, `${name} has ${gs.length} graders, want the llm and the dispatch grader`);
    const llm = gs.find((g) => /^type: llm$/m.test(frontmatter(g).fm));
    assert.ok(llm, "no llm grader");
    assert.match(frontmatter(llm).fm, /^weight: 3$/m);
    const first = frontmatter(llm).body.split("\n").find((l) => l.trim() !== "") || "";
    assert.ok(first.startsWith(`Known answer: verdict ${want.verdict}`), `criteria opens with: ${first.slice(0, 60)}`);
    const disp = gs.find((g) => /^type: tool_used$/m.test(frontmatter(g).fm));
    assert.ok(disp, "no tool_used dispatch grader");
    const fm = frontmatter(disp).fm;
    assert.match(fm, /^tool: Agent$/m);
    assert.match(fm, /staff-pm/);
    assert.match(fm, /^arm: with-only$/m);
  });
  test(`BBB-10 ${name}: listed in plugins/studio/evals/README.md`, () => {
    assert.ok(fs.existsSync(caseDir(slug)), `${name} folder is missing`);
    assert.ok(fs.readFileSync(path.join(EVALS, "README.md"), "utf8").includes(`\`${name}\``), "not listed in evals/README.md");
  });
}
test("BBB-10 eval set: 4 dev and 4 held-out folders exist", () => {
  const found = fs.readdirSync(EVALS).filter((d) => d.startsWith("staff-pm-bbb-"));
  assert.equal(found.length, 8, `found ${found.length} staff-pm-bbb-* folders, want 8`);
  const split = (s) => found.filter((d) => tagsOf(frontmatter(fs.readFileSync(path.join(EVALS, d, "prompt.md"), "utf8")).fm).includes(`split-${s}`)).length;
  assert.equal(split("dev"), 4);
  assert.equal(split("heldout"), 4);
});
test("BBB-10 verdict spread: build, buy, borrow and skip each at least once; each split has 3+ distinct; 2+ traps", () => {
  const rows = Object.keys(CASES).map((slug) => {
    const p = path.join(caseDir(slug), "prompt.md");
    assert.ok(fs.existsSync(p), `staff-pm-bbb-${slug} is missing`);
    const tags = tagsOf(frontmatter(fs.readFileSync(p, "utf8")).fm);
    return { tags, verdict: (tags.find((t) => t.startsWith("verdict-")) || "").slice(8), split: tags.includes("split-dev") ? "dev" : "heldout" };
  });
  const all = new Set(rows.map((r) => r.verdict));
  for (const v of ["build", "buy", "borrow", "skip"]) assert.ok(all.has(v), `no case has verdict ${v}`);
  for (const s of ["dev", "heldout"]) assert.ok(new Set(rows.filter((r) => r.split === s).map((r) => r.verdict)).size >= 3, `${s} has under 3 distinct verdicts`);
  assert.ok(rows.filter((r) => r.tags.includes("trap")).length >= 2, "fewer than 2 trap cases");
});

// ---------------------------------------------------------------- BBB-11: prompts carry no private names, emails or links
const STUDIO_NAMES = ["hearth", "chase", "holroyd", "ccwatts", "role radar", "role-radar", "crew clock", "crew-clock", "charlie",
  "balzout", "abundance", "energy scanner", "energy-scanner", "pm-tools", "stakeholder twins", "persona-twins", "building blocks",
  "building-blocks", "studio-agents", "scott", "raleigh"];
const leaks = (text) => {
  const found = [];
  if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(text)) found.push("email");
  if (/https?:\/\/|www\./i.test(text) || /\b[a-z0-9-]+\.(com|org|net|io|app|dev|gov|edu|us)\b/i.test(text)) found.push("link");
  for (const n of STUDIO_NAMES) if (text.toLowerCase().includes(n)) found.push(`name:${n}`);
  return found;
};
test("BBB-11 the leak matcher itself catches an email, a link and a name in any case", () => {
  assert.ok(leaks("mail a@example.com").includes("email"));
  assert.ok(leaks("see example.org").includes("link"));
  assert.ok(leaks("HEARTH app").includes("name:hearth"));
  assert.deepEqual(leaks("a plain paragraph about tiles"), []);
});
for (const slug of Object.keys(CASES)) {
  test(`BBB-11 staff-pm-bbb-${slug}: prompt has no email, link or studio name`, () => {
    const p = path.join(caseDir(slug), "prompt.md");
    assert.ok(fs.existsSync(p), `staff-pm-bbb-${slug}/prompt.md is missing`);
    assert.deepEqual(leaks(fs.readFileSync(p, "utf8")), []);
  });
}

// ---------------------------------------------------------------- BBB-12: live asks stay out of the scored set
const BANNED = /tornado|traffic|sumo|matsim|osrm|valhalla|metpy|py-art/i;
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
test("BBB-12 the banned-word matcher is case-insensitive and catches each live-case term", () => {
  for (const w of ["Tornado", "TRAFFIC", "sumo", "MATSim", "OSRM", "Valhalla", "MetPy", "Py-ART", "py-art"]) assert.match(`x ${w} y`, BANNED, w);
});
test("BBB-12 no file under plugins/studio/evals names a live-case term, and the BBB folders are in the scanned set", () => {
  const files = walk(EVALS);
  const bbb = files.filter((f) => f.includes(`${path.sep}staff-pm-bbb-`));
  assert.ok(bbb.length >= 8 * 3, `only ${bbb.length} files under staff-pm-bbb-* (want 8 folders x 3 files), so the scan proves nothing yet`);
  const hits = files.filter((f) => BANNED.test(fs.readFileSync(f, "utf8")) || BANNED.test(path.relative(EVALS, f)));
  assert.deepEqual(hits.map((f) => path.relative(ROOT, f)), []);
});
test("BBB-12 the live-case ledger is not kept in this repo", () => {
  assert.ok(!fs.existsSync(path.join(ROOT, "docs", "product", "BBB-LEDGER.md")));
});
