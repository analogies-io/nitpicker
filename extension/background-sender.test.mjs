// Who may send the worker's messages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MSG, KEYS, wait, until, ticks, load, message, docSender, pageOfExtension, offscreen, recording, click, types } from './background-harness.mjs';

test('control messages are refused from a content script, accepted from extension pages', async () => {
  const c = await load();
  for (const type of [MSG.TOGGLE, MSG.DOWNLOAD, MSG.SAVE_AGAIN, MSG.KEEPALIVE]) {
    const reply = await message(c, { type, url: 'https://evil.example/x', filename: 'x.zip', tab: { id: 1, url: 'https://site.example/' } }, docSender());
    assert.equal(reply?.ok, false, `${type} from a content script`);
  }
  assert.deepEqual(c._downloads, [], 'nothing downloaded');
  assert.deepEqual(types(c, MSG.REC_START, MSG.SAVE_BUNDLE), [], 'nothing started or saved');
  assert.equal(await message(c, { type: MSG.KEEPALIVE }, offscreen), true, 'offscreen keepalive accepted');
  assert.equal((await message(c, { type: MSG.DOWNLOAD, url: 'blob:x', filename: 'x.zip' }, offscreen)).ok, true, 'offscreen document');
  assert.equal(c._downloads.length, 1);
  assert.equal((await message(c, { type: MSG.SAVE_AGAIN }, pageOfExtension)).ok, true, 'options page open in a tab');
  await message(c, { type: MSG.TOGGLE, tab: { id: 1, url: 'https://site.example/' } }, pageOfExtension);
  assert.equal(types(c, MSG.REC_START).length, 1, 'the test hook still starts a recording');
});

test('recording mode propagation: offscreen reasons, REC/TXT badge, title, and refusal without mic', async () => {
  const c = await load();
  c.offscreen.hasDocument = async () => false;
  delete c._data.local[KEYS.TEST_MODE];

  // Unset RECORD_VOICE defaults to true: missing mic refuses without creating offscreen
  await click(c);
  await until(() => c._badges.includes('ERR'));
  assert.equal(c._data.session[KEYS.START_PROBLEM]?.kind, 'mic');
  assert.match(c._titles.at(-1), /grant the microphone or switch to comments-only in Options/);
  assert.equal(c._offscreenCreates.length, 0);

  // Switch to comments-only (recordVoice: false): starts without mic, TXT badge, both offscreen reasons
  c._data.local[KEYS.RECORD_VOICE] = false;
  await click(c);
  await until(() => c._data.session[KEYS.SESSION]?.recording === true);
  assert.equal(c._offscreenCreates.length, 1);
  assert.deepEqual(c._offscreenCreates[0].reasons, ['USER_MEDIA', 'BLOBS']);
  assert.equal(c._sent.find((m) => m.type === MSG.REC_START)?.recordVoice, false);
  assert.equal(c._data.session[KEYS.SESSION].recordVoice, false);
  assert.equal(c._badges.at(-1), 'TXT');
  assert.equal(c._titles.at(-1), 'Nitpicker: recording (comments only) — click to stop');

  // Stop, then start voice + comments mode
  await click(c);
  await until(() => c._data.session[KEYS.SESSION]?.recording === false);
  c._data.local[KEYS.RECORD_VOICE] = true;
  c._data.local[KEYS.MIC_GRANTED] = true;
  await click(c);
  await until(() => c._data.session[KEYS.SESSION]?.recording === true);
  assert.equal(c._sent.filter((m) => m.type === MSG.REC_START).at(-1)?.recordVoice, true);
  assert.equal(c._data.session[KEYS.SESSION].recordVoice, true);
  assert.equal(c._badges.at(-1), 'REC');
  assert.equal(c._titles.at(-1), 'Nitpicker: recording (voice + comments) — click to stop');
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

