// Regenerates fixtures/bundle-ok/keyframes/*.png (1280 x 800, flat colour plus the img element's rectangle).
// Run: node fixtures/make-keyframes.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { encodePng } from '../lib/png.js';

const W = 1280, H = 800;
const frames = { '0001': [235, 240, 250], '0002': [250, 240, 235], '0003': [240, 250, 235], '0004': [250, 250, 225] };
const dir = new URL('./bundle-ok/keyframes/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const [name, [r, g, b]] of Object.entries(frames)) {
  const data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inImg = x >= 500 && x < 900 && y >= 250 && y < 550;
    const o = (y * W + x) * 3;
    data[o] = inImg ? 40 : r; data[o + 1] = inImg ? 40 : g; data[o + 2] = inImg ? 60 : b;
  }
  writeFileSync(new URL(`${name}.png`, dir), encodePng({ width: W, height: H, channels: 3, data }));
}
