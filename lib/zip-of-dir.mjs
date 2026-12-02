// Test helper: a directory as a stored zip made by the extension's writer, rooted in <name>/.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { zipStore } from '../extension/lib/zip.js';

function listFiles(dir) {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? listFiles(join(dir, n)) : [join(dir, n)]));
}

export async function zipOfDir(dir, name) {
  const files = listFiles(dir).sort().map((f) => ({ path: relative(dir, f).split('\\').join('/'), data: readFileSync(f) }));
  const { parts } = await zipStore(files, { mtime: Date.UTC(2026, 10, 30), root: name });
  return Buffer.from(await new Blob(parts).arrayBuffer());
}
