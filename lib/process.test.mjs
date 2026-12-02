import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodePng } from './png.js';
import { nvidiaLibDirs } from './transcribe.js';
import { zipOfDir } from './zip-of-dir.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const BIN = join(ROOT, 'bin/process');
const OK = join(ROOT, 'fixtures/bundle-ok');
const copy = () => { const d = mkdtempSync(join(tmpdir(), 'nitpicker-proc-')); cpSync(OK, d, { recursive: true }); return d; };
const run = (args, env = {}) => spawnSync(BIN, args, { encoding: 'utf8', env: { ...process.env, ...env } });

test('no argument prints usage and exits 2', () => {
  const r = run([]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^usage: bin\/process <bundle-dir \| bundle\.zip>/);
});

test('a bundle with words.json needs no Python: transcript and crops are written', () => {
  const d = copy();
  rmSync(join(d, 'transcript.expected.md'));
  const r = run([d], { FEEDBACK_RECORDER_VENV: '/nonexistent' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(d, 'transcript.md'), 'utf8'), readFileSync(join(OK, 'transcript.expected.md'), 'utf8'));
  assert.deepEqual(readdirSync(join(d, 'crops')).sort(), ['m001.png', 'm002.png', 's001.png', 's003.png']);
  for (const f of ['s001', 'm001']) {
    const img = decodePng(readFileSync(join(d, 'crops', `${f}.png`)));
    assert.deepEqual([img.width, img.height], [480, 320]);
  }
});

test('--min-dwell and --min-prob change the transcript without a new transcription', () => {
  const d = copy();
  const r = run([d, '--min-prob', '0.9', '--min-dwell', '100'], { FEEDBACK_RECORDER_VENV: '/nonexistent' });
  assert.equal(r.status, 0, r.stderr);
  const md = readFileSync(join(d, 'transcript.md'), 'utf8');
  assert.match(md, /\[\?pakiet\]/);
  assert.match(md, /min-prob 0.9, min-dwell 100 ms/);
});

test('an invalid bundle exits 1 naming file and line', () => {
  const d = copy();
  const p = join(d, 'samples.jsonl');
  writeFileSync(p, readFileSync(p, 'utf8').replace('\n', '\n{oops\n'));
  const r = run([d]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^samples\.jsonl:2:/);
});

test('without words.json the venv python runs transcribe.py with the nvidia lib dirs on LD_LIBRARY_PATH', () => {
  const d = copy();
  const words = readFileSync(join(d, 'words.json'), 'utf8');
  rmSync(join(d, 'words.json'));
  writeFileSync(join(d, 'audio.webm'), 'x');
  const venv = mkdtempSync(join(tmpdir(), 'nitpicker-venv-'));
  mkdirSync(join(venv, 'bin'));
  const libDir = join(venv, 'lib/python3.12/site-packages/nvidia/cudnn/lib');
  mkdirSync(libDir, { recursive: true });
  const fakeWords = join(venv, 'words.json');
  writeFileSync(fakeWords, words);
  writeFileSync(join(venv, 'bin/python'), `#!/bin/sh\necho "$@" > "${venv}/args"\necho "$LD_LIBRARY_PATH" > "${venv}/ld"\ncp "${fakeWords}" "$3"\n`);
  chmodSync(join(venv, 'bin/python'), 0o755);
  const config = join(venv, 'config.json');
  writeFileSync(config, '{ "language": "pl" }');
  const r = run([d], { FEEDBACK_RECORDER_VENV: venv, LD_LIBRARY_PATH: '', NITPICKER_CONFIG: config });
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(join(venv, 'args'), 'utf8'), /transcribe\.py .*audio\.webm .*words\.json --language pl\n$/);
  assert.ok(readFileSync(join(venv, 'ld'), 'utf8').includes(libDir));
  assert.ok(existsSync(join(d, 'transcript.md')));
  assert.deepEqual(nvidiaLibDirs(venv), [libDir]);
});

