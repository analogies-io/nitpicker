// Holds the session: records audio, buffers every record in memory, zips the bundle on stop and hands it to the service worker to download.
import { MSG, RECORDER_TIMESLICE_MS, BITRATE, AUDIO_MIME, STOP_TIMEOUT_MS, KEEPALIVE_INTERVAL_MS } from './lib/config.js';
import { openMic } from './lib/audio.js';
import { createSessionBuffer } from './lib/session.js';
import { toKeyframeImage } from './lib/keyframe-image.js';
import { bundleName } from './lib/bundle-name.js';
import { zipStore } from './lib/zip.js';
import { fromContentScript, REFUSED } from './lib/sender.js';

let session = null; // { rec, stream, chunks, buffer, audioStartEpochMs, channelCount, recordVoice, keepaliveBlobUrl, keepaliveTimer, startUrl, modifier, testMode, extensionVersion }
// The last stop: { name, files, audioStartEpochMs, saved }. Kept until the next stop so a failed download can be repeated
// (MSG.SAVE_BUNDLE) and for the test hook; lost when the offscreen document goes away.
let lastBundle = null;

const toBytes = (dataUrl) => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));
const toBase64 = async (data) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(await new Blob([data]).arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

async function start(msg) {
  if (msg.recordVoice === false) {
    const audioStartEpochMs = Date.now();
    const keepaliveBlobUrl = URL.createObjectURL(new Blob([]));
    const keepaliveTimer = setInterval(() => {
      chrome.runtime.sendMessage({ type: MSG.KEEPALIVE }).catch(() => {});
    }, KEEPALIVE_INTERVAL_MS);
    session = {
      rec: null, stream: null, chunks: [], buffer: createSessionBuffer(), audioStartEpochMs,
      channelCount: null, recordVoice: false, keepaliveBlobUrl, keepaliveTimer,
      startUrl: msg.startUrl, modifier: msg.modifier, testMode: msg.testMode, extensionVersion: msg.extensionVersion,
    };
    return { ok: true, audioStartEpochMs };
  }
  let mic = null;
  try {
    mic = await openMic();
    const { stream, rec, channelCount } = mic;
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const started = new Promise((resolve, reject) => {
      rec.onstart = () => resolve(Date.now());
      rec.onerror = (e) => reject(e.error ?? new Error('recorder error'));
    });
    rec.start(RECORDER_TIMESLICE_MS);
    const audioStartEpochMs = await started;
    session = {
      rec, stream, chunks, buffer: createSessionBuffer(), audioStartEpochMs, channelCount,
      recordVoice: true, keepaliveBlobUrl: null, keepaliveTimer: null,
      startUrl: msg.startUrl, modifier: msg.modifier, testMode: msg.testMode, extensionVersion: msg.extensionVersion,
    };
    return { ok: true, audioStartEpochMs };
  } catch (e) {
    mic?.stream.getTracks().forEach((t) => t.stop()); // the microphone indicator must go off when the start failed
    return { ok: false, error: `${e.name}: ${e.message}` };
  }
}

// Waits until the recorder is done, whatever state it is in: a recorder whose track ended is already inactive and
// never fires another stop event, an errored one fires 'error', and a silent one is cut off after STOP_TIMEOUT_MS.
// Whatever audio arrived so far is kept either way.
function settleRecorder(rec) {
  if (rec.state === 'inactive') return Promise.resolve('inactive');
  return new Promise((resolve) => {
    const done = (how) => { clearTimeout(timer); resolve(how); };
    const timer = setTimeout(() => done('timeout'), STOP_TIMEOUT_MS);
    rec.onstop = () => done('stopped');
    rec.onerror = () => done('error');
    try { rec.stop(); } catch { done('threw'); }
  });
}

async function stop(msg) {
  if (!session) return { ok: false, error: 'no session' };
  const s = session;
  session = null;
  if (s.keepaliveTimer !== null && s.keepaliveTimer !== undefined) clearInterval(s.keepaliveTimer);
  if (s.keepaliveBlobUrl) URL.revokeObjectURL(s.keepaliveBlobUrl);
  let audioMeta = null;
  let audioBlob = null;
  if (s.rec !== null) {
    const how = await settleRecorder(s.rec);
    if (how !== 'stopped') console.warn('[nitpicker] recorder ended with', how, '; the audio recorded so far is kept');
    s.stream.getTracks().forEach((t) => t.stop());
    audioMeta = { file: 'audio.webm', mimeType: s.rec.mimeType || AUDIO_MIME, bitsPerSecond: s.rec.audioBitsPerSecond || BITRATE, channelCount: s.channelCount };
    audioBlob = new Blob(s.chunks, { type: 'audio/webm' });
  }
  await Promise.allSettled([...converting]);
  const name = bundleName(s.audioStartEpochMs, s.startUrl);
  const sessionJson = {
    version: 1, id: name, startedAt: new Date(s.audioStartEpochMs).toISOString(), audioStartEpochMs: s.audioStartEpochMs,
    durationMs: msg.durationMs,
    audio: audioMeta,
    lang: navigator.language, userAgent: navigator.userAgent, startUrl: s.startUrl, markerModifier: s.modifier,
    extensionVersion: s.extensionVersion, // the offscreen document has no chrome.runtime.getManifest
  };
  const { files, errors } = s.buffer.build(sessionJson, audioBlob);
  lastBundle = { name, files, audioStartEpochMs: s.audioStartEpochMs, saved: false };
  if (s.testMode) return { ok: true, name, errors };
  try {
    await saveZip(lastBundle);
    return { ok: true, name, errors };
  } catch (e) {
    return { ok: false, name, errors, error: `${e.name}: ${e.message}; ${KEPT_NOTE}` };
  }
}

const KEPT_NOTE = 'kept until the next recording; open the options page and press Save last recording again';

// Zip in memory (parts, no base64 copy), give the worker a blob URL, revoke it only after the download ended.
async function saveZip(bundle) {
  const { parts } = await zipStore(bundle.files, { mtime: bundle.audioStartEpochMs, root: bundle.name });
  const url = URL.createObjectURL(new Blob(parts, { type: 'application/zip' }));
  try {
    const reply = await chrome.runtime.sendMessage({ type: MSG.DOWNLOAD, url, filename: `${bundle.name}.zip` });
    if (!reply?.ok) throw new Error(reply?.error ?? 'no answer from the service worker');
    bundle.saved = true;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function saveAgain() {
  if (!lastBundle) return { ok: false, error: 'nothing to save (no recording yet)' };
  if (lastBundle.saved) return { ok: false, error: `nothing to save (${lastBundle.name}.zip is already saved)` };
  try {
    await saveZip(lastBundle);
    return { ok: true, name: lastBundle.name };
  } catch (e) {
    return { ok: false, name: lastBundle.name, error: `${e.name}: ${e.message}` };
  }
}

// Conversions in flight: stop() waits for them so the last keyframe is not lost to the encoder.
const converting = new Set();
async function addKeyframe(msg) {
  const s = session;
  const work = toKeyframeImage(msg.dataUrl ? toBytes(msg.dataUrl) : null).then(({ bytes, ext }) => s?.buffer.addKeyframe(msg.record, bytes, ext));
  converting.add(work);
  try { await work; } finally { converting.delete(work); }
}

const CONTROL = [MSG.REC_START, MSG.REC_STOP, MSG.KEYFRAME, MSG.SAVE_BUNDLE, MSG.TEST_BUNDLE];
const failed = (respond) => (e) => respond({ ok: false, error: `${e?.name}: ${e?.message}` });

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  // A content script sends records only; the control messages come from the worker and extension pages. Other types
  // (a content script's HELLO) are answered by the worker, so they are left alone here.
  if (CONTROL.includes(msg.type) && fromContentScript(sender, chrome.runtime.getURL(''))) { respond(REFUSED); return false; }
  switch (msg.type) {
    case MSG.REC_START: start(msg).then(respond, failed(respond)); return true;
    case MSG.REC_STOP: stop(msg).then(respond, failed(respond)); return true;
    case MSG.RECORD: session?.buffer.add(msg.file, msg.record); respond(true); return false;
    case MSG.KEYFRAME: addKeyframe(msg).then(() => respond(true), failed(respond)); return true;
    case MSG.SAVE_BUNDLE: saveAgain().then(respond, failed(respond)); return true;
    case MSG.TEST_BUNDLE:
      Promise.all((lastBundle?.files ?? []).map(async (f) => (typeof f.data === 'string' ? { path: f.path, text: f.data } : { path: f.path, base64: await toBase64(f.data) })))
        .then((files) => respond({ files }));
      return true;
    default: return false;
  }
});
