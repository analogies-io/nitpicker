// WebP decoding for keyframes (the extension stores lossy WebP): headless Chromium of the existing Playwright
// dependency decodes in a page; Node has no WebP decoder and a native or WASM one would be a new dependency.
import { chromium } from 'playwright';

// The page returns the pixels as base64 (a number array through evaluate would be tens of MB of JSON).
async function decodeInPage(b64) {
  const bmp = await createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob());
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  ctx.drawImage(bmp, 0, 0);
  const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
  const rgb = new Uint8Array(bmp.width * bmp.height * 3);
  for (let i = 0, o = 0; i < data.length; i += 4, o += 3) { rgb[o] = data[i]; rgb[o + 1] = data[i + 1]; rgb[o + 2] = data[i + 2]; }
  let s = '';
  for (let i = 0; i < rgb.length; i += 0x8000) s += String.fromCharCode(...rgb.subarray(i, i + 0x8000));
  return { width: bmp.width, height: bmp.height, b64: btoa(s) };
}

// Launches Chromium; throws if it cannot start. Returns { decode(bytes) -> { width, height, channels: 3, data }, close() }.
export async function openWebpDecoder() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    return {
      async decode(bytes) {
        const r = await page.evaluate(decodeInPage, Buffer.from(bytes).toString('base64'));
        return { width: r.width, height: r.height, channels: 3, data: new Uint8Array(Buffer.from(r.b64, 'base64')) };
      },
      close: () => browser.close(),
    };
  } catch (e) {
    await browser.close();
    throw e;
  }
}
