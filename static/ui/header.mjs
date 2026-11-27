// static/ui/header.mjs — the header: both menus bound to the store, the clock, and the pressed state of
// the tool buttons. The sound, drawer, wall and settings buttons get their actions in later tasks.

import { anyMenuOpen, closeMenus, createMenu } from './menu.mjs';
import { clock, dateLine } from './format.mjs';

const pad = (n) => String(n).padStart(2, '0');
const localMinute = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function mountHeader({ store, doc = document, timers = globalThis }) {
  const $ = (id) => doc.getElementById(id);
  const range = createMenu($('range-menu'), (value) => store.set({ range: value }));
  const layers = createMenu($('layers-menu'), (value) => store.set({ layers: value }));
  const clockEl = $('clock');
  const dateEl = clockEl.querySelector('.clock-date');
  const timeEl = clockEl.querySelector('.time');
  const drawer = $('btn-drawer');

  function sync(state) {
    range.set(state.range);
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
