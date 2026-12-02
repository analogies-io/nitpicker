// Regenerates fixtures/bundle-webp: a copy of bundle-ok whose keyframes are lossy WebP (quality 0.9, as the
// extension writes them) and events.jsonl names them. Needs Playwright's Chromium.
// Run: node fixtures/make-webp-bundle.mjs
import { chromium } from 'playwright';
import { cpSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { KEYFRAME_WEBP_QUALITY } from '../extension/lib/config.js';

const src = new URL('./bundle-ok/', import.meta.url);
const dst = new URL('./bundle-webp/', import.meta.url);
rmSync(dst, { recursive: true, force: true });
cpSync(src, dst, { recursive: true });
for (const f of readdirSync(dst).filter((n) => /\.expected\./.test(n))) rmSync(new URL(f, dst)); // they name PNG keyframes and belong to bundle-ok

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const f of readdirSync(new URL('keyframes/', dst)).filter((n) => n.endsWith('.png'))) {
    const png = readFileSync(new URL(`keyframes/${f}`, dst)).toString('base64');
    const webp = await page.evaluate(async ([b64, quality]) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const canvas = new OffscreenCanvas(bmp.width, bmp.height);
      canvas.getContext('2d').drawImage(bmp, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    }, [png, KEYFRAME_WEBP_QUALITY]);
    writeFileSync(new URL(`keyframes/${f.replace(/\.png$/, '.webp')}`, dst), Buffer.from(webp, 'base64'));
    rmSync(new URL(`keyframes/${f}`, dst));
  }
} finally {
  await browser.close();
}
const events = new URL('events.jsonl', dst);
writeFileSync(events, readFileSync(events, 'utf8').replace(/(keyframes\/\d{4})\.png/g, '$1.webp'));
