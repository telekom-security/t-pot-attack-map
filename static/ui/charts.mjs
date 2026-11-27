// static/ui/charts.mjs — SVG path geometry for the band curve and the sparklines, and the
// band's time axis. Pure, no DOM: strings and numbers that the views put into SVG attributes.

import { RANGE_META } from './pulse-view.mjs';
import { clock, timeOfDay } from './format.mjs';

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const value = (v) => (finite(v) && v > 0 ? v : 0);
const one = (n) => String(Math.round(n * 10) / 10 + 0);

export function sharedMax(a, b) {
  let max = 1;
  for (const series of [a, b]) {
    if (!Array.isArray(series)) continue;
    for (const v of series) if (finite(v) && v > max) max = v;
  }
  return max;
}

function points(values, w, h, { max, pad = 2 } = {}) {
  if (!Array.isArray(values) || values.length === 0) return [];
  const top = finite(max) && max > 0 ? max : sharedMax(values, []);
  const inner = h - 2 * pad;
  const last = values.length - 1;
  return values.map((v, i) => ({
    x: last === 0 ? w : (i / last) * w,
    y: pad + inner * (1 - Math.min(1, value(v) / top)),
  }));
}

export function linePath(values, w, h, opts) {
  return points(values, w, h, opts).map((p, i) => `${i ? 'L' : 'M'}${one(p.x)} ${one(p.y)}`).join('');
}

export function areaPath(values, w, h, opts) {
  const pts = points(values, w, h, opts);
  if (!pts.length) return '';
  return `${linePath(values, w, h, opts)}L${one(pts.at(-1).x)} ${one(h)}L${one(pts[0].x)} ${one(h)}Z`;
}

export function endPoint(values, w, h, opts) {
  const p = points(values, w, h, opts).at(-1);
  return p ? { x: Number(one(p.x)), y: Number(one(p.y)) } : null;
}

/** a filled circle as a path: the CSP-safe end dot of a sparkline */
export const dotPath = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

// Round local times: [floor to the step, step back, label]
const STEPS = {
  '24h': [(d) => { d.setMinutes(0, 0, 0); d.setHours(d.getHours() - (d.getHours() % 6)); }, (d) => d.setHours(d.getHours() - 6), clock],
  '1h': [(d) => { d.setSeconds(0, 0); d.setMinutes(d.getMinutes() - (d.getMinutes() % 15)); }, (d) => d.setMinutes(d.getMinutes() - 15), clock],
  '1m': [(d) => { d.setMilliseconds(0); d.setSeconds(d.getSeconds() - (d.getSeconds() % 15)); }, (d) => d.setSeconds(d.getSeconds() - 15), timeOfDay],
};
// keep labels off the edges and clear of "now"
const MIN_X = 0.04;
const MAX_X = 0.92;

/** Ticks on round local times; x = 1 is atMs (the last of count points), x = 0 the first point. */
export function axisTicks(range, atMs, count) {
  if (!Object.prototype.hasOwnProperty.call(STEPS, range) || !finite(atMs)) return [];
  const m = RANGE_META[range];
  const n = Number.isInteger(count) && count >= 2 ? count : m.points;
  const span = (n - 1) * m.slotSec * 1000;
  const [floor, back, label] = STEPS[range];
  const ticks = [];
  const d = new Date(atMs);
  floor(d);
  for (let guard = 0; guard < 64; guard++, back(d)) {
    const x = Math.round((1 - (atMs - d.getTime()) / span) * 1000) / 1000;
    if (x < MIN_X) break;
    if (x <= MAX_X) ticks.unshift({ x, label: label(d) });
  }
  ticks.push({ x: 1, label: 'now' });
  return ticks;
}
