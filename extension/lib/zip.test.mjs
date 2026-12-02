import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { crc32 as zlibCrc32 } from 'node:zlib';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipStore, crc32 } from './zip.js';
import { unzip } from '../../lib/unzip.js';

const MTIME = Date.UTC(2026, 10, 30, 12, 0, 0);
const all256 = Uint8Array.from({ length: 256 }, (_, i) => i);
const FILES = [
  { path: 'session.json', data: '{"a":"zażółć"}' },
  { path: 'audio.webm', data: all256 },
  { path: 'keyframes/0001.webp', data: new Blob([all256, all256]) },
  { path: 'notatki/żółw-ü.txt', data: 'utf-8 name' },
];
const build = async (files = FILES) => Buffer.from(await new Blob((await zipStore(files, { mtime: MTIME, root: '2026-11-30-120000-x' })).parts).arrayBuffer());

test('crc32 equals node:zlib on empty, text and all byte values', () => {
  for (const b of [new Uint8Array(0), new TextEncoder().encode('123456789'), all256]) assert.equal(crc32(b), zlibCrc32(b));
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('python reads the zip (testzip) and every file comes back byte for byte, rooted in <bundle-id>/', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-zip-'));
  const zip = join(dir, 'out.zip');
  writeFileSync(zip, await build());
  const py = `import sys,zipfile,json
z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
print(json.dumps({i.filename:[i.compress_type,i.flag_bits&0x800,z.read(i).hex()] for i in z.infolist()}))`;
  const got = JSON.parse(execFileSync('python3', ['-I', '-c', py, zip], { encoding: 'utf8' }));
  assert.deepEqual(Object.keys(got), FILES.map((f) => `2026-11-30-120000-x/${f.path}`));
  for (const v of Object.values(got)) assert.deepEqual(v.slice(0, 2), [0, 0x800], 'stored, UTF-8 flag');
  assert.equal(got['2026-11-30-120000-x/audio.webm'][2], Buffer.from(all256).toString('hex'));
  assert.equal(Buffer.from(got['2026-11-30-120000-x/notatki/żółw-ü.txt'][2], 'hex').toString(), 'utf-8 name');
  rmSync(dir, { recursive: true });
});

test('lib/unzip.js reads the zip and returns identical bytes', async () => {
  const files = unzip(await build());
  assert.deepEqual(files.map((f) => f.name), FILES.map((f) => `2026-11-30-120000-x/${f.path}`));
  assert.equal(files[0].data.toString(), '{"a":"zażółć"}');
  assert.deepEqual(new Uint8Array(files[1].data), all256);
  assert.deepEqual(new Uint8Array(files[2].data), new Uint8Array([...all256, ...all256]));
});

test('the output is reproducible and a corrupted byte is caught by the reader', async () => {
  assert.deepEqual(await build(), await build());
  const z = await build();
  z[z.indexOf('utf-8 name')] ^= 1;
  assert.throws(() => unzip(z), /bad CRC/);
});

test('an empty file list still gives a valid (empty) archive; too many files is refused', async () => {
  assert.equal((await build([])).length, 22);
  const many = Array.from({ length: 65536 }, (_, i) => ({ path: `f${i}`, data: '' }));
  await assert.rejects(zipStore(many, { mtime: MTIME, root: 'r' }), /at most 65535/);
});
