// The unmodified content.js and lib/recorder.js in a plain page (page-harness.mjs). Each test asserts one intended
// behaviour of the recorder.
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
const markerClick = async (page, x, y) => {
  await page.mouse.move(x, y);
  await page.keyboard.down('Control'); await page.keyboard.down('Shift');
  await page.mouse.down(); await page.mouse.up();
  await page.keyboard.up('Shift'); await page.keyboard.up('Control');
};

test('a marker gesture is swallowed, but keyboard and programmatic clicks after it reach the page', opts, async () => {
  await withPage({}, async ({ page }) => {
    await page.goto(srv.base);
    await armed(page);
    await markerClick(page, 30, 30); // on the button: the whole gesture must be swallowed
    assert.equal(await page.evaluate(() => window.__clicks), 0, 'the marker click itself never reaches the page');
    await page.focus('#b');
    await page.keyboard.press('Enter');
    await page.evaluate(() => document.getElementById('b').click());
    assert.equal(await page.evaluate(() => window.__clicks), 2, 'Enter and el.click() after the marker gesture click the button');
  });
});

test('F10b: after a marker, Enter in a form field still submits the form', opts, async () => {
  await withPage({}, async ({ page }) => {
    await page.goto(srv.base);
    await armed(page);
    await markerClick(page, 450, 350);
    await page.focus('#q');
    await page.keyboard.type('x');
    await page.keyboard.press('Enter');
    await sleep(800);
    assert.match(page.url(), /\/next\?q=x/);
  });
});

test('F10c: a marker pointerdown still held when the session is disarmed does not keep swallowing', opts, async () => {
  await withPage({}, async ({ page }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.mouse.move(450, 350);
    await page.keyboard.down('Control'); await page.keyboard.down('Shift');
    await page.mouse.down(); // button held
    await page.evaluate(() => window.__nitDispatch({ type: 'nitpicker-disarm' }));
    await page.mouse.up();
    await page.keyboard.up('Shift'); await page.keyboard.up('Control');
    await page.evaluate(() => window.__nitDispatch({ type: 'nitpicker-arm' }));
    await sleep(300);
    await page.focus('#b');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => window.__clicks), 1);
  });
});

test('a field typed into by keyboard and removed within 500 ms gets a valid position', opts, async () => {
  await withPage({}, async ({ page, log }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.focus('#mi');
    await page.keyboard.type('abc');
    await page.keyboard.press('Enter'); // removes the modal
    await sleep(900);
    const els = records(log, 'elements').map((l) => l.msg.record);
    const bad = els.filter((e) => !['static', 'relative', 'absolute', 'fixed', 'sticky'].includes(e.position));
    assert.deepEqual(bad, []);
  });
});

test('a sensitive contenteditable never leaks its text into any record', opts, async () => {
  await withPage({}, async ({ page, log }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.click('#ce');
    await page.keyboard.press('End');
    await page.keyboard.type('XYZ');
    await sleep(700);
    await page.click('#ce');
    await sleep(300);
    const events = records(log, 'events').map((l) => l.msg.record);
    assert.ok(events.some((e) => e.k === 'type' && e.inputType === 'password' && e.chars === null), 'the type event states the fact only');
    assert.ok(events.some((e) => e.k === 'down' && e.hit?.tag === 'div'), 'the click on the field was recorded with its hit');
    const leaks = records(log).map((l) => JSON.stringify(l.msg.record)).filter((x) => x.includes('s3cret') || x.includes('XYZ'));
    assert.deepEqual(leaks, []);
  });
});

const eventsOf = (log, k) => records(log, 'events').map((l) => l.msg.record).filter((e) => e.k === k);

test('F7a: text typed and submitted with Enter within 500 ms is recorded before the key and the navigation', opts, async () => {
  await withPage({}, async ({ page, log }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.focus('#q');
    await page.keyboard.type('hello');
    await page.keyboard.press('Enter'); // full-page form submit
    await page.waitForURL(/\/next/);
    await sleep(800);
    const types = eventsOf(log, 'type');
    assert.ok(types.some((e) => e.text === 'hello' && e.chars === 5), JSON.stringify(types));
    const order = records(log, 'events').map((l) => l.msg.record).filter((e) => e.k === 'type' || (e.k === 'key' && e.key === 'Enter')).map((e) => e.k);
    assert.deepEqual(order.slice(0, 2), ['type', 'key'], 'the typed text is recorded before the Enter that submits it');
  });
});

