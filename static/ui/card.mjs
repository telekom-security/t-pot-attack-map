// static/ui/card.mjs — the card in the Top panel's slot (spec 6.4). A country card is complete for
// the countries in the Pulse details and shows what this browser session saw for any other; a
// source card stands in for the attacker popup when the address has no dot on the map. The models
// are pure; mountCard draws them.

import { normalizeFilter } from '../live-filter.mjs';
import { RANGE_META, countryDetail } from './pulse-view.mjs';
import { discoverUrl } from './kibana.mjs';
import { areaPath, endPoint, linePath, sharedMax } from './charts.mjs';
import { cap, fmt, share } from './format.mjs';
import { h, icon, flagImg, clear, setVar } from './dom.mjs';
import { familyColor } from '../families.mjs';
import { repLabel, sourceActions } from './popup.mjs';

const ISO2 = /^[A-Z]{2}$/;
const ISO2_ANY = /^[A-Za-z]{2}$/;
const SERVICES_MAX = 6;
const SOURCES_MAX = 3;
const HONEYPOTS_MAX = 4;
const SPARK_H = 40;
const SPARK_W = 412;   // the card's inner width, until the SVG can be measured
const DOT_R = 2.5;

const text = (v, n = 64) => cap(v, n).trim() || null;
const ipOf = (v) => (typeof v === 'string' ? normalizeFilter({ src: v })?.src ?? null : null);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

let regions;
function regionName(iso) {
  try {
    regions ??= new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
    const name = regions.of(iso);
    return typeof name === 'string' && name !== 'Unknown Region' ? name : null;
  } catch {
    return null;
  }
}

const services = (list, total) => list.slice(0, SERVICES_MAX).map((s) => ({
  protocol: s.protocol ?? null, port: s.port, family: s.family, shareText: share(s.count, total),
}));
const sources = (list) => list.slice(0, SOURCES_MAX).map((s) => ({ ip: s.ip, rep: repLabel(s.rep), countText: fmt(s.count) }));
const honeypots = (list, total) => list.slice(0, HONEYPOTS_MAX).map((p) => ({ name: p.name, shareText: share(p.count, total) }));

/** iso; name: the click's; pulse: the selected range's; local: session.country(iso).
 *  -> the country card's model | null */
export function countryModel({ iso, name = null, pulse = null, local = null, range = '24h' } = {}) {
  if (typeof iso !== 'string' || !ISO2.test(iso)) return null;
  const r = own(RANGE_META, range) ? range : '24h';
  const m = RANGE_META[r];
  const row = pulse?.countries.find((c) => c.iso === iso) ?? null;
  const title = text(name) ?? row?.name ?? text(local?.name) ?? regionName(iso) ?? iso;
  const model = {
    kind: 'country', iso, name: title, range: r,
    lead: null, share: null, change: null, spark: null,
    services: [], sourcesTitle: `Top sources from ${title}`, sources: [], honeypots: [], moreHoneypots: 0,
    note: null, empty: null,
    only: `Only ${title} on the map`, kibana: discoverUrl('country', iso, r),
  };
  const lead = (count, what) => ({ value: fmt(count), text: what });

  const d = countryDetail(pulse, iso);
  if (d) {
    return {
      ...model,
      lead: lead(d.count, `attacks in the ${m.name}`),
      share: `${d.shareText} of all`,
      change: { text: d.change.text, sign: d.change.sign, vs: `vs previous ${m.short}` },
      spark: d.slots.length ? { slots: d.slots, previousSlots: d.previousSlots } : null,
      services: services(d.services, d.count),
      sources: sources(d.sources),
      honeypots: honeypots(d.honeypots, d.count),
      moreHoneypots: Math.max(0, d.honeypots.length - HONEYPOTS_MAX),
    };
  }

  const seen = Number.isInteger(local?.count) && local.count > 0 ? local : null;
  if (row?.count !== null && row?.count !== undefined) {
    model.lead = lead(row.count, `attacks in the ${m.name}`);
    model.share = `${share(row.count, pulse.total)} of all`;
  } else if (seen) {
    model.lead = lead(seen.count, 'attacks seen in this browser session');
  }
  if (seen) {
    model.services = services(seen.services ?? [], seen.count);
    model.sources = sources(seen.sources ?? []);
    model.honeypots = honeypots(seen.honeypots ?? [], seen.count);
    model.moreHoneypots = Math.max(0, (seen.honeypots?.length ?? 0) - HONEYPOTS_MAX);
    model.note = 'From this browser session only \u00B7 the full numbers are in Kibana';
  } else if (model.lead) {
    model.note = 'The breakdown is in Kibana';
  } else {
    model.empty = pulse ? `No attacks from ${title} in the ${m.name}` : 'Waiting for the first numbers';
  }
  return model;
}

