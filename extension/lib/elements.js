// Element dictionary (format: type Element in schema.js). Each element is described once, ancestors before descendants.
// COUPLING: data-section attributes come from the recorded site's own markup; without them section is null and the path starts at body.
import { POSITIONS } from './schema.js';

const MAX_TEXT = 80;

export function isGeneratedId(id) {
  return /j_id/.test(id) || /^:r.*:$/.test(id) || /\d{3,}/.test(id) || /[0-9a-f]{8,}/i.test(id);
}

const normalise = (s) => s.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
const sectionOf = (el) => {
  for (let n = el; n; n = n.parentElement) {
    const s = n.getAttribute('data-section');
    if (s) return { name: s, el: n };
  }
  return null;
};

function segment(el) {
  const tag = el.tagName.toLowerCase();
  const siblings = el.parentElement ? Array.from(el.parentElement.children).filter((c) => c.tagName === el.tagName) : [el];
  return siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(el) + 1})` : tag;
}

// Path from the nearest data-section ancestor-or-self, else from body (or from the root when outside body).
export function buildPath(el) {
  const parts = [];
  for (let n = el; n; n = n.parentElement) {
    const s = n.getAttribute('data-section');
    if (s) { parts.unshift(`[data-section="${s}"]`); break; }
    if (n.tagName === 'BODY') { parts.unshift('body'); break; }
    parts.unshift(n.parentElement ? segment(n) : n.tagName.toLowerCase());
  }
  return parts.join(' > ');
}

// The text of an element without the text of sensitive fields (password-like by privacy.js, contenteditable included):
// a sensitive element and everything inside it gives '', an ancestor gives its text minus the sensitive subtrees.
const SENSITIVE_CANDIDATES = '[autocomplete],[contenteditable]';
function textWithout(el, isSensitive) {
  let s = '';
  for (const c of el.childNodes) {
    if (c.nodeType === 3) s += c.data;
    else if (c.nodeType === 1 && !isSensitive(c)) s += textWithout(c, isSensitive);
  }
  return s;
}
function plainText(el, isSensitive) {
  if (!isSensitive) return el.textContent || '';
  for (let n = el; n; n = n.parentElement) if (isSensitive(n)) return '';
  const hidden = el.querySelectorAll ? Array.from(el.querySelectorAll(SENSITIVE_CANDIDATES)).some(isSensitive) : false;
  return hidden ? textWithout(el, isSensitive) : el.textContent || '';
}

// A detached element has no computed style (an empty string); the schema accepts only POSITIONS.
const schemaPosition = (p) => (POSITIONS.includes(p) ? p : 'static');

// getPosition(el) defaults to the computed CSS position (the content script runs in a document).
export function createElementDictionary({ page, getPosition = (el) => getComputedStyle(el).position, isSensitive = null }) {
  const textOf = (el) => normalise(plainText(el, isSensitive));
  const ids = new Map();
  let n = 0;
  function idFor(el, out) {
    if (ids.has(el)) return ids.get(el);
    const parent = el.parentElement ? idFor(el.parentElement, out) : null;
    const id = `e${page}-${++n}`;
    ids.set(el, id);
    const idAttr = el.getAttribute('id') || null;
    out.push({
      id, parent, tag: el.tagName.toLowerCase(), role: el.getAttribute('role'), ariaLabel: el.getAttribute('aria-label'),
      text: textOf(el), section: sectionOf(el)?.name ?? null, path: buildPath(el), idAttr,
      idGenerated: idAttr !== null && isGeneratedId(idAttr), position: schemaPosition(getPosition(el)),
    });
    return id;
  }
  return { idFor, textOf, has: (el) => ids.has(el) };
}
