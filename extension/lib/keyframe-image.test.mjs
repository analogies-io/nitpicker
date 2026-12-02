import test from 'node:test';
import assert from 'node:assert/strict';
import { toKeyframeImage } from './keyframe-image.js';
import { KEYFRAME_WEBP_QUALITY } from './config.js';

const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const WEBP = new Uint8Array([82, 73, 70, 70, 9, 9]);

test('a webp result replaces the png and the extension follows the type', async () => {
  let got;
  const encode = async (bytes, quality) => { got = { bytes, quality }; return new Blob([WEBP], { type: 'image/webp' }); };
  const r = await toKeyframeImage(PNG, encode);
  assert.equal(r.ext, 'webp');
  assert.deepEqual(r.bytes, WEBP);
  assert.equal(got.quality, KEYFRAME_WEBP_QUALITY);
  assert.deepEqual(got.bytes, PNG);
});

test('an encoder that throws keeps the png', async () => {
  const r = await toKeyframeImage(PNG, async () => { throw new Error('boom'); });
  assert.equal(r.ext, 'png');
  assert.deepEqual(r.bytes, PNG);
});

test('an encoder that returns another type (unsupported webp falls back to png) keeps the png', async () => {
  const r = await toKeyframeImage(PNG, async () => new Blob([PNG], { type: 'image/png' }));
  assert.equal(r.ext, 'png');
  assert.deepEqual(r.bytes, PNG);
});

test('a missing capture stays missing', async () => {
  assert.deepEqual(await toKeyframeImage(null, async () => { throw new Error('unused'); }), { bytes: null, ext: 'png' });
});
