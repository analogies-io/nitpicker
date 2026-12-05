import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { mkdtempSync, cpSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePng, decodePng, cropRect, cropImage, drawCrosshair } from './png.js';
import { writeCrops, planCrops } from './crops.js';
import { KEYFRAME_MIN_INTERVAL_MS } from '../extension/lib/config.js';
import { readBundle } from './bundle.js';
import { weave } from './weave.js';
import { validateBundle, BUNDLE_FILES } from '../extension/lib/schema.js';

// Pixel (x, y) = (x*3+y, x+y*5, x*y) mod 256: every neighbour differs, so each filter is exercised.
function pattern(width, height, channels) {
  const data = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * channels;
    data[o] = (x * 3 + y) & 255; data[o + 1] = (x + y * 5) & 255; data[o + 2] = (x * y) & 255;
    if (channels === 4) data[o + 3] = (x * 7 + y * 11) & 255;
  }
  return { width, height, channels, data };
}
function noise(width, height, channels) {
  let seed = 12345;
  const data = Uint8Array.from({ length: width * height * channels }, () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 16) & 255; });
  return { width, height, channels, data };
}
const px = (img, x, y) => Array.from(img.data.subarray((y * img.width + x) * img.channels, (y * img.width + x + 1) * img.channels));

for (const channels of [3, 4]) {
  for (const filterType of [0, 1, 2, 3, 4]) {
    test(`round trip, ${channels} channels, filter ${filterType}: exact pixels`, () => {
      const img = noise(37, 23, channels);
      const back = decodePng(encodePng(img, { filterType }));
      assert.equal(back.width, 37);
      assert.equal(back.channels, channels);
      assert.deepEqual(Array.from(back.data), Array.from(img.data));
    });
  }
}

// Independent reference filter (PNG spec wording) so that a mistake shared by encoder and decoder is caught.
function refRaw(img, type) {
  const { width, height, channels, data } = img, stride = width * channels, out = [];
  const pa = (a, b, c) => { const p = a + b - c, da = Math.abs(p - a), db = Math.abs(p - b), dc = Math.abs(p - c); return da <= db && da <= dc ? a : db <= dc ? b : c; };
  for (let y = 0; y < height; y++) {
    out.push(type);
    for (let i = 0; i < stride; i++) {
      const g = (yy, ii) => (yy < 0 || ii < 0 ? 0 : data[yy * stride + ii]);
      const a = g(y, i - channels), b = g(y - 1, i), c = g(y - 1, i - channels);
      out.push((data[y * stride + i] - [0, a, b, Math.floor((a + b) / 2), pa(a, b, c)][type] + 256) % 256);
    }
  }
  return Buffer.from(out);
}
for (const filterType of [0, 1, 2, 3, 4]) {
  test(`encoder output for filter ${filterType} matches the reference filter bytes`, () => {
    const img = noise(37, 23, 4);
    const png = encodePng(img, { filterType });
    const idat = png.subarray(png.indexOf('IDAT') + 4, png.indexOf('IEND') - 8);
    assert.ok(zlib.inflateSync(idat).equals(refRaw(img, filterType)));
  });
}

test('crop is the exact sub-rectangle and clamps at all four edges', () => {
  const img = pattern(100, 80, 3);
  const c = (cx, cy) => cropRect(100, 80, cx, cy, 40, 20);
  assert.deepEqual(c(50, 40), { x: 30, y: 30, w: 40, h: 20 });
  assert.deepEqual(c(0, 40), { x: 0, y: 30, w: 40, h: 20 });
  assert.deepEqual(c(100, 40), { x: 60, y: 30, w: 40, h: 20 });
  assert.deepEqual(c(50, 0), { x: 30, y: 0, w: 40, h: 20 });
  assert.deepEqual(c(50, 80), { x: 30, y: 60, w: 40, h: 20 });
  const crop = cropImage(img, c(100, 80));
  assert.equal(crop.width, 40);
  assert.deepEqual(px(crop, 0, 0), px(img, 60, 60));
  assert.deepEqual(px(crop, 39, 19), px(img, 99, 79));
});

