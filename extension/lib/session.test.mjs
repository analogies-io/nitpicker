import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSessionBuffer } from './session.js';

const FIX = new URL('../../fixtures/bundle-ok/', import.meta.url);
const jl = (f) => readFileSync(new URL(f, FIX), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const session = JSON.parse(readFileSync(new URL('session.json', FIX), 'utf8'));

test('records arriving out of order are stable-sorted, markers numbered, keyframes named; the bundle validates', () => {
  const buf = createSessionBuffer();
  for (const e of jl('elements.jsonl')) buf.add('elements', e);
  for (const s of [...jl('samples.jsonl')].reverse()) buf.add('samples', s);
  for (const s of jl('storage.jsonl')) buf.add('storage', s);
  const events = jl('events.jsonl').filter((e) => e.k !== 'keyframe').reverse();
  for (const e of events) buf.add('events', e.k === 'marker' ? { ...e, n: 0 } : e);
  buf.addKeyframe({ t: 12200, page: 2, why: 'nav' }, new Uint8Array([1]));
  buf.addKeyframe({ t: 100, page: 1, why: 'nav' }, new Uint8Array([2]));
  buf.addKeyframe({ t: 8000, page: 1, why: 'scroll', error: 'capture failed' }, null);
  const { files, errors } = buf.build(session, new Blob(['a']));
  assert.deepEqual(errors, []);
  const get = (p) => files.find((f) => f.path === p);
  const evs = get('events.jsonl').data.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(evs.filter((e) => e.k === 'marker').map((e) => e.n), [1, 2]);
  assert.deepEqual(evs.filter((e) => e.k === 'keyframe').map((e) => e.file), ['keyframes/0001.png', '', 'keyframes/0002.png']);
  assert.deepEqual(get('keyframes/0001.png').data, new Uint8Array([2]));
  const ts = evs.map((e) => e.t);
  assert.deepEqual(ts, [...ts].sort((a, b) => a - b));
  assert.ok(get('audio.webm'));
});

test('equal t keep arrival order (stable sort)', () => {
  const buf = createSessionBuffer();
  buf.add('events', { t: 5, page: 1, k: 'scroll', x: 1, y: 0 });
  buf.add('events', { t: 5, page: 1, k: 'scroll', x: 2, y: 0 });
  const { files } = buf.build(session, new Blob([]));
  const xs = files.find((f) => f.path === 'events.jsonl').data.trim().split('\n').map((l) => JSON.parse(l).x);
  assert.deepEqual(xs, [1, 2]);
});

test('the keyframe file name takes the extension given with the bytes; no extension means png', () => {
  const buf = createSessionBuffer();
  buf.addKeyframe({ t: 1, page: 1, why: 'nav' }, new Uint8Array([1]), 'webp');
  buf.addKeyframe({ t: 2, page: 1, why: 'nav' }, new Uint8Array([2]), 'png');
  buf.addKeyframe({ t: 3, page: 1, why: 'nav' }, new Uint8Array([3]));
  const { files } = buf.build(session, new Blob([]));
  const evs = files.find((f) => f.path === 'events.jsonl').data.trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(evs.filter((e) => e.k === 'keyframe').map((e) => e.file), ['keyframes/0001.webp', 'keyframes/0002.png', 'keyframes/0003.png']);
  assert.ok(files.find((f) => f.path === 'keyframes/0001.webp'));
});
