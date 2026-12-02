// A tab that was open when recording started is never recorded, even when Chromium names the recorded tab as its
// opener (tabs created from the active tab, by window.open before the recording or by an automation, carry it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MSG, KEYS, until, load, message, docSender, click } from './background-harness.mjs';

const helloFrom = (c, tabId, openerTabId) => message(c, { type: MSG.HELLO }, { tab: { id: tabId, url: 'https://site.example/', openerTabId }, frameId: 0 });

test('a tab open at start is not recorded through its openerTabId; a tab opened afterwards is', async () => {
  const c = await load();
  const started = { id: 1, url: 'https://site.example/', active: true, windowId: 1 };
  const earlier = { id: 2, url: 'https://site.example/second', active: false, windowId: 1, openerTabId: 1 };
  c.tabs.query = async () => [started, earlier];
  await click(c);
  await until(() => c._data.session[KEYS.SESSION]?.recording);
  assert.equal((await helloFrom(c, 2, 1)).armed, false, 'a tab open at start, opener is the recorded tab');
  assert.equal((await helloFrom(c, 3, 1)).armed, true, 'a tab opened by the recorded tab after the start');
  assert.equal((await helloFrom(c, 4, 2)).armed, false, 'a tab opened by a tab that is not recorded');
  assert.equal((await helloFrom(c, 1, undefined)).armed, true, 'the recorded tab');
  assert.equal((await helloFrom(c, 2, 1)).armed, false, 'still not recorded on a later document');
});
