// Service worker: toolbar and shortcut, offscreen document lifecycle, page indexes, keyframe capture.
// It keeps no session state in variables (it can be stopped after ~30 s idle): the state is in chrome.storage.session.
import { MSG, KEYS, COMMAND_TOGGLE, DEFAULT_MARKER_MODIFIER, KEYFRAME_MIN_INTERVAL_MS } from './lib/config.js';
import { startProblem, isPage, PROBLEM } from './lib/start-guard.js';
import { fromContentScript, REFUSED } from './lib/sender.js';

const OFFSCREEN_URL = 'offscreen.html';
const BADGE_COLOR = '#c00';

// Every write of the session state runs in this queue, one task at a time: patchState is a read-modify-write, so two
// overlapping writers (hello, keyframe, start, stop) would lose each other's change. A task never waits for a message
// to a content script (that would deadlock with its hello).
let queueTail = Promise.resolve();
const serialized = (task) => {
  const run = queueTail.then(task);
  queueTail = run.catch(() => {});
  return run;
};

const getState = async () => (await chrome.storage.session.get(KEYS.SESSION))[KEYS.SESSION] ?? { recording: false };
const patchState = async (patch) => chrome.storage.session.set({ [KEYS.SESSION]: { ...(await getState()), ...patch } });
const local = async (key) => (await chrome.storage.local.get(key))[key];
async function badge(text) {
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
}

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA', 'BLOBS'],
    justification: 'Record microphone audio and zip the session bundle',
  });
}

// The toolbar button's title carries the message of an error (the badge only says ERR); a clean state restores the manifest's title.
const setTitle = (title) => chrome.action.setTitle({ title });
const resetTitle = () => setTitle(chrome.runtime.getManifest().action.default_title);

async function fail(message) {
  console.error('[nitpicker]', message);
  await badge('ERR');
  await setTitle(`Nitpicker: ${message}`);
}

// A refused start tells the user what to do: toolbar title, and for setup problems the options page with its banner.
async function refuse(problem) {
  await fail(problem.message);
  if (problem.kind !== PROBLEM.MIC) return; // only the microphone is fixed on the options page
  await chrome.storage.session.set({ [KEYS.START_PROBLEM]: problem });
  await chrome.runtime.openOptionsPage();
}

// The tab comes from the event that started the recording (toolbar click, shortcut); the query of the focused
// window's active tab is only the fallback (the test hook sends no tab).
async function start(eventTab) {
  const active = await serialized(() => beginSession(eventTab));
  if (active) await arm(active);
}

async function beginSession(eventTab) {
  const testMode = Boolean(await local(KEYS.TEST_MODE));
  const recordVoice = (await local(KEYS.RECORD_VOICE)) ?? true;
  let active = eventTab?.id !== undefined ? eventTab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  if (active && !active.url) active = await chrome.tabs.get(active.id).catch(() => active);
  const problem = startProblem({ testMode, micGranted: Boolean(await local(KEYS.MIC_GRANTED)), recordVoice, url: active?.url });
  if (problem) return refuse(problem);
  await ensureOffscreen();
  const modifier = (await local(KEYS.MARKER_MODIFIER)) || DEFAULT_MARKER_MODIFIER;
  const reply = await chrome.runtime.sendMessage({
    type: MSG.REC_START, startUrl: active?.url ?? '', modifier, testMode, recordVoice,
    extensionVersion: chrome.runtime.getManifest().version,
  });
  if (!reply?.ok) return fail(`recording did not start: ${reply?.error}`);
  await chrome.storage.session.set({
    [KEYS.SESSION]: {
      recording: true, audioStartEpochMs: reply.audioStartEpochMs, pageCounter: 0, lastKeyframeAt: 0,
      modifier, recordVoice, tabs: active ? [active.id] : [], preexisting: (await chrome.tabs.query({})).map((t) => t.id),
    },
  });
  await chrome.storage.session.remove(KEYS.START_PROBLEM);
  await setTitle(recordVoice
    ? 'Nitpicker: recording (voice + comments) — click to stop'
    : 'Nitpicker: recording (comments only) — click to stop');
  await badge(recordVoice ? 'REC' : 'TXT');
  return active;
}

// Only the tab where recording started is armed (its later documents and the tabs it opens join in hello).
async function arm(active) {
  if (!active || !isPage(active.url)) return;
  try {
    await chrome.tabs.sendMessage(active.id, { type: MSG.ARM }, { frameId: 0 });
  } catch {
    // No content script answered: a tab opened before the extension loaded. The injected script asks for the
    // session itself (MSG.HELLO).
    await chrome.scripting.executeScript({ target: { tabId: active.id }, files: ['content.js'] }).catch(() => {});
  }
}

async function stop() {
  const durationMs = await serialized(async () => {
    // No timer of this session outlives it; a keyframe already requested is taken now (a capture in flight has
    // finished, it was ahead in the queue), so that the marker pressed just before stop reaches the bundle.
    clearTimeout(keyframeTimer);
    keyframeTimer = null;
    if (keyframePending) await captureKeyframe();
    const state = await getState();
    await patchState({ recording: false });
    return Date.now() - state.audioStartEpochMs;
  });
  await badge('');
  await resetTitle();
  await Promise.allSettled((await chrome.tabs.query({})).filter((t) => isPage(t.url)).map((t) => chrome.tabs.sendMessage(t.id, { type: MSG.DISARM }, { frameId: 0 })));
  const reply = await chrome.runtime.sendMessage({ type: MSG.REC_STOP, durationMs });
  if (reply?.errors?.length) console.error('[nitpicker] bundle does not validate', reply.errors);
  if (!reply?.ok) await fail(`bundle not written: ${reply?.error}`);
}

