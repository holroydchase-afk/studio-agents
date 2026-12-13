#!/usr/bin/env node
// code-review-gemini: a Gemini peer review of a whole code folder (SPEC-PLAN-REVIEW-GEMINI, PRG-12, PRG-13).
// Pure Node, only node: imports plus tools/model-call.mjs, tools/plan-review-gemini.mjs (retry, footer, unique write) and
// tools/secret-patterns.mjs. The key comes only from GEMINI_API_KEY and is never printed or stored. Symlinks are never followed.
// Any secret-shaped text in an included file refuses the whole run before a request; nothing is truncated.
// Usage: node tools/code-review-gemini.mjs --plan|--run <dir> [--focus TEXT] [--max-usd N] [--out FILE]
// Exit 0 ok; 1 refused or failed; 2 usage error; 3 key missing.
import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveRoute, estimateCost, PRIVACY_NOTE } from "./model-call.mjs";
import { ALIAS, FOOTER, MAX_TOKENS, DEFAULT_MAX_USD, HARD_MAX_USD, RETRY_DELAYS_MS, callWithRetry, writeUnique, notRun, sha, hasSecretShape, costText, truncatedOf } from "./plan-review-gemini.mjs";

export const MAX_FILE_BYTES = 300 * 1024;
export const MAX_BUNDLE_BYTES = 3_500_000;
export const TIMEOUT_MS = 600_000; // a 1M-token prompt takes far longer than model-call's 60 s default

export const SYSTEM_PROMPT = [
  "You are giving a peer review of code written by another AI. You are not a decider. The author makes all final calls.",
  "The user message holds the files of one code folder, each as a block that starts with a line `=== path ===`.",
  "Look for bugs, privacy problems, missing or weak tests, and risks. Start from what is most likely to hurt a user.",
  "Reply in this shape, in plain words:",
  "Verdict: Go | Fix first | Stop",
  "Then at most 5 fixes, most important first, each one sentence. Cite file paths for every finding.",
  "Do not rewrite the code. Do not add praise or padding.",
].join("\n");

// Secret scan (hasSecretShape, from the plan tool): token shapes only, so code such as `token = req.headers.token` is fine; split-line views included.
const CRED_DOTFILES = new Set([".npmrc", ".netrc", ".pypirc", ".git-credentials", ".htpasswd"]);
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build"]);
const LOCKFILES = new Set(["package-lock.json", "yarn.lock", "pnpm-lock.yaml"]);
const KEY_EXT = new Set([".pem", ".key", ".crt", ".p12"]);
const IMG_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".tif", ".tiff", ".heic", ".avif"]);
const OWN_OUT = [/^gemini-code-review-.*\.md$/i, /\.gemini-code-review.*\.md$/i, /\.gemini-review.*\.md$/i];

const insideOrSame = (root, p) => { const r = relative(root, p); return r === "" || (r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r)); };
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const clean = (s) => String(s).replace(/[\u0000-\u001f\u007f]/g, "?"); // a path must not forge header lines

function fileSkipReason(name) {
  const lower = name.toLowerCase();
  if (lower.startsWith(".env")) return "env";
  if (CRED_DOTFILES.has(lower)) return "credentials";
  if (KEY_EXT.has(extname(lower)) || lower === "id_rsa") return "key";
  if (IMG_EXT.has(extname(lower))) return "image";
  if (LOCKFILES.has(lower)) return "lockfile";
  if (OWN_OUT.some((re) => re.test(name))) return "own output";
  return null;
}

