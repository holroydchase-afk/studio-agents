#!/usr/bin/env node
// gemini-visual-pass: the non-Claude visual pass that runs beside ux-reviewer on screenshots (rule GEM-1).
// Same call shape as abundance-town's evals/multi-model-dispatch/gemini_qa.py: OpenRouter chat/completions,
// images as data URLs, usage included. The key comes only from OPENROUTER_API_KEY and is never written or printed.
// Usage: node scripts/gemini-visual-pass.mjs --plan --product <name> shot.png...      (no network, prints the cost ceiling)
//        node scripts/gemini-visual-pass.mjs --run --out <dir> --product <name> [--model <id>] [--notes <text>] shot.png...
// Exit 0 ok; 1 refused (cap, or request failed); 2 usage error; 3 not run because OPENROUTER_API_KEY is not set.
// A run that did not happen is always said out loud: the review records `tool: gemini | not run | <reason>`.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { pathToFileURL } from "node:url";

export const DEFAULT_MODEL = "google/gemini-3.8-flash";
export const MAX_SHOTS = 8;
export const MAX_USD = 0.1;
const MAX_TOKENS = 1500;
const IMAGE_TOKENS = 1500; // ceiling per screenshot
const USD_IN_PER_M = 1; // ceiling rates, not quotes: the cap only needs to be on the safe side
const USD_OUT_PER_M = 5;
const URL_API = "https://openrouter.ai/api/v1/chat/completions";
const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };

const prompt = (product, notes) => [
  `You are a visual UX reviewer, a second opinion from a different model family than the main reviewer. Product: ${product}.`,
  "Judge the screenshots only, not any code. For each problem a real person would hit, write one line in exactly this form:",
  "GM-R1 | P0-P2 | rule | where | problem | fix",
  "Use ids GM-R1, GM-R2, and so on; six fields, none empty. Look at hierarchy, spacing, alignment, contrast, tap size, clutter, legibility and anything that looks unfinished.",
  "A P0 or P1 must quote the visible text or describe the exact pixels you can see, and name the task it blocks. Anything you cannot see clearly is unclear: say 'unclear' instead of inventing it.",
  "If nothing is wrong, say so in one line. Be specific and short.",
  notes ? `Notes from the caller: ${notes}` : "",
].filter(Boolean).join("\n");

export function buildRequest({ model = DEFAULT_MODEL, product = "the product", shots = [], notes = "" } = {}) {
  const imgs = shots.map((s) => ({ type: "image_url", image_url: { url: `data:${s.mime || "image/png"};base64,${Buffer.from(s.bytes).toString("base64")}` } }));
  return { model, messages: [{ role: "user", content: [{ type: "text", text: prompt(product, notes) }, ...imgs] }], max_tokens: MAX_TOKENS, usage: { include: true } };
}

export function estimateCost(body) {
  let chars = 0, images = 0;
  for (const part of body.messages.flatMap((m) => m.content)) {
    if (part.type === "text") chars += part.text.length; else images += 1;
  }
  const inputTokens = Math.ceil(chars / 4) + images * IMAGE_TOKENS;
  const maxUsd = (inputTokens * USD_IN_PER_M + (body.max_tokens || MAX_TOKENS) * USD_OUT_PER_M) / 1e6;
  return { inputTokens, maxUsd };
}

export function parseFindings(text) {
  const rows = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const f = line.split("|").map((s) => s.trim());
    if (f.length !== 6 || f.some((x) => !x)) continue;
    if (!/^GM-R\d+$/.test(f[0]) || !/^P[0-2]$/.test(f[1])) continue;
    rows.push({ id: f[0], priority: f[1], rule: f[2], where: f[3], problem: f[4], fix: f[5] });
  }
  return rows;
}

const notRun = (reason) => ({ status: "not-run", reason });

