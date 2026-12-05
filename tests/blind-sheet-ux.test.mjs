// Failing-first tests for the sheet page that tools/blind-sheet.mjs writes (issue #227: ux-reviewer findings UX-R1..UX-R4).
// Written by qa-tdd before the fix. Offline. The page script runs in node:vm against a small fake DOM built from the real
// sheet.html (the stub-everything document in blind-sheet.test.mjs cannot show text, labels or visibility).
//
// Contracts these tests pin (engineer: follow them, or change them with qa-tdd):
//   - UX-R1 undo: CLICKING the button of the pick that is already active clears that pair (window.__blindSheet.tap stays
//     idempotent, because BLS-13 pins "tapping Y twice writes twice"). New API window.__blindSheet.clear(i) clears one pair;
//     each pair also gets a visible button whose text is exactly "Clear". A clear is persisted (a reload shows the pair
//     unmarked), works when the adapter throws, and an out-of-range or non-numeric index changes nothing and throws nothing.
//   - UX-R2 copy: after Copy results with a working clipboard, visible page text says "Copied". When navigator.clipboard is
//     missing, rejects or throws, "Copied" is never shown and a visible text field (textarea or text input) holds the line.
//   - UX-R3 labels: buttons read "Pick X", "Pick Y", "Can't tell" (no bare "Tie" in visible text); a pair is labelled
//     "phone, light mode" / "desktop, dark mode" (lower case after the "Pair i of N:" colon, so BLS-10's "desktop, dark" holds).
//   - UX-R4 feedback: the pair heading (h2) names the pick (X, Y or "can't tell") once marked and not before; a visible
//     "All N marked" message appears when every pair is marked and only then.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TOOL = path.join(ROOT, "tools", "blind-sheet.mjs");

// ---------- tiny PNG writer (RGB, filter 0) and fixtures ----------
const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, "latin1"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
function png(w, h, pix) {
  const rows = [];
  for (let y = 0; y < h; y++) { const r = Buffer.alloc(w * 3 + 1); for (let x = 0; x < w; x++) pix(x, y).forEach((v, k) => { r[1 + x * 3 + k] = v; }); rows.push(r); }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}
const base = (seed) => (x, y) => [(x * 7 + y * 13 + seed) & 255, (x * 3 + seed) & 255, (y * 5 + seed) & 255];
const changed = (seed) => (x, y) => (x >= 10 && x < 14 && y >= 12 && y < 16 ? [255 - (base(seed)(x, y)[0]), 0, 0] : base(seed)(x, y)); // 16 of 1600 px = 1%

