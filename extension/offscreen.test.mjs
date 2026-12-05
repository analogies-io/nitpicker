// offscreen.js in Node with a fake chrome, microphone and MediaRecorder (Chromium behaviour: a recorder whose track ended is inactive, its one stop event has
// fired, and stop() on it neither throws nor fires again).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MSG, STOP_TIMEOUT_MS } from './lib/config.js';

class FakeRecorder {
  static mode = 'normal'; // 'normal' | 'never' (stop() fires nothing) | 'error' (stop() fires error, no stop event) | 'start-throws'
  static last = null;
  constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm;codecs=opus'; this.audioBitsPerSecond = 48000; FakeRecorder.last = this; }
  start() {
    if (FakeRecorder.mode === 'start-throws') throw new DOMException('cannot start', 'NotSupportedError');
    this.state = 'recording';
    queueMicrotask(() => { this.onstart?.(); this.ondataavailable?.({ data: new Blob(['opus']) }); });
  }
  stop() {
    if (this.state === 'inactive') return; // as Chromium: no throw, no event
    if (FakeRecorder.mode === 'never') return;
    this.state = 'inactive';
    if (FakeRecorder.mode === 'error') queueMicrotask(() => this.onerror?.({ error: new DOMException('encoder failed', 'EncodingError') }));
    else queueMicrotask(() => this.onstop?.());
  }
  trackEnded() { this.state = 'inactive'; queueMicrotask(() => this.onstop?.()); } // the microphone went away
}

const sent = [];
let listener;
let tracksStopped;
globalThis.chrome = {
  runtime: {
    getURL: (p = '') => `chrome-extension://self/${p}`,
    onMessage: { addListener: (f) => { listener = f; } },
    sendMessage: async (msg) => { sent.push(msg); return msg.type === MSG.DOWNLOAD ? { ok: true } : true; },
  },
};
Object.defineProperty(globalThis.navigator, 'mediaDevices', {
  configurable: true,
  value: {
    getUserMedia: async () => {
      const track = { stop: () => { tracksStopped++; }, getSettings: () => ({ channelCount: 1 }) };
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    },
  },
});
globalThis.MediaRecorder = FakeRecorder;
await import('./offscreen.js');

const ask = (msg, sender = { url: 'chrome-extension://self/background.js' }) => new Promise((resolve) => { listener(msg, sender, resolve); });
const startMsg = { type: MSG.REC_START, startUrl: 'https://site.example/', modifier: 'Ctrl+Shift', testMode: false, extensionVersion: '0.1.0' };
const reset = () => { sent.length = 0; tracksStopped = 0; FakeRecorder.mode = 'normal'; };

test('baseline: a normal start and stop builds the bundle and downloads the zip', { timeout: 5000 }, async () => {
  reset();
  assert.equal((await ask(startMsg)).ok, true);
  const reply = await ask({ type: MSG.REC_STOP, durationMs: 1000 });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.equal(sent.filter((m) => m.type === MSG.DOWNLOAD).length, 1);
  assert.equal(tracksStopped, 1);
});

test('session.json lang is the browser UI language (navigator.language), not the speech language', { timeout: 5000 }, async () => {
  reset();
  const original = Object.getOwnPropertyDescriptor(globalThis.navigator, 'language');
  Object.defineProperty(globalThis.navigator, 'language', { configurable: true, value: 'de-AT' });
  try {
    assert.equal((await ask(startMsg)).ok, true);
    assert.equal((await ask({ type: MSG.REC_STOP, durationMs: 1000 })).ok, true);
    const { files } = await ask({ type: MSG.TEST_BUNDLE });
    assert.equal(JSON.parse(files.find((f) => f.path === 'session.json').text).lang, 'de-AT');
  } finally {
    if (original) Object.defineProperty(globalThis.navigator, 'language', original); else delete globalThis.navigator.language;
  }
});

test('stop after the microphone track ended (recorder already inactive) still builds and downloads the bundle', { timeout: 5000 }, async () => {
  reset();
  assert.equal((await ask(startMsg)).ok, true);
  FakeRecorder.last.trackEnded();
  await new Promise((r) => setImmediate(r));
  const reply = await ask({ type: MSG.REC_STOP, durationMs: 1000 });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.equal(sent.filter((m) => m.type === MSG.DOWNLOAD).length, 1, 'the zip was handed to the worker');
  assert.equal(tracksStopped, 1);
});

test('a recorder that answers stop() with an error settles and the audio so far is kept', { timeout: 5000 }, async () => {
  reset();
  assert.equal((await ask(startMsg)).ok, true);
  FakeRecorder.mode = 'error';
  const reply = await ask({ type: MSG.REC_STOP, durationMs: 1000 });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.equal(sent.filter((m) => m.type === MSG.DOWNLOAD).length, 1);
});

