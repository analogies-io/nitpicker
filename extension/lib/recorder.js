// Content-script side of a session: samples, events, element dictionary, storage snapshots, marker handling.
// Loaded by content.js with import(). Raw input only, no filtering (the dwell filter runs on the host).
import {
  MSG, SAMPLE_THROTTLE_MS, TIMER_MS, SCROLL_SETTLE_MS, WHEEL_SUM_MS, TYPE_IDLE_MS, DWELL_KEYFRAME_MS,
  NEAR_RING_RADIUS_PX, NEAR_RING_POINTS, CONTROL_KEYS,
} from './config.js';
import { MODIFIER_ORDER } from './schema.js';
import { createElementDictionary } from './elements.js';
import { filterEntries, parseCookies, snapshotStorage, isSensitiveAutocomplete } from './privacy.js';
import { createComposer } from './composer.js';

const modsOf = (e) => MODIFIER_ORDER.filter((_, i) => [e.ctrlKey, e.altKey, e.shiftKey, e.metaKey][i]).join('+');

export function init(nit) {
  let current = null;
  async function join() {
    let reply;
    try {
      reply = await chrome.runtime.sendMessage({ type: MSG.HELLO });
    } catch {
      return; // the service worker is not reachable: stay disarmed
    }
    if (current) { await current.stop(); current = null; }
    if (!reply?.armed) { nit.armed = false; return; }
    nit.modifier = reply.modifier;
    nit.armed = true;
    current = createRecorder(nit, reply);
  }
  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (msg.type === MSG.ARM) { join().then(() => respond(true)); return true; }
    if (msg.type === MSG.DISARM) {
      nit.armed = false;
      (current ? current.stop() : Promise.resolve()).then(() => { current = null; respond(true); });
      return true;
    }
    return false;
  });
  // A page frozen into the back/forward cache stops recording at pagehide (flushing what is pending): when it is shown
  // again the session may be another one or none, so it asks (HELLO) like a fresh document and emits a nav.
  window.addEventListener('pagehide', () => {
    const recorder = current;
    current = null;
    nit.armed = false;
    recorder?.flushPending();
    recorder?.stop();
  });
  window.addEventListener('pageshow', (e) => { if (e.persisted) join(); });
  join();
}

