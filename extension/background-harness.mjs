// Fake chrome.* and helpers for the background-*.test.mjs files: extension/background.js runs in Node, and the fake
// storage processes operations in call order, one per macrotask, as Chrome's does over IPC, so interleavings of the
// worker's async steps are real.
import { MSG, KEYS } from './lib/config.js';
export { MSG, KEYS };

export const tick = () => new Promise((r) => setImmediate(r));
export const ticks = async (n) => { for (let i = 0; i < n; i++) await tick(); };
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Waits until cond() is truthy or `ms` has passed (a fixed sleep fails when a loaded machine runs the worker slowly).
export const until = async (cond, ms = 2000) => { const end = Date.now() + ms; while (!cond() && Date.now() < end) await wait(5); };
let n = 0;

export const BASE = 'chrome-extension://self/';
function makeChrome({ tabsGetTicks = 2, recStartMs = 50, captureMs = 0 } = {}) {
  const data = { session: {}, local: { [KEYS.TEST_MODE]: true } };
  const queue = [];
  let running = false;
  const pump = async () => {
    if (running) return; running = true;
    while (queue.length) { await tick(); const op = queue.shift(); op(); }
    running = false;
  };
  const area = (name) => ({
    get: (key) => new Promise((res) => { queue.push(() => res({ [key]: structuredClone(data[name][key]) })); pump(); }),
    set: (obj) => new Promise((res) => { queue.push(() => { Object.assign(data[name], structuredClone(obj)); res(); }); pump(); }),
    remove: (key) => new Promise((res) => { queue.push(() => { delete data[name][key]; res(); }); pump(); }),
  });
  const sent = [];
  const downloads = [];
  const badges = [];
  const titles = [];
  const offscreenCreates = [];
  const listeners = { msg: null, click: null, cmd: null };
  const tab = { id: 1, url: 'https://site.example/', active: true, windowId: 1 };
  const chrome = {
    _data: data, _sent: sent, _downloads: downloads, _badges: badges, _titles: titles, _offscreenCreates: offscreenCreates, _listeners: listeners,
    storage: { session: area('session'), local: area('local') },
    action: { setBadgeText: async ({ text }) => { badges.push(text); }, setBadgeBackgroundColor: async () => {}, setTitle: async ({ title }) => { titles.push(title); }, onClicked: { addListener: (f) => { listeners.click = f; } } },
    commands: { onCommand: { addListener: (f) => { listeners.cmd = f; } } },
    runtime: {
      getManifest: () => ({ version: '0.1.0', action: { default_title: 't' } }),
      getURL: (p = '') => BASE + p,
      openOptionsPage: async () => {},
      onMessage: { addListener: (f) => { listeners.msg = f; } },
      sendMessage: async (msg) => {
        sent.push(msg);
        if (msg.type === MSG.REC_START) { await wait(recStartMs); return { ok: true, audioStartEpochMs: Date.now() }; }
        if (msg.type === MSG.REC_STOP) { await wait(5); return { ok: true, name: 'x', errors: [] }; }
        if (msg.type === MSG.SAVE_BUNDLE) return { ok: true, name: 'x' };
        return true;
      },
    },
    offscreen: { hasDocument: async () => true, createDocument: async (opts) => { offscreenCreates.push(opts); } },
    downloads: {
      download: async (o) => { downloads.push(o); return 7; },
      onChanged: { addListener: () => {}, removeListener: () => {} },
      search: async () => [{ state: 'complete' }],
    },
    tabs: {
      query: async () => [tab],
      get: async () => { chrome._onTabsGet?.(); chrome._onTabsGet = null; await ticks(tabsGetTicks); return tab; },
      sendMessage: async () => true,
    },
    scripting: { executeScript: async () => {} },
  };
  chrome.tabs.captureVisibleTab = async () => { await wait(captureMs); return 'data:image/png;base64,AA=='; };
  return chrome;
}

export async function load(opts) {
  globalThis.chrome = makeChrome(opts);
  await import(`./background.js?i=${++n}`);
  return globalThis.chrome;
}
export const message = (c, msg, sender = {}) => new Promise((res) => { c._listeners.msg(msg, sender, res); });
export const docSender = (tabId = 1, extra = {}) => ({ tab: { id: tabId, url: 'https://site.example/', openerTabId: undefined }, frameId: 0, url: 'https://site.example/', ...extra });
export const pageOfExtension = { tab: { id: 9, url: `${BASE}options.html` }, frameId: 0, url: `${BASE}options.html` }; // options page open in a tab
export const worker = { url: `${BASE}background.js` };
export const offscreen = { url: `${BASE}offscreen.html` };
export const recording = (c, extra = {}) => { c._data.session[KEYS.SESSION] = { recording: true, audioStartEpochMs: Date.now() - 10000, pageCounter: 1, lastKeyframeAt: 0, modifier: 'Ctrl+Shift', tabs: [1], ...extra }; };
export const click = (c) => c._listeners.click({ id: 1, url: 'https://site.example/' });
export const types = (c, ...which) => c._sent.filter((m) => which.includes(m.type)).map((m) => m.type);

