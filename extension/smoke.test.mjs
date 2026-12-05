// The real extension in Chromium (Playwright persistent context, new headless, which loads extensions).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';
import { MSG, KEYS, AUDIO_MIME, DEFAULT_MARKER_MODIFIER } from './lib/config.js';
import { validateBundle } from './lib/schema.js';
import { unzip } from '../lib/unzip.js';
import { pack } from '../scripts/pack.mjs';

const EXTENSION = new URL('.', import.meta.url).pathname;
const skip = existsSync(chromium.executablePath()) ? false : 'Playwright Chromium is not installed (npx playwright install chromium)';

const PAGE = `<!doctype html><html><head><title>Fixture</title><script>
window.__counts = {};
for (const t of ['pointerdown','mousedown','pointerup','mouseup','click','auxclick','dblclick','contextmenu'])
  window.addEventListener(t, () => { window.__counts[t] = (window.__counts[t] || 0) + 1; }, true);
document.cookie = 'JSESSIONID=abc; path=/';
document.cookie = 'sidebar=open; path=/';
</script></head><body style="margin:0"><div data-section="fixture" style="padding:40px">
<button id="btn">Click me</button> <a id="lnk" href="/other">Other page</a><br><br>
<input id="tx" type="text" name="note"> <input id="pw" type="password" name="secret-field">
<input id="chk" type="checkbox" name="agree" value="on"> <input id="cc" type="text" name="card" autocomplete="cc-number"> <input id="shown" type="password" name="shown-field"><p>Some text to look at</p></div></body></html>`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timeout waiting for ${what}`);
    await sleep(100);
  }
}

test('extension records a session in Chromium and the bundle validates', { skip, timeout: 120000 }, async () => {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(req.url === '/other' ? '<title>Other</title>other' : PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = mkdtempSync(`${tmpdir()}/nitpicker-smoke-`);
  const context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium',
    headless: true,
    chromiumSandbox: false,
    viewport: null,
    args: [
      `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--window-size=1000,700', '--force-device-scale-factor=2',
      '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    ],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extId = new URL(worker.url()).host;
    await worker.evaluate((k) => chrome.storage.local.set({ [k]: true }), KEYS.TEST_MODE);

    const options = await context.newPage();
    await options.goto(`chrome-extension://${extId}/options.html`);
    const page = await context.newPage();
    await page.goto(base);
    const bystander = await context.newPage();
    await bystander.goto(`${base}/second`);
    await page.bringToFront();
    const toggle = () => options.evaluate((type) => chrome.runtime.sendMessage({ type }), MSG.TOGGLE);
    const session = () => worker.evaluate((k) => chrome.storage.session.get(k).then((o) => o[k]), KEYS.SESSION);

    await toggle();
    await until(async () => (await session())?.pageCounter >= 1, 'content script armed');
    const pagesBefore = context.pages().length;

    await page.mouse.move(120, 120);
    await sleep(300);
    await page.mouse.move(60, 70, { steps: 5 });
    await sleep(300);
    await page.click('#btn');
    await page.focus('#tx');
    await page.keyboard.type('hel');
    await sleep(200); // typing continues inside the debounce: one event holds the whole value
    await page.keyboard.type('lo');
    await sleep(700);
    await page.focus('#pw');
    await page.keyboard.type('hunter2');
    await sleep(700);
    await page.focus('#cc');
    await page.keyboard.type('4111111');
    await sleep(700);
    await page.evaluate(() => { document.getElementById('shown').type = 'text'; }); // the page's "show password" toggle
    await page.focus('#shown');
    await page.keyboard.type('swordfish');
    await sleep(700);
    await page.focus('#chk');
    await page.keyboard.press('Space'); // a checkbox: the state is recorded, not its value "on"
    await sleep(700);
    const before = await page.evaluate(() => ({ ...window.__counts }));
    await page.click('#lnk', { modifiers: DEFAULT_MARKER_MODIFIER.split('+').map((m) => ({ Ctrl: 'Control' })[m] ?? m) });
    await sleep(1600);
    const after = await page.evaluate(() => ({ ...window.__counts }));
    assert.deepEqual(after, before, 'the page saw nothing of the marker click');
    assert.equal(page.url(), `${base}/`, 'the page did not navigate');
    assert.equal(context.pages().length, pagesBefore, 'no new tab');
    assert.equal(before.mousedown, 1, 'the page counted exactly the plain click');

    // Sloppy release: the keys come up before the mouse button, fully and then partly. The page still sees nothing.
    const KEYS_DOWN = DEFAULT_MARKER_MODIFIER.split('+').map((m) => ({ Ctrl: 'Control' })[m] ?? m);
    const lnk = await page.locator('#lnk').boundingBox();
    for (const keysUpFirst of [KEYS_DOWN, KEYS_DOWN.slice(1)]) {
      await page.mouse.move(lnk.x + lnk.width / 2, lnk.y + lnk.height / 2);
      for (const k of KEYS_DOWN) await page.keyboard.down(k);
      await page.mouse.down();
      for (const k of keysUpFirst) await page.keyboard.up(k);
      await page.mouse.up();
      for (const k of KEYS_DOWN.filter((k) => !keysUpFirst.includes(k))) await page.keyboard.up(k);
      await sleep(700);
    }
    assert.deepEqual(await page.evaluate(() => ({ ...window.__counts })), before, 'the page saw nothing of the sloppy marker clicks');
    assert.equal(page.url(), `${base}/`, 'the sloppy release did not navigate');
    assert.equal(context.pages().length, pagesBefore, 'the sloppy release opened no tab');

    // A tab opened by the recorded tab is recorded; the bystander tab is not.
    const opened = context.waitForEvent('page');
    await page.evaluate(() => window.open('/other', '_blank'));
    const popup = await opened;
    await popup.waitForLoadState();
    await sleep(700);
    await page.bringToFront();

    await toggle();
    const bundle = await until(async () => {
      const r = await worker.evaluate((type) => chrome.runtime.sendMessage({ type }), MSG.TEST_BUNDLE);
      return r?.files?.some((f) => f.path === 'session.json') ? r.files : null;
    }, 'bundle after stop');

    const text = Object.fromEntries(bundle.filter((f) => f.text !== undefined).map((f) => [f.path, f.text]));
    assert.deepEqual(validateBundle(text), []);
    const rows = (name) => text[name].trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const events = rows('events.jsonl');
    const ofKind = (k) => events.filter((e) => e.k === k);

    assert.ok(rows('samples.jsonl').length >= 2, 'samples recorded');
    assert.equal(ofKind('down').length, 1);
    assert.equal(ofKind('up').length, 1);
    assert.equal(ofKind('marker').length, 3);
    assert.deepEqual(ofKind('marker').map((m) => m.n), [1, 2, 3]);
    const navUrls = ofKind('nav').map((e) => e.url);
    assert.ok(navUrls.includes(`${base}/`), 'the recorded tab is recorded');
    assert.ok(navUrls.includes(`${base}/other`), 'a tab opened by the recorded tab is recorded');
    assert.ok(!navUrls.some((u) => u.endsWith('/second')), 'a tab open at start is not recorded');
    const typed = ofKind('type');
    assert.equal(typed.length, 5, 'one event per field, the value after the debounce');
    const [tx, pw, cc, shown, box] = typed;
    assert.equal(box.inputType, 'checkbox');
    assert.equal(box.checked, true);
    assert.equal('text' in box, false);
    assert.equal(box.chars, 0);
    assert.equal(tx.text, 'hello');
    assert.equal(tx.chars, 5);
    assert.equal(tx.inputType, 'text');
    // Password-like fields (password, autocomplete cc-*, a password the page switched to text): the fact only.
    for (const e of [pw, cc, shown]) {
      assert.equal(e.chars, null);
      assert.equal('text' in e, false);
      assert.equal(e.inputType, 'password');
    }
    for (const [name, content] of Object.entries(text)) {
      for (const secret of ['hunter2', '4111111', 'swordfish']) assert.ok(!content.includes(secret), `${name} must not contain ${secret}`);
    }
    const storage = text['storage.jsonl'];
    assert.ok(storage.includes('sidebar'));
    assert.ok(!storage.includes('JSESSIONID'));

    const sessionJson = JSON.parse(text['session.json']);
    assert.equal(sessionJson.audio.mimeType, AUDIO_MIME);
    assert.equal(sessionJson.markerModifier, DEFAULT_MARKER_MODIFIER);
    const audio = bundle.find((f) => f.path === 'audio.webm');
    assert.ok(audio.base64.length > 100, 'audio is not empty');

    const env = ofKind('env')[0];
    const frames = ofKind('keyframe').filter((e) => e.file);
    assert.ok(frames.length >= 1, 'at least one keyframe');
    // the extension stores WebP; the dimensions are read by decoding it in the page.
    for (const f of frames) assert.match(f.file, /^keyframes\/\d{4}\.webp$/, 'keyframes are WebP');
    const bytes = Buffer.from(bundle.find((f) => f.path === frames[0].file).base64, 'base64');
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP');
    const size = await page.evaluate(async (b64) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob());
      return { width: bmp.width, height: bmp.height };
    }, bytes.toString('base64'));
    assert.equal(env.dpr, 2, 'the page runs at dpr 2, so the width check tells device from CSS pixels');
    assert.equal(size.width, env.vw * env.dpr, 'keyframe is in device pixels');
    assert.equal(size.height, env.vh * env.dpr);
  } finally {
    await context.close();
    server.close();
    rmSync(userData, { recursive: true, force: true });
  }
});

