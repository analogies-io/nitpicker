// bin/at: the state of the session at one moment, as one compact JSON object.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { analyse, hintOf, formatTime } from './weave.js';
import { latestBefore, latestSample, latestEnv, latestKeyframe } from './timeline.js';

export const TRAIL_BEFORE_MS = 3000;
export const TRAIL_AFTER_MS = 1000;

// '[h:]mm:ss[.d]' or seconds ('5', '5.25'); null when it is neither.
export function parseTime(text) {
  let m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d+))?$/.exec(text);
  if (m) {
    const [, h = '0', mm, ss, frac = '0'] = m;
    if (Number(mm) > 59 || Number(ss) > 59) return null;
    return ((Number(h) * 60 + Number(mm)) * 60 + Number(ss)) * 1000 + Math.round(Number(`0.${frac}`) * 1000);
  }
  m = /^\d+(?:\.\d+)?$/.exec(text);
  return m ? Math.round(Number(text) * 1000) : null;
}

export function stateAt(bundle, t, { minDwell }, dir = bundle.dir) {
  const { events, samples, elements } = bundle;
  const byId = new Map(elements.map((e) => [e.id, e]));
  const analysis = analyse(bundle, { minDwell });
  const lastEvent = latestBefore(events, t);
  const lastSample = latestBefore(samples, t);
  const page = Math.max(lastEvent?.page ?? 1, lastSample?.page ?? 1);
  const nav = latestBefore(events, t, (e) => e.k === 'nav' && e.page === page);
  const env = latestEnv(events, t);
  const scroll = latestBefore(events, t, (e) => e.k === 'scroll' && e.page === page);
  const cursor = latestSample(samples, t, page);
  const join_ = (hits) => hits.map((h) => ({ ...byId.get(h.id), r: h.r }));
  const trail = analysis.intervals
    .filter((iv) => iv.to > t - TRAIL_BEFORE_MS && iv.from < t + TRAIL_AFTER_MS)
    .map((iv) => ({ id: iv.id, from: iv.from, to: iv.to, page: iv.page, hint: hintOf(byId.get(iv.id)) }));
  const typed = events
    .filter((e) => e.k === 'type' && e.t >= t - TRAIL_BEFORE_MS && e.t <= t + TRAIL_AFTER_MS)
    .map((e) => ({ t: e.t, el: { ...byId.get(e.el) }, inputType: e.inputType, name: e.name, chars: e.chars, ...('text' in e ? { text: e.text } : {}), ...('checked' in e ? { checked: e.checked } : {}) }));
  const kf = latestKeyframe(events, t, page);
  const seg = analysis.segments.find((s) => s.startMs <= t && t <= s.endMs);
  // A comment or marker's crop is crops/cNNN.png / crops/mNNN.png whether or not speech surrounds it.
  // Comments and markers are matched by the tenth of a second the transcript shows; precedence is comment -> marker -> segment.
  const comment = analysis.comments.find((c) => Math.floor(c.t / 100) === Math.floor(t / 100));
  const marker = analysis.markers.find((m) => Math.floor(m.t / 100) === Math.floor(t / 100));
  const crop = [comment && `crops/${comment.id}.png`, marker && `crops/${marker.id}.png`, seg && `crops/${seg.id}.png`]
    .find((p) => p && dir && existsSync(join(dir, p))) ?? null;
  return {
    t,
    time: formatTime(t),
    url: nav?.url ?? null,
    page,
    viewport: env ? { w: env.vw, h: env.vh, dpr: env.dpr } : null,
    scroll: scroll ? { x: scroll.x, y: scroll.y } : { x: 0, y: 0 },
    cursor: cursor ? { vx: cursor.vx, vy: cursor.vy, px: cursor.px, py: cursor.py, t: cursor.t } : null,
    stack: cursor ? join_(cursor.stack) : [],
    near: cursor ? join_(cursor.near) : [],
    trail,
    typed,
    keyframe: kf ? { file: kf.file, t: kf.t } : null,
    crop,
    segment: seg ? { id: seg.id, start: seg.startMs, end: seg.endMs, text: seg.words.map((w) => w.w.trim()).join(' ') } : null,
    comment: comment ? { id: comment.id, t: comment.t, submittedT: comment.submittedT ?? null, vx: comment.vx, vy: comment.vy, text: comment.text, stack: join_(comment.stack) } : null,
  };
}

const clip = (s, n) => { const x = String(s ?? '').replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x; };
const cropIfExists = (dir, id) => { if (!dir) return ''; const p = `crops/${id}.png`; return existsSync(join(dir, p)) ? p : ''; };

// bin/at --markers: one tab-separated line per marker: id, time, url, innermost element id, tag, text, CSS path,
// crop file, segment id. Empty field when unknown. The path is the innermost element's own CSS path.
export function markerLines(bundle, { minDwell }, dir = bundle.dir) {
  const byId = new Map(bundle.elements.map((e) => [e.id, e]));
  const { markers, segments } = analyse(bundle, { minDwell });
  return markers.map((m) => {
    const st = stateAt(bundle, m.t, { minDwell }, dir);
    const el = byId.get(m.stack[0]?.id);
    const seg = segments.find((s) => s.startMs <= m.t && m.t <= s.endMs);
    return [m.id, formatTime(m.t), st.url ?? '', el?.id ?? '', el?.tag ?? '', clip(el?.text, 40), el?.path ?? '', cropIfExists(dir, m.id), seg?.id ?? ''].join('\t');
  });
}

// bin/at --comments: one tab-separated line per comment: id, time, url, innermost element id, tag, text, CSS path,
// crop file, segment id, comment text (collapsed to one line, clipped to 80 chars).
export function commentLines(bundle, { minDwell }, dir = bundle.dir) {
  const byId = new Map(bundle.elements.map((e) => [e.id, e]));
  const { comments, segments } = analyse(bundle, { minDwell });
  return comments.map((c) => {
    const st = stateAt(bundle, c.t, { minDwell }, dir);
    const el = byId.get(c.stack[0]?.id);
    const seg = segments.find((s) => s.startMs <= c.t && c.t <= s.endMs);
    return [c.id, formatTime(c.t), st.url ?? '', el?.id ?? '', el?.tag ?? '', clip(el?.text, 40), el?.path ?? '', cropIfExists(dir, c.id), seg?.id ?? '', clip(c.text, 80)].join('\t');
  });
}
