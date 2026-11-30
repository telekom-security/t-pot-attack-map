// static/ui/top-panel.mjs — the Top panel (spec 6.2): the ten largest of the selected range per
// tab, with a share bar, count and share; tabs with a roving tabindex; a fold button; a footer
// with the age of the lists. Rows are buttons, reused across renders so focus and hover stay put.

import { familyColor } from '../families.mjs';
import { RANGE_META, tabsFor, topRows } from './pulse-view.mjs';
import { ago, fmt } from './format.mjs';
import { h, flagImg, protoPill, clear, setVar } from './dom.mjs';

const ROWS = 10;
const ROW_HEIGHT = 30;
const MIN_ROWS = 3;
// narrower, the names are cut first; wider, the share bars grow (app.css)
const MIN_WIDTH = 368;
const MAX_WIDTH = 640;
const px = (value) => parseFloat(value) || 0;
const TABS = Object.freeze({
  countries: 'Countries', sources: 'Sources', services: 'Services', honeypots: 'Honeypots', sensors: 'Sensors',
});
const FLAGGED = new Set(['countries', 'sources']);
// the filter key and row field a row of each tab matches
const MATCH = Object.freeze({
  countries: ['country', 'iso'], sources: ['src', 'ip'], services: ['port', 'port'],
  honeypots: ['honeypot', 'label'], sensors: ['sensor', 'label'],
});
const TITLE = Object.freeze({
  countries: (r) => `Show ${r.label}`,
  sources: (r) => `Show ${r.ip}`,
  services: (r) => `Show only ${r.label} on the map`,
  honeypots: (r) => `Show only ${r.label} on the map`,
  sensors: (r) => `Show only ${r.label} on the map`,
});

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

/** "updated 12 s ago · every 60 s": the lists' age since the backend computed them */
export function footText(entry, now) {
  const p = entry?.pulse;
  if (!p) return 'waiting for the first numbers';
  const lag = finite(p.at) && finite(p.lists_at) ? Math.max(0, p.at - p.lists_at) : 0;
  return `updated ${ago(lag + (now - entry.receivedAt))} \u00B7 every ${RANGE_META[p.range].listsEvery} s`;
}

/** root: #top-panel. now() is the app's clock. onRow(tab, row, button, event) on a row click;
 *  onHover(tab, row) when the pointer enters a row, onHover(null) when it leaves; folded(state):
 *  whether the panel is folded (the layout may decide when topCollapsed is null).
 *  -> { render(entry), tick(), focusTab(), refold(), refit(), tabs() -> { list, tab, names } of the tabs on screen,
 *        limits: { minWidth, maxWidth, height() } of what the ten rows need and can fill once the panel is sized by hand } */
