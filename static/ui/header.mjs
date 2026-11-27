// static/ui/header.mjs — the header: both menus bound to the store, the range as text for wall mode,
// the clock, and the pressed state of the tool buttons. The sound, drawer, wall and settings buttons
// get their actions in app.mjs; the phone's More menu presses them.

import { anyMenuOpen, closeMenus, createMenu } from './menu.mjs';
import { clock, dateLine } from './format.mjs';
import { RANGE_META } from './pulse-view.mjs';

const pad = (n) => String(n).padStart(2, '0');
const localMinute = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function mountHeader({ store, doc = document, timers = globalThis }) {
  const $ = (id) => doc.getElementById(id);
  const range = createMenu($('range-menu'), (value) => store.set({ range: value }));
  const layers = createMenu($('layers-menu'), (value) => store.set({ layers: value }));
  createMenu($('more-menu'), (value) => $(`btn-${value}`)?.click());
  const clockEl = $('clock');
  const dateEl = clockEl.querySelector('.clock-date');
  const timeEl = clockEl.querySelector('.time');
  const drawer = $('btn-drawer');
  const rangeText = $('range-text');   // the range as plain text, for wall mode

  function sync(state) {
    range.set(state.range);
    const name = RANGE_META[state.range].name;
    rangeText.textContent = name.charAt(0).toUpperCase() + name.slice(1);
    layers.set(state.layers);
    drawer.setAttribute('aria-pressed', String(state.drawer === true));
  }

  let minute = '';
  function tickClock() {
    const d = new Date();
    const stamp = localMinute(d);
    if (stamp === minute) return;
    minute = stamp;
    dateEl.textContent = dateLine(d);
    timeEl.textContent = clock(d);
    clockEl.setAttribute('datetime', stamp);
  }

  sync(store.get());
  tickClock();
  store.subscribe((state, keys) => {
    if (keys.some((k) => k === 'range' || k === 'layers' || k === 'drawer')) sync(state);
  });
  timers.setInterval(tickClock, 1000);

  return { menuOpen: anyMenuOpen, closeMenus };
}
