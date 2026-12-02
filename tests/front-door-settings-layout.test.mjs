// FDX-19 (docs/product/SPEC-FRONT-DOOR-SETTINGS.md 7, FDT-10): at 360 by 640 with default text each settings card is at most
// 480 px tall. Written by qa-tdd before the build (M5.2): red until the settings cards exist (the test insists on seeing 3).
// Same harness as tests/front-door-layout.test.mjs: exports the web build, serves it, drives it in headless chromium.
// Skips with a printed reason when no browser can start (never a silent pass); with CI=true a missing browser fails.
// Not covered here: the direction-check card of FDX-14..17 (M5.6, needs the fake two-phase driver), and large text or dark mode.
import { test } from "node:test";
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
const IDEA = "A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap.";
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

test("FDX-19 at 360x640 each settings card (Output, Stack, Hosting) is at most 480 px tall and the page shows all 3", { timeout: 300000 }, async (t) => {
  const pw = loadPlaywright();
  if (!pw) { if (IS_CI) assert.fail("CI=true but playwright is not resolvable"); return skip(t, "playwright is not resolvable"); }
  let browser;
  try { browser = await pw.chromium.launch(); } catch (e) {
    if (IS_CI) assert.fail(`CI=true but chromium cannot start: ${String(e.message).split("\n")[0]}`);
    return skip(t, `no browser available (${String(e.message).split("\n")[0]})`);
  }
  const out = mkdtempSync(join(tmpdir(), "fd-settings-layout-"));
  let server;
  try {
    const ex = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", out], { cwd: app, encoding: "utf8", timeout: 240000, env: { ...process.env, CI: "1" } });
    assert.equal(ex.status, 0, `expo export failed:\n${(ex.stdout ?? "").slice(-800)}\n${(ex.stderr ?? "").slice(-800)}`);
    server = createServer((req, res) => {
      const clean = decodeURIComponent((req.url ?? "/").split("?")[0]);
      let f = join(out, clean);
      if (!f.startsWith(out) || !existsSync(f) || statSync(f).isDirectory()) f = join(out, "index.html");
      res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" });
      res.end(readFileSync(f));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.getByRole("textbox", { name: "Message" }).fill(IDEA);
    await page.getByRole("button", { name: "Send", exact: true }).click();

    const bubbles = page.locator('[data-testid="chat-bubble-assistant"]');
    const measured = [];
    for (let step = 0; step < 14 && measured.length < 3; step++) {
      await page.waitForTimeout(700);
      const last = bubbles.last();
      // FDX-UX-R3: output and stack cards end with "Use defaults and run"; the hosting card has no such button, so its one button anchors it.
      const defaults = last.getByRole("button", { name: /^(Use defaults and run|Hosted by us)$/ });
      if (await defaults.count()) {
        // The card is the direct child of the bubble that holds the Use defaults button.
        const h = await defaults.first().evaluate((el) => {
          let c = el;
          while (c.parentElement && c.parentElement.getAttribute("data-testid") !== "chat-bubble-assistant") c = c.parentElement;
          const r = c.getBoundingClientRect();
          return { height: r.height, text: c.innerText.slice(0, 60).replace(/\n/g, " ") };
        });
        measured.push(h);
        const buttons = await last.getByRole("button").allInnerTexts();
        const real = buttons.find((b) => b.trim() !== "Use defaults and run");
        await last.getByRole("button", { name: real.trim(), exact: true }).first().click();
        continue;
      }
      for (const name of ["Looks right", "Skip", "Run it now"]) {
        const b = last.getByRole("button", { name, exact: true });
        if (await b.count()) { await b.first().click(); break; }
      }
    }
    assert.equal(measured.length, 3, `expected 3 settings cards (a Use defaults and run or Hosted by us button on each), saw ${measured.length}`);
    const tall = measured.filter((m) => m.height > 480).map((m) => `${Math.round(m.height)} px: ${m.text}`);
    assert.deepEqual(tall, [], "FDX-19: a settings card is taller than 480 px at 360x640");
  } finally {
    await browser.close();
    server?.close();
    rmSync(out, { recursive: true, force: true });
  }
});
