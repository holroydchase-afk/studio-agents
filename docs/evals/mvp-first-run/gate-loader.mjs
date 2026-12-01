process.env.PLAYWRIGHT_BROWSERS_PATH = '/opt/pw-browsers';
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire('/opt/node22/lib/node_modules/');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.png': 'image/png' };
export default async function ({ file }) {
  const { chromium } = require('playwright');
  const root = dirname(file);
  const srv = http.createServer((q, r) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    let f = join(root, u === '/' ? 'index.html' : u);
    if (!f.startsWith(root) || !existsSync(f)) { r.statusCode = 404; return r.end(); }
    r.setHeader('content-type', MIME[extname(f)] || 'application/octet-stream');
    r.end(readFileSync(f));
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const errors = [];
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    await page.goto(`http://127.0.0.1:${srv.address().port}/`, { waitUntil: 'load' });
    await page.getByText('Pantry check').first().waitFor({ timeout: 15000 });
    return { ok: true, errors };
  } finally { await browser.close(); srv.close(); }
}
