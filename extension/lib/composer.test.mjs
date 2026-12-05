// Browser tests for extension/lib/composer.js (Shadow DOM isolation, edge clamping, truncation, shortcuts, re-trigger, commitAndClose).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { chromium } from 'playwright';

const EXT = new URL('../', import.meta.url).pathname;
const skip = existsSync(chromium.executablePath()) ? false : 'Playwright Chromium is not installed (npx playwright install chromium)';
const opts = { skip, timeout: 60000 };

let srv;
test.before(async () => {
  if (skip) return;
  const server = http.createServer((req, res) => {
    const p = join(EXT, req.url.slice(1));
    if (req.url === '/host.html') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end(`<!doctype html><html><head><style>
        * { font-family: fantasy !important; font-size: 40px !important; color: red !important; background: yellow !important; }
      </style></head><body style="margin:0">
        <div id="under" style="width:100vw;height:100vh">page</div>
      </body></html>`);
    }
    if (!existsSync(p)) { res.statusCode = 404; return res.end(); }
    const types = { '.js': 'text/javascript; charset=utf-8' };
    res.setHeader('content-type', types[extname(p)] ?? 'text/plain');
    res.end(readFileSync(p));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  srv = { server, base: `http://127.0.0.1:${server.address().port}` };
});
test.after(() => srv?.server.close());

async function openComposerPage(viewport = { width: 800, height: 600 }) {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: false, channel: 'chromium' });
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.goto(`${srv.base}/host.html`);
  await page.evaluate(async () => {
    const { createComposer } = await import('/lib/composer.js');
    window.__saved = [];
    window.__cancelled = [];
    window.__composer = createComposer({
      onSave: (p) => window.__saved.push(p),
      onCancel: (p) => window.__cancelled.push(p),
    });
  });
  return { browser, page };
}

test('composer renders in open Shadow DOM with :host { all: initial; }, handles shortcuts, and clamps to viewport edges', opts, async () => {
  const { browser, page } = await openComposerPage({ width: 800, height: 600 });
  try {
    // Open near bottom-right corner
    await page.evaluate(() => window.__composer.trigger({
      vx: 790, vy: 590,
      targetHint: 'a "Quarterly Enterprise Architecture & Security Compliance Whitepaper Download (2026 Revised Edition)"',
      meta: { id: 1 },
    }));

    const layout = await page.evaluate(() => {
      const host = document.querySelector('[data-nitpicker-ui="composer"]');
      const shadow = host?.shadowRoot;
      const pin = shadow?.querySelector('.np-pin');
      const card = shadow?.querySelector('.np-card');
      const target = shadow?.querySelector('.np-target');
      const saveBtn = shadow?.querySelector('.np-save');
      const cr = card.getBoundingClientRect();
      const pr = pin.getBoundingClientRect();
      const cs = getComputedStyle(card);
      return {
        hasHost: Boolean(host),
        hasShadow: Boolean(shadow),
        cardFont: cs.fontFamily,
        cardFontSize: cs.fontSize,
        cardRect: { left: cr.left, top: cr.top, right: cr.right, bottom: cr.bottom, width: cr.width },
        pinCenter: { x: pr.left + pr.width / 2, y: pr.top + pr.height / 2 },
        targetTruncated: target.scrollWidth > target.clientWidth,
        saveDisabled: saveBtn.disabled,
      };
    });

    assert.equal(layout.hasHost, true);
    assert.equal(layout.hasShadow, true);
    assert.equal(layout.cardFontSize, '13px', 'host CSS 40px !important did not leak into Shadow DOM');
    assert.ok(!layout.cardFont.includes('fantasy'), 'host font-family did not leak into Shadow DOM');
    assert.equal(layout.cardRect.width, 320);
    assert.equal(layout.targetTruncated, true);
    assert.equal(layout.saveDisabled, true);
    assert.ok(layout.cardRect.left >= 8 && layout.cardRect.top >= 8);
    assert.ok(layout.cardRect.right <= 800 - 8 && layout.cardRect.bottom <= 600 - 8, 'card flipped & clamped inside viewport');
    assert.ok(Math.abs(layout.pinCenter.x - 790) <= 1 && Math.abs(layout.pinCenter.y - 590) <= 1, 'pin stays at corner');

    // Ctrl+Enter while empty does nothing; Enter inserts newline; Ctrl+Enter saves
    await page.keyboard.press('Control+Enter');
    assert.equal(await page.evaluate(() => window.__saved.length), 0);

    await page.keyboard.type('Line one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Line two');
    assert.equal(await page.evaluate(() => document.querySelector('[data-nitpicker-ui="composer"]').shadowRoot.querySelector('.np-save').disabled), false);

    // Re-trigger while non-empty keeps open and shows inline warning
    const retrigger = await page.evaluate(() => window.__composer.trigger({ vx: 100, vy: 100, targetHint: 'button "Other"', meta: { id: 2 } }));
    assert.equal(retrigger, 'warned');
    const warnText = await page.evaluate(() => {
      const w = document.querySelector('[data-nitpicker-ui="composer"]').shadowRoot.querySelector('.np-warning');
      return w.hidden ? null : w.textContent;
    });
    assert.equal(warnText, 'Save or cancel this comment first');

    await page.keyboard.press('Control+Enter');
    const saved = await page.evaluate(() => window.__saved);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].text, 'Line one\nLine two');
    assert.deepEqual(saved[0].meta, { id: 1 });
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-nitpicker-ui="composer"]'))), false, 'unmounted after save');
  } finally {
    await browser.close();
  }
});

test('composer re-trigger while empty moves silently; Esc cancels; commitAndClose captures once', opts, async () => {
  const { browser, page } = await openComposerPage();
  try {
    await page.evaluate(() => window.__composer.trigger({ vx: 50, vy: 50, targetHint: 'button "First"', meta: { id: 1 } }));
    await page.keyboard.type('   \n  ');
    const moved = await page.evaluate(() => window.__composer.trigger({ vx: 200, vy: 150, targetHint: 'button "Second"', meta: { id: 2 } }));
    assert.equal(moved, 'moved');
    assert.equal(
      await page.evaluate(() => document.querySelector('[data-nitpicker-ui="composer"]').shadowRoot.querySelector('.np-textarea').value),
      '',
      'whitespace-only re-trigger clears textarea value',
    );
    assert.equal(
      await page.evaluate(() => document.querySelector('[data-nitpicker-ui="composer"]').shadowRoot.querySelector('.np-target').textContent),
      'button "Second"',
    );

    await page.keyboard.type('unsaved');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.__cancelled.length), 1);
    assert.equal(await page.evaluate(() => window.__saved.length), 0);
    assert.equal(await page.evaluate(() => window.__composer.isOpen()), false);

    // commitAndClose on non-empty draft returns payload once and unmounts synchronously
    await page.evaluate(() => window.__composer.trigger({ vx: 80, vy: 90, targetHint: 'p "Text"', meta: { id: 3 } }));
    await page.keyboard.type('  auto saved  ');
    const res = await page.evaluate(() => ({
      first: window.__composer.commitAndClose(),
      second: window.__composer.commitAndClose(),
      open: window.__composer.isOpen(),
      connected: Boolean(document.querySelector('[data-nitpicker-ui="composer"]')),
    }));
    assert.equal(res.first.text, 'auto saved');
    assert.deepEqual(res.first.meta, { id: 3 });
    assert.equal(res.second, null);
    assert.equal(res.open, false);
    assert.equal(res.connected, false);
  } finally {
    await browser.close();
  }
});
