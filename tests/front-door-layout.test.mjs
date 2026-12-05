// FDT-10 (docs/product/SPEC-FRONT-DOOR-TOPBAR.md 3.3): at 360 by 640 with default text, every new card's top edge is at or
// below the header bottom and its height is at most 480 px. FDT-11 on screen: one timeline card with Left out.
// UX-R1 (ux-reviewer round 1) adds: after the run is done the result headline and its first button are fully inside the 360x640
// viewport with no scroll, the timeline is the one line "All 5 steps done" and Left out is on the result card. UX-R6 adds the
// first screen: slim top bar with the title "Turn an idea into an app", a back link and a one-line description, the first card
// "Tell me your idea in a few sentences." with the word demo once, and the composer placeholder "Describe your idea".
// Written by qa-tdd before the build (M4.3). Exports the web build to a temp folder, serves it, drives it in headless chromium.
// Skips with a printed reason when no browser can start (never a silent pass); with CI=true a missing browser fails (HARD-4 rule).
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

test("FDT-10 FDT-11 at 360x640 each new card starts below the header and is at most 480 px tall, and the run shows one timeline card with Left out", { timeout: 300000 }, async (t) => {
  const pw = loadPlaywright();
  if (!pw) { if (IS_CI) assert.fail("CI=true but playwright is not resolvable"); return skip(t, "playwright is not resolvable"); }
  let browser;
  try { browser = await pw.chromium.launch(); } catch (e) {
    if (IS_CI) assert.fail(`CI=true but chromium cannot start: ${String(e.message).split("\n")[0]}`);
    return skip(t, `no browser available (${String(e.message).split("\n")[0]})`);
  }
  const out = mkdtempSync(join(tmpdir(), "fd-layout-"));
  let server;
  try {
    const ex = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", out], { cwd: app, encoding: "utf8", timeout: 240000, env: { ...process.env, CI: "1" } });
    assert.equal(ex.status, 0, `expo export failed:\n${(ex.stdout ?? "").slice(-800)}\n${(ex.stderr ?? "").slice(-800)}`);
    assert.ok(existsSync(join(out, "index.html")), "the export has an index.html");
    server = createServer((req, res) => {
      const clean = decodeURIComponent((req.url ?? "/").split("?")[0]);
      let f = join(out, clean);
      if (!f.startsWith(out) || !existsSync(f) || statSync(f).isDirectory()) f = join(out, "index.html");
      res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" });
      res.end(readFileSync(f));
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${server.address().port}/`;

    const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
    await page.goto(url);
    const bubbles = page.locator('[data-testid="chat-bubble-assistant"]');
    await bubbles.first().waitFor({ timeout: 30000 });

    const headerBottom = await page.evaluate(() => {
      const title = [...document.querySelectorAll("*")].find((el) => el.children.length === 0 && /^(Turn an idea into an app|Front door · demo)$/.test((el.textContent ?? "").trim()));
      let el = title, best = title;
      while (el && el.parentElement && el.parentElement !== document.body) {
        const r = el.parentElement.getBoundingClientRect();
        if (r.top <= 1 && r.height < 160) best = el.parentElement; else if (r.height >= 160) break;
        el = el.parentElement;
      }
      return best.getBoundingClientRect().bottom;
    });
    assert.ok(headerBottom > 0 && headerBottom < 160, `found the header (bottom ${headerBottom})`);
    const early = []; // UX-R6 first-screen findings, reported with the rest at the end
    // The finder above also accepts the old title so a red run still measures the rest of the screen.
    if ((await page.getByText("Turn an idea into an app", { exact: true }).count()) < 1) early.push('UX-R6: the top bar title is not "Turn an idea into an app"');
    // UX-R6: a slim top bar (a choice pinned here: at most 120 px of the 640), the back link and a one-line description.
    if (headerBottom > 120) early.push(`UX-R6: the top bar is ${Math.round(headerBottom)} px tall (slim means at most 120)`);
    const back = page.getByRole("link", { name: "Back to chaseholroyd.com" });
    if ((await back.count()) !== 1) early.push(`UX-R6: expected one link named "Back to chaseholroyd.com", found ${await back.count()}`);
    else {
      const href = await back.first().getAttribute("href");
      if (!/^https:\/\/(www\.)?chaseholroyd\.com\/?$/.test(href ?? "")) early.push(`UX-R6: the back link goes to ${href}`);
      const bb = await back.first().boundingBox();
      if (!bb || bb.y + bb.height > headerBottom + 0.5) early.push("UX-R6: the back link is not inside the top bar");
    }
    const bar = await page.evaluate((hb) => [...document.querySelectorAll("*")].filter((el) => el.children.length === 0 && el.getBoundingClientRect().bottom <= hb + 0.5 && el.getBoundingClientRect().height > 0).map((el) => ({ t: (el.textContent ?? "").trim(), h: el.getBoundingClientRect().height })), headerBottom);
    const desc = bar.filter((b) => b.t.length >= 15 && !/^Turn an idea into an app$/.test(b.t) && !/Back to chaseholroyd/.test(b.t));
    if (!desc.length) early.push("UX-R6: no one-line description in the top bar");
    // FDP-3: the subtitle is COPY-1 (83 characters), which wraps to two lines at 360 px, so two lines (at most 48 px) are allowed.
    else if (desc.some((d) => d.h > 48)) early.push(`UX-R6: the description is more than two lines (${Math.round(desc[0].h)} px tall)`);
    // FDP-3: the first-card placeholder is COPY-2 now (was "Describe your idea").
    if ((await page.getByPlaceholder("Or describe your own idea").count()) !== 1) early.push('FDP-3: the composer placeholder is not "Or describe your own idea"');
    const firstText = await bubbles.first().innerText();
    if (!firstText.includes("Tell me your idea in a few sentences.")) early.push(`UX-R6: the first card does not read "Tell me your idea in a few sentences.": ${JSON.stringify(firstText.slice(0, 80))}`);
    const demos = (firstText.match(/demo/gi) ?? []).length;
    if (demos !== 1) early.push(`UX-R6: the word demo appears ${demos} times on the first card (want once)`);

    // The chat port puts every card of one stream in ONE bubble, so FDT-10 is measured per card: each direct child of the
    // bubble that is taller than the 1 px screen-reader-only "Assistant" label is one part (card) of the stream.
    const seen = []; // one entry per bubble measurement: its top, and each card's height and text
    const read = (i) => bubbles.nth(i).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const cards = [...el.children].map((c) => ({ h: c.getBoundingClientRect().height, top: c.getBoundingClientRect().top, text: c.innerText })).filter((c) => c.h > 2);
      return { top: r.top, height: r.height, cards };
    });
    // Each card's own top and height at the moment it appears, after the scroll settles. Cards are appended while the run
    // polls (timeline first, the result and choices a moment later), so an in-page observer notices each growth at once.
    // Building Blocks scrolls a new reply to its start, so each new card is sampled every 50 ms until its top is steady
    // for 200 ms (settled) or 1.5 s have passed. If a later card arrives in the same bubble after this one has been on
    // screen at least 150 ms, its last sample taken before that arrival is the one judged (the scroll was interrupted).
    await page.evaluate(() => {
      window.__newCards = [];
      const counts = new Map();
      const samplers = new Map(); // bubble element -> running samplers
      const visible = (el) => [...el.children].filter((c) => c.getBoundingClientRect().height > 2);
      const check = () => {
        document.querySelectorAll('[data-testid="chat-bubble-assistant"]').forEach((el, i) => {
          const cards = visible(el);
          const prev = counts.get(el) ?? 0;
          if (cards.length <= prev) return;
          const running = samplers.get(el) ?? [];
          for (const sm of running) if (!sm.done && performance.now() - sm.born >= 150) sm.finish();
          counts.set(el, cards.length);
          for (let k = prev; k < cards.length; k++) {
            const card = cards[k];
            const sm = { born: performance.now(), done: false, last: null, steady: 0 };
            const sample = () => { const r = card.getBoundingClientRect(); const cur = { i, k, top: r.top, h: r.height, text: card.innerText }; sm.steady = sm.last && Math.abs(sm.last.top - cur.top) < 0.5 ? sm.steady + 1 : 0; sm.last = cur; };
            sm.finish = () => { if (sm.done) return; sm.done = true; clearInterval(sm.timer); window.__newCards.push(sm.last); };
            sample();
            sm.timer = setInterval(() => { sample(); if (sm.steady >= 4 || performance.now() - sm.born > 1500) sm.finish(); }, 50);
            running.push(sm);
          }
          samplers.set(el, running);
        });
      };
      new MutationObserver(check).observe(document.body, { childList: true, subtree: true, characterData: true });
      check();
    });
    const measure = async (i, scrolled = true) => {
      await page.waitForTimeout(400); // Building Blocks v0.2.1 scrolls a new reply to its start; let that settle
      const m = await read(i);
      seen.push({ i, scrolled, ...m });
      return m;
    };
    await measure(0);

    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(IDEA);
    await page.getByRole("button", { name: "Send", exact: true }).click();

    let measured = 1;
    for (let step = 0; step < 14; step++) {
      await page.waitForTimeout(500);
      const count = await bubbles.count();
      if (count > measured) { for (let i = measured; i < count; i++) await measure(i); measured = count; }
      const last = bubbles.nth(count - 1);
      const text = await last.innerText();
      if (/Start over/.test(text) && !(await page.getByText("Working on it").count()) && /^Your idea file is ready|Paused|Partly|too big for a first version/im.test(text)) break;
      const names = ["Run it now", "That's right", "Looks right", "Yes", "Skip"];
      let tapped = false;
      for (const n of names) {
        const b = last.getByRole("button", { name: n, exact: true });
        if (await b.count()) { await b.first().click(); tapped = true; break; }
      }
      if (!tapped) { const any = last.getByRole("button"); if (await any.count()) await any.first().click(); }
    }
    await page.waitForTimeout(3500); // the pretend run polls 5 states with real pauses
    const count = await bubbles.count();
    for (let i = measured; i < count; i++) await measure(i);

    // Final pass: a bubble grows after it arrives (cards are appended while the run polls), so read every bubble again.
    // Older bubbles have scrolled away, so only card heights and text are judged here, not their top edge.
    for (let i = 0; i < count - 1; i++) seen.push({ i, scrolled: false, ...(await read(i)) });
    await measure(count - 1);
    const label = (t) => `"${t.slice(0, 40).replace(/\n/g, " ")}"`;
    const fails = [];
    for (const s of seen) {
      // The top edge is judged per card at the moment it appears (see FDT-10 below), not per bubble: see KNOWN LIMIT.
      s.cards.forEach((c, k) => { if (c.h > 480) fails.push(`bubble ${s.i} card ${k} is ${Math.round(c.h)} px tall (max 480): ${label(c.text)}`); });
    }
    // M4.4 (spec 3.3, FDT-10): FDT-10 is per card: when each new card appears, its top edge is at or below the header bottom
    // and its height is at most 480 px. Each card's own top was measured the moment it appeared, after the scroll settled.
    // The whole run bubble (timeline + result + choices) must also fit 480 px.
    // Resolved by Building Blocks fa2d047 and later (asserted below). It used to be: after the result is appended, the run bubble's FIRST card sat above the header (about 10 px top), because
    // Building Blocks pins the settled bubble bottom (about 490 px) and the chat port puts timeline + result + choices in one
    // bubble. Reported to the Building Blocks thread. That is why only the whole-bubble top is not asserted; the measured
    // top is printed below so a regression is visible.
    const newCards = await page.evaluate(() => window.__newCards);
    // FDP-11 / FDP-13: the opening bubble now holds the three examples and is judged by FDP-13 (the first example is visible, at most
    // two screens), not here. For the other bubbles, a card that overshoots the header by up to 20 px is the Building Blocks scroll
    // limit (kit ask K1): fixed in fa2d047, so any overshoot now fails.
    for (const c of newCards) if (c.top < headerBottom - 0.5 && c.i === 0) console.log(`FDP-13: the opening bubble top is ${Math.round(c.top)} px (it holds the examples; FDP-13 judges it)`);
    // FDP-11 is now a real assertion: with Building Blocks fa2d047 no card appears above the header bottom (the 20 px tolerance and
    // its KNOWN LIMIT print are gone; the kit scroll fix K1 removed the overshoot). FDP-13 still judges the opening bubble (i 0).
    for (const c of newCards) if (c.top < headerBottom - 0.5 && c.i !== 0) fails.push(`FDP-11 / FDT-10: bubble ${c.i} card ${c.k} appeared with its top at ${Math.round(c.top)} px, above the header bottom ${Math.round(headerBottom)} px: ${label(c.text)}`);
    for (const c of newCards) if (c.h > 480) fails.push(`FDT-10: bubble ${c.i} card ${c.k} appeared ${Math.round(c.h)} px tall (max 480): ${label(c.text)}`);
    // FDP/M4.4 (kit pin 7563347, product call): the run is TWO bubbles, not one. The timeline bubble stays one live card that
    // updates in place; the result (headline, Idea file, Copy and its buttons, Start over) is its OWN assistant bubble. Why: the kit pins
    // a bubble taller than the list by its BOTTOM, so a one-bubble run (about 1224 px after the result) left the result headline
    // off screen (-413/-929 px). A separate result bubble lands at the list top via the kit's scroll-to-top, so UX-R1 below holds.
    const bubbleSeen = [...new Map(seen.map((s) => [s.i, s])).values()];
    const joined = (s) => s.cards.map((c) => c.text).join("\n");
    const timelineBubble = bubbleSeen.filter((s) => /Run timeline/.test(joined(s))).at(-1);
    const runBubble = bubbleSeen.filter((s) => /Your idea file is ready/.test(joined(s)) && /Start over/.test(joined(s))).at(-1);
    if (!timelineBubble) fails.push("M4.4: no bubble holds the timeline card");
    else if (/Your idea file is ready|Start over/.test(joined(timelineBubble)) || timelineBubble.cards.length > 2) fails.push(`M4.4: the timeline bubble must stay the live timeline only (the result is its own bubble): ${label(joined(timelineBubble))}`);
    if (!runBubble) fails.push("M4.4: no separate bubble holds the result and Start over");
    else if (runBubble.i === timelineBubble?.i || /Run timeline/.test(joined(runBubble))) fails.push("M4.4: the result shares a bubble with the timeline; it must be its own bubble");
    else {
      // FDP-4: the result shows the whole idea file (QA-R5), so the result bubble is taller than one card. The 480 px cap stays per
      // card (checked above for every card); the whole bubble is printed, not capped. Its top is asserted.
      if (runBubble.top < headerBottom - 0.5) fails.push(`M4.4: the settled result bubble top ${Math.round(runBubble.top)} px is above the header bottom ${Math.round(headerBottom)} px`);
      console.log(`M4.4 settled result bubble top ${Math.round(runBubble.top)} px (header bottom ${Math.round(headerBottom)} px), height ${Math.round(runBubble.height)} px; cards appeared at tops ${newCards.map((c) => Math.round(c.top)).join(", ")}`);
    }
    if (!newCards.some((c) => /Run timeline/.test(c.text))) fails.push("FDT-10: never saw the timeline card appear");
    // Every card on screen, from the latest measurement of each bubble.
    const latest = new Map(seen.map((s) => [s.i, s]));
    const allCards = [...latest.values()].flatMap((s) => s.cards);
    const timeline = allCards.filter((c) => /Run timeline/.test(c.text));
    if (timeline.length !== 1) fails.push(`FDT-11: one timeline card on screen, found ${timeline.length} in ${allCards.length} cards`);
    else {
      // UX-R1 replaces "the timeline card has Left out and five rows": the finished timeline is one line, Left out is on the result card.
      if (!/All 5 steps done/.test(timeline[0].text)) fails.push("UX-R1: the finished timeline does not say 'All 5 steps done'");
      if (/Left out|I assumed|Queued|Specifying|Checking/.test(timeline[0].text)) fails.push(`UX-R1: the finished timeline still lists rows or Left out: ${label(timeline[0].text)}`);
      if (timeline[0].h > 140) fails.push(`UX-R1: the collapsed timeline card is ${Math.round(timeline[0].h)} px tall (one line plus its title is well under 140)`);
    }
    // FDP-4: the pretend result headline is now "Your idea file is ready" (was "Pretend run finished. No app was built.").
    const resultCard = allCards.find((c) => /Your idea file is ready/.test(c.text.split("\n")[0] ?? ""));
    if (!resultCard) fails.push("UX-R1: no result card found");
    // FDP-4: the left-out list is inside the idea file ("Not in v1: ...") that the result shows. The file is its own card under the
    // headline card (polish.test.mjs pins the parts), so look for the Idea file card, not the headline card.
    const fileCard = allCards.find((c) => /^Idea file\b/.test(c.text));
    if (resultCard && !(fileCard && /Not in v1/.test(fileCard.text))) fails.push("UX-R1/FDP-4: the Idea file card has no Not in v1 line");
    // UX-R1: the settled screen, nothing scrolled by the test: the result headline and its first button are inside the VISIBLE area
    // of the message list: below the header bottom and above the composer top edge (the list's own scroll box and the composer,
    // not just the 640 px viewport).
    const visibleArea = await page.evaluate((hb) => {
      const bubble = [...document.querySelectorAll('[data-testid="chat-bubble-assistant"]')].at(-1);
      let el = bubble?.parentElement, scroller = null;
      while (el && el !== document.body) { const o = getComputedStyle(el).overflowY; if ((o === "auto" || o === "scroll") && el.scrollHeight > el.clientHeight) { scroller = el; break; } el = el.parentElement; }
      const composer = document.querySelector('textarea, input[aria-label="Message"], [aria-label="Message"]');
      const cTop = composer ? composer.getBoundingClientRect().top : null;
      const sBottom = scroller ? scroller.getBoundingClientRect().bottom : null;
      const bottoms = [window.innerHeight, cTop, sBottom].filter((v) => typeof v === "number");
      return { top: hb, bottom: Math.min(...bottoms), composerTop: cTop, scrollerBottom: sBottom };
    }, headerBottom);
    const settled = await page.evaluate(() => {
      const leaf = (re) => [...document.querySelectorAll("*")].filter((el) => el.children.length === 0 && re.test((el.textContent ?? "").trim()));
      const head = leaf(/^Your idea file is ready/).at(-1);
      const r = head?.getBoundingClientRect();
      return { found: !!head, top: r?.top, bottom: r?.bottom, scrollY: window.scrollY, vh: window.innerHeight };
    });
    const vis = `visible list area ${Math.round(visibleArea.top)} to ${Math.round(visibleArea.bottom)} px (composer top ${visibleArea.composerTop === null ? "?" : Math.round(visibleArea.composerTop)}, list bottom ${visibleArea.scrollerBottom === null ? "?" : Math.round(visibleArea.scrollerBottom)})`;
    if (!settled.found) fails.push("UX-R1: could not find the result headline (it reads 'Your idea file is ready', FDP-4)");
    else {
      if (settled.top < visibleArea.top - 0.5) fails.push(`UX-R1: the result headline top is ${Math.round(settled.top)} px, above the header bottom ${Math.round(visibleArea.top)} px`);
      if (settled.bottom > visibleArea.bottom + 0.5) fails.push(`UX-R1: the result headline bottom is ${Math.round(settled.bottom)} px, below the ${vis}`);
      if (settled.scrollY !== 0) fails.push(`UX-R1: the page was scrolled (${settled.scrollY} px)`);
    }
    const lastBubble = bubbles.nth((await bubbles.count()) - 1);
    const firstButton = lastBubble.getByRole("button").first();
    if (!(await firstButton.count())) fails.push("UX-R1: the result bubble has no button");
    else {
      const bb = await firstButton.boundingBox();
      console.log(`UX-R1 measured: ${vis}; headline ${settled.found ? `${Math.round(settled.top)} to ${Math.round(settled.bottom)}` : "?"} px; first button ${bb ? `${Math.round(bb.y)} to ${Math.round(bb.y + bb.height)}` : "?"} px`);
      // UX-R1 first result button is now a real assertion: Building Blocks 7563347 (PR 127, includes 116) waits for an appended card's
      // own layout before scrolling, and the measured first button sits inside the visible list area (it was 599 px past the list
      // bottom at fa2d047, and before that about 14 px past it).
      if (!bb) fails.push("UX-R1: the first result button has no box");
      else if (bb.y < visibleArea.top - 0.5) fails.push(`UX-R1: the first result button top ${Math.round(bb.y)} px is above the header bottom ${Math.round(visibleArea.top)} px`);
      else if (bb.y + bb.height > visibleArea.bottom + 0.5) fails.push(`UX-R1: the first result button is at ${Math.round(bb.y)} to ${Math.round(bb.y + bb.height)} px, outside the ${vis} (${Math.round(bb.y + bb.height - visibleArea.bottom)} px past the list bottom)`);
    }
    assert.deepEqual([...early, ...fails], [], "FDT-10 / FDT-11 / UX-R1 / UX-R6 on screen at 360x640");
  } finally {
    await browser.close();
    server?.close();
    rmSync(out, { recursive: true, force: true });
  }
});
