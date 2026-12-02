// M4.5 (docs/product/SPEC-FRONT-DOOR-TOPBAR.md, FDT-14 to FDT-20): the front door web export at 360x640 against the standards the
// rubric names (Apple HIG 44 pt, WCAG 2.2 AA), written by qa-tdd before any M4.5 fix. Same pattern as tests/front-door-layout.test.mjs:
// export the web build to a temp folder, serve it, drive it in headless chromium, skip with a printed reason when no browser can
// start (CI=true makes a missing browser fail). A test that is red on the real app stays red and prints its measured numbers.
//
// "Screens": the spec says 8 but does not list them. A screen here is every state the pretend run reaches: the first card, the
// restate card, each confirm card, the running timeline and the result. One drive in light, one in dark, one in light at 200 percent
// text, one with prefers-reduced-motion; each state is measured once per drive. The count reached is printed with each test.
//
// FDT-17 method (web has no OS font-scale): text-only 200 percent. After load, and again whenever content is added, every element
// with its own text gets font-size and px line-height doubled inline. That is WCAG 1.4.4 "resize text" (text only, viewport stays
// 360 wide). Page zoom would shrink the viewport to 180 CSS px, which is the 1.4.10 reflow test (320 at 400 percent) and a different
// criterion, so it is not used.
//
// FDT-18 decision: axe-core is not installed anywhere reachable (not in apps/front-door, not in /opt/node-tools, not at the repo root).
// Adding it as a devDependency of apps/front-door is a new dependency and goes to the architect lane (QA-R below). Until then the test
// skips LOUDLY (banner on stderr plus a printed reason, never a silent pass) when CI is not set, and FAILS when CI=true, the same
// rule as a missing browser (HARD-4): a green CI must never mean "axe was not run".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, readdirSync, existsSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const app = join(root, "apps/front-door");
const IS_CI = process.env.CI === "true";
const IDEA = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap.";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".ttf": "font/ttf", ".svg": "image/svg+xml" };

function resolveFrom(name, sub) {
  const req = createRequire(import.meta.url);
  const paths = [...(process.env.NODE_PATH ?? "").split(":").filter(Boolean), "/opt/node-tools/node_modules", join(app, "node_modules"), join(root, "node_modules")];
  for (const p of [undefined, ...paths]) {
    try { return sub ? req.resolve(p ? join(p, name, sub) : `${name}/${sub}`) : req(p ? join(p, name) : name); } catch { /* try the next place */ }
  }
  return null;
}
const skip = (t, why) => { console.log(`skip: ${why}`); t.skip(`skip: ${why}`); };

