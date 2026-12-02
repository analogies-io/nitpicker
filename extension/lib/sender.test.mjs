import test from 'node:test';
import assert from 'node:assert/strict';
import { fromContentScript } from './sender.js';

const BASE = 'chrome-extension://abc/';
test('a sender with a tab and a web page URL is a content script; extension contexts are not', () => {
  assert.equal(fromContentScript({ tab: { id: 1 }, url: 'https://site.example/', frameId: 0 }, BASE), true);
  assert.equal(fromContentScript({ tab: { id: 1 }, frameId: 0 }, BASE), true, 'a tab and no URL is not trusted');
  assert.equal(fromContentScript({ tab: { id: 1 }, url: `${BASE}options.html` }, BASE), false, 'options page open in a tab');
  assert.equal(fromContentScript({ url: `${BASE}offscreen.html` }, BASE), false);
  assert.equal(fromContentScript({ url: `${BASE}background.js` }, BASE), false);
  assert.equal(fromContentScript(undefined, BASE), false);
});
