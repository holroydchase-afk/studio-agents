// Failing-first tests for tools/blind-sheet.mjs (docs/product/SPEC-BLIND-SHEET.md, criteria BLS-1..BLS-21; BLS-22/23 are manual).
// Written by qa-tdd before any production code: red until the engineer builds the tool. Offline; every PNG is generated
// here with node:zlib into a temp dir, no binary fixture is committed. Every tool test asserts the tool exists first, so
// a missing tool fails with one clear message instead of passing an "exit 2" assertion by accident.
//
// Contracts these tests pin where the spec is silent (engineer: follow them, or change them with qa-tdd):
//   - CLI: node tools/blind-sheet.mjs build --packets DIR --key F --grades F --n N --seed WORD --out DIR
//          node tools/blind-sheet.mjs picks --sheet-id ID --sample sample.json --from FILE|- --out picks.json
//          node tools/blind-sheet.mjs score --picks picks.json --grades F --key F [--report report.json] --out score.json
//     exit 0 ok, 2 usage or input error (reason on stderr, naming the file or packet); no args or an unknown command exit 2.
//     An unreadable packet is skipped (listed in report.json) when others build; when no packet can be read the run exits 2.
//   - Exports: agreementKappa(pairs) with pairs [[human, model]] -> { n, agreement, kappa } (rounded to 4 decimals, kappa
//     "undefined" as a string); importing the tool must not run main.
//   - report.json: { sheet_id, shown, eligible, fewer_than_n, auto_ties:[id], held_back:[id], skipped:[{packet,reason}],
//     fractions:{id: number} }. sheet_id is a prefix (8 to 64 hex) of the sha256 of the sample.json bytes.
//   - sample.json: { seed, pairs:[{ packet, stratum:"decisive"|"tie", screen:"<viewport>-<mode>", fraction,
//     crop:{x0,y0,x1,y1} }] } (end exclusive), in display order; it holds packet ids (picks needs them) but no arm names.
//   - sheet.html: <body data-sheet-id="<sheet_id>">; per pair three pick <button>s with text "Pick X", "Pick Y", "Can't tell" (UX-R3, #227; were X, Y, Tie); counter text "0 of N marked";
//     the page script exposes window.__blindSheet = { ready:Promise, tap(i, "X"|"Y"|"tie"), state() -> { marked, picks:[null|X|Y|tie],
//     fallback:boolean, copyLine:string } } and takes the db from window.blindSheetDb = { set(k,v), get(k) } (async).
//   - picks.json: { sheet_id, seed, picks:[{packet,pick}], missing:[index] }.
//   - score.json: { n, agreement, kappa, pairs:[{packet,human,model}], arm_counts:{arm|"tie":count}, auto_ties, held_back }.
//     auto_ties and held_back are counts read from --report; arm names appear in score.json only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "blind-sheet.mjs");

let counter = 0;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), `bls-${process.pid}-${counter++}-`));
const read = (p) => fs.readFileSync(p, "utf8");
const readJson = (p) => JSON.parse(read(p));
const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
const needTool = () => assert.ok(fs.existsSync(TOOL), "tools/blind-sheet.mjs must exist (BLS-1..21)");

// ---------- PNG writer and reader (test side, zlib only) ----------
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
function filterRow(ft, row, prev, bpp) {
  const out = Buffer.alloc(row.length + 1); out[0] = ft;
  for (let i = 0; i < row.length; i++) {
    const a = i >= bpp ? row[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
    const pred = ft === 0 ? 0 : ft === 1 ? a : ft === 2 ? b : ft === 3 ? (a + b) >> 1 : paeth(a, b, c);
    out[i + 1] = (row[i] - pred) & 255;
  }
  return out;
}
// img = { w, h, px: Buffer of w*h*4 RGBA }. opts: color (2|6), depth, interlace, filter (0..4 fixed, or "cycle"), palette.
function png(img, opts = {}) {
  const { w, h, px } = img;
  const color = opts.color ?? 2, depth = opts.depth ?? 8, ch = color === 6 ? 4 : color === 3 || color === 0 ? 1 : 3;
  const bpp = ch * (depth / 8);
  const stride = w * bpp;
  const raw = [];
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(stride);
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (ch === 1) row[x] = px[o];
      else if (depth === 16) { for (let k = 0; k < ch; k++) { row[x * bpp + k * 2] = px[o + k]; row[x * bpp + k * 2 + 1] = 0; } }
      else for (let k = 0; k < ch; k++) row[x * ch + k] = px[o + k];
    }
    const ft = opts.filter === "cycle" ? y % 5 : opts.filter ?? 0;
    raw.push(filterRow(ft, row, prev, bpp));
    prev = row;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = color; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = opts.interlace ? 1 : 0;
  const parts = [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr)];
  if (color === 3) parts.push(chunk("PLTE", Buffer.alloc(768, 7)));
  parts.push(chunk("IDAT", zlib.deflateSync(Buffer.concat(raw), { level: 1 })), chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}
// Test-side decoder for 8-bit RGB/RGBA, all five filters -> { w, h, px RGBA }.
function decodePng(buf) {
  let p = 8, w = 0, h = 0, color = 0; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("latin1", p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); color = data[9]; }
    if (type === "IDAT") idat.push(data);
    p += 12 + len;
  }
  const ch = color === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * ch;
  const px = Buffer.alloc(w * h * 4, 255);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)], row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? row[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      const pred = ft === 0 ? 0 : ft === 1 ? a : ft === 2 ? b : ft === 3 ? (a + b) >> 1 : paeth(a, b, c);
      row[i] = (row[i] + pred) & 255;
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < ch; k++) px[(y * w + x) * 4 + k] = row[x * ch + k];
    prev = row;
  }
  return { w, h, px };
}
// ---------- images ----------
function noise(w, h, seed = 1) { // deterministic non-trivial content so every filter type matters
  const px = Buffer.alloc(w * h * 4); let s = seed;
  for (let i = 0; i < w * h; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    px[i * 4] = (s >>> 16) & 255; px[i * 4 + 1] = ((s >>> 8) & 255) ^ (i % 251); px[i * 4 + 2] = (i * 7) & 255; px[i * 4 + 3] = 255;
  }
  return { w, h, px };
}
const solid = (w, h, rgb = [240, 240, 240]) => { const px = Buffer.alloc(w * h * 4); for (let i = 0; i < w * h; i++) px.set([...rgb, 255], i * 4); return { w, h, px }; };
const clone = (img) => ({ w: img.w, h: img.h, px: Buffer.from(img.px) });
function blockChange(img, x0, y0, bw, bh, delta = 100) { // returns a changed copy; R channel moved by `delta` (wraps)
  const out = clone(img);
  for (let y = y0; y < y0 + bh; y++) for (let x = x0; x < x0 + bw; x++) { const o = (y * img.w + x) * 4; out.px[o] = (out.px[o] + delta) & 255; }
  return out;
}
function pixelsChange(img, count, delta = 100) { // count changed pixels filled row by row from (0,0)
  const out = clone(img);
  for (let i = 0; i < count; i++) out.px[i * 4] = (out.px[i * 4] + delta) & 255;
  return out;
}
const crop = (img, c) => {
  const w = c.x1 - c.x0, h = c.y1 - c.y0, px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) img.px.copy(px, y * w * 4, ((c.y0 + y) * img.w + c.x0) * 4, ((c.y0 + y) * img.w + c.x1) * 4);
  return { w, h, px };
};

