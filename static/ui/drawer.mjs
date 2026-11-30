// static/ui/drawer.mjs — the analysis drawer (spec 6.6): the search, the family chips and the
// selected range's Pulse in full — attacks per honeypot over time, the top sources, countries and
// services. drawerModel is pure; mountDrawer draws it and runs the search as a combobox.

import { RANGE_META, familyShares, topRows } from './pulse-view.mjs';
import { discoverUrl } from './kibana.mjs';
import { areaPath, dotPath, endPoint, linePath } from './charts.mjs';
import { cap, fmt } from './format.mjs';
import { h, icon, flagImg, protoPill, clear, setVar } from './dom.mjs';
import { repLabel } from './popup.mjs';
import { FAMILIES } from '../families.mjs';
import { WIDGET_NAMES } from './widget-layout.mjs';

const SOURCES_MAX = 12;
const COLUMN_MAX = 10;
const SPARK_H = 30;
const SPARK_W = 250;   // the column's width in a 700 px drawer, until the SVG can be measured
const DOT_R = 2.4;
const KIND_ICON = Object.freeze({ country: null, source: 'target', port: 'filter', honeypot: 'hex', sensor: 'pin' });

const peakOf = (slots) => slots.reduce((max, v) => (v !== null && v > max ? v : max), 0);
const metaOf = (range) => RANGE_META[range] ?? RANGE_META['24h'];
const HALF_HOUR_MS = 30 * 60 * 1000;

function utcHours(pulse) {
  if (!pulse || !Number.isFinite(pulse.at) || pulse.slots.length < 48) return [];
  const slots = pulse.slots.slice(-48);
  const end = Math.floor(pulse.at / HALF_HOUR_MS) * HALF_HOUR_MS;
  const counts = Array(24).fill(0);
  slots.forEach((value, index) => {
    const time = end - (slots.length - 1 - index) * HALF_HOUR_MS;
    counts[new Date(time).getUTCHours()] += value ?? 0;
  });
  return counts.map((count, hour) => ({ hour, count, label: `${String(hour).padStart(2, '0')}:00 UTC` }));
}

/** seconds -> "30 min", "1 h", "2 s" */
export function slotText(sec) {
  if (sec >= 3600 && sec % 3600 === 0) return `${sec / 3600} h`;
  if (sec >= 60 && sec % 60 === 0) return `${sec / 60} min`;
  return `${sec} s`;
}

function honeypotsTitle(pulse) {
  const hit = pulse?.honeypots ?? null;
  if (hit === null) return WIDGET_NAMES.honeypots;
  const known = pulse.honeypots_known;
  return `${WIDGET_NAMES.honeypots} \u00B7 ${fmt(hit)}${known === null ? '' : ` of ${fmt(known)}`} hit`;
}

/** pulse: the selected range's (sanitised) | null -> what the drawer shows */
export function drawerModel(pulse, range = '24h', dailyPulse = pulse) {
  const m = metaOf(range);
  return {
    range: RANGE_META[range] ? range : '24h',
    name: m.name,
    ready: pulse !== null && pulse !== undefined,
    honeypotsTitle: honeypotsTitle(pulse),
    peakHead: `peak / ${slotText(pulse?.slot ?? m.slotSec)}`,
    honeypots: (pulse?.types ?? []).map((t) => ({
      name: t.name, slots: t.slots, peakText: fmt(peakOf(t.slots)), countText: fmt(t.count),
      kibana: discoverUrl('honeypot', t.name, range),
    })),
    sources: topRows(pulse, 'sources', SOURCES_MAX).map((r) => ({
      ip: r.ip, iso: r.iso, country: cap(r.note, 64).trim() || r.iso || 'Unknown', rep: repLabel(r.rep),
      countText: fmt(r.count), kibana: discoverUrl('src', r.ip, range),
    })),
    countries: topRows(pulse, 'countries', COLUMN_MAX).map((r) => ({
      iso: r.iso, label: r.label, countText: fmt(r.count), shareText: r.shareText,
    })),
    services: topRows(pulse, 'services', COLUMN_MAX).map((r) => ({
      port: r.port, protocol: r.protocol, family: r.family, label: r.label, countText: fmt(r.count), shareText: r.shareText,
    })),
    activity: pulse?.slots ?? [],
    activitySlotSec: pulse?.slot ?? m.slotSec,
    families: pulse ? familyShares(pulse) : [],
    hours: utcHours(dailyPulse),
  };
}

