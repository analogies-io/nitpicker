// Who may send the worker's messages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MSG, KEYS, wait, ticks, load, message, docSender, pageOfExtension, offscreen, recording, click, types } from './background-harness.mjs';

test('control messages are refused from a content script, accepted from extension pages', async () => {
  const c = await load();
  for (const type of [MSG.TOGGLE, MSG.DOWNLOAD, MSG.SAVE_AGAIN]) {
    const reply = await message(c, { type, url: 'https://evil.example/x', filename: 'x.zip', tab: { id: 1, url: 'https://site.example/' } }, docSender());
    assert.equal(reply?.ok, false, `${type} from a content script`);
  }
  assert.deepEqual(c._downloads, [], 'nothing downloaded');
  assert.deepEqual(types(c, MSG.REC_START, MSG.SAVE_BUNDLE), [], 'nothing started or saved');
  assert.equal((await message(c, { type: MSG.DOWNLOAD, url: 'blob:x', filename: 'x.zip' }, offscreen)).ok, true, 'offscreen document');
  assert.equal(c._downloads.length, 1);
  assert.equal((await message(c, { type: MSG.SAVE_AGAIN }, pageOfExtension)).ok, true, 'options page open in a tab');
  await message(c, { type: MSG.TOGGLE, tab: { id: 1, url: 'https://site.example/' } }, pageOfExtension);
  assert.equal(types(c, MSG.REC_START).length, 1, 'the test hook still starts a recording');
});

test('a keyframe is requested only by the top frame of a recorded tab', async () => {
  const c = await load();
  recording(c);
  const req = (sender) => message(c, { type: MSG.KEYFRAME_REQUEST, why: 'marker', page: 1 }, sender);
  await req(docSender(2)); // a tab the session does not know
  await req(docSender(1, { frameId: 3 })); // a subframe
  await req({}); // no tab at all
  await wait(1200);
  assert.deepEqual(types(c, MSG.KEYFRAME), []);
  await req(docSender(1));
  await wait(100);
  assert.deepEqual(types(c, MSG.KEYFRAME), [MSG.KEYFRAME]);
});

