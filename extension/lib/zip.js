// Stored (method 0) zip writer, pure JS: runs in the offscreen document and in Node (scripts/pack.mjs).
// WebP and Opus are already compressed and the text is tens of KB, so nothing is deflated. No zip64.
// COUPLING: nitpicker-zip-layout: lib/unzip.js (the host reader) expects entries rooted in `<root>/` and stored.
// The CRC-32 is our own table function: the extension cannot rely on node:zlib.
const MAX_BYTES = 0xffffffff;
const MAX_FILES = 0xffff;
const FLAG_UTF8 = 0x0800;

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// DOS date and time from UTC fields, so the same mtime gives the same bytes in any timezone; DOS starts in 1980.
function dosTime(ms) {
  const d = new Date(Math.max(ms, Date.UTC(1980, 0, 1)));
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

const toBytes = async (data) => {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  return new Uint8Array(await new Blob([data]).arrayBuffer());
};

// files: [{ path, data: string | Uint8Array | Blob }]; returns { parts, size }: new Blob(parts) is the zip.
export async function zipStore(files, { mtime, root }) {
  if (files.length > MAX_FILES) throw new Error(`zip: ${files.length} files, at most ${MAX_FILES}`);
  const enc = new TextEncoder();
  const { time, date } = dosTime(mtime);
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const bytes = await toBytes(f.data);
    const name = enc.encode(`${root}/${f.path}`);
    const crc = crc32(bytes);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, FLAG_UTF8, true);
    head.setUint16(10, time, true);
    head.setUint16(12, date, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, bytes.length, true);
    head.setUint32(22, bytes.length, true);
    head.setUint16(26, name.length, true);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, FLAG_UTF8, true);
    cen.setUint16(12, time, true);
    cen.setUint16(14, date, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, bytes.length, true);
    cen.setUint32(24, bytes.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    parts.push(new Uint8Array(head.buffer), name, bytes);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + bytes.length;
    if (offset > MAX_BYTES) throw new Error('zip: more than 4 GiB, zip64 is not supported');
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  if (offset + cdSize + 22 > MAX_BYTES) throw new Error('zip: more than 4 GiB, zip64 is not supported');
  parts.push(...central, new Uint8Array(end.buffer));
  return { parts, size: offset + cdSize + 22 };
}
