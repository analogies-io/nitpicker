import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_ENV, configPath, isLanguageCode, readSavedLanguage } from './language.js';
import { transcribeWithSetup, UsageError } from './transcribe.js';

// A venv whose python only records its arguments (and whether the config existed at the time of the call).
function fakeVenv(config, { reject = false } = {}) {
  const venv = mkdtempSync(join(tmpdir(), 'nitpicker-lang-venv-'));
  mkdirSync(join(venv, 'bin'));
  const log = join(venv, 'calls');
  writeFileSync(join(venv, 'words.json'), '{}');
  writeFileSync(join(venv, 'bin/python'), `#!/bin/sh
[ -f "${config}" ] && C=config-present || C=config-absent
echo "$C $@" >> "${log}"
case "$*" in *--download*) ${reject ? 'exit 1' : 'exit 0'};; esac
cp "${venv}/words.json" "$3"
`);
  chmodSync(join(venv, 'bin/python'), 0o755);
  return { venv, calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => l.replace(/ \S*transcribe\.py/, ' transcribe.py').replace(/ \S*(audio\.webm|words\.json)/g, ' $1')) : []) };
}
function setup(opts) {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-lang-'));
  const config = join(dir, 'conf', 'config.json');
  const v = fakeVenv(config, opts);
  process.env.FEEDBACK_RECORDER_VENV = v.venv;
  return { dir, config, ...v };
}
const base = (config, extra) => ({ audio: join(config, '../../audio.webm'), words: join(config, '../../words.json'), configFile: config, interactive: true, ...extra });

test('isLanguageCode: auto or two or three lowercase letters', () => {
  for (const ok of ['auto', 'en', 'pl', 'haw']) assert.equal(isLanguageCode(ok), true, ok);
  for (const bad of ['', 'xx!', 'EN', 'e', 'abcd', 'en ', ' en', 'a1', undefined, null]) assert.equal(isLanguageCode(bad), false, String(bad));
});

test('configPath: NITPICKER_CONFIG, then XDG_CONFIG_HOME, then ~/.config', () => {
  assert.equal(configPath({ [CONFIG_ENV]: '/a/c.json', XDG_CONFIG_HOME: '/b' }), '/a/c.json');
  assert.equal(configPath({ XDG_CONFIG_HOME: '/b' }), '/b/nitpicker/config.json');
  assert.match(configPath({}), /\.config\/nitpicker\/config\.json$/);
});

test('first run asks, then downloads, then saves, then transcribes (in that order)', async () => {
  const s = setup();
  const asked = [];
  const ask = async (q) => { asked.push([q, existsSync(s.config)]); return 'en'; };
  await transcribeWithSetup(base(s.config, { ask }));
  assert.equal(asked.length, 1);
  assert.equal(asked[0][1], false);
  assert.deepEqual(s.calls(), [
    'config-absent transcribe.py --download --language en',
    'config-present transcribe.py audio.webm words.json --language en',
  ]);
  assert.deepEqual(JSON.parse(readFileSync(s.config, 'utf8')), { language: 'en' });
  assert.equal(readSavedLanguage(s.config), 'en');
});

test('a second run neither asks nor downloads', async () => {
  const s = setup();
  await transcribeWithSetup(base(s.config, { ask: async () => 'en' }));
  const ask = async () => assert.fail('ask must not be called');
  await transcribeWithSetup(base(s.config, { ask }));
  assert.equal(s.calls().filter((c) => c.includes('--download')).length, 1);
  assert.equal(s.calls().length, 3);
  assert.equal(s.calls()[2], 'config-present transcribe.py audio.webm words.json --language en');
});

test('an invalid answer is named on stderr and asked again', async (t) => {
  const s = setup();
  const answers = ['xx!', '', 'EN', 'de'];
  const lines = [];
  t.mock.method(console, 'error', (m) => lines.push(m));
  let n = 0;
  await transcribeWithSetup(base(s.config, { ask: async () => answers[n++] }));
  assert.equal(n, 4);
  assert.deepEqual(lines, ['not a Whisper language code: "xx!"', 'not a Whisper language code: ""', 'not a Whisper language code: "EN"']);
  assert.equal(readSavedLanguage(s.config), 'de');
});

test('a code transcribe.py rejects leaves no config, names the code, and nothing is transcribed', async () => {
  const s = setup({ reject: true });
  await assert.rejects(transcribeWithSetup(base(s.config, { ask: async () => 'qq' })), /qq/);
  assert.equal(existsSync(s.config), false);
  assert.deepEqual(s.calls(), ['config-absent transcribe.py --download --language qq']);
});

test('--language overrides for that run, asks nothing, downloads nothing, saves nothing', async () => {
  const s = setup();
  const ask = async () => assert.fail('ask must not be called');
  await transcribeWithSetup(base(s.config, { ask, explicit: 'auto' }));
  assert.deepEqual(s.calls(), ['config-absent transcribe.py audio.webm words.json --language auto']);
  assert.equal(existsSync(s.config), false);
  mkdirSync(join(s.config, '..'), { recursive: true });
  writeFileSync(s.config, '{ "language": "pl" }');
  await transcribeWithSetup(base(s.config, { ask, explicit: 'de' }));
  assert.equal(s.calls()[1], 'config-present transcribe.py audio.webm words.json --language de');
  assert.equal(readFileSync(s.config, 'utf8'), '{ "language": "pl" }');
});

test('an invalid --language is refused before any python call', async () => {
  const s = setup();
  for (const explicit of ['xx!', '']) {
    await assert.rejects(transcribeWithSetup(base(s.config, { explicit, ask: async () => 'en' })), UsageError);
  }
  assert.deepEqual(s.calls(), []);
});

test('a saved config never downloads; a non-interactive run without language is a usage error', async () => {
  const s = setup();
  mkdirSync(join(s.config, '..'), { recursive: true });
  writeFileSync(s.config, '{ "language": "fr" }');
  await transcribeWithSetup(base(s.config, { ask: async () => assert.fail('no ask') }));
  assert.deepEqual(s.calls(), ['config-present transcribe.py audio.webm words.json --language fr']);
  const t = setup();
  await assert.rejects(transcribeWithSetup(base(t.config, { interactive: false, ask: async () => assert.fail('no ask') })), (e) => {
    assert.ok(e instanceof UsageError);
    assert.match(e.message, /--language <code\|auto>/);
    assert.ok(e.message.includes(t.config));
    return true;
  });
  assert.deepEqual(t.calls(), []);
});

test('a config that is not valid JSON or holds a bad code counts as no saved language', () => {
  const s = setup();
  mkdirSync(join(s.config, '..'), { recursive: true });
  writeFileSync(s.config, '{oops');
  assert.equal(readSavedLanguage(s.config), null);
  writeFileSync(s.config, '{ "language": "XX!" }');
  assert.equal(readSavedLanguage(s.config), null);
  assert.equal(readSavedLanguage(join(s.config, 'missing')), null);
});