/** ip; info24h: sourceInfo(24h Pulse, ip); seen: session.ip(ip). -> the source card's model | null */
export function sourceModel({ ip, info24h = null, seen = null, range = '24h' } = {}) {
  const addr = ipOf(ip);
  if (addr === null) return null;
  const isoRaw = info24h?.iso ?? seen?.iso;
  const iso = typeof isoRaw === 'string' && ISO2_ANY.test(isoRaw) ? isoRaw.toUpperCase() : null;
  const times = Number.isInteger(seen?.count) && seen.count > 0 ? seen.count : 1;
  return {
    kind: 'source',
    ip: addr,
    rep: repLabel(info24h?.rep ?? seen?.rep),
    iso,
    country: text(info24h?.country ?? seen?.country) ?? iso ?? 'Unknown',
    range: own(RANGE_META, range) ? range : '24h',
    day: info24h ? { value: `${fmt(info24h.count)} attacks`, rank: `\u00B7 top source no. ${fmt(info24h.rank)}` } : null,
    note: seen ? `Not on the map right now \u00B7 seen ${fmt(times)} \u00D7 in this session` : 'Not seen on the map in this session',
  };
}

const dotPath = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

/** root: #card (with #card-back, #card-close, #card-body and the static #card-spark).
 *  actions = { back(keyboard), close(keyboard), onlyCountry(iso), openSource(ip, opener),
 *  onlySource(ip), copy(ip) } -> { showCountry(model), showSource(model), hide() } */