/** root: #drawer (with #drawer-title, #drawer-range, #drawer-close, #search, #search-results,
 *  #drawer-chips and #drawer-body). chips(el) mounts the family chips -> { render(pulse) };
 *  find(query) -> search results; onPick(result, opener): opener is the element when picked by
 *  keyboard, else null. -> { open({ focusSearch }), close(), render(pulse), isOpen() } */
export function mountDrawer(root, { store, chips, find, onPick, layout = null, win = window } = {}) {
  const title = root.querySelector('#drawer-title');
  const rangeEl = root.querySelector('#drawer-range');
  const input = root.querySelector('#search');
  const list = root.querySelector('#search-results');
  const body = root.querySelector('#drawer-body');
  const familyChips = typeof chips === 'function' ? chips(root.querySelector('#drawer-chips')) : null;

  let pulse = null;
  let dailyPulse = null;
  let drawn = null;   // { pulse, range } on screen
  let results = [];
  let active = -1;

  const pick = (result, opener) => onPick?.(result, opener);
  const keyboardOpener = (ev, el) => (ev?.detail === 0 ? el : null);

  // ---------- the search ----------

  function setActive(i) {
    active = results.length ? (i + results.length) % results.length : -1;
    [...list.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === active)));
    if (active < 0) input.removeAttribute('aria-activedescendant');
    else {
      input.setAttribute('aria-activedescendant', `search-opt-${active}`);
      list.children[active]?.scrollIntoView?.({ block: 'nearest' });
    }
  }

  function collapse() {
    results = [];
    active = -1;
    clear(list);
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function option(r, i) {
    const lead = r.kind === 'country' ? flagImg(r.value) : icon(KIND_ICON[r.kind] ?? 'search');
    return h('li', {
      className: 'search-opt',
      attrs: { id: `search-opt-${i}`, role: 'option', 'aria-selected': 'false', 'data-kind': r.kind },
      on: {
        mousedown: (ev) => ev.preventDefault(),   // keeps the focus in the input
        click: () => choose(i, null),
        pointermove: () => { if (active !== i) setActive(i); },
      },
    }, lead, h('span', { className: 'opt-label', text: r.label }), h('span', { className: 'opt-note', text: r.note }),
    r.kibana ? icon('ext', 'away') : null);
  }

  function update() {
    const found = typeof find === 'function' ? find(input.value) : [];
    results = Array.isArray(found) ? found : [];
    clear(list);
    list.append(...results.map(option));
    list.hidden = results.length === 0;
    input.setAttribute('aria-expanded', String(results.length > 0));
    setActive(0);
  }

  // a pick empties the search, so the next Escape closes the drawer instead of clearing a query
  function choose(i, opener) {
    const r = results[i];
    if (!r) return;
    input.value = '';
    collapse();
    pick(r, opener);
  }

  input.addEventListener('input', update);
  input.addEventListener('focus', () => { if (input.value.trim() !== '') update(); });
  input.addEventListener('blur', collapse);
  input.addEventListener('keydown', (ev) => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (!results.length) update();
      else setActive(active + (ev.key === 'ArrowDown' ? 1 : -1));
    } else if (ev.key === 'Enter') {
      if (!results.length) return;
      ev.preventDefault();
      choose(active < 0 ? 0 : active, input);
    } else if ((ev.key === 'Escape' || ev.key === 'Esc') && input.value !== '') {
      ev.preventDefault();
      ev.stopPropagation();   // clearing comes before closing anything
      input.value = '';
      collapse();
    }
  });

  // ---------- the body ----------

  const kibanaLink = (url, label, key) => (url ? h('a', {
    className: 'away',
    attrs: { href: url, target: '_blank', rel: 'noopener noreferrer', title: label, 'aria-label': label, 'data-key': key },
  }, icon('ext')) : h('span', { className: 'away', attrs: { 'aria-hidden': 'true' } }));

  function section(head, content, extra = null) {
    return h('section', {}, h('div', { className: 'sec-head' }, h('h3', { text: head }), extra), content);
  }

  const empty = (m, what) => h('p', { className: 'rank-empty', text: m.ready ? `No ${what} in the ${m.name}.` : 'Waiting for the first numbers\u2026' });

  function canAdjustAnalysis() {
    return (win.matchMedia?.('(min-width: 768px)')?.matches ?? win.innerWidth >= 768)
      && !document.body.classList.contains('wall');
  }

  function moveAnalysis(id, offset) {
    if (!layout) return;
    const order = [...layout.get().analysisOrder];
    const index = order.indexOf(id);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    layout.setAnalysisOrder(order);
  }

  // every widget takes the drawer's full width and the height of its content
  function analysisWidget(id, title, content) {
    const widget = h('section', {
      className: 'analysis-widget',
      attrs: { 'data-analysis-widget': id },
    });
    const fold = h('button', {
      className: 'mini-button analysis-widget-fold',
      attrs: { type: 'button', 'aria-expanded': 'true', 'aria-label': `Fold ${title}` },
      on: { click: () => layout?.setFolded(id, !layout.get().folded[id]) },
    }, icon('up'));
    const moveUp = h('button', {
      className: 'mini-button analysis-widget-action',
      attrs: { type: 'button', 'aria-label': `Move ${title} up`, title: 'Move up' },
      on: { click: () => moveAnalysis(id, -1) },
    }, icon('up'));
    const moveDown = h('button', {
      className: 'mini-button analysis-widget-action',
      attrs: { type: 'button', 'aria-label': `Move ${title} down`, title: 'Move down' },
      on: { click: () => moveAnalysis(id, 1) },
    }, icon('down'));
    widget.append(
      h('div', { className: 'analysis-widget-head' },
        h('h3', { text: title }),
        h('div', { className: 'analysis-widget-actions' }, moveUp, moveDown, fold)),
      h('div', { className: 'analysis-widget-content' }, content));
    return widget;
  }

  function applyAnalysisLayout() {
    if (!layout) return;
    const widgets = [...body.querySelectorAll('[data-analysis-widget]')];
    if (!widgets.length) return;
    const byId = new Map(widgets.map((widget) => [widget.dataset.analysisWidget, widget]));
    const current = layout.get();
    for (const id of current.analysisOrder) {
      const widget = byId.get(id);
      if (!widget) continue;
      const content = widget.querySelector('.analysis-widget-content');
      const fold = widget.querySelector('.analysis-widget-fold');
      const editing = document.body.classList.contains('widget-edit-mode');
      widget.hidden = current.placement[id] !== 'analysis' && current.placement[id] !== 'both';
      content.hidden = current.folded[id] === true;
      fold.setAttribute('aria-expanded', String(!current.folded[id]));
      fold.setAttribute('aria-label', `${current.folded[id] ? 'Unfold' : 'Fold'} ${widget.querySelector('h3').textContent}`);
      fold.querySelector('use')?.setAttribute('href', current.folded[id] ? '#i-down' : '#i-up');
      for (const control of widget.querySelectorAll('.analysis-widget-action')) control.hidden = !canAdjustAnalysis() || !editing;
    }
    body.append(...current.analysisOrder.map((id) => byId.get(id)).filter(Boolean));
  }

  layout?.subscribe(applyAnalysisLayout);
  win.addEventListener('resize', applyAnalysisLayout);

  function timeBars(values, label, slotSec, labels = null, emptyText = 'Waiting for the first numbers\u2026') {
    if (!values.length) return h('p', { className: 'rank-empty', text: emptyText });
    const peak = Math.max(1, ...values.map((value) => value ?? 0));
    return h('div', {
      className: 'time-bars',
      attrs: { role: 'img', 'aria-label': label },
    }, values.map((value, index) => {
      const count = value ?? 0;
      const bar = h('i', { className: 'time-bar' });
      setVar(bar, '--bar-height', `${Math.max(1, count / peak * 100)}%`);
      return h('span', {
        className: 'time-bar-cell',
        attrs: { title: `${fmt(count)} attacks · ${labels?.[index] ?? `${slotText(slotSec)} interval · point ${index + 1}`}` },
      }, bar);
    }));
  }

  function protocolList(rows) {
    if (!rows.length) return h('p', { className: 'rank-empty', text: 'Waiting for the first numbers\u2026' });
    const peak = Math.max(1, ...rows.map((row) => row.count ?? 0));
    return h('ul', { className: 'family-bars' }, rows.map((row) => {
      const family = FAMILIES.find((item) => item.id === row.id);
      const bar = h('i', { className: 'family-bar' });
      setVar(bar, '--bar-width', `${Math.max(0, (row.count ?? 0) / peak * 100)}%`);
      setVar(bar, '--fam', family?.color ?? 'var(--ash)');
      return h('li', {},
        h('span', { className: 'family-bar-label', text: row.label }),
        h('span', { className: 'family-bar-track' }, bar),
        h('span', { className: 'family-bar-count num', text: fmt(row.count) }));
    }));
  }

  let sparks = [];   // [svg, slots] of the rows being drawn
  function spark(slots) {
    const svg = h('svg', { ns: 'svg', className: 'series-spark', attrs: { 'aria-hidden': 'true' } },
      h('path', { ns: 'svg', className: 'series-area' }),
      h('path', { ns: 'svg', className: 'series-line' }),
      h('path', { ns: 'svg', className: 'series-end' }));
    sparks.push([svg, slots]);
    return svg;
  }

  function drawSparks() {
    const w = Math.round(sparks[0]?.[0].getBoundingClientRect().width ?? 0) || SPARK_W;
    for (const [svg, slots] of sparks) {
      const [area, line, end] = svg.children;
      const opts = { pad: 3 };
      svg.setAttribute('viewBox', `0 0 ${w} ${SPARK_H}`);
      area.setAttribute('d', areaPath(slots, w, SPARK_H, opts));
      line.setAttribute('d', linePath(slots, w, SPARK_H, opts));
      const p = endPoint(slots, w, SPARK_H, opts);
      end.setAttribute('d', p ? dotPath(Math.min(p.x, w - DOT_R), p.y, DOT_R) : '');
    }
  }

  function honeypotList(m) {
    if (!m.honeypots.length) return empty(m, 'honeypot attacks');
    return h('ul', { className: 'series' },
      h('li', { className: 'series-head', attrs: { 'aria-hidden': 'true' } },
        h('span', { text: 'Honeypot' }), h('span'), h('span', { className: 'r', text: m.peakHead }), h('span', { className: 'r', text: 'total' }), h('span')),
      m.honeypots.map((r) => h('li', { className: 'series-row' },
        h('button', {
          className: 'series-main',
          attrs: { type: 'button', title: `Show only ${r.name}`, 'data-key': `hp:${r.name}` },
          on: { click: (ev) => pick({ kind: 'honeypot', value: r.name, label: r.name }, keyboardOpener(ev, ev.currentTarget)) },
        },
        h('span', { className: 'name', text: r.name }), spark(r.slots),
        h('span', { className: 'r peak num', text: r.peakText }), h('span', { className: 'r num', text: r.countText })),
        kibanaLink(r.kibana, `${r.name} in Kibana`, `hp-k:${r.name}`))));
  }

  function sourceList(m) {
    if (!m.sources.length) return empty(m, 'sources');
    return h('ul', { className: 'sources' }, m.sources.map((s) => h('li', {},
      h('button', {
        className: 'source-main',
        attrs: { type: 'button', title: `Show ${s.ip}`, 'data-key': `src:${s.ip}`, 'data-ip': s.ip },
        on: { click: (ev) => pick({ kind: 'source', value: s.ip, label: s.ip }, keyboardOpener(ev, ev.currentTarget)) },
      },
      h('span', { className: 'ip', text: s.ip }),
      h('span', { className: 'where' }, flagImg(s.iso), h('span', { text: s.country })),
      s.rep ? h('span', { className: 'rep', text: s.rep }) : h('span'),
      h('span', { className: 'count num', text: s.countText })),
      kibanaLink(s.kibana, `${s.ip} in Kibana`, `src-k:${s.ip}`))));
  }

  function rankList(m, rows, kind) {
    if (!rows.length) return empty(m, kind);
    const flagged = kind === 'countries';
    return h('div', { className: flagged ? 'rank' : 'rank no-flag' }, rows.map((r) => h('button', {
      className: 'rank-row',
      attrs: { type: 'button', 'data-key': flagged ? `c:${r.iso}` : `p:${r.port}`, title: flagged ? `Show ${r.label}` : `Show only ${r.label}` },
      on: {
        click: (ev) => pick(flagged ? { kind: 'country', value: r.iso, label: r.label } : { kind: 'port', value: r.port, label: r.label },
          keyboardOpener(ev, ev.currentTarget)),
      },
    },
    flagged ? flagImg(r.iso) : null,
    h('span', { className: 'name' }, flagged ? r.label : protoPill(r.protocol, r.port, r.family)),
    h('span', { className: 'count num', text: r.countText }),
    h('span', { className: 'share num', text: r.shareText }))));
  }

  function draw() {
    const range = store.get().range;
    if (drawn && drawn.pulse === pulse && drawn.dailyPulse === dailyPulse && drawn.range === range) return;
    drawn = { pulse, dailyPulse, range };
    const m = drawerModel(pulse, range, dailyPulse);
    rangeEl.textContent = m.name;
    const focused = body.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const scroll = body.scrollTop;
    sparks = [];
    clear(body);
    body.append(
      analysisWidget('activity', WIDGET_NAMES.activity, timeBars(m.activity, `Attacks over the ${m.name}`, m.activitySlotSec)),
      analysisWidget('sources', WIDGET_NAMES.sources, sourceList(m)),
      analysisWidget('distribution', WIDGET_NAMES.distribution, h('div', { className: 'two' },
        section('Countries', rankList(m, m.countries, 'countries')),
        section('Services', rankList(m, m.services, 'services')))),
      analysisWidget('protocols', WIDGET_NAMES.protocols, protocolList(m.families)),
      analysisWidget('honeypots', m.honeypotsTitle, honeypotList(m)),
      analysisWidget('hours', WIDGET_NAMES.hours, timeBars(
        m.hours.map((row) => row.count),
        'Attacks in the last 24 hours, grouped by UTC hour',
        3600,
        m.hours.map((row) => row.label),
        'Hourly breakdown requires a 24-hour Pulse.',
      )));
    applyAnalysisLayout();
    drawSparks();
    body.scrollTop = scroll;
    if (focused) body.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
  }

  // ---------- open and close ----------

  function sync(state) {
    root.hidden = state.drawer !== true;
    if (root.hidden) collapse();
    else draw();
  }

  // a range change comes with render(the new range's Pulse) from the page
  store.subscribe((state, keys) => { if (keys.includes('drawer')) sync(state); });
  root.querySelector('#drawer-close').addEventListener('click', () => close());
  sync(store.get());

  function open({ focusSearch = false } = {}) {
    if (!store.get().drawer) store.set({ drawer: true });
    (focusSearch ? input : title).focus({ preventScroll: true });
  }

  function close() {
    if (!store.get().drawer) return;
    if (root.contains(document.activeElement)) document.activeElement.blur();
    store.set({ drawer: false });
    document.getElementById('btn-drawer')?.focus();
  }

  return {
    open,
    close,
    refreshLayout: applyAnalysisLayout,
    isOpen: () => store.get().drawer === true,
    render(next, day = next) {
      pulse = next ?? null;
      dailyPulse = day ?? null;
      familyChips?.render(pulse);
      if (store.get().drawer) draw();
    },
  };
}
