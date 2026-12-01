// RUNBOOK-1..5: the pipeline runbook skill (docs/pipeline-plan.md build step 4) exists and stays in step with
// tools/pipeline-run.mjs, so the chief of staff never follows stale commands.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { STAGES, LANES, ROUND_LIMITS } from "../tools/pipeline-run.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "plugins/studio/skills/pipeline/SKILL.md");
const text = () => fs.readFileSync(FILE, "utf8");

test("RUNBOOK-1 skill exists with name pipeline and a description saying when to use it", () => {
  const t = text();
  assert.match(t, /^---\nname: pipeline\ndescription: .{40,}\n---/);
});
test("RUNBOOK-2 names every pipeline-run subcommand", () => {
  for (const c of ["init", "start", "done", "round", "stop", "resume", "class", "status"]) assert.match(text(), new RegExp(`pipeline-run(\\.mjs)? ${c}\\b`), c);
});
test("RUNBOOK-3 names every stage and every lane", () => {
  for (const s of [...STAGES, ...LANES]) assert.ok(text().includes(s), s);
});
test("RUNBOOK-4 states the round limits and the kill switch", () => {
  const t = text();
  for (const [stage, n] of Object.entries(ROUND_LIMITS)) assert.ok(new RegExp(`${stage}[^\\n]*\\b${n}\\b`).test(t), `${stage} ${n}`);
  assert.ok(t.includes(".claude/agents.off"));
});
test("RUNBOOK-5 says merge class C is never merged by the pipeline, and no dollar caps", () => {
  const t = text();
  assert.match(t, /class C[^\n]*Chase/i);
  assert.doesNotMatch(t, /\$\d/);
});

// ---- RUNBOOK-6+: added by qa-tdd after reading the skill against tools/pipeline-run.mjs ----
import { spawnSync } from "node:child_process";
import os from "node:os";
const TOOL = path.join(ROOT, "tools/pipeline-run.mjs");
function run(args, cwd) { const r = spawnSync("node", [TOOL, ...args], { cwd, encoding: "utf8" }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; }
function tmpLedger(lane = "logic", touches = "non-live") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rb-"));
  const ledger = path.join(dir, "L.json");
  assert.equal(run(["init", "--ledger", ledger, "--lane", lane, "--touches", touches], dir).code, 0);
  return { dir, ledger };
}

test("RUNBOOK-6 class B tells the thread how to run feedback-merge-check (the command, --repo and the files)", () => {
  assert.match(text(), /node tools\/feedback-merge-check\.mjs[^\n]*--repo/);
});
test("RUNBOOK-7 class --feedback never prints B for a path feedback-merge-check refuses (index.html, demo/, secret)", () => {
  const { dir, ledger } = tmpLedger();
  for (const f of ["index.html", "demo/a.js", "secret/x.md"]) {
    const r = run(["class", "--ledger", ledger, "--files", f, "--feedback"], dir);
    assert.notEqual(r.out, "B", `${f} is refused by feedback-merge-check but class printed B`);
  }
});
test("RUNBOOK-8 the skill says the tool enforces the kill switch, so round and done must trip under .claude/agents.off", () => {
  const { dir, ledger } = tmpLedger();
  assert.equal(run(["start", "staff-pm", "--ledger", ledger], dir).code, 0);
  fs.mkdirSync(path.join(dir, ".claude"));
  fs.writeFileSync(path.join(dir, ".claude/agents.off"), "");
  assert.equal(run(["round", "staff-pm", "--ledger", ledger], dir).code, 1, "round ignored the kill switch");
  const blk = path.join(dir, "b.md"); fs.writeFileSync(blk, "x");
  assert.equal(run(["done", "staff-pm", "--ledger", ledger, "--block", blk], dir).code, 1, "done ignored the kill switch");
});
test("RUNBOOK-9 (stronger RUNBOOK-3) each lane appears as a whole word; 'ui' alone is inside 'build'", () => {
  for (const l of LANES) assert.match(text(), new RegExp(`\\b${l}\\b`), l);
  assert.match(text(), /\bui\b/, "lane ui is not named as a word");
});
test("RUNBOOK-10 every --flag on a pipeline-run line in the skill is one the tool accepts", () => {
  const usage = run(["nope"], ROOT).err;
  const flags = new Set(usage.match(/--[a-z]+/g));
  for (const line of text().split("\n").filter((l) => /pipeline-run/.test(l)))
    for (const f of line.match(/--[a-z]+/g) || []) assert.ok(flags.has(f), `${f} in: ${line.slice(0, 60)}`);
});

