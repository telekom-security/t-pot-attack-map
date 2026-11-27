// static/ui/feed.mjs — the live feed (bottom left): the newest attacks, newest on top, each row a
// button that opens the attacker popup. The DOM keeps the six newest rows; CSS shows five on
// desktop, three on tablets and six in wall mode. While the pointer or the keyboard focus is in
// the rows, new rows wait, so a row does not move away under the click; they appear when it leaves.

import { familyOf } from '../families.mjs';
import { normalizeFilter } from '../live-filter.mjs';
import { cap, eventDate, fmt, timeOfDay } from './format.mjs';
import { h, flagImg, protoPill, clear } from './dom.mjs';

export const FEED_ROWS = 6;

const ISO2 = /^[A-Za-z]{2}$/;
const text = (v, n = 64) => cap(v, n).trim();

/** root: #feed. onRow(traffic, row, event) on a row click; onPause() on the Pause button.
 *  -> { add(traffic), show(list), clear(), setRate(n), setTitleSuffix(text), setPaused(on) } */
export function mountFeed(root, { onRow, onPause } = {}) {
  const rows = root.querySelector('#feed-rows');
  const suffix = root.querySelector('#feed-suffix');
  const rate = root.querySelector('#feed-rate');
  const pause = root.querySelector('#feed-pause');
  const pauseLabel = pause.querySelector('.label');
  const pauseIcon = pause.querySelector('use');

  let hovered = false;
  let waiting = [];   // rows that came in while held, oldest first

  function row(traffic, enter) {
    const ip = typeof traffic?.src_ip === 'string' ? normalizeFilter({ src: traffic.src_ip })?.src ?? null : null;
    if (ip === null) return null;
    const iso = typeof traffic.iso_code === 'string' && ISO2.test(traffic.iso_code) ? traffic.iso_code.toUpperCase() : null;
    const family = familyOf(traffic);
    const honeypot = text(traffic.honeypot);
    const sensor = text(traffic.tpot_hostname);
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
    },
    clear() {
      waiting = [];
      clear(rows);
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
  };
}
