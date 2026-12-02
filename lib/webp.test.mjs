import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openWebpDecoder } from './webp.js';

const KF = new URL('../fixtures/bundle-webp/keyframes/', import.meta.url);

test('decodeWebp returns the file\'s own width and height and RGB pixels', async () => {
  const bytes = readFileSync(new URL('0001.webp', KF));
  const dec = await openWebpDecoder();
  try {
    const img = await dec.decode(bytes);
    // VP8X header: canvas width - 1 and height - 1 as 24-bit little-endian at bytes 24 and 27
    assert.equal(bytes.toString('latin1', 12, 16), 'VP8X');
    assert.deepEqual([img.width, img.height], [1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3)]);
    assert.deepEqual([img.width, img.height], [1280, 800]);
    assert.equal(img.channels, 3);
    assert.equal(img.data.length, 1280 * 800 * 3);
    // the fixture's flat page colour (235, 240, 250), within the codec's error
    [235, 240, 250].forEach((v, i) => assert.ok(Math.abs(img.data[i] - v) <= 6, `channel ${i}: ${img.data[i]}`));
  } finally {
    await dec.close();
  }
});

test('bytes that are not an image reject', async () => {
  const dec = await openWebpDecoder();
  try {
    await assert.rejects(dec.decode(Buffer.from('not an image')));
  } finally {
    await dec.close();
  }
});