const cache = new Map();
// Builds a real sheet through the CLI. screen: the "<viewport>-<mode>" file name every packet uses.
function makeSheet(n, screen = "mobile-light") {
  const k = `${n}/${screen}`; if (cache.has(k)) return cache.get(k);
  assert.ok(fs.existsSync(TOOL), "tools/blind-sheet.mjs must exist");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `blsux-${process.pid}-`));
  const key = {}, grades = {};
  for (let i = 0; i < n + 1; i++) {
    const id = `pk-ux-${String(i).padStart(2, "0")}`;
    for (const side of ["x", "y"]) fs.mkdirSync(path.join(dir, "packets", id, side), { recursive: true });
    fs.writeFileSync(path.join(dir, "packets", id, "x", `${screen}.png`), png(40, 40, base(i + 1)));
    fs.writeFileSync(path.join(dir, "packets", id, "y", `${screen}.png`), png(40, 40, changed(i + 1)));
    key[id] = { X: `ArmA${i}`, Y: `ArmB${i}` }; grades[id] = ["X", "X", "X"];
  }
  fs.writeFileSync(path.join(dir, "key.json"), JSON.stringify(key)); fs.writeFileSync(path.join(dir, "grades.json"), JSON.stringify(grades));
  const r = spawnSync(process.execPath, [TOOL, "build", "--packets", path.join(dir, "packets"), "--key", path.join(dir, "key.json"), "--grades", path.join(dir, "grades.json"), "--n", String(n), "--seed", "ux", "--out", path.join(dir, "out")], { encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(path.join(dir, "out", "sheet.html"), "utf8");
  cache.set(k, html); return html;
}

// ---------- fake DOM parsed from the real sheet.html ----------
const VOID = new Set(["meta", "img", "input", "br", "link", "hr"]);
const decode = (s) => s.replace(/&#39;|&apos;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
class El {
  constructor(tag, attrs = {}) { this.tag = tag; this.attrs = attrs; this.children = []; this.parent = null; this.listeners = {}; this.style = {}; this._value = undefined; this.onclick = null; }
  get id() { return this.attrs.id || ""; } set id(v) { this.attrs.id = String(v); }
  get hidden() { return "hidden" in this.attrs; } set hidden(v) { if (v) this.attrs.hidden = ""; else delete this.attrs.hidden; }
  get textContent() { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); } set textContent(v) { this.children = [String(v)]; }
  get innerText() { return this.textContent; } set innerText(v) { this.textContent = v; }
  get innerHTML() { return this.textContent; } set innerHTML(v) { this.textContent = decode(String(v).replace(/<[^>]*>/g, "")); }
  get value() { return this._value !== undefined ? this._value : this.tag === "textarea" ? this.textContent : this.attrs.value ?? ""; } set value(v) { this._value = String(v); }
  get className() { return this.attrs.class || ""; } set className(v) { this.attrs.class = String(v); }
  get classList() { const s = this, l = () => (s.attrs.class || "").split(/\s+/).filter(Boolean), w = (a) => { s.attrs.class = a.join(" "); }; return { add: (...c) => w([...new Set([...l(), ...c])]), remove: (...c) => w(l().filter((x) => !c.includes(x))), contains: (c) => l().includes(c), toggle: (c, f) => { const has = l().includes(c), want = f ?? !has; w(want ? [...new Set([...l(), c])] : l().filter((x) => x !== c)); return want; } }; }
  get dataset() { const s = this; return new Proxy({}, { get: (_, k) => s.attrs["data-" + String(k).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase())], set: (_, k, v) => { s.attrs["data-" + String(k).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase())] = String(v); return true; } }); }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; } setAttribute(n, v) { this.attrs[n] = String(v); } removeAttribute(n) { delete this.attrs[n]; } hasAttribute(n) { return n in this.attrs; }
  appendChild(c) { if (typeof c !== "string") c.parent = this; this.children.push(c); return c; } append(...cs) { cs.forEach((c) => this.appendChild(c)); }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  focus() {} blur() {} select() { this.selected = true; } setSelectionRange() { this.selected = true; } scrollIntoView() {}
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); } removeEventListener() {}
  querySelectorAll(sel) { return [...descend(this)].filter((e) => e !== this && matchesSel(e, sel)); } querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  matches(sel) { return matchesSel(this, sel); } closest(sel) { for (let e = this; e; e = e.parent) if (matchesSel(e, sel)) return e; return null; }
}
function* descend(el) { yield el; for (const c of el.children) if (typeof c !== "string") yield* descend(c); }
function compound(e, tok) {
  const m = /^([a-z][a-z0-9]*)?((?:[#.][\w-]+|\[[^\]]+\])*)$/i.exec(tok); if (!m) return false;
  if (m[1] && e.tag !== m[1].toLowerCase()) return false;
  for (const p of m[2].match(/[#.][\w-]+|\[[^\]]+\]/g) || []) {
    if (p[0] === "#") { if (e.attrs.id !== p.slice(1)) return false; }
    else if (p[0] === ".") { if (!(e.attrs.class || "").split(/\s+/).includes(p.slice(1))) return false; }
    else { const a = /^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]$/.exec(p); if (!a || !(a[1] in e.attrs) || (a[2] !== undefined && e.attrs[a[1]] !== a[2])) return false; }
  }
  return true;
}
function matchesSel(e, sel) {
  return sel.split(",").some((one) => {
    const toks = one.trim().split(/\s+/); if (!compound(e, toks[toks.length - 1])) return false;
    let a = e.parent; for (let i = toks.length - 2; i >= 0; i--) { while (a && !compound(a, toks[i])) a = a.parent; if (!a) return false; a = a.parent; }
    return true;
  });
}
function parse(html) {
  const root = new El("#root"); let cur = root;
  const src = html.replace(/<!doctype[^>]*>|<!--[\s\S]*?-->/gi, "").replace(/<script[\s\S]*?<\/script>/gi, "<script></script>").replace(/<style[\s\S]*?<\/style>/gi, "<style></style>");
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g; let m;
  while ((m = re.exec(src))) {
    if (m[5] !== undefined) { cur.appendChild(decode(m[5])); continue; }
    const tag = m[2].toLowerCase();
    if (m[1]) { let e = cur; while (e && e.tag !== tag) e = e.parent; if (e && e.parent) cur = e.parent; continue; }
    const attrs = {}; for (const a of m[3].matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs[a[1]] = decode(a[2] ?? a[3] ?? a[4] ?? "");
    const el = new El(tag, attrs); cur.appendChild(el); if (!VOID.has(tag) && !m[4]) cur = el;
  }
  return root;
}
function makeDocument(html) {
  const root = parse(html), doc = new El("#document"); doc.children = [root]; root.parent = null;
  const all = () => [...descend(root)];
  Object.assign(doc, {
    getElementById: (id) => all().find((e) => e.attrs.id === id) || null,
    querySelectorAll: (s) => all().filter((e) => e !== root && matchesSel(e, s)), querySelector: (s) => doc.querySelectorAll(s)[0] || null,
    createElement: (t) => new El(String(t).toLowerCase()), createTextNode: (t) => String(t),
    body: all().find((e) => e.tag === "body"), documentElement: root, readyState: "complete", execCommand: () => false, activeElement: null,
  });
  return doc;
}
function click(doc, el) { // bubbles from the target up through the document, like a real tap
  const ev = { type: "click", target: el, preventDefault() {}, stopPropagation() { this.stopped = true; } };
  for (let n = el; n && !ev.stopped; n = n.parent) { ev.currentTarget = n; if (typeof n.onclick === "function") n.onclick(ev); for (const f of n.listeners.click || []) f(ev); }
  if (!ev.stopped) for (const f of doc.listeners.click || []) f(Object.assign(ev, { currentTarget: doc }));
}
const squash = (s) => s.replace(/\s+/g, " ").trim();
const isShown = (e) => { for (let n = e; n; n = n.parent) if (n.hidden || n.style.display === "none") return false; return true; };
function pageText(doc) { // text of everything a person can see (hidden subtrees and script/style skipped)
  const out = []; (function walk(e) { if (e.hidden || e.style.display === "none" || e.tag === "script" || e.tag === "style") return; for (const c of e.children) typeof c === "string" ? out.push(c) : walk(c); })(doc.documentElement);
  return squash(out.join(" "));
}
const buttons = (doc) => doc.querySelectorAll("button");
const byText = (doc, t) => buttons(doc).filter((b) => squash(b.textContent) === t);
const pick = (doc, i, p) => doc.querySelector(`button[data-i="${i}"][data-pick="${p}"]`);
const tellRe = /^Can(?:'|’)t tell$/;
const lineField = (doc, line) => doc.querySelectorAll("textarea, input").find((e) => isShown(e) && !["button", "hidden", "checkbox", "radio"].includes(e.attrs.type) && (e.value === line || squash(e.textContent) === line));

function loadPage(html, { db, throwing, clipboard = "ok" } = {}) {
  const doc = makeDocument(html);
  const script = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
  assert.ok(script.length > 0, "sheet.html has no inline script");
  const writes = [];
  const navigator = clipboard === "ok" ? { clipboard: { writeText: async (t) => { writes.push(t); } } }
    : clipboard === "reject" ? { clipboard: { writeText: async () => { throw new Error("denied"); } } }
    : clipboard === "throw" ? { clipboard: { writeText: () => { throw new Error("denied"); } } } : {};
  const ctx = { document: doc, navigator, console, setTimeout, clearTimeout, Promise, JSON, Math };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx; ctx.localStorage = { getItem: () => null, setItem: () => {} };
  if (db) ctx.blindSheetDb = db;
  if (throwing) ctx.blindSheetDb = { set: async () => { throw new Error("db unavailable"); }, get: async () => { throw new Error("db unavailable"); } };
  vm.createContext(ctx); vm.runInContext(script, ctx);
  return { ctx, doc, writes, api: ctx.__blindSheet };
}
const fakeDb = (store = {}) => { const calls = []; return { store, calls, set: async (k, v) => { calls.push([k, v]); store[k] = v; }, get: async (k) => (k in store ? store[k] : null) }; };
const flush = () => new Promise((r) => setTimeout(r, 15));
const tapClick = async (page, i, p) => { click(page.doc, pick(page.doc, i, p)); await flush(); };

// =====================================================================================================
// Harness sanity: these pass today and keep the fake DOM honest (a red test below must not be the harness's fault).
test("UX-HARNESS the fake DOM shows the counter and aria-pressed for a pick made by clicking a real button", async () => {
  const p = loadPage(makeSheet(3), { db: fakeDb() }); await p.api.ready;
  assert.equal(p.doc.getElementById("count").textContent, "0 of 3 marked");
  await tapClick(p, 0, "X");
  assert.equal(p.doc.getElementById("count").textContent, "1 of 3 marked");
  assert.equal(pick(p.doc, 0, "X").getAttribute("aria-pressed"), "true");
  assert.equal(pick(p.doc, 0, "Y").getAttribute("aria-pressed"), "false");
});

// ---------- UX-R1 undo ----------
test("UX-R1 clicking the active pick again clears it: state, counter, aria-pressed, copy line and the stored record", async () => {
  const db = fakeDb(), p = loadPage(makeSheet(3), { db }); await p.api.ready;
  await tapClick(p, 1, "Y"); assert.equal(p.api.state().marked, 1);
  await tapClick(p, 1, "Y");
  assert.deepEqual(p.api.state().picks, [null, null, null]);
  assert.equal(p.doc.getElementById("count").textContent, "0 of 3 marked");
  assert.equal(pick(p.doc, 1, "Y").getAttribute("aria-pressed"), "false");
  assert.match(p.api.state().copyLine, /:\.\.\.$/);
  const again = loadPage(makeSheet(3), { db: fakeDb(db.store) }); await again.api.ready;
  assert.deepEqual(again.api.state().picks, [null, null, null], "a reload must show the pair unmarked");
});
test("UX-R1 guard: clicking a different pick still switches it (X then Y gives Y, one mark), and a third click on Y clears", async () => {
  const p = loadPage(makeSheet(3), { db: fakeDb() }); await p.api.ready;
  await tapClick(p, 0, "X"); await tapClick(p, 0, "Y");
  assert.deepEqual(p.api.state().picks, ["Y", null, null]); assert.equal(p.api.state().marked, 1);
  await tapClick(p, 0, "Y"); assert.equal(p.api.state().marked, 0);
});
test("UX-R1 clicking tie twice clears a tie too", async () => {
  const p = loadPage(makeSheet(3), { db: fakeDb() }); await p.api.ready;
  await tapClick(p, 2, "tie"); assert.equal(p.api.state().picks[2], "tie");
  await tapClick(p, 2, "tie"); assert.equal(p.api.state().picks[2], null);
});
test("UX-R1 every pair has a visible button whose text is exactly \"Clear\"", () => {
  const doc = makeDocument(makeSheet(3));
  assert.equal(byText(doc, "Clear").length, 3, "one Clear button per pair");
  const sections = doc.querySelectorAll("section");
  assert.equal(sections.length, 3);
  for (const s of sections) assert.equal(s.querySelectorAll("button").filter((b) => squash(b.textContent) === "Clear").length, 1, "Clear sits inside its own pair");
});
test("UX-R1 the Clear button of pair 2 clears pair 2 only, and the clear is stored", async () => {
  const db = fakeDb(), p = loadPage(makeSheet(3), { db }); await p.api.ready;
  await tapClick(p, 0, "X"); await tapClick(p, 1, "Y"); await tapClick(p, 2, "tie");
  const clear = p.doc.querySelectorAll("section")[1].querySelectorAll("button").find((b) => squash(b.textContent) === "Clear");
  assert.ok(clear, "no Clear button in pair 2");
  click(p.doc, clear); await flush();
  assert.deepEqual(p.api.state().picks, ["X", null, "tie"]);
  assert.equal(p.doc.getElementById("count").textContent, "2 of 3 marked");
  const again = loadPage(makeSheet(3), { db: fakeDb(db.store) }); await again.api.ready;
  assert.deepEqual(again.api.state().picks, ["X", null, "tie"]);
});
test("UX-R1 window.__blindSheet.clear(i) exists and clears; on an unmarked pair or a bad index (-1, 3, NaN, undefined) nothing changes and nothing throws", async () => {
  const p = loadPage(makeSheet(3), { db: fakeDb() }); await p.api.ready;
  assert.equal(typeof p.api.clear, "function", "clear(i) is missing");
  await p.api.tap(0, "X");
  for (const bad of [-1, 3, NaN, undefined, "1", 1.5]) await p.api.clear(bad);
  await p.api.clear(2);
  assert.deepEqual(p.api.state().picks, ["X", null, null]);
  await p.api.clear(0); assert.deepEqual(p.api.state().picks, [null, null, null]);
});
test("UX-R1 with the adapter throwing, clicking the active pick again still clears locally and the copy line shows a dot", async () => {
  const p = loadPage(makeSheet(3), { throwing: true }); await p.api.ready;
  await tapClick(p, 0, "X"); await tapClick(p, 0, "X");
  assert.equal(p.api.state().picks[0], null); assert.equal(p.api.state().fallback, true);
  assert.match(p.api.state().copyLine, /:\.\.\.$/);
});

// ---------- UX-R2 copy confirmation and visible fallback ----------
test("UX-R2 Copy results with a working clipboard writes the line once and shows \"Copied\" (and not before)", async () => {
  const p = loadPage(makeSheet(3), { clipboard: "ok" }); await p.api.ready;
  await tapClick(p, 0, "X"); await tapClick(p, 1, "tie");
  assert.ok(!/\bcopied\b/i.test(pageText(p.doc)), "Copied shown before anything was copied");
  click(p.doc, p.doc.getElementById("copy")); await flush();
  assert.deepEqual(p.writes, [p.api.state().copyLine]);
  assert.match(pageText(p.doc), /\bCopied\b/, "no visible Copied confirmation");
});
for (const [mode, label] of [["none", "navigator.clipboard is missing"], ["reject", "writeText rejects"], ["throw", "writeText throws"]]) {
  test(`UX-R2 when ${label}: no \"Copied\" claim, and a visible text field holds the exact line`, async () => {
    const p = loadPage(makeSheet(3), { clipboard: mode }); await p.api.ready;
    await tapClick(p, 0, "X"); await tapClick(p, 1, "tie"); await tapClick(p, 2, "Y");
    const line = p.api.state().copyLine; assert.match(line, /:XTY$/);
    click(p.doc, p.doc.getElementById("copy")); await flush();
    assert.ok(!/\bcopied\b/i.test(pageText(p.doc)), `page claims Copied when it did not copy: ${pageText(p.doc)}`);
    assert.ok(lineField(p.doc, line), "no visible text field with the results line");
  });
}
test("UX-R2 the fallback field follows later changes: copy, change a pick, copy again shows the new line", async () => {
  const p = loadPage(makeSheet(3), { clipboard: "none" }); await p.api.ready;
  await tapClick(p, 0, "X"); click(p.doc, p.doc.getElementById("copy")); await flush();
  await tapClick(p, 1, "Y"); click(p.doc, p.doc.getElementById("copy")); await flush();
  assert.ok(lineField(p.doc, p.api.state().copyLine), "field still shows the old line");
  assert.match(p.api.state().copyLine, /:XY\.$/);
});

// ---------- UX-R3 labels and wording ----------
test("UX-R3 each pair's buttons read \"Pick X\", \"Pick Y\" and \"Can't tell\"; no button is a bare X, Y or Tie", () => {
  const doc = makeDocument(makeSheet(3));
  assert.equal(byText(doc, "Pick X").length, 3); assert.equal(byText(doc, "Pick Y").length, 3);
  assert.equal(buttons(doc).filter((b) => tellRe.test(squash(b.textContent))).length, 3, "Can't tell buttons");
  for (const bare of ["X", "Y", "Tie"]) assert.equal(byText(doc, bare).length, 0, `bare ${bare} button left`);
  for (const b of doc.querySelectorAll("button[data-pick]")) assert.ok(["X", "Y", "tie"].includes(b.attrs["data-pick"]), "the data-pick contract (X, Y, tie) must stay");
});
test("UX-R3 the instructions no longer say \"Tie\" and name the Can't tell button", () => {
  const text = pageText(makeDocument(makeSheet(3)));
  assert.ok(!/\bTie\b/.test(text), `visible text still says Tie: ${text.slice(0, 160)}`);
  assert.match(text, /Can(?:'|’)t tell/);
});
test("UX-R3 a mobile-light pair is labelled \"phone, light mode\", a desktop-dark pair \"desktop, dark mode\"; the word mobile is gone", () => {
  const a = pageText(makeDocument(makeSheet(1, "mobile-light"))), b = pageText(makeDocument(makeSheet(1, "desktop-dark")));
  assert.match(a, /Pair 1 of 1: phone, light mode/); assert.ok(!/mobile/i.test(a), "mobile still shown");
  assert.match(b, /Pair 1 of 1: desktop, dark mode/);
});

// ---------- UX-R4 heading shows the pick; All N marked ----------
const h2 = (doc, i) => squash(doc.querySelectorAll("h2")[i].textContent);
test("UX-R4 the pair heading shows the pick (X, Y or can't tell) once marked, drops it when cleared, and stays pair-specific", async () => {
  const p = loadPage(makeSheet(3), { db: fakeDb() }); await p.api.ready;
  const before = h2(p.doc, 1); assert.match(before, /Pair 2 of 3/); assert.ok(!/\b[XY]\b|can.t tell/i.test(before.replace(/Pair 2 of 3/, "")), `heading names a pick before one is made: ${before}`);
  await tapClick(p, 1, "Y"); assert.match(h2(p.doc, 1), /Pair 2 of 3.*\bY\b/);
  assert.ok(!/\bY\b/.test(h2(p.doc, 0)), "pair 1 heading must not show pair 2's pick");
  await tapClick(p, 1, "X"); assert.match(h2(p.doc, 1), /\bX\b/); assert.ok(!/\bY\b/.test(h2(p.doc, 1)));
  await tapClick(p, 1, "tie"); assert.match(h2(p.doc, 1), /can.t tell/i);
  await tapClick(p, 1, "tie"); assert.equal(h2(p.doc, 1), before, "clearing must restore the heading");
});
test("UX-R4 \"All 3 marked\" shows only when every pair is marked, goes away on clear, and shows after a reload of a full sheet", async () => {
  const db = fakeDb(), p = loadPage(makeSheet(3), { db }); await p.api.ready;
  await tapClick(p, 0, "X"); await tapClick(p, 1, "Y");
  assert.ok(!/All 3 marked/i.test(pageText(p.doc)), "shown at 2 of 3");
  await tapClick(p, 2, "tie"); assert.match(pageText(p.doc), /All 3 marked/);
  const again = loadPage(makeSheet(3), { db: fakeDb(db.store) }); await again.api.ready; await flush();
  assert.match(pageText(again.doc), /All 3 marked/, "not shown after reload");
  await tapClick(p, 2, "tie"); assert.ok(!/All 3 marked/i.test(pageText(p.doc)), "still shown after a clear");
});
test("UX-R4 boundary: a one-pair sheet says \"All 1 marked\" after its single pick, and the counter text stays \"0 of 1 marked\" before", async () => {
  const p = loadPage(makeSheet(1), { db: fakeDb() }); await p.api.ready;
  assert.equal(p.doc.getElementById("count").textContent, "0 of 1 marked"); assert.ok(!/All 1 marked/i.test(pageText(p.doc)));
  await tapClick(p, 0, "X"); assert.match(pageText(p.doc), /All 1 marked/);
});
