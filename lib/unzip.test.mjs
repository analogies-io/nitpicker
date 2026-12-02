import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { crc32 } from 'node:zlib';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzip } from './unzip.js';
import { resolveBundle } from './bundle-input.js';

const FIXTURES = new URL('../fixtures/', import.meta.url).pathname;

// A hand-made stored zip that can carry names and fields no sane writer produces.
function rawZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.from(e.data ?? '');
    const crc = e.crc ?? crc32(data);
    const method = e.method ?? 0;
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(method, 8);
    l.writeUInt32LE(crc, 14); l.writeUInt32LE(data.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    locals.push(l, name, data);
    central.push(c, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const tmp = () => mkdtempSync(join(tmpdir(), 'nitpicker-unzip-'));
function tryUnpack(entries, root) {
  const dir = tmp();
  const zip = join(dir, 'in.zip');
  writeFileSync(zip, rawZip(entries));
  try {
    return { dir, error: null, result: resolveBundle(zip, { root }) };
  } catch (e) {
    return { dir, error: e.message };
  }
}
const noDirectories = (root) => !existsSync(join(root, '.feedback')) || readdirSync(join(root, '.feedback')).length === 0;

test('a well-formed stored zip unpacks to .feedback/<id>/', () => {
  const root = tmp();
  const { result, error } = tryUnpack([{ name: 'b1/' }, { name: 'b1/session.json', data: '{}' }, { name: 'b1/keyframes/0001.webp', data: 'x' }], root);
  assert.equal(error, null);
  assert.equal(result, join(root, '.feedback', 'b1'));
  assert.equal(readFileSync(join(result, 'keyframes/0001.webp'), 'utf8'), 'x');
  assert.deepEqual(readdirSync(join(root, '.feedback')), ['b1'], 'no temporary directory is left');
  rmSync(root, { recursive: true });
});

const BAD = {
  'parent segment': [[{ name: '../x', data: 'a' }], /\.\./],
  'parent segment inside': [[{ name: 'b/../../x', data: 'a' }], /\.\./],
  'absolute path': [[{ name: '/abs', data: 'a' }], /absolute/],
  'backslashes': [[{ name: 'a\\..\\b', data: 'a' }], /backslash/],
  'drive letter': [[{ name: 'C:/x', data: 'a' }], /drive letter/],
  'NUL': [[{ name: 'b/a\0.txt', data: 'a' }], /NUL/],
  'empty name': [[{ name: '', data: 'a' }], /empty/],
  'duplicate name': [[{ name: 'b/a', data: '1' }, { name: 'b/a', data: '2' }], /duplicate/],
  'two roots': [[{ name: 'b/a', data: '1' }, { name: 'c/a', data: '2' }], /one top-level folder/],
  'loose file': [[{ name: 'a', data: '1' }], /loose file/],
  'bad CRC': [[{ name: 'b/a', data: '1', crc: 123 }], /bad CRC/],
  'unsupported method': [[{ name: 'b/a', data: '1', method: 12 }], /method 12/],
  'directory with data': [[{ name: 'b/', data: 'zz' }, { name: 'b/a', data: '1' }], /directory entry with data/],
};
for (const [label, [entries, message]] of Object.entries(BAD)) {
  test(`unzip guard: ${label} fails with a message and leaves no directory`, () => {
    const root = tmp();
    const { error } = tryUnpack(entries, root);
    assert.match(error, message);
    assert.ok(noDirectories(root), 'nothing was created');
    rmSync(root, { recursive: true });
  });
}

test('declared total size above 1 GiB is refused', () => {
  const buf = rawZip([{ name: 'b/a', data: 'x' }]);
  const cen = buf.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  buf.writeUInt32LE(1024 ** 3 + 1, cen + 24);
  assert.throws(() => unzip(buf), /1 GiB/);
});

test('an existing .feedback/<id>/ is refused and untouched', () => {
  const root = tmp();
  const target = join(root, '.feedback', 'b1');
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, 'keep.txt'), 'mine');
  const { error } = tryUnpack([{ name: 'b1/a', data: 'x' }], root);
  assert.match(error, /already exists; pass that directory/);
  assert.ok(error.includes(target));
  assert.deepEqual(readdirSync(target), ['keep.txt']);
  assert.deepEqual(readdirSync(join(root, '.feedback')), ['b1']);
  rmSync(root, { recursive: true });
});

test('a path that does not end in .zip is returned unchanged; the check ignores case', () => {
  assert.equal(resolveBundle('/some/dir'), '/some/dir');
  assert.equal(resolveBundle('fixtures/bundle-ok/'), 'fixtures/bundle-ok/');
  const root = tmp();
  const dir = tmp();
  writeFileSync(join(dir, 'IN.ZIP'), rawZip([{ name: 'b1/a', data: 'x' }]));
  assert.equal(resolveBundle(join(dir, 'IN.ZIP'), { root }), join(root, '.feedback', 'b1'));
  rmSync(root, { recursive: true });
});

test('a deflate zip made by python (with directory entries) unpacks', () => {
  const dir = tmp();
  const zip = join(dir, 'out.zip');
  execFileSync('python3', ['-I', '-m', 'zipfile', '-c', zip, 'bundle-ok'], { cwd: FIXTURES });
  const files = unzip(readFileSync(zip));
  const session = files.find((f) => f.name === 'bundle-ok/session.json');
  assert.deepEqual(session.data, readFileSync(join(FIXTURES, 'bundle-ok/session.json')));
  const root = tmp();
  const out = resolveBundle(zip, { root });
  assert.equal(out, join(root, '.feedback', 'bundle-ok'));
  assert.deepEqual(readFileSync(join(out, 'words.json')), readFileSync(join(FIXTURES, 'bundle-ok/words.json')));
  rmSync(root, { recursive: true });
});
