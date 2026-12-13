#!/usr/bin/env node
// plan-review-gemini: a Gemini peer review of one plan file (SPEC-PLAN-REVIEW-GEMINI, PRG-1..PRG-8).
// Pure Node, only node: imports plus tools/model-call.mjs. The key comes only from GEMINI_API_KEY in the environment and
// is never printed or stored. One request per attempt; only HTTP 503 and 429 are retried (PRG-9, up to 3 waits of 30/120/300 s, 4 attempts at most). The plan is the user message; the reviewer prompt is fixed here.
// Usage: node tools/plan-review-gemini.mjs --plan|--run <plan.md> [--max-usd N]
// Exit 0 ok; 1 refused or failed; 2 usage error, non-.md or empty plan; 3 key missing.
import { readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { callModel, resolveRoute, estimateCost, PRIVACY_NOTE } from "./model-call.mjs";
import { SECRET_LINE, joinedViews } from "./secret-patterns.mjs";

export const ALIAS = "gemini-hydrogen";
export const MAX_PLAN_BYTES = 200 * 1024;
// PRG-11/PRG-12: hidden reasoning shares the output budget, so it is generous. The money limits are only a runaway guard
// (Chase's standing rule: no self-imposed caps). model-call keeps its own $0.05/$0.50 for every other caller; these two
// tools hand the higher ceiling to callModel as hardMaxUsd.
export const MAX_TOKENS = 32768;
export const DEFAULT_MAX_USD = 5;
export const HARD_MAX_USD = 25;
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

// PRG-14: token shapes (not the generic key=value entry, so prose that says "token" is fine) per line and on the split-line views.
export const SHAPES = SECRET_LINE.slice(1);
export function hasSecretShape(text) {
  if (SHAPES.some((re) => re.test(text))) return true;
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    for (const [view] of joinedViews(lines, i)) if (SHAPES.some((re) => re.test(view))) return true;
  }
  return false;
}
export const truncatedOf = (r) => r.finishReason === "MAX_TOKENS";
export const costText = (c) => (typeof c === "number" ? `$${c}` : "unmeasured");

export const sha = (s) => createHash("sha256").update(s).digest("hex");
export const notRun = (reason, exit = 1) => ({ status: "not-run", reason, exit });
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

// PRG-9: only these two statuses are transient. The wait list is capped so there are never more than 4 attempts.
export const RETRY_DELAYS_MS = [30_000, 120_000, 300_000];
const MAX_RETRIES = 3;
const defaultSleep = (ms) => new Promise((res) => { setTimeout(res, ms); });

// Shared by the plan and code tools. Retries only HTTP 503 and 429 (PRG-9); 402 and a 429 that never clears are
// said as a provider cutoff (PRG-12). Returns {ok:true, r, attempts} or {ok:false, result:<not-run>}.
export async function callWithRetry({ call, retryDelaysMs = RETRY_DELAYS_MS, sleep = defaultSleep, onRetry, scrub = (x) => String(x) }) {
  const delays = (Array.isArray(retryDelaysMs) ? retryDelaysMs : []).slice(0, MAX_RETRIES);
  let attempts = 0;
  for (;;) {
    attempts++;
    const r = await callModel(call);
    if (r.status === "ok") return { ok: true, r, attempts };
    const reasonIn = String(r.reason ?? "");
    const m = /HTTP (503|429)\b/.exec(reasonIn);
    if (!m || attempts > delays.length) {
      const cut = /HTTP (402|429)\b/.exec(reasonIn);
      let reason = cut ? `provider cut off (HTTP ${cut[1]})` : scrub(r.reason ?? "not run");
      if (m && attempts > 1) reason = `${cut ? reason : reason.replace(/\s*\(.*$/, "")} after ${attempts} attempts`;
      const out = notRun(reason.slice(0, 120), r.exit ?? 1);
      if (r.reason && /HTTP \d{3}/.test(reasonIn)) out.attempts = attempts;
      return { ok: false, result: out };
    }
    const wait = delays[attempts - 1];
    if (typeof onRetry === "function") onRetry({ status: Number(m[1]), retry: attempts, retries: delays.length, waitMs: wait });
    await sleep(wait);
  }
}

// Writes `content` to the first free path from pathFor(1), pathFor(2)...; O_EXCL: never overwrites, never follows a symlink.
export function writeUnique(pathFor, content) {
  for (let n = 1; n <= 1000; n++) {
    const p = pathFor(n);
    try {
      writeFileSync(p, content, { flag: "wx" });
      return { path: p };
    } catch (e) {
      if (e?.code !== "EEXIST") return { error: "cannot write the review file" };
    }
  }
  return { error: "too many review files next to the plan" };
}

