// Session state is written one task at a time; toggle is not re-entrant.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MSG, KEYS, wait, until, ticks, load, message, docSender, pageOfExtension, offscreen, recording, click, types } from './background-harness.mjs';

test('two toolbar clicks during one start open one recording; a click during stop is ignored', async () => {
  const c = await load();
  click(c);
  await ticks(3);
  click(c);
  await wait(300);
  assert.equal(types(c, MSG.REC_START).length, 1);
  assert.equal(c._data.session[KEYS.SESSION].recording, true, 'the second click did not stop it');
  click(c);
  await ticks(2);
  click(c); // while the first is stopping
  await wait(300);
  assert.equal(types(c, MSG.REC_STOP).length, 1);
  assert.equal(types(c, MSG.REC_START).length, 1, 'the click during stop did not start a new recording');
});

test('a keyframe overlapping hello cannot hand two documents the same page index', async () => {
  const hits = [];
  for (let offset = 0; offset <= 12; offset++) {
    const c = await load();
    recording(c);
    message(c, { type: MSG.KEYFRAME_REQUEST, why: 'scroll', page: 1 }, docSender());
    await ticks(offset);
    const first = await message(c, { type: MSG.HELLO }, docSender());
    await wait(30);
    const second = await message(c, { type: MSG.HELLO }, docSender());
    if (first.page === second.page) hits.push({ offset, first: first.page, second: second.page });
  }
  assert.deepEqual(hits, []);
});

test('F9c: hello arriving while a keyframe sits between its checks and its state write', async () => {
  const hits = [];
  for (let tg = 0; tg <= 6; tg++) for (let delay = 0; delay <= 6; delay++) {
    const c = await load({ tabsGetTicks: tg });
    recording(c);
    let first;
    c._onTabsGet = () => { ticks(delay).then(() => { first = message(c, { type: MSG.HELLO }, docSender()); }); };
    message(c, { type: MSG.KEYFRAME_REQUEST, why: 'scroll', page: 1 }, docSender());
    await until(() => first);
    const a = await first;
    const b = await message(c, { type: MSG.HELLO }, docSender());
    if (a.page === b.page) hits.push({ tabsGetTicks: tg, delay, pages: [a.page, b.page] });
  }
  assert.deepEqual(hits, []);
});

test('F9d: stop arriving while a keyframe sits between its checks and its state write leaves recording false', async () => {
  const hits = [];
  for (let tg = 0; tg <= 6; tg++) for (let delay = 0; delay <= 6; delay++) {
    const c = await load({ tabsGetTicks: tg });
    recording(c);
    c._onTabsGet = () => { ticks(delay).then(() => click(c)); };
    message(c, { type: MSG.KEYFRAME_REQUEST, why: 'scroll', page: 1 }, docSender());
    await until(() => types(c, MSG.REC_STOP).length); // stop has written its state
    if (c._data.session[KEYS.SESSION].recording) hits.push({ tabsGetTicks: tg, delay });
  }
  assert.deepEqual(hits, []);
});