function createRecorder(nit, { page, tabId, audioStartEpochMs }) {
  const ac = new AbortController();
  const on = (target, type, fn, opts = {}) => target.addEventListener(type, fn, { capture: true, passive: true, signal: ac.signal, ...opts });
  const t = () => Math.max(0, Date.now() - audioStartEpochMs);
  const sends = new Set();
  const post = (message) => {
    const p = chrome.runtime.sendMessage(message).catch(() => {});
    sends.add(p);
    p.finally(() => sends.delete(p));
  };
  const send = (file, record) => post({ type: MSG.RECORD, file, record });
  const event = (rec) => send('events', { t: t(), page, ...rec });
  const dict = createElementDictionary({ page, isSensitive: (el) => isSensitive(el) });

  let commentKeyframeRaf = null;
  function emitComment({ meta, text }) {
    const submittedT = Math.max(meta.openT, t());
    send('events', {
      t: meta.openT,
      page,
      k: 'comment',
      n: 0,
      vx: meta.vx,
      vy: meta.vy,
      stack: meta.stack,
      text,
      submittedT,
    });
  }
  const composer = createComposer({
    signal: ac.signal,
    onSave(payload) {
      emitComment(payload);
      if (commentKeyframeRaf !== null) cancelAnimationFrame(commentKeyframeRaf);
      commentKeyframeRaf = requestAnimationFrame(() => {
        commentKeyframeRaf = null;
        keyframe('comment');
      });
    },
  });
  const isComposerEl = (el) => Boolean(composer.host && (el === composer.host || composer.host.contains(el)));
  const isComposerEvent = (e) => composer.isInside(e);
  const isComposerMutation = (r) => Boolean(
    composer.host && (
      r.target === composer.host ||
      composer.host.contains(r.target) ||
      (r.type === 'childList' && (r.addedNodes.length + r.removedNodes.length > 0) &&
        [...r.addedNodes, ...r.removedNodes].every((n) => n === composer.host))
    )
  );

  const idFor = (el) => {
    const out = [];
    const id = dict.idFor(el, out);
    for (const r of out) send('elements', r);
    return id;
  };
  const hitOf = (el) => {
    const b = el.getBoundingClientRect();
    return { id: idFor(el), r: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] };
  };
  const at = (x, y) => (document.elementsFromPoint(x, y) || []).filter((el) => !isComposerEl(el));
  const stackAt = (x, y) => at(x, y).map(hitOf);
  const nearAt = (x, y, stack) => {
    const seen = new Set(stack.map((h) => h.id));
    const out = [];
    for (let k = 0; k < NEAR_RING_POINTS; k++) {
      const a = (2 * Math.PI * k) / NEAR_RING_POINTS;
      for (const el of at(Math.round(x + NEAR_RING_RADIUS_PX * Math.cos(a)), Math.round(y + NEAR_RING_RADIUS_PX * Math.sin(a)))) {
        const h = hitOf(el);
        if (!seen.has(h.id)) { seen.add(h.id); out.push(h); }
      }
    }
    return out;
  };

  // ---- cursor samples
  let cursor = null; // last mouse position in viewport px, null before the first move
  let inside = false;
  let lastSampledPos = null;
  let lastSampleAt = 0;
  let lastStackKey = null;
  let lastTopId = null;
  let mutated = false;
  let dwellTimer = null;

  function sample(why, stack = null) {
    if (!cursor) return;
    checkNav(); // location.href is checked per sample and per timer tick
    const leave = why === 'leave';
    const st = leave ? [] : stack ?? stackAt(cursor.x, cursor.y);
    const near = leave ? [] : nearAt(cursor.x, cursor.y, st);
    lastSampleAt = Date.now();
    lastSampledPos = { x: cursor.x, y: cursor.y };
    lastStackKey = st.map((h) => h.id).join(',');
    send('samples', {
      t: t(), page, vx: cursor.x, vy: cursor.y, px: cursor.x + window.scrollX, py: cursor.y + window.scrollY,
      stack: st, near, why,
    });
    const top = st[0]?.id ?? null;
    if (top !== lastTopId) {
      lastTopId = top;
      clearTimeout(dwellTimer);
      if (top) {
        dwellTimer = setTimeout(() => { if (lastTopId === top && mutated && !composer.isOpen()) keyframe('dwell'); }, DWELL_KEYFRAME_MS);
      }
    }
  }
  let moveTimer = null;
  function moveSample() {
    if (lastSampledPos && lastSampledPos.x === cursor.x && lastSampledPos.y === cursor.y) return;
    sample('move');
  }
  on(window, 'mousemove', (e) => {
    if (isComposerEvent(e)) return;
    cursor = { x: e.clientX, y: e.clientY };
    inside = true;
    const wait = lastSampleAt + SAMPLE_THROTTLE_MS - Date.now();
    if (wait <= 0) { clearTimeout(moveTimer); moveTimer = null; moveSample(); }
    else if (!moveTimer) moveTimer = setTimeout(() => { moveTimer = null; moveSample(); }, wait);
  });
  // mouseleave does not bubble, so without capture it fires only when the pointer leaves the page itself
  on(document.documentElement ?? document, 'mouseleave', () => {
    if (cursor && inside) { inside = false; sample('leave'); }
  }, { capture: false });

  // ---- keyframes (the service worker rate-limits and captures)
  function keyframe(why) {
    mutated = false;
    post({ type: MSG.KEYFRAME_REQUEST, why, page });
  }
  const observer = new MutationObserver((records) => {
    let pageMutated = false;
    for (const r of records) {
      if (isComposerMutation(r)) continue;
      pageMutated = true;
      if (r.attributeName === 'type' && String(r.oldValue).toLowerCase() === 'password') wasPassword.add(r.target);
    }
    if (pageMutated) mutated = true;
  });
  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeOldValue: true, characterData: true });

  // ---- environment, navigation, storage
  let lastEnv = null;
  function checkEnv() {
    const env = {
      vw: window.innerWidth, vh: window.innerHeight, dpr: window.devicePixelRatio,
      scheme: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
      reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
    if (lastEnv && Object.keys(env).every((k) => env[k] === lastEnv[k])) return false;
    lastEnv = env;
    event({ k: 'env', ...env });
    return true;
  }
  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
  function snapshot() {
    send('storage', {
      t: t(), page, origin: location.origin,
      cookies: filterEntries(parseCookies(safe(() => document.cookie, ''))),
      local: safe(() => snapshotStorage(window.localStorage), []),
      session: safe(() => snapshotStorage(window.sessionStorage), []),
    });
  }
  let lastHref = null;
  function checkNav() {
    if (location.href === lastHref) return;
    lastHref = location.href;
    event({ k: 'nav', url: location.href, title: document.title, tab: tabId });
    snapshot();
    keyframe('nav');
  }

  // ---- scroll, resize
  let scrollTimer = null;
  on(window, 'scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(settleScroll, SCROLL_SETTLE_MS);
  }, { capture: false });
  function settleScroll() {
    scrollTimer = null;
    event({ k: 'scroll', x: window.scrollX, y: window.scrollY });
    sample('scroll');
    keyframe('scroll');
  }
  let resizeTimer = null;
  on(window, 'resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { resizeTimer = null; if (checkEnv()) keyframe('resize'); }, SCROLL_SETTLE_MS);
  }, { capture: false });

  // ---- clicks (reach the page untouched; marker clicks never get here, content.js swallows them first)
  function hitInfo(e) {
    const el = e.target instanceof Element ? e.target : null;
    if (!el) return null;
    return { id: idFor(el), tag: el.tagName.toLowerCase(), text: dict.textOf(el), role: el.getAttribute('role'), ariaLabel: el.getAttribute('aria-label') };
  }
  const button = (k) => (e) => {
    if (isComposerEvent(e)) return;
    event({ k, button: e.button, vx: e.clientX, vy: e.clientY, hit: hitInfo(e) });
  };
  on(window, 'mousedown', button('down'));
  on(window, 'mouseup', button('up'));

  // ---- wheel, summed per 100 ms
  let wheel = null;
  const flushWheel = () => { if (wheel) { event({ k: 'wheel', ...wheel.rec }); clearTimeout(wheel.timer); wheel = null; } };
  on(window, 'wheel', (e) => {
    if (isComposerEvent(e)) return;
    if (!wheel) wheel = { rec: { vx: e.clientX, vy: e.clientY, dx: 0, dy: 0 }, timer: setTimeout(flushWheel, WHEEL_SUM_MS) };
    wheel.rec.dx += e.deltaX;
    wheel.rec.dy += e.deltaY;
  });

  // ---- control keys
  // Enter sends or submits: the pending text is recorded first, before the page can clear or navigate away.
  on(window, 'keydown', (e) => {
    if (isComposerEvent(e)) return;
    if (e.key === 'Enter') flushTyping();
    if (CONTROL_KEYS.includes(e.key)) event({ k: 'key', key: e.key, mods: modsOf(e) });
  });

  // ---- typing: the field's whole value, except in password-like fields, which record the fact only and whose
  // value is never read (such an event says inputType 'password', chars null, no text).
  const wasPassword = new WeakSet(); // fields seen as type=password, in case the page flips them to text ("show")
  const markPasswords = (root) => root.querySelectorAll?.('input[type="password"]').forEach((el) => wasPassword.add(el));
  const isSensitive = (el) => wasPassword.has(el) || (el instanceof HTMLInputElement && el.type === 'password') || isSensitiveAutocomplete(el.getAttribute('autocomplete'));
  markPasswords(document);
  const typing = new Map(); // element -> timer
  function typeRecord(el) {
    const name = el.getAttribute('name');
    if (isSensitive(el)) {
      event({ k: 'type', el: idFor(el), inputType: 'password', name, chars: null });
      return;
    }
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      event({ k: 'type', el: idFor(el), inputType: el.type, name, chars: 0, checked: el.checked }); // the state, not the value ("on")
      return;
    }
    const inputType = el instanceof HTMLInputElement ? el.type : el instanceof HTMLTextAreaElement ? 'textarea' : 'contenteditable';
    const text = String(el.value ?? el.textContent ?? '');
    event({ k: 'type', el: idFor(el), inputType, name, chars: text.length, text });
  }
  function flushTyping() {
    for (const [el, timer] of typing) { clearTimeout(timer); typeRecord(el); }
    typing.clear();
  }
  on(window, 'input', (e) => {
    if (isComposerEvent(e)) return;
    const el = e.target;
    if (!(el instanceof Element)) return;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable)) return;
    if (el instanceof HTMLInputElement && el.type === 'password') wasPassword.add(el);
    clearTimeout(typing.get(el));
    typing.set(el, setTimeout(() => { typing.delete(el); typeRecord(el); }, TYPE_IDLE_MS));
  });

  // Text still in the idle timer is recorded when the page is about to use or clear it.
  on(window, 'change', (e) => { if (!isComposerEvent(e)) flushTyping(); });
  on(window, 'submit', (e) => { if (!isComposerEvent(e)) flushTyping(); });

  // ---- markers & typed comments (queued by content.js before this module loaded, direct afterwards)
  function targetHintFor(el, vx, vy) {
    if (!el || el === document.body || el === document.documentElement) {
      return `(${Math.round(vx)}, ${Math.round(vy)})`;
    }
    const tag = el.tagName.toLowerCase();
    const text = dict.textOf(el) || (!isSensitive(el) ? (el.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim() : '');
    return text ? `${tag} "${text}"` : tag;
  }
  function commentTrigger(p) {
    if (composer.isOpen() && composer.hasText()) {
      composer.showAlreadyOpenWarning();
      return;
    }
    const els = at(p.vx, p.vy);
    const stack = els.map(hitOf);
    const targetHint = targetHintFor(els[0] ?? null, p.vx, p.vy);
    const openT = Math.max(0, p.epochMs - audioStartEpochMs);
    composer.trigger({ vx: p.vx, vy: p.vy, targetHint, meta: { openT, vx: p.vx, vy: p.vy, stack } });
  }
  function marker(p) {
    const stack = stackAt(p.vx, p.vy);
    send('events', { t: Math.max(0, p.epochMs - audioStartEpochMs), page, k: 'marker', n: 0, vx: p.vx, vy: p.vy, button: p.button, stack });
    keyframe('marker');
  }
  nit.onMarker = marker;
  nit.onComment = commentTrigger;
  nit.isComposerEvent = isComposerEvent;
  nit.onComposerKey = composer.handleKey;
  for (const p of nit.pending.splice(0)) {
    if (p.kind === 'comment') commentTrigger(p);
    else marker(p);
  }

  // ---- 1 s timer: element under a still cursor, navigation, environment
  const timer = setInterval(() => {
    checkNav();
    checkEnv();
    if (cursor && inside) {
      const stack = stackAt(cursor.x, cursor.y);
      if (stack.map((h) => h.id).join(',') !== lastStackKey) sample('timer', stack);
    }
  }, TIMER_MS);

  checkNav();
  checkEnv();

  function flushComment() {
    const draft = composer.commitAndClose();
    if (draft) emitComment(draft);
  }

  return {
    // Pending records of a page that goes away (or is frozen into the bfcache) are written, not dropped.
    flushPending() {
      flushComment();
      flushWheel();
      flushTyping();
      if (scrollTimer !== null) {
        clearTimeout(scrollTimer);
        scrollTimer = null;
        event({ k: 'scroll', x: window.scrollX, y: window.scrollY });
      }
    },
    async stop() {
      clearInterval(timer);
      for (const id of [moveTimer, scrollTimer, resizeTimer, dwellTimer]) clearTimeout(id);
      if (commentKeyframeRaf !== null) { cancelAnimationFrame(commentKeyframeRaf); commentKeyframeRaf = null; }
      flushComment();
      flushWheel();
      flushTyping();
      observer.disconnect();
      ac.abort();
      if (nit.onMarker === marker) nit.onMarker = null;
      if (nit.onComment === commentTrigger) nit.onComment = null;
      if (nit.isComposerEvent === isComposerEvent) nit.isComposerEvent = null;
      if (nit.onComposerKey === composer.handleKey) nit.onComposerKey = null;
      await Promise.all([...sends]);
    },
  };
}