// ---------- packet / run builders ----------
// screens: { "mobile-light": [xImg, yImg] }  -> DIR/<id>/x/mobile-light.png and /y/
function packet(dir, id, screens, o = {}) {
  for (const [name, [xi, yi]] of Object.entries(screens)) {
    fs.mkdirSync(path.join(dir, id, "x"), { recursive: true }); fs.mkdirSync(path.join(dir, id, "y"), { recursive: true });
    fs.writeFileSync(path.join(dir, id, "x", `${name}.png`), Buffer.isBuffer(xi) ? xi : png(xi, o.xopts));
    fs.writeFileSync(path.join(dir, id, "y", `${name}.png`), Buffer.isBuffer(yi) ? yi : png(yi, o.yopts));
  }
}
const ARM_X = "ArmZephyr", ARM_Y = "ArmQuokka";
const DECISIVE = ["X", "X", "X"], TIE = ["X", "Y", "tie"];
// A "visible" packet: 40x40 with a 4x4 block changed = 16/1600 = 1%.
function visible(dir, id) { const b = noise(40, 40, id.length * 31 + id.charCodeAt(id.length - 1)); packet(dir, id, { "mobile-light": [b, blockChange(b, 10, 12, 4, 4)] }); }
function run(args, o = {}) {
  needTool();
  const r = spawnSync(process.execPath, [...(o.node || []), TOOL, ...args], { encoding: "utf8", input: o.input, timeout: 120000, cwd: o.cwd });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
// ids: array of {id, grades, kind:"visible"|fn(dir,id)}; returns paths
function setup(items, o = {}) {
  const base = tmp(), packets = path.join(base, "packets"), out = path.join(base, "out");
  fs.mkdirSync(packets, { recursive: true });
  const key = {}, grades = {};
  for (const it of items) {
    (it.make || visible)(packets, it.id);
    key[it.id] = { X: ARM_X + "-" + it.id.slice(-2), Y: ARM_Y + "-" + it.id.slice(-2) };
    grades[it.id] = it.grades || DECISIVE;
  }
  const keyF = path.join(base, "key.json"), gradesF = path.join(base, "grades.json");
  if (!o.noKey) writeJson(keyF, key);
  writeJson(gradesF, o.grades ?? grades);
  return { base, packets, out, keyF, gradesF, key, grades };
}
const build = (s, n, seed = "seed1", extra = [], out = s.out) => run(["build", "--packets", s.packets, "--key", s.keyF, "--grades", s.gradesF, "--n", String(n), "--seed", seed, "--out", out, ...extra]);
const reportOf = (out) => readJson(path.join(out, "report.json"));
const sampleOf = (out) => readJson(path.join(out, "sample.json"));
const htmlOf = (out) => read(path.join(out, "sheet.html"));
const ids = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}-${String(i).padStart(2, "0")}`);

// =====================================================================================================
test("BLS-21 the tool file exists (every test below needs it)", () => needTool());

// ---------- BLS-1 auto-tie ----------
test("BLS-1 a packet with identical X and Y screens is an auto-tie, listed in report.json, absent from the sheet", () => {
  const s = setup([{ id: "pktie-9f3a" }, { id: "pkvis-77a1" }, { id: "pkvis-88b2" }], {});
  const b = noise(40, 40, 5); const tieX = png(b), tieY = png(b);
  packet(s.packets, "pktie-9f3a", { "mobile-light": [tieX, tieY] });
  const r = build(s, 5); assert.equal(r.code, 0, r.err);
  const rep = reportOf(s.out);
  assert.deepEqual(rep.auto_ties, ["pktie-9f3a"]);
  assert.equal(rep.eligible, 2); assert.equal(rep.shown, 2);
  const html = htmlOf(s.out);
  assert.ok(!html.includes("pktie-9f3a"), "packet id leaked into the sheet");
  assert.ok(!html.includes(tieX.toString("base64").slice(0, 200)), "auto-tie image embedded");
  assert.ok(!sampleOf(s.out).pairs.some((p) => p.packet === "pktie-9f3a"));
});

// ---------- BLS-2 threshold 8 / 9 ----------
for (const [delta, changed] of [[8, 0], [9, 1], [-8, 0], [-9, 1]]) {
  test(`BLS-2 one channel differing by ${delta} -> ${changed} changed pixel(s)`, () => {
    const s = setup([{ id: "pk-thr-01" }]);
    const b = solid(100, 100, [100, 100, 100]); const y = clone(b); y.px[(50 * 100 + 50) * 4 + 1] += delta;
    packet(s.packets, "pk-thr-01", { "mobile-light": [b, y] });
    const r = build(s, 1); assert.equal(r.code, 0, r.err);
    assert.equal(reportOf(s.out).fractions?.["pk-thr-01"], changed / 10000);
    assert.equal(reportOf(s.out).auto_ties.includes("pk-thr-01"), changed === 0);
  });
}
test("BLS-2 alpha is composited on white: fully transparent pixels with different RGB do not count as changed", () => {
  const s = setup([{ id: "pk-alpha-01" }]);
  const a = solid(50, 50), b = solid(50, 50);
  for (let i = 0; i < 2500; i++) { a.px.set([10, 20, 30, 0], i * 4); b.px.set([200, 100, 0, 0], i * 4); }
  packet(s.packets, "pk-alpha-01", { "mobile-light": [png(a, { color: 6 }), png(b, { color: 6 })] });
  assert.equal(build(s, 1).code, 0);
  assert.equal(reportOf(s.out).fractions["pk-alpha-01"], 0); assert.deepEqual(reportOf(s.out).auto_ties, ["pk-alpha-01"]);
});
test("BLS-2 half-transparent black against opaque mid grey compares as composited (127/128 grey), not raw RGB", () => {
  const s = setup([{ id: "pk-alpha-02" }]);
  const a = solid(20, 20), b = solid(20, 20);
  for (let i = 0; i < 400; i++) { a.px.set([0, 0, 0, 128], i * 4); b.px.set([127, 127, 127, 255], i * 4); } // black at 128/255 over white = 127
  packet(s.packets, "pk-alpha-02", { "mobile-light": [png(a, { color: 6 }), png(b, { color: 6 })] });
  assert.equal(build(s, 1).code, 0);
  assert.equal(reportOf(s.out).fractions["pk-alpha-02"], 0, "raw RGB (0 vs 127) was compared instead of the composite");
});
test("BLS-2 a screen pair with different dimensions counts as fully changed (fraction 1)", () => {
  const s = setup([{ id: "pk-dim-01" }]);
  packet(s.packets, "pk-dim-01", { "mobile-light": [solid(40, 40), solid(40, 41)] });
  assert.equal(build(s, 1).code, 0);
  assert.equal(reportOf(s.out).fractions["pk-dim-01"], 1);
});

// ---------- BLS-3 held-back boundary ----------
for (const [count, frac, held] of [[19, 0.0019, true], [20, 0.002, false], [1, 0.0001, true]]) {
  test(`BLS-3 100x100 pair with ${count} changed pixels -> fraction ${frac}, ${held ? "held back" : "eligible"}`, () => {
    const s = setup([{ id: "pk-held-01" }]);
    const b = noise(100, 100, 3);
    packet(s.packets, "pk-held-01", { "mobile-light": [b, pixelsChange(b, count)] });
    const r = build(s, 1);
    if (held) assert.ok(r.code === 0 || r.code === 2, r.err);
    else assert.equal(r.code, 0, r.err);
    if (!fs.existsSync(path.join(s.out, "report.json"))) return assert.fail("report.json must be written even when nothing is eligible");
    const rep = reportOf(s.out);
    assert.equal(rep.fractions["pk-held-01"], frac);
    assert.equal(rep.held_back.includes("pk-held-01"), held);
    assert.equal(rep.eligible, held ? 0 : 1);
    if (held) assert.ok(!fs.existsSync(path.join(s.out, "sheet.html")) || !htmlOf(s.out).includes("data:image/png"), "held-back pair rendered");
  });
}
test("BLS-3 packet fraction is the largest over its screens (held back screen plus a visible screen -> eligible)", () => {
  const s = setup([{ id: "pk-held-02" }]);
  const b = noise(100, 100, 4), c = noise(100, 100, 9);
  packet(s.packets, "pk-held-02", { "mobile-light": [b, pixelsChange(b, 5)], "desktop-dark": [c, blockChange(c, 0, 0, 10, 10)] });
  assert.equal(build(s, 1).code, 0);
  assert.equal(reportOf(s.out).fractions["pk-held-02"], 0.01);
});

// ---------- BLS-4 PNG subset ----------
for (const [label, opts, field] of [["16-bit", { depth: 16 }, /bit depth|depth|16/i], ["palette", { color: 3 }, /color type|colour type|palette/i], ["interlaced", { interlace: true }, /interlace/i]]) {
  test(`BLS-4 a ${label} PNG -> exit 2, message names the file and the unsupported field, no sheet`, () => {
    const s = setup([{ id: "pk-bad-01" }]);
    const b = noise(30, 30, 6);
    packet(s.packets, "pk-bad-01", { "mobile-light": [b, blockChange(b, 5, 5, 8, 8)] }, { yopts: opts });
    const r = build(s, 1);
    assert.equal(r.code, 2, `exit ${r.code}: ${r.err}`);
    assert.ok(r.err.includes("mobile-light.png"), `file name missing: ${r.err}`);
    assert.match(r.err, field);
    assert.ok(!fs.existsSync(path.join(s.out, "sheet.html")));
  });
}
for (const color of [2, 6]) for (const ft of [0, 1, 2, 3, 4]) {
  test(`BLS-4 8-bit color type ${color} with filter type ${ft} decodes (X cycles all filters, Y uses filter ${ft})`, () => {
    const s = setup([{ id: "pk-fil-01" }]);
    const b = noise(100, 100, 11 + ft);
    packet(s.packets, "pk-fil-01", { "mobile-light": [b, blockChange(b, 20, 30, 10, 10)] }, { xopts: { color, filter: "cycle" }, yopts: { color, filter: ft } });
    const r = build(s, 1); assert.equal(r.code, 0, r.err);
    assert.equal(reportOf(s.out).fractions["pk-fil-01"], 0.01, "wrong decode: pixels differ outside the 10x10 block");
  });
}

// ---------- BLS-5 inputs and failures ----------
test("BLS-5 missing key.json -> exit 2 naming it, no sheet.html", () => {
  const s = setup([{ id: "pk-in-01" }], { noKey: true });
  const r = build(s, 1); assert.equal(r.code, 2); assert.match(r.err, /key/i);
  assert.ok(!fs.existsSync(path.join(s.out, "sheet.html")));
});
test("BLS-5 key.json that is not JSON -> exit 2, no sheet.html", () => {
  const s = setup([{ id: "pk-in-01" }]); fs.writeFileSync(s.keyF, "{not json");
  const r = build(s, 1); assert.equal(r.code, 2); assert.match(r.err, /key/i); assert.ok(!fs.existsSync(path.join(s.out, "sheet.html")));
});
test("BLS-5 a packet with only an x/ folder -> exit 2 naming the packet, no sheet.html", () => {
  const s = setup([{ id: "pk-in-01" }, { id: "pk-one-02" }]);
  fs.rmSync(path.join(s.packets, "pk-one-02", "y"), { recursive: true });
  const r = build(s, 2); assert.equal(r.code, 2); assert.ok(r.err.includes("pk-one-02"), r.err);
  assert.ok(!fs.existsSync(path.join(s.out, "sheet.html")));
});
test("BLS-5 a packet id absent from grades.json -> exit 2 naming it, no sheet.html", () => {
  const s = setup([{ id: "pk-in-01" }, { id: "pk-un-02" }]);
  const g = readJson(s.gradesF); delete g["pk-un-02"]; writeJson(s.gradesF, g);
  const r = build(s, 2); assert.equal(r.code, 2); assert.ok(r.err.includes("pk-un-02"), r.err);
  assert.ok(!fs.existsSync(path.join(s.out, "sheet.html")));
});
test("BLS-5 an empty grades list for a packet -> exit 2 naming it (a count of 1 or more is required)", () => {
  const s = setup([{ id: "pk-in-01" }, { id: "pk-em-02" }]);
  const g = readJson(s.gradesF); g["pk-em-02"] = []; writeJson(s.gradesF, g);
  const r = build(s, 2); assert.equal(r.code, 2); assert.ok(r.err.includes("pk-em-02"), r.err);
});
for (const bad of ["0", "-3", "1.5", "abc", "", "NaN"]) {
  test(`BLS-5 --n ${JSON.stringify(bad)} -> exit 2, no sheet.html`, () => {
    const s = setup([{ id: "pk-in-01" }]);
    const r = build(s, bad); assert.equal(r.code, 2, r.err); assert.match(r.err, /--n|\bn\b/);
    assert.ok(!fs.existsSync(path.join(s.out, "sheet.html")));
  });
}
test("BLS-5 an empty --seed, a blank --seed and a missing --seed -> exit 2, no sheet.html", () => {
  const s = setup([{ id: "pk-in-01" }]);
  for (const seed of ["", "   "]) { const r = build(s, 1, seed); assert.equal(r.code, 2, `seed ${JSON.stringify(seed)}: ${r.err}`); assert.match(r.err, /seed/i); }
  const r = run(["build", "--packets", s.packets, "--key", s.keyF, "--grades", s.gradesF, "--n", "1", "--out", s.out]);
  assert.equal(r.code, 2); assert.match(r.err, /seed/i);
  assert.ok(!fs.existsSync(path.join(s.out, "sheet.html")));
});
test("BLS-5 no arguments and an unknown command exit 2", () => {
  assert.equal(run([]).code, 2); assert.equal(run(["frobnicate"]).code, 2);
});
test("BLS-5 one corrupt packet does not stop the run: it is listed under skipped with its reason, the others build", () => {
  const s = setup([{ id: "pk-in-01" }, { id: "pk-in-02" }, { id: "pk-crp-03" }]);
  packet(s.packets, "pk-crp-03", { "mobile-light": [Buffer.from("not a png at all"), Buffer.from("neither")] });
  const r = build(s, 5); assert.equal(r.code, 0, r.err);
  const rep = reportOf(s.out);
  assert.equal(rep.shown, 2);
  const sk = rep.skipped.find((x) => x.packet === "pk-crp-03"); assert.ok(sk, JSON.stringify(rep.skipped));
  assert.ok(typeof sk.reason === "string" && sk.reason.length > 0);
  assert.ok(!htmlOf(s.out).includes("pk-crp-03"));
});
test("BLS-5 when every packet is unreadable the run exits 2 and writes no sheet", () => {
  const s = setup([{ id: "pk-crp-01" }]);
  packet(s.packets, "pk-crp-01", { "mobile-light": [Buffer.from("junk"), Buffer.from("junk")] });
  const r = build(s, 1); assert.equal(r.code, 2); assert.ok(!fs.existsSync(path.join(s.out, "sheet.html")));
});
test("BLS-5 a truncated PNG (valid header, cut data) is skipped, not a crash with a stack trace", () => {
  const s = setup([{ id: "pk-in-01" }, { id: "pk-cut-02" }]);
  const b = noise(30, 30, 2); const good = png(b);
  packet(s.packets, "pk-cut-02", { "mobile-light": [good.subarray(0, good.length - 40), good] });
  const r = build(s, 3); assert.equal(r.code, 0, r.err); assert.ok(!/\bat .*\(.*:\d+:\d+\)/.test(r.err), "stack trace on stderr");
  assert.ok(reportOf(s.out).skipped.some((x) => x.packet === "pk-cut-02"));
});

// ---------- BLS-6 determinism ----------
test("BLS-6 the same inputs and seed twice (different --out) -> byte-identical sheet.html and sample.json", () => {
  const s = setup(ids("pk-det", 12).map((id) => ({ id })));
  const o2 = path.join(s.base, "out2");
  assert.equal(build(s, 5).code, 0); assert.equal(build(s, 5, "seed1", [], o2).code, 0);
  for (const f of ["sheet.html", "sample.json"]) assert.ok(fs.readFileSync(path.join(s.out, f)).equals(fs.readFileSync(path.join(o2, f))), `${f} differs`);
});
test("BLS-6 seed a versus seed b with 30 eligible and N 5 -> different picks", () => {
  const s = setup(ids("pk-sd", 30).map((id) => ({ id })));
  const oa = path.join(s.base, "oa"), ob = path.join(s.base, "ob");
  assert.equal(build(s, 5, "a", [], oa).code, 0); assert.equal(build(s, 5, "b", [], ob).code, 0);
  const pa = sampleOf(oa).pairs.map((p) => p.packet), pb = sampleOf(ob).pairs.map((p) => p.packet);
  assert.equal(pa.length, 5); assert.notDeepEqual(pa, pb);
});
test("BLS-6 order of packets on disk and of keys in grades.json does not change the sample", () => {
  const items = ids("pk-ord", 10).map((id) => ({ id }));
  const s1 = setup(items), s2 = setup([...items].reverse());
  assert.equal(build(s1, 4).code, 0); assert.equal(build(s2, 4).code, 0);
  assert.deepEqual(sampleOf(s1.out).pairs.map((p) => p.packet), sampleOf(s2.out).pairs.map((p) => p.packet));
});
test("BLS-6 sheet_id is a prefix of the sha256 of sample.json and sits in the sheet", () => {
  const s = setup(ids("pk-sid", 4).map((id) => ({ id }))); assert.equal(build(s, 3).code, 0);
  const id = reportOf(s.out).sheet_id; assert.match(id, /^[0-9a-f]{8,64}$/);
  assert.ok(crypto.createHash("sha256").update(fs.readFileSync(path.join(s.out, "sample.json"))).digest("hex").startsWith(id));
  assert.ok(htmlOf(s.out).includes(`data-sheet-id="${id}"`));
});

// ---------- BLS-7 / BLS-8 strata ----------
const mixed = (nDec, nTie, extra = []) => [
  ...ids("pk-dc", nDec).map((id) => ({ id, grades: DECISIVE })),
  ...ids("pk-tx", nTie).map((id) => ({ id, grades: TIE })), ...extra];
const strata = (out) => { const p = sampleOf(out).pairs; return { dec: p.filter((x) => x.stratum === "decisive").length, tie: p.filter((x) => x.stratum === "tie").length, total: p.length }; };
test("BLS-7 12 eligible decisive and 4 eligible tie, N 8 -> 6 decisive and 2 tie shown (ineligible packets never shown)", () => {
  const auto = { id: "pk-auto-99", make: (d, id) => { const b = noise(40, 40, 8); packet(d, id, { "mobile-light": [b, clone(b)] }); } };
  const held = { id: "pk-held-98", make: (d, id) => { const b = noise(100, 100, 8); packet(d, id, { "mobile-light": [b, pixelsChange(b, 5)] }); } };
  const s = setup(mixed(12, 4, [auto, held])); assert.equal(build(s, 8).code, 0);
  assert.deepEqual(strata(s.out), { dec: 6, tie: 2, total: 8 });
  assert.ok(!sampleOf(s.out).pairs.some((p) => /auto|held/.test(p.packet)));
});
test("BLS-7 0 eligible ties and N 8 -> 8 decisive", () => {
  const s = setup(mixed(12, 0)); assert.equal(build(s, 8).code, 0);
  assert.deepEqual(strata(s.out), { dec: 8, tie: 0, total: 8 });
});
test("BLS-7 a short tie stratum hands its shortfall to decisive (12 decisive, 1 tie, N 8 -> 7 and 1)", () => {
  const s = setup(mixed(12, 1)); assert.equal(build(s, 8).code, 0);
  assert.deepEqual(strata(s.out), { dec: 7, tie: 1, total: 8 });
});
test("BLS-7 a short decisive stratum hands its shortfall to tie (3 decisive, 10 tie, N 8 -> 3 and 5)", () => {
  const s = setup(mixed(3, 10)); assert.equal(build(s, 8).code, 0);
  assert.deepEqual(strata(s.out), { dec: 3, tie: 5, total: 8 });
});
test("BLS-7 N 4 with ties eligible shows at least 1 tie (exactly 1 of 4); N 20 shows 5", () => {
  const s = setup(mixed(25, 25)); assert.equal(build(s, 4).code, 0);
  assert.deepEqual(strata(s.out), { dec: 3, tie: 1, total: 4 });
  assert.equal(build(s, 20, "seed1", [], path.join(s.base, "o20")).code, 0);
  assert.deepEqual(strata(path.join(s.base, "o20")), { dec: 15, tie: 5, total: 20 });
});
test("BLS-7 5 eligible and N 8 -> 5 shown and report.json says fewer than N; N equal to eligible says not fewer", () => {
  const s = setup(mixed(4, 1)); assert.equal(build(s, 8).code, 0);
  const rep = reportOf(s.out); assert.equal(rep.shown, 5); assert.equal(rep.eligible, 5); assert.equal(rep.fewer_than_n, true);
  assert.equal(build(s, 5, "seed1", [], path.join(s.base, "o5")).code, 0);
  assert.equal(reportOf(path.join(s.base, "o5")).fewer_than_n, false);
});
test("BLS-8 model verdict is the majority of grades: X,X,tie -> decisive; X,Y,tie -> tie; X,Y -> tie; Y -> decisive; tie -> tie", () => {
  const cases = { "pk-g1-aa": [["X", "X", "tie"], "decisive"], "pk-g2-bb": [["X", "Y", "tie"], "tie"], "pk-g3-cc": [["X", "Y"], "tie"], "pk-g4-dd": [["Y"], "decisive"], "pk-g5-ee": [["tie"], "tie"], "pk-g6-ff": [["tie", "tie", "Y"], "tie"], "pk-g7-gg": [["Y", "Y", "X", "tie", "tie"], "decisive"] };
  const s = setup(Object.entries(cases).map(([id, [grades]]) => ({ id, grades })));
  assert.equal(build(s, 20).code, 0);
  for (const p of sampleOf(s.out).pairs) assert.equal(p.stratum, cases[p.packet][1], p.packet);
  assert.equal(sampleOf(s.out).pairs.length, 7);
});

// ---------- BLS-9 crop ----------
test("BLS-9 a 10x10 diff at (50,60) in 200x200 -> box x 34..76, y 44..86; the same box is cut from both images, X left and Y right", () => {
  const s = setup([{ id: "pk-crop-01" }]);
  const b = noise(200, 200, 21), y = blockChange(b, 50, 60, 10, 10);
  packet(s.packets, "pk-crop-01", { "mobile-light": [b, y] });
  assert.equal(build(s, 1).code, 0);
  const c = sampleOf(s.out).pairs[0].crop; assert.deepEqual(c, { x0: 34, y0: 44, x1: 76, y1: 86 });
  const imgs = [...htmlOf(s.out).matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g)].map((m) => decodePng(Buffer.from(m[1], "base64")));
  assert.equal(imgs.length, 2);
  assert.deepEqual([imgs[0].w, imgs[0].h, imgs[1].w, imgs[1].h], [42, 42, 42, 42]);
  assert.ok(imgs[0].px.equals(crop(b, c).px), "left image is not the X crop");
  assert.ok(imgs[1].px.equals(crop(y, c).px), "right image is not the Y crop");
});
test("BLS-9 a diff touching the image edge clamps the box to 0 and the image size", () => {
  const s = setup([{ id: "pk-crop-02" }]);
  const b = noise(200, 200, 22);
  packet(s.packets, "pk-crop-02", { "mobile-light": [b, blockChange(b, 190, 0, 10, 10)] });
  assert.equal(build(s, 1).code, 0);
  assert.deepEqual(sampleOf(s.out).pairs[0].crop, { x0: 174, y0: 0, x1: 200, y1: 26 });
});
test("BLS-9 two separate diff blocks give the union box (bounding both) plus padding", () => {
  const s = setup([{ id: "pk-crop-03" }]);
  const b = noise(200, 200, 23); const y = blockChange(blockChange(b, 20, 20, 10, 10), 150, 160, 10, 10); // 200 of 40000 = 0.005, above the 0.002 hold-back (5x5 blocks were 0.00125 and held back)
  packet(s.packets, "pk-crop-03", { "mobile-light": [b, y] });
  assert.equal(build(s, 1).code, 0);
  assert.deepEqual(sampleOf(s.out).pairs[0].crop, { x0: 4, y0: 4, x1: 176, y1: 186 });
});

// ---------- BLS-10 one screen per pair ----------
test("BLS-10 screens at 0.5% and 3% -> only desktop-dark is shown, labelled \"desktop, dark\"", () => {
  const s = setup([{ id: "pk-scr-01" }]);
  const a = noise(100, 100, 31), c = noise(100, 100, 32);
  packet(s.packets, "pk-scr-01", { "mobile-light": [a, pixelsChange(a, 50)], "desktop-dark": [c, pixelsChange(c, 300)] });
  assert.equal(build(s, 1).code, 0);
  const html = htmlOf(s.out); assert.ok(html.includes("desktop, dark")); assert.ok(!html.includes("mobile, light"));
  assert.equal(sampleOf(s.out).pairs[0].screen, "desktop-dark"); assert.equal((html.match(/data:image\/png/g) || []).length, 2);
});
test("BLS-10 a packet whose two screens both differ shows exactly one pair; equal fractions break the tie by sorted name", () => {
  const s = setup([{ id: "pk-scr-02" }]);
  const a = noise(100, 100, 33), c = noise(100, 100, 34);
  packet(s.packets, "pk-scr-02", { "mobile-light": [a, pixelsChange(a, 100)], "desktop-dark": [c, pixelsChange(c, 100)] });
  assert.equal(build(s, 5).code, 0);
  assert.equal(sampleOf(s.out).pairs.length, 1); assert.equal(sampleOf(s.out).pairs[0].screen, "desktop-dark");
  assert.equal(reportOf(s.out).shown, 1);
});

// ---------- BLS-11 blindness ----------
test("BLS-11 sheet.html and sample.json hold no arm name, no packet id (sheet) or path, no URL or external reference; X left, Y right", () => {
  const items = ids("pk-blind", 6).map((id) => ({ id })); const s = setup(items); assert.equal(build(s, 6).code, 0);
  const html = htmlOf(s.out), sample = read(path.join(s.out, "sample.json"));
  for (const { X, Y } of Object.values(s.key)) for (const arm of [X, Y]) { assert.ok(!html.includes(arm), `arm ${arm} in sheet.html`); assert.ok(!sample.includes(arm), `arm ${arm} in sample.json`); }
  for (const it of items) assert.ok(!html.includes(it.id), `packet id ${it.id} in sheet.html`);
  assert.ok(!sample.includes(s.packets) && !html.includes(s.packets), "packet directory path leaked");
  assert.ok(!/https?:\/\//i.test(html), "external URL in sheet.html");
  assert.ok(!/<script[^>]+src=|<link[^>]|@import|url\(\s*["']?(?!data:)/i.test(html), "external resource reference");
  assert.ok(!/\.png/i.test(html), "a file name leaked");
  const imgs = [...html.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g)];
  assert.equal(imgs.length, 12, "two embedded images per pair");
  // arms are fixed by key.json, never swapped: for every pair the left image equals the X crop and the right the Y crop
  sampleOf(s.out).pairs.forEach((p, i) => {
    const xf = decodePng(fs.readFileSync(path.join(s.packets, p.packet, "x", `${p.screen}.png`))), yf = decodePng(fs.readFileSync(path.join(s.packets, p.packet, "y", `${p.screen}.png`)));
    assert.ok(decodePng(Buffer.from(imgs[2 * i][1], "base64")).px.equals(crop(xf, p.crop).px), `pair ${i} left is not X`);
    assert.ok(decodePng(Buffer.from(imgs[2 * i + 1][1], "base64")).px.equals(crop(yf, p.crop).px), `pair ${i} right is not Y`);
  });
});
test("BLS-11 the blind page does not depend on a key: build output never contains the key file's contents even when arm names look like words", () => {
  const s = setup([{ id: "pk-bw-01" }, { id: "pk-bw-02" }]);
  writeJson(s.keyF, { "pk-bw-01": { X: "baseline", Y: "candidate" }, "pk-bw-02": { X: "candidate", Y: "baseline" } });
  assert.equal(build(s, 2).code, 0);
  assert.ok(!/baseline|candidate/i.test(htmlOf(s.out)), "arm word in sheet.html");
  assert.ok(!/baseline|candidate/i.test(read(path.join(s.out, "sample.json"))), "arm word in sample.json");
});

// ---------- BLS-12 sheet structure ----------
test("BLS-12 N 20 -> exactly 20 pairs, each with Pick X, Pick Y and Can't tell buttons (48 px min), and the text \"0 of 20 marked\"", () => {
  const s = setup(ids("pk-ui", 25).map((id) => ({ id }))); assert.equal(build(s, 20).code, 0);
  const html = htmlOf(s.out);
  for (const label of ["Pick X", "Pick Y", "Can(?:'|&#39;|’|&rsquo;)t tell"]) assert.equal((html.match(new RegExp(`<button[^>]*>\\s*${label}\\s*</button>`, "g")) || []).length, 20, `${label} buttons`);
  assert.ok(html.includes("0 of 20 marked"));
  assert.equal(sampleOf(s.out).pairs.length, 20);
  assert.match(html, /min-(height|width)\s*:\s*48px/);
});

// ---------- BLS-13 / BLS-14 page behaviour (script run in node:vm, deep-stub document) ----------
function loadPage(html, { db, throwing } = {}) {
  const script = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
  assert.ok(script.length > 0, "sheet.html has no inline script");
  const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : k === "length" ? 0 : k === Symbol.iterator ? function* () {} : k === "then" ? undefined : stub()), apply: () => stub(), construct: () => stub(), set: () => true });
  const ctx = { document: stub(), navigator: { clipboard: { writeText: async () => {} } }, console, setTimeout, clearTimeout, Promise, JSON, Math };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
  ctx.localStorage = { getItem: () => null, setItem: () => {} };
  if (db) ctx.blindSheetDb = db;
  if (throwing) ctx.blindSheetDb = { set: async () => { throw new Error("db unavailable"); }, get: async () => { throw new Error("db unavailable"); } };
  vm.createContext(ctx); vm.runInContext(script, ctx);
  return ctx;
}
const fakeDb = (store = {}) => { const calls = []; return { store, calls, set: async (k, v) => { calls.push([k, v]); store[k] = v; }, get: async (k) => (k in store ? store[k] : null) }; };
async function sheetFixture(n = 3) {
  const s = setup(ids("pk-pg", 4).map((id) => ({ id }))); assert.equal(build(s, n).code, 0);
  const html = htmlOf(s.out); return { s, html, sid: reportOf(s.out).sheet_id };
}
test("BLS-13 tapping Y on pair 2 saves pick:<sheet-id>:1 = Y once; a reload with the same store shows it; tapping Y twice writes twice with no error", async () => {
  needTool(); const { html, sid } = await sheetFixture();
  const db = fakeDb(); const page = loadPage(html, { db }); await page.__blindSheet.ready;
  await page.__blindSheet.tap(1, "Y");
  assert.deepEqual(db.calls, [[`pick:${sid}:1`, "Y"]]);
  assert.equal(page.__blindSheet.state().marked, 1);
  const again = loadPage(html, { db: fakeDb(db.store) }); await again.__blindSheet.ready;
  assert.deepEqual(again.__blindSheet.state().picks, [null, "Y", null]);
  await page.__blindSheet.tap(1, "Y"); await page.__blindSheet.tap(1, "Y");
  assert.equal(db.calls.length, 3); assert.ok(db.calls.every((c) => c[0] === `pick:${sid}:1` && c[1] === "Y"));
  await page.__blindSheet.tap(1, "tie"); assert.equal(db.store[`pick:${sid}:1`], "tie"); assert.equal(page.__blindSheet.state().marked, 1, "a changed pick must not add a second mark");
});
test("BLS-13 a stored record for another sheet id is ignored on load", async () => {
  needTool(); const { html } = await sheetFixture();
  const page = loadPage(html, { db: fakeDb({ "pick:deadbeef00:0": "X" }) }); await page.__blindSheet.ready;
  assert.deepEqual(page.__blindSheet.state().picks, [null, null, null]);
});
test("BLS-14 with the adapter missing the page shows the fallback and the copied line for X, tie, Y is blind-sheet:v1:<id>:XTY", async () => {
  needTool(); const { html, sid } = await sheetFixture();
  const page = loadPage(html); await page.__blindSheet.ready;
  assert.equal(page.__blindSheet.state().fallback, true);
  await page.__blindSheet.tap(0, "X"); await page.__blindSheet.tap(1, "tie"); await page.__blindSheet.tap(2, "Y");
  assert.equal(page.__blindSheet.state().copyLine, `blind-sheet:v1:${sid}:XTY`);
  assert.ok(/Copy results/.test(html));
});
test("BLS-14 an adapter that throws on first use also falls back; a working adapter hides the note and the button state", async () => {
  needTool(); const { html } = await sheetFixture();
  const bad = loadPage(html, { throwing: true }); await bad.__blindSheet.ready; await bad.__blindSheet.tap(0, "X");
  assert.equal(bad.__blindSheet.state().fallback, true);
  const good = loadPage(html, { db: fakeDb() }); await good.__blindSheet.ready; await good.__blindSheet.tap(0, "X");
  assert.equal(good.__blindSheet.state().fallback, false);
});
test("BLS-14 an unmarked pair is a dot in the copied line, never a guess", async () => {
  needTool(); const { html, sid } = await sheetFixture();
  const page = loadPage(html); await page.__blindSheet.ready; await page.__blindSheet.tap(2, "Y");
  assert.match(page.__blindSheet.state().copyLine, new RegExp(`^blind-sheet:v1:${sid}:[^XYT]{2}Y$`));
});

// ---------- BLS-15 picks ----------
async function threePairs() {
  const s = setup(ids("pk-pk", 3).map((id) => ({ id }))); assert.equal(build(s, 3).code, 0);
  return { s, sid: reportOf(s.out).sheet_id, sample: path.join(s.out, "sample.json"), order: sampleOf(s.out).pairs.map((p) => p.packet) };
}
test("BLS-15 picks from records for pairs 0 and 1 of 3 -> 2 entries mapped to the right packet ids, index 2 reported missing", async () => {
  const { s, sid, sample, order } = await threePairs();
  const rec = path.join(s.base, "rec.json"); writeJson(rec, { [`pick:${sid}:0`]: "X", [`pick:${sid}:1`]: "tie" });
  const r = run(["picks", "--sheet-id", sid, "--sample", sample, "--from", rec, "--out", path.join(s.base, "picks.json")]); assert.equal(r.code, 0, r.err);
  const p = readJson(path.join(s.base, "picks.json"));
  assert.equal(p.sheet_id, sid); assert.equal(p.seed, "seed1");
  assert.deepEqual(p.picks, [{ packet: order[0], pick: "X" }, { packet: order[1], pick: "tie" }]);
  assert.deepEqual(p.missing, [2]); assert.match(r.out, /missing/i);
});
test("BLS-15 the fallback line blind-sheet:v1:<id>:XTY gives the same picks as three records, from a file and from stdin", async () => {
  const { s, sid, sample, order } = await threePairs();
  const line = path.join(s.base, "line.txt"); fs.writeFileSync(line, `blind-sheet:v1:${sid}:XTY\n`);
  const want = [{ packet: order[0], pick: "X" }, { packet: order[1], pick: "tie" }, { packet: order[2], pick: "Y" }];
  assert.equal(run(["picks", "--sheet-id", sid, "--sample", sample, "--from", line, "--out", path.join(s.base, "pa.json")]).code, 0);
  assert.deepEqual(readJson(path.join(s.base, "pa.json")).picks, want); assert.deepEqual(readJson(path.join(s.base, "pa.json")).missing, []);
  const rec = path.join(s.base, "rec.json"); writeJson(rec, { [`pick:${sid}:0`]: "X", [`pick:${sid}:1`]: "tie", [`pick:${sid}:2`]: "Y" });
  assert.equal(run(["picks", "--sheet-id", sid, "--sample", sample, "--from", rec, "--out", path.join(s.base, "pb.json")]).code, 0);
  assert.deepEqual(readJson(path.join(s.base, "pb.json")).picks, want);
  const r = run(["picks", "--sheet-id", sid, "--sample", sample, "--from", "-", "--out", path.join(s.base, "pc.json")], { input: `blind-sheet:v1:${sid}:XTY\n` });
  assert.equal(r.code, 0, r.err); assert.deepEqual(readJson(path.join(s.base, "pc.json")).picks, want);
});
test("BLS-15 a line for another sheet id, an unknown pick value and an index past the sheet -> exit 2, no picks.json", async () => {
  const { s, sid, sample } = await threePairs(); const out = path.join(s.base, "px.json"), f = path.join(s.base, "bad");
  fs.writeFileSync(f, "blind-sheet:v1:00000000:XTY"); assert.equal(run(["picks", "--sheet-id", sid, "--sample", sample, "--from", f, "--out", out]).code, 2);
  writeJson(f, { [`pick:${sid}:0`]: "Z" }); assert.equal(run(["picks", "--sheet-id", sid, "--sample", sample, "--from", f, "--out", out]).code, 2);
  writeJson(f, { [`pick:${sid}:7`]: "X" }); assert.equal(run(["picks", "--sheet-id", sid, "--sample", sample, "--from", f, "--out", out]).code, 2);
  assert.ok(!fs.existsSync(out));
});
test("BLS-15 --sheet-id that does not match sample.json -> exit 2", async () => {
  const { s, sample } = await threePairs(); const f = path.join(s.base, "r.json"); writeJson(f, {});
  assert.equal(run(["picks", "--sheet-id", "00000000", "--sample", sample, "--from", f, "--out", path.join(s.base, "p.json")]).code, 2);
});

// ---------- BLS-16..18 agreement and kappa ----------
async function lib() { needTool(); const m = await import(pathToFileURL(TOOL).href); assert.equal(typeof m.agreementKappa, "function", "agreementKappa must be exported"); return m; }
test("BLS-16 agreementKappa on [X,X],[Y,Y],[tie,tie],[X,Y] -> agreement 0.75, kappa 0.6364", async () => {
  const { agreementKappa } = await lib();
  assert.deepEqual(agreementKappa([["X", "X"], ["Y", "Y"], ["tie", "tie"], ["X", "Y"]]), { n: 4, agreement: 0.75, kappa: 0.6364 });
});
test("BLS-17 four [X,X] pairs -> agreement 1, kappa \"undefined\"; empty list -> n 0, agreement 0, kappa \"undefined\", no throw", async () => {
  const { agreementKappa } = await lib();
  assert.deepEqual(agreementKappa(Array(4).fill(["X", "X"])), { n: 4, agreement: 1, kappa: "undefined" });
  assert.deepEqual(agreementKappa([]), { n: 0, agreement: 0, kappa: "undefined" });
});
test("BLS-17 boundaries: one pair, human varied against an all-X model gives kappa 0 (not undefined), total disagreement is negative", async () => {
  const { agreementKappa } = await lib();
  assert.equal(agreementKappa([["X", "X"]]).kappa, "undefined");
  assert.equal(agreementKappa([["X", "X"], ["Y", "X"]]).kappa, 0);
  const neg = agreementKappa([["X", "Y"], ["Y", "X"]]); assert.equal(neg.agreement, 0); assert.equal(neg.kappa, -1);
});
test("BLS-18 agreementKappa agrees with eval-pipeline kappaOf on the BLS-16 pairs and on a second 10-pair fixture", async () => {
  const { agreementKappa } = await lib(); const { kappaOf } = await import(pathToFileURL(path.join(ROOT, "tools", "eval-pipeline.mjs")).href);
  const r4 = (x) => (x === "undefined" ? x : Math.round(x * 1e4) / 1e4);
  const sets = [[["X", "X"], ["Y", "Y"], ["tie", "tie"], ["X", "Y"]], [["X", "X"], ["X", "Y"], ["Y", "Y"], ["tie", "X"], ["tie", "tie"], ["Y", "tie"], ["X", "X"], ["Y", "Y"], ["tie", "tie"], ["X", "tie"]]];
  for (const pairs of sets) { const a = agreementKappa(pairs), k = kappaOf(pairs); assert.equal(a.n, pairs.length); assert.equal(a.agreement, r4(k.agreement)); assert.equal(a.kappa, r4(k.kappa)); }
});

// ---------- BLS-19 score ----------
async function scoreFixture() {
  const s = setup(ids("pk-sc", 6).map((id, i) => ({ id, grades: i % 2 ? TIE : DECISIVE })));
  // add an auto-tie and a held-back packet so their counts are reported
  const b = noise(40, 40, 77); packet(s.packets, "pk-auto-aa", { "mobile-light": [b, clone(b)] });
  const hb = noise(100, 100, 78); packet(s.packets, "pk-held-bb", { "mobile-light": [hb, pixelsChange(hb, 5)] });
  s.key["pk-auto-aa"] = { X: "ArmX-auto", Y: "ArmY-auto" }; s.key["pk-held-bb"] = { X: "ArmX-held", Y: "ArmY-held" };
  s.grades["pk-auto-aa"] = DECISIVE; s.grades["pk-held-bb"] = DECISIVE; writeJson(s.keyF, s.key); writeJson(s.gradesF, s.grades);
  assert.equal(build(s, 6).code, 0);
  const order = sampleOf(s.out).pairs.map((p) => p.packet), sid = reportOf(s.out).sheet_id;
  const human = ["X", "Y", "tie", "X", "Y", "tie"];
  const picksF = path.join(s.base, "picks.json"); writeJson(picksF, { sheet_id: sid, seed: "seed1", picks: order.map((packet, i) => ({ packet, pick: human[i] })), missing: [] });
  return { s, order, human, picksF };
}
test("BLS-19 score writes score.json with n, agreement, kappa, winning arms from key.json and counts per arm; auto-ties and held-back are counted but not in n", async () => {
  const { s, order, human, picksF } = await scoreFixture();
  const out = path.join(s.base, "score.json");
  const r = run(["score", "--picks", picksF, "--grades", s.gradesF, "--key", s.keyF, "--report", path.join(s.out, "report.json"), "--out", out]); assert.equal(r.code, 0, r.err);
  const sc = readJson(out);
  assert.equal(sc.n, 6); assert.equal(sc.auto_ties, 1); assert.equal(sc.held_back, 1);
  const model = order.map((p) => (s.grades[p].length === 3 && s.grades[p][0] === "X" && s.grades[p][1] === "X" ? "X" : "tie"));
  const exp = human.map((h, i) => [h, model[i]]);
  const want = (await lib()).agreementKappa(exp);
  assert.equal(sc.agreement, want.agreement); assert.equal(sc.kappa, want.kappa);
  assert.deepEqual(sc.pairs.map((p) => [p.packet, p.human, p.model]), order.map((p, i) => [p, human[i], model[i]]));
  const counts = {}; human.forEach((h, i) => { const a = h === "tie" ? "tie" : s.key[order[i]][h]; counts[a] = (counts[a] || 0) + 1; });
  assert.deepEqual(sc.arm_counts, counts);
  assert.ok(Object.keys(sc.arm_counts).some((k) => k.startsWith(ARM_X)) || Object.keys(sc.arm_counts).some((k) => k.startsWith(ARM_Y)));
  assert.match(r.out, /kappa/i); assert.match(r.out, /agreement/i);
});
test("BLS-19 arm names appear in score.json but nowhere in sheet.html or sample.json", async () => {
  const { s, picksF } = await scoreFixture(); const out = path.join(s.base, "score.json");
  assert.equal(run(["score", "--picks", picksF, "--grades", s.gradesF, "--key", s.keyF, "--report", path.join(s.out, "report.json"), "--out", out]).code, 0);
  const sc = read(out), html = htmlOf(s.out), sample = read(path.join(s.out, "sample.json"));
  for (const { X, Y } of Object.values(s.key)) for (const arm of [X, Y]) { assert.ok(!html.includes(arm) && !sample.includes(arm), `${arm} leaked into the blind files`); }
  assert.ok(sc.includes(ARM_X) || sc.includes(ARM_Y));
});
test("BLS-19 score with a pick for a packet absent from key.json or grades.json -> exit 2 naming it; an empty picks list gives n 0 without throwing", async () => {
  const { s, picksF } = await scoreFixture(); const out = path.join(s.base, "sc.json");
  const p = readJson(picksF); const bad = path.join(s.base, "bad.json"); writeJson(bad, { ...p, picks: [{ packet: "pk-ghost-zz", pick: "X" }] });
  const r = run(["score", "--picks", bad, "--grades", s.gradesF, "--key", s.keyF, "--out", out]); assert.equal(r.code, 2); assert.ok(r.err.includes("pk-ghost-zz"), r.err);
  const empty = path.join(s.base, "empty.json"); writeJson(empty, { ...p, picks: [], missing: [0, 1, 2, 3, 4, 5] });
  const e = run(["score", "--picks", empty, "--grades", s.gradesF, "--key", s.keyF, "--out", out]); assert.equal(e.code, 0, e.err);
  assert.deepEqual([readJson(out).n, readJson(out).agreement, readJson(out).kappa], [0, 0, "undefined"]);
});

// ---------- BLS-20 offline, only node: imports, speed ----------
test("BLS-20 the tool imports only node: modules and has no network call sites", () => {
  needTool(); const src = read(TOOL);
  const specs = [...src.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g)].map((m) => m[1]);
  assert.ok(specs.length > 0); for (const sp of specs) assert.ok(sp.startsWith("node:"), `non-node import: ${sp}`);
  assert.ok(!/\bfetch\s*\(|node:(https?|net|dns|tls|dgram)\b|XMLHttpRequest|WebSocket/.test(src), "network API referenced");
});
test("BLS-20 build, picks and score pass with fetch, http, https and sockets replaced by throwers (and leave no marker)", async () => {
  const s = setup(ids("pk-off", 4).map((id) => ({ id }))); const marker = path.join(s.base, "NET-CALLED");
  const pre = path.join(s.base, "nonet.mjs");
  fs.writeFileSync(pre, `import fs from "node:fs"; import http from "node:http"; import https from "node:https"; import net from "node:net";
