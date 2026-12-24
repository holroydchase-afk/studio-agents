#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Step 1-2 of the extract-to-shared skill: list a product's files, find a same-named file in the shared library,
// count differing lines, and count product words. It only reports. It never moves or edits anything.
// Usage: node extract-inventory.mjs --product <dir> --lib <dir> --words "Hearth,family,grandparent" [--ext ts,tsx]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, basename, extname, relative } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
if (!args.product || !args.lib) { console.error('usage: --product <dir> --lib <dir> [--words a,b] [--ext ts,tsx]'); process.exit(2); }
for (const d of [args.product, args.lib]) {
  if (!existsSync(d) || !statSync(d).isDirectory()) { console.error(`usage: --product <dir> --lib <dir> [--words a,b] [--ext ts,tsx] (not a directory: ${d})`); process.exit(2); }
}
const exts = new Set((args.ext ?? 'ts,tsx').split(',').map((e) => '.' + e));
const words = (args.words ?? '').split(',').filter(Boolean).map((w) => new RegExp(w, 'i'));

const walk = (d) => readdirSync(d).flatMap((n) => {
  if (n === 'node_modules' || n.startsWith('.') || n === '__tests__') return [];
  const p = join(d, n);
  return statSync(p).isDirectory() ? walk(p) : exts.has(extname(p)) && !/\.test\./.test(n) ? [p] : [];
});
const lines = (p) => readFileSync(p, 'utf8').split('\n');
const diff = (a, b) => { const s = new Set(b); const t = new Set(a); return a.filter((l) => !s.has(l)).length + b.filter((l) => !t.has(l)).length; };

const lib = new Map();
for (const p of walk(args.lib)) lib.set(basename(p), p);

console.log('| Product file | Lines | Product-word lines | Library twin | Differing lines |');
console.log('|---|---|---|---|---|');
for (const p of walk(args.product)) {
  const a = lines(p);
  const hits = a.filter((l) => words.some((w) => w.test(l))).length;
  const twin = lib.get(basename(p));
  console.log(`| ${relative(args.product, p)} | ${a.length} | ${hits} | ${twin ? relative(args.lib, twin) : 'none'} | ${twin ? diff(a, lines(twin)) : '-'} |`);
}
