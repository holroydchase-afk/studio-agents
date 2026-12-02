// M4.6 FDT-22 on the screen: a front door web export built with an INVALID runner.config.json shows "This runner is not set up."
// and no composer. The app has no env override for the config (it is bundled from runner.config.json at export time), so this copies
// the app (src, config, metro and expo files, not node_modules) plus tools/ into a temp tree, symlinks node_modules, writes the bad
// config there and exports that copy. The real runner.config.json is never touched. Skips with a printed reason when playwright or a
// browser is missing (CI=true makes that a failure), like tests/front-door-layout.test.mjs.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, cpSync, symlinkSync, writeFileSync, readFileSync, existsSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const app = join(root, "apps/front-door");
const IS_CI = process.env.CI === "true";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".ttf": "font/ttf", ".svg": "image/svg+xml" };
const SECRET = "sk-" + "abcdefghijklmnopqrstuvwxyz"; // a key-shaped value in the bad config; it must not reach the page
const skip = (t, why) => { console.log(`skip: ${why}`); t.skip(`skip: ${why}`); };

function playwright() {
  const req = createRequire(import.meta.url);
  for (const p of [undefined, ...(process.env.NODE_PATH ?? "").split(":").filter(Boolean), "/opt/node-tools/node_modules", join(app, "node_modules"), join(root, "node_modules")]) {
    try { return req(p ? join(p, "playwright") : "playwright"); } catch { /* next */ }
  }
  return null;
}

const cleanup = [];
after(() => { for (const f of cleanup) { try { f(); } catch { /* ignore */ } } });

async function exportCopy(badConfig) {
  const tree = mkdtempSync(join(tmpdir(), "fd-badcfg-"));
  cleanup.push(() => rmSync(tree, { recursive: true, force: true }));
  const copy = join(tree, "apps/front-door");
  mkdirSync(copy, { recursive: true });
  for (const f of ["src", "app.json", "index.js", "metro.config.js", "package.json", "tsconfig.json", "runner.config.json"]) cpSync(join(app, f), join(copy, f), { recursive: true });
  cpSync(join(root, "tools"), join(tree, "tools"), { recursive: true });
  symlinkSync(join(app, "node_modules"), join(copy, "node_modules"), "dir");
  writeFileSync(join(copy, "runner.config.json"), badConfig);
  const out = join(tree, "out");
  const ex = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", out], { cwd: copy, encoding: "utf8", timeout: 240000, env: { ...process.env, CI: "1" } });
  assert.equal(ex.status, 0, `expo export of the bad-config copy failed:\n${(ex.stdout ?? "").slice(-800)}\n${(ex.stderr ?? "").slice(-800)}`);
  assert.ok(existsSync(join(out, "index.html")));
  return out;
}

test("FDT-22 the real runner.config.json is untouched by this test and still valid", () => {
  const cfg = JSON.parse(readFileSync(join(app, "runner.config.json"), "utf8"));
  assert.deepEqual(cfg, { runner: "claude", label: "Claude", kind: "fake" });
});

test("FDT-22 a web export with an invalid runner.config.json shows 'This runner is not set up.' and no composer, and leaks nothing", { timeout: 360000 }, async (t) => {
  const pw = playwright();
  if (!pw) { if (IS_CI) assert.fail("CI=true but playwright is not resolvable"); return skip(t, "playwright is not resolvable"); }
  let browser;
  try { browser = await pw.chromium.launch(); } catch (e) {
    const why = `no browser available (${String(e.message).split("\n")[0]})`;
    if (IS_CI) assert.fail(`CI=true but chromium cannot start: ${why}`);
    return skip(t, why);
  }
  cleanup.push(() => browser.close());
  const out = await exportCopy(JSON.stringify({ runner: "gpt-9", label: "x", kind: "fake", note: SECRET }));
  const server = createServer((req, res) => {
    const clean = decodeURIComponent((req.url ?? "/").split("?")[0]);
    let f = join(out, clean);
    if (!f.startsWith(out) || !existsSync(f) || statSync(f).isDirectory()) f = join(out, "index.html");
    res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" });
    res.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  cleanup.push(() => server.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  const requests = [];
  page.on("request", (rq) => requests.push(rq.url()));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.getByText("This runner is not set up.").waitFor({ timeout: 30000 });
  assert.equal(await page.getByRole("alert").filter({ hasText: "This runner is not set up." }).count(), 1, "one alert says the runner is not set up");
  assert.equal(await page.locator("textarea, input, [contenteditable='true']").count(), 0, "no composer or input is on the screen");
  assert.equal(await page.getByPlaceholder("Describe your idea").count(), 0, "the composer placeholder is absent");
  assert.equal(await page.getByText("Describe your idea").count(), 0);
  const body = await page.locator("body").innerText();
  assert.ok(!body.includes(SECRET) && !body.includes("gpt-9"), "nothing from the bad file is shown");
  assert.deepEqual(requests.filter((u) => !u.startsWith(`http://127.0.0.1:${server.address().port}/`)), [], "no network call leaves the page");
});
