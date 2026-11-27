// static/ui/search.mjs — the drawer search: an IP, an ISO code or country name, a port or
// protocol, a honeypot or a sensor -> up to eight results. Pure; country names come from the
// Pulse first, then from regionName (the UI passes Intl.DisplayNames), which also names every
// other country: the Pulse lists all countries with attacks, so those had none.

import { normalizeFilter } from '../live-filter.mjs';
import { RANGE_META, sourceInfo } from './pulse-view.mjs';
import { cap, fmt } from './format.mjs';

const MAX = 8;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const ISO2 = /^[A-Za-z]{2}$/;
const DIGITS = /^[0-9]{1,5}$/;
const EXACT = 0;
const PREFIX = 1;
const SUBSTRING = 2;
const KIND_ORDER = ['country', 'port', 'honeypot', 'sensor'];
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const NOT_COUNTRIES = new Set(['EU', 'EZ', 'QO', 'UN', 'XA', 'XB', 'ZZ']);   // CLDR groups and pseudo-regions
const regionLists = new WeakMap();

const attacks = (count) => `${fmt(count ?? 0)} attacks`;

function ipShape(q) {
  const v4 = IPV4.exec(q);
  if (v4) return v4.slice(1).every((part) => Number(part) <= 255);
  return (q.match(/:/g)?.length ?? 0) >= 2 && normalizeFilter({ src: q }) !== null;
}

function nameOf(regionName, iso) {
  if (typeof regionName !== 'function') return null;
  try {
    const name = regionName(iso);
    return typeof name === 'string' && name !== '' && name !== iso ? cap(name, 64) : null;
  } catch {
    return null;
  }
}

function canonical(iso) {
  try {
    return Intl.getCanonicalLocales(`und-${iso}`)[0] === `und-${iso}`;
  } catch {
    return true;
  }
}

/** -> [[iso, name]] of every current two-letter code regionName names, built once per regionName */
function regions(regionName) {
  if (typeof regionName !== 'function') return [];
  let list = regionLists.get(regionName);
  if (!list) {
    list = [];
    for (const a of LETTERS) {
      for (const b of LETTERS) {
        const name = NOT_COUNTRIES.has(a + b) ? null : nameOf(regionName, a + b);
        if (name && canonical(a + b)) list.push([a + b, name]);   // DD, UK, SU, YU ... alias a current code
      }
    }
    regionLists.set(regionName, list);
  }
  return list;
}

function quality(label, q) {
  const l = label.toLowerCase();
  if (l.startsWith(q)) return PREFIX;
  return l.includes(q) ? SUBSTRING : null;
}

function sourceResult(ip, { pulse, session }) {
  const info = sourceInfo(pulse, ip);
  const seen = session?.ip?.(ip) ?? null;
  const lead = (country) => (country ? `${country} · ` : '');
  let note = 'not seen · open in Kibana';
  if (info) note = `${lead(info.country)}top source no. ${info.rank}`;
  else if (seen) note = `${lead(seen.country)}${fmt(seen.count)} × in this session`;
  return [{ kind: 'source', value: ip, label: ip, note }];
}

function portResult(port, pulse) {
  const row = pulse?.services?.find((s) => s.port === port);
  return row
    ? { kind: 'port', value: port, label: `${row.protocol ?? 'Port'} ${port}`, note: attacks(row.count) }
    : { kind: 'port', value: port, label: `Port ${port}`, note: 'not in the top services' };
}

export function search(query, { pulse = null, session = null, regionName = null } = {}) {
  if (typeof query !== 'string') return [];
  const raw = cap(query, 64).trim();
  if (raw === '') return [];
  if (ipShape(raw)) return sourceResult(normalizeFilter({ src: raw }).src, { pulse, session });

  if (DIGITS.test(raw)) {
    const port = Number(raw);
    if (port >= 1 && port <= 65535) return [portResult(port, pulse)];
  }

  const q = raw.toLowerCase();
  const found = [];
  const add = (rank, result) => {
    if (rank !== null && !found.some((f) => f.result.kind === result.kind && f.result.value === result.value)) {
      found.push({ rank, result });
    }
  };
  const countries = pulse?.countries ?? [];
  const countryResult = (iso, name, row) => ({
    kind: 'country', value: iso, label: name,
    note: row ? attacks(row.count) : `no attacks in the ${RANGE_META[pulse?.range ?? '24h'].name}`,
  });

  if (ISO2.test(raw)) {
    const iso = raw.toUpperCase();
    const row = countries.find((c) => c.iso === iso);
    const name = row?.name ?? nameOf(regionName, iso);
    if (name) add(EXACT - 1, countryResult(iso, name, row));
  }
  for (const c of countries) {
    const name = c.name ?? nameOf(regionName, c.iso);
    if (name) add(quality(name, q), countryResult(c.iso, name, c));
  }
  for (const [iso, name] of regions(regionName)) {
    const rank = quality(name, q);
    if (rank !== null) add(rank, countryResult(iso, name, countries.find((c) => c.iso === iso)));
  }
  for (const s of pulse?.services ?? []) {
    if (s.protocol) add(quality(s.protocol, q), portResult(s.port, pulse));
  }
  for (const t of pulse?.types ?? []) {
    add(quality(t.name, q), { kind: 'honeypot', value: t.name, label: t.name, note: attacks(t.count) });
  }
  for (const s of pulse?.sensors ?? []) {
    add(quality(s.name, q), { kind: 'sensor', value: s.name, label: s.name, note: attacks(s.count) });
  }

  return found
    .map((f, i) => ({ ...f, i }))
    .sort((a, b) => a.rank - b.rank
      || KIND_ORDER.indexOf(a.result.kind) - KIND_ORDER.indexOf(b.result.kind)
      || a.i - b.i)
    .slice(0, MAX)
    .map((f) => f.result);
}
