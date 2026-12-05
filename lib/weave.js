// Builds transcript.md from a validated bundle. Pure: no file access.
import { computeDwell } from './dwell.js';

export const READ_LINE = '- Read: [sNNN mm:ss.d · kursor: <hint>] opens a speech segment, crop crops/sNNN.png if present; ★[mNNN mm:ss.d · <hint>] is a marker ("exactly this"), crop crops/mNNN.png; [nav mm:ss.d <url>] is a page change; [typed mm:ss.d <hint> "text"] is the final text typed into a field, at the time of its last change; a run ends at a speech segment, a marker, a nav or a pause over 5 s (a password-like field only says that something was typed); [checked mm:ss.d <hint> on|off] is a checkbox or radio state; [?word] is a low-confidence word. The hint is where the cursor dwelt longest in the segment, a lead, not an assignment. Any moment: bin/at <bundle> <mm:ss.d>.';
export const READ_LINE_COMMENTS_ONLY = '- Read: [cNNN mm:ss.d · <hint>] is a typed comment pinned to the click-time pointer position and element, crop crops/cNNN.png if present; [nav mm:ss.d <url>] is a page change; ★[mNNN mm:ss.d · <hint>] is a marker ("exactly this"), crop crops/mNNN.png; [typed mm:ss.d <hint> "text"] is the final text typed into a field, at the time of its last change; a run ends at a comment, a marker, a nav or a pause over 5 s (a password-like field only says that something was typed); [checked mm:ss.d <hint> on|off] is a checkbox or radio state. Any moment: bin/at <bundle> <mm:ss.d>; all comments: bin/at <bundle> --comments.';
export const READ_LINE_MIXED = '- Read: [sNNN mm:ss.d · kursor: <hint>] opens a speech segment, crop crops/sNNN.png if present; ★[mNNN mm:ss.d · <hint>] is a marker ("exactly this"), crop crops/mNNN.png; [cNNN mm:ss.d · <hint>] in ## Comments is a typed comment pinned to the click-time pointer position and element, crop crops/cNNN.png if present; [nav mm:ss.d <url>] is a page change; [typed mm:ss.d <hint> "text"] is the final text typed into a field, at the time of its last change; a run ends at a speech segment, a comment, a marker, a nav or a pause over 5 s (a password-like field only says that something was typed); [checked mm:ss.d <hint> on|off] is a checkbox or radio state; [?word] is a low-confidence word. The hint on a speech segment is where the cursor dwelt longest in the segment (a lead, not an assignment), whereas markers and comments are pinned to the exact click-time pointer position and element. Any moment: bin/at <bundle> <mm:ss.d>; all comments: bin/at <bundle> --comments.';
export const HINT_TEXT_MAX = 24;
export const TYPE_RUN_GAP_MS = 5000; // events of one field further apart than this are separate typing runs

const pad = (n, w = 2) => String(n).padStart(w, '0');
export function formatTime(ms) {
  const tenths = Math.floor(ms / 100);
  const d = tenths % 10, s = Math.floor(tenths / 10) % 60, m = Math.floor(tenths / 600) % 60, h = Math.floor(tenths / 36000);
  return `${h ? `${h}:` : ''}${pad(m)}:${pad(s)}.${d}`;
}
const formatDuration = (ms) => formatTime(ms).replace(/\.\d$/, '');

