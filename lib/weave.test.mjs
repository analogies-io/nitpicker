import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readBundle } from './bundle.js';
import { weave, READ_LINE } from './weave.js';

const fixture = (name) => new URL(`../fixtures/${name}/`, import.meta.url);
const expected = (name) => readFileSync(new URL('transcript.expected.md', fixture(name)), 'utf8');
const load = (name) => { const b = readBundle(fixture(name).pathname); assert.deepEqual(b.errors, []); return b; };
const OPTS = { minDwell: 400, minProb: 0.5 };

test('bundle-ok gives transcript.expected.md byte for byte', () => {
  assert.equal(weave(load('bundle-ok'), OPTS).markdown, expected('bundle-ok'));
});

test('bundle-silence (no segments) gives its expected file; every marker occurs once', () => {
  const md = weave(load('bundle-silence'), OPTS).markdown;
  assert.equal(md, expected('bundle-silence'));
  for (const id of ['m001', 'm002']) assert.equal(md.split(`[${id} `).length - 1, 1, id);
});

test('[?word] threshold: 0.49 marked, 0.5 not (min-prob 0.5)', () => {
  const md = weave(load('bundle-ok'), OPTS).markdown;
  assert.match(md, /\[\?go\.\]/);
  assert.doesNotMatch(md, /\[\?pakiet\]/);
  assert.match(weave(load('bundle-ok'), { ...OPTS, minProb: 0.9 }).markdown, /\[\?pakiet\]/);
});

test('every marker occurs exactly once in bundle-ok, inline or on its own line', () => {
  const md = weave(load('bundle-ok'), OPTS).markdown;
  for (const id of ['m001', 'm002']) assert.equal(md.split(`[${id} `).length - 1, 1, id);
});

test('analysis exposes segment hints and crop moments for the crop step', () => {
  const a = weave(load('bundle-ok'), OPTS).analysis;
  assert.equal(a.segments[0].id, 's001');
  assert.equal(a.segments[0].hintId, 'e1-17');
  assert.equal(a.segments[0].cropMs, 5200);
  assert.equal(a.segments[1].hintId, null);
  assert.equal(a.segments[2].cropMs, 15000);
});

test('hours use h:mm:ss.d', () => {
  const b = load('bundle-silence');
  b.events.push({ t: 3723456, page: 1, k: 'nav', url: 'http://x/', title: '', tab: 1 });
  assert.match(weave(b, OPTS).markdown, /\[nav 1:02:03\.4 http:\/\/x\/\]/);
});

test('READ_LINE documents the [typed line', () => assert.match(READ_LINE, /\[typed mm:ss\.d/));

test('a new-shape type event (with text) renders as a [typed ...] line; the old forms stay as in the fixture', () => {
  const b = load('bundle-ok');
  const ev = b.events.find((e) => e.k === 'type' && e.inputType === 'text');
  ev.chars = 'Ala "ma" [kota]\nteraz'.length;
  ev.text = 'Ala "ma" [kota]\nteraz';
  const md = weave(b, OPTS).markdown;
  assert.ok(md.includes('[typed 00:07.0 [data-section=hero] > input "Adres e-mail" e1-31 "Ala \'ma\' (kota) teraz"]\n'), md);
  assert.ok(md.includes('[typed 00:07.5 [data-section=hero] > input e1-32 (password, something typed)]\n'));
  assert.equal(md.includes('hunter2'), false);
});

test('a checkbox type event renders as [checked ...] on or off', () => {
  const b = load('bundle-ok');
  const ev = b.events.find((e) => e.k === 'type' && e.inputType === 'text');
  Object.assign(ev, { inputType: 'checkbox', chars: 0, checked: true });
  assert.ok(weave(b, OPTS).markdown.includes('[checked 00:07.0 [data-section=hero] > input "Adres e-mail" e1-31 on]\n'));
  ev.checked = false;
  assert.ok(weave(b, OPTS).markdown.includes('[checked 00:07.0 [data-section=hero] > input "Adres e-mail" e1-31 off]\n'));
});

test('consecutive type events of one field collapse to the last one (final text, its time); other fields do not', () => {
  const b = load('bundle-ok');
  const i = b.events.findIndex((e) => e.k === 'type' && e.inputType === 'text');
  const mk = (t, text, el = 'e1-31') => ({ t, page: 1, k: 'type', el, inputType: 'text', name: 'email', chars: text.length, text });
  b.events.splice(i, 1, mk(6000, 'h'), mk(6400, 'hel'), mk(6800, 'hello'), mk(6900, 'other', 'e1-33'), mk(7000, 'hello!'));
  const md = weave(b, OPTS).markdown;
  const typed = md.split('\n').filter((l) => l.startsWith('[typed'));
  assert.equal(typed.length, 4, typed.join('\n'));
  assert.ok(typed[0].startsWith('[typed 00:06.8 ') && typed[0].endsWith('"hello"]'), typed[0]);
  assert.ok(typed[1].includes('"other"'));
  assert.ok(typed[2].startsWith('[typed 00:07.0 ') && typed[2].endsWith('"hello!"]'), typed[2]);
  assert.ok(typed[3].includes('password'));
  assert.ok(!md.includes('"h"]') && !md.includes('"hel"]'));
});

test('a run of one field ends at a speech segment start, a marker, a nav, or a gap over 5 s', () => {
  const mk = (t, text) => ({ t, page: 1, k: 'type', el: 'e1-31', inputType: 'text', name: 'email', chars: text.length, text });
  const lines = (events) => {
    const b = load('bundle-ok');
    b.events = b.events.filter((e) => e.k !== 'type').concat(events).sort((a, c) => a.t - c.t);
    return weave(b, OPTS).markdown.split('\n').filter((l) => l.startsWith('[typed'));
  };
  // s002 starts at 8000: two lines
  assert.equal(lines([mk(6000, 'foo'), mk(9000, 'bar')]).length, 2);
  // marker at 11000 (inside s002 or not) between: two lines
  assert.equal(lines([mk(10000, 'foo'), mk(11500, 'bar')]).length, 2);
  // nav at 12000 between: two lines
  assert.equal(lines([mk(11800, 'foo'), mk(12100, 'bar')]).length, 2);
  // nothing between, 4.9 s apart: one line; 5.1 s apart: two
  assert.deepEqual(lines([mk(15000, 'foo'), mk(19900, 'bar')]).map((l) => l.slice(0, 14)), ['[typed 00:19.9']);
  assert.equal(lines([mk(15000, 'foo'), mk(20100, 'bar')]).length, 2);
});