// ---------------------------------------------------------------------------------------------------- shared browser + export
let shared = null; // { pw, browser, out, server, url }
let sharedErr = null;
async function env(t) {
  if (shared) return shared;
  if (sharedErr) return skip(t, sharedErr) ?? null;
  const pw = resolveFrom("playwright");
  if (!pw) { if (IS_CI) assert.fail("CI=true but playwright is not resolvable"); sharedErr = "playwright is not resolvable"; return skip(t, sharedErr) ?? null; }
  let browser;
  try { browser = await pw.chromium.launch(); } catch (e) {
    const why = `no browser available (${String(e.message).split("\n")[0]})`;
    if (IS_CI) assert.fail(`CI=true but chromium cannot start: ${why}`);
    sharedErr = why; return skip(t, why) ?? null;
  }
  const out = mkdtempSync(join(tmpdir(), "fd-a11y-"));
  const ex = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", out], { cwd: app, encoding: "utf8", timeout: 240000, env: { ...process.env, CI: "1" } });
  assert.equal(ex.status, 0, `expo export failed:\n${(ex.stdout ?? "").slice(-800)}\n${(ex.stderr ?? "").slice(-800)}`);
  assert.ok(existsSync(join(out, "index.html")), "the export has an index.html");
  const server = createServer((req, res) => {
    const clean = decodeURIComponent((req.url ?? "/").split("?")[0]);
    let f = join(out, clean);
    if (!f.startsWith(out) || !existsSync(f) || statSync(f).isDirectory()) f = join(out, "index.html");
    res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  shared = { pw, browser, out, server, url: `http://127.0.0.1:${server.address().port}/` };
  return shared;
}
after(async () => { if (shared) { await shared.browser.close(); shared.server.close(); rmSync(shared.out, { recursive: true, force: true }); } });

// ---------------------------------------------------------------------------------------------------- in-page code
// Runs in the page: everything measured on the current screen. Pure reads, no clicks.
function collectFn() {
  const px = document.createElement("canvas"); px.width = px.height = 1;
  const ctx = px.getContext("2d", { willReadFrequently: true });
  const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (f, b) => { const a = f[3]; return [f[0] * a + b[0] * (1 - a), f[1] * a + b[1] * (1 - a), f[2] * a + b[2] * (1 - a), 1]; };
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => "#" + [c[0], c[1], c[2]].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const visible = (el) => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && !el.closest('[aria-hidden="true"]'); };
  const bgOf = (el) => {
    const layers = []; let image = false;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== "none") image = true;
      const c = rgba(cs.backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] >= 1) break;
    }
    let base = [255, 255, 255, 1]; for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return { c: base, image };
  };
  const opacityOf = (el) => { let o = 1; for (let n = el; n; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity); return o; };
  const disabled = (el) => !!el.closest('[aria-disabled="true"], [disabled]');

  const out = { controls: [], pairs: [], marks: [], sizes: {}, switches: [], easyWords: [], clipped: [], docW: 0, clientW: 0 };
  // Every tappable control.
  const sel = 'a[href], button, input, textarea, select, summary, [role="button"], [role="link"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"], [role="menuitem"]';
  for (const el of document.querySelectorAll(sel)) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect(), role = el.getAttribute("role") || el.tagName.toLowerCase();
    const word = (el.innerText ?? "").replace(/\s+/g, " ").trim();
    const labelledby = el.getAttribute("aria-labelledby")?.split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? "").join(" ").trim();
    const name = (el.getAttribute("aria-label") || labelledby || word || el.getAttribute("title") || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
    out.controls.push({ role, name, word, w: r.width, h: r.height, field: /^(input|textarea|select)$/.test(el.tagName.toLowerCase()), disabled: disabled(el) });
  }
  // Every visible text node: contrast pair, size, marks, clipping.
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  for (let el = walker.nextNode(); el; el = walker.nextNode()) {
    const tag = el.tagName.toLowerCase();
    if (/^(script|style|noscript|head)$/.test(tag) || !visible(el)) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(" ");
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    if (own && r.width > 2 && r.height > 2) {
      const fs = Math.round(parseFloat(cs.fontSize)); out.sizes[fs] = (out.sizes[fs] ?? 0) + own.length;
      if (!disabled(el)) {
        const fg = rgba(cs.color); const bg = bgOf(el); const o = opacityOf(el);
        const f = over([fg[0], fg[1], fg[2], fg[3] * o], bg.c);
        out.pairs.push({ text: own.slice(0, 40), fg: hex(f), bg: hex(bg.c), ratio: ratio(f, bg.c), image: bg.image, size: fs });
      }
      // Clipping: text cut by its own box or by an ancestor that hides overflow, or pushed past the viewport edge.
      const hidden = (v) => v === "hidden" || v === "clip";
      if ((hidden(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) || (hidden(cs.overflowY) && el.scrollHeight > el.clientHeight + 1)) out.clipped.push(`${own.slice(0, 30)}: cut by its own box (${el.scrollWidth}x${el.scrollHeight} in ${el.clientWidth}x${el.clientHeight})`);
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const acs = getComputedStyle(a);
        if (hidden(acs.overflowX) || hidden(acs.overflowY)) {
          const ar = a.getBoundingClientRect();
          if ((hidden(acs.overflowX) && (r.right > ar.right + 1 || r.left < ar.left - 1)) || (hidden(acs.overflowY) && acs.overflowY !== "scroll" && (r.bottom > ar.bottom + 1 && ar.height > 0 && a.scrollHeight <= a.clientHeight + 1))) { out.clipped.push(`${own.slice(0, 30)}: cut by an ancestor (${Math.round(r.left)}-${Math.round(r.right)} in ${Math.round(ar.left)}-${Math.round(ar.right)})`); break; }
        }
      }
      if (r.right > window.innerWidth + 1 || r.left < -1) out.clipped.push(`${own.slice(0, 30)}: outside the ${window.innerWidth} px width (${Math.round(r.left)} to ${Math.round(r.right)})`);
      if (/^[^\p{L}\p{N}]+$/u.test(own)) {
        let near = ""; for (let a = el.parentElement, i = 0; a && i < 2; a = a.parentElement, i++) near += " " + (a.innerText ?? "").replace(own, "");
        out.marks.push({ mark: own, word: /\p{L}{2,}/u.test(near) });
      }
    }
    if (tag === "textarea" || tag === "input") {
      const ph = el.getAttribute("placeholder");
      if (ph) { const pc = rgba(getComputedStyle(el, "::placeholder").color); const bg = bgOf(el); const o = opacityOf(el); const f = over([pc[0], pc[1], pc[2], pc[3] * o], bg.c); out.pairs.push({ text: `placeholder "${ph.slice(0, 30)}"`, fg: hex(f), bg: hex(bg.c), ratio: ratio(f, bg.c), image: bg.image, size: Math.round(parseFloat(cs.fontSize)) }); }
    }
    if (el.getAttribute("role") === "switch" || el.matches('input[type="checkbox"]')) out.switches.push(`${el.getAttribute("aria-label") ?? tag}`);
  }
  const all = document.body.innerText + " " + [...document.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label")).join(" ");
  for (const w of all.match(/easy view|elder\w*|grandparent\w*|senior\w*|large text|bigger text/gi) ?? []) out.easyWords.push(w);
  out.docW = document.documentElement.scrollWidth; out.clientW = document.documentElement.clientWidth;
  out.rootFont = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return out;
}

