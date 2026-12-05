// bin/replay: rebuilds the page state in Playwright's Chromium by replaying recorded input by coordinates, with the
// recorded timing, and compares what is under each click with the recording.
import { chromium } from 'playwright';
import { join } from 'node:path';
import { formatTime } from './weave.js';

const BUTTONS = ['left', 'middle', 'right'];
const MODS = { Ctrl: 'Control', Alt: 'Alt', Shift: 'Shift', Meta: 'Meta' };
export const NAV_CHECK_MS = 1000;
export const SCROLL_TOLERANCE_PX = 2;
const TEXT_MAX = 80; // same cut as the recorder's hit text (extension/lib/recorder.js)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Seeds storage once per origin, before the page's own scripts (init scripts run before any document script).
function storageScript(origin, local, session) {
  return `(() => { if (location.origin !== ${JSON.stringify(origin)}) return;
    try { if (sessionStorage.getItem('__nitpicker_seeded')) return; sessionStorage.setItem('__nitpicker_seeded', '1');
    for (const [k, v] of ${JSON.stringify(local)}) localStorage.setItem(k, v);
    for (const [k, v] of ${JSON.stringify(session)}) sessionStorage.setItem(k, v); } catch {} })();`;
}
const usable = (list) => list.filter((e) => !e.masked && !e.truncated);

export const imageName = (ms) => `replay-${formatTime(ms).replace(/:/g, '-')}.png`;

// opts: { from?: ms, to: ms, headed?: boolean, launchOptions?: object, onWarning?: fn }
export async function replay(bundle, opts) {
  const { session, samples, events, storage } = bundle;
  const { from = 0, to } = opts;
  const warnings = [];
  const warn = (w) => { warnings.push(w); opts.onWarning?.(w); };
  const env = events.find((e) => e.k === 'env');
  const browser = await chromium.launch({ headless: !opts.headed, ...opts.launchOptions });
  try {
    const context = await browser.newContext({
      viewport: env ? { width: env.vw, height: env.vh } : null,
      deviceScaleFactor: env?.dpr ?? 1,
      colorScheme: env?.scheme ?? 'light',
      reducedMotion: env?.reducedMotion ? 'reduce' : 'no-preference',
    });
    const seeded = new Set();
    for (const snap of storage) {
      if (seeded.has(snap.origin)) continue;
      seeded.add(snap.origin);
      const cookies = usable(snap.cookies).map((c) => ({ name: c.name, value: c.value, url: snap.origin }));
      if (cookies.length) await context.addCookies(cookies);
      await context.addInitScript(storageScript(snap.origin, usable(snap.local).map((e) => [e.name, e.value]), usable(snap.session).map((e) => [e.name, e.value])));
    }
    const page = await context.newPage();
    await page.goto(session.startUrl);

    // Timeline: samples (moves) and events; markers, comments and keyframes are not replayed, nav is checked 1 s later.
    const items = [];
    for (const s of samples) if (s.stack.length > 0 && s.why !== 'leave') items.push({ t: s.t, order: 0, run: () => page.mouse.move(s.vx, s.vy) });
    let firstNav = true;
    for (const e of events) {
      switch (e.k) {
        case 'down':
          items.push({ t: e.t, order: 1, run: async () => { await page.mouse.move(e.vx, e.vy); await checkDrift(e); await page.mouse.down({ button: BUTTONS[e.button] ?? 'left' }); } });
          break;
        case 'up':
          items.push({ t: e.t, order: 1, run: async () => { await page.mouse.move(e.vx, e.vy); await page.mouse.up({ button: BUTTONS[e.button] ?? 'left' }); } });
          break;
        case 'wheel':
          items.push({ t: e.t, order: 1, run: async () => { await page.mouse.move(e.vx, e.vy); await page.mouse.wheel(e.dx, e.dy); } });
          break;
        case 'key':
          items.push({ t: e.t, order: 1, run: () => page.keyboard.press([...(e.mods ? e.mods.split('+').map((m) => MODS[m]) : []), e.key].join('+')) });
          break;
        case 'type':
          items.push({ t: e.t, order: 1, run: () => warn({ kind: 'type', t: e.t, message: `typing in ${e.inputType} field ${e.name ?? ''} (${e.chars ?? 'unknown'} chars) is not replayed` }) });
          break;
        case 'env':
          if (e !== env) items.push({ t: e.t, order: 1, run: async () => { await page.setViewportSize({ width: e.vw, height: e.vh }); await page.emulateMedia({ colorScheme: e.scheme, reducedMotion: e.reducedMotion ? 'reduce' : 'no-preference' }); } });
          break;
        case 'scroll':
          items.push({ t: e.t, order: 1, run: () => page.evaluate(([x, y, tol]) => { if (Math.abs(window.scrollX - x) > tol || Math.abs(window.scrollY - y) > tol) window.scrollTo(x, y); }, [e.x, e.y, SCROLL_TOLERANCE_PX]) });
          break;
        case 'nav':
          if (firstNav) { firstNav = false; break; } // the start URL is already open
          items.push({ t: e.t + NAV_CHECK_MS, order: 1, run: async () => {
            if (page.url() === e.url) return;
            warn({ kind: 'nav', t: e.t, message: `page is on ${page.url()} one second after the recorded navigation to ${e.url}; opening it` });
            await page.goto(e.url);
          } });
          break;
        default:
      }
    }
    async function checkDrift(e) {
      if (!e.hit) return;
      const live = await page.evaluate(([x, y, max]) => {
        const el = document.elementFromPoint(x, y);
        if (!el) return null;
        return { tag: el.tagName.toLowerCase(), text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, max), role: el.getAttribute('role'), ariaLabel: el.getAttribute('aria-label') };
      }, [e.vx, e.vy, TEXT_MAX]);
      const recorded = { tag: e.hit.tag, text: e.hit.text, role: e.hit.role, ariaLabel: e.hit.ariaLabel };
      if (!live || ['tag', 'text', 'role', 'ariaLabel'].some((k) => live[k] !== recorded[k])) {
        warn({ kind: 'drift', t: e.t, message: `under the click at ${formatTime(e.t)}: recorded ${JSON.stringify(recorded)}, live ${JSON.stringify(live)}`, recorded, live });
      }
    }

    items.sort((a, b) => a.t - b.t || a.order - b.order);
    const due = items.filter((i) => i.t <= to);
    let anchor = Date.now();
    for (const item of due.filter((i) => i.t < from)) await item.run();
    anchor = Date.now() - from; // from here the recorded timing applies
    for (const item of due.filter((i) => i.t >= from)) {
      await sleep(anchor + item.t - Date.now());
      await item.run();
    }
    await sleep(anchor + to - Date.now());
    const screenshot = join(bundle.dir, imageName(to));
    await page.screenshot({ path: screenshot });
    return { screenshot, finalUrl: page.url(), warnings };
  } finally {
    await browser.close();
  }
}
