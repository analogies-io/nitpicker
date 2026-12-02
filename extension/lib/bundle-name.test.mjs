import test from 'node:test';
import assert from 'node:assert/strict';
import { slugOf, bundleName } from './bundle-name.js';

test('slug from host and path: [a-z0-9-], at most 40 chars', () => {
  assert.equal(slugOf('http://localhost:9002/pricing'), 'localhost-9002-pricing');
  assert.equal(slugOf('https://Example.com/A/B?x=1#y'), 'example-com-a-b');
  assert.ok(slugOf(`https://example.com/${'abc/'.repeat(30)}`).length <= 40);
  assert.match(slugOf(`https://example.com/${'abc/'.repeat(30)}`), /^[a-z0-9-]+$/);
  assert.equal(slugOf(''), 'page');
});

test('bundleName is local time YYYY-MM-DD-HHMMSS plus the slug', () => {
  const ms = new Date(2026, 10, 26, 9, 5, 7).getTime();
  assert.equal(bundleName(ms, 'http://localhost:9002/'), '2026-11-26-090507-localhost-9002');
});
