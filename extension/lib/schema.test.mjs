import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { BUNDLE_FILES, validateBundle } from './schema.js';

const FIXTURE = new URL('../../fixtures/bundle-ok/', import.meta.url);
const load = () => Object.fromEntries(BUNDLE_FILES.map((f) => [f, readFileSync(new URL(f, FIXTURE), 'utf8')]));
const lines = (text) => text.trim().split('\n').map((l) => JSON.parse(l));
const toJsonl = (a) => a.map((x) => JSON.stringify(x)).join('\n') + '\n';

// Applies `fn` to the parsed records (or the JSON object) of `file`, returns the validation errors.
function mutate(file, fn) {
  const files = load();
  if (file.endsWith('.jsonl')) {
    const recs = lines(files[file]);
    const out = fn(recs) ?? recs;
    files[file] = toJsonl(out);
  } else {
    const obj = JSON.parse(files[file]);
    files[file] = JSON.stringify(fn(obj) ?? obj);
  }
  return validateBundle(files);
}
const msgs = (errors) => errors.map((e) => `${e.file}:${e.line ?? '-'} ${e.message}`).join('\n');
function rejects(file, fn, pattern) {
  const errors = mutate(file, fn);
  assert.ok(errors.length > 0, 'expected an error');
  assert.match(msgs(errors), pattern);
}

test('fixtures/bundle-ok is accepted', () => {
  assert.deepEqual(validateBundle(load()), []);
});

test('fixtures/bundle-silence is accepted', () => {
  const dir = new URL('../../fixtures/bundle-silence/', import.meta.url);
  const files = Object.fromEntries(BUNDLE_FILES.map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));
  assert.deepEqual(validateBundle(files), []);
});

test('fixtures/bundle-comments is accepted', () => {
  const dir = new URL('../../fixtures/bundle-comments/', import.meta.url);
  const files = Object.fromEntries(
    BUNDLE_FILES.filter((f) => existsSync(new URL(f, dir))).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]),
  );
  assert.equal('words.json' in files, false);
  assert.deepEqual(validateBundle(files), []);
});

test('unknown session version is rejected', () => rejects('session.json', (s) => { s.version = 2; }, /session\.json.*version/));
test('unknown words version is rejected', () => rejects('words.json', (s) => { s.version = 2; }, /words\.json.*version/));
test('negative t is rejected', () => rejects('samples.jsonl', (r) => { r[0].t = -1; }, /samples\.jsonl:1.*\bt\b/));
test('fractional t is rejected', () => rejects('events.jsonl', (r) => { r[2].t = 100.5; }, /events\.jsonl:3.*\bt\b/));
test('t decreasing in a file is rejected', () => rejects('samples.jsonl', (r) => { r[2].t = 100; }, /samples\.jsonl:3.*decreas/));
test('unknown event kind is rejected', () => rejects('events.jsonl', (r) => { r[3].k = 'click'; }, /events\.jsonl:4.*kind/));
test('sample hit id missing from elements is rejected', () =>
  rejects('samples.jsonl', (r) => { r[0].stack[0].id = 'e9-9'; }, /samples\.jsonl:1.*e9-9/));
test('near hit id missing from elements is rejected', () =>
  rejects('samples.jsonl', (r) => { r[1].near[0].id = 'e9-8'; }, /samples\.jsonl:2.*e9-8/));
test('element whose parent is missing is rejected', () =>
  rejects('elements.jsonl', (r) => { r[2].parent = 'e1-99'; }, /elements\.jsonl:3.*parent/));
test('element listed before its parent is rejected', () =>
  rejects('elements.jsonl', (r) => { [r[1], r[2]] = [r[2], r[1]]; }, /elements\.jsonl:2.*parent/));
test('keyframe with empty file and no error is rejected', () =>
  rejects('events.jsonl', (r) => { delete r[12].error; }, /events\.jsonl:13.*error/));
test('keyframe with error and a file is rejected', () =>
  rejects('events.jsonl', (r) => { r[2].error = 'x'; }, /events\.jsonl:3.*error/));