test('a refused start tells the user what to do; granting the microphone ends in a start from a web page and a saved zip', { skip, timeout: 120000 }, async () => {
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture</title><p>hello</p>'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = mkdtempSync(`${tmpdir()}/nitpicker-smoke-`);
  const context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', headless: true, chromiumSandbox: false, viewport: null,
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extId = new URL(worker.url()).host;
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extId}/options.html`);
    const page = await context.newPage();
    await page.goto(base);
    const toggle = () => options.evaluate((type) => chrome.runtime.sendMessage({ type }), MSG.TOGGLE);
    const recording = () => worker.evaluate((k) => chrome.storage.session.get(k).then((o) => Boolean(o[k]?.recording)), KEYS.SESSION);
    const title = () => worker.evaluate(() => chrome.action.getTitle({}));
    const badgeText = () => worker.evaluate(() => chrome.action.getBadgeText({}));
    const bannerText = () => options.evaluate(() => (document.getElementById('banner').hidden ? null : document.getElementById('banner-text').textContent));

    assert.match(await options.textContent('#shortcut'), /Ctrl\+Shift\+Y|chrome:\/\/extensions\/shortcuts/, 'the options page shows the binding, or where to set it');
    assert.equal(await options.locator('#toggle').count(), 0, 'no start button on the options page');

    // 1. no microphone grant: not started, ERR badge, title and banner say what to do
    await page.bringToFront();
    await toggle();
    await until(async () => (await badgeText()) === 'ERR', 'ERR badge');
    assert.equal(await recording(), false);
    assert.equal(await title(), 'Nitpicker: Recording did not start: grant the microphone or switch to comments-only in Options');
    await until(bannerText, 'banner');
    assert.equal(await bannerText(), 'Recording did not start: grant the microphone or switch to comments-only in Options');

    // 2. the user grants the microphone (the grant flag stands in for the click): the banner says allowed
    await worker.evaluate((k) => chrome.storage.local.set({ [k]: true }), KEYS.MIC_GRANTED);
    await options.evaluate(() => window.dispatchEvent(new Event('focus')));
    await until(async () => (await bannerText())?.startsWith('Allowed.'), 'banner after the grant');
    assert.equal(await bannerText(), 'Allowed. Switch to the tab you want to record and start again.');

    // 3. the active tab is the options page: refused, nothing recorded, no new tab
    const pagesBefore = context.pages().length;
    await options.bringToFront();
    await toggle();
    await until(async () => (await title()).includes('Open the page you want to record'), 'not-a-page title');
    assert.equal(await recording(), false);
    assert.equal(context.pages().length, pagesBefore);

    // 4. from a web page it starts (real checks on), and stops with the zip in Downloads
    await page.bringToFront();
    await toggle();
    await until(recording, 'recording');
    assert.equal(await badgeText(), 'REC');
    assert.equal(await title(), 'Nitpicker: recording (voice + comments) — click to stop');
    await sleep(1200);
    await toggle();
    await until(async () => !(await recording()), 'stopped');
    await until(async () => (await completedZips(worker)).length === 1, 'a completed zip download');
    assert.equal(await badgeText(), '', 'the bundle was written (no ERR)');
  } finally {
    await context.close();
    server.close();
    rmSync(userData, { recursive: true, force: true });
  }
});

// ---- the zip in Downloads, failed downloads and "Save last recording again", the options page
// Playwright takes over every download of its Chromium (a GUID-named file under /tmp/playwright-artifacts-*), so the
// requested file name is recorded by a wrapper around chrome.downloads.download (see recordingSession) and the bytes
// are read from the path chrome.downloads.search reports.
const completedZips = async (worker) => (await worker.evaluate(() => chrome.downloads.search({ state: 'complete' }))).filter((d) => d.exists && d.mime === 'application/zip');

function checkZip(path, requestedName) {
  const entries = unzip(readFileSync(path));
  const id = requestedName.slice(0, -'.zip'.length);
  assert.ok(entries.every((e) => e.name.startsWith(`${id}/`)), 'one root folder named like the zip');
  const byPath = Object.fromEntries(entries.map((e) => [e.name.slice(id.length + 1), e.data]));
  for (const f of ['session.json', 'events.jsonl', 'audio.webm']) assert.ok(f in byPath, f);
  assert.ok(byPath['audio.webm'].length > 0, 'audio is not empty');
  assert.ok(Object.keys(byPath).some((p) => /^keyframes\/\d{4}\.webp$/.test(p)), 'at least one WebP keyframe');
  const text = Object.fromEntries(Object.entries(byPath).filter(([p]) => /\.(json|jsonl)$/.test(p)).map(([p, d]) => [p, d.toString('utf8')]));
  assert.deepEqual(validateBundle(text), []);
  assert.equal(JSON.parse(text['session.json']).id, id);
  return byPath;
}

async function recordingSession() {
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture</title><button id="b">Click</button><p>hello</p>'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = mkdtempSync(`${tmpdir()}/nitpicker-smoke-`);
  const context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', headless: true, chromiumSandbox: false, viewport: null,
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const extId = new URL(worker.url()).host;
  await worker.evaluate((k) => chrome.storage.local.set({ [k]: true }), KEYS.MIC_GRANTED); // real checks stay on (no test mode)
  await worker.evaluate(() => { // records the requested names; a test swaps globalThis.__impl to stub the download
    globalThis.__real = chrome.downloads.download.bind(chrome.downloads);
    globalThis.__impl = globalThis.__real;
    globalThis.__requested = [];
    globalThis.__changes = [];
    chrome.downloads.download = (o) => { globalThis.__requested.push(o.filename); return globalThis.__impl(o); };
    chrome.downloads.onChanged.addListener((d) => { if (d.state) globalThis.__changes.push(d.state.current); });
  });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extId}/options.html`);
  const page = await context.newPage();
  await page.goto(base);
  const s = {
    context, worker, options, page,
    requested: () => worker.evaluate(() => globalThis.__requested),
    toggle: () => options.evaluate((type) => chrome.runtime.sendMessage({ type }), MSG.TOGGLE),
    recording: () => worker.evaluate((k) => chrome.storage.session.get(k).then((o) => Boolean(o[k]?.recording)), KEYS.SESSION),
    title: () => worker.evaluate(() => chrome.action.getTitle({})),
    badge: () => worker.evaluate(() => chrome.action.getBadgeText({})),
    status: () => options.textContent('#status'),
    async record() {
      await page.bringToFront();
      await s.toggle();
      await until(s.recording, 'recording');
      await page.mouse.move(80, 80);
      await page.click('#b');
      await sleep(1500);
      await s.toggle();
      await until(async () => !(await s.recording()), 'stopped');
    },
    async close() {
      await context.close();
      server.close();
      rmSync(userData, { recursive: true, force: true });
    },
  };
  return s;
}

