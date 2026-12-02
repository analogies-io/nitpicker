import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODIFIER_ORDER } from './lib/schema.js';

// content.js is a classic script and cannot import lib/schema.js synchronously; its copy of the order must match.
test('content.js modifier order equals MODIFIER_ORDER of schema.js', () => {
  const src = readFileSync(new URL('./content.js', import.meta.url), 'utf8');
  const m = /const MODIFIER_ORDER = (\[[^\]]*\])/.exec(src);
  assert.ok(m, 'MODIFIER_ORDER literal found');
  assert.deepEqual(JSON.parse(m[1].replace(/'/g, '"')), MODIFIER_ORDER);
});