// One toggle at a time: a second press while the first is starting or stopping is ignored.
let toggling = false;
async function toggle(tab) {
  if (toggling) return;
  toggling = true;
  try {
    if ((await getState()).recording) await stop();
    else await start(tab);
  } catch (e) {
    await fail(String(e));
  } finally {
    toggling = false;
  }
}

// ---- keyframes: one per second at most, the latest request wins; only for the tab that is active in its window
let keyframeTimer = null;
let keyframePending = null;
function requestKeyframe(sender, why, page) {
  return serialized(async () => {
    const state = await getState();
    // Only the top frame of a tab the session records (hello armed it) may ask for a screenshot.
    if (!state.recording || !sender.tab || sender.frameId !== 0 || !(state.tabs ?? []).includes(sender.tab.id)) return;
    keyframePending = { tabId: sender.tab.id, why, page };
    if (keyframeTimer) return;
    const wait = Math.max(0, state.lastKeyframeAt + KEYFRAME_MIN_INTERVAL_MS - Date.now());
    keyframeTimer = setTimeout(() => {
      keyframeTimer = null;
      serialized(captureKeyframe).catch((e) => console.error('[nitpicker] keyframe', e));
    }, wait);
  });
}
// Runs in the queue (it reads and then writes the state).
async function captureKeyframe() {
  const req = keyframePending;
  keyframePending = null;
  const state = await getState();
  if (!req || !state.recording) return;
  const tab = await chrome.tabs.get(req.tabId).catch(() => null);
  if (!tab?.active) return;
  await patchState({ lastKeyframeAt: Date.now() });
  const record = { page: req.page, why: req.why, t: 0 };
  let dataUrl = null;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (e) {
    record.error = String(e?.message ?? e);
  }
  record.t = Math.max(0, Date.now() - state.audioStartEpochMs);
  await chrome.runtime.sendMessage({ type: MSG.KEYFRAME, record, dataUrl }).catch(() => {});
}

// ---- downloads: resolves when the download is complete or interrupted (the open message port keeps the worker alive)
async function download(url, filename) {
  const id = await chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });
  return new Promise((resolve) => {
    const done = (reply) => { chrome.downloads.onChanged.removeListener(onChanged); resolve(reply); };
    const check = (state, error) => {
      if (state === 'complete') done({ ok: true });
      else if (state === 'interrupted') done({ ok: false, error: `download interrupted${error ? ` (${error})` : ''}` });
    };
    const onChanged = (delta) => { if (delta.id === id && delta.state) check(delta.state.current, delta.error?.current); };
    chrome.downloads.onChanged.addListener(onChanged);
    chrome.downloads.search({ id }).then(([item]) => item && check(item.state, item.error)); // finished before the listener was added
  });
}

// ---- messages
// Page indexes are handed out one hello at a time (a read-modify-write of the counter in storage).
async function hello(sender) {
  const state = await getState();
  if (!state.recording || !sender.tab || sender.frameId !== 0 || !isPage(sender.tab.url)) return { armed: false };
  // A document is recorded when its tab is one the session knows, or was opened by one after the start: Chromium also
  // names the recorded tab as opener of tabs that were open before (window.open earlier, tabs made from the active tab).
  const known = state.tabs ?? [];
  const tabId = sender.tab.id;
  if (!known.includes(tabId)) {
    if (!known.includes(sender.tab.openerTabId) || (state.preexisting ?? []).includes(tabId)) return { armed: false };
    await patchState({ tabs: [...known, tabId] });
  }
  const pageCounter = state.pageCounter + 1;
  await patchState({ pageCounter });
  return { armed: true, page: pageCounter, tabId, audioStartEpochMs: state.audioStartEpochMs, modifier: state.modifier };
}
const HANDLERS = {
  [MSG.HELLO](_msg, sender) {
    return serialized(() => hello(sender));
  },
  // Answered at once: the content script's stop waits for this reply, and stop itself runs in the queue.
  async [MSG.KEYFRAME_REQUEST](msg, sender) {
    requestKeyframe(sender, msg.why, msg.page).catch((e) => console.error('[nitpicker] keyframe request', e));
    return true;
  },
  // The offscreen document has no chrome.downloads: it hands over a blob URL and waits for the end of the download.
  async [MSG.DOWNLOAD](msg) {
    return download(msg.url, msg.filename);
  },
  async [MSG.SAVE_AGAIN]() {
    if (!(await chrome.offscreen.hasDocument())) return { ok: false, error: 'nothing to save (the recording is gone)' };
    return chrome.runtime.sendMessage({ type: MSG.SAVE_BUNDLE });
  },
  async [MSG.KEEPALIVE]() {
    return true;
  },
  async [MSG.TOGGLE](msg) {
    await toggle(msg.tab);
    return true;
  },
};
// A content script lives in a web page: it may only say hello and ask for a keyframe.
const FROM_CONTENT = [MSG.HELLO, MSG.KEYFRAME_REQUEST];
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  const handler = HANDLERS[msg.type];
  if (!handler) return false;
  if (!FROM_CONTENT.includes(msg.type) && fromContentScript(sender, chrome.runtime.getURL(''))) { respond(REFUSED); return false; }
  handler(msg, sender).then(respond, (e) => respond({ error: String(e) }));
  return true;
});

chrome.commands.onCommand.addListener((c, tab) => { if (c === COMMAND_TOGGLE) toggle(tab); });
chrome.action.onClicked.addListener((tab) => toggle(tab));