test('an image smaller than the crop gives the whole axis', () => {
  assert.deepEqual(cropRect(30, 80, 15, 40, 40, 20), { x: 0, y: 30, w: 30, h: 20 });
});

test('crosshair paints red around the cursor and leaves its pixel', () => {
  const img = pattern(40, 40, 3);
  const centre = px(img, 20, 20);
  drawCrosshair(img, 20, 20, 10);
  assert.deepEqual(px(img, 20, 20), centre);
  assert.deepEqual(px(img, 25, 20), [255, 0, 0]);
  assert.deepEqual(px(img, 20, 12), [255, 0, 0]);
});

function withIhdr(buf, patch) {
  const out = Buffer.from(buf);
  patch(out.subarray(16, 29)); // IHDR data
  out.writeUInt32BE(zlib.crc32(out.subarray(12, 29)), 29);
  return out;
}
test('interlaced and 16-bit PNGs throw naming the format', () => {
  const png = encodePng(pattern(4, 4, 3));
  assert.throws(() => decodePng(withIhdr(png, (h) => { h[12] = 1; })), /interlaced/);
  assert.throws(() => decodePng(withIhdr(png, (h) => { h[8] = 16; })), /16-bit/);
  assert.throws(() => decodePng(withIhdr(png, (h) => { h[9] = 3; })), /colour type 3/);
});

const FIXTURE = new URL('../fixtures/bundle-ok/', import.meta.url).pathname;
function copyFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-crops-'));
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}
const OPTS = { minDwell: 400, minProb: 0.5 };

test('writeCrops on fixtures/bundle-ok writes 480 x 320 crops for segments with a hint and for markers', async () => {
  const dir = copyFixture();
  const bundle = readBundle(dir);
  const names = await writeCrops(bundle, weave(bundle, OPTS).analysis, dir);
  assert.deepEqual(names, ['s001', 's003', 'm001', 'm002']);
  assert.deepEqual(readdirSync(join(dir, 'crops')).sort(), ['m001.png', 'm002.png', 's001.png', 's003.png']);
  for (const n of names) {
    const img = decodePng(readFileSync(join(dir, 'crops', `${n}.png`)));
    assert.deepEqual([img.width, img.height], [480, 320], n);
  }
  // m001: marker at (520, 310) on keyframe 0002; the cursor pixel is the keyframe's img colour, crosshair arm is red.
  const m1 = decodePng(readFileSync(join(dir, 'crops', 'm001.png')));
  assert.deepEqual(px(m1, 240, 160), [40, 40, 60]);
  assert.deepEqual(px(m1, 240 + 5, 160), [255, 0, 0]);
});

test('dpr 2 gives a 960 x 640 crop', async () => {
  const dir = copyFixture();
  const env = readFileSync(join(dir, 'events.jsonl'), 'utf8').replace('"vw":1280,"vh":800,"dpr":1', '"vw":1280,"vh":800,"dpr":2');
  writeFileSync(join(dir, 'events.jsonl'), env);
  writeFileSync(join(dir, 'keyframes/0002.png'), encodePng({ width: 2560, height: 1600, channels: 3, data: new Uint8Array(2560 * 1600 * 3).fill(90) }));
  const bundle = readBundle(dir);
  await writeCrops(bundle, weave(bundle, OPTS).analysis, dir);
  const img = decodePng(readFileSync(join(dir, 'crops', 'm001.png')));
  assert.deepEqual([img.width, img.height], [960, 640]);
});

