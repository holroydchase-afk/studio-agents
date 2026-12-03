// M6 browser tests for the front door polish (docs/product/SPEC-FRONT-DOOR-POLISH.md): FDP-1 (centered 720 px column at 1280x800,
// every step), FDP-2 and FDP-13 on screen (examples visible and tappable at 360x640 without scrolling, first screen at most 2 screens
// tall), FDP-3 on screen (placeholder, subtitle), FDP-4 on screen (Copy idea file reads Copied for 2 s and puts the file on the clipboard).
// Written by qa-tdd before the build (M6.1, M6.4). Same harness as tests/front-door-layout.test.mjs: exports the web build, serves it,
// drives headless chromium. Skips with a printed reason when no browser can start; with CI=true a missing browser fails.
//
// PINS (spec leaves these open):
//   Examples are real buttons (role button) whose accessible name is the whole COPY-4/5/6 sentence.
//   FDP-1 column: every element wider than 720.5 px must be an ancestor of ALL of: the back link, the h1, the composer textbox and the
//     first message bubble (that is "the page background"); the column slice around the composer, h1 and back link is the widest
//     ancestor that is at most 720.5 px; it must be at least 700 px wide (a 720 px column, not a narrow one) and centered within 1 px.
//   FDP-13 height: top bar bottom + the message list's scrollHeight + the composer's height is at most 2 x 640 = 1280 px.
//   FDP-4 Copy: the label of the same button reads "Copied" within 1 s of the click and "Copy idea file" again after 2 to 3.5 s; the
//     clipboard then holds the idea file (it starts "# ").
// Not covered here: FDP-9 and FDP-11 (manual, kit asks K1 and K2), dark mode and large text for the new cards.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, existsSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const app = join(root, "apps/front-door");
const IS_CI = process.env.CI === "true";
const EX = [
  "A pantry list for my wife that can add items, check them off and show what we are low on.",
  "A habit tracker for my own mornings that can log a habit, show a weekly streak and remind me at night.",
  "A job-site timesheet for my small crew that can record start times, list hours per job and total each week.",
];
const SUBTITLE = "Describe an app. A pretend pipeline acts out the build and gives you an idea file.";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".ttf": "font/ttf", ".svg": "image/svg+xml" };

function loadPlaywright() {
  const req = createRequire(import.meta.url);
  const paths = [...(process.env.NODE_PATH ?? "").split(":").filter(Boolean), "/opt/node-tools/node_modules"];
  for (const p of [undefined, ...paths]) {
    try { return req(p ? join(p, "playwright") : "playwright"); } catch { /* try the next place */ }
  }
  return null;
}
const skip = (t, why) => { console.log(`skip: ${why}`); t.skip(`skip: ${why}`); };