test('chars on a password type event must be null', () =>
  rejects('events.jsonl', (r) => { r[11].chars = 7; }, /events\.jsonl:12.*chars/));
test('chars null on a text type event is rejected', () =>
  rejects('events.jsonl', (r) => { r[10].chars = null; }, /events\.jsonl:11.*chars/));
test('a non-password type event with text whose length equals chars is valid', () =>
  assert.deepEqual(mutate('events.jsonl', (r) => { r[10].text = 'hello'; }), []));
test('text whose length differs from chars is rejected', () =>
  rejects('events.jsonl', (r) => { r[10].text = 'hello!'; }, /events\.jsonl:11.*text/));
test('text that is not a string is rejected', () =>
  rejects('events.jsonl', (r) => { r[10].text = 12345; }, /events\.jsonl:11.*text/));
test('a password type event with text is rejected', () =>
  rejects('events.jsonl', (r) => { r[11].text = 'hunter2'; }, /events\.jsonl:12.*text/));
test('a password type event with chars 3 is still rejected', () =>
  rejects('events.jsonl', (r) => { r[11].chars = 3; }, /events\.jsonl:12.*chars/));
test('a non-password type event without text (old bundles) is valid', () => {
  assert.equal('text' in lines(load()['events.jsonl'])[10], false);
  assert.deepEqual(validateBundle(load()), []);
});
const asCheckbox = (e, extra = {}) => { e.inputType = 'checkbox'; e.chars = 0; delete e.text; Object.assign(e, extra); };
test('a checkbox type event with checked true or false is valid', () => {
  assert.deepEqual(mutate('events.jsonl', (r) => asCheckbox(r[10], { checked: true })), []);
  assert.deepEqual(mutate('events.jsonl', (r) => { asCheckbox(r[10], { checked: false }); r[10].inputType = 'radio'; }), []);
});
test('checked on a text field is rejected', () =>
  rejects('events.jsonl', (r) => { r[10].checked = true; }, /events\.jsonl:11.*checked/));
test('checked that is not a boolean is rejected', () =>
  rejects('events.jsonl', (r) => asCheckbox(r[10], { checked: 'yes' }), /events\.jsonl:11.*checked/));
test('checked together with text is rejected', () =>
  rejects('events.jsonl', (r) => { asCheckbox(r[10], { checked: true }); r[10].text = ''; }, /events\.jsonl:11.*checked/));
test('checked on a password event is rejected', () =>
  rejects('events.jsonl', (r) => { r[11].checked = true; }, /events\.jsonl:12.*checked/));
test('words.json without segments is rejected', () =>
  rejects('words.json', (w) => { delete w.segments; }, /words\.json.*segments/));
test('invalid JSON reports file and line', () => {
  const files = load();
  files['samples.jsonl'] = files['samples.jsonl'].replace('\n', '\n{oops\n');
  const errors = validateBundle(files);
  assert.equal(errors[0].file, 'samples.jsonl');
  assert.equal(errors[0].line, 2);
});
test('markerModifier must be in canonical order', () =>
  rejects('session.json', (s) => { s.markerModifier = 'Shift+Ctrl'; }, /markerModifier/));
test('event id reference to an unknown element is rejected', () =>
  rejects('events.jsonl', (r) => { r[10].el = 'e1-77'; }, /events\.jsonl:11.*e1-77/));
test('page in events must not be zero', () => rejects('events.jsonl', (r) => { r[0].page = 0; }, /events\.jsonl:1.*page/));

test('another speech language and a browser UI language like en-GB are accepted', () => {
  const errors = mutate('session.json', (s) => { s.lang = 'en-GB'; });
  assert.deepEqual(errors, []);
  assert.deepEqual(mutate('words.json', (w) => { w.language = 'en'; }), []);
  assert.deepEqual(mutate('words.json', (w) => { w.language = 'auto'; }), []);
});

test('an empty or non-string lang and words.language are rejected', () => {
  rejects('session.json', (s) => { s.lang = ''; }, /session\.json.*lang/);
  rejects('session.json', (s) => { delete s.lang; }, /session\.json.*lang/);
  rejects('words.json', (w) => { w.language = ''; }, /words\.json.*language/);
  rejects('words.json', (w) => { w.language = 5; }, /words\.json.*language/);
});

