// The bundle id: <YYYY-MM-DD-HHMMSS>-<slug>, also the name of the zip and of its single top-level folder.
const pad = (n) => String(n).padStart(2, '0');
export const SLUG_MAX = 40;

export function slugOf(url) {
  let text = url;
  try {
    const u = new URL(url);
    text = `${u.host}${u.pathname}`;
  } catch { /* not a URL: slug from the text */ }
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, SLUG_MAX).replace(/-+$/, '');
  return slug || 'page';
}

export function bundleName(startedAtMs, startUrl) {
  const d = new Date(startedAtMs);
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `${stamp}-${slugOf(startUrl)}`;
}