test('F7b: a field the page clears on Enter records the text that was typed', opts, async () => {
  await withPage({}, async ({ page, log }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.focus('#chat');
    await page.keyboard.type('hi there');
    await page.keyboard.press('Enter');
    await sleep(800);
    const types = eventsOf(log, 'type');
    assert.deepEqual(types.map((e) => e.text), ['hi there']);
  });
});

test('F7c: typing is flushed on submit (button click) and on change (blur)', opts, async () => {
  await withPage({}, async ({ page, log }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.focus('#chat');
    await page.keyboard.type('blur me');
    await page.focus('#b'); // change fires on blur, well inside the 500 ms idle time
    await page.focus('#q');
    await page.keyboard.type('by button');
    await page.click('#go'); // submits the form with the mouse
    await page.waitForURL(/\/next/);
    await sleep(800);
    assert.deepEqual(eventsOf(log, 'type').map((e) => e.text), ['blur me', 'by button']);
  });
});

test('F7d: a pending wheel sum and a pending scroll are recorded when the page goes away', opts, async () => {
  await withPage({}, async ({ page, log }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.evaluate(async () => {
      window.scrollTo(0, 300);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // the scroll event has fired
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, clientX: 5, clientY: 5 }));
      location.href = '/next';
    });
    await page.waitForURL(/\/next/);
    await sleep(500);
    assert.equal(eventsOf(log, 'wheel').length, 1, 'wheel');
    assert.deepEqual(eventsOf(log, 'scroll').map((e) => e.y), [300], 'scroll');
  });
});

const commentClick = async (page, x, y) => {
  await page.mouse.move(x, y);
  await page.keyboard.down('Control'); await page.keyboard.down('Shift');
  await page.mouse.down({ button: 'right' }); await page.mouse.up({ button: 'right' });
  await page.keyboard.up('Shift'); await page.keyboard.up('Control');
};

test('composer trigger swallows right-click, isolates keyboard/events/DOM/mutations, and requests post-close keyframe', opts, async () => {
  await withPage({}, async ({ page, log }) => {
    await page.goto(srv.base);
    await armed(page);
    await page.evaluate(() => {
      window.__pageSaw = { pointer: 0, keys: [] };
      for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'auxclick', 'contextmenu']) {
        window.addEventListener(t, () => { window.__pageSaw.pointer++; }, true);
      }
      for (const t of ['keydown', 'keyup', 'keypress']) {
        window.addEventListener(t, (e) => { window.__pageSaw.keys.push(`${t}:cap:${e.key}`); }, true);
        document.addEventListener(t, (e) => { window.__pageSaw.keys.push(`${t}:bub:${e.key}`); }, false);
      }
    });

    // Trigger on #b (at 20, 20)
    await commentClick(page, 30, 30);
    await page.waitForSelector('.np-card');
    assert.equal(await page.evaluate(() => window.__pageSaw.pointer), 0, 'right-click and contextmenu swallowed');

    // Type characters including host shortcuts (/ Space Enter), plus Backspace
    await page.keyboard.type('/hello ');
    await page.keyboard.press('Enter');
    await page.keyboard.type('world');
    await sleep(600); // > TYPE_IDLE_MS and > DWELL_KEYFRAME_MS to verify no type or dwell keyframe leaks

    // Move mouse over composer card and click inside textarea: still zero recorder events
    const box = await page.evaluate(() => {
      const card = document.querySelector('[data-nitpicker-ui="composer"]').shadowRoot.querySelector('.np-card');
      const r = card.getBoundingClientRect();
      return { x: r.left + 40, y: r.top + 40 };
    });
    await page.mouse.move(box.x, box.y);
    await page.mouse.click(box.x, box.y);
    const pointerBeforeRetrigger = await page.evaluate(() => window.__pageSaw.pointer);

    // Re-trigger while non-empty: keeps draft and shows inline warning (and swallows trigger gesture)
    await commentClick(page, 420, 320);
    const warn = await page.evaluate(() => {
      const w = document.querySelector('[data-nitpicker-ui="composer"]').shadowRoot.querySelector('.np-warning');
      return w.hidden ? null : w.textContent;
    });
    assert.equal(warn, 'Save or cancel this comment first');
    assert.equal(await page.evaluate(() => window.__pageSaw.pointer), pointerBeforeRetrigger, 're-trigger gesture swallowed');

    // Save via Ctrl+Enter
    await page.keyboard.press('Control+Enter');
    await page.waitForFunction(() => !document.querySelector('[data-nitpicker-ui="composer"]'));
    await sleep(200);

    const saw = await page.evaluate(() => window.__pageSaw);
    const nonModifierKeys = saw.keys.filter((k) => !/^(keydown|keyup):(cap|bub):(Control|Shift)$/.test(k));
    assert.deepEqual(nonModifierKeys, [], 'host page saw zero typed or shortcut keydown/keyup/keypress events');

    assert.equal(eventsOf(log, 'key').length, 0, 'no control key event recorded from composer');
    assert.equal(eventsOf(log, 'type').length, 0, 'no type event recorded from composer');
    assert.equal(eventsOf(log, 'down').length, 0, 'no mousedown recorded from composer');
    assert.equal(eventsOf(log, 'up').length, 0, 'no mouseup recorded from composer');

    const comments = eventsOf(log, 'comment');
    assert.equal(comments.length, 1);
    assert.equal(comments[0].text, '/hello \nworld');
    assert.equal(comments[0].vx, 30);
    assert.equal(comments[0].vy, 30);
    assert.ok(comments[0].submittedT >= comments[0].t);
    assert.ok(comments[0].stack.length >= 1);

    const kfs = log.filter((l) => l.msg.type === 'nitpicker-keyframe-request').map((l) => l.msg.why);
    assert.ok(kfs.includes('comment'), 'post-close comment keyframe requested');
    assert.equal(kfs.includes('dwell'), false, 'composer mount/unmount did not flip mutated for dwell');

    const els = records(log, 'elements').map((l) => l.msg.record);
    assert.equal(els.some((e) => e.idAttr === 'np-card' || e.path.includes('nitpicker')), false, 'no composer in elements.jsonl');
  });
});