// A bundle whose keyframes are WebP (what the extension writes now).
const WEBP_FIXTURE = new URL('../fixtures/bundle-webp/', import.meta.url).pathname;
test('fixtures/bundle-webp validates and writeCrops decodes its WebP keyframes into red-crosshair PNG crops', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-crops-'));
  cpSync(WEBP_FIXTURE, dir, { recursive: true });
  const files = Object.fromEntries(BUNDLE_FILES.filter((f) => existsSync(join(dir, f))).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
  assert.deepEqual(validateBundle(files), []);
  assert.ok(readdirSync(join(dir, 'keyframes')).every((f) => f.endsWith('.webp')));
  const bundle = readBundle(dir);
  const names = await writeCrops(bundle, weave(bundle, OPTS).analysis, dir);
  assert.deepEqual(names, ['s001', 's003', 'm001', 'm002']);
  for (const n of names) {
    const img = decodePng(readFileSync(join(dir, 'crops', `${n}.png`)));
    assert.deepEqual([img.width, img.height], [480, 320], n);
  }
  const m1 = decodePng(readFileSync(join(dir, 'crops', 'm001.png')));
  assert.deepEqual(px(m1, 240 + 5, 160), [255, 0, 0]);
  // lossy: the flat colour under the cursor is the keyframe's, within the codec's error
  px(m1, 240 - 20, 160).forEach((v, i) => assert.ok(Math.abs(v - [40, 40, 60][i]) <= 6, `channel ${i}: ${v}`));
});

// PNG bundles never start a browser; the decoder is opened at the first WebP keyframe only.
test('a PNG-only bundle is cropped without opening the WebP decoder', async () => {
  const dir = copyFixture();
  const bundle = readBundle(dir);
  const openDecoder = async () => { throw new Error('browser must not start'); };
  const names = await writeCrops(bundle, weave(bundle, OPTS).analysis, dir, { openDecoder });
  assert.deepEqual(names, ['s001', 's003', 'm001', 'm002']);
});

test('a decoder that cannot start is one error naming the keyframe and the install command', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-crops-'));
  cpSync(WEBP_FIXTURE, dir, { recursive: true });
  const bundle = readBundle(dir);
  const openDecoder = async () => { throw new Error('no chromium'); };
  await assert.rejects(writeCrops(bundle, weave(bundle, OPTS).analysis, dir, { openDecoder }), /keyframes\/0001\.webp.*npx playwright install chromium/s);
});

test('an unknown keyframe extension is an error naming the file', async () => {
  const dir = copyFixture();
  const ev = readFileSync(join(dir, 'events.jsonl'), 'utf8').replace('keyframes/0002.png', 'keyframes/0002.gif');
  writeFileSync(join(dir, 'events.jsonl'), ev);
  const bundle = readBundle(dir);
  await assert.rejects(writeCrops(bundle, weave(bundle, OPTS).analysis, dir), /keyframes\/0002\.gif/);
});

test('the decoder closes its browser after writeCrops, also when a decode fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-crops-'));
  cpSync(WEBP_FIXTURE, dir, { recursive: true });
  const bundle = readBundle(dir);
  let closed = 0;
  const openDecoder = async () => ({ decode: async () => { throw new Error('bad image'); }, close: async () => { closed++; } });
  await assert.rejects(writeCrops(bundle, weave(bundle, OPTS).analysis, dir, { openDecoder }), /bad image/);
  assert.equal(closed, 1);
});

test('a marker whose own keyframe is missing does not take a much later marker keyframe', () => {
  const kf = (t, file, why = 'marker') => ({ k: 'keyframe', t, page: 1, why, file });
  const events = [kf(1000, 'keyframes/a.png', 'nav'), kf(60000, 'keyframes/late.png')];
  const marker = { id: 'm001', page: 1, t: 5000, vx: 10, vy: 10 };
  const plan = (evs) => planCrops({ samples: [], events: evs }, { segments: [], markers: [marker] });
  assert.equal(plan(events)[0].file, 'keyframes/a.png', 'falls back to the latest keyframe before the marker');
  const near = kf(5000 + KEYFRAME_MIN_INTERVAL_MS, 'keyframes/near.png');
  assert.equal(plan([...events.slice(0, 1), near, events[1]])[0].file, 'keyframes/near.png', 'its own keyframe within the window is used');
});

