#!/usr/bin/env node
// check-bbb: validates ```bbb blocks (build/borrow/buy verdicts) and the BBB ledger. Spec: docs/product/SPEC-BUILD-BORROW-BUY.md
//   node tools/check-bbb.mjs <file> [--today YYYY-MM-DD]
//   node tools/check-bbb.mjs --ledger <file> [--today YYYY-MM-DD]
// Exit 0 when every block (or ledger row) is valid, 1 otherwise, 2 on bad usage. Reads files only; no network.
import fs from "node:fs";

const KINDS = ["build", "borrow", "buy"];
const VERDICTS = [...KINDS, "skip"];
const CLAIM_KINDS = ["cost", "license", "terms", "coverage", "quality", "other"];
const KEYS = ["need", "option", "claim", "verdict", "because", "exit", "condition", "recheck"];

function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || "")) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const parts = (v) => v.split("|").map((p) => p.trim());

export function checkOption(value) {
  const f = parts(value);
  if (!KINDS.includes(f[0])) return `option kind must be build|borrow|buy, got "${f[0]}"`;
  if (!f[1]) return "option has no name";
  for (const x of f.slice(2)) {
    if (x.startsWith("lock-in:") && !/^lock-in: (low|med|high)$/.test(x)) return `bad lock-in "${x}" (low|med|high)`;
    if (x.startsWith("effort:") && !/^effort: \d+(\.[05])? sessions?$/.test(x)) return `bad effort "${x}" (N sessions, 0.5 steps)`;
  }
  return null;
}

export function checkClaim(value, today) {
  const f = parts(value);
  if (f.length !== 5) return `claim needs 5 fields (build|borrow|buy | kind | text | verified|unverified | url date), got ${f.length}`;
  const [opt, kind, text, status, src] = f;
  if (!KINDS.includes(opt)) return `claim option must be build|borrow|buy, got "${opt}"`;
  if (!CLAIM_KINDS.includes(kind)) return `claim kind must be one of ${CLAIM_KINDS.join("|")}, got "${kind}"`;
  if (!text) return "claim has no text";
  if (status === "unverified") return null;
  if (status !== "verified") return `claim status must be verified|unverified, got "${status}"`;
  const [url, date, ...rest] = src.split(/\s+/);
  if (!url || url === "none") return "verified claim has no URL";
  if (!/^https:\/\/[^\s/]+/.test(url)) return `verified claim URL must be https, got "${url}"`;
  if (!date) return "verified claim has no read date after the URL";
  if (rest.length) return "verified claim has extra text after the read date";
  if (!validDate(date)) return `verified claim read date "${date}" is not a real YYYY-MM-DD date`;
  if (date > today) return `verified claim read date ${date} is after today (${today})`;
  return null;
}

export function checkBlock(lines, today) {
  // lines: [{n, text}] inside the fence. Returns array of "line N: problem" or "problem" strings.
  const errs = [];
  const got = {};
  const opts = [];
  const claims = [];
  for (const { n, text } of lines) {
    if (!text.trim()) continue;
    const m = text.match(/^([a-z]+):\s?(.*)$/);
    if (!m || !KEYS.includes(m[1])) { errs.push(`line ${n}: unknown or malformed line "${text.slice(0, 40)}"`); continue; }
    const [, key, value] = m;
    if (key === "option") { const e = checkOption(value); if (e) errs.push(`line ${n}: ${e}`); opts.push(value); }
    else if (key === "claim") { const e = checkClaim(value, today); if (e) errs.push(`line ${n}: ${e}`); claims.push({ n, f: parts(value), bad: !!e }); }
    else { if (key in got) errs.push(`line ${n}: duplicate ${key}`); got[key] = { n, v: value.trim() }; }
  }
  if (!got.need?.v) errs.push("missing need");
  if (!opts.length) errs.push("missing option (at least one)");
  const verdict = got.verdict?.v;
  if (!got.verdict) errs.push("missing verdict");
  else if (!VERDICTS.includes(verdict)) errs.push(`line ${got.verdict.n}: verdict must be build|borrow|buy|skip, got "${verdict}"`);
  if (!got.because?.v) errs.push("missing because");
  if (!got.recheck) errs.push("missing recheck");
  else if (!validDate(got.recheck.v)) errs.push(`line ${got.recheck.n}: recheck must be a real YYYY-MM-DD date`);
  if (VERDICTS.includes(verdict) && verdict !== "skip") {
    if (!got.exit?.v) errs.push("missing exit (not needed for skip)");
    if (!opts.some((o) => parts(o)[0] === verdict)) errs.push(`verdict ${verdict} but no ${verdict} option`);
    if (verdict !== "build") {
      const ok = claims.some((c) => !c.bad && c.f[0] === verdict && ["license", "terms"].includes(c.f[1]) && c.f[3] === "verified");
      if (!ok && !got.condition?.v) errs.push(`${verdict} needs a verified license or terms claim, or a condition line`);
    }
  }
  return errs;
}

