// static/ui/pulse-view.mjs — the Pulse (spec §7.1) as the UI sees it: sanitised on arrival,
// kept per range, aged, and turned into the band, the Top rows, the family chips and the
// country and source cards. Pure, no DOM. Wire field names stay snake_case.

import { FAMILY_IDS, familyLabel, familyOf, isFamily } from '../families.mjs';
import { normalizeFilter } from '../live-filter.mjs';
import { RANGES } from './state.mjs';
import { ago, cap, change, fmt, share as shareText } from './format.mjs';

const meta = (m) => Object.freeze(m);
export const RANGE_META = Object.freeze({
  '24h': meta({ name: 'last 24 hours', title: 'Attacks in the last 24 hours', short: '24 h', before: '24 h before', every: 15, listsEvery: 60, slotSec: 1800, points: 48 }),
  '1h': meta({ name: 'last hour', title: 'Attacks in the last hour', short: '1 h', before: '1 h before', every: 10, listsEvery: 30, slotSec: 60, points: 60 }),
  '1m': meta({ name: 'last minute', title: 'Attacks in the last minute', short: '1 min', before: '1 min before', every: 4, listsEvery: 10, slotSec: 2, points: 30 }),
});

const ISO2 = /^[A-Z]{2}$/;
const LIST_MAX = 500;
const SLOTS_MAX = 1000;
const DETAILS_MAX = 50;
const BASE_TABS = Object.freeze(['countries', 'sources', 'services', 'honeypots']);

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const countOf = (v) => (finite(v) && v >= 0 ? Math.floor(v) : null);
const slotsOf = (v) => (Array.isArray(v) ? v.slice(0, SLOTS_MAX).map(countOf) : []);
const isoOf = (v) => (typeof v === 'string' && ISO2.test(v) ? v : null);
const ipOf = (v) => (typeof v === 'string' ? normalizeFilter({ src: v })?.src ?? null : null);
const portOf = (v) => (Number.isInteger(v) && v >= 1 && v <= 65535 ? v : null);
const within = (v, limit) => (finite(v) && Math.abs(v) <= limit ? v : null);

function textOf(v, n = 64) {
  const s = cap(v, n).trim();
  return s === '' ? null : s;
}

function timeOf(v) {
  if (finite(v)) return v;
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

/** Array of untrusted entries -> the entries fn accepts (fn returns null to drop one). */
function listOf(v, fn) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const item of v.slice(0, LIST_MAX)) {
    const row = record(item) ? fn(item) : null;
    if (row) out.push(row);
  }
  return out;
}

const service = (s) => {
  const port = portOf(s.port);
  if (port === null) return null;
  const protocol = textOf(s.protocol, 32);
  return { port, protocol, family: familyOf({ family: s.family, protocol }), count: countOf(s.count) };
};

const named = (h) => {
  const name = textOf(h.name);
  return name === null ? null : { name, count: countOf(h.count) };
};

function sensor(s) {
  const name = textOf(s.name);
  if (name === null) return null;
  const lat = within(s.lat, 90);
  const lon = within(s.lon, 180);
  const placed = lat !== null && lon !== null;
  return { name, count: countOf(s.count), latest: timeOf(s.latest), lat: placed ? lat : null, lon: placed ? lon : null };
}

function details(raw) {
  const out = {};
  if (!record(raw)) return out;
  for (const iso of Object.keys(raw).filter((k) => ISO2.test(k)).slice(0, DETAILS_MAX)) {
    const d = raw[iso];
    if (!record(d)) continue;
    out[iso] = {
      previous: countOf(d.previous),
      slots: slotsOf(d.slots),
      previous_slots: slotsOf(d.previous_slots),
      sources: listOf(d.sources, (s) => {
        const ip = ipOf(s.ip);
        return ip === null ? null : { ip, rep: textOf(s.rep), count: countOf(s.count) };
      }),
      services: listOf(d.services, service),
      honeypots: listOf(d.honeypots, named),
    };
  }
  return out;
}

/** Untrusted message -> a clean Pulse, or null when it is not a Pulse of a known range. */
export function sanitizePulse(msg) {
  if (!record(msg) || msg.type !== 'Pulse' || !RANGES.includes(msg.range)) return null;
  const m = RANGE_META[msg.range];
  const positive = (v, fallback) => (finite(v) && v > 0 ? v : fallback);
  return {
    type: 'Pulse',
    range: msg.range,
    at: timeOf(msg.at),
    lists_at: timeOf(msg.lists_at),
    every: positive(msg.every, m.every),
    slot: positive(msg.slot, m.slotSec),
    total: countOf(msg.total),
    previous: countOf(msg.previous),
    slots: slotsOf(msg.slots),
    previous_slots: slotsOf(msg.previous_slots),
    sources: countOf(msg.sources),
    honeypots: countOf(msg.honeypots),
    honeypots_known: countOf(msg.honeypots_known),
    latest: timeOf(msg.latest),
    types: listOf(msg.types, (t) => {
      const h = named(t);
      return h && { ...h, slots: slotsOf(t.slots) };
    }),
    top_sources: listOf(msg.top_sources, (s) => {
      const ip = ipOf(s.ip);
      return ip === null ? null
        : { ip, country: textOf(s.country), iso: isoOf(s.iso), rep: textOf(s.rep), count: countOf(s.count) };
    }),
    countries: listOf(msg.countries, (c) => {
      const iso = isoOf(c.iso);
      return iso === null ? null : { iso, name: textOf(c.name), count: countOf(c.count) };
    }),
    services: listOf(msg.services, service),
    families: listOf(msg.families, (f) => (isFamily(f.id) ? { id: f.id, count: countOf(f.count) } : null)),
    sensors: listOf(msg.sensors, sensor),
    details: details(msg.details),
    demo: msg.demo === true,
  };
}

