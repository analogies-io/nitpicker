import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, cpSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTime, stateAt, markerLines, commentLines } from './at.js';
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

test('stateAt().comment and crop precedence (cNNN > mNNN > sNNN > null) including missing cNNN fallback and synthetic no-dir', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-at-c-'));
  cpSync(OK, dir, { recursive: true });
  const events = readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  // Add a comment sharing the 00:05.1 tenth-of-a-second bucket with m001 and s001, and a second comment without submittedT at 15000
  events.push(
    { t: 5150, page: 1, k: 'comment', n: 1, vx: 525, vy: 315, stack: [{ id: 'e1-20', r: [500, 250, 400, 300] }], text: 'Same bucket\nas m001', submittedT: 5250 },
    { t: 15000, page: 2, k: 'comment', n: 2, vx: 100, vy: 100, stack: [], text: 'No submittedT' },
  );
  events.sort((a, b) => a.t - b.t);
  writeFileSync(join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const bundle = readBundle(dir);
  await writeCrops(bundle, weave(bundle, { minDwell: 400, minProb: 0.5 }).analysis, dir);

  // When crops/c001.png exists, it wins over m001 and s001
  const at51 = stateAt(bundle, 5120, { minDwell: 400 }, dir);
  assert.equal(at51.crop, 'crops/c001.png');
  assert.equal(at51.comment.id, 'c001');
  assert.equal(at51.comment.t, 5150);
  assert.equal(at51.comment.submittedT, 5250);
  assert.equal(at51.comment.vx, 525);
  assert.equal(at51.comment.vy, 315);
  assert.equal(at51.comment.text, 'Same bucket\nas m001');
  assert.equal(at51.comment.stack.length, 1);
  assert.equal(at51.comment.stack[0].id, 'e1-20');
  assert.equal(at51.comment.stack[0].tag, 'img');

  // Missing submittedT yields submittedT: null
  const at15 = stateAt(bundle, 15000, { minDwell: 400 }, dir);
  assert.equal(at15.comment.id, 'c002');
  assert.equal(at15.comment.submittedT, null);

  // Removing crops/c001.png falls back to crops/m001.png
  rmSync(join(dir, 'crops/c001.png'));
  assert.equal(stateAt(bundle, 5120, { minDwell: 400 }, dir).crop, 'crops/m001.png');

  // Removing crops/m001.png falls back to crops/s001.png
  rmSync(join(dir, 'crops/m001.png'));
  assert.equal(stateAt(bundle, 5120, { minDwell: 400 }, dir).crop, 'crops/s001.png');

  // Synthetic bundle without dir never throws
  const synthetic = { ...bundle, dir: undefined };
  assert.equal(stateAt(synthetic, 5120, { minDwell: 400 }, undefined).crop, null);
  assert.equal(markerLines(synthetic, { minDwell: 400 }, undefined)[0].split('\t')[7], '');
  assert.equal(commentLines(synthetic, { minDwell: 400 }, undefined)[0].split('\t')[7], '');
  rmSync(dir, { recursive: true });
});

