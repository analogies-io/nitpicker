import test from 'node:test';
import assert from 'node:assert/strict';
import { filterEntries, parseCookies, snapshotStorage, isDeniedName, maskedValue, isSensitiveAutocomplete } from './privacy.js';

const names = (list) => list.map((e) => e.name);

test('session-like names are dropped', () => {
  for (const n of ['JSESSIONID', 'connect.sid', 'XSRF-TOKEN', 'auth_token', 'PHPSESSID', 'sid', 'userSid', 'csrftoken', 'my_secret', 'Password', 'jwt']) {
    assert.equal(isDeniedName(n), true, n);
  }
});

test('ordinary names are kept', () => {
  for (const n of ['sidebar-collapsed', 'menu.expanded', 'theme', 'inside', 'consider']) {
    assert.equal(isDeniedName(n), false, n);
  }
});

test('filterEntries drops denied names and keeps the rest in order', () => {
  const out = filterEntries([
    { name: 'JSESSIONID', value: 'abc' }, { name: 'sidebar-collapsed', value: 'yes' }, { name: 'theme', value: 'dark' },
  ]);
  assert.deepEqual(names(out), ['sidebar-collapsed', 'theme']);
});

test('JWT and 40-char hex are masked', () => {
  const out = filterEntries([
    { name: 'a', value: 'eyJhbGciOiJIUzI1NiJ9.e30.x' },
    { name: 'b', value: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0' },
  ]);
  assert.deepEqual(out, [{ name: 'a', value: '', masked: true }, { name: 'b', value: '', masked: true }]);
});

test('short words and number-only values stay unmasked', () => {
  const out = filterEntries([{ name: 'a', value: 'open' }, { name: 'b', value: '1700000000000' }, { name: 'c', value: 'a long sentence with 2 words' }]);
  assert.deepEqual(out.map((e) => e.masked), [undefined, undefined, undefined]);
  assert.equal(maskedValue('abcdefghij1234'), false); // 14 chars
  assert.equal(maskedValue('abcdefghijklmnop'), false); // no digit
  assert.equal(maskedValue('abcdefghijklmno1'), true); // 16 chars, letter and digit
});

test('a 9 KB value is cut to 8 KB and flagged', () => {
  const [e] = filterEntries([{ name: 'big', value: 'ab cd '.repeat(1500) }]); // 9000 chars
  assert.equal(e.value.length, 8192);
  assert.equal(e.truncated, true);
});

test('parseCookies splits document.cookie', () => {
  assert.deepEqual(parseCookies('a=1; b=two=2; ; c='), [
    { name: 'a', value: '1' }, { name: 'b', value: 'two=2' }, { name: 'c', value: '' },
  ]);
  assert.deepEqual(parseCookies(''), []);
});

test('snapshotStorage reads a Storage-like object and survives a throwing one', () => {
  const store = (o) => ({ get length() { return Object.keys(o).length; }, key: (i) => Object.keys(o)[i], getItem: (k) => o[k] });
  assert.deepEqual(snapshotStorage(store({ theme: 'dark', token: 'x' })), [{ name: 'theme', value: 'dark' }]);
  assert.deepEqual(snapshotStorage({ get length() { throw new Error('SecurityError'); } }), []);
});

test('autocomplete tokens that hold secrets are sensitive, others are not', () => {
  for (const v of ['cc-number', 'cc-csc', 'one-time-code', 'current-password', 'new-password', 'section-a billing CC-exp', ' New-Password ']) {
    assert.equal(isSensitiveAutocomplete(v), true, v);
  }
  for (const v of ['', null, undefined, 'off', 'email', 'username', 'name', 'on', 'cc']) assert.equal(isSensitiveAutocomplete(v), false, String(v));
});

test('a JWT embedded in a longer string or JSON value is masked like a whole-token value', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123';
  const out = filterEntries([
    { name: 'persist:root', value: JSON.stringify({ user: { accessToken: jwt } }) },
    { name: 'user', value: JSON.stringify({ id: 1, token: jwt }) },
    { name: 'header', value: `Bearer ${jwt} for you` },
    { name: 'plain', value: JSON.stringify({ theme: 'dark', eyJ: 'not a token' }) },
  ]);
  assert.deepEqual(out.map((e) => [e.name, e.masked === true]), [['persist:root', true], ['user', true], ['header', true], ['plain', false]]);
  for (const e of out.filter((x) => x.masked)) assert.equal(e.value, '');
  assert.equal(maskedValue('eyJ'), true, 'a value that starts with eyJ stays masked');
});

test('ordinary values that merely contain "eyJ" after a letter are not masked; encoded and JSON-embedded tokens are', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123';
  for (const v of ['{"lib":"surveyJs.core.min"}', 'https://cdn.example/monkeyJump.v1.2/app']) assert.equal(maskedValue(v), false, v);
  for (const v of [`%22${jwt}%22`, `{"t":"${jwt}"}`, `a=${jwt}`, `x:${jwt}`]) assert.equal(maskedValue(v), true, v);
});
