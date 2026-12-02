// stop and the keyframe timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MSG, KEYS, wait, ticks, load, message, docSender, pageOfExtension, offscreen, recording, click, types } from './background-harness.mjs';

test('F6a: a marker keyframe requested just before stop reaches the offscreen document before the stop message', async () => {
  const c = await load();
  recording(c, { lastKeyframeAt: Date.now() - 200 }); // a scroll keyframe 200 ms ago
  await message(c, { type: MSG.KEYFRAME_REQUEST, why: 'marker', page: 1 }, docSender());
  click(c); // stop at once
  await wait(1200);
  assert.deepEqual(types(c, MSG.KEYFRAME, MSG.REC_STOP), [MSG.KEYFRAME, MSG.REC_STOP]);
});

test('F6a2: stop waits for a keyframe whose capture is in flight', async () => {
  const c = await load({ captureMs: 150 });
  recording(c);
  await message(c, { type: MSG.KEYFRAME_REQUEST, why: 'marker', page: 1 }, docSender());
  await wait(60); // the capture has started
  click(c);
  await wait(500);
  assert.deepEqual(types(c, MSG.KEYFRAME, MSG.REC_STOP), [MSG.KEYFRAME, MSG.REC_STOP]);
});

test('F6b: no keyframe timer of the stopped session fires into a new session', async () => {
  const c = await load();
  recording(c, { lastKeyframeAt: Date.now() - 200 });
  await message(c, { type: MSG.KEYFRAME_REQUEST, why: 'marker', page: 7 }, docSender());
  click(c); // stop
  await wait(150);
  click(c); // start again within the second
  await wait(1300);
  const starts = c._sent.findIndex((m) => m.type === MSG.REC_START);
  assert.ok(starts >= 0, 'the new session started');
  assert.deepEqual(c._sent.slice(starts).filter((m) => m.type === MSG.KEYFRAME), [], 'nothing of the old session reaches the new one');
});
