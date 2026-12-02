// Capture-time privacy filter. Typed values are read only by recorder.js, and only for
// fields that are not password-like (type=password, autocomplete below, a password the page switched to text).
export const MAX_VALUE_CHARS = 8192;

// 'sessid' is in the list so that PHPSESSID goes.
const DENY_SUBSTRINGS = ['session', 'sessid', 'token', 'auth', 'jwt', 'csrf', 'xsrf', 'secret', 'passw'];

export function isDeniedName(name) {
  const lower = name.toLowerCase();
  if (DENY_SUBSTRINGS.some((s) => lower.includes(s))) return true;
  const tokens = name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^A-Za-z]+/).map((t) => t.toLowerCase());
  return tokens.includes('sid');
}

// A JWT (three base64url segments, the first starting 'eyJ') anywhere in the value: storage libraries keep tokens
// inside JSON under generic keys ("persist:root").
const EMBEDDED_JWT = /(?<![A-Za-z])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

export function maskedValue(value) {
  if (value.startsWith('eyJ') || EMBEDDED_JWT.test(value)) return true;
  return value.length >= 16 && /^[A-Za-z0-9._~+/=-]+$/.test(value) && /[A-Za-z]/.test(value) && /[0-9]/.test(value);
}

export function filterEntries(entries) {
  const out = [];
  for (const { name, value } of entries) {
    if (isDeniedName(name)) continue;
    if (maskedValue(value)) out.push({ name, value: '', masked: true });
    else if (value.length > MAX_VALUE_CHARS) out.push({ name, value: value.slice(0, MAX_VALUE_CHARS), truncated: true });
    else out.push({ name, value });
  }
  return out;
}

export function parseCookies(cookieString) {
  return cookieString.split(';').map((p) => p.trim()).filter(Boolean).map((p) => {
    const i = p.indexOf('=');
    return i < 0 ? { name: p, value: '' } : { name: p.slice(0, i), value: p.slice(i + 1) };
  });
}

// `storage` is a Storage-like object; access can throw (sandboxed frames), then the snapshot is empty.
export function snapshotStorage(storage) {
  try {
    const entries = [];
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      entries.push({ name, value: storage.getItem(name) ?? '' });
    }
    return filterEntries(entries);
  } catch {
    return [];
  }
}

// Fields with these autocomplete tokens are recorded like a password field (the fact only).
const SENSITIVE_AUTOCOMPLETE = /^(cc-.+|one-time-code|current-password|new-password)$/;
export function isSensitiveAutocomplete(value) {
  return String(value ?? '').toLowerCase().split(/\s+/).some((t) => SENSITIVE_AUTOCOMPLETE.test(t));
}
