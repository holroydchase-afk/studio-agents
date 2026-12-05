#!/usr/bin/env node
// Blind pair-marking sheet (docs/product/SPEC-BLIND-SHEET.md). Pure Node, node: modules only, no network.
//   build  --packets DIR --key F --grades F --n N --seed WORD --out DIR
//   picks  --sheet-id ID --sample sample.json --from FILE|- --out picks.json
//   score  --picks picks.json --grades F --key F [--report report.json] --out score.json
// Exit 0 ok, 2 usage or input error (reason on stderr). Importing this file runs nothing.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const THRESHOLD = 8; // a channel must differ by more than this
const HELD_BACK = 0.002; // fractions under this (and above 0) are held back
const PAD = 16;
const LABELS = ["X", "Y", "tie"];

class Usage extends Error {}
class Unreadable extends Error {}

// ---------- kappa (pure copy of eval-pipeline kappaOf, rounded once) ----------
const r4 = (x) => Math.round(x * 1e4) / 1e4 + 0;
export function agreementKappa(pairs) {
  const n = pairs.length;
  if (!n) return { n: 0, agreement: 0, kappa: "undefined" };
  const po = pairs.filter(([a, b]) => a === b).length / n;
  const cats = [...new Set(pairs.flat())];
  const pe = cats.reduce((acc, c) => acc + (pairs.filter(([a]) => a === c).length / n) * (pairs.filter(([, b]) => b === c).length / n), 0);
  const kappa = Math.abs(1 - pe) < 1e-12 ? "undefined" : r4((po - pe) / (1 - pe));
  return { n, agreement: r4(po), kappa };
}

// Model verdict: tie only when it has more votes than X and Y each; otherwise the larger of X and Y; X = Y is a tie.
export function modelVerdict(grades) {
  const c = { X: 0, Y: 0, tie: 0 };
  for (const g of grades) c[g]++;
  if (c.tie > Math.max(c.X, c.Y)) return "tie";
  if (c.X > c.Y) return "X";
  if (c.Y > c.X) return "Y";
  return "tie";
}

