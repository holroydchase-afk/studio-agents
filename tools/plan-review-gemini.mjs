#!/usr/bin/env node
// plan-review-gemini: a Gemini peer review of one plan file (SPEC-PLAN-REVIEW-GEMINI, PRG-1..PRG-8).
// Pure Node, only node: imports plus tools/model-call.mjs. The key comes only from GEMINI_API_KEY in the environment and
// is never printed or stored. One request, no retries. The plan is the user message; the reviewer prompt is fixed here.
// Usage: node tools/plan-review-gemini.mjs --plan|--run <plan.md> [--max-usd N]
// Exit 0 ok; 1 refused or failed; 2 usage error, non-.md or empty plan; 3 key missing.
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { callModel, resolveRoute, estimateCost, PRIVACY_NOTE, DEFAULT_MAX_USD, HARD_MAX_USD } from "./model-call.mjs";

export const ALIAS = "gemini-hydrogen";
export const MAX_PLAN_BYTES = 200 * 1024;
const MAX_TOKENS = 2048;
export const FOOTER = "Claude's call: (adopted / dropped, and why) — to be filled by the author before Chase approves";

export const SYSTEM_PROMPT = [
  "You are giving a peer review of a plan written by another AI. You are not a decider. The author makes all final calls.",
  "Start from why this plan should be stopped, then say what survives that attack.",
  "Reply in this shape, in plain words:",
  "Verdict: Go | Fix first | Stop",
  "Then at most 3 fixes, most important first, each one sentence.",
  "Then one untested assumption, written as a line starting with `challenge:`.",
  "Flag a plan that does not state failing tests first (TDD): tests written and red before the build.",
  "Do not rewrite the plan. Do not add praise or padding.",
].join("\n");

const sha = (s) => createHash("sha256").update(s).digest("hex");
const notRun = (reason, exit = 1) => ({ status: "not-run", reason, exit });
const inside = (root, p) => { const r = relative(root, p); return r !== "" && r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r); };

// Checks the path and reads the plan. Returns {plan, real} or a not-run result. Nothing is sent or written.
function loadPlan(planPath, cwd) {
  if (typeof planPath !== "string" || planPath === "") return notRun("a plan path is required", 2);
  if (extname(planPath) !== ".md") return notRun("the plan must be a .md file", 2);
  let real;
  try {
    const root = realpathSync(cwd);
    real = realpathSync(resolve(cwd, planPath));
    if (!inside(root, real)) return notRun("the plan must be inside the current folder tree");
  } catch { return notRun("cannot read the plan file"); }
  let text;
  try {
    const st = statSync(real);
    if (!st.isFile()) return notRun("the plan path is not a file");
    if (st.size > MAX_PLAN_BYTES) return notRun("the plan is over 200 KB");
    const buf = readFileSync(real);
    if (buf.length > MAX_PLAN_BYTES) return notRun("the plan is over 200 KB");
    text = buf.toString("utf8");
  } catch { return notRun("cannot read the plan file"); }
  if (text.trim() === "") return notRun("the plan is empty", 2);
  return { plan: text, real };
}

