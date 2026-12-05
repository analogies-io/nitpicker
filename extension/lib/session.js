// In-memory buffer of one session, held by the offscreen document until stop. build() turns it into the bundle's
// files: each JSONL file stable-sorted by t, markers and comments numbered independently in time order, keyframes named keyframes/NNNN.<ext> (webp, or png when the conversion failed).
import { validateBundle } from './schema.js';

const FILES = { samples: 'samples.jsonl', events: 'events.jsonl', elements: 'elements.jsonl', storage: 'storage.jsonl' };
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
const byT = (a, b) => a.t - b.t;

export function createSessionBuffer() {
  const rows = { samples: [], events: [], elements: [], storage: [] };
  const frames = []; // { record: { t, page, why, error? }, bytes: Uint8Array | null }
  return {
    add(file, record) {
      if (!(file in rows)) throw new Error(`unknown record file ${file}`);
      rows[file].push(record);
    },
    addKeyframe(record, bytes, ext = 'png') {
      frames.push({ record, bytes, ext });
    },
    // `session` is session.json's content; `audio` is the audio Blob or null. Returns { files, errors }.
    build(session, audio) {
      const sortedFrames = [...frames].sort((a, b) => a.record.t - b.record.t);
      let n = 0;
      const keyframeFiles = [];
      const keyframeEvents = sortedFrames.map(({ record, bytes, ext }) => {
        const ev = { t: record.t, page: record.page, k: 'keyframe', file: '', why: record.why };
        if (bytes && !record.error) {
          ev.file = `keyframes/${String(++n).padStart(4, '0')}.${ext}`;
          keyframeFiles.push({ path: ev.file, data: bytes });
        } else {
          ev.error = record.error ?? 'no image';
        }
        return ev;
      });
      const events = [...rows.events, ...keyframeEvents].sort(byT);
      let markerCount = 0;
      let commentCount = 0;
      for (const e of events) {
        if (e.k === 'marker') e.n = ++markerCount;
        else if (e.k === 'comment') e.n = ++commentCount;
      }
      const text = {
        'session.json': `${JSON.stringify(session, null, 2)}\n`,
        [FILES.samples]: jsonl([...rows.samples].sort(byT)),
        [FILES.events]: jsonl(events),
        [FILES.elements]: jsonl(rows.elements),
        [FILES.storage]: jsonl([...rows.storage].sort(byT)),
      };
      const errors = validateBundle(text);
      const files = [...Object.entries(text).map(([path, data]) => ({ path, data })), ...keyframeFiles];
      if (audio !== null) files.push({ path: 'audio.webm', data: audio });
      return { files, errors };
    },
  };
}