test('stopping a recording downloads exactly one <bundle-id>.zip with the bundle files, and the offscreen document outlives the download', { skip, timeout: 120000 }, async () => {
  const s = await recordingSession();
  try {
    await s.record();
    await until(async () => (await completedZips(s.worker)).length === 1, 'the finished zip');
    assert.equal((await completedZips(s.worker)).length, 1);
    const [name] = await s.requested();
    assert.match(name, /^\d{4}-\d\d-\d\d-\d{6}-127-0-0-1-\d+\.zip$/, 'file name: <bundle-id>.zip, no directory');
    const [item] = await completedZips(s.worker);
    const byPath = checkZip(item.filename, name);
    assert.equal(byPath['keyframes/0001.webp'].subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(await s.badge(), '');
    assert.equal(await s.title(), 'Nitpicker: start or stop recording');
    assert.deepEqual(await s.worker.evaluate(() => globalThis.__changes), ['complete'], 'the worker saw the download complete; the blob URL was alive until then');
  } finally { await s.close(); }
});

test('a refused or interrupted download is visible and keeps the bundle; "Save last recording again" saves exactly one zip', { skip, timeout: 120000 }, async () => {
  const s = await recordingSession();
  try {
    await s.worker.evaluate(() => { globalThis.__impl = async () => { throw new Error('stub: download refused'); }; });
    await s.record();
    await until(async () => (await s.badge()) === 'ERR', 'ERR badge');
    assert.match(await s.title(), /^Nitpicker: bundle not written: .*stub: download refused.*Save last recording again/);
    assert.deepEqual(await completedZips(s.worker), []);
    const kept = await s.worker.evaluate((type) => chrome.runtime.sendMessage({ type }), MSG.TEST_BUNDLE);
    assert.ok(kept.files.some((f) => f.path === 'session.json') && kept.files.some((f) => f.path === 'audio.webm'), 'the bundle is still held');

    // a second failure, this time a real interrupted download (a blob URL that does not exist)
    await s.worker.evaluate(() => {
      globalThis.__impl = (o) => globalThis.__real({ ...o, url: 'blob:chrome-extension://nonexistent/00000000-0000-0000-0000-000000000000' });
    });
    await s.options.click('#save-again');
    await until(async () => (await s.status()).startsWith('not saved:'), 'failure shown');
assert.match(await s.status(), /^not saved: .*download interrupted/);
    assert.deepEqual(await completedZips(s.worker), []);

    // the real download works again: one press saves exactly one valid zip
    await s.worker.evaluate(() => { globalThis.__impl = globalThis.__real; });
    await s.options.click('#save-again');
    await until(async () => (await s.status()).startsWith('saved '), 'saved');
    await until(async () => (await completedZips(s.worker)).length === 1, 'the zip');
    const [name] = (await s.requested()).slice(-1);
    const [item] = await completedZips(s.worker);
    checkZip(item.filename, name);
    assert.equal(await s.status(), `saved ${name} to Downloads`);

    // nothing unsaved any more
    await s.options.click('#save-again');
    await until(async () => (await s.status()).startsWith('not saved:'), 'nothing to save');
    assert.match(await s.status(), /nothing to save \(.* is already saved\)/);
    assert.equal((await completedZips(s.worker)).length, 1);

    // the offscreen document is gone: the recording is gone
    await s.worker.evaluate(() => chrome.offscreen.closeDocument());
    await s.options.click('#save-again');
    await until(async () => (await s.status()).includes('the recording is gone'), 'gone');
    assert.equal(await s.status(), 'not saved: nothing to save (the recording is gone)');
    assert.equal((await completedZips(s.worker)).length, 1);
  } finally { await s.close(); }
});

test('the options page shows the privacy note, no folder controls, and fits 400 px', { skip, timeout: 120000 }, async () => {
  const userData = mkdtempSync(`${tmpdir()}/nitpicker-smoke-`);
  const context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', headless: true, chromiumSandbox: false, viewport: { width: 400, height: 700 },
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const options = await context.newPage();
    await options.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
    assert.equal(await options.textContent('#privacy'), 'The zip holds screenshots, typed text, comments, and (when voice is enabled) your voice; send it only to the person who asked for it.');
    for (const id of ['pick', 'grant', 'folder', 'banner-grant', 'worker-state']) assert.equal(await options.locator(`#${id}`).count(), 0, id);
    assert.equal(await options.locator('#save-again').count(), 1);
    const fits = await options.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.offsetParent !== null).every((e) => e.getBoundingClientRect().right <= innerWidth + 0.5));
    assert.equal(fits, true, 'every visible element ends inside the viewport');
    if (process.env.NITPICKER_SHOT) await options.screenshot({ path: process.env.NITPICKER_SHOT, fullPage: true });
  } finally {
    await context.close();
    rmSync(userData, { recursive: true, force: true });
  }
});