export async function reviewPlan({ planPath, env = process.env, fetchImpl, now = Date.now, cwd = process.cwd(), maxUsd = DEFAULT_MAX_USD, onSend } = {}) {
  const loaded = loadPlan(planPath, cwd);
  if (loaded.status) return loaded;
  const { plan, real } = loaded;
  const route = resolveRoute(ALIAS, env, {});
  if (!route.ok) return notRun(route.reason, route.exit);
  const key = String(env?.[route.keyEnv] ?? "").trim();
  if (plan.includes(key)) return notRun("the plan contains the API key value; not sending it");
  const r = await callModel({ alias: ALIAS, prompt: plan, system: SYSTEM_PROMPT, maxTokens: MAX_TOKENS, maxUsd, env, fetchImpl, now, onSend });
  if (r.status !== "ok") return notRun(String(r.reason ?? "not run").split(key).join("[key]").slice(0, 120), r.exit ?? 1);
  const scrub = (s) => String(s).split(key).join("[key]");
  const reply = scrub(r.text).split(FOOTER).join("").trimEnd();
  const cost = typeof r.cost_usd === "number" ? `$${r.cost_usd}` : "$0";
  const header = [
    `# Gemini peer review (${r.model}${route.verified ? "" : ", UNVERIFIED model id"})`,
    "",
    `- model: ${r.model}${route.verified ? "" : " (UNVERIFIED: not yet run through generateContent)"}`,
    `- date: ${new Date(now()).toISOString().slice(0, 10)}`,
    `- plan_sha256: ${sha(plan).slice(0, 16)}`,
    `- cost: ${cost}`,
    `- prompt_chars: ${plan.length}`,
    `- prompt_sha256: ${sha(plan).slice(0, 16)}`,
    "",
    "---",
    "",
  ].join("\n");
  const content = `${header}${reply}\n\n${FOOTER}\n`;
  const base = join(dirname(real), basename(real, ".md"));
  for (let n = 1; n <= 1000; n++) {
    const reviewPath = `${base}.gemini-review${n === 1 ? "" : `-${n}`}.md`;
    try {
      writeFileSync(reviewPath, content, { flag: "wx" }); // O_EXCL: never overwrites, never follows a symlink
      return { status: "ok", reviewPath, model: r.model, cost_usd: r.cost_usd ?? 0, text: reply };
    } catch (e) {
      if (e?.code !== "EEXIST") return notRun("cannot write the review file");
    }
  }
  return notRun("too many review files next to the plan");
}

function usage(msg) {
  process.stderr.write(`${msg}\nusage: node tools/plan-review-gemini.mjs --plan|--run <plan.md> [--max-usd N]\n`);
  process.exit(2);
}

async function main(argv) {
  const modes = [];
  let maxUsd = DEFAULT_MAX_USD, planPath;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--plan" || a === "--run") { if (argv[i + 1] === undefined) usage(`${a} needs a plan path`); modes.push(a.slice(2)); planPath = argv[++i]; }
    else if (a === "--max-usd") {
      const v = argv[++i];
      if (v === undefined || !/^\d+(\.\d+)?$/.test(v)) usage("--max-usd must be a number of dollars");
      maxUsd = Number(v);
    } else usage(a.startsWith("--") ? "unknown flag" : "unexpected argument");
  }
  if (modes.length !== 1) usage("give exactly one of --plan or --run");
  if (modes[0] === "plan") {
    const loaded = loadPlan(planPath, process.cwd());
    if (loaded.status) { process.stderr.write(`plan-review-gemini not run: ${loaded.reason}\n`); process.exit(loaded.exit); }
    const route = resolveRoute(ALIAS, process.env, { requireKey: false });
    const est = estimateCost(route, { prompt: loaded.plan, system: SYSTEM_PROMPT, maxTokens: MAX_TOKENS });
    const lines = [
      `route: ${route.host} (${route.provider})`,
      `model: ${route.model}${route.verified ? "" : " (UNVERIFIED default id, not yet run through generateContent)"}`,
      `key: ${route.keyEnv} (${route.keySet ? "set" : "not set"})`,
      `max cost: $${est.maxUsd.toFixed(6)} (free tier; cap $${maxUsd}, hard ceiling $${HARD_MAX_USD.toFixed(2)})`,
      `plan: ${loaded.plan.length} characters`,
      PRIVACY_NOTE,
      "no network call made",
    ];
    process.stdout.write(lines.join("\n") + "\n");
    process.exit(0);
  }
  const r = await reviewPlan({ planPath, maxUsd, onSend: () => process.stderr.write(PRIVACY_NOTE + "\n") });
  process.stdout.write(JSON.stringify(r, null, 2) + "\n");
  if (r.status !== "ok") {
    process.stderr.write(`plan-review-gemini not run: ${r.reason}\n`);
    process.exit(r.exit ?? 1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) await main(process.argv.slice(2));