// Runs in the page at 200 percent: scroll every control into view and check it can be seen and hit.
function reachFn() {
  const fails = [];
  const sel = 'a[href], button, [role="button"], [role="link"], textarea, input';
  for (const el of document.querySelectorAll(sel)) {
    const cs = getComputedStyle(el); const r0 = el.getBoundingClientRect();
    if (r0.width <= 0 || r0.height <= 0 || cs.visibility === "hidden" || el.closest('[aria-hidden="true"]')) continue;
    el.scrollIntoView({ block: "center", inline: "nearest" });
    const r = el.getBoundingClientRect();
    const name = (el.getAttribute("aria-label") || el.innerText || el.tagName).replace(/\s+/g, " ").trim().slice(0, 30);
    if (r.left < -0.5 || r.right > window.innerWidth + 0.5) fails.push(`${name}: sticks out sideways (${Math.round(r.left)} to ${Math.round(r.right)})`);
    const hit = document.elementFromPoint(Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1), Math.min(Math.max(r.top + Math.min(r.height / 2, 20), 0), window.innerHeight - 1));
    if (!hit || !(el.contains(hit) || hit.contains(el))) fails.push(`${name}: covered by ${hit ? `<${hit.tagName.toLowerCase()}> "${(hit.innerText ?? "").slice(0, 20)}"` : "nothing"} after scrolling it to the middle`);
  }
  return fails;
}

// Installed before the app loads in the 200 percent drive: doubles font-size and px line-height of every element with own text.
const SCALER = `(() => {
  const run = () => {
    for (const el of document.querySelectorAll("*")) {
      if (el.dataset.fs2 || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && !/^(textarea|input)$/i.test(el.tagName)) continue;
      const cs = getComputedStyle(el); const fs = parseFloat(cs.fontSize); const lh = parseFloat(cs.lineHeight);
      el.dataset.fs2 = "1"; el.style.setProperty("font-size", fs * 2 + "px", "important");
      if (!Number.isNaN(lh)) el.style.setProperty("line-height", lh * 2 + "px", "important");
    }
  };
  let queued = false;
  const later = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; run(); }); };
  const start = () => { new MutationObserver(later).observe(document.body, { childList: true, subtree: true, characterData: true }); later(); };
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();`;

// Samples running animations and the timeline text every 40 ms.
const SAMPLER = `(() => {
  window.__motion = [];
  setInterval(() => {
    const anims = document.getAnimations().filter((a) => a.playState === "running" && (a.effect?.getTiming().duration ?? 0) >= 1).map((a) => (a.animationName || a.transitionProperty || a.constructor.name));
    const named = [...document.querySelectorAll("*")].filter((e) => { const c = getComputedStyle(e); return c.animationName !== "none" && parseFloat(c.animationDuration) > 0; }).length;
    const card = [...document.querySelectorAll("*")].filter((e) => e.children.length === 0 && /Run timeline|steps? done|Working on it|Specifying|Building|Checking|Queued/i.test(e.textContent ?? "")).map((e) => e.textContent.trim()).join(" | ");
    window.__motion.push({ anims, named, card });
  }, 40);
})();`;