test('commentKeyframe picks clean post-close keyframe or falls back on scroll / missing / failed frame', () => {
  const kf = (t, file, why = 'comment') => ({ k: 'keyframe', t, page: 1, why, file });
  const scroll = (t, page = 1) => ({ k: 'scroll', t, page, x: 0, y: 200 });
  const c = { id: 'c001', page: 1, t: 5000, submittedT: 7000, vx: 100, vy: 120 };
  const plan = (evs, comment = c) => planCrops({ samples: [], events: evs }, { segments: [], markers: [], comments: [comment] });
  const base = [kf(2000, 'keyframes/pre.png', 'nav')];

  // Post-close clean keyframe within window (7000 .. 7000 + KEYFRAME_MIN_INTERVAL_MS + 1000)
  const clean = kf(7200, 'keyframes/post.png');
  assert.equal(plan([...base, clean])[0].file, 'keyframes/post.png');

  // Scroll while typing (c.t < scroll.t <= submittedT) -> fall back to pre-open keyframe
  assert.equal(plan([...base, scroll(6000), clean])[0].file, 'keyframes/pre.png');

  // Scroll during post-close throttle window (submittedT < scroll.t <= kf.t) -> fall back
  assert.equal(plan([...base, scroll(7100), clean])[0].file, 'keyframes/pre.png');

  // Scroll on a different page does not invalidate
  assert.equal(plan([...base, scroll(6000, 2), clean])[0].file, 'keyframes/post.png');

  // Failed post-close keyframe (file: '') -> fall back
  assert.equal(plan([...base, { k: 'keyframe', t: 7200, page: 1, why: 'comment', file: '', error: 'fail' }])[0].file, 'keyframes/pre.png');

  // Missing post-close keyframe within window (auto-committed or too late) -> fall back
  assert.equal(plan([...base, kf(7000 + KEYFRAME_MIN_INTERVAL_MS + 1001, 'keyframes/late.png')])[0].file, 'keyframes/pre.png');

  // Missing submittedT falls back to c.t window
  const noSub = { id: 'c002', page: 1, t: 5000, vx: 10, vy: 20 };
  assert.equal(plan([...base, kf(5200, 'keyframes/near.png')], noSub)[0].file, 'keyframes/near.png');
});

test('writeCrops renders crops/cNNN.png at 480x320 (1x) and 960x640 (2x) with red crosshair', async () => {
  const dir = copyFixture();
  const events = readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  events.push(
    { t: 12400, page: 2, k: 'comment', n: 1, vx: 520, vy: 310, stack: [{ id: 'e2-5', r: [500, 250, 400, 300] }], text: 'Check this', submittedT: 12600 },
    { t: 12700, page: 2, k: 'keyframe', file: 'keyframes/0004.png', why: 'comment' },
  );
  // keep timestamps valid; 12400 > 12200
  writeFileSync(join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const bundle = readBundle(dir);
  const names = await writeCrops(bundle, weave(bundle, OPTS).analysis, dir);
  assert.ok(names.includes('c001'));
  const c1 = decodePng(readFileSync(join(dir, 'crops', 'c001.png')));
  assert.deepEqual([c1.width, c1.height], [480, 320]);
  assert.deepEqual(px(c1, 240 + 5, 160), [255, 0, 0]);

  // DPR 2 test
  const dir2 = copyFixture();
  const env2 = readFileSync(join(dir2, 'events.jsonl'), 'utf8').replace('"vw":1280,"vh":800,"dpr":1', '"vw":1280,"vh":800,"dpr":2');
  const ev2 = env2.trim().split('\n').map((l) => JSON.parse(l));
  ev2.push(
    { t: 12400, page: 2, k: 'comment', n: 1, vx: 520, vy: 310, stack: [{ id: 'e2-5', r: [500, 250, 400, 300] }], text: 'Check this', submittedT: 12600 },
    { t: 12700, page: 2, k: 'keyframe', file: 'keyframes/0004.png', why: 'comment' },
  );
  writeFileSync(join(dir2, 'events.jsonl'), ev2.map((e) => JSON.stringify(e)).join('\n') + '\n');
  writeFileSync(join(dir2, 'keyframes/0004.png'), encodePng({ width: 2560, height: 1600, channels: 3, data: new Uint8Array(2560 * 1600 * 3).fill(80) }));
  const bundle2 = readBundle(dir2);
  await writeCrops(bundle2, weave(bundle2, OPTS).analysis, dir2);
  const c1_2x = decodePng(readFileSync(join(dir2, 'crops', 'c001.png')));
  assert.deepEqual([c1_2x.width, c1_2x.height], [960, 640]);
});
