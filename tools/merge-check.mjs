// merge-check: the pure auto-merge rules (FBK-25), split out of feedback-merge-check so pipeline-run can import
// them while the feedback-merge-check CLI stays studio-only (lean-core wave 1). Plain Node, no network.

export const DEFAULT_LIVE = ["index.html", "CNAME", "demo/"];
export const DEFAULT_MAX_LINES = 80;
const MANIFESTS = ["package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"];

const norm = (f) => String(f).replace(/\\/g, "/").replace(/^\.\//, "");

export function checkMerge({ repo, files, lines = 0, livePaths = DEFAULT_LIVE, maxLines = DEFAULT_MAX_LINES } = {}) {
  const list = (files || []).map(norm).filter(Boolean);
  if (!list.length) return { ok: false, reasons: ["no files given: nothing to check, so no auto-merge"] };
  const reasons = [];
  if (String(repo ?? "").toLowerCase() === "hearth") reasons.push("repo hearth is never auto-merged (real families)");
  for (const f of list) {
    const base = f.split("/").pop();
    if (f.startsWith(".github/")) reasons.push(`${f}: .github/ is never auto-merged`);
    if (base === "CLAUDE.md") reasons.push(`${f}: CLAUDE.md is never auto-merged`);
    if (MANIFESTS.includes(base)) reasons.push(`${f}: dependency manifest or lockfile is never auto-merged`);
    const m = f.toLowerCase().match(/auth|privacy|data|secret/);
    if (m) reasons.push(`${f}: path touches ${m[0]} and is never auto-merged`);
    for (const lp of livePaths) {
      const hit = lp.endsWith("/") ? f.startsWith(lp) : f === lp || base === lp;
      if (hit) { reasons.push(`${f}: live site path (${lp}) waits for Chase's go`); break; }
    }
  }
  if (lines > maxLines) reasons.push(`${lines} changed lines is over the ${maxLines} line cap`);
  return { ok: reasons.length === 0, reasons };
}
