// Lookups of "the latest record at or before t", shared by crops and bin/at.
export function latestBefore(list, t, ok = () => true) {
  let found = null;
  for (const r of list) {
    if (r.t > t) break;
    if (ok(r)) found = r;
  }
  return found;
}

export const latestSample = (samples, t, page) => latestBefore(samples, t, (s) => page === undefined || s.page === page);
export const latestEnv = (events, t) => latestBefore(events, t, (e) => e.k === 'env');
export const latestKeyframe = (events, t, page) =>
  latestBefore(events, t, (e) => e.k === 'keyframe' && e.file !== '' && e.page === page);