// Walks the folder without following any symlink. Returns the included files and the skipped paths (folders end in "/").
function walk(root) {
  const files = [], skipped = [];
  const visit = (abs, rel) => {
    let entries;
    try { entries = readdirSync(abs, { withFileTypes: true }); } catch { return; }
    if (entries.some((e) => e.name === ".gemini-skip" && !e.isDirectory())) { skipped.push(rel === "" ? "./" : `${rel}/`); return; }
    for (const e of entries) {
      const r = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.isSymbolicLink()) { skipped.push(r); continue; }
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || e.name.toLowerCase().endsWith("private")) { skipped.push(`${r}/`); continue; }
        visit(join(abs, e.name), r);
      } else if (e.isFile()) {
        if (fileSkipReason(e.name)) { skipped.push(r); continue; }
        let size;
        try { size = lstatSync(join(abs, e.name)).size; } catch { skipped.push(r); continue; }
        if (size > MAX_FILE_BYTES) { skipped.push(r); continue; }
        let buf;
        try { buf = readFileSync(join(abs, e.name)); } catch { skipped.push(r); continue; }
        if (buf.length > MAX_FILE_BYTES || buf.includes(0)) { skipped.push(r); continue; }
        files.push({ path: r, content: buf.toString("utf8"), bytes: buf.length });
      } else skipped.push(r);
    }
  };
  visit(root, "");
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  skipped.sort();
  return { files, skipped };
}

function sizeMessage(files, total) {
  const by = new Map();
  for (const f of files) { const top = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "."; by.set(top, (by.get(top) ?? 0) + f.bytes); }
  const top = [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5).map(([d, n]) => `${clean(d)} (${n} bytes)`).join(", ");
  return `the code is ${total} bytes (${(total / 1e6).toFixed(1)} MB), over the ${MAX_BUNDLE_BYTES}-byte limit (3.5 MB); nothing was sent. Biggest folders: ${top}`;
}

// Everything that can refuse a run before a request. Returns {dir, root, files, skipped, bytes} or a not-run result.
function prepare({ dir, cwd, key, focus, scanKey }) {
  if (typeof dir !== "string" || dir === "") return notRun("a folder path is required", 2);
  let root, real;
  try {
    root = realpathSync(cwd);
    real = realpathSync(resolve(cwd, dir));
  } catch { return notRun("cannot read the folder"); }
  if (!insideOrSame(root, real)) return notRun("the folder must be inside the current folder tree");
  try { if (!statSync(real).isDirectory()) return notRun("the path is not a folder"); } catch { return notRun("cannot read the folder"); }
  if (scanKey && typeof focus === "string" && ((key !== "" && focus.includes(key)) || hasSecretShape(focus))) return notRun("--focus contains secret-shaped text or the API key value; not sending it");
  const { files, skipped } = walk(real);
  if (files.length === 0) return notRun("no files to review: every file was skipped or the folder is empty");
  const hits = files.filter((f) => (key !== "" && f.content.includes(key)) || hasSecretShape(f.content)).map((f) => clean(f.path));
  if (hits.length) return notRun(`secret-shaped text found in ${hits.length} file(s): ${hits.join(", ")}; matched text not shown. Remove it, or put a .gemini-skip file in that folder. Nothing was sent`);
  const bytes = files.reduce((n, f) => n + f.bytes, 0);
  if (bytes > MAX_BUNDLE_BYTES) return notRun(sizeMessage(files, bytes));
  return { real, root, files, skipped, bytes };
}

const bundle = (files, focus) => {
  const body = files.map((f) => `=== ${f.path} ===\n${f.content}`).join("\n");
  return typeof focus === "string" && focus.trim() !== "" ? `Focus for this review: ${focus.trim()}\n\n${body}` : body;
};

// An --out path must stay inside cwd even through a symlinked parent. Returns the absolute path or null.
function resolveOut(out, root) {
  const abs = resolve(root, out);
  if (!insideOrSame(root, abs)) return null;
  let p = dirname(abs);
  while (!existsSync(p)) p = dirname(p);
  try { if (!insideOrSame(root, realpathSync(p))) return null; } catch { return null; }
  return abs;
}

