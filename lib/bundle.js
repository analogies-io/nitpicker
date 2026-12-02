// Host-side bundle reader: reads the files of a bundle folder, validates them with extension/lib/schema.js and
// returns parsed records. Used by bin/process, bin/at, bin/replay.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { BUNDLE_FILES, validateBundle, parseJsonl } from '../extension/lib/schema.js';

export function readBundle(dir) {
  const files = {};
  for (const f of BUNDLE_FILES) {
    const p = join(dir, f);
    if (existsSync(p)) files[f] = readFileSync(p, 'utf8');
  }
  const errors = validateBundle(files);
  if (errors.length) return { errors };
  const rows = (name) => parseJsonl(files[name], name, []).map((r) => r.value);
  return {
    errors,
    dir,
    session: JSON.parse(files['session.json']),
    samples: rows('samples.jsonl'),
    events: rows('events.jsonl'),
    elements: rows('elements.jsonl'),
    storage: rows('storage.jsonl'),
    words: files['words.json'] ? JSON.parse(files['words.json']) : null,
  };
}

export const formatError = (e) => `${e.file}${e.line ? `:${e.line}` : ''}: ${e.message}`;