const boom = () => { fs.writeFileSync(${JSON.stringify(marker)}, "x"); throw new Error("network call attempted"); };
globalThis.fetch = boom; for (const m of [http, https]) { m.request = boom; m.get = boom; } net.Socket.prototype.connect = boom; net.connect = boom; net.createConnection = boom;\n`);
  const node = ["--import", pre];
  const rb = run(["build", "--packets", s.packets, "--key", s.keyF, "--grades", s.gradesF, "--n", "3", "--seed", "x", "--out", s.out], { node }); assert.equal(rb.code, 0, rb.err);
  const sid = reportOf(s.out).sheet_id, order = sampleOf(s.out).pairs.map((p) => p.packet);
  const line = path.join(s.base, "l.txt"); fs.writeFileSync(line, `blind-sheet:v1:${sid}:XYT`);
  const pk = path.join(s.base, "picks.json");
  const rp = run(["picks", "--sheet-id", sid, "--sample", path.join(s.out, "sample.json"), "--from", line, "--out", pk], { node }); assert.equal(rp.code, 0, rp.err);
  const rs = run(["score", "--picks", pk, "--grades", s.gradesF, "--key", s.keyF, "--out", path.join(s.base, "score.json")], { node }); assert.equal(rs.code, 0, rs.err);
  assert.ok(!fs.existsSync(marker), "a network function was called"); assert.equal(order.length, 3);
});
test("BLS-20 a 110-packet synthetic set of 3 screens at 390x844 builds in under 20 seconds", () => {
  const base = tmp(), packets = path.join(base, "packets"); const key = {}, grades = {};
  const screens = ["mobile-light", "mobile-dark", "desktop-light"].map((n, i) => { const b = solid(390, 844, [235 - i, 235, 235]); return [n, b, png(b, { filter: 1 })]; });
  const variants = [0, 1, 2, 3, 4].map((v) => screens.map(([_n, b]) => png(blockChange(b, 40 + v * 20, 60 + v * 30, 120, 90 + v * 10), { filter: 1 })));
  const tiny = screens.map(([_n, b]) => png(pixelsChange(b, 100), { filter: 1 })); // 100 / 329160 = 0.0003: held back
  for (let i = 0; i < 110; i++) {
    const id = `pk-perf-${String(i).padStart(3, "0")}`; key[id] = { X: ARM_X, Y: ARM_Y }; grades[id] = i % 4 === 0 ? TIE : DECISIVE;
    screens.forEach(([name, , xb], si) => {
      const yb = i < 46 ? xb : i < 56 ? tiny[si] : variants[i % 5][si];
      fs.mkdirSync(path.join(packets, id, "x"), { recursive: true }); fs.mkdirSync(path.join(packets, id, "y"), { recursive: true });
      fs.writeFileSync(path.join(packets, id, "x", `${name}.png`), xb); fs.writeFileSync(path.join(packets, id, "y", `${name}.png`), yb);
    });
  }
  writeJson(path.join(base, "key.json"), key); writeJson(path.join(base, "grades.json"), grades);
  const t0 = Date.now();
  const r = run(["build", "--packets", packets, "--key", path.join(base, "key.json"), "--grades", path.join(base, "grades.json"), "--n", "20", "--seed", "perf", "--out", path.join(base, "out")]);
  const secs = (Date.now() - t0) / 1000; assert.equal(r.code, 0, r.err);
  assert.ok(secs < 20, `build took ${secs}s`);
  const rep = reportOf(path.join(base, "out")); assert.equal(rep.auto_ties.length, 46); assert.equal(rep.held_back.length, 10); assert.equal(rep.shown, 20);
});

// ---------- BLS-21 wiring ----------
test("BLS-21 README has one blind-sheet tool row, check.sh runs this test, and the manifest ignores the tool", () => {
  const readme = read(path.join(ROOT, "README.md"));
  assert.equal(readme.split("\n").filter((l) => /^\|\s*`blind-sheet`\s*\|/.test(l)).length, 1, "README tools table needs exactly one `blind-sheet` row");
  assert.ok(/tests\/blind-sheet\.test\.mjs/.test(read(path.join(ROOT, "tests", "check.sh"))), "tests/check.sh must run tests/blind-sheet.test.mjs");
  const man = readJson(path.join(ROOT, "templates", "manifest.json"));
  assert.ok(man.ignore.some((e) => (typeof e === "string" ? e : e.src) === "tools/blind-sheet.mjs"), "templates/manifest.json ignore must list tools/blind-sheet.mjs");
});

// ---------- manual ----------
test("BLS-22 (manual) open sheet.html at 390 px: each pair one screen high or one scroll, the changed piece fills most of the image, thumb-sized buttons, no arm guessable", { todo: "manual, ux-reviewer at M1.4" }, () => {});
test("BLS-23 (manual) first real run on a real cycle's packets: 0 identical-looking pairs shown, picks reach picks.json with no paste", { todo: "manual, needs a session that can read real packets (M1.5)" }, () => {});