export function mountCard(root, { actions = {} } = {}) {
  const body = root.querySelector('#card-body');
  const spark = root.querySelector('#card-spark');
  const paths = {
    before: spark.querySelector('.spark-before'),
    area: spark.querySelector('.spark-area'),
    line: spark.querySelector('.spark-now'),
    dot: spark.querySelector('.spark-end'),
  };
  let shown = null;   // the JSON of the model on screen

  root.querySelector('#card-back').addEventListener('click', (ev) => actions.back?.(ev.detail === 0));
  root.querySelector('#card-close').addEventListener('click', (ev) => actions.close?.(ev.detail === 0));

  function drawSpark(model) {
    const w = Math.round(spark.getBoundingClientRect().width) || SPARK_W;
    spark.setAttribute('viewBox', `0 0 ${w} ${SPARK_H}`);
    const opts = { max: sharedMax(model.slots, model.previousSlots), pad: 3 };
    paths.before.setAttribute('d', linePath(model.previousSlots, w, SPARK_H, opts));
    paths.area.setAttribute('d', areaPath(model.slots, w, SPARK_H, opts));
    paths.line.setAttribute('d', linePath(model.slots, w, SPARK_H, opts));
    const end = endPoint(model.slots, w, SPARK_H, opts);
    paths.dot.setAttribute('d', end ? dotPath(Math.min(end.x, w - DOT_R), end.y, DOT_R) : '');
  }

  // a re-render keeps the focus on the same action or source row
  function focusKey() {
    const el = document.activeElement;
    if (!el || !body.contains(el)) return null;
    return el.dataset.action ? `[data-action="${el.dataset.action}"]` : el.dataset.ip ? `[data-ip="${CSS.escape(el.dataset.ip)}"]` : null;
  }

  function show(model, build) {
    const json = JSON.stringify(model);
    root.hidden = false;
    if (json === shown) return;
    shown = json;
    const key = focusKey();
    root.appendChild(spark);   // out of the body before it is cleared
    spark.setAttribute('hidden', '');   // an SVGElement has no .hidden property
    clear(body);
    body.append(...build(model));
    root.setAttribute('aria-label', model.kind === 'country' ? model.name : `Attacker ${model.ip}`);
    if (key) body.querySelector(key)?.focus();
  }

  function sec(title, ...content) {
    return h('div', { className: 'card-sec' }, h('h3', { text: title }), content);
  }

  function countryNodes(m) {
    const out = [h('div', { className: 'panel-head' },
      h('span', { className: 'card-title', attrs: { id: 'card-title' } }, flagImg(m.iso), h('span', { text: m.name })))];
    if (m.lead) {
      out.push(h('p', { className: 'card-sub' }, h('strong', { className: 'num', text: m.lead.value }), h('span', { text: m.lead.text })));
    }
    if (m.share) {
      out.push(h('p', { className: 'card-sub' },
        h('span', { className: 'num', text: m.share }),
        m.change ? [h('span', { text: '\u00B7' }),
          h('span', { className: `num trend-${m.change.sign}`, text: m.change.text }),
          h('span', { text: m.change.vs })] : null));
    }
    if (m.spark) {
      const box = h('div', { className: 'card-spark' });
      box.appendChild(spark);
      spark.removeAttribute('hidden');
      out.push(box);
      queueMicrotask(() => drawSpark(m.spark));
    }
    if (m.empty) out.push(h('p', { className: 'card-empty', text: m.empty }));
    if (m.services.length) {
      out.push(sec('Services', h('div', { className: 'svc-line' }, m.services.map((s) => {
        const pill = h('span', { className: 'proto' }, s.protocol ?? 'Port', ' ', h('span', { className: 'port', text: s.port }),
          ' ', h('span', { className: 'pct', text: s.shareText }));
        setVar(pill, '--fam', familyColor(s.family));
        return pill;
      }))));
    }
    if (m.sources.length) {
      out.push(sec(m.sourcesTitle, h('div', { className: 'src-rows' }, m.sources.map((s) => {
        const row = h('button', {
          className: 'src-row',
          attrs: { type: 'button', 'data-ip': s.ip, title: `Show ${s.ip}` },
          on: { click: (ev) => actions.openSource?.(s.ip, ev.detail === 0 ? row : null) },
        }, h('span', { className: 'ip', text: s.ip }),
        h('span', {}, s.rep ? h('span', { className: 'rep', text: s.rep }) : null),
        h('span', { className: 'count num', text: s.countText }));
        return row;
      }))));
    }
    if (m.honeypots.length) {
      out.push(sec('Honeypots hit', h('p', { className: 'hp-line' },
        m.honeypots.map((p) => h('span', { className: 'hp' }, p.name, ' ', h('span', { className: 'num', text: p.shareText }))),
        m.moreHoneypots ? h('span', { className: 'more', text: `+ ${fmt(m.moreHoneypots)} more` }) : null)));
    }
    if (m.note) out.push(h('p', { className: 'note', text: m.note }));
    out.push(h('div', { className: 'card-actions' },
      h('button', {
        className: 'mini-button primary',
        attrs: { type: 'button', 'data-action': 'only', title: `Show only the attacks from ${m.name}` },
        on: { click: () => actions.onlyCountry?.(m.iso) },
      }, icon('filter'), m.only),
      m.kibana ? h('a', {
        className: 'mini-button',
        attrs: { href: m.kibana, target: '_blank', rel: 'noopener noreferrer', 'data-action': 'kibana', title: `Open the events from ${m.name} in Kibana` },
      }, icon('ext'), 'Discover in Kibana') : null));
    return out;
  }

  function sourceNodes(m) {
    const day = m.day
      ? h('dd', {}, h('span', { className: 'num', text: m.day.value }), h('span', { className: 'mist', text: m.day.rank }))
      : h('dd', {}, (() => {
        const url = discoverUrl('src', m.ip, '24h');
        return url
          ? h('a', { className: 'link', attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' }, text: 'Look it up in Kibana' })
          : h('span', { className: 'mist', text: 'Not among the top sources' });
      })());
    return [h('div', { className: 'source-card' },
      h('div', { className: 'panel-head' },
        h('span', { className: 'ip-big', attrs: { id: 'card-title' }, text: m.ip }),
        m.rep ? h('span', { className: 'rep', text: m.rep }) : null),
      h('dl', { className: 'kv' },
        h('dt', { text: 'From' }), h('dd', {}, flagImg(m.iso), h('span', { text: m.country })),
        h('dt', { text: '24 hours' }), day),
      h('p', { className: 'note', text: m.note }),
      h('div', { className: 'card-actions' },
        sourceActions(m.ip, m.range, { only: (ip) => actions.onlySource?.(ip), copy: (ip) => actions.copy?.(ip) })))];
  }

  return {
    showCountry(model) {
      if (model) show(model, countryNodes);
    },
    showSource(model) {
      if (model) show(model, sourceNodes);
    },
    hide() {
      root.hidden = true;
      shown = null;
    },
  };
}
