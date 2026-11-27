// static/ui/sheet.mjs — the phone bottom sheet (spec 6.8): a grab handle that cycles peek, half and
// full, or snaps to the nearest after a drag; four tabs (Live, Countries, Sources, More) over slots the
// app moves the feed, the Top panel and the card into; a card or attacker popup shows as the sheet's
// full-height content, and closing it brings back the tab and height from before.

import { setVar } from './dom.mjs';

export const SHEET_TABS = Object.freeze(['live', 'countries', 'sources', 'more']);
export const PEEK = 96;
const ORDER = Object.freeze(['peek', 'half', 'full']);
const MORE = new Set(['services', 'honeypots', 'sensors']);
const DRAG_PX = 5;      // a smaller move is still a tap
const CLICK_AFTER = 400;   // the click that ends a drag is not a tap

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The three heights: 96 px, half the viewport, everything below the header; never crossing. */
export function sheetHeights(viewportH, headerH) {
  const vh = Math.max(0, num(viewportH));
  const full = Math.max(PEEK, vh - Math.max(0, num(headerH)));
  const half = Math.min(full, Math.max(PEEK, Math.round(vh / 2)));
  return { peek: PEEK, half, full };
}

/** The name of the height nearest to h; a tie goes to the larger one. */
export function snapHeight(h, heights) {
  const v = num(h);
  let best = 'peek';
  let dist = Infinity;
  for (const name of ORDER) {
    const d = Math.abs(num(heights?.[name]) - v);
    if (d <= dist) {
      best = name;
      dist = d;
    }
  }
  return best;
}

const sheetTabFor = (topTab) => (MORE.has(topTab) ? 'more' : topTab === 'sources' ? 'sources' : 'countries');

/** root: #sheet; header: the element the full height stops under; onHeight(px, name) after every settle.
 *  -> { slots, setHeight(name), select(tab), showContent(node), restore(), size(), showing(), refresh() } */
export function mountSheet(root, { store, header, onHeight = () => {}, win = window, now = Date.now }) {
  const grab = root.querySelector('.grab');
  const tabButtons = [...root.querySelectorAll('#sheet-tabs [data-tab]')];
  const slots = Object.freeze({
    live: root.querySelector('[data-slot="live"]'),
    top: root.querySelector('[data-slot="top"]'),
    content: root.querySelector('[data-slot="content"]'),
  });

  let size = 'peek';
  let tab = 'live';
  let saved = null;      // { tab, size } while a card or popup is the content
  let transient = null;  // a popup node the sheet added and removes again
  let current = null;    // the node on show
  let draggedAt = -Infinity;
  let drag = null;

  const heights = () => sheetHeights(win.innerHeight, header?.getBoundingClientRect().bottom ?? 0);
  const px = () => heights()[size];

  function apply() {
    const h = px();
    setVar(root, '--sheet-h', `${h}px`);
    root.dataset.size = size;
    grab.setAttribute('aria-expanded', String(size !== 'peek'));
    grab.title = size === 'full' ? 'Lower the live data' : 'Raise the live data';
    onHeight(h, size);
  }

  function setHeight(name) {
    if (!ORDER.includes(name)) return;
    size = name;
    apply();
  }

  function select(name, { expand = true, focus = false } = {}) {
    if (!SHEET_TABS.includes(name)) return;
    tab = name;
    root.dataset.tab = name;
    for (const b of tabButtons) {
      const on = b.dataset.tab === name;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    const topTab = store.get().topTab;
    if ((name === 'countries' || name === 'sources') && topTab !== name) store.set({ topTab: name });
    else if (name === 'more' && !MORE.has(topTab)) store.set({ topTab: 'services' });
    if (expand && size === 'peek') setHeight('half');
  }

  /** node fills the sheet; showing the same node again (a card re-rendered) keeps the height */
  function showContent(node) {
    if (!(node instanceof Node) || node === current) return;
    if (!saved) saved = { tab, size };
    if (transient && transient !== node) {
      transient.remove();
      transient = null;
    }
    if (node.parentNode !== slots.content) {
      slots.content.appendChild(node);
      transient = node;
    }
    current = node;
    root.dataset.view = 'content';
    setHeight('full');
  }

  /** Back to the tab and height from before the content; false when no content was showing. */
  function restore() {
    if (!saved) return false;
    const back = saved;
    saved = null;
    current = null;
    if (transient) transient.remove();
    transient = null;
    delete root.dataset.view;
    select(back.tab, { expand: false });
    setHeight(back.size);
    return true;
  }

  grab.addEventListener('click', () => {
    if (now() - draggedAt < CLICK_AFTER) return;
    setHeight(ORDER[(ORDER.indexOf(size) + 1) % ORDER.length]);
  });

  grab.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    drag = { id: ev.pointerId, y: ev.clientY, h: px(), at: null };
    grab.setPointerCapture?.(ev.pointerId);
  });
  grab.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const dy = drag.y - ev.clientY;
    if (drag.at === null && Math.abs(dy) < DRAG_PX) return;
    const hs = heights();
    drag.at = Math.min(hs.full, Math.max(hs.peek, drag.h + dy));
    root.classList.add('dragging');
    setVar(root, '--sheet-h', `${Math.round(drag.at)}px`);
  });
  const endDrag = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const done = drag;
    drag = null;
    root.classList.remove('dragging');
    if (done.at === null) return;
    draggedAt = now();
    setHeight(snapHeight(done.at, heights()));
  };
  grab.addEventListener('pointerup', endDrag);
  grab.addEventListener('pointercancel', endDrag);

  tabButtons.forEach((b, i) => {
    b.addEventListener('click', () => select(b.dataset.tab));
    b.addEventListener('keydown', (ev) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabButtons.length - 1 }[ev.key];
      if (to === undefined) return;
      ev.preventDefault();
      select(tabButtons[(to + tabButtons.length) % tabButtons.length].dataset.tab, { focus: true });
    });
  });

  // the Top panel's own tabs (or a key) can move the lists on; the sheet's tab follows
  store.subscribe((state, keys) => {
    if (keys.includes('topTab') && tab !== 'live' && sheetTabFor(state.topTab) !== tab) select(sheetTabFor(state.topTab), { expand: false });
  });

  win.addEventListener('resize', () => { if (!drag) apply(); });
  select('live', { expand: false });
  apply();

  return {
    slots,
    setHeight,
    select,
    showContent,
    restore,
    size: () => size,
    showing: () => saved !== null,
    refresh: apply,
  };
}
