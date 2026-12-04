#!/usr/bin/env node
// Round-3 walk of the front door (docs/evals/front-door-polish/): 360x640 and 1280x800, light and dark.
//   node apps/front-door/scripts/polish-shots.cjs --root <web export dir> [--out <dir>]
// Steps: 1-first, 2-typed, 3-vague, 4-toobig, 5-restate, 6-assumed, 7-settings, 8-running, 9-result (idea file), 9b-copied.
// Writes <step>-<WxH>-<theme>.png and measures.json (column width, newest-card top vs list top, first screen height).
'use strict';
const { createRequire } = require('node:module');
const { createServer } = require('node:http');
const fs = require('node:fs'); const path = require('node:path');
const argv = process.argv.slice(2);
const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const root = path.resolve(arg('--root')); const out = path.resolve(arg('--out') ?? 'docs/evals/front-door-polish');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf', '.svg': 'image/svg+xml' };
const req = createRequire(__filename);
let pw; for (const p of [undefined, '/opt/node-tools/node_modules']) { try { pw = req(p ? path.join(p, 'playwright') : 'playwright'); break; } catch {} }
const EX1 = 'A pantry list for my wife that can add items, check them off and show what we are low on.';
const BIG = 'A crew app with sign-in, payments and a server';
const VAGUE = 'app';
const PACE = 1200;
const server = createServer((rq, res) => { const c = decodeURIComponent((rq.url ?? '/').split('?')[0]); let f = path.join(root, c); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html'); res.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream' }); res.end(fs.readFileSync(f)); });
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await pw.chromium.launch();
  fs.mkdirSync(out, { recursive: true });
  const m = {}; const errors = [];
  for (const [W, H] of [[360, 640], [1280, 800]]) for (const theme of ['light', 'dark']) {
    const tag = `${W}x${H}-${theme}`;
    if (process.env.ONLY && process.env.ONLY !== tag) continue;
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, colorScheme: theme, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    page.on('console', (x) => { if (x.type() === 'error') errors.push(`${tag}: ${x.text()}`); });
    page.on('pageerror', (e) => errors.push(`${tag}: ${e.message}`));
    const shot = (s) => page.screenshot({ path: path.join(out, `${s}-${tag}.png`) });
    const last = () => page.locator('[data-testid="chat-bubble-assistant"]').last();
    const tap = (n) => last().getByRole('button', { name: n, exact: true }).click();
    const settle = async () => { await page.getByRole('button', { name: /^(Send|Stop)$/ }).first().waitFor().catch(() => {}); await page.getByRole('button', { name: 'Send', exact: true }).waitFor({ timeout: 30000 }).catch(() => {}); await page.waitForTimeout(Number(process.env.SETTLE ?? 700)); };
    const measure = (key) => page.evaluate(() => {
      const bs = [...document.querySelectorAll('[data-testid="chat-bubble-assistant"]')]; const l = bs[bs.length - 1];
      let sc = l; while (sc && !(sc.scrollHeight > sc.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
      const wide = []; for (const e of document.querySelectorAll('body *')) { const r = e.getBoundingClientRect(); if (r.width > 724 && r.width < innerWidth - 1) wide.push(Math.round(r.width)); }
      const lr = l && l.getBoundingClientRect(); const sr = sc && sc.getBoundingClientRect();
      return { newestTop: lr ? Math.round(lr.top) : null, listTop: sr ? Math.round(sr.top) : null, gap: lr && sr ? Math.round(lr.top - sr.top) : null, docH: document.documentElement.scrollHeight, wideMax: Math.max(0, ...wide), h1: document.querySelector('h1')?.getBoundingClientRect().left, cardLeft: lr ? Math.round(lr.left) : null, cardW: lr ? Math.round(lr.width) : null };
    });
    const go = async () => { await page.goto(`${base}/?pace=${PACE}`); await page.getByText('Tell me your idea in a few sentences.').first().waitFor({ timeout: 30000 }); await page.waitForTimeout(500); };
    const send = async (t) => { await page.getByRole('textbox', { name: 'Message' }).fill(t); await page.getByRole('button', { name: 'Send', exact: true }).click(); };
    const toEnd = async () => { await page.evaluate(() => { for (const d of document.querySelectorAll('div')) if (d.scrollHeight > d.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(d).overflowY)) d.scrollTop = d.scrollHeight; }); await page.waitForTimeout(400); };
    // 1 first
    await go(); await shot('1-first'); m[`${tag}|first`] = await measure();
    const ex = await page.getByRole('button', { name: EX1, exact: true }).boundingBox();
    m[`${tag}|first`].example1 = ex && { top: Math.round(ex.y), bottom: Math.round(ex.y + ex.height), h: Math.round(ex.height), visible: ex.y + ex.height <= H };
    m[`${tag}|first`].placeholder = await page.getByRole('textbox', { name: 'Message' }).getAttribute('placeholder');
    // 2 typed (long own idea, not sent)
    await page.getByRole('textbox', { name: 'Message' }).fill('A pantry list app for my wife. She can add items, see the list and remove items. She keeps forgetting what we already have at home. Not in v1: sharing. It works when she can check an item off in one tap.');
    await page.waitForTimeout(300); await shot('2-typed');
    m[`${tag}|typed`] = await page.evaluate(() => { const t = document.querySelector('textarea'); return t ? { h: Math.round(t.getBoundingClientRect().height), scrollH: t.scrollHeight } : null; });
    // 3 vague
    await go(); await send(VAGUE); await last().getByText('I need a bit more').waitFor({ timeout: 15000 }); await settle(); await shot('3-vague'); m[`${tag}|vague`] = await measure();
    m[`${tag}|vague`].text = await last().innerText();
    // 4 too big
    await go(); await send(BIG); await last().getByText('This is too big for a first version').waitFor({ timeout: 15000 }); await settle(); await shot('4-toobig'); m[`${tag}|toobig`] = await measure();
    m[`${tag}|toobig`].text = await last().innerText();
    // 5 restate via example
    await go(); await page.getByRole('button', { name: EX1, exact: true }).click(); await last().getByRole('button', { name: 'Looks right', exact: true }).waitFor({ timeout: 15000 }); await settle(); await shot('5-restate'); m[`${tag}|restate`] = await measure();
    await tap('Looks right'); const qs = []; for (let i = 0; i < 4; i++) { const sk = last().getByRole('button', { name: 'Skip', exact: true }); if (await sk.waitFor({ timeout: 4000 }).then(() => true, () => false)) { if (i === 0) { await settle(); await shot('5b-question'); qs.push(await measure()); } await sk.click(); await page.waitForTimeout(900); } else break; } m[`${tag}|question`] = qs; await last().getByRole('button', { name: 'Run it now', exact: true }).waitFor({ timeout: 15000 }); await settle(); await shot('6-assumed'); m[`${tag}|assumed`] = await measure();
    await tap('Run it now'); await last().getByRole('button', { name: 'Use defaults and run', exact: true }).waitFor({ timeout: 15000 }); await settle(); await shot('7-settings'); m[`${tag}|settings`] = await measure();
    m[`${tag}|settings`].text = await last().innerText();
    await tap('Use defaults and run');
    await page.waitForFunction(() => /Working/.test(document.body.innerText) && !/All 5 steps done/.test(document.body.innerText), undefined, { timeout: 30000 });
    await page.waitForTimeout(300); await shot('8-running'); m[`${tag}|running`] = await measure();
    m[`${tag}|running`].text = await last().innerText();
    m[`${tag}|running`].placeholder = await page.getByRole('textbox', { name: 'Message' }).getAttribute('placeholder');
    await page.getByText('Your idea file is ready').last().waitFor({ timeout: 90000 }); await settle(); await page.waitForTimeout(800);
    await shot('9-result'); m[`${tag}|result`] = await measure(); m[`${tag}|result`].text = await last().innerText();
    await toEnd(); await shot('9c-result-end');
    const btns = await last().getByRole('button').allInnerTexts(); m[`${tag}|result`].buttons = btns;
    await page.getByRole('button', { name: 'Copy idea file', exact: true }).click(); await page.waitForTimeout(300); await toEnd(); await shot('9b-copied'); m[`${tag}|copyBtn`] = await page.getByRole('button', { name: /^(Copied|Copy idea file)$/ }).allInnerTexts();
    m[`${tag}|copied`] = { buttons: await last().getByRole('button').allInnerTexts(), clip: await page.evaluate(() => navigator.clipboard.readText().then((t) => t.slice(0, 80)).catch((e) => 'ERR ' + e.message)) };
    await ctx.close();
  }
  fs.writeFileSync(path.join(out, 'measures.json'), JSON.stringify({ m, errors }, null, 1));
  console.log('errors', errors.length); await browser.close(); server.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