export async function runPass({ shots = [], product, model = DEFAULT_MODEL, notes = "", outDir, env = process.env, fetchImpl = fetch, now = Date.now } = {}) {
  if (shots.length === 0) return notRun("no screenshots given");
  if (shots.length > MAX_SHOTS) return notRun(`more than ${MAX_SHOTS} screenshots; send the ${MAX_SHOTS} that matter`);
  const body = buildRequest({ model, product, shots, notes });
  const est = estimateCost(body);
  if (est.maxUsd > MAX_USD) return notRun(`estimated cost ceiling $${est.maxUsd.toFixed(2)} is over the $${MAX_USD.toFixed(2)} cap`);
  const key = String(env.OPENROUTER_API_KEY || "").trim();
  if (!key) return notRun("OPENROUTER_API_KEY not set");
  const t0 = now();
  let r;
  try {
    r = await fetchImpl(URL_API, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) {
    return notRun(`request failed (${String(e?.code || e?.message || "network").replaceAll(key, "[key]")})`);
  }
  if (!r.ok) return notRun(`OpenRouter answered HTTP ${r.status}`);
  let j;
  try { j = await r.json(); } catch { return notRun("reply was not JSON"); }
  const text = j?.choices?.[0]?.message?.content;
  if (!text || !String(text).trim()) return notRun("empty reply");
  const receipt = { model, seconds: Math.round(((now() - t0) / 1000) * 10) / 10, usage: j.usage ?? null, cost_usd: j.usage?.cost ?? null, text, inputs: shots.map((s) => basename(String(s.name).replaceAll("\\", "/"))) };
  if (outDir) { mkdirSync(outDir, { recursive: true }); writeFileSync(join(outDir, "gemini-pass.json"), JSON.stringify(receipt, null, 2)); }
  return { status: "ok", receipt, findings: parseFindings(text) };
}

function usage(msg) { process.stderr.write(`${msg}\nusage: gemini-visual-pass.mjs --plan|--run [--out DIR] --product NAME [--model ID] [--notes TEXT] shot.png...\n`); process.exit(2); }

async function main(argv) {
  const o = { shots: [], product: "the product", model: DEFAULT_MODEL, notes: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--plan" || a === "--run") o.mode = a.slice(2);
    else if (["--out", "--product", "--model", "--notes"].includes(a)) { if (argv[i + 1] === undefined) usage(`${a} needs a value`); o[a.slice(2)] = argv[++i]; }
    else if (a.startsWith("--")) usage(`unknown flag ${a}`);
    else o.shots.push(a);
  }
  if (!o.mode) usage("give --plan or --run");
  if (o.mode === "run" && !o.out) usage("--run needs --out");
  if (o.shots.length === 0) usage("no screenshots given");
  const shots = o.shots.map((p) => {
    try { return { name: p, bytes: readFileSync(p), mime: MIME[extname(p).toLowerCase()] || "image/png" }; } catch { return usage(`cannot read ${basename(p)}`); }
  });
  if (shots.length > MAX_SHOTS) { process.stderr.write(`refused: ${shots.length} screenshots, the cap is ${MAX_SHOTS}\n`); process.exit(1); }
  const est = estimateCost(buildRequest({ model: o.model, product: o.product, shots, notes: o.notes }));
  if (o.mode === "plan") {
    process.stdout.write(`model: ${o.model}\nimages: ${shots.length}\nmax cost: $${est.maxUsd.toFixed(4)} (cap $${MAX_USD.toFixed(2)})\nno network call made\n`);
    process.exit(est.maxUsd > MAX_USD ? 1 : 0);
  }
  const r = await runPass({ shots, product: o.product, model: o.model, notes: o.notes, outDir: o.out });
  if (r.status !== "ok") {
    process.stdout.write(`gemini pass not run: ${r.reason}\n`);
    process.exit(/OPENROUTER_API_KEY/.test(r.reason) ? 3 : 1);
  }
  process.stdout.write(`${r.receipt.text}\n\nfindings parsed: ${r.findings.length}; receipt: ${join(o.out, "gemini-pass.json")}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) await main(process.argv.slice(2));
