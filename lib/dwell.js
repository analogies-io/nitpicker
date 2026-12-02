// Dwell filter: the element under the cursor counts only after it stayed `minDwell` ms.
// Returns contiguous-per-page intervals { id, from, to, page }; id is null while the cursor is outside the page.
export function computeDwell({ samples, events, durationMs, minDwell }) {
  const navAt = new Map();
  for (const e of events) if (e.k === 'nav' && !navAt.has(e.page)) navAt.set(e.page, e.t);
  const pageEnd = (page) => navAt.get(page + 1) ?? durationMs;

  const visits = [];
  samples.forEach((smp, i) => {
    const id = smp.stack[0]?.id ?? null;
    const prev = visits.at(-1);
    if (prev && prev.page === smp.page && prev.id === id) return;
    visits.push({ id, page: smp.page, from: smp.t, to: 0 });
  });
  visits.forEach((v, i) => {
    const next = visits[i + 1];
    v.to = next && next.page === v.page ? next.from : Math.max(v.from, pageEnd(v.page));
  });

  const out = [];
  for (const v of visits) {
    const last = out.at(-1);
    const onPage = last && last.page === v.page;
    if (v.to - v.from >= minDwell) {
      if (onPage && last.id === v.id) last.to = v.to;
      else {
        if (onPage) last.to = v.from;
        out.push({ id: v.id, from: v.from, to: v.to, page: v.page });
      }
    } else if (onPage) last.to = v.to;
  }
  return out;
}
