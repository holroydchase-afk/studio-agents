#!/usr/bin/env node
// check-plan-review: validates the ```plan-review block that ends every plan sanity check
// (docs/product/SPEC-PLAN-REVIEW.md, plugins/studio/skills/plan-sanity-check/SKILL.md). The block:
//
//   ```plan-review
//   verdict: Fix first                 (Go | Fix first | Stop)
//   seats: staff-pm-mentor, principal-engineer-mentor
//   reviewer: fresh-context            (fresh-context | other-model <name>)
//   challenge: <an assumption the author and Chase both hold that nobody tested>
//   good: <max 60 words>
//   bad: <max 60 words>
//   learn: <one line, max 30 words>
//   run: <a command, "tap: <one tap>", or "none: <reason>">
//   PLN-R1 | fix (max 25 words) | done when (max 15 words)
//   ```
//
// Each header line appears exactly once. Fix lines: at most 3; Go has none, Fix first 1 to 3, Stop exactly 1.
// The last plan-review block in the file is the one checked.
//
// Usage: node tools/check-plan-review.ts <review.md> [--json]
// Exit 0 when valid; 1 with one reason per line on stderr; 2 on a usage error or unreadable file.
// Strict TypeScript, erasable syntax only: Node 22 runs it by type stripping.
import { readFileSync } from "node:fs";

export const VERDICTS = ["Go", "Fix first", "Stop"];
const USAGE = "usage: check-plan-review.ts <review.md> [--json]";

export interface Fix { id: string; fix: string; doneWhen: string }
export interface PlanReview {
  verdict: string | null; seats: string | null; reviewer: string | null; challenge: string | null;
  good: string | null; bad: string | null; learn: string | null; run: string | null; fixes: Fix[];
}

const words = (s: string): number => s.split(/\s+/).filter(Boolean).length;

export function checkPlanReview(text: string): { block: PlanReview | null; errors: string[] } {
  const m = [...text.matchAll(/^```plan-review[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm)].pop();
  if (!m) return { block: null, errors: ["no closed ```plan-review block: end the review with one (see the plan-sanity-check skill)"] };
  const errors: string[] = [];
  const keys = ["verdict", "seats", "reviewer", "challenge", "good", "bad", "learn", "run"] as const;
  const vals: Record<string, string[]> = Object.fromEntries(keys.map((k) => [k, []]));
  const fixes: Fix[] = [];
  for (const raw of (m[1] ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const kv = /^(verdict|seats|reviewer|challenge|good|bad|learn|run)\s*:(.*)$/i.exec(line);
    if (kv) { vals[(kv[1] ?? "").toLowerCase()]?.push((kv[2] ?? "").trim()); continue; }
    const parts = line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((p) => p.trim());
    const id = parts[0] ?? "";
    if (parts.length !== 3) { errors.push(`fix line "${line}" must be: PLN-R<n> | fix | done when`); continue; }
    const fix = parts[1] ?? "", doneWhen = parts[2] ?? "";
    if (!/^PLN-R[0-9]+$/.test(id)) errors.push(`fix ID "${id}" must look like PLN-R1`);
    if (fixes.some((f) => f.id === id)) errors.push(`duplicate fix ID ${id}: each ID appears once`);
    if (!fix) errors.push(`${id} has an empty fix`);
    else if (words(fix) > 25) errors.push(`${id} fix is ${words(fix)} words, max 25`);
    if (!doneWhen) errors.push(`${id} has an empty done-when`);
    else if (words(doneWhen) > 15) errors.push(`${id} done-when is ${words(doneWhen)} words, max 15`);
    fixes.push({ id, fix, doneWhen });
  }
  const one = (k: string): string | null => {
    const v = vals[k] ?? [];
    if (v.length === 0) { errors.push(`missing ${k}: line`); return null; }
    if (v.length > 1) { errors.push(`more than one ${k}: line; keep exactly one`); return null; }
    return v[0] ?? null;
  };
  const verdict = one("verdict");
  if (verdict !== null && !VERDICTS.includes(verdict)) errors.push(`verdict "${verdict}" must be one of: ${VERDICTS.join(", ")}`);
  const seats = one("seats");
  if (seats !== null && !seats) errors.push("seats: line is empty");
  const reviewer = one("reviewer");
  if (reviewer !== null && !/^(fresh-context|other-model\s+\S.*)$/.test(reviewer)) {
    errors.push(`reviewer "${reviewer}" must be fresh-context or other-model <name>; self and same-thread are not independent`);
  }
  const challenge = one("challenge");
  if (challenge !== null && !challenge) errors.push("challenge: line is empty; name an assumption nobody tested");
  const limits: [string, number][] = [["good", 60], ["bad", 60], ["learn", 30]];
  const got: Record<string, string | null> = {};
  for (const [k, max] of limits) {
    const v = one(k);
    got[k] = v;
    if (v === null) continue;
    if (!v) errors.push(`${k}: line is empty`);
    else if (words(v) > max) errors.push(`${k}: is ${words(v)} words, max ${max}`);
  }
  const run = one("run");
  if (run !== null) {
    if (!run) errors.push("run: line is empty; give a command, tap: <one tap>, or none: <reason>");
    else if (/^none\s*:\s*$/i.test(run)) errors.push("run: none: needs a reason");
    else if (/^tap\s*:\s*$/i.test(run)) errors.push("run: tap: needs the one tap");
  }
  if (fixes.length > 3) errors.push(`${fixes.length} fix lines; at most 3`);
  if (verdict === "Go" && fixes.length) errors.push("verdict Go can't have fix lines; use Fix first");
  if (verdict === "Fix first" && fixes.length < 1) errors.push("verdict Fix first needs 1 to 3 fix lines");
  if (verdict === "Stop" && fixes.length !== 1) errors.push("verdict Stop needs exactly 1 fix line (the reason)");
  return { block: { verdict, seats, reviewer, challenge, good: got.good ?? null, bad: got.bad ?? null, learn: got.learn ?? null, run, fixes }, errors };
}

const args = process.argv.slice(2);
if (args.includes("-h") || args.includes("--help")) { console.log(USAGE); process.exit(0); }
const json = args.includes("--json");
const files = args.filter((a) => a !== "--json");
if (files.length !== 1 || (files[0] ?? "-").startsWith("-")) { console.error(USAGE); process.exit(2); }
let text: string;
try { text = readFileSync(files[0] as string, "utf8"); } catch { console.error(`can't read ${files[0]}`); process.exit(2); }
const { block, errors } = checkPlanReview(text);
if (json && block && !errors.length) console.log(JSON.stringify(block, null, 2));
for (const e of errors) console.error(e);
process.exit(errors.length ? 1 : 0);