// ---------------------------------------------------------------------------------------------------- the drive
async function drive(e, { dark = false, zoom = false, reduce = false, axe = null }) {
  const ctx = await e.browser.newContext({ viewport: { width: 360, height: 640 }, colorScheme: dark ? "dark" : "light", reducedMotion: reduce ? "reduce" : "no-preference" });
  const page = await ctx.newPage();
  if (zoom) await page.addInitScript(SCALER);
  await page.addInitScript(SAMPLER);
  const snaps = [];
  const snap = async (label) => {
    await page.waitForTimeout(450);
    const s = { label, ...(await page.evaluate(collectFn)) };
    if (zoom) s.reach = await page.evaluate(reachFn);
    if (axe) { await page.addScriptTag({ path: axe }); s.axe = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } })).violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }))); }
    snaps.push(s);
  };
  await page.goto(e.url);
  const bubbles = page.locator('[data-testid="chat-bubble-assistant"]');
  await bubbles.first().waitFor({ timeout: 30000 });
  await snap("first card");
  await page.getByRole("textbox", { name: "Message" }).fill(IDEA);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  let measured = 1;
  for (let step = 0; step < 14; step++) {
    await page.waitForTimeout(500);
    const count = await bubbles.count();
    if (count > measured) { for (let i = measured; i < count; i++) await snap(`card ${i + 1}`); measured = count; }
    const last = bubbles.nth(count - 1);
    const text = await last.innerText();
    if (/Start over/.test(text) && !(await page.getByText("Working on it").count()) && /^Pretend run finished|Paused|Partly|skip this one/im.test(text)) break;
    let tapped = false;
    for (const n of ["Run it now", "That's right", "Looks right", "Yes", "Skip"]) {
      const b = last.getByRole("button", { name: n, exact: true });
      if (await b.count()) { await b.first().click(); tapped = true; break; }
    }
    if (!tapped) { const any = last.getByRole("button"); if (await any.count()) await any.first().click(); }
  }
  await page.waitForTimeout(3500);
  await snap("settled result");
  const motion = await page.evaluate(() => window.__motion);
  // UX-R13: the result headline is now "Pretend run finished. No app was built."
  const reached = (await page.getByText("Pretend run finished").count()) > 0;
  await ctx.close();
  return { snaps, motion, reached };
}
const cache = new Map();
const run = (e, opts) => { const k = JSON.stringify(opts); if (!cache.has(k)) cache.set(k, drive(e, opts)); return cache.get(k); };
const reachNote = (r) => (r.reached ? "" : " (WARNING: the run never reached the result card, so later screens were not measured)");

// ---------------------------------------------------------------------------------------------------- FDT-14
test("FDT-14 at 360x640 every tappable control is at least 44x44 (HIG) and 24x24 (WCAG 2.2) and its visible word equals its accessible name", { timeout: 480000 }, async (t) => {
  const e = await env(t); if (!e) return;
  const r = await run(e, {});
  const fails = []; let smallest = null; let n = 0;
  for (const s of r.snaps) for (const c of s.controls) {
    if (c.disabled) continue; n++;
    const label = `${s.label}: ${c.role} "${c.name || "(no name)"}" ${Math.round(c.w)}x${Math.round(c.h)}`;
    if (!smallest || Math.min(c.w, c.h) < Math.min(smallest.w, smallest.h)) smallest = { ...c, label };
    if (c.w < 24 || c.h < 24) fails.push(`FDT-14 WCAG 2.5.8 (24): ${label}`);
    else if (c.w < 44 || c.h < 44) fails.push(`FDT-14 HIG (44): ${label}`);
    if (!c.name) fails.push(`FDT-14: ${s.label}: a ${c.role} has no accessible name`);
    else if (!c.field && c.word !== c.name) fails.push(`FDT-14: ${s.label}: ${c.role} visible word ${JSON.stringify(c.word)} differs from its accessible name ${JSON.stringify(c.name)}`);
  }
  console.log(`FDT-14 measured ${n} control sightings on ${r.snaps.length} screens; smallest: ${smallest?.label}${reachNote(r)}`);
  assert.ok(n > 0, "found at least one tappable control");
  assert.deepEqual([...new Set(fails)], [], "FDT-14 controls at 360x640");
});

