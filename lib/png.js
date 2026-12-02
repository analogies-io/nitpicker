// Minimal PNG codec on node:zlib (zlib.crc32 needs node >= 22.2): 8-bit RGB or RGBA, non-interlaced, all five
// scanline filters. Image: { width, height, channels: 3 | 4, data: Uint8Array of width*height*channels }.
import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

const paeth = (a, b, c) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

// filterType: 0-4 applied to every row (tests use each); 'auto' is Sub, which suits flat and gradient images.
export function encodePng({ width, height, channels, data }, { filterType = 1 } = {}) {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1);
    raw[o] = filterType;
    for (let i = 0; i < stride; i++) {
      const cur = data[y * stride + i];
      const a = i >= channels ? data[y * stride + i - channels] : 0;
      const b = y > 0 ? data[(y - 1) * stride + i] : 0;
      const c = y > 0 && i >= channels ? data[(y - 1) * stride + i - channels] : 0;
      const pred = [0, a, b, (a + b) >> 1, paeth(a, b, c)][filterType];
      raw[o + 1 + i] = (cur - pred) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 2;
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export function decodePng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG file');
  let pos = 8, ihdr = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos), type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') ihdr = body;
    else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!ihdr) throw new Error('PNG without IHDR');
  const width = ihdr.readUInt32BE(0), height = ihdr.readUInt32BE(4);
  const depth = ihdr[8], colorType = ihdr[9], interlace = ihdr[12];
  if (interlace !== 0) throw new Error('unsupported PNG format: interlaced');
  if (depth !== 8) throw new Error(`unsupported PNG format: ${depth}-bit`);
  if (colorType !== 2 && colorType !== 6) throw new Error(`unsupported PNG format: colour type ${colorType}`);
  const channels = colorType === 6 ? 4 : 3, stride = width * channels;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  if (raw.length !== (stride + 1) * height) throw new Error('PNG data has the wrong length');
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const type = raw[y * (stride + 1)];
    if (type > 4) throw new Error(`unsupported PNG filter ${type}`);
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i];
      const a = i >= channels ? data[y * stride + i - channels] : 0;
      const b = y > 0 ? data[(y - 1) * stride + i] : 0;
      const c = y > 0 && i >= channels ? data[(y - 1) * stride + i - channels] : 0;
      data[y * stride + i] = (x + [0, a, b, (a + b) >> 1, paeth(a, b, c)][type]) & 255;
    }
  }
  return { width, height, channels, data };
}

// Rectangle of w x h centred on (cx, cy), moved inside the image (smaller than the image on an axis: whole axis).
export function cropRect(imgW, imgH, cx, cy, w, h) {
  const cw = Math.min(w, imgW), ch = Math.min(h, imgH);
  const x = Math.min(Math.max(Math.round(cx - cw / 2), 0), imgW - cw);
  const y = Math.min(Math.max(Math.round(cy - ch / 2), 0), imgH - ch);
  return { x, y, w: cw, h: ch };
}

export function cropImage(img, { x, y, w, h }) {
  const { channels } = img;
  const data = new Uint8Array(w * h * channels);
  for (let row = 0; row < h; row++) {
    const from = ((y + row) * img.width + x) * channels;
    data.set(img.data.subarray(from, from + w * channels), row * w * channels);
  }
  return { width: w, height: h, channels, data };
}

// Red plus sign, arms of `arm` px, 1 px gap at the centre so the pixel under the cursor stays visible.
export function drawCrosshair(img, x, y, arm = 10) {
  const put = (px, py) => {
    if (px < 0 || py < 0 || px >= img.width || py >= img.height) return;
    const o = (py * img.width + px) * img.channels;
    img.data[o] = 255; img.data[o + 1] = 0; img.data[o + 2] = 0;
    if (img.channels === 4) img.data[o + 3] = 255;
  };
  for (let d = 2; d <= arm; d++) { put(x - d, y); put(x + d, y); put(x, y - d); put(x, y + d); }
}