// ---------- seeded PRNG ----------
function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rnd) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------- PNG subset ----------
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// Returns { w, h, rgb } (alpha composited on white). Throws Unreadable with the unsupported field named.
export function decodePng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIG)) throw new Unreadable("not a PNG file");
  let p = 8, ihdr = null;
  const idat = [];
  let sawEnd = false;
  while (p + 12 <= buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("latin1", p + 4, p + 8);
    if (p + 12 + len > buf.length) throw new Unreadable("truncated PNG (chunk runs past the end of the file)");
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") ihdr = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") { sawEnd = true; break; }
    p += 12 + len;
  }
  if (!ihdr || ihdr.length < 13) throw new Unreadable("PNG has no header");
  const w = ihdr.readUInt32BE(0), h = ihdr.readUInt32BE(4), depth = ihdr[8], color = ihdr[9], interlace = ihdr[12];
  if (depth !== 8) throw new Unreadable(`unsupported bit depth ${depth} (only 8-bit)`);
  if (color !== 2 && color !== 6) throw new Unreadable(`unsupported color type ${color}${color === 3 ? " (palette)" : ""} (only RGB 2 and RGBA 6)`);
  if (interlace !== 0) throw new Unreadable("unsupported interlace method (only non-interlaced)");
  if (!sawEnd || !idat.length) throw new Unreadable("truncated PNG (no image data or no end chunk)");
  if (!w || !h || w * h > 100e6) throw new Unreadable(`unsupported image size ${w}x${h}`);
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat), { maxOutputLength: h * (w * (color === 6 ? 4 : 3) + 1) + 1 }); } catch (e) { throw new Unreadable(`corrupt image data (${e.code || "inflate failed"})`); }
  const bpp = color === 6 ? 4 : 3, stride = w * bpp;
  if (raw.length !== h * (stride + 1)) throw new Unreadable("corrupt image data (wrong length)");
  for (let y = 0; y < h; y++) {
    const o = y * (stride + 1), ft = raw[o];
    if (ft > 4) throw new Unreadable(`corrupt image data (filter type ${ft})`);
    const s = o + 1, up = s - (stride + 1);
    if (ft === 1) for (let i = bpp; i < stride; i++) raw[s + i] = (raw[s + i] + raw[s + i - bpp]) & 255;
    else if (ft === 2) { if (y) for (let i = 0; i < stride; i++) raw[s + i] = (raw[s + i] + raw[up + i]) & 255; }
    else if (ft === 3) for (let i = 0; i < stride; i++) raw[s + i] = (raw[s + i] + (((i >= bpp ? raw[s + i - bpp] : 0) + (y ? raw[up + i] : 0)) >> 1)) & 255;
    else if (ft === 4) {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? raw[s + i - bpp] : 0, b = y ? raw[up + i] : 0, c = i >= bpp && y ? raw[up + i - bpp] : 0;
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        raw[s + i] = (raw[s + i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
    }
  }
  const rgb = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const s = y * (stride + 1) + 1;
    if (color === 2) raw.copy(rgb, y * w * 3, s, s + stride);
    else {
      for (let x = 0; x < w; x++) {
        const a = raw[s + x * 4 + 3], o = (y * w + x) * 3;
        for (let k = 0; k < 3; k++) rgb[o + k] = a === 255 ? raw[s + x * 4 + k] : Math.round((raw[s + x * 4 + k] * a + 255 * (255 - a)) / 255);
      }
    }
  }
  return { w, h, rgb };
}

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b) { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodeCrop(img, box) {
  const w = box.x1 - box.x0, h = box.y1 - box.y0, rows = [];
  for (let y = 0; y < h; y++) {
    rows.push(Buffer.from([0]));
    const o = ((box.y0 + y) * img.w + box.x0) * 3;
    rows.push(img.rgb.subarray(o, o + w * 3));
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([SIG, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

// ---------- diff ----------
// -> { fraction, box } where box = padded bounding box of changed pixels (null when nothing changed)
export function diffImages(a, b) {
  if (a.w !== b.w || a.h !== b.h) {
    const w = Math.min(a.w, b.w), h = Math.min(a.h, b.h);
    return { fraction: 1, box: { x0: 0, y0: 0, x1: w, y1: h } };
  }
  const { w, h } = a, A = a.rgb, B = b.rgb;
  let changed = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    let o = y * w * 3;
    for (let x = 0; x < w; x++, o += 3) {
      const d0 = A[o] - B[o], d1 = A[o + 1] - B[o + 1], d2 = A[o + 2] - B[o + 2];
      if (d0 > THRESHOLD || d0 < -THRESHOLD || d1 > THRESHOLD || d1 < -THRESHOLD || d2 > THRESHOLD || d2 < -THRESHOLD) {
        changed++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (!changed) return { fraction: 0, box: null };
  return { fraction: changed / (w * h), box: { x0: Math.max(0, x0 - PAD), y0: Math.max(0, y0 - PAD), x1: Math.min(w, x1 + 1 + PAD), y1: Math.min(h, y1 + 1 + PAD) } };
}

// ---------- argument handling ----------
function parseArgs(argv, allowed) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const f = argv[i];
    if (!allowed.includes(f)) throw new Usage(`unknown or unexpected argument ${JSON.stringify(f)}`);
    if (i + 1 >= argv.length) throw new Usage(`${f} needs a value`);
    o[f] = argv[++i];
  }
  return o;
}
const need = (o, f) => { if (o[f] === undefined) throw new Usage(`missing ${f}`); return o[f]; };
function readJsonFile(file, what) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { throw new Usage(`cannot read ${what} file ${file}`); }
  try { return JSON.parse(text); } catch { throw new Usage(`${what} file ${file} is not valid JSON`); }
}
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const writeFile = (f, data) => { fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true }); fs.writeFileSync(f, data); };
const jsonText = (v) => JSON.stringify(v, null, 2) + "\n";

// ---------- build ----------
function listPngs(dir) { return fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith(".png")).map((f) => f.slice(0, -4)).sort(); }

function loadPacket(id, dir, screensOf) {
  // returns { fractions per screen } or throws Unreadable
  const out = [];
  for (const name of screensOf) {
    const xf = path.join(dir, id, "x", `${name}.png`), yf = path.join(dir, id, "y", `${name}.png`);
    let xb, yb;
    try { xb = fs.readFileSync(xf); yb = fs.readFileSync(yf); } catch { throw new Unreadable(`cannot read screen ${name}.png`); }
    let xi, yi;
    try { xi = decodePng(xb); } catch (e) { throw new Unreadable(`x/${name}.png: ${e.message}`); }
    if (xb.equals(yb)) { out.push({ name, fraction: 0, box: null }); continue; }
    try { yi = decodePng(yb); } catch (e) { throw new Unreadable(`y/${name}.png: ${e.message}`); }
    out.push({ name, ...diffImages(xi, yi) });
  }
  return out;
}

function pickSample(eligible, n, seed) {
  // eligible: [{id, verdict, ...}] sorted by id
  const rnd = mulberry32(hashString(seed));
  const dec = eligible.filter((e) => e.verdict !== "tie"), tie = eligible.filter((e) => e.verdict === "tie");
  if (eligible.length <= n) return shuffle(eligible, rnd).map((e) => ({ ...e, stratum: e.verdict === "tie" ? "tie" : "decisive" }));
  let t = Math.round(0.25 * n);
  if (n >= 4 && tie.length >= 1) t = Math.max(1, t);
  t = Math.min(t, tie.length);
  if (n - t > dec.length) t = Math.min(tie.length, n - dec.length);
  const d = n - t;
  const chosen = [
    ...shuffle(dec, rnd).slice(0, d).map((e) => ({ ...e, stratum: "decisive" })),
    ...shuffle(tie, rnd).slice(0, t).map((e) => ({ ...e, stratum: "tie" })),
  ];
  return shuffle(chosen, rnd);
}

function buildCmd(argv) {
  const o = parseArgs(argv, ["--packets", "--key", "--grades", "--n", "--seed", "--out"]);
  const nRaw = need(o, "--n");
  if (!/^[1-9]\d*$/.test(nRaw)) throw new Usage("--n must be an integer 1 or more");
  const n = Number(nRaw);
  const seed = need(o, "--seed");
  if (!seed.trim()) throw new Usage("--seed must not be empty");
  const packetsDir = need(o, "--packets"), outDir = need(o, "--out");
  const key = readJsonFile(need(o, "--key"), "key");
  const grades = readJsonFile(need(o, "--grades"), "grades");
  if (!isObj(key)) throw new Usage("key file must be an object of packet ids");
  if (!isObj(grades)) throw new Usage("grades file must be an object of packet ids");
  let entries;
  try { entries = fs.readdirSync(packetsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { throw new Usage(`cannot read packets directory ${packetsDir}`); }
  if (!entries.length) throw new Usage(`no packets found in ${packetsDir}`);
  const screens = {};
  for (const id of entries) {
    const has = (s) => { try { return fs.statSync(path.join(packetsDir, id, s)).isDirectory(); } catch { return false; } };
    if (!has("x") || !has("y")) throw new Usage(`packet ${id} needs both x/ and y/ folders`);
    const xs = listPngs(path.join(packetsDir, id, "x")), ys = listPngs(path.join(packetsDir, id, "y"));
    if (!xs.length) throw new Usage(`packet ${id} has no screens`);
    if (xs.join("\n") !== ys.join("\n")) throw new Usage(`packet ${id} has different screens in x/ and y/`);
    if (!Array.isArray(grades[id]) || !grades[id].length) throw new Usage(`packet ${id} has no model grades in the grades file (1 or more needed)`);
    if (!grades[id].every((g) => LABELS.includes(g))) throw new Usage(`packet ${id} has a grade other than X, Y or tie`);
    if (!isObj(key[id])) throw new Usage(`packet ${id} is missing from the key file`);
    screens[id] = xs;
  }
  const fractions = {}, autoTies = [], heldBack = [], skipped = [], eligible = [];
  for (const id of entries) {
    let res;
    try { res = loadPacket(id, packetsDir, screens[id]); } catch (e) {
      if (!(e instanceof Unreadable)) throw e;
      skipped.push({ packet: id, reason: e.message }); continue;
    }
    // best screen: largest fraction, ties by sorted name (screens are already sorted)
    let best = res[0];
    for (const r of res) if (r.fraction > best.fraction) best = r;
    fractions[id] = best.fraction;
    if (best.fraction === 0) autoTies.push(id);
    else if (best.fraction < HELD_BACK) heldBack.push(id);
    else eligible.push({ id, verdict: modelVerdict(grades[id]) === "tie" ? "tie" : "decisive", screen: best.name, fraction: best.fraction, box: best.box });
  }
  if (skipped.length && skipped.length === entries.length) {
    throw new Usage(`no packet could be read: ${skipped.map((s) => `${s.packet} (${s.reason})`).join("; ")}`);
  }
  for (const s of skipped) process.stderr.write(`blind-sheet: skipped ${s.packet}: ${s.reason}\n`);
  const chosen = pickSample(eligible, n, seed);
  const report = { sheet_id: null, shown: chosen.length, eligible: eligible.length, fewer_than_n: eligible.length < n, auto_ties: autoTies, held_back: heldBack, skipped, fractions };
  fs.mkdirSync(outDir, { recursive: true });
  if (!chosen.length) {
    writeFile(path.join(outDir, "report.json"), jsonText(report));
    console.log(`nothing eligible to show: ${autoTies.length} auto-tie, ${heldBack.length} held back; wrote report.json only`);
    return 0;
  }
  const sample = { seed, pairs: chosen.map((c) => ({ packet: c.id, stratum: c.stratum, screen: c.screen, fraction: c.fraction, crop: c.box })) };
  const sampleBytes = jsonText(sample);
  const sheetId = crypto.createHash("sha256").update(sampleBytes).digest("hex").slice(0, 16);
  report.sheet_id = sheetId;
  const imgs = chosen.map((c) => {
    const xi = decodePng(fs.readFileSync(path.join(packetsDir, c.id, "x", `${c.screen}.png`)));
    const yi = decodePng(fs.readFileSync(path.join(packetsDir, c.id, "y", `${c.screen}.png`)));
    return [encodeCrop(xi, c.box).toString("base64"), encodeCrop(yi, c.box).toString("base64")];
  });
  const html = renderSheet(sheetId, chosen.map((c) => screenLabel(c.screen)), imgs);
  writeFile(path.join(outDir, "sample.json"), sampleBytes);
  writeFile(path.join(outDir, "sheet.html"), html);
  writeFile(path.join(outDir, "report.json"), jsonText(report));
  console.log(`sheet ${sheetId}: ${chosen.length} pairs shown of ${eligible.length} eligible; ${autoTies.length} auto-tie, ${heldBack.length} held back, ${skipped.length} skipped${report.fewer_than_n ? `; fewer than N (${n}) eligible` : ""}`);
  return 0;
}

// ---------- the sheet page ----------
const PAGE_SCRIPT = `(function () {
  var SID = __SID__, N = __N__;
  var picks = [], fallback = false, i;
  var tell = "can't tell";
  for (i = 0; i < N; i++) picks.push(null);
  var db = window.blindSheetDb;
  var code = { X: "X", Y: "Y", tie: "T" };
  function key(k) { return "pick:" + SID + ":" + k; }
  function marked() { var c = 0; for (var k = 0; k < N; k++) if (picks[k] !== null) c++; return c; }
  function line() {
    var s = "";
    for (var k = 0; k < N; k++) s += picks[k] === null ? "." : code[picks[k]];
    return "blind-sheet:v1:" + SID + ":" + s;
  }
  function render() {
    try {
      var el = document.getElementById("count");
      if (el) el.textContent = marked() + " of " + N + " marked";
      var bs = document.querySelectorAll("button[data-i]");
      for (var k = 0; k < bs.length; k++) {
        var b = bs[k], on = picks[Number(b.getAttribute("data-i"))] === b.getAttribute("data-pick");
        b.setAttribute("aria-pressed", on ? "true" : "false");
        if (on) b.classList.add("on"); else b.classList.remove("on");
      }
      var hs = document.querySelectorAll("span[data-pk]");
      for (k = 0; k < hs.length; k++) {
        var pv = picks[Number(hs[k].getAttribute("data-pk"))];
        hs[k].textContent = pv === null || pv === undefined ? "" : " - picked " + (pv === "tie" ? tell : pv);
      }
      var done = document.getElementById("done");
      if (done) done.hidden = marked() !== N;
      var note = document.getElementById("fallback");
      if (note) note.hidden = !fallback;
      var box = document.getElementById("line");
      if (box && !box.hidden) box.value = line();
    } catch (e) { /* display only */ }
  }
  function setCopied(on) {
    try { var c = document.getElementById("copied"); if (c) c.hidden = !on; } catch (e) { /* display only */ }
  }
  function showField() {
    try {
      var box = document.getElementById("line");
      if (box) { box.hidden = false; box.value = line(); if (box.select) box.select(); }
    } catch (e) { /* display only */ }
  }
  async function copy() {
    setCopied(false);
    var ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(line()); ok = true; }
    } catch (e) { ok = false; }
    if (ok) setCopied(true); else showField();
  }
  async function save(k, v) { await db.set(k, v); }
  var ready = (async function () {
    if (!db) fallback = true;
    else {
      try {
        for (var k = 0; k < N; k++) {
          var v = await db.get(key(k));
          if (v === "X" || v === "Y" || v === "tie") picks[k] = v;
        }
      } catch (e) { fallback = true; }
    }
    render();
  })();
  async function tap(k, p) {
    if (!(k >= 0 && k < N) || (p !== "X" && p !== "Y" && p !== "tie")) return;
    picks[k] = p;
    setCopied(false);
    if (!fallback) { try { await save(key(k), p); } catch (e) { fallback = true; } }
    render();
  }
  async function clear(k) {
    if (typeof k !== "number" || !(k >= 0 && k < N) || Math.floor(k) !== k || picks[k] === null) return;
    picks[k] = null;
    setCopied(false);
    if (!fallback) { try { await save(key(k), ""); } catch (e) { fallback = true; } }
    render();
  }
  window.__blindSheet = { ready: ready, tap: tap, clear: clear, state: function () { return { marked: marked(), picks: JSON.parse(JSON.stringify(picks)), fallback: fallback, copyLine: line() }; } };
  try {
    document.addEventListener("click", function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest("button") : null;
      if (!t) return;
      if (t.id === "copy") { copy(); return; }
      var c = t.getAttribute("data-clear");
      if (c !== null) { clear(Number(c)); return; }
      var k = t.getAttribute("data-i");
      if (k === null) return;
      var pk = t.getAttribute("data-pick");
      if (picks[Number(k)] === pk) clear(Number(k)); else tap(Number(k), pk);
    });
  } catch (e) { /* no document */ }
})();`;

const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function screenLabel(screen) {
  const [v, m] = screen.split("-");
  const view = v === "mobile" ? "phone" : v;
  return m ? `${view}, ${m} mode` : view;
}

function renderSheet(sheetId, labels, imgs) {
  const n = labels.length;
  const css = `body{font:16px/1.4 system-ui,sans-serif;margin:0 auto;max-width:720px;padding:12px;color:#111;background:#fff}
h1{font-size:20px;margin:8px 0}
#count{font-weight:600;position:sticky;top:0;background:#fff;padding:8px 0;margin:0;border-bottom:1px solid #ccc}
section{margin:20px 0;padding-bottom:12px;border-bottom:1px solid #ddd}
h2{font-size:16px;margin:0 0 8px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.pair figure{margin:0}.pair figcaption{font-weight:600;margin-bottom:4px}
.pair img{width:100%;height:auto;border:1px solid #888;display:block}
.picks{display:flex;gap:8px;margin-top:10px}
button{flex:1;min-height:48px;min-width:48px;font-size:18px;border:2px solid #333;background:#fff;color:#111;border-radius:8px;cursor:pointer}
button.on{background:#111;color:#fff}
button:focus-visible{outline:3px solid #1d4ed8;outline-offset:2px}
button:active{transform:translateY(1px);opacity:.85}
button.clear{margin-top:8px;width:100%;font-size:16px}
#done{font-weight:600;color:#14532d;margin:8px 0}
#copied{font-weight:600;color:#14532d}
#line{width:100%;box-sizing:border-box;font:14px monospace;margin-top:8px}
#fallback{border:2px solid #b45309;padding:8px;margin:12px 0}
#copy{margin-top:8px;width:100%}`;
  const pairs = labels.map((label, i) => `<section>
<h2>Pair ${i + 1} of ${n}: ${esc(label)}<span data-pk="${i}"></span></h2>
<div class="pair"><figure><figcaption>X</figcaption><img alt="X, left" src="data:image/png;base64,${imgs[i][0]}"></figure><figure><figcaption>Y</figcaption><img alt="Y, right" src="data:image/png;base64,${imgs[i][1]}"></figure></div>
<div class="picks"><button type="button" data-i="${i}" data-pick="X">Pick X</button><button type="button" data-i="${i}" data-pick="Y">Pick Y</button><button type="button" data-i="${i}" data-pick="tie">Can't tell</button></div>
<button type="button" class="clear" data-clear="${i}">Clear</button>
</section>`).join("\n");
  const script = PAGE_SCRIPT.replace("__SID__", JSON.stringify(sheetId)).replace("__N__", String(n));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Blind pair marking</title>
<style>${css}</style></head>
<body data-sheet-id="${sheetId}">
<h1>Which looks better, X or Y? Tap Can't tell if you cannot tell. Tap a pick again, or Clear, to undo it.</h1>
<p id="count">0 of ${n} marked</p>
<p id="done" hidden>All ${n} marked</p>
<div id="fallback" hidden><p>Results cannot be saved automatically here. Tap the button when you are done and send the one line it copies.</p><button type="button" id="copy">Copy results</button> <span id="copied" hidden>Copied</span><textarea id="line" readonly rows="2" hidden aria-label="Results line to copy by hand"></textarea></div>
${pairs}
<script>${script}</script>
</body></html>
`;
}

// ---------- picks ----------
function picksCmd(argv) {
  const o = parseArgs(argv, ["--sheet-id", "--sample", "--from", "--out"]);
  const sid = need(o, "--sheet-id"), from = need(o, "--from"), outF = need(o, "--out");
  const sampleF = need(o, "--sample");
  let sampleBytes;
  try { sampleBytes = fs.readFileSync(sampleF); } catch { throw new Usage(`cannot read sample file ${sampleF}`); }
  if (!/^[0-9a-f]{8,64}$/.test(sid) || !crypto.createHash("sha256").update(sampleBytes).digest("hex").startsWith(sid)) throw new Usage(`--sheet-id ${sid} does not match ${sampleF}`);
  let sample;
  try { sample = JSON.parse(sampleBytes.toString("utf8")); } catch { throw new Usage(`sample file ${sampleF} is not valid JSON`); }
  const pairs = sample.pairs || [];
  let text;
  try { text = from === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(from, "utf8"); } catch { throw new Usage(`cannot read ${from}`); }
  const byIndex = new Array(pairs.length).fill(null);
  const trimmed = text.trim();
  const m = /^blind-sheet:v1:([0-9a-f]+):([XYT.]*)$/.exec(trimmed);
  if (m) {
    if (m[1] !== sid) throw new Usage(`the line is for sheet ${m[1]}, not ${sid}`);
    if (m[2].length !== pairs.length) throw new Usage(`the line has ${m[2].length} marks but the sheet has ${pairs.length} pairs`);
    [...m[2]].forEach((c, i) => { if (c !== ".") byIndex[i] = c === "T" ? "tie" : c; });
  } else {
    let recs;
    try { recs = JSON.parse(trimmed); } catch { throw new Usage("input is neither a blind-sheet:v1 line nor a JSON object of pick records"); }
    if (!isObj(recs)) throw new Usage("pick records must be a JSON object");
    const prefix = `pick:${sid}:`;
    for (const [k, v] of Object.entries(recs)) {
      if (!k.startsWith(prefix)) continue; // records of other sheets are not ours
      const idx = k.slice(prefix.length);
      if (!/^\d+$/.test(idx) || Number(idx) >= pairs.length) throw new Usage(`record ${k} is past the end of the sheet (${pairs.length} pairs)`);
      if (v === null || v === "") continue; // a cleared pick
      if (!LABELS.includes(v)) throw new Usage(`record ${k} has an unknown pick ${JSON.stringify(v)}`);
      byIndex[Number(idx)] = v;
    }
  }
  const picks = [], missing = [];
  byIndex.forEach((v, i) => { if (v === null) missing.push(i); else picks.push({ packet: pairs[i].packet, pick: v }); });
  writeFile(outF, jsonText({ sheet_id: sid, seed: sample.seed, picks, missing }));
  console.log(`${picks.length} of ${pairs.length} picks written; missing: ${missing.length ? missing.join(", ") : "none"}`);
  return 0;
}

// ---------- score ----------
function scoreCmd(argv) {
  const o = parseArgs(argv, ["--picks", "--grades", "--key", "--report", "--out"]);
  const picksF = need(o, "--picks"), outF = need(o, "--out");
  const picks = readJsonFile(picksF, "picks"), grades = readJsonFile(need(o, "--grades"), "grades"), key = readJsonFile(need(o, "--key"), "key");
  const report = o["--report"] !== undefined ? readJsonFile(o["--report"], "report") : null;
  if (!Array.isArray(picks.picks)) throw new Usage(`picks file ${picksF} has no picks list`);
  const rows = [], armCounts = {};
  for (const { packet, pick } of picks.picks) {
    if (!LABELS.includes(pick)) throw new Usage(`packet ${packet} has an unknown pick ${JSON.stringify(pick)}`);
    if (!isObj(key) || !isObj(key[packet])) throw new Usage(`packet ${packet} is missing from the key file`);
    if (!isObj(grades) || !Array.isArray(grades[packet]) || !grades[packet].length) throw new Usage(`packet ${packet} is missing from the grades file`);
    rows.push({ packet, human: pick, model: modelVerdict(grades[packet]) });
    const arm = pick === "tie" ? "tie" : key[packet][pick];
    armCounts[arm] = (armCounts[arm] || 0) + 1;
  }
  const a = agreementKappa(rows.map((r) => [r.human, r.model]));
  const score = { n: a.n, agreement: a.agreement, kappa: a.kappa, pairs: rows, arm_counts: armCounts, auto_ties: report ? (report.auto_ties || []).length : null, held_back: report ? (report.held_back || []).length : null };
  writeFile(outF, jsonText(score));
  console.log(`n ${a.n}, agreement ${a.agreement}, kappa ${a.kappa}; arm wins ${JSON.stringify(armCounts)}; auto-ties ${score.auto_ties ?? "not given"}, held back ${score.held_back ?? "not given"} (not in n)`);
  return 0;
}

// ---------- main ----------
export function main(argv) {
  try {
    const [cmd, ...rest] = argv;
    if (cmd === "build") return buildCmd(rest);
    if (cmd === "picks") return picksCmd(rest);
    if (cmd === "score") return scoreCmd(rest);
    throw new Usage(`usage: blind-sheet.mjs build|picks|score [flags] (see docs/product/SPEC-BLIND-SHEET.md)${cmd ? `; unknown command ${JSON.stringify(cmd)}` : ""}`);
  } catch (e) {
    if (e instanceof Usage) { process.stderr.write(`blind-sheet: ${e.message}\n`); return 2; }
    process.stderr.write(`blind-sheet: unexpected error: ${e && e.message}\n`);
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