// ---------------------------------------------------------------------------------------------------- FDT-15
test("FDT-15 no Easy view switch, body text is not elder-scaled, and the base kit has no elder-oriented words", { timeout: 480000 }, async (t) => {
  const e = await env(t); if (!e) return;
  const r = await run(e, {});
  const fails = [];
  for (const s of r.snaps) {
    if (s.switches.length) fails.push(`FDT-15: ${s.label}: switch control(s) on screen: ${s.switches.join(", ")}`);
    if (s.easyWords.length) fails.push(`FDT-15: ${s.label}: elder or Easy view wording on screen: ${[...new Set(s.easyWords)].join(", ")}`);
  }
  // Base text size: the size most text is set in (by characters) is the platform body size, 17 or less; no text above the title3 size (20).
  const tally = {}; for (const s of r.snaps) for (const [k, v] of Object.entries(s.sizes)) tally[k] = (tally[k] ?? 0) + v;
  const modal = Number(Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0]);
  const biggest = Math.max(...Object.keys(tally).map(Number));
  console.log(`FDT-15 measured: most-used text size ${modal}px, largest ${biggest}px, root ${r.snaps[0]?.rootFont}px, sizes by characters ${JSON.stringify(tally)}`);
  if (!(modal <= 17)) fails.push(`FDT-15: base text is ${modal}px (platform body is 17 or less)`);
  if (biggest > 22) fails.push(`FDT-15: some text is ${biggest}px (a base kit title is at most 22)`);
  if (r.snaps[0]?.rootFont !== 16) fails.push(`FDT-15: the page root font is ${r.snaps[0]?.rootFont}px, not the browser default 16`);
  // The base kit (vendored Building Blocks native layer, no tests or stories) carries no elder words. Easy view is a named opt-in preset, not an elder word.
  const kit = join(app, "node_modules/@holroyd/building-blocks/src/native");
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? (/^(__tests__|stories)$/.test(f.name) ? [] : walk(join(d, f.name))) : /\.(ts|tsx)$/.test(f.name) ? [join(d, f.name)] : []));
  const words = /\b(elder\w*|grandparent\w*|grandma|grandpa|senior citizens?|older adults?)\b/i;
  for (const f of walk(kit)) readFileSync(f, "utf8").split("\n").forEach((ln, i) => { if (words.test(ln)) fails.push(`FDT-15: base kit ${f.slice(kit.length + 1)}:${i + 1} has an elder-oriented word: ${ln.trim().slice(0, 80)}`); });
  assert.deepEqual(fails, [], "FDT-15 no preset");
});

// ---------------------------------------------------------------------------------------------------- FDT-16
for (const dark of [false, true]) {
  test(`FDT-16 ${dark ? "dark" : "light"}: every text node is at least 4.5 to 1 on its background on every screen, and every status mark has a word`, { timeout: 480000 }, async (t) => {
    const e = await env(t); if (!e) return;
    const r = await run(e, { dark });
    const fails = []; let lowest = null; let n = 0;
    for (const s of r.snaps) {
      for (const p of s.pairs) {
        n++; const row = { ...p, screen: s.label };
        if (!lowest || p.ratio < lowest.ratio) lowest = row;
        if (p.ratio < 4.5) fails.push(`FDT-16 ${dark ? "dark" : "light"}: ${s.label}: "${p.text}" ${p.fg} on ${p.bg} is ${p.ratio.toFixed(2)}:1 (${p.size}px)${p.image ? " [over a background image, colors approximate]" : ""}`);
      }
      for (const m of s.marks) if (!m.word) fails.push(`FDT-16: ${s.label}: status mark "${m.mark}" has no word beside it`);
    }
    console.log(`FDT-16 ${dark ? "dark" : "light"} measured ${n} text nodes on ${r.snaps.length} screens; lowest pair: "${lowest?.text}" ${lowest?.fg} on ${lowest?.bg} = ${lowest?.ratio.toFixed(2)}:1 on ${lowest?.screen}${reachNote(r)}. Marks seen: ${r.snaps.reduce((a, s) => a + s.marks.length, 0)}. Disabled controls are exempt (WCAG 1.4.3).`);
    assert.ok(n > 0, "found text");
    assert.deepEqual([...new Set(fails)], [], `FDT-16 contrast, ${dark ? "dark" : "light"}`);
  });
}

