// Pages restored from the back/forward cache (page-harness.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { startServer, openHarness, records, armed, sleep } from './page-harness.mjs';

const skip = existsSync(chromium.executablePath()) ? false : 'Playwright Chromium is not installed (npx playwright install chromium)';
const opts = { skip, timeout: 60000 };

let srv;
test.before(async () => { if (!skip) srv = await startServer(); });
test.after(() => srv?.server.close());

async function withPage(harnessOpts, fn) {
  const h = await openHarness(harnessOpts);
  try { await fn(h); } finally { await h.browser.close(); }
}
const eventsOf = (log, k) => records(log, 'events').map((l) => l.msg.record).filter((e) => e.k === k);

test('Back to a bfcached page emits a nav event; a restored page rejoins the current session and never speaks for an old one', opts, async () => {
  await withPage({ bfcache: true }, async ({ page, log, session, handed }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.mouse.move(450, 350); await sleep(300);
    await page.click('#lnk');
    await page.waitForURL(/\/b$/);
    await armed(page);
    const navs = () => eventsOf(log, 'nav').length;
    const before = navs();
    await page.goBack({ waitUntil: 'commit' });
    await sleep(1500);
    assert.ok(log.some((l) => l.msg.type === 'harness-pageshow' && l.msg.persisted), 'precondition: page A came back from bfcache');
    assert.equal(navs() - before, 1, 'Back to a bfcached page emits a nav event');
    // Cross-session: forward to B, stop (DISARM reaches only the live document), start a new session, Back to A.
    await page.goForward({ waitUntil: 'commit' }); await sleep(800);
    await page.evaluate(() => window.__nitDispatch({ type: 'nitpicker-disarm' }));
    session.epoch = Date.now() + 5000; session.nextPage = 1; // a new session
    handed.length = 0;
    const mark = log.length;
    await page.evaluate(() => window.__nitDispatch({ type: 'nitpicker-arm' })); // B joins as page 1
    await sleep(500);
    await page.goBack({ waitUntil: 'commit' }); await sleep(500);
    await page.mouse.move(420, 320); await sleep(400); await page.mouse.move(460, 360); await sleep(1500);
    const fromA = log.slice(mark).filter((l) => l.msg.type === 'nitpicker-record' && l.url.endsWith('/'));
    assert.ok(fromA.length > 0, 'the restored page records into the new session');
    assert.deepEqual(handed, [1, 2], 'B joined first, the restored A rejoined');
    assert.deepEqual([...new Set(fromA.map((l) => l.msg.record.page ?? Number(/^e(\d+)-/.exec(l.msg.record.id)[1])))], [2], 'only under the page index the new session gave it');
  });
});

test('F8b: a restored page of a session that has ended stays disarmed', opts, async () => {
  await withPage({ bfcache: true }, async ({ page, log, session }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.click('#lnk');
    await page.waitForURL(/\/b$/);
    await armed(page);
    await page.evaluate(() => window.__nitDispatch({ type: 'nitpicker-disarm' }));
    session.armed = false; // no session any more
    const mark = log.length;
    await page.goBack({ waitUntil: 'commit' });
    await sleep(800);
    await page.mouse.move(420, 320); await sleep(300); await page.mouse.move(460, 360); await sleep(1200);
    assert.deepEqual(log.slice(mark).filter((l) => l.msg.type === 'nitpicker-record'), []);
  });
});

test('open non-empty composer auto-commits once at pagehide before bfcache; back restore has no stale composer', opts, async () => {
  await withPage({ bfcache: true }, async ({ page, log }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.mouse.move(30, 30);
    await page.keyboard.down('Control'); await page.keyboard.down('Shift');
    await page.mouse.down({ button: 'right' }); await page.mouse.up({ button: 'right' });
    await page.keyboard.up('Shift'); await page.keyboard.up('Control');
    await page.waitForSelector('.np-card');
    await page.keyboard.type('bfcache draft');

    await page.click('#lnk');
    await page.waitForURL(/\/b$/);
    await armed(page);
    await sleep(300);
    assert.deepEqual(eventsOf(log, 'comment').map((c) => c.text), ['bfcache draft']);

    await page.goBack({ waitUntil: 'commit' });
    await sleep(1000);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-nitpicker-ui="composer"]'))), false, 'no stale composer after bfcache restore');
    assert.deepEqual(eventsOf(log, 'comment').map((c) => c.text), ['bfcache draft'], 'no duplicate comment after restore');
  });
});