// ---- RUNBOOK-11..13: the MVP-o-matic section (docs/mvp-o-matic-plan.md) ----
const MVP_TOOLS = ["mvp-intake", "mvp-sandbox", "mvp-gates", "run-receipt", "mvp-eval"];
test("RUNBOOK-11 the skill names every MVP-o-matic tool, and each one exists in tools/", () => {
  const s = text();
  for (const t of MVP_TOOLS) {
    assert.ok(s.includes(t), `skill does not mention ${t}`);
    assert.ok(fs.existsSync(path.join(ROOT, "tools", `${t}.mjs`)), `tools/${t}.mjs missing`);
  }
});

test("RUNBOOK-12 the skill says one idea at a time, zero-tap sandbox start, and that a repo ask never blocks a run", () => {
  const s = text().toLowerCase();
  assert.match(s, /one idea at a time/);
  assert.match(s, /sandbox/);
  assert.match(s, /never block/);
  assert.match(s, /graduat/);
});

test("RUNBOOK-13 the skill says Gate B (the phone proof) never blocks a run and the run never publishes or creates a repo itself", () => {
  const s = text().toLowerCase();
  assert.match(s, /gate b/);
  assert.match(s, /never blocks/);
  assert.match(s, /gh repo create/);
  assert.match(s, /text only|only as text|prints/);
});

// ---- RUNBOOK-14..17: added by qa-tdd (post-build review of the MVP-o-matic section against the real tools) ----
const MVP_SECTION = () => { const t = text(); const i = t.indexOf("## MVP-o-matic runs"); return t.slice(i, t.indexOf("\n## ", i + 5)); };
function toolHeader(name) {
  const lines = fs.readFileSync(path.join(ROOT, "tools", `${name}.mjs`), "utf8").split("\n").filter((l) => l.startsWith("//"));
  const usages = [];
  for (const l of lines) {
    const m = l.match(new RegExp(`^//\\s+node tools/${name}\\.mjs (.*)$`));
    if (m) usages.push(m[1]);
    else if (usages.length && /^\/\/\s{10,}\[/.test(l)) usages[usages.length - 1] += " " + l.replace(/^\/\/\s+/, "");
  }
  return usages.map((u) => {
    const required = u.replace(/\[[^\]]*\]/g, "");
    const words = []; for (const w of u.split(/\s+/)) { if (!/^[a-z]+$/.test(w)) break; words.push(w); }
    return { sub: words, flags: new Set(u.match(/--[a-z-]+/g) || []), required: new Set(required.match(/--[a-z-]+/g) || []) };
  });
}
test("RUNBOOK-14 every tool command or flag the MVP section shows exists in that tool's header, with its required flags", () => {
  const tools = Object.fromEntries(MVP_TOOLS.map((t) => [t, toolHeader(t)]));
  let cur = null; const bad = [];
  for (const line of MVP_SECTION().split("\n")) {
    for (const m of line.matchAll(/`([^`]+)`/g)) {
      const span = m[1];
      const named = span.match(/(mvp-intake|mvp-sandbox|mvp-gates|run-receipt|mvp-eval)(?:\.mjs)?\s*(.*)$/);
      let rest;
      if (named) { cur = named[1]; rest = named[2]; }
      else if (cur && (/^--[a-z-]+$/.test(span) || tools[cur].some((u) => u.sub.length && span.split(/[\s|]/)[0] === u.sub[0]))) rest = span;
      else continue;
      const toks = rest.split(/\s+/).filter(Boolean);
      const flags = rest.match(/--[a-z-]+/g) || [];
      const words = []; for (const w of toks) { if (!/^[a-z|]+$/.test(w) || w.includes("|") && words.length === 0 && false) break; words.push(w); }
      const alt = words.length && words[0].includes("|");
      const subs = tools[cur].filter((u) => u.sub.length);
      let usage = tools[cur].find((u) => !u.sub.length);
      if (subs.length && words.length) {
        const heads = words[0].split("|");
        for (const h of heads) if (!subs.some((u) => u.sub[0] === h)) bad.push(`${cur}: unknown subcommand ${h} in \`${span}\``);
        if (!alt) { usage = subs.find((u) => u.sub.every((w, i) => words[i] === w)); if (!usage) bad.push(`${cur}: no such subcommand \`${words.join(" ")}\``); }
      }
      const all = new Set(tools[cur].flatMap((u) => [...u.flags]));
      for (const f of flags) if (!all.has(f)) bad.push(`${cur}: ${f} is not a flag of the tool in \`${span}\``);
      if (usage && !alt && !/^--[a-z-]+$/.test(span)) for (const r of usage.required) if (!flags.includes(r)) bad.push(`${cur}: \`${span}\` omits required ${r}`);
    }
  }
  assert.deepEqual(bad, []);
});

