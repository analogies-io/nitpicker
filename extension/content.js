// Classic content script, top frame, run_at document_start. It registers the marker/comment and composer keyboard
// listeners synchronously so they run before any page listener, then loads the recorder module (an import() resolves
// later than page scripts may run). Listeners act only while the session has armed this document (nit.armed).
(() => {
  if (window.__nitpickerLoaded) return;
  window.__nitpickerLoaded = true;

  // Same list as MODIFIER_ORDER in lib/schema.js (checked by extension/content.test.mjs).
  const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
  const MARKER_EVENT_TYPES = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu'];
  const KEY_EVENT_TYPES = ['keydown', 'keyup', 'keypress'];
  // True from a pointerdown taken as a marker/comment trigger to the end of that pointer gesture: the rest of the
  // gesture is swallowed whatever the modifiers are by then, so a key released before the button does not leak the
  // click or contextmenu to the page. Clicks that no pointer made (keyboard activation, el.click(), implicit form
  // submission) are never swallowed.
  let swallowing = false;
  let endTimer = null;
  const clearEndTimer = () => {
    if (endTimer !== null) { clearTimeout(endTimer); endTimer = null; }
  };
  const nit = { armed: false, modifier: null, pending: [], onMarker: null, onComment: null, isComposerEvent: null, onComposerKey: null };
  const comboOf = (e) => MODIFIER_ORDER.filter((_, i) => [e.ctrlKey, e.altKey, e.shiftKey, e.metaKey][i]).join('+');

  const CLICK_TYPES = ['click', 'auxclick', 'dblclick'];
  const endGesture = () => {
    clearEndTimer();
    endTimer = setTimeout(() => { endTimer = null; swallowing = false; }, 0); // after the click, auxclick, contextmenu and dblclick of the same release
  };
  for (const type of MARKER_EVENT_TYPES) {
    window.addEventListener(type, (e) => {
      if (!nit.armed) { clearEndTimer(); swallowing = false; return; }
      if (type === 'pointerdown') {
        clearEndTimer();
        if (nit.isComposerEvent?.(e)) { swallowing = false; return; }
        swallowing = comboOf(e) === nit.modifier;
      } else if (!swallowing && nit.isComposerEvent?.(e)) {
        return;
      }
      if (!swallowing) return;
      if (CLICK_TYPES.includes(type) && (!e.isTrusted || e.detail === 0)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type === 'pointerup') endGesture();
      if (type !== 'pointerdown') return;
      const p = { epochMs: Date.now(), vx: e.clientX, vy: e.clientY, button: e.button };
      if (e.button === 2) {
        if (nit.onComment) nit.onComment(p);
        else nit.pending.push({ kind: 'comment', ...p });
      } else {
        if (nit.onMarker) nit.onMarker(p);
        else nit.pending.push({ kind: 'marker', ...p });
      }
    }, true);
  }
  window.addEventListener('pointercancel', () => { clearEndTimer(); swallowing = false; }, true);

  const closingKeys = new Set();
  for (const type of KEY_EVENT_TYPES) {
    window.addEventListener(type, (e) => {
      if (!nit.armed) { closingKeys.clear(); return; }
      if (type === 'keyup' && closingKeys.delete(e.key)) {
        e.stopImmediatePropagation();
        return;
      }
      if (!nit.isComposerEvent?.(e)) {
        if (type === 'keydown') closingKeys.delete(e.key);
        return;
      }
      if (type === 'keydown' && nit.onComposerKey?.(e)) closingKeys.add(e.key);
      e.stopImmediatePropagation();
    }, true);
  }
  window.addEventListener('blur', () => {
    clearEndTimer();
    swallowing = false;
    closingKeys.clear();
  }, true);

  import(chrome.runtime.getURL('lib/recorder.js'))
    .then((m) => m.init(nit))
    .catch((e) => console.error('[nitpicker] recorder failed to load', e));
})();
