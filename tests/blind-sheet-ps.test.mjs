// privacy-security findings for tools/blind-sheet.mjs (PS-R1, PS-R2).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { decodePng, main } from "../tools/blind-sheet.mjs";

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t, "latin1"), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png(w, h, pix) {
  const rows = [];
  for (let y = 0; y < h; y++) { rows.push(Buffer.from([0])); const r = Buffer.alloc(w * 3); for (let x = 0; x < w; x++) pix(x, y).forEach((v, k) => { r[x * 3 + k] = v; }); rows.push(r); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([SIG, chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

test("PS-R1 decodePng bounds inflate output to the size the header implies (decompression bomb)", () => {
  const orig = zlib.inflateSync;
  let opts;
  zlib.inflateSync = (b, o) => { opts = o; return orig(b, o); };
  try { decodePng(png(10, 10, () => [1, 2, 3])); } finally { zlib.inflateSync = orig; }
  assert.ok(opts && opts.maxOutputLength >= 10 * (10 * 3 + 1) && opts.maxOutputLength <= 10 * (10 * 3 + 1) + 64, "inflateSync must be given maxOutputLength");
});

test("PS-R2 a screen file name is HTML-escaped in sheet.html", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bsps-"));
  const evil = 'mobile-"><b id=pwn>';
  const pk = path.join(dir, "packets", "p1");
  fs.mkdirSync(path.join(pk, "x"), { recursive: true }); fs.mkdirSync(path.join(pk, "y"), { recursive: true });
  fs.writeFileSync(path.join(pk, "x", `${evil}.png`), png(100, 100, () => [255, 255, 255]));
  fs.writeFileSync(path.join(pk, "y", `${evil}.png`), png(100, 100, (x, y) => (x < 30 && y < 30 ? [0, 0, 0] : [255, 255, 255])));
  fs.writeFileSync(path.join(dir, "key.json"), JSON.stringify({ p1: { X: "a", Y: "b" } }));
  fs.writeFileSync(path.join(dir, "grades.json"), JSON.stringify({ p1: ["X"] }));
  const out = path.join(dir, "out");
  const code = main(["build", "--packets", path.join(dir, "packets"), "--key", path.join(dir, "key.json"), "--grades", path.join(dir, "grades.json"), "--n", "1", "--seed", "s", "--out", out]);
  assert.equal(code, 0);
  const html = fs.readFileSync(path.join(out, "sheet.html"), "utf8");
  assert.ok(!html.includes("<b id=pwn>"), "raw file name reached the HTML");
});
