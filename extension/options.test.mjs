// Options page UI & persistence tests in Playwright Chromium with stubbed chrome.* APIs.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { chromium } from 'playwright';
import { KEYS, DEFAULT_MARKER_MODIFIER } from './lib/config.js';
import { ALLOWED_MESSAGE, PROBLEM } from './lib/start-guard.js';

const EXT = new URL('./', import.meta.url).pathname;
const skip = existsSync(chromium.executablePath()) ? false : 'Playwright Chromium is not installed (npx playwright install chromium)';
const opts = { skip, timeout: 60000 };

let srv;
test.before(async () => {
  if (skip) return;
  const server = http.createServer((req, res) => {
    const p = join(EXT, req.url === '/' ? 'options.html' : req.url.slice(1));
    if (!existsSync(p)) { res.statusCode = 404; return res.end(); }
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
    res.setHeader('content-type', types[extname(p)] ?? 'text/plain');
    res.end(readFileSync(p));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  srv = { server, base: `http://127.0.0.1:${server.address().port}` };
});
test.after(() => srv?.server.close());

async function openOptions({ local = {}, session = {}, viewport = { width: 800, height: 700 } } = {}) {
  const browser = await chromium.launch({ headless: true, chromiumSandbox: false, channel: 'chromium' });
  const context = await browser.newContext({ viewport });
  const state = { local: { ...local }, session: { ...session }, sessionListeners: [], localListeners: [] };
  await context.exposeBinding('__optStorage', (_src, op, area, arg) => {
    if (op === 'get') {
      const keys = Array.isArray(arg) ? arg : [arg];
      const out = {};
      for (const k of keys) if (k in state[area]) out[k] = state[area][k];
      return out;
    }
    if (op === 'set') {
      Object.assign(state[area], arg);
      return true;
    }
    if (op === 'remove') {
      delete state[area][arg];
      return true;
    }
    if (op === 'getAllState') return { local: state.local, session: state.session };
    return null;
  });
  await context.addInitScript(() => {
    const mkArea = (area) => ({
      get: (k) => window.__optStorage('get', area, k),
      set: (obj) => window.__optStorage('set', area, obj),
      remove: (k) => window.__optStorage('remove', area, k),
      onChanged: { addListener: () => {} },
    });
    window.chrome = {
      storage: { local: mkArea('local'), session: mkArea('session') },
      commands: { getAll: async () => [{ name: 'toggle-recording', shortcut: 'Ctrl+Shift+Y' }] },
      runtime: { sendMessage: async () => ({ ok: true, name: 'test' }) },
    };
  });
  const page = await context.newPage();
  await page.goto(`${srv.base}/options.html`);
  await page.waitForSelector('input[name="recordVoice"]');
  return {
    browser,
    page,
    state,
    close: () => browser.close(),
  };
}

test('options page defaults to voice + comments, updates modifier labels, and switches to comments-only', opts, async () => {
  const h = await openOptions();
  try {
    assert.equal(await h.page.isChecked('input[name="recordVoice"][value="true"]'), true);
    assert.equal(await h.page.isChecked('input[name="recordVoice"][value="false"]'), false);
    assert.equal(await h.page.isHidden('#mic-note'), true);
    assert.equal(await h.page.evaluate(() => document.getElementById('mic-row').classList.contains('mic-dim')), false);
    assert.equal(
      await h.page.textContent('#privacy'),
      'The zip holds screenshots, typed text, comments, and (when voice is enabled) your voice; send it only to the person who asked for it.',
    );

    const modLabels = await h.page.locator('.mod-label').allTextContents();
    assert.deepEqual(modLabels, [DEFAULT_MARKER_MODIFIER, DEFAULT_MARKER_MODIFIER]);

    await h.page.selectOption('#modifier', 'Alt');
    assert.deepEqual(await h.page.locator('.mod-label').allTextContents(), ['Alt', 'Alt']);
    assert.equal(h.state.local[KEYS.MARKER_MODIFIER], 'Alt');

    await h.page.click('input[name="recordVoice"][value="false"]');
    await h.page.waitForFunction(() => document.getElementById('mic-note').hidden === false);
    assert.equal(h.state.local[KEYS.RECORD_VOICE], false);
    assert.equal(await h.page.evaluate(() => document.getElementById('mic-row').classList.contains('mic-dim')), true);
    assert.match(await h.page.textContent('#status'), /comments only/i);
  } finally {
    await h.close();
  }
});

test('refused mic start banner resolves to ALLOWED_MESSAGE when switching to comments-only', opts, async () => {
  const refusedMsg = 'Recording did not start: grant the microphone or switch to comments-only in Options';
  const h = await openOptions({
    session: { [KEYS.START_PROBLEM]: { kind: PROBLEM.MIC, message: refusedMsg } },
  });
  try {
    await h.page.waitForFunction(() => !document.getElementById('banner').hidden);
    assert.equal(await h.page.textContent('#banner-text'), refusedMsg);
    assert.equal(await h.page.evaluate(() => document.getElementById('banner').classList.contains('ok')), false);

    await h.page.click('input[name="recordVoice"][value="false"]');
    await h.page.waitForFunction(() => document.getElementById('banner').classList.contains('ok'));
    assert.equal(await h.page.textContent('#banner-text'), ALLOWED_MESSAGE);
    assert.equal(KEYS.START_PROBLEM in h.state.session, false);
  } finally {
    await h.close();
  }
});

test('options page fits 400 px narrow viewport without horizontal overflow', opts, async () => {
  const refusedMsg = 'Recording did not start: grant the microphone or switch to comments-only in Options';
  const h = await openOptions({
    viewport: { width: 400, height: 700 },
    session: { [KEYS.START_PROBLEM]: { kind: PROBLEM.MIC, message: refusedMsg } },
  });
  try {
    const fits = await h.page.evaluate(() => {
      if (document.documentElement.scrollWidth > window.innerWidth) return false;
      return [...document.querySelectorAll('body *')]
        .filter((e) => e.offsetParent !== null)
        .every((e) => e.getBoundingClientRect().right <= innerWidth + 0.5);
    });
    assert.equal(fits, true);
  } finally {
    await h.close();
  }
});
