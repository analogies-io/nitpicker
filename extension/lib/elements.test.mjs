import test from 'node:test';
import assert from 'node:assert/strict';
import { createElementDictionary, isGeneratedId } from './elements.js';

// Minimal fake DOM: node(tag, attrs, children, text?)
function node(tag, attrs = {}, children = [], text = '') {
  const n = {
    tagName: tag.toUpperCase(), parentElement: null, children, _text: text, _attrs: attrs,
    id: attrs.id ?? '',
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    get textContent() { return n._text + children.map((c) => c.textContent).join(' '); },
  };
  for (const c of children) c.parentElement = n;
  return n;
}
const dict = (page = 1, position = () => 'static') => createElementDictionary({ page, getPosition: position });

test('idGenerated: generated-looking ids', () => {
  for (const id of ['j_idt12', 'form:j_idt5:save', ':r1:', 'item-12345', 'a1b2c3d4e5']) assert.equal(isGeneratedId(id), true, id);
  for (const id of ['main-nav', 'hero', 'item-12', 'cafe']) assert.equal(isGeneratedId(id), false, id);
});

test('path with a data-section anchor, nth-of-type and ancestors first', () => {
  const h1 = node('h1', {}, [], 'Title');
  const div1 = node('div');
  const div2 = node('div', {}, [h1]);
  const section = node('main', { 'data-section': 'hero' }, [div1, div2]);
  const body = node('body', {}, [section]);
  node('html', {}, [body]);
  const d = dict();
  const out = [];
  const id = d.idFor(h1, out);
  assert.equal(id, 'e1-5');
  assert.deepEqual(out.map((r) => r.tag), ['html', 'body', 'main', 'div', 'h1']);
  assert.deepEqual(out.map((r) => r.id), ['e1-1', 'e1-2', 'e1-3', 'e1-4', 'e1-5']);
  assert.equal(out[2].path, '[data-section="hero"]');
  assert.equal(out[4].path, '[data-section="hero"] > div:nth-of-type(2) > h1');
  assert.equal(out[4].section, 'hero');
  assert.equal(out[3].parent, 'e1-3');
  assert.equal(out[0].parent, null);
});

test('path without a section starts at body', () => {
  const p = node('p', {}, [], 'x');
  const body = node('body', {}, [node('nav'), p]);
  node('html', {}, [body]);
  const out = [];
  dict().idFor(p, out);
  const rec = out.find((r) => r.tag === 'p');
  assert.equal(rec.path, 'body > p');
  assert.equal(rec.section, null);
  assert.equal(out.find((r) => r.tag === 'body').path, 'body');
});

test('an element is recorded once; a second call returns the same id and emits nothing', () => {
  const p = node('p');
  node('body', {}, [p]);
  const d = dict();
  const out = [];
  const a = d.idFor(p, out), n = out.length;
  assert.equal(d.idFor(p, out), a);
  assert.equal(out.length, n);
});

test('text is whitespace-normalised and cut at 80 chars; attributes and position are read', () => {
  const long = node('a', { role: 'button', 'aria-label': 'Go', id: 'j_idt9' }, [], '  ' + 'ab  cd\n'.repeat(40));
  node('body', {}, [long]);
  const out = [];
  dict(2, () => 'sticky').idFor(long, out);
  const rec = out.at(-1);
  assert.equal(rec.id.startsWith('e2-'), true);
  assert.equal(rec.text.length, 80);
  assert.ok(rec.text.startsWith('ab cd ab cd'));
  assert.equal(rec.role, 'button');
  assert.equal(rec.ariaLabel, 'Go');
  assert.equal(rec.idAttr, 'j_idt9');
  assert.equal(rec.idGenerated, true);
  assert.equal(rec.position, 'sticky');
});

test('an empty or unknown computed position (a detached element) becomes static', () => {
  for (const bad of ['', undefined, 'inherit', 'sticky-ish']) {
    const out = [];
    dict(1, () => bad).idFor(node('div'), out);
    assert.equal(out[0].position, 'static', JSON.stringify(bad));
  }
  const out = [];
  dict(1, () => 'fixed').idFor(node('div'), out);
  assert.equal(out[0].position, 'fixed');
});

// Fake DOM with text nodes, for the code that skips sensitive subtrees.
function dom(tag, attrs = {}, kids = []) {
  const n = {
    nodeType: 1, tagName: tag.toUpperCase(), parentElement: null, _attrs: attrs, id: attrs.id ?? '',
    childNodes: kids.map((k) => (typeof k === 'string' ? { nodeType: 3, data: k, textContent: k } : k)),
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    get children() { return n.childNodes.filter((c) => c.nodeType === 1); },
    get textContent() { return n.childNodes.map((c) => c.textContent).join(''); },
    querySelectorAll(sel) {
      const out = [];
      const walk = (x) => { for (const c of x.children) { if ('autocomplete' in c._attrs || 'contenteditable' in c._attrs) out.push(c); walk(c); } };
      walk(n);
      return out;
    },
  };
  for (const c of n.children) c.parentElement = n;
  return n;
}
const sensitive = (el) => /^(current-password|cc-number)$/.test(el.getAttribute('autocomplete') ?? '');

test('a sensitive element, its descendants and the ancestors give no text from it', () => {
  const secret = dom('div', { contenteditable: 'true', autocomplete: 'current-password' }, ['s3cret ', dom('b', {}, ['XYZ'])]);
  const inner = secret.children[0];
  const note = dom('p', {}, ['hello']);
  const body = dom('body', {}, [note, secret, ' tail']);
  const d = createElementDictionary({ page: 1, getPosition: () => 'static', isSensitive: sensitive });
  const out = [];
  for (const el of [body, secret, inner, note]) d.idFor(el, out);
  const text = Object.fromEntries(out.map((r) => [r.tag, r.text]));
  assert.equal(text.div, '', 'the sensitive element itself');
  assert.equal(text.b, '', 'a descendant of the sensitive element');
  assert.equal(text.body, 'hello tail', 'an ancestor keeps its other text only');
  assert.equal(text.p, 'hello');
  assert.equal(d.textOf(secret), '');
  assert.equal(d.textOf(inner), '');
  assert.equal(d.textOf(body), 'hello tail');
  for (const r of out) assert.ok(!JSON.stringify(r).includes('s3cret') && !JSON.stringify(r).includes('XYZ'));
});

test('without a sensitive predicate the text is the plain normalised textContent', () => {
  const d = dict();
  const out = [];
  d.idFor(node('p', {}, [], '  a   b '), out);
  assert.equal(out[0].text, 'a b');
  assert.equal(d.textOf(node('p', {}, [], 'x')), 'x');
});