// PRG-16: before any request. Returns a reason when the file cannot be written (exit 2), else null.
function outProblem(abs) {
  try { if (statSync(abs).isDirectory()) return "the --out path is a folder, give a file path"; } catch { /* not there yet: fine */ }
  const parent = dirname(abs);
  try {
    if (!statSync(parent).isDirectory()) return "the --out parent is not a folder";
    accessSync(parent, constants.W_OK);
  } catch { return "the --out parent folder does not exist or is not writable"; }
  return null;
}

export async function reviewCode({
  dir, env = process.env, fetchImpl, now = Date.now, cwd = process.cwd(), focus, maxUsd = DEFAULT_MAX_USD, out, onSend,
  sleep, retryDelaysMs = RETRY_DELAYS_MS, timeoutMs = TIMEOUT_MS, onRetry, planOnly = false,
} = {}) {
  if (typeof dir !== "string" || dir === "") return notRun("a folder path is required", 2);
  if (focus !== undefined && focus !== null && typeof focus !== "string") return notRun("focus must be text", 2);
  if (typeof maxUsd !== "number" || !Number.isFinite(maxUsd) || maxUsd < 0) return notRun("max-usd must be a number of dollars, zero or more", 2);
  if (maxUsd > HARD_MAX_USD) return notRun(`max-usd $${maxUsd} is above the hard ceiling $${HARD_MAX_USD.toFixed(2)}`, 1);
  if (out !== undefined && out !== null && (typeof out !== "string" || out === "")) return notRun("out must be a file path", 2);
  const route = resolveRoute(ALIAS, env, { requireKey: !planOnly });
  if (!route.ok) return notRun(route.reason, route.exit);
  const key = String(env?.[route.keyEnv] ?? "").trim();
  let outAbs = null;
  if (typeof out === "string") {
    let root;
    try { root = realpathSync(cwd); } catch { return notRun("cannot read the current folder"); }
    outAbs = resolveOut(out, root);
    if (!outAbs) return notRun("the --out file must be inside the current folder tree");
    const bad = outProblem(outAbs);
    if (bad) return notRun(bad, 2);
  }
  const prep = prepare({ dir, cwd, key, focus, scanKey: true });
  if (prep.status) return prep;
  const { real, root, files, skipped, bytes } = prep;
  const prompt = bundle(files, focus);
  if (planOnly) {
    const est = estimateCost(route, { prompt, system: SYSTEM_PROMPT, maxTokens: MAX_TOKENS });
    return { status: "plan", route, est, fileCount: files.length, bytes, skipped, promptChars: prompt.length };
  }
  const scrub = (s) => String(s).split(key).join("[key]");
  const call = { alias: ALIAS, prompt, system: SYSTEM_PROMPT, maxTokens: MAX_TOKENS, maxUsd, hardMaxUsd: HARD_MAX_USD, timeoutMs, env, fetchImpl, now };
  let sentOnce = false;
  call.onSend = (rt) => { if (!sentOnce) { sentOnce = true; if (typeof onSend === "function") onSend(rt); } };
  const retry = { call, retryDelaysMs, onRetry, scrub };
  if (sleep) retry.sleep = sleep;
  const got = await callWithRetry(retry);
  if (!got.ok) return got.result;
  const { r, attempts } = got;
  const reply = scrub(r.text).split(FOOTER).join("").trimEnd();
  const cost = costText(r.cost_usd);
  const truncated = truncatedOf(r);
  const header = [
    `# Gemini code review (${r.model}${route.verified ? "" : ", UNVERIFIED model id"})`,
    "",
    `- model: ${r.model}`,
    `- date: ${new Date(now()).toISOString().slice(0, 10)}`,
    `- files: ${files.length}`,
    `- bytes: ${bytes}`,
    `- skipped: ${skipped.length}`,
    ...skipped.map((s) => `  - ${clean(s)}`),
    `- attempts: ${attempts}`,
    `- cost: ${cost}`,
    ...(truncated ? ["- truncated: yes (token cap reached)"] : []),
    `- prompt_chars: ${prompt.length}`,
    `- prompt_sha256: ${sha(prompt).slice(0, 16)}`,
    "",
    "---",
    "",
  ].join("\n");
  const content = `${header}${reply}\n\n${FOOTER}\n`;
  const first = outAbs ?? join(root, `gemini-code-review-${basename(real)}.md`);
  const ext = extname(first);
  const stem = first.slice(0, first.length - ext.length);
  try { if (!insideOrSame(root, realpathSync(dirname(first)))) return notRun("the --out file must be inside the current folder tree"); } catch { return notRun("cannot write the review file"); }
  const w = writeUnique((n) => (n === 1 ? first : `${stem}-${n}${ext}`), content);
  if (w.error) return notRun(w.error);
  return { status: "ok", reviewPath: w.path, model: r.model, cost_usd: r.cost_usd ?? null, attempts, ...(truncated ? { truncated: true } : {}), fileCount: files.length, bytes, skipped, text: reply };
}