export function mountTopPanel(root, { store, now = Date.now, onRow, onHover, folded = (s) => s.topCollapsed === true } = {}) {
  const title = root.querySelector('#top-title');
  const fold = root.querySelector('#top-collapse');
  const foldIcon = fold.querySelector('use');
  const tabsEl = root.querySelector('#top-tabs');
  const rowsEl = root.querySelector('#top-rows');
  const updated = root.querySelector('#top-updated');
  const foot = root.querySelector('.panel-foot');
  const view = root.ownerDocument.defaultView;

  let entry = null;
  let tab = 'countries';   // the tab on screen
  let drawn = null;        // { pulse, tab } of the rows on screen
  const data = new WeakMap();   // row button -> { tab, row }

  // ---------- tabs ----------

  function selectTab(id, focus) {
    store.set({ topTab: id });
    if (focus) tabsEl.querySelector(`[data-tab="${id}"]`)?.focus();
  }

  function drawTabs(list) {
    const ids = [...tabsEl.children].map((b) => b.dataset.tab);
    if (ids.join() !== list.join()) {
      const hadFocus = tabsEl.contains(document.activeElement);
      clear(tabsEl);
      for (const id of list) {
        tabsEl.appendChild(h('button', {
          className: 'tab',
          text: TABS[id],
          attrs: { type: 'button', role: 'tab', id: `top-tab-${id}`, 'data-tab': id, 'aria-controls': 'top-rows' },
          on: { click: () => selectTab(id, false) },
        }));
      }
      if (hadFocus) tabsEl.querySelector(`[data-tab="${tab}"]`)?.focus();
    }
    for (const b of tabsEl.children) {
      const on = b.dataset.tab === tab;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    rowsEl.setAttribute('aria-labelledby', `top-tab-${tab}`);
  }

  tabsEl.addEventListener('keydown', (ev) => {
    const list = [...tabsEl.children].map((b) => b.dataset.tab);
    const i = list.indexOf(tab);
    if (i < 0 || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const next = { ArrowRight: (i + 1) % list.length, ArrowLeft: (i - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[ev.key];
    if (next === undefined) return;
    ev.preventDefault();
    selectTab(list[next], true);
  });

  // ---------- rows ----------

  function rowButton() {
    const el = h('button', {
      className: 'rank-row',
      attrs: { type: 'button' },
      on: {
        click(ev) {
          const d = data.get(el);
          if (d) onRow?.(d.tab, d.row, el, ev);
        },
        pointerenter() {
          const d = data.get(el);
          if (d) onHover?.(d.tab, d.row);
        },
        pointerleave: () => onHover?.(null),
      },
    });
    return el;
  }

  function fill(el, t, row, top) {
    clear(el);
    data.set(el, { tab: t, row });
    el.dataset.key = String(row.key);
    el.title = TITLE[t](row);
    if (FLAGGED.has(t)) el.appendChild(flagImg(row.iso));
    el.appendChild(t === 'services'
      ? h('span', { className: 'name' }, protoPill(row.protocol, row.port, row.family))
      : h('span', { className: t === 'sources' ? 'name ip' : 'name', text: row.label }));
    const bar = h('i');
    setVar(bar, '--share', `${top > 0 ? ((100 * (row.count ?? 0)) / top).toFixed(1) : 0}%`);
    if (t === 'services') setVar(bar, '--fam', familyColor(row.family));
    el.append(h('span', { className: 'bar', attrs: { 'aria-hidden': 'true' } }, bar),
      h('span', { className: 'count num', text: fmt(row.count) }),
      h('span', { className: 'share num', text: row.shareText }));
  }

  function drawRows(pulse) {
    if (drawn && drawn.pulse === pulse && drawn.tab === tab) return;
    drawn = { pulse, tab };
    const rows = topRows(pulse, tab, ROWS);
    rowsEl.classList.toggle('no-flag', !FLAGGED.has(tab));
    rowsEl.querySelector('.rank-empty')?.remove();
    const buttons = [...rowsEl.querySelectorAll('.rank-row')];
    const top = rows[0]?.count ?? 0;
    rows.forEach((row, i) => {
      const el = buttons[i] ?? rowsEl.appendChild(rowButton());
      fill(el, tab, row, top);
    });
    for (const el of buttons.slice(rows.length)) {
      if (el.contains(document.activeElement)) document.activeElement.blur();
      el.remove();
    }
    if (!rows.length) {
      const m = RANGE_META[store.get().range];
      rowsEl.appendChild(h('p', { className: 'rank-empty', text: pulse ? `No attacks in the ${m.name}` : 'Waiting for the first numbers' }));
    }
  }

  // a panel sized by hand shows the rows that fit and hides the rest, never cuts one; an untouched
  // panel that meets the chips drops its last rows rather than cut one and scroll its footer away
  function fit() {
    const rows = [...rowsEl.querySelectorAll('.rank-row')];
    const show = (el, on) => {
      if (!on && el.contains(document.activeElement)) document.activeElement.blur();
      el.hidden = !on;
    };
    if (!root.classList.contains('widget-customized')) {
      for (const el of rows) el.hidden = false;
      if (!rowsEl.getClientRects().length) return;
      for (let i = rows.length - 1; i >= MIN_ROWS && root.scrollHeight > root.clientHeight + 1; i--) show(rows[i], false);
      return;
    }
    if (root.classList.contains('collapsed')) {
      for (const el of rows) el.hidden = false;
      return;
    }
    const room = rowsEl.clientHeight - px(view.getComputedStyle(rowsEl).paddingBottom);
    const shown = Math.max(1, Math.floor(room / ROW_HEIGHT));
    rows.forEach((el, i) => show(el, i < shown));
  }

  if (typeof view.ResizeObserver === 'function') new view.ResizeObserver(fit).observe(rowsEl);
  // a taller stage or a lower legend gives an untouched panel room the rows themselves do not see
  view.addEventListener('resize', fit);

  // the head, tabs, footer, the list's padding and the borders: what the rows do not fill
  function chrome() {
    const rs = view.getComputedStyle(root);
    return root.querySelector('.panel-head').offsetHeight + tabsEl.offsetHeight + foot.offsetHeight
      + px(view.getComputedStyle(rowsEl).paddingBottom) + px(rs.borderTopWidth) + px(rs.borderBottomWidth);
  }

  const limits = {
    minWidth: MIN_WIDTH,
    maxWidth: MAX_WIDTH,
    height() {
      if (root.classList.contains('collapsed')) return null;
      const fixed = chrome();
      return { min: fixed + MIN_ROWS * ROW_HEIGHT, max: fixed + ROWS * ROW_HEIGHT };
    },
  };

  function mark(state) {
    const [key, field] = MATCH[tab];
    for (const el of rowsEl.querySelectorAll('.rank-row')) {
      const row = data.get(el)?.row;
      el.classList.toggle('match', !!row && state[key] !== null && state[key] === row[field]);
    }
  }

  // ---------- fold ----------

  function setFolded(on) {
    root.classList.toggle('collapsed', on);
    fold.setAttribute('aria-expanded', String(!on));
    fold.title = on ? 'Unfold the Top lists' : 'Fold the Top lists';
    foldIcon.setAttribute('href', on ? '#i-down' : '#i-up');
  }

  fold.addEventListener('click', () => store.set({ topCollapsed: !folded(store.get()) }));

  function render(next = entry) {
    entry = next;
    const pulse = entry?.pulse ?? null;
    const state = store.get();
    const list = tabsFor(pulse);
    tab = list.includes(state.topTab) ? state.topTab : 'countries';
    title.textContent = `Top ${tab} \u00B7 ${RANGE_META[state.range].name}`;
    drawTabs(list);
    drawRows(pulse);
    mark(state);
    updated.textContent = footText(entry, now());
    fit();
  }

  store.subscribe((state, keys) => {
    if (keys.includes('topCollapsed') || keys.includes('kiosk')) setFolded(folded(state));
    if (keys.includes('topTab') || keys.some((k) => Object.values(MATCH).some(([f]) => f === k))) render();
  });
  setFolded(folded(store.get()));
  render(null);

  return {
    render,
    tick() {
      updated.textContent = footText(entry, now());
    },
    focusTab() {
      tabsEl.querySelector('[aria-selected="true"]')?.focus();
    },
    /** after a change of screen size: the fold the layout decides for topCollapsed null */
    refold: () => setFolded(folded(store.get())),
    /** after the room above the legend changed: the rows an untouched panel can show */
    refit: fit,
    tabs: () => ({ list: [...tabsEl.children].map((b) => b.dataset.tab), tab, names: TABS }),
    limits,
  };
}
