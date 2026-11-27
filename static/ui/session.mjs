// static/ui/session.mjs — what this browser has seen live: one record per source IP (least
// recently seen evicted above maxIps) and per-country aggregates in the Pulse details' shape,
// for the popup's "N × in this session", the card of countries outside the Pulse details and
// the search. Every field comes from the network, so each one is validated. Pure, no DOM.

import { familyOf } from '../families.mjs';
import { normalizeFilter } from '../live-filter.mjs';
import { cap } from './format.mjs';

const ISO2 = /^[A-Za-z]{2}$/;
const TOP = 10;
// per-country list size; the smallest entry makes room, so the top 10 stay close to exact
const LIST_CAP = 100;

const textOf = (v, n = 64) => {
  const s = cap(v, n).trim();
  return s === '' ? null : s;
};
const portOf = (v) => {
  const n = typeof v === 'string' && /^[0-9]+$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
};
const ipOf = (v) => (typeof v === 'string' ? normalizeFilter({ src: v })?.src ?? null : null);
const isoOf = (v) => (typeof v === 'string' && ISO2.test(v) ? v.toUpperCase() : null);

function bump(map, key, make) {
  const entry = map.get(key);
  if (entry) {
    entry.count++;
    return;
  }
  if (map.size >= LIST_CAP) {
    let smallest = null;
    for (const [k, e] of map) if (smallest === null || e.count < map.get(smallest).count) smallest = k;
    map.delete(smallest);
  }
  map.set(key, { ...make(), count: 1 });
}

const top = (map) => [...map.values()].sort((a, b) => b.count - a.count).slice(0, TOP).map((e) => ({ ...e }));

export function createSession({ maxIps = 5000, now = Date.now } = {}) {
  const ips = new Map();
  const countries = new Map();

  function addCountry(iso, name, rec, ip) {
    let c = countries.get(iso);
    if (!c) {
      c = { name: null, count: 0, services: new Map(), sources: new Map(), honeypots: new Map() };
      countries.set(iso, c);
    }
    c.count++;
    if (name) c.name = name;
    if (rec.port !== null) bump(c.services, rec.port, () => ({ port: rec.port, protocol: rec.protocol, family: rec.family }));
    bump(c.sources, ip, () => ({ ip, rep: rec.rep }));
    if (rec.honeypot) bump(c.honeypots, rec.honeypot, () => ({ name: rec.honeypot }));
  }

  return {
    /** at: when it was seen (the cache's receive time); live events leave it out */
    add(traffic, at) {
      if (traffic === null || typeof traffic !== 'object') return;
      const ip = ipOf(traffic.src_ip);
      if (ip === null) return;
      const t = typeof at === 'number' && Number.isFinite(at) ? Math.min(at, now()) : now();
      const protocol = textOf(traffic.protocol, 32);
      const seen = {
        iso: isoOf(traffic.iso_code),
        country: textOf(traffic.country),
        rep: textOf(traffic.ip_rep),
        family: familyOf({ family: traffic.family, protocol }),
        protocol,
        port: portOf(traffic.dst_port),
        honeypot: textOf(traffic.honeypot),
        sensor: textOf(traffic.tpot_hostname),
      };
      const before = ips.get(ip);
      ips.delete(ip);
      ips.set(ip, { ...seen, count: (before?.count ?? 0) + 1, first: before?.first ?? t, last: t });
      if (ips.size > maxIps) ips.delete(ips.keys().next().value);
      if (seen.iso) addCountry(seen.iso, seen.country, seen, ip);
    },
    ip(ip) {
      const r = ips.get(ipOf(ip));
      if (!r) return null;
      const { count, first, last, iso, country, rep, family, protocol, port, honeypot, sensor } = r;
      return { count, first, last, iso, country, rep, family, protocol, port, honeypot, sensor };
    },
    country(iso) {
      const key = isoOf(iso);
      const c = key && countries.get(key);
      if (!c) return null;
      return { iso: key, name: c.name, count: c.count, services: top(c.services), sources: top(c.sources), honeypots: top(c.honeypots) };
    },
    ips() {
      return [...ips.keys()];
    },
    clear() {
      ips.clear();
      countries.clear();
    },
  };
}