function usage(msg) {
  process.stderr.write(`${msg}\nusage: node tools/code-review-gemini.mjs --plan|--run <dir> [--focus TEXT] [--max-usd N] [--out FILE]\n`);
  process.exit(2);
}

async function main(argv) {
  const modes = [];
  let maxUsd = DEFAULT_MAX_USD, dir, focus, out;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--plan" || a === "--run") { if (argv[i + 1] === undefined) usage(`${a} needs a folder path`); modes.push(a.slice(2)); dir = argv[++i]; }
    else if (a === "--focus" || a === "--out") { if (argv[i + 1] === undefined) usage(`${a} needs a value`); if (a === "--focus") focus = argv[++i]; else out = argv[++i]; }
    else if (a === "--max-usd") {
      const v = argv[++i];
      if (v === undefined || !/^\d+(\.\d+)?$/.test(v)) usage("--max-usd must be a number of dollars");
      maxUsd = Number(v);
    } else usage(a.startsWith("--") ? "unknown flag" : "unexpected argument");
  }
  if (modes.length !== 1) usage("give exactly one of --plan or --run");
  const planOnly = modes[0] === "plan";
  const r = await reviewCode({
    dir, focus, out, maxUsd, planOnly,
    onSend: () => process.stderr.write(PRIVACY_NOTE + "\n"),
    // Only a status code and numbers are printed: nothing from the reply, the code or the key.
    onRetry: ({ status, retry, retries, waitMs }) =>
      process.stderr.write(`Google busy (HTTP ${status}), retry ${retry} of ${retries} in ${Math.round(waitMs / 1000)} s\n`),
  });
  if (r.status === "plan") {
    const lines = [
      `route: ${r.route.host} (${r.route.provider})`,
      `model: ${r.route.model}`,
      `key: ${r.route.keyEnv} (${r.route.keySet ? "set" : "not set"})`,
      `files: ${r.fileCount}`,
      `bytes: ${r.bytes}`,
      `skipped: ${r.skipped.length}`,
      ...r.skipped.map((s) => `  - ${clean(s)}`),
      `max cost: $${r.est.maxUsd.toFixed(6)} (free tier; cap $${maxUsd}, hard ceiling $${HARD_MAX_USD.toFixed(2)})`,
      "Privacy: the whole folder (private code included) goes to Google (generativelanguage.googleapis.com). Google may use free-tier prompts to improve its products. Secret-shaped text refuses the run, but the scan cannot catch every secret: skip a folder with a .gemini-skip file.",
      "no network call made",
    ];
    process.stdout.write(lines.join("\n") + "\n");
    process.exit(0);
  }
  process.stdout.write(JSON.stringify(r, null, 2) + "\n");
  if (r.status !== "ok") {
    process.stderr.write(`code-review-gemini not run: ${r.reason}\n`);
    process.exit(r.exit ?? 1);
  }
  process.stderr.write(`cost: ${costText(r.cost_usd)}\n`);
  if (r.truncated) process.stderr.write("truncated: yes (token cap reached)\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) await main(process.argv.slice(2));