/** The latest Pulse per range; the last one received wins. */
export function createPulseStore() {
  const entries = new Map();
  return {
    put(msg, receivedAt) {
      const pulse = sanitizePulse(msg);
      if (!pulse) return false;
      entries.set(pulse.range, Object.freeze({ pulse, receivedAt: finite(receivedAt) ? receivedAt : Date.now() }));
      return true;
    },
    get(range) {
      return entries.get(range) ?? null;
    },
    clear() {
      entries.clear();
    },
  };
}

export function isStale(entry, now) {
  if (!entry?.pulse) return true;
  return now - entry.receivedAt > 3 * entry.pulse.every * 1000;
}

const ratio = (part, total) => (finite(part) && finite(total) && total > 0 ? part / total : 0);

export function bandModel(entry, now) {
  if (!entry?.pulse) return null;
  const p = entry.pulse;
  const m = RANGE_META[p.range];
  return {
    title: m.title,
    value: p.total,
    total: fmt(p.total),
    change: {
      ...change(p.total, p.previous),
      title: `${fmt(p.total)} in the ${m.name} · ${fmt(p.previous)} in the ${m.before}`,
    },
    latest: p.latest === null ? fmt(null) : ago(now - p.latest),
    sources: fmt(p.sources),
    honeypots: fmt(p.honeypots),
    honeypotsKnown: fmt(p.honeypots_known),
    empty: p.total === 0,
    emptyText: `No attacks in the ${m.name}`,
    stale: isStale(entry, now),
    demo: p.demo,
    every: p.every,
    slots: p.slots,
    previousSlots: p.previous_slots,
  };
}

export function tabsFor(pulse) {
  return (pulse?.sensors?.length ?? 0) > 1 ? [...BASE_TABS, 'sensors'] : [...BASE_TABS];
}

const serviceLabel = (s) => `${s.protocol ?? 'Port'} ${s.port}`;
const withShare = (row, total) => ({ ...row, share: ratio(row.count, total), shareText: shareText(row.count, total) });

const ROWS = {
  countries: (p) => p.countries.map((c) => ({ key: c.iso, iso: c.iso, label: c.name ?? c.iso, count: c.count })),
  sources: (p) => p.top_sources.map((s) => ({
    key: s.ip, ip: s.ip, iso: s.iso, label: s.ip, note: s.country, rep: s.rep, count: s.count,
  })),
  services: (p) => p.services.map((s) => ({
    key: s.port, port: s.port, protocol: s.protocol, family: s.family, label: serviceLabel(s), count: s.count,
  })),
  honeypots: (p) => p.types.map((t) => ({ key: t.name, label: t.name, count: t.count, slots: t.slots })),
  sensors: (p) => p.sensors.map((s) => ({
    key: s.name, label: s.name, count: s.count, lat: s.lat, lon: s.lon, latest: s.latest,
  })),
};

export function topRows(pulse, tab, limit = 10) {
  if (!pulse || !Object.prototype.hasOwnProperty.call(ROWS, tab)) return [];
  const n = Number.isInteger(limit) && limit > 0 ? limit : 10;
  return ROWS[tab](pulse).slice(0, n).map((row) => withShare(row, pulse.total));
}

/** The seven family chips; shares are of the families' own sum, so they add up. */
export function familyShares(pulse) {
  const counts = new Map();
  for (const f of pulse?.families ?? []) {
    if (!counts.has(f.id)) counts.set(f.id, f.count ?? 0);
  }
  const sum = [...counts.values()].reduce((a, b) => a + b, 0);
  return FAMILY_IDS.map((id) => {
    const count = counts.get(id) ?? 0;
    return { id, label: familyLabel(id), count, share: ratio(count, sum), shareText: shareText(count, sum) };
  });
}

export function countryDetail(pulse, iso) {
  if (!pulse || typeof iso !== 'string' || !ISO2.test(iso)
    || !Object.prototype.hasOwnProperty.call(pulse.details, iso)) return null;
  const d = pulse.details[iso];
  const c = pulse.countries.find((row) => row.iso === iso);
  const count = c?.count ?? d.slots.reduce((a, b) => a + (b ?? 0), 0);
  return {
    iso,
    name: c?.name ?? iso,
    count,
    share: ratio(count, pulse.total),
    shareText: shareText(count, pulse.total),
    previous: d.previous,
    change: change(count, d.previous),
    slots: d.slots,
    previousSlots: d.previous_slots,
    services: d.services.map((s) => withShare({ ...s, label: serviceLabel(s) }, count)),
    sources: d.sources.map((s) => ({ ...s })),
    honeypots: d.honeypots.map((h) => withShare({ ...h }, count)),
  };
}

export function sourceInfo(pulse, ip) {
  const wanted = ipOf(ip);
  if (!pulse || wanted === null) return null;
  const i = pulse.top_sources.findIndex((s) => s.ip === wanted);
  if (i < 0) return null;
  const s = pulse.top_sources[i];
  return { rank: i + 1, count: s.count, iso: s.iso, country: s.country, rep: s.rep };
}