function clean(s) {
  return s.replace(/"/g, "'").replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim();
}

export function hintOf(el) {
  if (!el) return '-';
  const parts = [];
  const isSectionEl = el.section !== null && el.path === `[data-section="${el.section}"]`;
  parts.push(el.section !== null && !isSectionEl ? `[data-section=${el.section}] > ${el.tag}` : el.tag);
  let text = clean(el.text || el.ariaLabel || '');
  if (text.length > HINT_TEXT_MAX) text = `${text.slice(0, HINT_TEXT_MAX)}…`;
  if (text) parts.push(`"${text}"`);
  parts.push(el.id);
  return parts.join(' ');
}

// One `type` event as transcript text. Old events have no text; password-like events (chars null) never do.
function typedText(e) {
  if (typeof e.checked === 'boolean') return e.checked ? 'on' : 'off';
  if (e.chars === null) return '(password, something typed)';
  if (typeof e.text !== 'string') return `(${e.chars} chars, text not recorded)`;
  return `"${clean(e.text)}"`;
}

export function analyse(bundle, { minDwell }) {
  const { session, samples, events, words } = bundle;
  const intervals = computeDwell({ samples, events, durationMs: session.durationMs, minDwell });
  const segments = (words?.segments ?? []).map((seg, i) => {
    const startMs = Math.round(seg.start * 1000), endMs = Math.round(seg.end * 1000);
    let best = null;
    for (const iv of intervals) {
      if (iv.id === null) continue;
      const from = Math.max(iv.from, startMs), to = Math.min(iv.to, endMs);
      if (to > from && (!best || to - from > best.len)) best = { len: to - from, from, to, iv };
    }
    return {
      id: `s${pad(i + 1, 3)}`, startMs, endMs, words: seg.words, hintId: best ? best.iv.id : null,
      page: best ? best.iv.page : null, cropMs: best ? Math.floor((best.from + best.to) / 2) : null,
    };
  });
  const markers = events.filter((e) => e.k === 'marker').map((e) => ({ id: `m${pad(e.n, 3)}`, ...e }));
  const comments = events.filter((e) => e.k === 'comment').map((e) => ({ id: `c${pad(e.n, 3)}`, ...e }));
  return { intervals, segments, markers, comments, navs: events.filter((e) => e.k === 'nav') };
}

function collectContextEntries(events, analysis, byId) {
  const entries = [];
  for (const n of analysis.navs) entries.push({ ms: n.t, rank: 0, text: `[nav ${formatTime(n.t)} ${n.url}]` });
  // One typing burst is stored as several debounced snapshots; the transcript keeps the last of each run of one
  // field. A run ends at a speech segment start, a comment, a marker or a nav between two events, or after a gap over TYPE_RUN_GAP_MS.
  const typeEvents = events.filter((x) => x.k === 'type');
  const breaksRun = (a, b) => b.t - a.t > TYPE_RUN_GAP_MS
    || analysis.segments.some((seg) => seg.startMs > a.t && seg.startMs <= b.t)
    || analysis.markers.some((m) => m.t > a.t && m.t < b.t)
    || analysis.comments.some((c) => c.t > a.t && c.t < b.t)
    || analysis.navs.some((n) => n.t > a.t && n.t <= b.t);
  for (const [i, e] of typeEvents.entries()) {
    const next = typeEvents[i + 1];
    if (next?.el === e.el && !breaksRun(e, next)) continue;
    entries.push({ ms: e.t, rank: 0, text: `[${typeof e.checked === 'boolean' ? 'checked' : 'typed'} ${formatTime(e.t)} ${hintOf(byId.get(e.el))} ${typedText(e)}]` });
  }
  return entries;
}

function commentEntry(c, byId) {
  return { ms: c.t, rank: 1, isComment: true, text: `[${c.id} ${formatTime(c.t)} · ${hintOf(byId.get(c.stack[0]?.id))}]\n${c.text}` };
}

function formatBody(entries) {
  const out = [];
  for (let i = 0; i < entries.length; i++) {
    if (i > 0 && (entries[i].isComment || entries[i - 1].isComment)) out.push('');
    out.push(entries[i].text);
  }
  return out;
}

export function weave(bundle, { minDwell, minProb }) {
  const { session, elements, words } = bundle;
  const byId = new Map(elements.map((e) => [e.id, e]));
  const analysis = analyse(bundle, { minDwell });
  const markerText = (m) => `★[${m.id} ${formatTime(m.t)} · ${hintOf(byId.get(m.stack[0]?.id))}]`;
  const inside = (m, seg) => m.t >= seg.startMs && m.t <= seg.endMs;
  const byTimeRank = (a, b) => a.ms - b.ms || a.rank - b.rank;

  if (session.audio === null) {
    const entries = collectContextEntries(bundle.events, analysis, byId);
    for (const c of analysis.comments) entries.push(commentEntry(c, byId));
    for (const m of analysis.markers) entries.push({ ms: m.t, rank: 2, text: markerText(m) });
    entries.sort(byTimeRank);

    const head = [
      `# Nitpicker session ${session.id}`, '',
      `- Page: ${session.startUrl}`,
      `- Recorded: ${session.startedAt}, ${formatDuration(session.durationMs)}`,
      '- Audio: none (comments-only session)',
      READ_LINE_COMMENTS_ONLY, '',
    ];
    if (analysis.comments.length === 0) head.push('(no typed comments)');
    const markdown = `${[...head, ...formatBody(entries)].join('\n')}\n`;
    return { markdown, analysis };
  }

  const entries = collectContextEntries(bundle.events, analysis, byId); // rank orders ties: nav/type (0), segment (1), marker (2)
  for (const seg of analysis.segments) {
    const mine = analysis.markers.filter((m) => inside(m, seg));
    const parts = [];
    const pending = [...mine];
    for (const w of seg.words) {
      while (pending.length && pending[0].t <= Math.round(w.start * 1000)) parts.push(markerText(pending.shift()));
      const word = w.w.trim();
      parts.push(w.p < minProb ? `[?${word}]` : word);
    }
    for (const m of pending) parts.push(markerText(m));
    const hint = hintOf(byId.get(seg.hintId));
    entries.push({ ms: seg.startMs, rank: 1, text: `[${seg.id} ${formatTime(seg.startMs)} · kursor: ${hint}] ${parts.join(' ')}` });
  }
  for (const m of analysis.markers) {
    if (!analysis.segments.some((seg) => inside(m, seg))) entries.push({ ms: m.t, rank: 2, text: markerText(m) });
  }
  entries.sort(byTimeRank);

  if (analysis.comments.length === 0) {
    const head = [
      `# Nitpicker session ${session.id}`, '',
      `- Page: ${session.startUrl}`,
      `- Recorded: ${session.startedAt}, ${formatDuration(session.durationMs)}`,
      `- Settings: model ${words ? words.model : '-'}, min-prob ${minProb}, min-dwell ${minDwell} ms`,
      READ_LINE, '',
    ];
    if (analysis.segments.length === 0) head.push('(no speech recognised)');
    const markdown = `${[...head, ...entries.map((e) => e.text)].join('\n')}\n`;
    return { markdown, analysis };
  }

  const head = [
    `# Nitpicker session ${session.id}`, '',
    `- Page: ${session.startUrl}`,
    `- Recorded: ${session.startedAt}, ${formatDuration(session.durationMs)}`,
    `- Settings: model ${words ? words.model : '-'}, min-prob ${minProb}, min-dwell ${minDwell} ms`,
    `- Typed comments: ${analysis.comments.length} (see ## Comments below)`,
    READ_LINE_MIXED, '',
  ];
  const voiceLines = analysis.segments.length === 0 ? ['(no speech recognised)'] : [];
  voiceLines.push(...entries.map((e) => e.text));
  const commentEntries = analysis.comments.map((c) => commentEntry(c, byId));
  if (analysis.navs.length > 1) {
    for (const n of analysis.navs) commentEntries.push({ ms: n.t, rank: 0, text: `[nav ${formatTime(n.t)} ${n.url}]` });
  }
  commentEntries.sort(byTimeRank);
  const markdown = `${[...head, '## Voice', '', ...voiceLines, '', '## Comments', '', ...formatBody(commentEntries)].join('\n')}\n`;
  return { markdown, analysis };
}
