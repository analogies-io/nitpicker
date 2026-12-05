// Crops of keyframes around the cursor for each speech segment, marker and typed comment.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, extname } from 'node:path';
import { decodePng, encodePng, cropRect, cropImage, drawCrosshair } from './png.js';
import { KEYFRAME_MIN_INTERVAL_MS } from '../extension/lib/config.js';
import { openWebpDecoder } from './webp.js';
import { latestSample, latestEnv, latestKeyframe } from './timeline.js';

export const CROP_W = 480; // CSS px
export const CROP_H = 320;

const dprAt = (events, t) => latestEnv(events, t)?.dpr ?? 1;

// The keyframe of a marker is the one its click requested (why "marker"): the capture is throttled to one per
// KEYFRAME_MIN_INTERVAL_MS and takes some time. A later one belongs to another marker, so it is not taken.
const CAPTURE_LATENCY_ALLOWANCE_MS = 1000;
function markerKeyframe(events, m) {
  const limit = m.t + KEYFRAME_MIN_INTERVAL_MS + CAPTURE_LATENCY_ALLOWANCE_MS;
  const own = events.find((e) => e.k === 'keyframe' && e.why === 'marker' && e.file !== '' && e.page === m.page && e.t >= m.t && e.t <= limit);
  return own ?? latestKeyframe(events, m.t, m.page);
}

// A comment keyframe is captured right after the composer unmounts (`submittedT`); reject it if the page scrolled
// between opening (`c.t`) and capture (`kf.t`) so the crosshair still matches the click-time viewport position.
function commentKeyframe(events, c) {
  const base = c.submittedT ?? c.t;
  const limit = base + KEYFRAME_MIN_INTERVAL_MS + CAPTURE_LATENCY_ALLOWANCE_MS;
  const own = events.find((e) => e.k === 'keyframe' && e.why === 'comment' && e.file !== '' && e.page === c.page && e.t >= base && e.t <= limit);
  if (own && !events.some((e) => e.k === 'scroll' && e.page === c.page && e.t > c.t && e.t <= own.t)) return own;
  return latestKeyframe(events, c.t, c.page);
}

export function planCrops(bundle, analysis) {
  const { samples, events } = bundle;
  const plan = [];
  for (const seg of analysis.segments) {
    if (seg.cropMs === null) continue;
    const cursor = latestSample(samples, seg.cropMs, seg.page);
    const kf = latestKeyframe(events, seg.cropMs, seg.page);
    if (cursor && kf) plan.push({ name: seg.id, file: kf.file, vx: cursor.vx, vy: cursor.vy, dpr: dprAt(events, seg.cropMs) });
  }
  for (const m of analysis.markers) {
    const kf = markerKeyframe(events, m);
    if (kf) plan.push({ name: m.id, file: kf.file, vx: m.vx, vy: m.vy, dpr: dprAt(events, m.t) });
  }
  for (const c of analysis.comments ?? []) {
    const kf = commentKeyframe(events, c);
    if (kf) plan.push({ name: c.id, file: kf.file, vx: c.vx, vy: c.vy, dpr: dprAt(events, c.t) });
  }
  return plan;
}

// Keyframes are PNG (bundles before 2026-11-30) or WebP; the WebP decoder (a browser) opens at the first WebP keyframe.
// opts.openDecoder is injectable for tests.
export async function writeCrops(bundle, analysis, dir, { openDecoder = openWebpDecoder } = {}) {
  const out = join(dir, 'crops');
  rmSync(out, { recursive: true, force: true });
  const plan = planCrops(bundle, analysis);
  if (plan.length) mkdirSync(out, { recursive: true });
  let decoder = null;
  const webp = async (file, bytes) => {
    try {
      decoder ??= await openDecoder();
    } catch (e) {
      throw new Error(`${file}: cannot decode WebP, the browser did not start (${e.message}); run: npx playwright install chromium`);
    }
    return decoder.decode(bytes);
  };
  const decode = async (file) => {
    const bytes = readFileSync(join(dir, file));
    switch (extname(file).toLowerCase()) {
      case '.png': return decodePng(bytes);
      case '.webp': return webp(file, bytes);
      default: throw new Error(`${file}: unknown keyframe format (expected .png or .webp)`);
    }
  };
  try {
    for (const c of plan) {
      const img = await decode(c.file);
      const cx = c.vx * c.dpr, cy = c.vy * c.dpr;
      const rect = cropRect(img.width, img.height, cx, cy, CROP_W * c.dpr, CROP_H * c.dpr);
      const crop = cropImage(img, rect);
      drawCrosshair(crop, Math.round(cx) - rect.x, Math.round(cy) - rect.y, Math.round(10 * c.dpr));
      writeFileSync(join(out, `${c.name}.png`), encodePng(crop));
    }
  } finally {
    await decoder?.close();
  }
  return plan.map((c) => c.name);
}
