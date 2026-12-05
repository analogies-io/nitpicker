import test from 'node:test';
import assert from 'node:assert/strict';
import { startProblem, setupProblem, PROBLEM, isPage } from './start-guard.js';

const WEB = 'https://example.org/';
const base = { testMode: false, micGranted: true, url: WEB };

test('a granted microphone and a web page: nothing stops the start, with no folder anywhere', () => {
  assert.equal(startProblem(base), null);
});

test('a missing microphone grant stops the start', () => {
  const p = startProblem({ ...base, micGranted: false });
  assert.equal(p.kind, PROBLEM.MIC);
  assert.equal(p.message, 'Recording did not start: grant the microphone or switch to comments-only in Options');
});

test('comments-only mode (recordVoice: false) requires no microphone grant, but still checks the page URL', () => {
  assert.equal(setupProblem({ micGranted: false, recordVoice: false }), null);
  assert.equal(startProblem({ ...base, micGranted: false, recordVoice: false }), null);
  const badUrl = startProblem({ ...base, micGranted: false, recordVoice: false, url: 'chrome://newtab/' });
  assert.equal(badUrl.kind, PROBLEM.NOT_A_PAGE);
});

test('only http, https and file pages can be recorded', () => {
  for (const url of ['chrome-extension://abc/options.html', 'chrome://newtab/', 'about:blank', '', undefined, 'devtools://x']) {
    const p = startProblem({ ...base, url });
    assert.equal(p.kind, PROBLEM.NOT_A_PAGE, String(url));
    assert.match(p.message, /^Open the page you want to record, then start \(saw (no tab|a tab without URL|[a-z-]+:)\)$/);
  }
  assert.match(startProblem({ ...base, url: 'chrome-extension://abc/options.html' }).message, /saw chrome-extension:\)$/);
  assert.match(startProblem({ ...base, url: undefined }).message, /saw no tab\)$/);
  for (const url of [WEB, 'http://localhost:9002/', 'file:///tmp/a.html']) assert.equal(isPage(url), true, url);
});

test('test mode skips the microphone check but not the page check', () => {
  const t = { ...base, testMode: true, micGranted: false };
  assert.equal(startProblem(t), null);
  assert.equal(startProblem({ ...t, url: 'chrome-extension://abc/options.html' }).kind, PROBLEM.NOT_A_PAGE);
});

test('the guard has no folder problem left', () => {
  assert.deepEqual(Object.keys(PROBLEM).sort(), ['MIC', 'NOT_A_PAGE']);
});

test('setupProblem is the microphone problem only, null once granted', () => {
  assert.equal(setupProblem({ micGranted: true }), null);
  assert.equal(setupProblem({ micGranted: false }).kind, PROBLEM.MIC);
});