test('session.audio: null is accepted when audioStartEpochMs is a finite number', () => {
  assert.deepEqual(mutate('session.json', (s) => { s.audio = null; }), []);
});

test('invalid session.audio values are rejected', () => {
  rejects('session.json', (s) => { delete s.audio; }, /session\.json.*audio/);
  rejects('session.json', (s) => { s.audio = {}; }, /session\.json.*audio/);
  rejects('session.json', (s) => { s.audio = 'audio.webm'; }, /session\.json.*audio/);
});

test('keyframe with why: comment is accepted', () => {
  assert.deepEqual(mutate('events.jsonl', (r) => {
    r.push({ t: 12300, page: 2, k: 'keyframe', file: 'keyframes/0005.png', why: 'comment' });
  }), []);
});

const validComment = (overrides = {}) => ({
  t: 12400,
  page: 2,
  k: 'comment',
  n: 1,
  vx: 520,
  vy: 310,
  stack: [{ id: 'e2-5', r: [500, 250, 400, 300] }],
  text: 'Przycisk jest za blisko\nprawej krawędzi.',
  submittedT: 13000,
  ...overrides,
});

test('valid comment events are accepted (with stack, empty stack, without submittedT, submittedT === t)', () => {
  assert.deepEqual(mutate('events.jsonl', (r) => { r.push(validComment()); }), []);
  assert.deepEqual(mutate('events.jsonl', (r) => { r.push(validComment({ stack: [] })); }), []);
  assert.deepEqual(mutate('events.jsonl', (r) => {
    const c = validComment();
    delete c.submittedT;
    r.push(c);
  }), []);
  assert.deepEqual(mutate('events.jsonl', (r) => { r.push(validComment({ submittedT: 12400 })); }), []);
});

test('invalid comment events are rejected', () => {
  rejects('events.jsonl', (r) => { r.push(validComment({ n: 0 })); }, /events\.jsonl:18.*comment/);
  rejects('events.jsonl', (r) => { r.push(validComment({ n: -1 })); }, /events\.jsonl:18.*comment/);
  rejects('events.jsonl', (r) => { r.push(validComment({ n: 1.5 })); }, /events\.jsonl:18.*comment/);
  rejects('events.jsonl', (r) => { r.push(validComment({ vx: 'x' })); }, /events\.jsonl:18.*comment/);
  rejects('events.jsonl', (r) => { const c = validComment(); delete c.vy; r.push(c); }, /events\.jsonl:18.*comment/);
  rejects('events.jsonl', (r) => { r.push(validComment({ stack: null })); }, /events\.jsonl:18.*comment/);
  rejects('events.jsonl', (r) => { r.push(validComment({ stack: [{ id: 'e9-9', r: [0, 0, 10, 10] }] })); }, /events\.jsonl:18.*e9-9/);
  rejects('events.jsonl', (r) => { r.push(validComment({ stack: [{ id: 'e2-5', r: [0, 0, 10] }] })); }, /events\.jsonl:18.*stack/);
  rejects('events.jsonl', (r) => { const c = validComment(); delete c.text; r.push(c); }, /events\.jsonl:18.*text/);
  rejects('events.jsonl', (r) => { r.push(validComment({ text: 42 })); }, /events\.jsonl:18.*text/);
  rejects('events.jsonl', (r) => { r.push(validComment({ text: '' })); }, /events\.jsonl:18.*text/);
  rejects('events.jsonl', (r) => { r.push(validComment({ text: '   \n\t ' })); }, /events\.jsonl:18.*text/);
  rejects('events.jsonl', (r) => { r.push(validComment({ submittedT: 12399 })); }, /events\.jsonl:18.*submittedT/);
  rejects('events.jsonl', (r) => { r.push(validComment({ submittedT: 12400.5 })); }, /events\.jsonl:18.*submittedT/);
  rejects('events.jsonl', (r) => { r.push(validComment({ submittedT: null })); }, /events\.jsonl:18.*submittedT/);
});
