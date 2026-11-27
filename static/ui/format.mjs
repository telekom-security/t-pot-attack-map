// static/ui/format.mjs — numbers, shares, change, "ago", date and clock, flags and capped
// text, in the formats of the T-Pot landing page (view.js, app.js). Pure, no DOM.

const DASH = '\u2013';
const ISO2 = /^[A-Z]{2}$/;
// C0, DEL and C1 control characters
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/g;

const finite = (n) => typeof n === 'number' && Number.isFinite(n);
const count = (n) => finite(n) && n >= 0;
const validDate = (d) => d instanceof Date && Number.isFinite(d.getTime());
const pad = (n) => String(n).padStart(2, '0');

export function fmt(n) {
  return finite(n) ? n.toLocaleString('en-US') : DASH;
}

export function share(part, total) {
  if (!count(part) || !count(total) || total === 0) return DASH;
  const pct = (part / total) * 100;
  if (part > 0 && pct < 0.1) return '<0.1 %';
  return `${pct.toFixed(1)} %`;
}

/** The change against the previous period, as the landing page's trend fact. */
export function change(now, before) {
  if (!count(now) || !count(before)) return { text: DASH, sign: 'level' };
  if (before === 0) return now > 0 ? { text: 'new', sign: 'up' } : { text: DASH, sign: 'level' };
  const pct = Math.round(((now - before) / before) * 100);
  if (pct > 0) return { text: `+${pct} %`, sign: 'up' };
  if (pct < 0) return { text: `\u2212${-pct} %`, sign: 'down' };
  return { text: '\u00B10 %', sign: 'level' };
}

export function ago(ms) {
  if (!finite(ms)) return DASH;
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export function dateLine(d) {
  if (!validDate(d)) return DASH;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

export function clock(d) {
  return validDate(d) ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : DASH;
}

export function timeOfDay(d) {
  return validDate(d) ? `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : DASH;
}

const EVENT_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;

/** When an attack happened: the server's event_time ('YYYY-MM-DD HH:MM:SS', UTC), else the
 *  cache's receive time, else fallbackMs. Always a valid Date. */
export function eventDate(traffic, fallbackMs = Date.now()) {
  const m = typeof traffic?.event_time === 'string' ? EVENT_TIME.exec(traffic.event_time) : null;
  if (m) {
    const [y, mo, d, hh, mm, ss] = m.slice(1).map(Number);
    const t = Date.UTC(y, mo - 1, d, hh, mm, ss);
    const back = new Date(t);
    if (back.getUTCMonth() === mo - 1 && back.getUTCDate() === d && back.getUTCHours() === hh
      && back.getUTCMinutes() === mm && back.getUTCSeconds() === ss) return back;
  }
  if (finite(traffic?.timestamp)) return new Date(traffic.timestamp);
  return new Date(finite(fallbackMs) ? fallbackMs : Date.now());
}

export function flagSrc(iso) {
  return `static/flags/${typeof iso === 'string' && ISO2.test(iso) ? iso : 'XX'}.svg`;
}

/** Any value -> display text: control characters removed, at most n characters (code points). */
export function cap(s, n = 128) {
  if (s === null || s === undefined || typeof s === 'object' || typeof s === 'function' || typeof s === 'symbol') return '';
  const limit = Number.isInteger(n) && n >= 0 ? n : 128;
  return Array.from(String(s).replace(CONTROL, '')).slice(0, limit).join('');
}
