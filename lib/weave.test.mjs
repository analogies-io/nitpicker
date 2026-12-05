import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readBundle } from './bundle.js';
import { weave, analyse, READ_LINE, READ_LINE_COMMENTS_ONLY, READ_LINE_MIXED } from './weave.js';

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

test('bundle-comments gives transcript.expected.md byte for byte', () => {
  assert.equal(weave(load('bundle-comments'), OPTS).markdown, expected('bundle-comments'));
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

test('READ_LINE_COMMENTS_ONLY and READ_LINE_MIXED document comment tokens and --comments', () => {
  assert.match(READ_LINE_COMMENTS_ONLY, /\[cNNN mm:ss\.d · <hint>\]/);
  assert.match(READ_LINE_COMMENTS_ONLY, /crops\/cNNN\.png/);
  assert.match(READ_LINE_COMMENTS_ONLY, /bin\/at <bundle> --comments/);
  assert.match(READ_LINE_MIXED, /\[cNNN mm:ss\.d · <hint>\]/);
  assert.match(READ_LINE_MIXED, /## Comments/);
  assert.match(READ_LINE_MIXED, /crops\/cNNN\.png/);
  assert.match(READ_LINE_MIXED, /bin\/at <bundle> --comments/);
  assert.match(READ_LINE_MIXED, /dwelt longest/);
  assert.match(READ_LINE_MIXED, /click-time/);
});

test('analyse exposes comments with cNNN ids and breaksRun splits typing runs across a comment', () => {
  const b = load('bundle-ok');
  const mk = (t, text) => ({ t, page: 1, k: 'type', el: 'e1-31', inputType: 'text', name: 'email', chars: text.length, text });
  b.events = b.events.filter((e) => e.k !== 'type').concat([
    mk(15000, 'foo'),
    { t: 16000, page: 2, k: 'comment', n: 1, vx: 100, vy: 200, stack: [], text: 'broken here', submittedT: 16200 },
    mk(17000, 'bar'),
  ]).sort((a, c) => a.t - c.t);
  const a = analyse(b, OPTS);
  assert.deepEqual(a.comments.map((c) => c.id), ['c001']);
  const typed = weave(b, OPTS).markdown.split('\n').filter((l) => l.startsWith('[typed'));
  assert.equal(typed.length, 2);
});

test('comments-only bundle with 0 comments uses Audio: none and (no typed comments)', () => {
  const b = load('bundle-silence');
  b.session = { ...b.session, audio: null };
  b.words = null;
  const md = weave(b, OPTS).markdown;
  assert.ok(md.includes('- Audio: none (comments-only session)\n'), md);
  assert.equal(md.includes('- Settings:'), false);
  assert.ok(md.includes(`${READ_LINE_COMMENTS_ONLY}\n\n(no typed comments)\n[nav 00:00.0`), md);
  assert.equal(md.includes('## Voice'), false);
  assert.equal(md.includes('## Comments'), false);
});

test('comments-only bundle with comments sorts tie ranks (nav/typed 0, comment 1, marker 2) and separates comments with single blank lines', () => {
  const b = load('bundle-silence');
  b.session = { ...b.session, audio: null };
  b.words = null;
  // Remove existing markers so we control exact timestamps, add comment at 0 (first entry), adjacent comments, and tie at 2000
  b.events = [
    { t: 0, page: 1, k: 'nav', url: 'http://localhost:9002/', title: 'Home', tab: 1 },
    { t: 0, page: 1, k: 'comment', n: 1, vx: 10, vy: 20, stack: [{ id: 'e1-2', r: [0, 0, 100, 30] }], text: 'First line\nSecond line', submittedT: 500 },
    { t: 1000, page: 1, k: 'comment', n: 2, vx: 30, vy: 40, stack: [], text: 'Empty stack comment', submittedT: 1200 },
    { t: 2000, page: 1, k: 'type', el: 'e1-2', inputType: 'text', name: 'q', chars: 2, text: 'hi' },
    { t: 2000, page: 1, k: 'comment', n: 3, vx: 50, vy: 60, stack: [], text: 'At 2s', submittedT: 2100 },
    { t: 2000, page: 1, k: 'marker', n: 1, vx: 70, vy: 80, button: 0, stack: [{ id: 'e1-1', r: [0, 0, 100, 100] }] },
  ];
  const md = weave(b, OPTS).markdown;
  assert.equal(md.includes('(no typed comments)'), false);
  assert.ok(md.endsWith('\n') && !md.endsWith('\n\n'));
  const expectedBody = [
    '[nav 00:00.0 http://localhost:9002/]',
    '',
    '[c001 00:00.0 · div "FAQ" e1-2]',
    'First line',
    'Second line',
    '',
    '[c002 00:01.0 · -]',
    'Empty stack comment',
    '',
    '[typed 00:02.0 div "FAQ" e1-2 "hi"]',
    '',
    '[c003 00:02.0 · -]',
    'At 2s',
    '',
    '★[m001 00:02.0 · body e1-1]',
  ].join('\n');
  assert.ok(md.endsWith(`\n\n${expectedBody}\n`), md);
});

test('comments-only bundle starting with a comment has exactly 1 blank line after header', () => {
  const b = load('bundle-silence');
  b.session = { ...b.session, audio: null };
  b.words = null;
  b.events = [
    { t: 0, page: 1, k: 'comment', n: 1, vx: 10, vy: 20, stack: [], text: 'Right at start', submittedT: 100 },
  ];
  const md = weave(b, OPTS).markdown;
  assert.ok(md.includes(`${READ_LINE_COMMENTS_ONLY}\n\n[c001 00:00.0 · -]\nRight at start\n`), md);
});

test('mixed session splits ## Voice and ## Comments, includes navs in ## Comments only when > 1 nav', () => {
  // Multi-nav mixed (bundle-ok has 2 navs)
  const b = load('bundle-ok');
  b.events.push(
    { t: 5500, page: 1, k: 'comment', n: 1, vx: 100, vy: 120, stack: [{ id: 'e1-30', r: [650, 560, 200, 48] }], text: 'Voice + comment 1', submittedT: 6000 },
    { t: 13000, page: 2, k: 'comment', n: 2, vx: 200, vy: 220, stack: [{ id: 'e2-5', r: [500, 250, 400, 300] }], text: 'Page 2\ndetails', submittedT: 13500 },
  );
  b.events.sort((a, c) => a.t - c.t);
  const md = weave(b, OPTS).markdown;
  assert.ok(md.includes('- Settings: model large-v3-turbo, min-prob 0.5, min-dwell 400 ms\n- Typed comments: 2 (see ## Comments below)\n'), md);
  assert.ok(md.includes(`${READ_LINE_MIXED}\n\n## Voice\n\n`), md);
  const [voicePart, commentsPart] = md.split('\n## Comments\n\n');
  assert.ok(voicePart.includes('[s001 '));
  assert.ok(voicePart.includes('★[m002 '));
  assert.equal(voicePart.includes('Voice + comment 1'), false);
  assert.equal(voicePart.includes('c001'), false);
  assert.equal(commentsPart, [
    '[nav 00:00.0 http://localhost:9002/]',
    '',
    '[c001 00:05.5 · [data-section=hero] > a "Start free trial" e1-30]',
    'Voice + comment 1',
    '',
    '[nav 00:12.0 http://localhost:9002/pricing]',
    '',
    '[c002 00:13.0 · [data-section=pricing] > p "Cena \'planu\' (60 min)" e2-5]',
    'Page 2',
    'details',
    '',
  ].join('\n'));

  // Single-nav mixed + silence (bundle-silence has 1 nav, 0 segments)
  const bs = load('bundle-silence');
  bs.events.push({ t: 3000, page: 1, k: 'comment', n: 1, vx: 10, vy: 20, stack: [], text: 'Silent voice with comment', submittedT: 3200 });
  bs.events.sort((a, c) => a.t - c.t);
  const mds = weave(bs, OPTS).markdown;
  const [vp, cp] = mds.split('\n## Comments\n\n');
  assert.ok(vp.includes('## Voice\n\n(no speech recognised)\n[nav 00:00.0 '), vp);
  assert.ok(vp.includes('★[m001 '));
  assert.equal(cp, '[c001 00:03.0 · -]\nSilent voice with comment\n');
});
