// K1 (Building Blocks PR 116, scroll-follow fix) browser test for the front door, written by qa-tdd before the pin bump.
// At 360x640 the message list must follow the newest card: after tapping the first example, the newest card sits at the top of the
// list (0 to 40 px below the list top, visible, not below the fold), and after the result the Copy idea file button is in the viewport.
// Same harness as tests/front-door-polish-layout.test.mjs: exports the web build, serves it, drives headless chromium. Skips with a
// printed reason when no browser can start; with CI=true a missing browser fails.
//
// PINS: "the list" is the nearest scrolling ancestor (overflow-y auto or scroll) of the first assistant bubble. "The newest card" is the
//   last [data-testid=chat-bubble-assistant]. Measured 3 s after the tap (and 3 s after the result card appears).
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
const EX0 = "A pantry list for my wife that can add items, check them off and show what we are low on.";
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
  const out = mkdtempSync(join(tmpdir(), "fd-scroll-"));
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

// Geometry of the newest card against the scrolling list and the viewport.
const measure = () => {
  const bubbles = [...document.querySelectorAll('[data-testid="chat-bubble-assistant"]')];
  const newest = bubbles[bubbles.length - 1];
  if (!newest) return { missing: "no assistant card" };
  let scroller = null;
  for (let el = bubbles[0].parentElement; el && el !== document.body; el = el.parentElement) {
    const o = getComputedStyle(el).overflowY;
    if (o === "auto" || o === "scroll") { scroller = el; break; }
  }
  if (!scroller) return { missing: "no scrolling list" };
  const l = scroller.getBoundingClientRect();
  const c = newest.getBoundingClientRect();
  return { offset: c.top - l.top, listTop: l.top, cardTop: c.top, vh: window.innerHeight };
};

test("K1 at 360x640 tapping the first example brings the newest card to within 0 to 40 px of the list top, and the result shows Copy idea file inside the viewport", { timeout: 300000 }, async (t) => {
  const env = await setup(t);
  if (!env) return;
  const page = await env.browser.newPage({ viewport: { width: 360, height: 640 } });
  await page.goto(env.url);
  await page.locator('[data-testid="chat-bubble-assistant"]').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(600);
  const fails = [];
  await page.getByRole("button", { name: EX0, exact: true }).click();
  await page.waitForTimeout(3000);
  const m1 = await page.evaluate(measure);
  if (m1.missing) fails.push(`after the example tap: ${m1.missing}`);
  else if (m1.offset < 0 || m1.offset > 40) fails.push(`after the example tap: the newest card top is ${Math.round(m1.offset)} px from the list top (want 0 to 40); card top ${Math.round(m1.cardTop)} px, viewport ${m1.vh} px`);

  const tapIn = async (name) => { await page.getByRole("button", { name, exact: true }).last().click(); };
  await tapIn("Looks right");
  for (let i = 0; i < 3; i++) await tapIn("Skip");
  await tapIn("Run it now");
  await page.locator('button[aria-label="Use defaults and run"]:not([disabled])').last().click({ timeout: 5000 }).catch(() => fails.push("no enabled Use defaults and run button"));
  await page.getByText("Your idea file is ready").first().waitFor({ timeout: 20000 }).catch(() => fails.push("the idea file card never appeared"));
  await page.waitForTimeout(3000);
  const m2 = await page.evaluate(measure);
  if (m2.missing) fails.push(`after the result: ${m2.missing}`);
  else if (m2.offset < 0 || m2.offset > 40) fails.push(`after the result: the newest card top is ${Math.round(m2.offset)} px from the list top (want 0 to 40)`);
  const box = await page.getByRole("button", { name: "Copy idea file", exact: true }).last().boundingBox();
  if (!box) fails.push("after the result: Copy idea file has no box");
  else if (box.y < 0 || box.y + box.height > 640) fails.push(`after the result: Copy idea file is at ${Math.round(box.y)} to ${Math.round(box.y + box.height)} px, outside the 640 px viewport`);
  assert.deepEqual(fails, [], "K1 scroll-follow at 360x640");
  await page.close();
});
