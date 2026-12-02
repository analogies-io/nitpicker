// Turns the captured PNG into the bytes stored in the bundle: lossy WebP, or the PNG itself when the conversion
// fails or the browser answers with another type (a capture must never be lost to a size optimisation).
import { KEYFRAME_WEBP_QUALITY } from './config.js';

const WEBP = 'image/webp';

// Offscreen-document encoder: PNG bytes -> Blob. Only runs where createImageBitmap and OffscreenCanvas exist.
export async function encodeWebp(pngBytes, quality) {
  const bitmap = await createImageBitmap(new Blob([pngBytes], { type: 'image/png' }));
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return await canvas.convertToBlob({ type: WEBP, quality });
  } finally {
    bitmap.close();
  }
}

// Returns { bytes, ext }; `encode` is injectable for tests.
export async function toKeyframeImage(pngBytes, encode = encodeWebp) {
  if (!pngBytes) return { bytes: null, ext: 'png' };
  try {
    const blob = await encode(pngBytes, KEYFRAME_WEBP_QUALITY);
    if (blob.type === WEBP) return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: 'webp' };
  } catch { /* keep the PNG */ }
  return { bytes: pngBytes, ext: 'png' };
}
