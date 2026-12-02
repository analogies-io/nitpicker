import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, cpSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTime, stateAt } from './at.js';
import { readBundle } from './bundle.js';
import { weave } from './weave.js';
import { writeCrops } from './crops.js';
import { zipOfDir } from './zip-of-dir.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const BIN = join(ROOT, 'bin/at');
const OK = join(ROOT, 'fixtures/bundle-ok');
const run = (...args) => spawnSync(BIN, args, { encoding: 'utf8' });
const expected = (name) => JSON.parse(readFileSync(join(OK, name), 'utf8'));

test('parseTime accepts [h:]mm:ss[.d] and seconds', () => {
  assert.equal(parseTime('00:05.0'), 5000);
  assert.equal(parseTime('01:02.5'), 62500);
  assert.equal(parseTime('1:02:03.4'), 3723400);
  assert.equal(parseTime('5'), 5000);
  assert.equal(parseTime('5.25'), 5250);
  for (const bad of ['', 'abc', '1:2:3:4', '-1', '00:61.0', '5s']) assert.equal(parseTime(bad), null, bad);
});

test('bin/at fixtures/bundle-ok 00:05.0 equals its expected JSON', () => {
  const r = run(OK, '00:05.0');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), expected('at-00-05.0.expected.json'));
  assert.equal(r.stdout.trim().split('\n').length, 1, 'compact: one line');
});

test('bin/at in a nav gap (page 2 before its first sample) equals its expected JSON', () => {
  const r = run(OK, '00:12.1');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), expected('at-gap.expected.json'));
});

test('a copy of the bundle with crops reports the crop path of the segment', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-at-'));
  cpSync(OK, dir, { recursive: true });
  const bundle = readBundle(dir);
  await writeCrops(bundle, weave(bundle, { minDwell: 400, minProb: 0.5 }).analysis, dir);
  const out = JSON.parse(run(dir, '00:05.0').stdout);
  assert.equal(out.crop, 'crops/s001.png');
  assert.equal(out.segment.id, 's001');
});

test('no time argument exits 2 with the usage line', () => {
  const r = run(OK);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^usage: bin\/at <bundle \| bundle\.zip> <time> \[--min-dwell ms\]/);
});

test('a bad time exits 2; a missing bundle exits 1', () => {
  assert.equal(run(OK, 'xx').status, 2);
  assert.equal(run(join(ROOT, 'fixtures/nope'), '00:01.0').status, 1);
});

test('typed: type events within 3 s before to 1 s after the moment, none outside', () => {
  const b = readBundle(OK);
  const ev = b.events.find((e) => e.k === 'type' && e.inputType === 'text');
  ev.chars = 5;
  ev.text = 'hello';
  const at = (t) => stateAt(b, t, { minDwell: 400 }).typed;
  const inside = at(8000);
  assert.deepEqual(inside.map((x) => [x.t, x.inputType, x.chars, x.text]), [[7000, 'text', 5, 'hello'], [7500, 'password', null, undefined]]);
  assert.equal(inside[0].el.id, 'e1-31');
  assert.equal(inside[0].el.ariaLabel, 'Adres e-mail');
  assert.equal(inside[0].name, 'email');
  assert.equal('text' in inside[1], false);
  assert.deepEqual(at(2000), []);
  assert.deepEqual(at(12000), []);
  assert.deepEqual(at(5900).map((x) => x.t), [], 'a type event 1.1 s after the moment is outside');
  assert.deepEqual(at(6100).map((x) => x.t), [7000], 'one 0.9 s after is inside');
});

test('typed: a checkbox event carries checked and no text', () => {
  const b = readBundle(OK);
  const ev = b.events.find((e) => e.k === 'type' && e.inputType === 'text');
  Object.assign(ev, { inputType: 'checkbox', chars: 0, checked: false });
  const [first] = stateAt(b, 8000, { minDwell: 400 }).typed;
  assert.equal(first.checked, false);
  assert.equal('text' in first, false);
});

async function bundleWithCrops() {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-at-'));
  cpSync(OK, dir, { recursive: true });
  const bundle = readBundle(dir);
  await writeCrops(bundle, weave(bundle, { minDwell: 400, minProb: 0.5 }).analysis, dir);
  return { dir, bundle };
}

test('crop: a moment at a marker reports the marker crop, inside a segment or not', async () => {
  const { dir, bundle } = await bundleWithCrops();
  const inSeg = stateAt(bundle, 5100, { minDwell: 400 }, dir);
  assert.equal(inSeg.segment?.id, 's001');
  assert.equal(inSeg.crop, 'crops/m001.png');
  // the same marker with the speech removed: the m013 case (marker with no speech)
  const noSpeech = stateAt({ ...bundle, words: { segments: [] } }, 5100, { minDwell: 400 }, dir);
  assert.equal(noSpeech.segment, null);
  assert.equal(noSpeech.crop, 'crops/m001.png');
  assert.equal(stateAt(bundle, 5000, { minDwell: 400 }, dir).crop, 'crops/s001.png', 'no marker: segment crop as before');
});

test('--markers: one short line per marker, compact', async () => {
  const { dir } = await bundleWithCrops();
  const r = run(dir, '--markers');
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 2);
  const cols = lines[0].split('\t');
  assert.equal(cols[0], 'm001');
  assert.equal(cols[1], '00:05.1');
  assert.equal(cols[2], 'http://localhost:9002/');
  assert.equal(cols[3], 'e1-20');
  assert.equal(cols[7], 'crops/m001.png');
  assert.equal(cols[8], 's001');
  assert.ok(lines.every((l) => l.length < 400));
  assert.equal(run(OK, '--markers', '00:05.0').status, 2);
});

test('bin/at <zip> gives the same stdout as on the directory and keeps stdout clean', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nitpicker-root-'));
  const zip = join(root, 'b1.zip');
  writeFileSync(zip, await zipOfDir(OK, 'b1'));
  const env = { ...process.env, NITPICKER_ROOT: root };
  const viaZip = spawnSync(BIN, [zip, '00:05.0'], { encoding: 'utf8', env });
  assert.equal(viaZip.status, 0, viaZip.stderr);
  assert.match(viaZip.stderr, /^unpacked to /);
  assert.deepEqual(JSON.parse(viaZip.stdout), JSON.parse(run(OK, '00:05.0').stdout));
  const markers = spawnSync(BIN, [zip, '--markers'], { encoding: 'utf8', env });
  assert.equal(markers.status, 1, 'second run: the target exists');
  assert.equal(markers.stdout, '');
  assert.equal(spawnSync(BIN, [join(root, '.feedback/b1'), '--markers'], { encoding: 'utf8', env }).stdout, run(OK, '--markers').stdout);
  rmSync(root, { recursive: true });
});
