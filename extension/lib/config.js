// Constants shared by the extension's service worker, offscreen document, content script and options page.
// Message names and storage keys are defined here only; content.js (a classic script) loads this module by import().

export const BITRATE = 48000; // audioBitsPerSecond
export const AUDIO_MIME = 'audio/webm;codecs=opus';
export const RECORDER_TIMESLICE_MS = 1000;
export const STOP_TIMEOUT_MS = 2000; // offscreen: how long stop() waits for the recorder's stop event before it builds the bundle anyway

// Modifiers whose clicks reach the page and can be suppressed there (Meta is taken by some window managers,
// Alt+Shift selects text).
export const MODIFIER_CANDIDATES = ['Ctrl', 'Shift', 'Alt', 'Ctrl+Shift', 'Ctrl+Alt'];
export const DEFAULT_MARKER_MODIFIER = 'Ctrl+Shift';

export const SAMPLE_THROTTLE_MS = 150;
export const TIMER_MS = 1000;
export const SCROLL_SETTLE_MS = 300;
export const WHEEL_SUM_MS = 100;
export const TYPE_IDLE_MS = 500;
export const DWELL_KEYFRAME_MS = 400;
export const KEYFRAME_MIN_INTERVAL_MS = 1000;
export const KEEPALIVE_INTERVAL_MS = 20000;
export const KEYFRAME_WEBP_QUALITY = 0.9; // lossy; lossless WebP measured larger than PNG
export const NEAR_RING_RADIUS_PX = 40;
export const NEAR_RING_POINTS = 8;
export const CONTROL_KEYS = ['Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

export const COMMAND_TOGGLE = 'toggle-recording'; // the key of `commands` in manifest.json (a JSON file cannot import it)

export const MSG = {
  HELLO: 'nitpicker-hello', // content -> service worker: am I armed?
  ARM: 'nitpicker-arm', // service worker -> content: join the running session
  DISARM: 'nitpicker-disarm', // service worker -> content: flush and stop
  RECORD: 'nitpicker-record', // content -> offscreen: one JSONL record
  KEYFRAME_REQUEST: 'nitpicker-keyframe-request', // content -> service worker
  KEYFRAME: 'nitpicker-keyframe', // service worker -> offscreen: PNG or error
  REC_START: 'nitpicker-rec-start', // service worker -> offscreen
  REC_STOP: 'nitpicker-rec-stop', // service worker -> offscreen
  TOGGLE: 'nitpicker-toggle', // test hook: extension page -> service worker (toolbar and command call the same function)
  DOWNLOAD: 'nitpicker-download', // offscreen -> service worker: { url (blob), filename }; replies { ok, error } when the download ended
  SAVE_AGAIN: 'nitpicker-save-again', // options page -> service worker: save the last unsaved recording again; replies { ok, name, error }
  SAVE_BUNDLE: 'nitpicker-save-bundle', // service worker -> offscreen: the forwarded SAVE_AGAIN (a separate type, so the offscreen document does not answer the options page's message itself)
  KEEPALIVE: 'nitpicker-keepalive', // offscreen -> service worker: heartbeat during comments-only sessions
  TEST_BUNDLE: 'nitpicker-test-bundle', // test hook: offscreen returns the files of the last stop (base64 for binary)
};

export const KEYS = {
  SESSION: 'nitpicker.session', // chrome.storage.session: { recording, audioStartEpochMs, pageCounter, lastKeyframeAt, modifier, recordVoice, tabs, preexisting }
  MARKER_MODIFIER: 'nitpicker.markerModifier', // chrome.storage.local
  RECORD_VOICE: 'nitpicker.recordVoice', // chrome.storage.local, boolean; unset defaults to true
  MIC_GRANTED: 'nitpicker.micGranted', // chrome.storage.local, set by the options page after a successful getUserMedia
  START_PROBLEM: 'nitpicker.startProblem', // chrome.storage.session: { kind, message } of the last refused start, shown by the options page
  TEST_MODE: 'nitpicker.testMode', // chrome.storage.local, smoke test only: skips the microphone check
};
