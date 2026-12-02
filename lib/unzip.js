// Host-side zip reader for bundles sent by other people (stored zips from extension/lib/zip.js, deflate zips from OS tools).
// Input is untrusted: every name and size is checked before anything is written. Uses node:zlib only; its crc32 is an
// independent check of the extension's own writer.
// COUPLING: nitpicker-zip-layout: reads the layout written by extension/lib/zip.js (one root folder `<bundle-id>/`).
import { inflateRawSync, crc32 } from 'node:zlib';

export const MAX_TOTAL_BYTES = 1024 ** 3;
const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

const fail = (message) => { throw new Error(`zip: ${message}`); };

function findEocd(buf) {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i--) if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  return fail('not a zip file (no end of central directory)');
}

export function checkName(name) {
  if (name === '') fail('empty entry name');
  if (name.includes('\0')) fail(`entry name with NUL: ${JSON.stringify(name)}`);
  if (name.includes('\\')) fail(`entry name with a backslash: ${JSON.stringify(name)}`);
  if (name.startsWith('/')) fail(`absolute entry name: ${name}`);
  if (/^[A-Za-z]:/.test(name)) fail(`entry name with a drive letter: ${name}`);
  const segments = name.split('/');
  if (segments.includes('..')) fail(`entry name with a ".." segment: ${name}`);
}

// Returns [{ name, data: Buffer }] for files only; directory entries are checked and dropped.
export function unzip(buf) {
  const eocd = findEocd(buf);
  const disk = buf.readUInt16LE(eocd + 4);
  const cdDisk = buf.readUInt16LE(eocd + 6);
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0) fail('multi-disk archives are not supported');
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) fail('zip64 is not supported');
  const entries = [];
  const seen = new Set();
  let total = 0;
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN_SIG) fail('damaged central directory');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const loc = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen); // UTF-8 whatever the flag says
    p += 46 + nlen + elen + clen;
    checkName(name);
    if (flags & 1) fail(`encrypted entry: ${name}`);
    if (csize === 0xffffffff || usize === 0xffffffff || loc === 0xffffffff) fail('zip64 is not supported');
    if (method !== 0 && method !== 8) fail(`unsupported compression method ${method}: ${name}`);
    if (seen.has(name)) fail(`duplicate entry: ${name}`);
    seen.add(name);
    total += usize;
    if (total > MAX_TOTAL_BYTES) fail('declared size above 1 GiB');
    entries.push({ name, flags, method, crc, csize, usize, loc });
  }
  const roots = new Set();
  for (const e of entries) {
    const isDir = e.name.endsWith('/');
    if (!isDir && !e.name.includes('/')) fail(`loose file outside a bundle folder: ${e.name}`);
    if (e.name.split('/').some((s, i, a) => s === '' && i < a.length - 1)) fail(`empty path segment: ${e.name}`);
    roots.add(e.name.split('/')[0]);
  }
  if (roots.size !== 1) fail(`expected one top-level folder, found ${roots.size}`);
  const files = [];
  for (const e of entries) {
    if (e.loc + 30 > buf.length || buf.readUInt32LE(e.loc) !== LOC_SIG) fail(`damaged local header: ${e.name}`);
    const start = e.loc + 30 + buf.readUInt16LE(e.loc + 26) + buf.readUInt16LE(e.loc + 28);
    if (start + e.csize > buf.length) fail(`entry runs past the end of the file: ${e.name}`);
    const raw = buf.subarray(start, start + e.csize);
    if (e.name.endsWith('/')) {
      if (e.usize !== 0) fail(`directory entry with data: ${e.name}`);
      continue;
    }
    let data;
    if (e.method === 0) {
      if (e.csize !== e.usize) fail(`stored entry with different sizes: ${e.name}`);
      data = Buffer.from(raw);
    } else {
      try {
        data = inflateRawSync(raw, { maxOutputLength: Math.max(e.usize, 1) });
      } catch (err) {
        fail(`cannot inflate ${e.name}: ${err.message}`);
      }
      if (data.length !== e.usize) fail(`size mismatch: ${e.name}`);
    }
    if (crc32(data) !== e.crc) fail(`bad CRC: ${e.name}`);
    files.push({ name: e.name, data });
  }
  return files;
}
