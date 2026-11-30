// static/ui/feed.mjs — the live feed (bottom left): the newest attacks, newest on top, each row a
// button that opens the attacker popup. The bounded DOM keeps up to fifty rows; visible rows adapt
// to the widget height. While the pointer or keyboard focus is in the rows, new rows wait.

import { familyOf } from '../families.mjs';
import { normalizeFilter } from '../live-filter.mjs';
import { cap, eventDate, fmt, timeOfDay } from './format.mjs';
import { h, flagImg, protoPill, clear } from './dom.mjs';
import { repLabel } from './popup.mjs';

export const FEED_ROWS = 50;
/** A widget sized by hand: at 992 px every column shows at its full length; narrower, whole columns
 *  drop (app.css), and 400 px still holds the time, the flag, the address and the protocol. */
export const FEED_LIMITS = Object.freeze({ minWidth: 400, maxWidth: 992 });
const DEFAULT_FEED_ROWS = 5;
const TABLET_FEED_ROWS = 3;
const WALL_FEED_ROWS = 6;
const PHONE_FEED_ROWS = 6;
const ROW_HEIGHT = 28;

const ISO2 = /^[A-Za-z]{2}$/;
const text = (v, n = 64) => cap(v, n).trim();

/** root: #feed. onRow(traffic, row, event) on a row click; onPause() on the Pause button.
 *  -> { add(traffic), show(list), clear(), setRate(n), setTitleSuffix(text), setPaused(on) } */
export function mountFeed(root, { onRow, onPause, doc = document, win = window } = {}) {
  const rows = root.querySelector('#feed-rows');
  const suffix = root.querySelector('#feed-suffix');
  const rate = root.querySelector('#feed-rate');
  const pause = root.querySelector('#feed-pause');
  const pauseLabel = pause.querySelector('.label');
  const pauseIcon = pause.querySelector('use');

  let hovered = false;
  let waiting = [];   // rows that came in while held, oldest first

  function visibleRowLimit() {
    if (root.classList.contains('widget-customized')) {
      const head = root.querySelector('.panel-head')?.getBoundingClientRect().height ?? 0;
      const style = win.getComputedStyle?.(rows);
      const padding = Number.parseFloat(style?.paddingTop ?? '0') + Number.parseFloat(style?.paddingBottom ?? '0');
      return Math.max(0, Math.min(FEED_ROWS, Math.floor((root.clientHeight - head - padding) / ROW_HEIGHT)));
    }
    if (doc.body.classList.contains('wall')) return WALL_FEED_ROWS;
    if (win.matchMedia?.('(max-width: 767px)')?.matches) return PHONE_FEED_ROWS;
    if (win.matchMedia?.('(min-width: 768px) and (max-width: 1279px)')?.matches) return TABLET_FEED_ROWS;
    return DEFAULT_FEED_ROWS;
  }

  function fitRows() {
    const limit = visibleRowLimit();
    [...rows.children].forEach((item, index) => { item.hidden = index >= limit; });
  }

  const rowObserver = win.ResizeObserver ? new win.ResizeObserver(fitRows) : null;
  rowObserver?.observe(root);
  win.addEventListener('resize', fitRows);

  function row(traffic, enter) {
    const ip = typeof traffic?.src_ip === 'string' ? normalizeFilter({ src: traffic.src_ip })?.src ?? null : null;
    if (ip === null) return null;
    const iso = typeof traffic.iso_code === 'string' && ISO2.test(traffic.iso_code) ? traffic.iso_code.toUpperCase() : null;
    const family = familyOf(traffic);
    const honeypot = text(traffic.honeypot);
    const sensor = text(traffic.tpot_hostname);
    const rep = repLabel(traffic.ip_rep);
    const el = h('button', {
      className: enter ? 'feed-row enter' : 'feed-row',
      attrs: { type: 'button', 'data-ip': ip, 'data-family': family, title: `Show ${ip} on the map` },
      on: { click: (ev) => onRow?.(traffic, el, ev) },
    },
    h('span', { className: 't', text: timeOfDay(eventDate(traffic)) }),
    flagImg(iso),
    h('span', { className: 'c', text: text(traffic.country) || iso || 'Unknown' }),
    h('span', { className: 'ip', text: ip }),
    protoPill(traffic.protocol, traffic.dst_port, family),
    h('span', { className: 'rep', text: rep ?? '' }),
    h('span', { className: 'hp' }, honeypot ? h('strong', { text: honeypot }) : null, sensor ? [' ', sensor] : null));
    return el;
  }

  function prepend(traffic) {
    const el = row(traffic, true);
    if (!el) return;
    rows.querySelector('.fresh')?.classList.remove('fresh');
    el.classList.add('fresh');
    rows.prepend(el);
    while (rows.children.length > FEED_ROWS) rows.lastElementChild.remove();
    fitRows();
  }

  // a mouse click focuses the row too; only keyboard focus (:focus-visible) holds the rows
  const keyboardFocus = () => {
    try { return rows.querySelector(':focus-visible') !== null; } catch { return false; }
  };
  const held = () => hovered || keyboardFocus();

  function release() {
    if (held()) return;
    const list = waiting;
    waiting = [];
    for (const traffic of list) prepend(traffic);
  }

  rows.addEventListener('pointerenter', () => { hovered = true; });
  rows.addEventListener('pointerleave', () => { hovered = false; release(); });
  rows.addEventListener('focusout', () => queueMicrotask(release));
  pause.addEventListener('click', () => onPause?.());

  return {
    add(traffic) {
      if (!held()) {
        prepend(traffic);
        return;
      }
      waiting.push(traffic);
      if (waiting.length > FEED_ROWS) waiting.shift();
    },
    /** list: newest first; replaces the rows at once, without the fade-in */
    show(list) {
      waiting = [];
      clear(rows);
      for (const traffic of Array.isArray(list) ? list : []) {
        if (rows.children.length >= FEED_ROWS) break;
        const el = row(traffic, false);
        if (el) rows.appendChild(el);
      }
      fitRows();
    },
    clear() {
      waiting = [];
      clear(rows);
      fitRows();
    },
    setRate(n) {
      rate.textContent = `\u2248 ${fmt(n)} / min`;
    },
    setTitleSuffix(value) {
      suffix.textContent = value ? ` \u00B7 ${value}` : '';
    },
    setPaused(on) {
      pause.setAttribute('aria-pressed', String(on));
      pause.title = on ? 'Resume the live layer (space)' : 'Pause the live layer (space)';
      pauseLabel.textContent = on ? 'Resume' : 'Pause';
      pauseIcon.setAttribute('href', on ? '#i-play' : '#i-pause');
      root.classList.toggle('paused', on);
    },
    destroy() {
      rowObserver?.disconnect();
      win.removeEventListener('resize', fitRows);
    },
  };
}
