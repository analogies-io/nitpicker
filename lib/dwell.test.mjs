import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDwell } from './dwell.js';

// s(t, id, page) builds a sample whose stack top is `id` (null: cursor outside the page).
const s = (t, id, page = 1) => ({ t, page, stack: id ? [{ id, r: [0, 0, 1, 1] }] : [] });
const nav = (t, page) => ({ t, page, k: 'nav', url: 'u', title: '', tab: 1 });
const run = (samples, { events = [], durationMs = 5000, minDwell = 400 } = {}) =>
  computeDwell({ samples, events, durationMs, minDwell }).map(({ id, from, to }) => [id, from, to]);

test('A 1000 ms then B 200 ms gives one A interval', () => {
  assert.deepEqual(run([s(0, 'A'), s(1000, 'B'), s(1200, null)], { durationMs: 1200 }).slice(0, 1), [['A', 0, 1200]]);
  assert.deepEqual(run([s(0, 'A'), s(1000, 'B')], { durationMs: 1200 }), [['A', 0, 1200]]);
});

test('A then B 500 ms: B counts from its arrival', () => {
  assert.deepEqual(run([s(0, 'A'), s(1000, 'B')], { durationMs: 1500 }), [['A', 0, 1000], ['B', 1000, 1500]]);
});

test('A, B 200 ms, C 600 ms: A holds until C arrives', () => {
  assert.deepEqual(run([s(0, 'A'), s(1000, 'B'), s(1200, 'C')], { durationMs: 1800 }), [['A', 0, 1200], ['C', 1200, 1800]]);
});

test('A, B 200 ms, A merges into one interval', () => {
  assert.deepEqual(run([s(0, 'A'), s(1000, 'B'), s(1200, 'A')], { durationMs: 2000 }), [['A', 0, 2000]]);
});

test('leaving the page for 200 ms is dropped', () => {
  assert.deepEqual(run([s(0, 'A'), s(1000, null), s(1200, 'B')], { durationMs: 2000 }), [['A', 0, 1200], ['B', 1200, 2000]]);
});

test('leaving the page for long enough is a null interval', () => {
  assert.deepEqual(run([s(0, 'A'), s(1000, null), s(2000, 'B')], { durationMs: 3000 }), [['A', 0, 1000], [null, 1000, 2000], ['B', 2000, 3000]]);
});

test('a nav ends the interval', () => {
  const out = computeDwell({ samples: [s(0, 'A'), s(1000, 'B', 2)], events: [nav(800, 2)], durationMs: 2000, minDwell: 400 });
  assert.deepEqual(out.map(({ id, from, to, page }) => [id, from, to, page]), [['A', 0, 800, 1], ['B', 1000, 2000, 2]]);
});

test('a short first visit on a new page has no previous element to continue', () => {
  const out = computeDwell({ samples: [s(0, 'A'), s(1000, 'B', 2), s(1100, 'C', 2)], events: [nav(900, 2)], durationMs: 2000, minDwell: 400 });
  assert.deepEqual(out.map(({ id, from, to }) => [id, from, to]), [['A', 0, 900], ['C', 1100, 2000]]);
});

test('threshold 100 and 400 give different intervals on the same samples', () => {
  const samples = [s(0, 'A'), s(1000, 'B'), s(1200, 'C')];
  assert.deepEqual(run(samples, { durationMs: 1800, minDwell: 100 }), [['A', 0, 1000], ['B', 1000, 1200], ['C', 1200, 1800]]);
  assert.deepEqual(run(samples, { durationMs: 1800, minDwell: 400 }), [['A', 0, 1200], ['C', 1200, 1800]]);
});

test('same element over several samples is one interval; the last visit runs to the end', () => {
  assert.deepEqual(run([s(0, 'A'), s(300, 'A'), s(900, 'B')], { durationMs: 1000 }), [['A', 0, 1000]]);
});
