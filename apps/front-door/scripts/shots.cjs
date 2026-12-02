#!/usr/bin/env node
// Takes the front door screenshots in docs/evals/front-door-topbar/ (UX-R4): four screens, each in light and dark, at 360 by 640.
//
//   node apps/front-door/scripts/shots.cjs [--out <dir>] [--root <web export dir>]
//
// With no --root it exports the web build first (expo export, into a temp folder). It needs Playwright with a chromium; it looks
// where the layout test looks (NODE_PATH, then /opt/node-tools/node_modules). Files are written as
// <screen>-360x640-<theme>.png, for example 3-running-360x640-dark.png. The old PNGs in the folder are removed first.
//
// Dark mode: the app picks light or dark from the browser's prefers-color-scheme (Building Blocks' ThemeProvider does not read
// it itself, App.tsx passes `dark`), so each theme is its own browser context with colorScheme set. After each shot the page
// background is read back and the script stops if a dark shot is not dark or a light shot is not light.
// Mid-run frame: the page is opened with ?pace=<ms> (src/demo-pace.ts), which makes the pretend run wait on each polled state, and
// the shot is taken once a row reads Working and the timeline has not collapsed yet. Nothing else uses that flag.
'use strict';
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const { createServer } = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const appDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(appDir, '../..');
const argv = process.argv.slice(2);
const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const SETTINGS_MODE = argv.includes('--settings'); // the settings cards (docs/evals/front-door-settings/), not the top-bar screens
const outDir = path.resolve(arg('--out') ?? path.join(repoRoot, SETTINGS_MODE ? 'docs/evals/front-door-settings' : 'docs/evals/front-door-topbar'));
const PACE_MS = 1500;
// An idea with every field said, so the flow goes restate, Looks right, assumed, Run it now with no questions in between.
const IDEA = 'A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap.';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf', '.svg': 'image/svg+xml' };

function loadPlaywright() {
  const req = createRequire(__filename);
  const places = [undefined, ...(process.env.NODE_PATH ?? '').split(path.delimiter).filter(Boolean), '/opt/node-tools/node_modules'];
  for (const p of places) {
    try { return req(p ? path.join(p, 'playwright') : 'playwright'); } catch { /* try the next place */ }
  }
  throw new Error('playwright is not resolvable (set NODE_PATH to a folder that has it)');
}

function exportWeb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-shots-'));
  const r = spawnSync('npx', ['expo', 'export', '--platform', 'web', '--output-dir', dir], { cwd: appDir, encoding: 'utf8', env: { ...process.env, CI: '1' } });
  if (r.status !== 0) throw new Error(`expo export failed:\n${(r.stdout ?? '').slice(-600)}\n${(r.stderr ?? '').slice(-600)}`);
  return dir;
}

function serve(root) {
  const server = createServer((req, res) => {
    const clean = decodeURIComponent((req.url ?? '/').split('?')[0]);
    let f = path.join(root, clean);
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html');
    res.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(f));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** The brightness (0 to 255) of the page colour at the left edge of the screen, where no card reaches. */
const pageBrightness = (page) => page.evaluate(() => {
  let el = document.elementFromPoint(2, 300);
  while (el) {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(getComputedStyle(el).backgroundColor);
    if (m && (m[4] === undefined || Number(m[4]) > 0.5)) return 0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3]);
    el = el.parentElement;
  }
  return -1;
});

async function shoot(browser, base, theme) {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, colorScheme: theme });
  const page = await context.newPage();
  const written = [];
  const save = async (screen) => {
    const b = await pageBrightness(page);
    if (theme === 'dark' && !(b >= 0 && b <= 90)) throw new Error(`${screen} (${theme}): page background brightness ${Math.round(b)} is not dark`);
    if (theme === 'light' && !(b >= 200)) throw new Error(`${screen} (${theme}): page background brightness ${Math.round(b)} is not light`);
    const file = path.join(outDir, `${screen}-360x640-${theme}.png`);
    await page.screenshot({ path: file });
    written.push(file);
  };
  const last = () => page.locator('[data-testid="chat-bubble-assistant"]').last();
  const tap = async (name) => { await last().getByRole('button', { name, exact: true }).click(); };

  await page.goto(`${base}/?pace=${PACE_MS}`);
  await page.locator('[data-testid="chat-bubble-assistant"]').first().waitFor({ timeout: 30000 });
  await page.getByText('Tell me your idea in a few sentences.').first().waitFor();
  await page.waitForTimeout(500);
  await save('1-first');

  await page.getByRole('textbox', { name: 'Message' }).fill(IDEA);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await last().getByRole('button', { name: 'Looks right', exact: true }).waitFor({ timeout: 15000 });
  // The reply has finished streaming (Stop is gone, Send is back), so the buttons are live and not greyed (UX-R21).
  await page.getByRole('button', { name: 'Send', exact: true }).waitFor({ timeout: 30000 });
  await page.waitForTimeout(600);
  await save('2-restate');

  await tap('Looks right');
  await last().getByRole('button', { name: 'Run it now', exact: true }).waitFor({ timeout: 15000 });
  await tap('Run it now');
  // Mid-run: a row says Working and the timeline has not collapsed to its one line.
  await page.waitForFunction(() => {
    const t = document.body.innerText;
    return /Working/.test(t) && !/All 5 steps done/.test(t);
  }, undefined, { timeout: 30000 });
  await page.waitForTimeout(300);
  // Building Blocks does not always scroll a card that is still changing into view (reported to its thread), so the shot scrolls
  // the chat list to its end the way a reader would.
  await page.evaluate(() => { for (const d of document.querySelectorAll('div')) if (d.scrollHeight > d.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(d).overflowY)) d.scrollTop = d.scrollHeight; });
  await page.waitForTimeout(300);
  await save('3-running');

  await page.getByText(/^Pretend run finished/).last().waitFor({ timeout: 60000 });
  await page.getByRole('button', { name: 'Start over', exact: true }).last().waitFor();
  await page.getByRole('button', { name: 'Send', exact: true }).waitFor({ timeout: 30000 }); // the reply has finished (Stop is gone)
  await page.waitForTimeout(1200);
  await save('4-morning');
  await context.close();
  return written;
}