test('the tab to record is the one the toolbar click or shortcut came from, not the focused window\'s active tab', { skip, timeout: 120000 }, async () => {
  const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Fixture</title><p>hello</p>'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = mkdtempSync(`${tmpdir()}/nitpicker-smoke-`);
  const context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', headless: true, chromiumSandbox: false, viewport: null,
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extId = new URL(worker.url()).host;
    await worker.evaluate((k) => chrome.storage.local.set({ [k]: true }), KEYS.TEST_MODE);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extId}/options.html`);
    const page = await context.newPage();
    await page.goto(base);
    await options.bringToFront(); // the query would answer with the options page
    const event = await worker.evaluate(async (b) => ({ tab: (await chrome.tabs.query({})).find((t) => t.url.startsWith(b)) }), base);
    const refused = await options.evaluate(([type, tab]) => chrome.runtime.sendMessage({ type, tab }), [MSG.TOGGLE, null]);
    await until(async () => (await worker.evaluate(() => chrome.action.getTitle({}))).includes('Open the page'), 'refusal without an event tab');
    assert.match(await worker.evaluate(() => chrome.action.getTitle({})), /saw chrome-extension:/, 'the refusal names what it saw');
    assert.equal(refused, true);
    await options.evaluate(([type, tab]) => chrome.runtime.sendMessage({ type, tab }), [MSG.TOGGLE, event.tab]);
    await until(() => worker.evaluate((k) => chrome.storage.session.get(k).then((o) => Boolean(o[k]?.recording)), KEYS.SESSION), 'recording started on the event tab');
  } finally {
    await context.close();
    server.close();
    rmSync(userData, { recursive: true, force: true });
  }
});

test('the packed zip, unzipped, loads as an extension and its service worker starts', { skip, timeout: 120000 }, async () => {
  const work = mkdtempSync(`${tmpdir()}/nitpicker-packed-`);
  const { out } = await pack({ outDir: work });
  const unpacked = join(work, 'unpacked');
  for (const { name, data } of unzip(readFileSync(out))) {
    mkdirSync(dirname(join(unpacked, name)), { recursive: true });
    writeFileSync(join(unpacked, name), data);
  }
  const folder = join(unpacked, readdirSync(unpacked)[0]);
  const userData = mkdtempSync(`${tmpdir()}/nitpicker-smoke-`);
  const context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium', headless: true, chromiumSandbox: false, viewport: null,
    args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
    assert.deepEqual([manifest.version, manifest.permissions.includes('downloads')], [JSON.parse(readFileSync(`${EXTENSION}manifest.json`, 'utf8')).version, true]);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${new URL(worker.url()).host}/options.html`);
    await until(async () => (await options.textContent('#shortcut')) !== '...', 'the options page script of the packed copy ran');
  } finally {
    await context.close();
    rmSync(userData, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});

