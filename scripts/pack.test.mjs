import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pack, missingFiles, listExtensionFiles } from './pack.mjs';
import { unzip } from '../lib/unzip.js';

const EXT = new URL('../extension/', import.meta.url).pathname;
const { version } = JSON.parse(readFileSync(join(EXT, 'manifest.json'), 'utf8'));

test('the pack holds the runtime under nitpicker-<version>/ and no test; python validates it; two runs are identical', async () => {
  const out = mkdtempSync(join(tmpdir(), 'nitpicker-pack-'));
  const { out: zip } = await pack({ outDir: out });
  assert.equal(zip, join(out, `nitpicker-${version}.zip`));
  const names = unzip(readFileSync(zip)).map((f) => f.name);
  for (const f of ['manifest.json', 'background.js', 'offscreen.js', 'offscreen.html', 'options.js', 'options.html', 'content.js', 'lib/zip.js', 'lib/config.js', 'lib/composer.js']) {
    assert.ok(names.includes(`nitpicker-${version}/${f}`), f);
  }
  assert.deepEqual(names.filter((n) => n.endsWith('.mjs')), [], 'no .mjs file: tests and their harnesses stay out');
  assert.ok(names.every((n) => n.startsWith(`nitpicker-${version}/`)));
  execFileSync('python3', ['-I', '-m', 'zipfile', '-t', zip]);
  const first = readFileSync(zip);
  await pack({ outDir: out });
  assert.deepEqual(readFileSync(zip), first);
  rmSync(out, { recursive: true });
});

test('a file the manifest names that is missing fails the pack', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-ext-'));
  cpSync(EXT, join(dir, 'e'), { recursive: true });
  rmSync(join(dir, 'e/options.js'));
  assert.deepEqual(missingFiles(listExtensionFiles(join(dir, 'e')), join(dir, 'e')), ['options.js']);
  await assert.rejects(pack({ dir: join(dir, 'e'), outDir: join(dir, 'o') }), /missing: options\.js/);
  rmSync(dir, { recursive: true });
});

test('npm run pack writes dist/nitpicker-<version>.zip', () => {
  const r = spawnSync('npm', ['run', '--silent', 'pack'], { cwd: new URL('..', import.meta.url).pathname, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`dist/nitpicker-${version.replaceAll('.', '\\.')}\\.zip`));
});