// A bundle with audio and no words.json, and a venv whose python records its arguments and copies words.json.
function needsTranscription() {
  const d = copy();
  const words = readFileSync(join(d, 'words.json'), 'utf8');
  rmSync(join(d, 'words.json'));
  writeFileSync(join(d, 'audio.webm'), 'x');
  const venv = mkdtempSync(join(tmpdir(), 'nitpicker-venv-'));
  mkdirSync(join(venv, 'bin'));
  writeFileSync(join(venv, 'w.json'), words);
  writeFileSync(join(venv, 'bin/python'), `#!/bin/sh\necho "$@" >> "${venv}/calls"\ncp "${venv}/w.json" "$3"\n`);
  chmodSync(join(venv, 'bin/python'), 0o755);
  return { d, venv, config: join(venv, 'conf', 'config.json'), calls: () => (existsSync(join(venv, 'calls')) ? readFileSync(join(venv, 'calls'), 'utf8') : '') };
}
const runNoTty = (args, env) => spawnSync(BIN, args, { encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });

test('no config, no --language and no terminal: exit 2 naming --language and the config path, no hang, no config', () => {
  const t = needsTranscription();
  const r = runNoTty([t.d], { FEEDBACK_RECORDER_VENV: t.venv, NITPICKER_CONFIG: t.config });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /--language <code\|auto>/);
  assert.ok(r.stderr.includes(t.config), r.stderr);
  assert.equal(existsSync(t.config), false);
  assert.equal(t.calls(), '');
});

test('--language runs once with that code and saves nothing; auto is passed through; a bad code exits 2 before python', () => {
  const t = needsTranscription();
  const env = { FEEDBACK_RECORDER_VENV: t.venv, NITPICKER_CONFIG: t.config };
  const r = runNoTty([t.d, '--language', 'auto'], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(t.calls(), /audio\.webm .*words\.json --language auto\n$/);
  assert.equal(existsSync(t.config), false);
  for (const bad of ['xx!', '']) {
    const u = needsTranscription();
    const b = runNoTty([u.d, '--language', bad], { FEEDBACK_RECORDER_VENV: u.venv, NITPICKER_CONFIG: u.config });
    assert.equal(b.status, 2, b.stderr);
    assert.match(b.stderr, /language/);
    assert.equal(u.calls(), '');
  }
  const m = needsTranscription();
  const missing = runNoTty([m.d, '--language'], { FEEDBACK_RECORDER_VENV: m.venv, NITPICKER_CONFIG: m.config });
  assert.equal(missing.status, 2);
  assert.equal(m.calls(), '');
});

test('a bundle that already has words never asks for a language', () => {
  const d = copy();
  const r = runNoTty([d], { FEEDBACK_RECORDER_VENV: '/nonexistent', NITPICKER_CONFIG: join(d, 'none', 'config.json') });
  assert.equal(r.status, 0, r.stderr);
});

test('usage line names --language', () => {
  assert.match(run([]).stderr, /\[--language code\|auto\]/);
});

test('without words.json and without audio.webm it exits 1', () => {
  const d = copy();
  rmSync(join(d, 'words.json'));
  const r = run([d]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /audio\.webm/);
});

test('bin/process <zip> unpacks to <root>/.feedback/<id>/ and writes the same transcript as on the directory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nitpicker-root-'));
  const zip = join(root, 'b1.zip');
  writeFileSync(zip, await zipOfDir(OK, 'b1'));
  const r = run([zip], { FEEDBACK_RECORDER_VENV: '/nonexistent', NITPICKER_ROOT: root });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, new RegExp(`unpacked to ${join(root, '.feedback', 'b1')}\n`));
  assert.equal(readFileSync(join(root, '.feedback/b1/transcript.md'), 'utf8'), readFileSync(join(OK, 'transcript.expected.md'), 'utf8'));
  const again = run([zip], { NITPICKER_ROOT: root });
  assert.equal(again.status, 1);
  assert.match(again.stderr, /already exists; pass that directory/);
  rmSync(root, { recursive: true });
});
