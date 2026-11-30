// static/ui/popup.mjs — the attacker popup at a source dot (spec 6.10): IP and reputation, where
// it comes from, what it attacks, when it was last seen and its rank in the 24h Pulse, with the
// actions "Only this source", "Kibana" and "Copy IP". The source card (Task 7) reuses the actions.

import { normalizeFilter } from '../live-filter.mjs';
import { discoverUrl } from './kibana.mjs';
import { cap, fmt, timeOfDay } from './format.mjs';
import { h, icon, flagImg, protoPill } from './dom.mjs';

const ISO2 = /^[A-Za-z]{2}$/;
const text = (v, n = 64) => cap(v, n).trim();
const ipOf = (v) => (typeof v === 'string' ? normalizeFilter({ src: v })?.src ?? null : null);

/** "Known Attacker" -> "known attacker"; unknown or empty -> null */
export function repLabel(rep) {
  const s = text(rep, 40).toLowerCase();
  return s === '' || s === 'reputation unknown' || s === 'unknown' ? null : s;
}

/** A snapshot at click time. Only the most recent 50 attacks per location are retained. */
export function sensorPopup({ name, country, iso, address, total, last, recent }, { only, close }) {
  const title = text(name) || 'T-Pot';
  const protocols = new Map();
  const ips = new Set();
  for (const hit of recent) {
    const protocol = text(hit.protocol, 32) || 'Other';
    protocols.set(protocol, (protocols.get(protocol) ?? 0) + 1);
    if (hit.src_ip) ips.add(hit.src_ip);
  }
  const top = [...protocols].sort((a, b) => b[1] - a[1]).slice(0, 3)
    .map(([protocol, n]) => `${protocol} (${fmt(n)})`).join(', ');
  const row = (label, ...value) => [h('dt', { text: label }), h('dd', {}, value)];
  return h('div', { className: 'panel popup', attrs: { role: 'dialog', 'aria-label': `Sensor ${title}` } },
    h('div', { className: 'panel-head' }, h('h2', { text: title }),
      h('button', { className: 'mini-button', attrs: { type: 'button', 'aria-label': 'Close' }, on: { click: close } }, icon('close'))),
    h('dl', { className: 'kv' },
      row('Location', flagImg(text(iso, 2).toUpperCase()), text(country) || 'Unknown'),
      row('Address', text(address) || 'Unknown'),
      row('Attacks', `${fmt(total)} at this location this session`),
      row('Last seen', timeOfDay(new Date(last))),
      row('Recent', `${fmt(ips.size)} unique sources in the last ${fmt(recent.length)} events`),
      row('Top protocols', top || 'None')),
    h('div', { className: 'card-actions' },
      h('button', { className: 'mini-button primary', attrs: { type: 'button' }, on: { click: only } }, icon('filter'), 'Only this sensor')));
}

/** The three actions of a source. actions = { only(ip), copy(ip) } -> [button | a] */
export function sourceActions(ip, range, actions = {}) {
  const out = [h('button', {
    className: 'mini-button primary',
    attrs: { type: 'button', 'data-action': 'only', title: 'Show only the attacks from this address' },
    on: { click: () => actions.only?.(ip) },
  }, icon('filter'), 'Only this source')];
  const url = discoverUrl('src', ip, range);
  if (url) {
    out.push(h('a', {
      className: 'mini-button',
      attrs: { href: url, target: '_blank', rel: 'noopener noreferrer', 'data-action': 'kibana', title: 'Open the events of this address in Kibana' },
    }, icon('ext'), 'Kibana'));
  }
  out.push(h('button', {
    className: 'mini-button',
    attrs: { type: 'button', 'data-action': 'copy', title: 'Copy the address' },
    on: { click: () => actions.copy?.(ip) },
  }, icon('copy'), 'Copy IP'));
  return out;
}

/** ip: the source; seen: session.ip(ip) | null; info24h: sourceInfo(24h Pulse, ip) | null;
 *  range: the selected range for the Kibana link; onClose: a Close button for where no click
 *  beside the popup closes it (the phone's sheet). -> div.panel.popup | null */
export function attackerPopup({ ip, seen = null, info24h = null, range = '24h', actions = {}, onClose = null }) {
  const addr = ipOf(ip);
  if (addr === null) return null;
  const rep = repLabel(seen?.rep ?? info24h?.rep);
  const isoRaw = seen?.iso ?? info24h?.iso;
  const iso = typeof isoRaw === 'string' && ISO2.test(isoRaw) ? isoRaw.toUpperCase() : null;
  const country = text(seen?.country ?? info24h?.country) || iso || 'Unknown';

  const rows = [h('dt', { text: 'From' }), h('dd', {}, flagImg(iso), h('span', { text: country }))];
  if (seen) {
    const honeypot = text(seen.honeypot);
    const sensor = text(seen.sensor);
    rows.push(h('dt', { text: 'Attack' }), h('dd', {},
      protoPill(seen.protocol, seen.port, seen.family),
      honeypot || sensor ? '\u2192' : null,
      honeypot ? h('strong', { text: honeypot }) : null,
      sensor ? h('span', { className: 'mist', text: sensor }) : null));
    const times = Number.isInteger(seen.count) && seen.count > 0 ? seen.count : 1;
    rows.push(h('dt', { text: 'Last seen' }), h('dd', {},
      h('span', { className: 'num', text: timeOfDay(new Date(seen.last)) }),
      h('span', { className: 'mist', text: `\u00B7 ${fmt(times)} \u00D7 in this session` })));
  }
  rows.push(h('dt', { text: '24 hours' }));
  if (info24h) {
    rows.push(h('dd', {},
      h('span', { className: 'num', text: `${fmt(info24h.count)} attacks` }),
      h('span', { className: 'mist', text: `\u00B7 top source no. ${fmt(info24h.rank)}` })));
  } else {
    const url = discoverUrl('src', addr, '24h');
    rows.push(h('dd', {}, url
      ? h('a', { className: 'link', attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' }, text: 'Look it up in Kibana' })
      : h('span', { className: 'mist', text: 'Not among the top sources' })));
  }

  return h('div', { className: 'panel popup', attrs: { role: 'dialog', 'aria-label': `Attacker ${addr}`, 'data-ip': addr } },
    h('div', { className: 'panel-head' },
      h('span', { className: 'ip-big', text: addr }),
      rep ? h('span', { className: 'rep', text: rep }) : null,
      typeof onClose === 'function'
        ? h('button', { className: 'mini-button', attrs: { type: 'button', title: 'Close (Esc)', 'aria-label': 'Close' }, on: { click: () => onClose() } }, icon('close'))
        : null),
    h('dl', { className: 'kv' }, rows),
    h('div', { className: 'card-actions' }, sourceActions(addr, range, actions)));
}