export async function reviewPlan({
  planPath, env = process.env, fetchImpl, now = Date.now, cwd = process.cwd(), maxUsd = DEFAULT_MAX_USD, onSend,
  sleep = defaultSleep, retryDelaysMs = RETRY_DELAYS_MS, timeoutMs, onRetry,
} = {}) {
  const loaded = loadPlan(planPath, cwd);
  if (loaded.status) return loaded;
  const { plan, real } = loaded;
  const route = resolveRoute(ALIAS, env, {});
  if (!route.ok) return notRun(route.reason, route.exit);
  const key = String(env?.[route.keyEnv] ?? "").trim();
  if ((key !== "" && plan.includes(key)) || hasSecretShape(plan)) return notRun("the plan contains secret-shaped text or the API key value; not sending it");
  const scrub = (s) => String(s).split(key).join("[key]");
  const call = { alias: ALIAS, prompt: plan, system: SYSTEM_PROMPT, maxTokens: MAX_TOKENS, maxUsd, hardMaxUsd: HARD_MAX_USD, env, fetchImpl, now };
  if (timeoutMs !== undefined) call.timeoutMs = timeoutMs;
  let sentOnce = false; // the privacy note is shown once, not once per attempt
  call.onSend = (rt) => { if (!sentOnce) { sentOnce = true; if (typeof onSend === "function") onSend(rt); } };
  const got = await callWithRetry({ call, retryDelaysMs, sleep, onRetry, scrub });
  if (!got.ok) return got.result;
  const { r, attempts } = got;
  const reply = scrub(r.text).split(FOOTER).join("").trimEnd();
  const cost = costText(r.cost_usd);
  const truncated = truncatedOf(r);
  const header = [
    `# Gemini peer review (${r.model}${route.verified ? "" : ", UNVERIFIED model id"})`,
    "",
    `- model: ${r.model}${route.verified ? "" : " (UNVERIFIED: not yet run through generateContent)"}`,
    `- date: ${new Date(now()).toISOString().slice(0, 10)}`,
    `- plan_sha256: ${sha(plan).slice(0, 16)}`,
    `- cost: ${cost}`,
    ...(truncated ? ["- truncated: yes (token cap reached)"] : []),
    `- attempts: ${attempts}`,
    `- prompt_chars: ${plan.length}`,
    `- prompt_sha256: ${sha(plan).slice(0, 16)}`,
    "",
    "---",
    "",
  ].join("\n");
  const content = `${header}${reply}\n\n${FOOTER}\n`;
  const base = join(dirname(real), basename(real, ".md"));
  const w = writeUnique((n) => `${base}.gemini-review${n === 1 ? "" : `-${n}`}.md`, content);
  if (w.error) return notRun(w.error);
  return { status: "ok", reviewPath: w.path, model: r.model, cost_usd: r.cost_usd ?? null, attempts, ...(truncated ? { truncated: true } : {}), text: reply };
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
    if (maxUsd > HARD_MAX_USD) { process.stderr.write(`plan-review-gemini not run: max-usd $${maxUsd} is above the hard ceiling $${HARD_MAX_USD.toFixed(2)}\n`); process.exit(1); }
    const loaded = loadPlan(planPath, process.cwd());
    if (loaded.status) { process.stderr.write(`plan-review-gemini not run: ${loaded.reason}\n`); process.exit(loaded.exit); }
    const route = resolveRoute(ALIAS, process.env, { requireKey: false });
    const est = estimateCost(route, { prompt: loaded.plan, system: SYSTEM_PROMPT, maxTokens: MAX_TOKENS });
    const lines = [
      `route: ${route.host} (${route.provider})`,
      `model: ${route.model}${route.verified ? "" : " (UNVERIFIED default id, not yet run through generateContent)"}`, // alias is verified since PRG-10
      `key: ${route.keyEnv} (${route.keySet ? "set" : "not set"})`,
      `max cost: $${est.maxUsd.toFixed(6)} (free tier; cap $${maxUsd}, hard ceiling $${HARD_MAX_USD.toFixed(2)})`,
      `plan: ${loaded.plan.length} characters`,
      PRIVACY_NOTE,
      "no network call made",
    ];
    process.stdout.write(lines.join("\n") + "\n");
    process.exit(0);
  }
  const r = await reviewPlan({
    planPath, maxUsd,
    onSend: () => process.stderr.write(PRIVACY_NOTE + "\n"),
    // Only a status code and numbers are printed: nothing from the reply, the plan or the key.
    onRetry: ({ status, retry, retries, waitMs }) =>
      process.stderr.write(`Google busy (HTTP ${status}), retry ${retry} of ${retries} in ${Math.round(waitMs / 1000)} s\n`),
  });
  process.stdout.write(JSON.stringify(r, null, 2) + "\n");
  if (r.status !== "ok") {
    process.stderr.write(`plan-review-gemini not run: ${r.reason}\n`);
    process.exit(r.exit ?? 1);
  }
  process.stderr.write(`cost: ${costText(r.cost_usd)}\n`);
  if (r.truncated) process.stderr.write("truncated: yes (token cap reached)\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) await main(process.argv.slice(2));