test('markerLines and commentLines check their own crop file directly even in the same 0.1 s bucket', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-at-lines-'));
  cpSync(OK, dir, { recursive: true });
  const events = readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const longText = `Line1\tTabbed\n${'x'.repeat(90)}`;
  events.push(
    { t: 5150, page: 1, k: 'comment', n: 1, vx: 525, vy: 315, stack: [{ id: 'e1-20', r: [500, 250, 400, 300] }], text: longText, submittedT: 5250 },
    { t: 15000, page: 2, k: 'comment', n: 2, vx: 100, vy: 100, stack: [], text: 'Empty stack comment' },
  );
  events.sort((a, b) => a.t - b.t);
  writeFileSync(join(dir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const bundle = readBundle(dir);
  await writeCrops(bundle, weave(bundle, { minDwell: 400, minProb: 0.5 }).analysis, dir);

  // markerLines still reports crops/m001.png (not crops/c001.png)
  const mCols = markerLines(bundle, { minDwell: 400 }, dir)[0].split('\t');
  assert.equal(mCols[0], 'm001');
  assert.equal(mCols[7], 'crops/m001.png');

  // commentLines: 10 TSV columns, tabs/newlines collapsed and clipped to 80 chars, empty stack -> empty element cols
  const cLines = commentLines(bundle, { minDwell: 400 }, dir);
  assert.equal(cLines.length, 2);
  const c1 = cLines[0].split('\t');
  assert.equal(c1.length, 10);
  assert.equal(c1[0], 'c001');
  assert.equal(c1[1], '00:05.1');
  assert.equal(c1[2], 'http://localhost:9002/');
  assert.equal(c1[3], 'e1-20');
  assert.equal(c1[4], 'img');
  assert.equal(c1[5], '');
  assert.equal(c1[6], '[data-section="hero"] > img');
  assert.equal(c1[7], 'crops/c001.png');
  assert.equal(c1[8], 's001');
  assert.equal(c1[9].length, 80);
  assert.ok(c1[9].startsWith('Line1 Tabbed ') && c1[9].endsWith('…'));

  const c2 = cLines[1].split('\t');
  assert.equal(c2.length, 10);
  assert.equal(c2[0], 'c002');
  assert.equal(c2[3], '');
  assert.equal(c2[4], '');
  assert.equal(c2[5], '');
  assert.equal(c2[6], '');
  assert.equal(c2[7], 'crops/c002.png');
  assert.equal(c2[8], 's003');
  assert.equal(c2[9], 'Empty stack comment');

  // When c001.png is deleted, commentLines reports '' for c001's crop
  rmSync(join(dir, 'crops/c001.png'));
  assert.equal(commentLines(bundle, { minDwell: 400 }, dir)[0].split('\t')[7], '');

  // CLI --comments on dir and .zip
  const cliDir = run(dir, '--comments');
  assert.equal(cliDir.status, 0, cliDir.stderr);
  assert.equal(cliDir.stdout.trim().split('\n').length, 2);

  // CLI --comments with 0 comments exits 0 with empty stdout
  const zero = run(OK, '--comments');
  assert.equal(zero.status, 0, zero.stderr);
  assert.equal(zero.stdout, '');

  // CLI --comments works on .zip
  const root = mkdtempSync(join(tmpdir(), 'nitpicker-at-zip-'));
  const zip = join(root, 'bc.zip');
  writeFileSync(zip, await zipOfDir(dir, 'bc'));
  const cliZip = spawnSync(BIN, [zip, '--comments'], { encoding: 'utf8', env: { ...process.env, NITPICKER_ROOT: root } });
  assert.equal(cliZip.status, 0, cliZip.stderr);
  assert.equal(cliZip.stdout, cliDir.stdout);

  // Mutual exclusion & repeated flags exit 2 with updated usage
  for (const badArgs of [
    [dir, '--comments', '00:05.0'],
    [dir, '--comments', '--markers'],
    [dir, '--comments', '--comments'],
    [dir, '--markers', '--markers'],
  ]) {
    const r = run(...badArgs);
    assert.equal(r.status, 2, JSON.stringify(badArgs));
    assert.match(r.stderr, /^usage: bin\/at <bundle \| bundle\.zip> <time> \[--min-dwell ms\]/);
    assert.match(r.stderr, /--comments/);
  }

  rmSync(root, { recursive: true });
  rmSync(dir, { recursive: true });
});

test('bin/at fixtures/bundle-comments --comments outputs expected TSV rows', () => {
  const COMMENTS = join(ROOT, 'fixtures/bundle-comments');
  const r = run(COMMENTS, '--comments');
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].split('\t')[0], 'c001');
  assert.equal(lines[0].split('\t')[3], 'e1-30');
  assert.equal(lines[0].split('\t')[9], 'Przycisk Start free trial jest za blisko krawędzi. Poprawcie odstęp.');
  assert.equal(lines[1].split('\t')[0], 'c002');
  assert.equal(lines[1].split('\t')[3], 'e1-17');
});