// ---------------------------------------------------------------------------------------------------- FDT-17
test("FDT-17 at 200 percent text (text-only resize) nothing is clipped, no horizontal scroll at 360 wide, every control is reachable by scrolling", { timeout: 480000 }, async (t) => {
  const e = await env(t); if (!e) return;
  const r = await run(e, { zoom: true });
  const fails = [];
  const big = r.snaps[0]?.sizes ?? {};
  console.log(`FDT-17 method: text-only 200 percent (inline font-size and line-height doubled on every text element, viewport stays 360 wide); ${r.snaps.length} screens; first-screen sizes by characters ${JSON.stringify(big)}${reachNote(r)}`);
  if (!Object.keys(big).some((k) => Number(k) >= 28)) fails.push("FDT-17: the scaler did not take effect (no text at 28px or more on the first screen), so this run proves nothing");
  for (const s of r.snaps) {
    if (s.docW > s.clientW) fails.push(`FDT-17: ${s.label}: horizontal scroll, page is ${s.docW} wide in ${s.clientW}`);
    for (const c of s.clipped) fails.push(`FDT-17: ${s.label}: clipped text ${c}`);
    for (const x of s.reach) fails.push(`FDT-17: ${s.label}: control not reachable: ${x}`);
  }
  assert.deepEqual([...new Set(fails)], [], "FDT-17 at 200 percent text");
});

// ---------------------------------------------------------------------------------------------------- FDT-18
test("FDT-18 axe reports 0 violations at levels A and AA on every screen", { timeout: 480000 }, async (t) => {
  const axe = resolveFrom("axe-core", "axe.min.js");
  if (!axe) {
    const why = "axe-core is not installed (not in apps/front-door, /opt/node-tools or the repo root); adding it as a devDependency of apps/front-door needs the architect lane (QA-R1)";
    console.error(`\n!!! FDT-18 NOT RUN: ${why} !!!\n`);
    if (IS_CI) assert.fail(`CI=true and FDT-18 cannot run: ${why}`);
    return skip(t, `FDT-18 NOT RUN, ${why}`);
  }
  const e = await env(t); if (!e) return;
  const r = await run(e, { axe });
  const fails = [];
  // KNOWN LIMIT allow-list: ONE rule + ONE selector, not ours. Building Blocks SimpleForm renders a submit button whose visible
  // word is "Sent" but whose accessible name is "Save" (label-content-name-mismatch). Owner: the Building Blocks thread (reported
  // there). Remove this entry and FDT-18 goes red again on exactly this node. Every other rule and every other node stays strict.
  const KNOWN = [{ rule: "label-content-name-mismatch", node: 'button[aria-label="Save"]', owner: "Building Blocks SimpleForm (reported to that thread)" }];
  const known = [];
  for (const s of r.snaps) for (const v of s.axe ?? []) {
    const bad = v.nodes.filter((n) => !KNOWN.some((k) => k.rule === v.id && k.node === n));
    const allowed = v.nodes.filter((n) => KNOWN.some((k) => k.rule === v.id && k.node === n));
    for (const n of allowed) known.push(`${s.label}: ${v.id} (${v.impact}) at ${n}`);
    if (bad.length || !allowed.length) fails.push(`FDT-18: ${s.label}: ${v.id} (${v.impact}) at ${(bad.length ? bad : v.nodes).join("; ")}`);
  }
  for (const k of [...new Set(known)]) console.error(`!!! FDT-18 KNOWN LIMIT: ${k}; owner: ${KNOWN[0].owner}. Not fixed here; remove the KNOWN entry to turn this red !!!`);
  console.log(`FDT-18 axe ran on ${r.snaps.length} screens${reachNote(r)}; ${new Set(known).size} known-limit sighting(s)`);
  assert.deepEqual([...new Set(fails)], [], "FDT-18 axe A and AA");
});