const ROOT = new URL('..', import.meta.url).pathname;

test('comments-only session (no mic, >35 s idle survival) validates and runs cleanly through bin/process and bin/at --comments', { skip, timeout: 120000 }, async () => {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(req.url === '/other' ? '<title>Other</title>other' : PAGE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const userData = mkdtempSync(`${tmpdir()}/nitpicker-smoke-comments-`);
  const procRoot = mkdtempSync(`${tmpdir()}/nitpicker-proc-comments-`);
  // No --use-fake-device-for-media-stream / --use-fake-ui-for-media-stream: proves comments-only needs no microphone.
  const context = await chromium.launchPersistentContext(userData, {
    channel: 'chromium',
    headless: true,
    chromiumSandbox: false,
    viewport: null,
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--window-size=1000,700'],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extId = new URL(worker.url()).host;
    const requested = [];
    await worker.evaluate(() => {
      globalThis.__requested = [];
      const real = chrome.downloads.download.bind(chrome.downloads);
      chrome.downloads.download = (o) => { globalThis.__requested.push(o.filename); return real(o); };
    });

    const options = await context.newPage();
    await options.goto(`chrome-extension://${extId}/options.html`);
    await options.click('input[name="recordVoice"][value="false"]');
    await until(() => options.evaluate(() => document.querySelector('input[name="recordVoice"][value="false"]').checked), 'comments-only selected');

    const page = await context.newPage();
    await page.goto(base);
    await page.bringToFront();

    const toggle = () => options.evaluate((type) => chrome.runtime.sendMessage({ type }), MSG.TOGGLE);
    const recording = () => worker.evaluate((k) => chrome.storage.session.get(k).then((o) => Boolean(o[k]?.recording)), KEYS.SESSION);
    const badgeText = () => worker.evaluate(() => chrome.action.getBadgeText({}));
    const title = () => worker.evaluate(() => chrome.action.getTitle({}));

    await toggle();
    await until(
      () => worker.evaluate((k) => chrome.storage.session.get(k).then((o) => Boolean(o[k]?.recording) && (o[k]?.pageCounter ?? 0) >= 1), KEYS.SESSION),
      'recording and content script armed',
    );
    assert.equal(await badgeText(), 'TXT');
    assert.equal(await title(), 'Nitpicker: recording (comments only) — click to stop');

    await page.click('#btn');
    const lnk = await page.locator('#lnk').boundingBox();
    await page.mouse.move(lnk.x + lnk.width / 2, lnk.y + lnk.height / 2);
    await page.keyboard.down('Control'); await page.keyboard.down('Shift');
    await page.mouse.down({ button: 'right' }); await page.mouse.up({ button: 'right' });
    await page.keyboard.up('Shift'); await page.keyboard.up('Control');
    await page.waitForSelector('.np-card');
    assert.equal(page.url(), `${base}/`, 'right-click comment on link did not navigate');

    await page.keyboard.type('Przycisk jest za blisko.');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Add 16px spacing.');
    // Survive >30 s Chrome offscreen/SW idle cutoff with zero page activity
    await sleep(36000);
    await page.keyboard.press('Control+Enter');
    await page.waitForFunction(() => !document.querySelector('[data-nitpicker-ui="composer"]'));
    await sleep(1200);

    await toggle();
    await until(async () => !(await recording()), 'stopped');
    await until(async () => (await completedZips(worker)).length === 1, 'comments-only zip downloaded');

    requested.push(...(await worker.evaluate(() => globalThis.__requested)));
    const [item] = await completedZips(worker);
    const entries = unzip(readFileSync(item.filename));
    const id = requested[0].slice(0, -'.zip'.length);
    const byPath = Object.fromEntries(entries.map((e) => [e.name.slice(id.length + 1), e.data]));
    assert.equal('audio.webm' in byPath, false, 'audio.webm absent in comments-only bundle');
    const text = Object.fromEntries(Object.entries(byPath).filter(([p]) => /\.(json|jsonl)$/.test(p)).map(([p, d]) => [p, d.toString('utf8')]));
    assert.deepEqual(validateBundle(text), []);
    assert.equal(JSON.parse(text['session.json']).audio, null);
    const events = text['events.jsonl'].trim().split('\n').map((l) => JSON.parse(l));
    const comments = events.filter((e) => e.k === 'comment');
    assert.equal(comments.length, 1);
    assert.equal(comments[0].n, 1);
    assert.equal(comments[0].text, 'Przycisk jest za blisko.\nAdd 16px spacing.');
    assert.ok(events.some((e) => e.k === 'keyframe' && e.why === 'comment' && e.file));

    // Feed downloaded zip directly into bin/process and bin/at --comments
    const zipCopy = join(procRoot, requested[0]);
    writeFileSync(zipCopy, readFileSync(item.filename));
    const procEnv = { ...process.env, NITPICKER_ROOT: procRoot, FEEDBACK_RECORDER_VENV: '/nonexistent' };
    const procRes = spawnSync(join(ROOT, 'bin/process'), [zipCopy], { encoding: 'utf8', env: procEnv });
    assert.equal(procRes.status, 0, procRes.stderr);
    assert.match(procRes.stdout, /^transcript\.md written, 1 crops/);
    const unpackedDir = join(procRoot, '.feedback', id);
    const md = readFileSync(join(unpackedDir, 'transcript.md'), 'utf8');
    assert.match(md, /- Audio: none \(comments-only session\)/);
    assert.match(md, /\[c001 /);
    assert.match(md, /Przycisk jest za blisko\.\nAdd 16px spacing\./);
    assert.equal(existsSync(join(unpackedDir, 'crops/c001.png')), true);

    const atRes = spawnSync(join(ROOT, 'bin/at'), [unpackedDir, '--comments'], { encoding: 'utf8', env: procEnv });
    assert.equal(atRes.status, 0, atRes.stderr);
    const cols = atRes.stdout.trim().split('\t');
    assert.equal(cols[0], 'c001');
    assert.equal(cols[7], 'crops/c001.png');
    assert.equal(cols[9], 'Przycisk jest za blisko. Add 16px spacing.');

    // Verify bin/replay end-to-end on the comments-only bundle (async spawn so the local HTTP server stays responsive)
    const fromSec = Math.floor(comments[0].submittedT / 1000);
    const toSec = Math.ceil((comments[0].submittedT + 500) / 1000);
    const replayRes = await new Promise((resolve) => {
      const p = spawn(join(ROOT, 'bin/replay'), [unpackedDir, '--from', String(fromSec), '--to', String(toSec)], {
        env: { ...procEnv, NITPICKER_NO_SANDBOX: '1' },
        timeout: 60000,
      });
      let stdout = '';
      let stderr = '';
      p.stdout.on('data', (d) => { stdout += d; });
      p.stderr.on('data', (d) => { stderr += d; });
      p.on('close', (status) => resolve({ status, stdout, stderr }));
    });
    assert.equal(replayRes.status, 0, replayRes.stderr);
    const replayOut = JSON.parse(replayRes.stdout);
    assert.deepEqual(replayOut.warnings, []);
    assert.equal(existsSync(replayOut.screenshot), true);
  } finally {
    await context.close();
    server.close();
    rmSync(userData, { recursive: true, force: true });
    rmSync(procRoot, { recursive: true, force: true });
  }
});

test('mixed session (voice + marker + saved and auto-committed comments) passes bin/process and bin/at --comments', { skip, timeout: 120000 }, async () => {
  const s = await recordingSession();
  const procRoot = mkdtempSync(`${tmpdir()}/nitpicker-proc-mixed-`);
  try {
    await s.page.bringToFront();
    await s.toggle();
    await until(
      () => s.worker.evaluate((k) => chrome.storage.session.get(k).then((o) => (o[k]?.pageCounter ?? 0) >= 1), KEYS.SESSION),
      'content script armed',
    );

    // Marker on #b
    const btn = await s.page.locator('#b').boundingBox();
    await s.page.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2);
    await s.page.keyboard.down('Control'); await s.page.keyboard.down('Shift');
    await s.page.mouse.down(); await s.page.mouse.up();
    await s.page.keyboard.up('Shift'); await s.page.keyboard.up('Control');
    await sleep(1200);

    // Saved comment on <p>
    const para = await s.page.locator('p').boundingBox();
    await s.page.mouse.move(para.x + 20, para.y + para.height / 2);
    await s.page.keyboard.down('Control'); await s.page.keyboard.down('Shift');
    await s.page.mouse.down({ button: 'right' }); await s.page.mouse.up({ button: 'right' });
    await s.page.keyboard.up('Shift'); await s.page.keyboard.up('Control');
    await s.page.waitForSelector('.np-card');
    await s.page.keyboard.type('Mixed session comment');
    await s.page.keyboard.press('Control+Enter');
    await s.page.waitForFunction(() => !document.querySelector('[data-nitpicker-ui="composer"]'));
    await sleep(1200);

    // Second comment left open and auto-committed when recording stops
    await s.page.mouse.move(btn.x + btn.width / 2, btn.y + btn.height / 2);
    await s.page.keyboard.down('Control'); await s.page.keyboard.down('Shift');
    await s.page.mouse.down({ button: 'right' }); await s.page.mouse.up({ button: 'right' });
    await s.page.keyboard.up('Shift'); await s.page.keyboard.up('Control');
    await s.page.waitForSelector('.np-card');
    await s.page.keyboard.type('Auto committed on stop');

    await s.toggle();
    await until(async () => !(await s.recording()), 'stopped');
    await until(async () => (await completedZips(s.worker)).length === 1, 'mixed zip downloaded');

    const [name] = await s.requested();
    const [item] = await completedZips(s.worker);
    const byPath = checkZip(item.filename, name);
    const id = name.slice(0, -'.zip'.length);
    const bundleDir = join(procRoot, id);
    mkdirSync(bundleDir, { recursive: true });
    for (const [rel, data] of Object.entries(byPath)) {
      mkdirSync(dirname(join(bundleDir, rel)), { recursive: true });
      writeFileSync(join(bundleDir, rel), data);
    }
    // Provide words.json so bin/process exercises mixed-mode weaving + crops without downloading Whisper
    writeFileSync(join(bundleDir, 'words.json'), JSON.stringify({
      version: 1,
      model: 'large-v3-turbo',
      language: 'en',
      segments: [{ start: 0.2, end: 1.5, words: [{ w: 'Look', start: 0.2, end: 0.5, p: 0.99 }, { w: 'here', start: 0.6, end: 1.0, p: 0.99 }] }],
    }));

    const procRes = spawnSync(join(ROOT, 'bin/process'), [bundleDir], {
      encoding: 'utf8',
      env: { ...process.env, FEEDBACK_RECORDER_VENV: '/nonexistent' },
    });
    assert.equal(procRes.status, 0, procRes.stderr);
    const md = readFileSync(join(bundleDir, 'transcript.md'), 'utf8');
    assert.match(md, /- Typed comments: 2 \(see ## Comments below\)/);
    assert.match(md, /## Voice/);
    assert.match(md, /## Comments/);
    assert.match(md, /★\[m001 /);
    assert.match(md, /\[c001 /);
    assert.match(md, /Mixed session comment/);
    assert.match(md, /\[c002 /);
    assert.match(md, /Auto committed on stop/);
    assert.equal(existsSync(join(bundleDir, 'crops/m001.png')), true);
    assert.equal(existsSync(join(bundleDir, 'crops/c001.png')), true);
    assert.equal(existsSync(join(bundleDir, 'crops/c002.png')), true);

    const atRes = spawnSync(join(ROOT, 'bin/at'), [bundleDir, '--comments'], { encoding: 'utf8' });
    assert.equal(atRes.status, 0, atRes.stderr);
    const rows = atRes.stdout.trim().split('\n');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].split('\t')[0], 'c001');
    assert.equal(rows[0].split('\t')[9], 'Mixed session comment');
    assert.equal(rows[1].split('\t')[0], 'c002');
    assert.equal(rows[1].split('\t')[9], 'Auto committed on stop');
  } finally {
    await s.close();
    rmSync(procRoot, { recursive: true, force: true });
  }
});