test('a recorder that never answers stop() settles after STOP_TIMEOUT_MS', { timeout: STOP_TIMEOUT_MS + 4000 }, async () => {
  reset();
  assert.equal((await ask(startMsg)).ok, true);
  FakeRecorder.mode = 'never';
  const t0 = Date.now();
  const reply = await ask({ type: MSG.REC_STOP, durationMs: 1000 });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.ok(Date.now() - t0 >= STOP_TIMEOUT_MS - 50);
  assert.equal(sent.filter((m) => m.type === MSG.DOWNLOAD).length, 1);
});

test('a start that fails after the microphone opened stops its tracks and reports the error', { timeout: 5000 }, async () => {
  reset();
  FakeRecorder.mode = 'start-throws';
  const reply = await ask(startMsg);
  assert.equal(reply.ok, false);
  assert.match(reply.error, /NotSupportedError/);
  assert.equal(tracksStopped, 1, 'the microphone is released');
});

const contentScript = { tab: { id: 1 }, frameId: 0, url: 'https://site.example/' };
const replied = (msg, sender) => new Promise((resolve) => { const keep = listener(msg, sender, resolve); if (!keep) setImmediate(() => resolve('no reply')); });

test('control messages from a content script are refused; its records and a HELLO are not touched', { timeout: 5000 }, async () => {
  reset();
  assert.equal((await ask(startMsg)).ok, true);
  for (const type of [MSG.REC_START, MSG.REC_STOP, MSG.KEYFRAME, MSG.SAVE_BUNDLE, MSG.TEST_BUNDLE]) {
    const reply = await replied({ type, startUrl: 'x', record: {}, dataUrl: null }, contentScript);
    assert.equal(reply?.ok, false, `${type} from a content script`);
  }
  assert.equal(await replied({ type: MSG.HELLO }, contentScript), 'no reply', 'a HELLO is the worker\'s to answer');
  assert.equal(await replied({ type: MSG.RECORD, file: 'events', record: { t: 1 } }, contentScript), true, 'records are accepted');
  const reply = await ask({ type: MSG.REC_STOP, durationMs: 1000 }); // the session survived all of that
  assert.equal(reply.ok, true, JSON.stringify(reply));
  const files = await ask({ type: MSG.TEST_BUNDLE });
  assert.ok(files.files.length > 0, 'the extension itself can still read the last bundle');
});

test('comments-only mode skips openMic, sets audio: null, omits audio.webm, and cleans up keepalive blob & interval on stop', { timeout: 5000 }, async () => {
  reset();
  const origGetUserMedia = globalThis.navigator.mediaDevices.getUserMedia;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  let micCalls = 0;
  const createdUrls = [];
  const revokedUrls = [];
  const intervals = [];
  const clearedIntervals = [];

  globalThis.navigator.mediaDevices.getUserMedia = async () => { micCalls++; return origGetUserMedia(); };
  URL.createObjectURL = (blob) => { const u = origCreateObjectURL(blob); createdUrls.push(u); return u; };
  URL.revokeObjectURL = (u) => { revokedUrls.push(u); return origRevokeObjectURL(u); };
  globalThis.setInterval = (fn, ms, ...rest) => {
    const id = origSetInterval(fn, ms, ...rest);
    intervals.push({ id, fn, ms });
    return id;
  };
  globalThis.clearInterval = (id) => { clearedIntervals.push(id); return origClearInterval(id); };

  try {
    const startReply = await ask({ ...startMsg, recordVoice: false });
    assert.equal(startReply.ok, true);
    assert.equal(micCalls, 0, 'openMic is never called in comments-only mode');
    assert.equal(createdUrls.length, 1, 'keepalive Blob URL created');
    assert.equal(intervals.length, 1, 'keepalive interval started');
    assert.equal(intervals[0].ms, 20000);

    // Trigger the keepalive callback manually and verify it sends MSG.KEEPALIVE
    intervals[0].fn();
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.filter((m) => m.type === MSG.KEEPALIVE).length, 1);

    await replied({
      type: MSG.RECORD,
      file: 'events',
      record: { t: 100, page: 1, k: 'comment', n: 0, vx: 10, vy: 20, stack: [], text: 'hello' },
    }, contentScript);

    const stopReply = await ask({ type: MSG.REC_STOP, durationMs: 1200 });
    assert.equal(stopReply.ok, true, JSON.stringify(stopReply));
    assert.deepEqual(stopReply.errors, []);
    assert.equal(tracksStopped, 0);
    assert.ok(clearedIntervals.includes(intervals[0].id), 'keepalive interval cleared in stop()');
    assert.ok(revokedUrls.includes(createdUrls[0]), 'keepalive Blob URL revoked in stop()');

    const { files } = await ask({ type: MSG.TEST_BUNDLE });
    assert.equal(files.find((f) => f.path === 'audio.webm'), undefined, 'audio.webm omitted');
    const sessionJson = JSON.parse(files.find((f) => f.path === 'session.json').text);
    assert.equal(sessionJson.audio, null);
    assert.equal(typeof sessionJson.audioStartEpochMs, 'number');
  } finally {
    globalThis.navigator.mediaDevices.getUserMedia = origGetUserMedia;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
  }
});
