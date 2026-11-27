// static/ui/rate.mjs — the live rate: events per minute over a sliding window. In the first
// window after creation or clear() it extrapolates once 10 s have passed, so the number is
// meaningful early instead of climbing for a minute.

const EXTRAPOLATE_AFTER_MS = 10000;
const COMPACT_AT = 1024;

export function createRate({ windowMs = 60000, now = Date.now } = {}) {
  let times = [];
  let head = 0;
  let start = now();

  function prune(t) {
    const cut = t - windowMs;
    while (head < times.length && times[head] <= cut) head++;
    if (head >= COMPACT_AT && head * 2 >= times.length) {
      times = times.slice(head);
      head = 0;
    }
  }

  return {
    add(t = now()) {
      if (typeof t !== 'number' || !Number.isFinite(t)) return;
      times.push(t);
      prune(t);
    },
    perMinute(t = now()) {
      prune(t);
      const n = times.length - head;
      const elapsed = t - start;
      if (elapsed < windowMs) {
        return elapsed >= EXTRAPOLATE_AFTER_MS ? Math.round((n * 60000) / elapsed) : n;
      }
      return Math.round((n * 60000) / windowMs);
    },
    clear() {
      times = [];
      head = 0;
      start = now();
    },
  };
}
