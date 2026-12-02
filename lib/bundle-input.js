// A bundle argument of bin/process, bin/at, bin/replay: a bundle directory (returned unchanged) or a `.zip` from the
// extension, unpacked to <root>/.feedback/<bundle-id>/ (root: the repository by default).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzip } from './unzip.js';

// NITPICKER_ROOT: test hook so the bin scripts can be run against a temporary root.
const REPO_ROOT = process.env.NITPICKER_ROOT ?? resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function resolveBundle(arg, { root = REPO_ROOT } = {}) {
  if (!arg.toLowerCase().endsWith('.zip')) return arg;
  const files = unzip(readFileSync(arg));
  const id = files.length ? files[0].name.split('/')[0] : null;
  if (!id) throw new Error('zip: no files in the archive');
  const feedback = join(root, '.feedback');
  const target = join(feedback, id);
  if (existsSync(target)) throw new Error(`${target} already exists; pass that directory instead of the zip`);
  mkdirSync(feedback, { recursive: true });
  const tmp = mkdtempSync(join(feedback, '.unpack-'));
  try {
    for (const { name, data } of files) {
      const out = resolve(tmp, name);
      if (!out.startsWith(tmp + sep)) throw new Error(`zip: entry leaves the target: ${name}`);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, data);
    }
    renameSync(join(tmp, id), target);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return target;
}

// For the bin scripts: errors go to stderr with exit 1; stdout stays clean (at and replay print JSON).
export function resolveBundleOrExit(arg) {
  try {
    const dir = resolveBundle(arg);
    if (dir !== arg) console.error(`unpacked to ${dir}`);
    return dir;
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