// CHANGED (receipt-gates): RUNBOOK-15 used to assert the skill must NOT say a failed gate makes a run partial, because
// run-receipt ignored gates. run-receipt now makes a run partial when any gate fails (pending never does), so the skill
// must say exactly that, and the doc line and the tool are checked against each other in both directions.
test("RUNBOOK-15 the skill says a failed gate makes the run partial, pending gates do not, and matches what run-receipt does", () => {
  const { dir, ledger } = tmpLedger("docs");
  const L = JSON.parse(fs.readFileSync(ledger, "utf8"));
  for (const s of STAGES) if (L.stages[s].state !== "skipped") L.stages[s].state = "done";
  L.stages.verify.verdict = "green";
  fs.writeFileSync(ledger, JSON.stringify(L));
  const receipt = (body) => {
    const g = path.join(dir, "g.txt"); fs.writeFileSync(g, body);
    const r = spawnSync("node", [path.join(ROOT, "tools/run-receipt.mjs"), "--ledger", ledger, "--gates", g, "--json"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).outcome;
  };
  assert.equal(receipt("typecheck | fail\n"), "partial", "run-receipt: a failed gate makes the run partial");
  assert.equal(receipt("phone proof | pending\n"), "complete", "run-receipt: a pending gate never does");
  const sec = MVP_SECTION();
  assert.doesNotMatch(sec, /(do|does) not change (it|the outcome)/i, "skill still says failed gates do not change the outcome");
  assert.match(sec, /failed gates?[^.\n]*partial|fails? a gate[^.\n]*partial|gate fails[^.\n]*partial/i, "skill must say a failed gate makes the run partial");
  assert.match(sec, /pending[^.\n]*(not|never)[^.\n]*partial|(not|never)[^.\n]*partial[^.\n]*pending/i, "skill must say pending gates (the phone proof) do not make a run partial");
  assert.match(sec, /(stop|stopped|verdict|existing)[^.\n]*(reason|first|wins|keeps)|reason[^.\n]*(stop|verdict)[^.\n]*(first|wins|keeps)/i, "skill must say a stop or verdict reason wins over the gate reason");
});

test("RUNBOOK-16 the skill does not say graduate prints the gh command unless it does (it writes GRADUATED.md)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rb-g-"));
  const root = path.join(dir, "sb"); fs.mkdirSync(root);
  const sb = (a) => spawnSync("node", [path.join(ROOT, "tools/mvp-sandbox.mjs"), ...a], { cwd: dir, encoding: "utf8" });
  assert.equal(sb(["init", "--root", root, "--private-confirmed"]).status, 0);
  assert.equal(sb(["new", "demo-idea", "--root", root]).status, 0);
  const g = sb(["graduate", "demo-idea", "--root", root, "--to", path.join(dir, "out")]);
  assert.equal(g.status, 0, g.stderr);
  const printed = /gh repo create/.test(g.stdout);
  const inFile = fs.readFileSync(path.join(dir, "out", "GRADUATED.md"), "utf8").includes("gh repo create");
  assert.ok(inFile, "the command is not in GRADUATED.md either");
  if (!printed) assert.doesNotMatch(MVP_SECTION(), /prints (the )?`?gh repo create/, "skill says graduate prints the command; the tool writes it to GRADUATED.md");
});

test("RUNBOOK-17 the eval line says the 6-graded-pair rule and attributes --blind to run-receipt, not mvp-eval", () => {
  const eval_ = MVP_SECTION().split("\n").find((l) => /mvp-eval/.test(l));
  assert.match(eval_, /\b6\b/);
  assert.doesNotMatch(eval_, /mvp-eval[^\n]*`--blind`(?![^\n]*run-receipt)/, "--blind is a run-receipt flag");
});
