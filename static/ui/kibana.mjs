// static/ui/kibana.mjs — the only place that builds links: Kibana Discover for one country,
// source, port, honeypot or sensor over the selected range. Values are validated before they
// enter the URL; anything else gives null and the UI shows no link.

import { normalizeFilter } from '../live-filter.mjs';

export const KIBANA_FIELDS = Object.freeze({
  country: 'geoip.country_code2', src: 'src_ip', port: 'dest_port', honeypot: 'type', sensor: 't-pot_hostname',
});

const RANGE = Object.freeze({ '24h': '24h', '1h': '1h', '1m': '1m' });
const NAME = /^[A-Za-z0-9._-]{1,64}$/;
const own = (table, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);

function portOf(v) {
  const n = typeof v === 'string' && /^[0-9]{1,5}$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

const VALID = {
  country: (v) => (typeof v === 'string' && /^[A-Z]{2}$/.test(v) ? v : null),
  src: (v) => (typeof v === 'string' ? normalizeFilter({ src: v })?.src ?? null : null),
  port: portOf,
  honeypot: (v) => (typeof v === 'string' && NAME.test(v) ? v : null),
  sensor: (v) => (typeof v === 'string' && NAME.test(v) ? v : null),
};

export function discoverUrl(kind, value, range) {
  if (!own(VALID, kind) || !own(RANGE, range)) return null;
  const v = VALID[kind](value);
  if (v === null) return null;
  const q = encodeURIComponent(`${KIBANA_FIELDS[kind]}:"${v}"`);
  return `/kibana/app/discover#/?_g=(time:(from:now-${RANGE[range]},to:now))`
    + `&_a=(dataSource:(dataViewId:'logstash-*',type:dataView),query:(language:kuery,query:'${q}'))`;
}
