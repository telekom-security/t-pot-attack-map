import { ANALYSIS_WIDGETS } from './widget-layout.mjs';
import { drawerModel } from './drawer.mjs';
import { FAMILIES } from '../families.mjs';
import { fmt } from './format.mjs';
import { h, icon, flagImg, setVar } from './dom.mjs';

const WIDGETS = Object.freeze([
  ['activity', 'Activity over time'],
  ['sources', 'Top sources · reputation'],
  ['distribution', 'Attack distribution'],
  ['protocols', 'Protocol breakdown'],
  ['honeypots', 'Honeypot performance'],
  ['hours', 'Threat activity by hour'],
]);

// a list shows as many rows as fit, up to what its data can hold: the backend's top sources,
// the drawer's columns, every family, the seven honeypot types of the Pulse
const CAPACITY = Object.freeze({ sources: 12, distribution: 10, protocols: FAMILIES.length, honeypots: 7 });
const ROW = 28;
const ROW_GAP = 4;
const MIN_ROWS = 3;
const LIST_MAX_WIDTH = 640;
// the charts stretch their bars, within these heights
const CHART_HEIGHT = Object.freeze({ activity: { min: 128, max: 384 }, hours: { min: 112, max: 320 } });

const px = (value) => parseFloat(value) || 0;
const listHeight = (rows) => rows * ROW + Math.max(0, rows - 1) * ROW_GAP;

function empty() {
  return h('p', { className: 'rank-empty', text: 'Waiting for the first numbers…' });
}

function bars(values, label, labels = []) {
  if (!values.length) return empty();
  const peak = Math.max(1, ...values.map((row) => typeof row === 'number' ? row : row.count));
  return h('div', {
    className: 'live-widget-bars',
    attrs: { role: 'img', 'aria-label': label },
  }, values.map((value, index) => {
    const count = typeof value === 'number' ? value : value.count;
    const bar = h('i', { className: 'time-bar' });
    setVar(bar, '--bar-height', `${Math.max(1, count / peak * 100)}%`);
    return h('span', {
      className: 'time-bar-cell',
      attrs: { title: `${fmt(count)} attacks · ${labels[index] ?? `point ${index + 1}`}` },
    }, bar);
  }));
}

function listRow(label, count, onClick, leading = null, trailing = null) {
  return h('button', {
    className: 'live-widget-row',
    attrs: { type: 'button', title: `Show ${label}` },
    on: { click: onClick },
  }, h('span', { className: 'live-widget-leading' }, leading),
  h('span', { className: 'live-widget-label', text: label }),
  h('span', { className: 'live-widget-trailing' }, trailing),
  h('span', { className: 'live-widget-count num', text: count }));
}