// ---------------------------------------------------------------------------------------------------- FDT-19
// Strips comments, then flags colors and text styles written in app source instead of taken from the Building Blocks tokens.
export function scanSource(name, src) {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/(^|[^:])\/\/.*$/gm, "$1");
  const hits = [];
  code.split("\n").forEach((ln, i) => {
    const at = `${name}:${i + 1}`;
    if (/#[0-9a-fA-F]{3,8}\b/.test(ln)) hits.push(`${at} hex color: ${ln.trim().slice(0, 70)}`);
    if (/\b(rgba?|hsla?|hwb|oklch|lab)\(/.test(ln)) hits.push(`${at} color function: ${ln.trim().slice(0, 70)}`);
    if (/\b(color|backgroundColor|borderColor|tintColor|shadowColor|borderBottomColor|borderTopColor)\s*:\s*['"`]/.test(ln)) hits.push(`${at} literal color value: ${ln.trim().slice(0, 70)}`);
    if (/\b(fontSize|lineHeight|fontFamily|fontWeight|letterSpacing)\s*:/.test(ln)) hits.push(`${at} text style outside the named scale: ${ln.trim().slice(0, 70)}`);
    if (/import\s*\{[^}]*\bText(Input)?\b[^}]*\}\s*from\s*['"]react-native['"]/.test(ln)) hits.push(`${at} raw react-native Text instead of Txt: ${ln.trim().slice(0, 70)}`);
  });
  return hits;
}
test("FDT-19 the app source has 0 hard-coded colors or font sizes and 0 text styles outside the Building Blocks tokens", () => {
  // The scanner must catch each kind (a scanner that finds nothing proves nothing).
  const bad = scanSource("probe", "const a = { color: '#fff', backgroundColor: 'rgb(1,2,3)', fontSize: 14, lineHeight: 20 };\nimport { Text } from 'react-native';\n// color: '#000' is a comment\n");
  assert.equal(bad.length, 5, `the scanner flags hex, rgb, literal color, fontSize, lineHeight and raw Text; got ${JSON.stringify(bad)}`);
  const srcDir = join(app, "src");
  const files = readdirSync(srcDir).filter((f) => /\.(ts|tsx)$/.test(f));
  assert.ok(files.length >= 5, `scanned the app source (${files.length} files)`);
  const fails = files.flatMap((f) => scanSource(`apps/front-door/src/${f}`, readFileSync(join(srcDir, f), "utf8")));
  console.log(`FDT-19 scanned ${files.length} files in apps/front-door/src`);
  assert.deepEqual(fails, [], "FDT-19 hard-coded colors or text styles");
});

// ---------------------------------------------------------------------------------------------------- FDT-20
test("FDT-20 with prefers-reduced-motion on, no animation runs while the timeline updates and the stage change still shows", { timeout: 480000 }, async (t) => {
  const e = await env(t); if (!e) return;
  // Sensor check: the sampler must see a real CSS animation and a Web Animations API animation, or a 0 below proves nothing.
  const probe = await e.browser.newPage();
  await probe.setContent('<style>@keyframes k{to{opacity:.5}} #a{animation:k 2s infinite}</style><div id="a">x</div><div id="b">y</div>');
  await probe.evaluate(() => document.getElementById("b").animate([{ opacity: 1 }, { opacity: 0.5 }], { duration: 2000, iterations: 5 }));
  await probe.evaluate(SAMPLER);
  await probe.waitForTimeout(250);
  const sensed = await probe.evaluate(() => window.__motion.at(-1));
  await probe.close();
  assert.ok(sensed.named >= 1 && sensed.anims.length >= 1, `the animation sampler is blind (sampled ${JSON.stringify(sensed)})`);
  const reduced = await run(e, { reduce: true });
  const control = await run(e, { reduce: false });
  const count = (m) => m.reduce((a, x) => a + x.anims.length + x.named, 0);
  const names = (m) => [...new Set(m.flatMap((x) => x.anims))];
  console.log(`FDT-20 control (motion allowed): ${count(control.motion)} animation samples ${JSON.stringify(names(control.motion))}; reduced: ${count(reduced.motion)} samples ${JSON.stringify(names(reduced.motion))}. If the control is 0 the sampler saw no animation at all${reachNote(reduced)}.`);
  const fails = [];
  const running = reduced.motion.filter((x) => x.anims.length || x.named);
  if (running.length) fails.push(`FDT-20: ${running.length} of ${reduced.motion.length} samples had a running animation with reduced motion on: ${JSON.stringify([...new Set(running.flatMap((x) => (x.anims.length ? x.anims : ["css animation-name"])))])}`);
  const stages = new Set(reduced.motion.map((x) => x.card).filter(Boolean));
  if (stages.size < 2) fails.push(`FDT-20: the stage change does not show: saw ${stages.size} distinct timeline text(s) ${JSON.stringify([...stages])}`);
  if (!reduced.reached) fails.push("FDT-20: the run never reached the result with reduced motion on");
  assert.deepEqual(fails, [], "FDT-20 reduced motion");
});