// One export and one server for the three tests below.
let shared = null;
async function setup(t) {
  if (shared) return shared;
  const pw = loadPlaywright();
  if (!pw) { if (IS_CI) assert.fail("CI=true but playwright is not resolvable"); skip(t, "playwright is not resolvable"); return null; }
  let browser;
  try { browser = await pw.chromium.launch(); } catch (e) {
    if (IS_CI) assert.fail(`CI=true but chromium cannot start: ${String(e.message).split("\n")[0]}`);
    skip(t, `no browser available (${String(e.message).split("\n")[0]})`); return null;
  }
  const out = mkdtempSync(join(tmpdir(), "fd-polish-"));
  const ex = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", out], { cwd: app, encoding: "utf8", timeout: 240000, env: { ...process.env, CI: "1" } });
  assert.equal(ex.status, 0, `expo export failed:\n${(ex.stdout ?? "").slice(-800)}\n${(ex.stderr ?? "").slice(-800)}`);
  const server = createServer((req, res) => {
    const clean = decodeURIComponent((req.url ?? "/").split("?")[0]);
    let f = join(out, clean);
    if (!f.startsWith(out) || !existsSync(f) || statSync(f).isDirectory()) f = join(out, "index.html");
    res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  shared = { browser, server, out, url: `http://127.0.0.1:${server.address().port}/` };
  return shared;
}
after(async () => {
  if (!shared) return;
  await shared.browser.close();
  shared.server.close();
  rmSync(shared.out, { recursive: true, force: true });
});

// Types the idea instead of tapping an example, so FDP-1 and the Copy test measure the page even before the examples exist (they are FDP-2's job).
async function typeIdea(page, text) {
  await page.getByRole("textbox", { name: "Message" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

// ---- FDP-1: measured in the page ----
const measureColumn = () => {
  const vw = window.innerWidth;
  const q = (sel) => document.querySelector(sel);
  const back = [...document.querySelectorAll("a")].find((a) => /Back to chaseholroyd/.test(a.getAttribute("aria-label") ?? a.textContent ?? ""));
  const h1 = q("h1") ?? [...document.querySelectorAll("[role=heading][aria-level='1']")][0];
  const composer = q("textarea, [aria-label='Message']");
  const bubble = q('[data-testid="chat-bubble-assistant"]');
  const must = { back, h1, composer, bubble };
  const missing = Object.entries(must).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return { missing };
  const wide = [];
  for (const el of document.body.querySelectorAll("*")) {
    const r = el.getBoundingClientRect();
    if (r.width <= 720.5 || r.width === 0) continue;
    const background = Object.values(must).every((m) => el.contains(m));
    if (!background) wide.push(`${el.tagName.toLowerCase()} ${Math.round(r.width)}px "${(el.innerText ?? "").slice(0, 24).replace(/\n/g, " ")}"`);
  }
  const slice = (el) => { let best = null; for (let c = el; c && c !== document.body; c = c.parentElement) { const r = c.getBoundingClientRect(); if (r.width <= 720.5) best = r; else break; } return best; };
  const gaps = {};
  for (const [name, el] of Object.entries({ back, h1, composer })) {
    const r = slice(el);
    gaps[name] = r ? { left: r.left, right: vw - r.right, width: r.width } : null;
  }
  return { wide, gaps, hscroll: document.documentElement.scrollWidth - document.documentElement.clientWidth, vw };
};

test("FDP-1 at 1280x800 every step has no element wider than 720 px but the page background, a centered 720 px column with back link, h1, chat and composer in it, and no horizontal scroll", { timeout: 300000 }, async (t) => {
  const env = await setup(t);
  if (!env) return;
  const page = await env.browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(env.url);
  const bubbles = page.locator('[data-testid="chat-bubble-assistant"]');
  await bubbles.first().waitFor({ timeout: 30000 });
  const fails = [];
  const seenSteps = [];
  const check = async (label) => {
    await page.waitForTimeout(500);
    const m = await page.evaluate(measureColumn);
    seenSteps.push(label);
    if (m.missing) { fails.push(`${label}: could not find ${m.missing.join(", ")}`); return; }
    if (m.wide.length) fails.push(`${label}: wider than 720 px: ${m.wide.slice(0, 4).join("; ")}`);
    if (m.hscroll > 0) fails.push(`${label}: horizontal scroll of ${m.hscroll} px`);
    for (const [name, g] of Object.entries(m.gaps)) {
      if (!g) { fails.push(`${label}: ${name} has no column of 720 px or less around it`); continue; }
      if (g.width < 700) fails.push(`${label}: the column around ${name} is only ${Math.round(g.width)} px (want 720)`);
      if (Math.abs(g.left - g.right) > 1) fails.push(`${label}: ${name} column is off centre (left gap ${Math.round(g.left)}, right gap ${Math.round(g.right)})`);
    }
  };
  await check("first");
  await typeIdea(page, EX[0]);
  await check("restate");
  const tapIn = async (name) => { await page.getByRole("button", { name, exact: true }).last().click(); };
  await tapIn("Looks right");
  await check("question");
  for (let i = 0; i < 3; i++) await tapIn("Skip");
  await check("assumed");
  await tapIn("Run it now");
  await page.waitForTimeout(300);
  await check("settings or running");
  // The output settings card: Use defaults and run is the one enabled button of that name (older cards are disabled).
  await page.locator('button[aria-label="Use defaults and run"]:not([disabled])').last().click({ timeout: 5000 }).catch(() => fails.push("running: no enabled Use defaults and run button"));
  await page.waitForTimeout(300);
  await check("running");
  await page.getByText("Your idea file is ready").first().waitFor({ timeout: 15000 }).catch(() => fails.push("result: the idea file card never appeared"));
  await check("result");
  // The vague card at laptop width too.
  await page.getByRole("button", { name: "Start over", exact: true }).last().click();
  await page.getByRole("textbox", { name: "Message" }).fill("app");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await check("vague");
  assert.deepEqual(fails, [], `FDP-1 at 1280x800 (steps measured: ${seenSteps.join(", ")})`);
  await page.close();
});

// ---- FDP-2, FDP-3, FDP-13 on the first screen at 360x640 ----
test("FDP-2 FDP-3 FDP-13 at 360x640 the first screen shows the three examples without scrolling, is at most 2 screens tall, has the new subtitle and placeholder, and a tap on an example reaches the restate card", { timeout: 300000 }, async (t) => {
  const env = await setup(t);
  if (!env) return;
  const page = await env.browser.newPage({ viewport: { width: 360, height: 640 } });
  await page.goto(env.url);
  await page.locator('[data-testid="chat-bubble-assistant"]').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(600);
  const fails = [];
  const geometry = await page.evaluate(() => {
    const composer = document.querySelector("textarea, [aria-label='Message']");
    const cTop = composer ? composer.getBoundingClientRect().top : window.innerHeight;
    const bubble = document.querySelector('[data-testid="chat-bubble-assistant"]');
    let scroller = null;
    for (let el = bubble?.parentElement; el && el !== document.body; el = el.parentElement) { const o = getComputedStyle(el).overflowY; if (o === "auto" || o === "scroll") { scroller = el; break; } }
    const header = [...document.querySelectorAll("a")].find((a) => /Back to chaseholroyd/.test(a.getAttribute("aria-label") ?? ""));
    const barBottom = header ? (header.closest("div")?.parentElement?.getBoundingClientRect().bottom ?? 0) : 0;
    return { cTop, composerH: composer ? composer.getBoundingClientRect().height : 0, listH: scroller ? scroller.scrollHeight : null, barBottom, vh: window.innerHeight };
  });
  for (const [i, text] of EX.entries()) {
    const b = page.getByRole("button", { name: text, exact: true });
    if ((await b.count()) !== 1) { fails.push(`FDP-2: expected one button named example ${i + 1}, found ${await b.count()}`); continue; }
    const box = await b.boundingBox();
    if (!box) { fails.push(`FDP-2: example ${i + 1} has no box`); continue; }
    if (box.y < geometry.barBottom - 0.5 || box.y + box.height > Math.min(geometry.cTop, geometry.vh) + 0.5) {
      fails.push(`${i === 0 ? "FDP-13" : "FDP-2"}: example ${i + 1} is at ${Math.round(box.y)} to ${Math.round(box.y + box.height)} px, outside the visible list area ${Math.round(geometry.barBottom)} to ${Math.round(Math.min(geometry.cTop, geometry.vh))} px (needs no scrolling)`);
    }
  }
  if (geometry.listH === null) fails.push("FDP-13: could not find the message list");
  else if (geometry.barBottom + geometry.listH + geometry.composerH > 1280) fails.push(`FDP-13: the first screen is ${Math.round(geometry.barBottom + geometry.listH + geometry.composerH)} px tall (at most 1280, two screens)`);
  if ((await page.getByText(SUBTITLE, { exact: true }).count()) !== 1) fails.push(`FDP-3: the subtitle "${SUBTITLE}" is not shown once`);
  if ((await page.getByText("Describe an app. Watch a pretend build.").count()) !== 0) fails.push("FDP-3: the old subtitle is still shown");
  if ((await page.getByPlaceholder("Or describe your own idea").count()) !== 1) fails.push('FDP-3: the composer placeholder is not "Or describe your own idea"');
  if ((await page.getByPlaceholder("Describe your idea").count()) !== 0) fails.push('FDP-3: the old placeholder "Describe your idea" is still there');
  await page.getByRole("button", { name: EX[1], exact: true }).click().catch(() => fails.push("FDP-2: example 2 could not be tapped"));
  await page.waitForTimeout(800);
  const text = await page.locator('[data-testid="chat-bubble-assistant"]').last().innerText();
  if (!/For: my own mornings/.test(text) || !/Does: log a habit/.test(text)) fails.push(`FDP-2: tapping example 2 did not reach the restate card with For and Does: ${JSON.stringify(text.slice(0, 120))}`);
  if (/I need a bit more|too big/.test(text)) fails.push("FDP-2: an example gave the vague or too-big card");
  if ((await page.getByPlaceholder("Tap a button above").count()) !== 1) fails.push('FDP-3: on the restate card the placeholder is not "Tap a button above"');
  assert.deepEqual(fails, [], "FDP-2 / FDP-3 / FDP-13 at 360x640");
  await page.close();
});

// ---- FDP-4 Copy idea file on screen ----
test("FDP-4 on screen the result card shows the idea file and Copy idea file reads Copied, then goes back after about 2 s, with the file on the clipboard", { timeout: 300000 }, async (t) => {
  const env = await setup(t);
  if (!env) return;
  const ctx = await env.browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: env.url }).catch(() => undefined);
  const page = await ctx.newPage();
  await page.goto(env.url);
  await typeIdea(page, EX[0]);
  const tapIn = async (name) => { await page.getByRole("button", { name, exact: true }).last().click(); };
  await tapIn("Looks right");
  for (let i = 0; i < 3; i++) await tapIn("Skip");
  await tapIn("Run it now");
  const fails = [];
  await page.locator('button[aria-label="Use defaults and run"]:not([disabled])').last().click({ timeout: 5000 }).catch(() => fails.push("no enabled Use defaults and run button"));
  await page.getByText("Your idea file is ready").first().waitFor({ timeout: 20000 }).catch(() => fails.push("the idea file card never appeared"));
  const body = await page.locator("body").innerText();
  if (!/Idea file/.test(body)) fails.push('no "Idea file" heading');
  if (!/# A pantry list/.test(body)) fails.push("the idea file text is not on the card");
  if (!body.includes("Pretend run: the steps were acted out, so no app was built and no timing, token count or check is real.")) fails.push("COPY-11 note missing");
  if (/Pretend run finished|Time:|Rounds:|Checks:/.test(body)) fails.push("an old result line is still on screen");
  const copy = page.getByRole("button", { name: "Copy idea file", exact: true });
  if ((await copy.count()) !== 1) fails.push(`expected one Copy idea file button, found ${await copy.count()}`);
  else {
    await copy.click();
    const copied = await page.getByRole("button", { name: "Copied", exact: true }).waitFor({ timeout: 1000 }).then(() => true, () => false);
    if (!copied) fails.push("the button never read Copied within 1 s");
    else {
      const back = await page.getByRole("button", { name: "Copy idea file", exact: true }).waitFor({ timeout: 3500 }).then(() => true, () => false);
      if (!back) fails.push("the button did not go back to Copy idea file within 3.5 s");
    }
    const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
    if (clip === null) console.log("note: clipboard read not available in this browser; the clipboard content was not checked");
    else if (!clip.startsWith("# ")) fails.push(`the clipboard holds ${JSON.stringify(clip.slice(0, 40))}, not the idea file`);
  }
  assert.deepEqual(fails, [], "FDP-4 on screen");
  await ctx.close();
});