export function mountLiveWidgets(stage, { onSource, onCountry, onService, onHoneypot } = {}) {
  const roots = new Map();
  const contents = new Map();
  const view = stage.ownerDocument.defaultView;

  // the head, the content's padding and the borders: what a list does not fill
  function chrome(id) {
    const root = roots.get(id);
    const content = contents.get(id);
    const rs = view.getComputedStyle(root);
    const cs = view.getComputedStyle(content);
    return root.querySelector('.panel-head').offsetHeight + px(cs.paddingTop) + px(cs.paddingBottom)
      + px(rs.borderTopWidth) + px(rs.borderBottomWidth);
  }

  // rows past the content's height are hidden, never cut
  function fit(id) {
    const content = contents.get(id);
    if (!CAPACITY[id] || content.hidden) return;
    const cs = view.getComputedStyle(content);
    const room = content.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom);
    const rows = Math.max(1, Math.floor((room + ROW_GAP) / (ROW + ROW_GAP)));
    content.querySelectorAll('.live-widget-row').forEach((row, index) => { row.hidden = index >= rows; });
  }

  const resized = typeof view.ResizeObserver === 'function'
    ? new view.ResizeObserver((entries) => {
      for (const entry of entries) fit(entry.target.dataset.widgetContent);
    })
    : null;

  for (const [id, title] of WIDGETS) {
    const fold = h('button', {
      className: 'mini-button widget-fold',
      attrs: { type: 'button', 'aria-expanded': 'true', 'aria-label': `Fold ${title}` },
    }, icon('up'));
    const content = h('div', { className: 'widget-live-content', attrs: { 'data-widget-content': id } });
    const root = h('section', {
      className: `panel live-analysis-widget live-analysis-${id}`,
      attrs: {
        'data-widget-root': id,
        'aria-label': title,
      },
    }, h('div', { className: 'panel-head' },
      h('h2', { text: title }), fold), content);
    stage.appendChild(root);
    roots.set(id, root);
    contents.set(id, content);
    resized?.observe(content);
  }

  /** what each widget's content can fill, for the layout's resize: { id: { maxWidth?, height() } } */
  const limits = Object.fromEntries(ANALYSIS_WIDGETS.map((id) => [id, {
    maxWidth: CAPACITY[id] ? LIST_MAX_WIDTH : undefined,
    height() {
      if (roots.get(id).classList.contains('widget-folded')) return null;
      if (CHART_HEIGHT[id]) return CHART_HEIGHT[id];
      const fixed = chrome(id);
      return { min: fixed + listHeight(MIN_ROWS), max: fixed + listHeight(CAPACITY[id]) };
    },
  }]));

  function render(pulse, dailyPulse = pulse, range = '24h') {
    const model = drawerModel(pulse, range, dailyPulse);
    const emptyState = () => empty();

    contents.get('activity').replaceChildren(
      h('p', { className: 'live-widget-total num', text: fmt(pulse?.total ?? 0) }),
      bars(model.activity, 'Attacks over the selected time range'));

    const sources = model.sources.slice(0, CAPACITY.sources);
    contents.get('sources').replaceChildren(...(sources.length ? sources.map((row) => listRow(
      row.ip, row.countText, () => onSource?.(row.ip),
      flagImg(row.iso), row.rep ? h('span', { className: 'rep', text: row.rep }) : null,
    )) : [emptyState()]));

    const countries = model.countries.slice(0, CAPACITY.distribution);
    contents.get('distribution').replaceChildren(...(countries.length ? countries.map((row) => listRow(
      row.label, row.countText, () => onCountry?.(row.iso), flagImg(row.iso), null,
    )) : [emptyState()]));

    const families = model.families.slice().sort((a, b) => b.count - a.count).slice(0, CAPACITY.protocols);
    contents.get('protocols').replaceChildren(...(families.length ? families.map((row) => {
      const family = FAMILIES.find((item) => item.id === row.id);
      const bar = h('i', { className: 'family-bar' });
      setVar(bar, '--bar-width', `${Math.max(0, row.share * 100)}%`);
      setVar(bar, '--fam', family?.color ?? 'var(--ash)');
      return h('button', {
        className: 'live-widget-row',
        attrs: { type: 'button', title: `Show ${row.label}` },
        on: { click: () => storeService(row.id) },
      }, h('span', { className: 'live-widget-label', text: row.label }),
      h('span', { className: 'family-bar-track' }, bar),
      h('span', { className: 'live-widget-count num', text: fmt(row.count) }));
    }) : [emptyState()]));

    const honeypots = model.honeypots.slice(0, CAPACITY.honeypots);
    contents.get('honeypots').replaceChildren(...(honeypots.length ? honeypots.map((row) => listRow(
      row.name, row.countText, () => onHoneypot?.(row.name),
    )) : [emptyState()]));

    const hours = model.hours;
    const labels = hours.map((row) => row.label);
    contents.get('hours').replaceChildren(
      hours.length ? bars(hours, 'Attack volume by UTC hour', labels) : emptyState(),
    );
    for (const id of Object.keys(CAPACITY)) fit(id);
  }

  function storeService(id) {
    const service = FAMILIES.find((family) => family.id === id);
    if (service) onService?.(id);
  }

  return { render, roots, limits, ids: ANALYSIS_WIDGETS };
}