/** The settings step: three cards, the card after a non-default pick, the running card and the result, each light and dark. */
async function shootSettings(browser, base, theme) {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, colorScheme: theme });
  const page = await context.newPage();
  const written = [];
  const save = async (screen) => {
    const b = await pageBrightness(page);
    if (theme === 'dark' && !(b >= 0 && b <= 90)) throw new Error(`${screen} (${theme}): page background brightness ${Math.round(b)} is not dark`);
    if (theme === 'light' && !(b >= 200)) throw new Error(`${screen} (${theme}): page background brightness ${Math.round(b)} is not light`);
    const file = path.join(outDir, `${screen}-360x640-${theme}.png`);
    await page.screenshot({ path: file });
    written.push(file);
  };
  const last = () => page.locator('[data-testid="chat-bubble-assistant"]').last();
  const tap = async (name) => { await last().getByRole('button', { name, exact: true }).click(); };
  const toEnd = () => page.evaluate(() => { for (const d of document.querySelectorAll('div')) if (d.scrollHeight > d.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(d).overflowY)) d.scrollTop = d.scrollHeight; });
  const settle = async () => { await page.getByRole('button', { name: 'Send', exact: true }).waitFor({ timeout: 30000 }); await page.waitForTimeout(700); await toEnd(); await page.waitForTimeout(300); };
  const heights = [];
  const measure = async (name) => { const bs = await last().getByRole('button').all(); const hs = []; for (const b of bs) hs.push(Math.round((await b.boundingBox()).height)); heights.push(`${name} ${theme}: last card ${Math.round((await last().boundingBox()).height)} px, button heights ${hs.join('/')}`); };
  const reachSettings = async () => {
    await page.goto(`${base}/?pace=${PACE_MS}`);
    await page.getByText('Tell me your idea in a few sentences.').first().waitFor({ timeout: 30000 });
    await page.getByRole('textbox', { name: 'Message' }).fill(IDEA);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await last().getByRole('button', { name: 'Looks right', exact: true }).waitFor({ timeout: 15000 });
    await settle();
    await tap('Looks right');
    await last().getByRole('button', { name: 'Run it now', exact: true }).waitFor({ timeout: 15000 });
    await tap('Run it now');
    await last().getByRole('button', { name: 'Use defaults and run', exact: true }).waitFor({ timeout: 15000 });
    await settle();
  };

  await reachSettings();
  await save('s1-output'); await measure('s1-output');
  await tap('Full app');
  await last().getByText('Which stack?').waitFor(); await settle();
  await save('s2-stack'); await measure('s2-stack');
  await tap('Next.js');
  await last().getByText('Where should it be hosted?').waitFor(); await settle();
  await save('s3-hosting-note'); await measure('s3-hosting-note');
  await tap('Hosted by us');
  await page.waitForFunction(() => /Working/.test(document.body.innerText), undefined, { timeout: 30000 });
  await page.waitForTimeout(300); await toEnd(); await page.waitForTimeout(300);
  await save('s4-running');
  await page.getByText(/^Pretend run finished/).last().waitFor({ timeout: 60000 });
  await settle(); await page.waitForTimeout(800); await toEnd();
  await save('s5-result');

  // Prototype path: second card defaults to Plain HTML.
  await reachSettings();
  await tap('Quick web prototype');
  await last().getByText('Which stack?').waitFor(); await settle();
  await save('s6-stack-prototype'); await measure('s6-stack-prototype');
  await context.close();
  return { written, heights };
}

(async () => {
  const pw = loadPlaywright();
  const root = path.resolve(arg('--root') ?? exportWeb());
  const server = await serve(root);
  const browser = await pw.chromium.launch();
  try {
    fs.mkdirSync(outDir, { recursive: true });
    for (const f of fs.readdirSync(outDir)) if (f.endsWith('.png')) fs.rmSync(path.join(outDir, f));
    const base = `http://127.0.0.1:${server.address().port}`;
    const all = [];
    const notes = [];
    for (const theme of ['light', 'dark']) {
      if (SETTINGS_MODE) { const r = await shootSettings(browser, base, theme); all.push(...r.written); notes.push(...r.heights); } else all.push(...await shoot(browser, base, theme));
    }
    if (notes.length) console.log(notes.join('\n'));
    const seen = new Map();
    for (const f of all) {
      const h = require('node:crypto').createHash('sha256').update(fs.readFileSync(f)).digest('hex');
      if (seen.has(h)) throw new Error(`${path.basename(f)} is byte-identical to ${seen.get(h)}`);
      seen.set(h, path.basename(f));
    }
    console.log(`wrote ${all.length} screenshots to ${outDir}`);
    for (const f of all) console.log(`  ${path.basename(f)}`);
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => { console.error(String(e && e.message ? e.message : e)); process.exit(1); });