test('composer header never leaks sensitive field text; empty re-trigger moves; DISARM and pagehide auto-commit once', opts, async () => {
  await withPage({}, async ({ page, log }) => {
    await page.goto(srv.base);
    await armed(page);

    // Trigger on sensitive contenteditable #ce (at 20, 140)
    await commentClick(page, 40, 150);
    const header1 = await page.evaluate(() => document.querySelector('[data-nitpicker-ui="composer"]').shadowRoot.querySelector('.np-target').textContent);
    assert.equal(header1.includes('s3cret'), false, 'sensitive field text never in composer header');
    assert.equal(header1, 'div');

    // Empty re-trigger moves to #b (at 20, 20)
    await commentClick(page, 30, 30);
    const header2 = await page.evaluate(() => document.querySelector('[data-nitpicker-ui="composer"]').shadowRoot.querySelector('.np-target').textContent);
    assert.equal(header2, 'button "B"');

    // DISARM with empty draft discards
    await page.evaluate(() => window.__nitDispatch({ type: 'nitpicker-disarm' }));
    await sleep(100);
    assert.equal(eventsOf(log, 'comment').length, 0);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-nitpicker-ui="composer"]'))), false);

    // Re-arm, type non-empty draft, DISARM auto-commits
    await page.evaluate(() => window.__nitDispatch({ type: 'nitpicker-arm' }));
    await sleep(200);
    await commentClick(page, 30, 30);
    await page.keyboard.type('committed on disarm');
    await page.evaluate(() => window.__nitDispatch({ type: 'nitpicker-disarm' }));
    await sleep(200);
    assert.deepEqual(eventsOf(log, 'comment').map((c) => c.text), ['committed on disarm']);

    // Re-arm, type non-empty draft, navigate (pagehide) auto-commits ONCE (no duplicate from flushPending + stop)
    await page.evaluate(() => window.__nitDispatch({ type: 'nitpicker-arm' }));
    await sleep(200);
    await commentClick(page, 30, 30);
    await page.keyboard.type('committed on pagehide');
    await page.evaluate(() => { location.href = '/next'; });
    await page.waitForURL(/\/next/);
    await sleep(400);
    assert.deepEqual(eventsOf(log, 'comment').map((c) => c.text), ['committed on disarm', 'committed on pagehide']);
  });
});