export function extractBlocks(text) {
  const lines = text.split("\n");
  const blocks = [];
  const problems = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^```bbb\s*$/.test(lines[i])) {
      const body = [];
      let j = i + 1;
      while (j < lines.length && !/^```\s*$/.test(lines[j])) { body.push({ n: j + 1, text: lines[j] }); j++; }
      if (j >= lines.length) { problems.push(`line ${i + 1}: unclosed bbb fence`); break; }
      blocks.push(body);
      i = j;
    }
  }
  return { blocks, problems };
}

export function checkLedger(text, today) {
  const out = [];
  const errs = [];
  let rows = 0;
  text.split("\n").forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith("#") || /^[|\s:-]+$/.test(line)) return;
    const f = line.replace(/^\||\|$/g, "").split("|").map((p) => p.trim());
    const n = idx + 1;
    if (/^id$/i.test(f[0])) return; // table header
    rows++;
    if (f.length !== 8) { errs.push(`line ${n}: ${f[0] || "row"} has ${f.length} fields, want 8`); return; }
    const [id, date, need, verdict, cand, why, recheck, status] = f;
    const bad = [];
    if (!/^BBB-\d+$/.test(id)) bad.push("id must be BBB-<n>");
    if (!validDate(date)) bad.push("date is not YYYY-MM-DD");
    if (!need || !cand || !why) bad.push("empty need, candidate or reason");
    if (!VERDICTS.includes(verdict)) bad.push("verdict must be build|borrow|buy|skip");
    if (!validDate(recheck)) bad.push("recheck is not YYYY-MM-DD");
    if (!["pending", "accepted", "reversed"].includes(status)) bad.push("status must be pending|accepted|reversed");
    if (bad.length) { errs.push(`line ${n}: ${id}: ${bad.join("; ")}`); return; }
    if (recheck < today) out.push(`STALE ${id} (recheck ${recheck})`);
  });
  if (!rows) out.push("no rows");
  return { out, errs };
}

function main(argv) {
  let file = null, ledger = false, today = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--ledger") ledger = true;
    else if (argv[i] === "--today") today = argv[++i];
    else if (!file) file = argv[i];
    else { console.error(`unexpected argument ${argv[i]}`); return 2; }
  }
  if (!file || !validDate(today)) { console.error("usage: check-bbb.mjs [--ledger] <file> [--today YYYY-MM-DD]"); return 2; }
  const exists = fs.existsSync(file);
  if (ledger) {
    const { out, errs } = checkLedger(exists ? fs.readFileSync(file, "utf8") : "", today);
    for (const l of [...errs, ...out]) console.log(l);
    return errs.length ? 1 : 0;
  }
  if (!exists) { console.error(`${file}: no such file`); return 1; }
  const { blocks, problems } = extractBlocks(fs.readFileSync(file, "utf8"));
  let bad = problems.length;
  for (const p of problems) console.log(p);
  if (!blocks.length && !problems.length) { console.log("no bbb block found"); return 1; }
  blocks.forEach((b, i) => {
    const errs = checkBlock(b, today);
    if (!errs.length) console.log(`block ${i + 1}: valid`);
    else { bad++; for (const e of errs) console.log(`block ${i + 1}: ${e}`); }
  });
  return bad ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(main(process.argv.slice(2)));
