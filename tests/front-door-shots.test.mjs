// UX-R4 (ux-reviewer round 1, docs/product/SPEC-FRONT-DOOR-TOPBAR.md screenshots under docs/evals/front-door-topbar/):
// the screenshots must be real. Before this test every light shot was byte-identical to its dark twin, and the "running" shot was
// byte-identical to the "morning" shot, so dark mode and the mid-run frame had never been captured.
// Written by qa-tdd before the fix. Reads PNG files only (no browser, no install): a tiny PNG decoder inflates the pixels so the
// page background can be sampled. Light shots must have a light page background, dark shots a dark one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(root, "docs/evals/front-door-topbar");
const STEPS = ["1-first", "2-restate", "3-running", "4-morning"];
const SCHEMES = ["light", "dark"];
// apps/front-door/scripts/shots.cjs writes <n>-<screen>-360x640-<theme>.png, for example 3-running-360x640-dark.png.
const name = (step, scheme) => `${step}-360x640-${scheme}.png`;
const schemeOf = (f) => (/-dark\.png$/.test(f) ? "dark" : /-light\.png$/.test(f) ? "light" : "?");
const files = () => (existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith(".png")).sort() : []);

/** Decodes an 8-bit, non-interlaced PNG of colour type 0, 2, 4 or 6 into { width, height, at(x, y) -> [r, g, b] }. */
function decodePng(buf) {
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "not a PNG");
  let pos = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const kind = buf.subarray(pos + 4, pos + 8).toString("latin1");
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (kind === "IHDR") { width = body.readUInt32BE(0); height = body.readUInt32BE(4); depth = body[8]; type = body[9]; interlace = body[12]; }
    if (kind === "IDAT") idat.push(body);
    if (kind === "IEND") break;
    pos += 12 + len;
  }
  assert.equal(depth, 8, "only 8-bit PNGs are decoded here");
  assert.equal(interlace, 0, "interlaced PNGs are not decoded here");
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
  assert.ok(channels, `unsupported PNG colour type ${type}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i];
      const a = i >= channels ? px[y * stride + i - channels] : 0;
      const b = y > 0 ? px[(y - 1) * stride + i] : 0;
      const c = y > 0 && i >= channels ? px[(y - 1) * stride + i - channels] : 0;
      let v;
      if (filter === 0) v = x;
      else if (filter === 1) v = x + a;
      else if (filter === 2) v = x + b;
      else if (filter === 3) v = x + ((a + b) >> 1);
      else {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      px[y * stride + i] = v & 255;
    }
  }
  const at = (x, y) => {
    const o = y * stride + x * channels;
    return channels < 3 ? [px[o], px[o], px[o]] : [px[o], px[o + 1], px[o + 2]];
  };
  return { width, height, at };
}
const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
/** The page background: the median brightness of the 2 px left edge, sampled down the whole height (cards never reach the edge). */
function pageBackground(img) {
  const ys = Array.from({ length: 40 }, (_, k) => Math.floor(((k + 0.5) / 40) * img.height));
  const v = ys.map((y) => luma(img.at(2, y))).sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
}

test("UX-R4 the folder holds a light and a dark shot of each of the four screens", () => {
  const want = SCHEMES.flatMap((s) => STEPS.map((n) => name(n, s))).sort();
  assert.deepEqual(files(), want);
});

test("UX-R4 no two PNGs in docs/evals/front-door-topbar are byte-identical (a light and a dark shot, or two screens, may not be the same file)", () => {
  const seen = new Map();
  const same = [];
  for (const f of files()) {
    const h = createHash("sha256").update(readFileSync(join(DIR, f))).digest("hex");
    if (seen.has(h)) same.push(`${seen.get(h)} == ${f}`);
    else seen.set(h, f);
  }
  assert.deepEqual(same, []);
});

test("UX-R4 dark shots really have a dark page background and light shots a light one (sampled at the page edge)", () => {
  const wrong = [];
  for (const f of files()) {
    const bg = pageBackground(decodePng(readFileSync(join(DIR, f))));
    if (schemeOf(f) === "dark" && bg > 90) wrong.push(`${f}: page background brightness ${Math.round(bg)} is not dark (want 90 or less)`);
    if (schemeOf(f) === "light" && bg < 200) wrong.push(`${f}: page background brightness ${Math.round(bg)} is not light (want 200 or more)`);
  }
  assert.deepEqual(wrong, []);
});

test("UX-R4 the mid-run shot differs from the first, restate and morning shots in each scheme (a real mid-run frame, not a copy of the finished screen)", () => {
  const hash = (f) => createHash("sha256").update(readFileSync(join(DIR, f))).digest("hex");
  const clash = [];
  for (const s of SCHEMES) {
    const run = name("3-running", s);
    if (!existsSync(join(DIR, run))) { clash.push(`${run} is missing`); continue; }
    for (const other of ["1-first", "2-restate", "4-morning"]) {
      const o = name(other, s);
      if (existsSync(join(DIR, o)) && hash(run) === hash(o)) clash.push(`${run} is byte-identical to ${o}`);
    }
  }
  assert.deepEqual(clash, []);
});

test("UX-R4 every shot is a phone-size capture (taller than wide, at least 360 px wide)", () => {
  const bad = [];
  for (const f of files()) {
    const img = decodePng(readFileSync(join(DIR, f)));
    if (img.width < 360 || img.height <= img.width) bad.push(`${f}: ${img.width}x${img.height}`);
  }
  assert.deepEqual(bad, []);
});
