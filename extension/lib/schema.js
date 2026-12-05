// Validates a bundle from the text of its files; this file is the contract of the bundle format.
// Pure (no node or chrome APIs): used by the host (lib/bundle.js), the extension writer and the tests.
// Errors are { file, line, message }; line is 1-based for JSONL files, absent for whole-file errors.
// COUPLING: the bundle format is read outside this module by bin/process, bin/at, bin/replay and by the coding agent
// (JSONL files, optional audio.webm when audio is null, comment events, and transcript.md with comments-only or ## Voice + ## Comments).
// Extend it (version field, old shape kept), never change it in place.

export const SCHEMA_VERSION = 1;
export const BUNDLE_FILES = ['session.json', 'samples.jsonl', 'events.jsonl', 'elements.jsonl', 'storage.jsonl', 'words.json'];
export const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];

const WHY_SAMPLE = ['move', 'timer', 'scroll', 'leave'];
const WHY_KEYFRAME = ['nav', 'scroll', 'resize', 'dwell', 'marker', 'comment'];
const KEYS = ['Enter', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
export const POSITIONS = ['static', 'relative', 'absolute', 'fixed', 'sticky'];
const EVENT_KINDS = ['nav', 'env', 'scroll', 'down', 'up', 'wheel', 'key', 'type', 'marker', 'comment', 'keyframe'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isInt = (v) => Number.isInteger(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string';
const strOrNull = (v) => v === null || isStr(v);

export function parseJsonl(text, file, errors) {
  const records = [];
  text.split('\n').forEach((raw, i) => {
    if (raw.trim() === '') return;
    try {
      records.push({ line: i + 1, value: JSON.parse(raw) });
    } catch (e) {
      errors.push({ file, line: i + 1, message: `invalid JSON: ${e.message}` });
    }
  });
  return records;
}

function parseJson(text, file, errors) {
  try {
    return JSON.parse(text);
  } catch (e) {
    errors.push({ file, message: `invalid JSON: ${e.message}` });
    return null;
  }
}

// Checks fields of one record; `report(msg)` adds an error for it.
function checkTime(r, report) {
  if (!isInt(r.t) || r.t < 0) report('t must be a non-negative integer (ms)');
  if (!isInt(r.page) || r.page < 1) report('page must be an integer >= 1');
}

function checkHit(h, idSet, report, where) {
  if (!isObj(h) || !isStr(h.id)) return report(`${where}: hit needs an id`);
  if (!Array.isArray(h.r) || h.r.length !== 4 || !h.r.every(isInt)) report(`${where}: r must be 4 integers`);
  if (idSet && !idSet.has(h.id)) report(`${where}: id ${h.id} is not in elements.jsonl`);
}

function checkSession(s, errors) {
  const bad = (m) => errors.push({ file: 'session.json', message: m });
  if (!isObj(s)) return bad('must be an object');
  if (s.version !== SCHEMA_VERSION) return bad(`unknown version ${JSON.stringify(s.version)}`);
  for (const k of ['id', 'startedAt', 'userAgent', 'startUrl', 'markerModifier', 'extensionVersion']) {
    if (!isStr(s[k])) bad(`${k} must be a string`);
  }
  if (isStr(s.startedAt) && Number.isNaN(Date.parse(s.startedAt))) bad('startedAt must be ISO 8601');
  if (!isNum(s.audioStartEpochMs)) bad('audioStartEpochMs must be a number');
  if (!isInt(s.durationMs) || s.durationMs < 0) bad('durationMs must be a non-negative integer');
  // `lang` is the browser UI language (navigator.language, written by extension/offscreen.js), not the speech language;
  // the speech language is words.json `language`.
  if (!isStr(s.lang) || s.lang === '') bad('lang must be a non-empty string');
  const a = s.audio;
  if (a !== null && (!isObj(a) || a.file !== 'audio.webm' || !isStr(a.mimeType) || !isNum(a.bitsPerSecond) ||
      !(a.channelCount === null || isNum(a.channelCount)))) {
    bad('audio must be null or { file: "audio.webm", mimeType, bitsPerSecond, channelCount }');
  }
  if (isStr(s.markerModifier)) {
    const parts = s.markerModifier.split('+');
    const idx = parts.map((p) => MODIFIER_ORDER.indexOf(p));
    const ok = s.markerModifier !== '' && idx.every((i) => i >= 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]);
    if (!ok) bad(`markerModifier must be a subset of ${MODIFIER_ORDER.join('+')} in that order`);
  }
}

function checkElements(records, errors) {
  const file = 'elements.jsonl';
  const seen = new Set();
  for (const { line, value: e } of records) {
    const report = (m) => errors.push({ file, line, message: m });
    if (!isObj(e) || !isStr(e.id) || !/^e\d+-\d+$/.test(e.id)) { report('id must look like e<page>-<n>'); continue; }
    if (seen.has(e.id)) report(`duplicate id ${e.id}`);
    if (e.parent !== null && !(isStr(e.parent) && seen.has(e.parent))) report(`parent ${JSON.stringify(e.parent)} is missing or listed after its child`);
    if (!isStr(e.tag) || e.tag !== e.tag.toLowerCase() || e.tag === '') report('tag must be lowercase');
    if (!strOrNull(e.role) || !strOrNull(e.ariaLabel) || !strOrNull(e.section) || !strOrNull(e.idAttr)) report('role, ariaLabel, section, idAttr must be string or null');
    if (!isStr(e.text) || e.text.length > 80) report('text must be a string of at most 80 chars');
    if (!isStr(e.path)) report('path must be a string');
    if (typeof e.idGenerated !== 'boolean') report('idGenerated must be boolean');
    if (!POSITIONS.includes(e.position)) report(`position must be one of ${POSITIONS.join(', ')}`);
    seen.add(e.id);
  }
  return seen;
}

function checkSamples(records, ids, errors) {
  const file = 'samples.jsonl';
  for (const { line, value: s } of records) {
    const report = (m) => errors.push({ file, line, message: m });
    if (!isObj(s)) { report('must be an object'); continue; }
    checkTime(s, report);
    for (const k of ['vx', 'vy', 'px', 'py']) if (!isNum(s[k])) report(`${k} must be a number`);
    if (!WHY_SAMPLE.includes(s.why)) report(`why must be one of ${WHY_SAMPLE.join(', ')}`);
    for (const k of ['stack', 'near']) {
      if (!Array.isArray(s[k])) report(`${k} must be an array`);
      else s[k].forEach((h) => checkHit(h, ids, report, k));
    }
  }
}

function checkHitInfo(h, ids, report) {
  if (h === null) return;
  if (!isObj(h) || !isStr(h.id) || !isStr(h.tag) || !isStr(h.text) || !strOrNull(h.role) || !strOrNull(h.ariaLabel)) {
    return report('hit must be null or { id, tag, text, role, ariaLabel }');
  }
  if (!ids.has(h.id)) report(`hit id ${h.id} is not in elements.jsonl`);
}

function checkEvents(records, ids, errors) {
  const file = 'events.jsonl';
  for (const { line, value: e } of records) {
    const report = (m) => errors.push({ file, line, message: m });
    if (!isObj(e)) { report('must be an object'); continue; }
    checkTime(e, report);
    if (!EVENT_KINDS.includes(e.k)) { report(`unknown event kind ${JSON.stringify(e.k)}`); continue; }
    switch (e.k) {
      case 'nav':
        if (!isStr(e.url) || !isStr(e.title) || !isInt(e.tab)) report('nav needs url, title, tab');
        break;
      case 'env':
        if (![e.vw, e.vh, e.dpr].every(isNum) || !['light', 'dark'].includes(e.scheme) || typeof e.reducedMotion !== 'boolean') report('env needs vw, vh, dpr, scheme, reducedMotion');
        break;
      case 'scroll':
        if (!isNum(e.x) || !isNum(e.y)) report('scroll needs x, y');
        break;
      case 'down':
      case 'up':
        if (!isInt(e.button) || !isNum(e.vx) || !isNum(e.vy)) report(`${e.k} needs button, vx, vy`);
        checkHitInfo(e.hit, ids, report);
        break;
      case 'wheel':
        if (![e.vx, e.vy, e.dx, e.dy].every(isNum)) report('wheel needs vx, vy, dx, dy');
        break;
      case 'key':
        if (!KEYS.includes(e.key) || !isStr(e.mods)) report('key needs a control key and mods');
        break;
      case 'type':
        if (!isStr(e.el) || !ids.has(e.el)) report(`type el ${JSON.stringify(e.el)} is not in elements.jsonl`);
        if (!isStr(e.inputType) || !strOrNull(e.name)) report('type needs inputType and name');
        if (e.inputType === 'password' ? e.chars !== null : !isInt(e.chars) || e.chars < 0) {
          report('chars must be null for a password field and a non-negative integer otherwise');
        }
        // text is optional (old bundles have none); never on a password event; its length is chars.
        if ('text' in e && (e.inputType === 'password' || !isStr(e.text) || e.text.length !== e.chars)) {
          report('text is only for a non-password type event, a string whose length equals chars');
        }
        // checked is optional (checkbox and radio only): their state is recorded instead of text.
        if ('checked' in e && (!['checkbox', 'radio'].includes(e.inputType) || typeof e.checked !== 'boolean' || 'text' in e)) {
          report('checked is only for a checkbox or radio type event, a boolean, without text');
        }
        break;
      case 'marker':
        if (!isInt(e.n) || !isNum(e.vx) || !isNum(e.vy) || !isInt(e.button) || !Array.isArray(e.stack)) report('marker needs n, vx, vy, button, stack');
        else e.stack.forEach((h) => checkHit(h, ids, report, 'stack'));
        break;
      case 'comment':
        if (!isInt(e.n) || e.n < 1 || !isNum(e.vx) || !isNum(e.vy) || !Array.isArray(e.stack)) report('comment needs n >= 1, vx, vy, stack');
        else e.stack.forEach((h) => checkHit(h, ids, report, 'stack'));
        if (!isStr(e.text) || e.text.trim() === '') report('comment text must be a non-empty string');
        if ('submittedT' in e && (!isInt(e.submittedT) || e.submittedT < e.t)) report('comment submittedT must be an integer >= t');
        break;
      case 'keyframe':
        if (!isStr(e.file) || !WHY_KEYFRAME.includes(e.why)) report('keyframe needs file and why');
        else if (e.file === '' && !isStr(e.error)) report('keyframe with an empty file needs an error');
        else if (e.file !== '' && 'error' in e) report('keyframe with a file must not have an error');
        break;
      default:
    }
  }
}

function checkKV(list, report, where) {
  if (!Array.isArray(list)) return report(`${where} must be an array`);
  for (const kv of list) {
    if (!isObj(kv) || !isStr(kv.name) || !isStr(kv.value)) report(`${where} entries need name and value`);
  }
}

function checkStorage(records, errors) {
  for (const { line, value: s } of records) {
    const report = (m) => errors.push({ file: 'storage.jsonl', line, message: m });
    if (!isObj(s)) { report('must be an object'); continue; }
    checkTime(s, report);
    if (!isStr(s.origin)) report('origin must be a string');
    for (const k of ['cookies', 'local', 'session']) checkKV(s[k], report, k);
  }
}

function checkNonDecreasing(records, file, errors) {
  let prev = -Infinity;
  for (const { line, value } of records) {
    if (!isObj(value) || !isInt(value.t)) continue;
    if (value.t < prev) errors.push({ file, line, message: `t decreases (${value.t} after ${prev})` });
    prev = Math.max(prev, value.t);
  }
}

function checkWords(w, errors) {
  const bad = (m) => errors.push({ file: 'words.json', message: m });
  if (!isObj(w)) return bad('must be an object');
  if (w.version !== SCHEMA_VERSION) return bad(`unknown version ${JSON.stringify(w.version)}`);
  if (!isStr(w.model) || !isStr(w.language) || w.language === '') bad('needs model and a non-empty language');
  if (!Array.isArray(w.segments)) return bad('segments must be an array');
  w.segments.forEach((s, i) => {
    const ok = isObj(s) && isNum(s.start) && isNum(s.end) && Array.isArray(s.words) &&
      s.words.every((x) => isObj(x) && isStr(x.w) && isNum(x.start) && isNum(x.end) && isNum(x.p));
    if (!ok) bad(`segments[${i}] needs start, end and words of { w, start, end, p }`);
  });
}

// `files` maps a name of BUNDLE_FILES to its text; words.json is optional (it exists only after transcription).
export function validateBundle(files) {
  const errors = [];
  for (const f of BUNDLE_FILES) {
    if (f === 'words.json') continue;
    if (!isStr(files[f])) errors.push({ file: f, message: 'file is missing' });
  }
  if (errors.length) return errors;
  const session = parseJson(files['session.json'], 'session.json', errors);
  if (session !== null) checkSession(session, errors);
  const elements = parseJsonl(files['elements.jsonl'], 'elements.jsonl', errors);
  const samples = parseJsonl(files['samples.jsonl'], 'samples.jsonl', errors);
  const events = parseJsonl(files['events.jsonl'], 'events.jsonl', errors);
  const storage = parseJsonl(files['storage.jsonl'], 'storage.jsonl', errors);
  const ids = checkElements(elements, errors);
  checkSamples(samples, ids, errors);
  checkEvents(events, ids, errors);
  checkStorage(storage, errors);
  checkNonDecreasing(samples, 'samples.jsonl', errors);
  checkNonDecreasing(events, 'events.jsonl', errors);
  checkNonDecreasing(storage, 'storage.jsonl', errors);
  if (isStr(files['words.json'])) {
    const words = parseJson(files['words.json'], 'words.json', errors);
    if (words !== null) checkWords(words, errors);
  }
  return errors;
}
