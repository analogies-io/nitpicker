import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { MODIFIER_ORDER } from './lib/schema.js';

// content.js is a classic script and cannot import lib/schema.js synchronously; its copy of the order must match.
test('content.js modifier order equals MODIFIER_ORDER of schema.js', () => {
  const src = readFileSync(new URL('./content.js', import.meta.url), 'utf8');
  const m = /const MODIFIER_ORDER = (\[[^\]]*\])/.exec(src);
  assert.ok(m, 'MODIFIER_ORDER literal found');
  assert.deepEqual(JSON.parse(m[1].replace(/'/g, '"')), MODIFIER_ORDER);
});

function loadContentScript() {
  const listeners = new Map();
  const src = readFileSync(new URL('./content.js', import.meta.url), 'utf8');
  const fakeWindow = {
    __nitpickerLoaded: false,
    addEventListener(type, fn, capture) {
      assert.equal(capture, true);
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  fakeWindow.window = fakeWindow;
  const ctx = vm.createContext({
    window: fakeWindow,
    chrome: { runtime: { getURL: (p) => `chrome-extension://self/${p}` } },
    setTimeout,
    clearTimeout,
    Date,
    console,
  });
  // Intercept dynamic import() by replacing `import(...)` in a copy for Node vm testing
  const instrumented = src.replace(/import\(chrome\.runtime\.getURL\('lib\/recorder\.js'\)\)/, 'Promise.resolve({ init: (n) => { globalThis.__nit = n; } })');
  vm.runInContext(instrumented, ctx);
  return {
    getNit: () => ctx.__nit,
    dispatch(type, props = {}) {
      const calls = { prevented: 0, stopped: 0 };
      const e = {
        type,
        isTrusted: true,
        detail: 1,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
        clientX: 0,
        clientY: 0,
        button: 0,
        key: '',
        preventDefault() { calls.prevented++; },
        stopImmediatePropagation() { calls.stopped++; },
        ...props,
      };
      for (const fn of listeners.get(type) ?? []) fn(e);
      return { event: e, ...calls };
    },
  };
}

test('content.js routes left/right modifier clicks to marker/comment, respects !swallowing composer bypass, and isolates composer keys', async () => {
  const h = loadContentScript();
  await new Promise((r) => setImmediate(r));
  const nit = h.getNit();
  assert.ok(nit, 'nit bridge handed to recorder.init');

  nit.armed = true;
  nit.modifier = 'Ctrl+Shift';

  // Pending queue before onMarker/onComment attach
  const r1 = h.dispatch('pointerdown', { ctrlKey: true, shiftKey: true, button: 2, clientX: 120, clientY: 240 });
  assert.equal(r1.prevented, 1);
  assert.equal(r1.stopped, 1);
  // Simulate composer already overlapping (vx, vy) while swallowing === true: MUST NOT bypass!
  let insideComposer = true;
  nit.isComposerEvent = () => insideComposer;
  const r1ctx = h.dispatch('contextmenu', { ctrlKey: true, shiftKey: true, button: 2, clientX: 120, clientY: 240 });
  assert.equal(r1ctx.prevented, 1, 'contextmenu still swallowed while swallowing=true');
  assert.equal(r1ctx.stopped, 1);
  const r1up = h.dispatch('pointerup', { button: 2, clientX: 120, clientY: 240 });
  assert.equal(r1up.prevented, 1);
  await new Promise((r) => setTimeout(r, 10));

  // Left-click on page (outside composer) queued as marker
  insideComposer = false;
  h.dispatch('pointerdown', { ctrlKey: true, shiftKey: true, button: 0, clientX: 10, clientY: 20 });
  h.dispatch('pointerup', { button: 0, clientX: 10, clientY: 20 });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(nit.pending.length, 2);
  assert.equal(nit.pending[0].kind, 'comment');
  assert.deepEqual([nit.pending[0].vx, nit.pending[0].vy, nit.pending[0].button], [120, 240, 2]);
  assert.equal(nit.pending[1].kind, 'marker');
  assert.deepEqual([nit.pending[1].vx, nit.pending[1].vy, nit.pending[1].button], [10, 20, 0]);

  // When !swallowing and isComposerEvent is true, even a modifier pointerdown inside composer is untouched
  insideComposer = true;
  const rBypassDown = h.dispatch('pointerdown', { ctrlKey: true, shiftKey: true, button: 2, clientX: 150, clientY: 260 });
  assert.equal(rBypassDown.prevented, 0);
  assert.equal(rBypassDown.stopped, 0);
  assert.equal(nit.pending.length, 2, 'modifier pointerdown inside composer did not trigger');
  const rBypassCtx = h.dispatch('contextmenu', { button: 2, clientX: 150, clientY: 260 });
  assert.equal(rBypassCtx.prevented, 0);
  assert.equal(rBypassCtx.stopped, 0);

  // pointercancel resets swallowing even if pointerup never fires
  insideComposer = false;
  h.dispatch('pointerdown', { ctrlKey: true, shiftKey: true, button: 2, clientX: 50, clientY: 50 });
  h.dispatch('pointercancel');
  insideComposer = true;
  const afterCancel = h.dispatch('mousedown', { button: 2, clientX: 50, clientY: 50 });
  assert.equal(afterCancel.prevented, 0, 'pointercancel reset swallowing');

  // Missed pointerup: a new plain pointerdown on composer or host page resets swallowing (no swallow, no phantom trigger)
  const comments = [];
  const markers = [];
  nit.onComment = (p) => comments.push(p);
  nit.onMarker = (p) => markers.push(p);

  insideComposer = false;
  h.dispatch('pointerdown', { ctrlKey: true, shiftKey: true, button: 2, clientX: 300, clientY: 400 });
  assert.equal(comments.length, 1);
  // No pointerup! Next plain pointerdown inside composer resets swallowing and bypasses
  insideComposer = true;
  const plainComposerDown = h.dispatch('pointerdown', { button: 0, clientX: 310, clientY: 410 });
  assert.equal(plainComposerDown.prevented, 0, 'plain pointerdown on composer after missed pointerup is not swallowed');
  assert.equal(plainComposerDown.stopped, 0);
  const plainComposerUp = h.dispatch('pointerup', { button: 0, clientX: 310, clientY: 410 });
  assert.equal(plainComposerUp.prevented, 0);

  // Missed pointerup followed by plain pointerdown on host page resets swallowing
  insideComposer = false;
  h.dispatch('pointerdown', { ctrlKey: true, shiftKey: true, button: 0, clientX: 15, clientY: 25 });
  assert.equal(markers.length, 1);
  const plainHostDown = h.dispatch('pointerdown', { button: 0, clientX: 40, clientY: 50 });
  assert.equal(plainHostDown.prevented, 0, 'plain pointerdown on host page after missed pointerup is not swallowed');
  assert.equal(plainHostDown.stopped, 0);
  assert.equal(markers.length, 1, 'no phantom marker');
  assert.equal(comments.length, 1, 'no phantom comment');

  // Pending endGesture timer is cancelled if a new modifier pointerdown starts immediately
  h.dispatch('pointerdown', { ctrlKey: true, shiftKey: true, button: 0, clientX: 20, clientY: 20 });
  h.dispatch('pointerup', { button: 0, clientX: 20, clientY: 20 }); // schedules endGesture timer
  h.dispatch('pointerdown', { ctrlKey: true, shiftKey: true, button: 2, clientX: 25, clientY: 25 }); // cancels old endGesture timer
  await new Promise((r) => setTimeout(r, 15));
  const stillSwallowing = h.dispatch('contextmenu', { button: 2, clientX: 25, clientY: 25 });
  assert.equal(stillSwallowing.prevented, 1, 'old endGesture timer did not clear new gesture swallowing');
  h.dispatch('blur');
  const afterBlurDown = h.dispatch('mousedown', { button: 0, clientX: 25, clientY: 25 });
  assert.equal(afterBlurDown.prevented, 0, 'window blur cleared swallowing');

  // Keyboard isolation + closingKeys lifecycle
  let shouldClose = false;
  const keys = [];
  nit.onComposerKey = (e) => {
    keys.push(e.key);
    if (shouldClose) {
      insideComposer = false; // simulates synchronous unmount on Escape / non-empty Ctrl+Enter
      return true;
    }
    return false;
  };

  insideComposer = true;
  // Empty Ctrl+Enter returns false: 'Enter' keyup after unmount/exit must NOT be swallowed via closingKeys
  const emptyEnter = h.dispatch('keydown', { key: 'Enter', ctrlKey: true });
  assert.equal(emptyEnter.stopped, 1);
  insideComposer = false;
  const afterEmptyUp = h.dispatch('keyup', { key: 'Enter' });
  assert.equal(afterEmptyUp.stopped, 0, 'empty Ctrl+Enter did not add Enter to closingKeys');

  // Non-empty Ctrl+Enter returns true: immediate keyup after unmount IS swallowed
  insideComposer = true;
  shouldClose = true;
  const saveDown = h.dispatch('keydown', { key: 'Enter', ctrlKey: true });
  assert.equal(saveDown.stopped, 1);
  assert.equal(insideComposer, false);
  const saveUp = h.dispatch('keyup', { key: 'Enter' });
  assert.equal(saveUp.stopped, 1, 'closingKeys swallowed Enter keyup after save');

  // window blur clears closingKeys so later host keyup is untouched
  insideComposer = true;
  h.dispatch('keydown', { key: 'Escape' });
  h.dispatch('blur');
  const escUpAfterBlur = h.dispatch('keyup', { key: 'Escape' });
  assert.equal(escUpAfterBlur.stopped, 0, 'blur cleared closingKeys');

  // Fresh host keydown clears any stale closingKeys entry
  insideComposer = true;
  h.dispatch('keydown', { key: 'Escape' });
  const hostDown = h.dispatch('keydown', { key: 'Escape' });
  assert.equal(hostDown.stopped, 0);
  const hostUp = h.dispatch('keyup', { key: 'Escape' });
  assert.equal(hostUp.stopped, 0, 'fresh host keydown cleared stale closingKeys entry');

  assert.deepEqual(keys, ['Enter', 'Enter', 'Escape', 'Escape']);
});
