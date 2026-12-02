// npm run pack: dist/nitpicker-<manifest version>.zip with the extension's runtime files (no tests), for people who
// load it unpacked. No .mjs file is packed: the extension's runtime files are .js, .html and .json; .mjs are tests and harnesses.
// Entries are rooted in nitpicker-<version>/ so a hand unzip yields one folder.
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipStore } from '../extension/lib/zip.js';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSION = join(REPO, 'extension');
const PACK_MTIME = Date.UTC(2026, 0, 1); // fixed: the same sources give the same zip
const ALWAYS_NEEDED = ['manifest.json', 'offscreen.html']; // offscreen.html is created by background.js, not named in the manifest

function walk(dir) {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
}

export const listExtensionFiles = (dir = EXTENSION) =>
  walk(dir).map((f) => relative(dir, f).split('\\').join('/')).filter((p) => !p.endsWith('.mjs')).sort();

// Files the manifest and the extension's pages name; each must be in the list.
export function neededFiles(dir = EXTENSION) {
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const pages = [manifest.options_ui?.page, 'offscreen.html'].filter(Boolean);
  const scripts = pages.flatMap((p) => [...readFileSync(join(dir, p), 'utf8').matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]));
  return [...new Set([
    ...ALWAYS_NEEDED, manifest.background?.service_worker, ...pages, ...scripts,
    ...(manifest.content_scripts ?? []).flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
  ].filter(Boolean))];
}

export function missingFiles(list, dir = EXTENSION) {
  return neededFiles(dir).filter((f) => !list.includes(f));
}

export async function pack({ dir = EXTENSION, outDir = join(REPO, 'dist') } = {}) {
  const { version } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const list = listExtensionFiles(dir);
  const missing = missingFiles(list, dir);
  if (missing.length) throw new Error(`pack: files the manifest names are missing: ${missing.join(', ')}`);
  const root = `nitpicker-${version}`;
  const { parts } = await zipStore(list.map((path) => ({ path, data: readFileSync(join(dir, path)) })), { mtime: PACK_MTIME, root });
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, `${root}.zip`);
  writeFileSync(out, Buffer.from(await new Blob(parts).arrayBuffer()));
  return { out, count: list.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { out, count } = await pack();
    console.log(`${out} (${count} files)`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
