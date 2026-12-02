// transcribe.py run for real with a stub `faster_whisper` package on PYTHONPATH: what reaches Whisper and the output file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('../', import.meta.url).pathname;
const hasPython = spawnSync('python3', ['--version']).status === 0;
const skip = hasPython ? false : 'python3 is not installed';

// The stub mirrors the three faster_whisper names transcribe.py uses (checked against faster-whisper 1.2.1):
// WhisperModel(model, device=, compute_type=), .transcribe(audio, **kw) -> (segments, info), download_model(name),
// and faster_whisper.tokenizer._LANGUAGE_CODES (Whisper's own language list).
function stubPackage() {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-stub-'));
  const pkg = join(dir, 'faster_whisper');
  mkdirSync(pkg);
  writeFileSync(join(pkg, 'tokenizer.py'), `_LANGUAGE_CODES = ("de", "en", "pl")\n`);
  writeFileSync(join(pkg, '__init__.py'), `import json, os
LOG = os.environ["STUB_LOG"]
def _log(**kw):
    with open(LOG, "a") as f:
        f.write(json.dumps(kw) + "\\n")
class _Word:
    def __init__(self, w, s, e, p): self.word, self.start, self.end, self.probability = w, s, e, p
class _Seg:
    def __init__(self): self.start, self.end, self.words = 0.0, 1.0, [_Word(" hi", 0.0, 0.5, 0.9)]
class _Info:
    duration = 1.0
    language = "detected"
class WhisperModel:
    def __init__(self, name, device=None, compute_type=None):
        _log(model=name, device=device, compute_type=compute_type)
    def transcribe(self, audio, **kw):
        _log(transcribe=audio, language=kw.get("language"), initial_prompt=kw.get("initial_prompt"))
        return [_Seg()], _Info()
def download_model(name, **kw):
    _log(download=name)
    return "/stub/" + name
`);
  return dir;
}

// A copy of the repository's transcribe.py in a directory of its own, so vocabulary files can be placed beside it.
function sandbox({ vocabulary, example } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'nitpicker-tpy-'));
  copyFileSync(join(ROOT, 'transcribe.py'), join(dir, 'transcribe.py'));
  if (vocabulary !== undefined) writeFileSync(join(dir, 'vocabulary.txt'), vocabulary);
  if (example !== undefined) writeFileSync(join(dir, 'vocabulary.example.txt'), example);
  return dir;
}
function run(dir, args) {
  const log = join(dir, 'stub.log');
  const r = spawnSync('python3', [join(dir, 'transcribe.py'), ...args], {
    encoding: 'utf8', timeout: 20000, env: { ...process.env, PYTHONPATH: stubPackage(), STUB_LOG: log },
  });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  return { ...r, calls, words: (p) => JSON.parse(readFileSync(p, 'utf8')) };
}
const audio = (dir) => { const a = join(dir, 'a.webm'); writeFileSync(a, 'x'); return a; };

test('--language de reaches transcribe() and the output; WhisperModel gets device auto', { skip }, () => {
  const dir = sandbox({ vocabulary: 'x\n' });
  const out = join(dir, 'words.json');
  const r = run(dir, [audio(dir), out, '--language', 'de']);
  assert.equal(r.status, 0, r.stderr);
  const model = r.calls.find((c) => c.model);
  assert.equal(model.device, 'auto');
  assert.equal(model.model, 'large-v3-turbo');
  assert.equal(r.calls.find((c) => 'transcribe' in c).language, 'de');
  assert.equal(r.words(out).language, 'de');
  assert.equal(r.words(out).segments[0].words[0].w, 'hi');
});

test('auto passes language=None and records the language Whisper detected', { skip }, () => {
  const dir = sandbox({ vocabulary: 'x\n' });
  const out = join(dir, 'words.json');
  const r = run(dir, [audio(dir), out, '--language', 'auto']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.calls.find((c) => 'transcribe' in c).language, null);
  assert.equal(r.words(out).language, 'detected');
});

test('an unknown code exits non-zero naming it, before the model is built', { skip }, () => {
  const dir = sandbox({ vocabulary: 'x\n' });
  const r = run(dir, [audio(dir), join(dir, 'words.json'), '--language', 'qq']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /qq/);
  assert.deepEqual(r.calls, []);
});

test('a missing --language is a usage error', { skip }, () => {
  const dir = sandbox({ vocabulary: 'x\n' });
  const r = run(dir, [audio(dir), join(dir, 'words.json')]);
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.calls, []);
});

test('--download --language en calls download_model("large-v3-turbo") only', { skip }, () => {
  const dir = sandbox();
  const r = run(dir, ['--download', '--language', 'en']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, [{ download: 'large-v3-turbo' }]);
});

test('--download with an unknown code exits non-zero before download_model', { skip }, () => {
  const dir = sandbox();
  const r = run(dir, ['--download', '--language', 'qq']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /qq/);
  assert.deepEqual(r.calls, []);
});

test('the prompt is vocabulary.txt when present, else vocabulary.example.txt; comment lines are skipped', { skip }, () => {
  const both = sandbox({ vocabulary: 'real one\nreal two\n', example: '# comment\nexample\n' });
  const a = run(both, [audio(both), join(both, 'w.json'), '--language', 'en']);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.calls.find((c) => 'transcribe' in c).initial_prompt, 'real one, real two');
  const only = sandbox({ example: '# how to make your own\n\nheader\nbutton\n' });
  const b = run(only, [audio(only), join(only, 'w.json'), '--language', 'en']);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(b.calls.find((c) => 'transcribe' in c).initial_prompt, 'header, button');
});
