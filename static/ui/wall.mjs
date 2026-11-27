// static/ui/wall.mjs — wall mode (spec 6.7): the map for a screen on the wall. Big type, no
// controls, the Top tab turns every 15 s, the panels move a few pixels every 4 min against
// burn-in, the cursor hides when the pointer rests. ?kiosk turns it on without fullscreen;
// f and the wall button ask for fullscreen, and leaving gives back only a fullscreen it took.

import { h, icon, clear, setVar } from './dom.mjs';

export const ROTATE_MS = 15000;
export const TOAST_MS = 4000;
export const CURSOR_IDLE_MS = 3000;
export const SHIFT_EVERY_MS = 240000;

// neighbours always differ, so every window moves the pixels that the last one lit
const RING = Object.freeze([[0, 0], [3, -2], [-2, 3], [4, 1], [-3, -4], [1, 4], [-4, 0], [2, -3], [-1, 2]]);

/** the tab after current, wrapping; the first one for an unknown current; null without tabs */
export function nextTab(tabs, current) {
  if (!Array.isArray(tabs) || tabs.length === 0) return null;
  return tabs[(tabs.indexOf(current) + 1) % tabs.length];
}

/** -> { x, y } in whole pixels within -4..4, the same for SHIFT_EVERY_MS */
export function burnInOffset(tMs) {
  if (!Number.isFinite(tMs)) return { x: 0, y: 0 };
  const w = Math.floor(tMs / SHIFT_EVERY_MS);
  const [x, y] = RING[((w % RING.length) + RING.length) % RING.length];
  return { x, y };
}

const kbd = (key) => h('span', { className: 'kbd', text: key });

/** top: the Top panel ({ tabs() -> { list, tab, names } }); toast(node, ms) shows a note.
 *  -> { enter({ fullscreen }), leave(), rotate(), sync() } */
export function mountWall({ store, top, toast, doc = document, timers = globalThis, now = Date.now }) {
  const body = doc.body;
  const dots = doc.getElementById('top-dots');
  const next = doc.getElementById('top-next');

  let on = false;
  let ownFullscreen = false;   // wall mode asked for the fullscreen there is now
  let rotatedAt = 0;
  let stepTimer = null;
  let cursorTimer = null;
  let shift = '';

  function sync() {
    const { list, tab, names } = top.tabs();
    if (dots.children.length !== list.length) {
      clear(dots);
      for (let i = 0; i < list.length; i += 1) dots.appendChild(h('i'));
    }
    [...dots.children].forEach((d, i) => d.classList.toggle('on', list[i] === tab));
    const n = nextTab(list, tab);
    const left = Math.max(0, Math.ceil((rotatedAt + ROTATE_MS - now()) / 1000));
    next.textContent = n && n !== tab ? `Next: ${names[n]} in ${left} s` : '';
  }

  function rotate() {
    const { list, tab } = top.tabs();
    const n = nextTab(list, tab);
    rotatedAt = now();
    if (n) store.set({ topTab: n });
    sync();
  }

  function applyShift() {
    const { x, y } = on ? burnInOffset(now()) : { x: 0, y: 0 };
    const key = `${x},${y}`;
    if (key === shift) return;
    shift = key;
    setVar(body, '--shift-x', `${x}px`);
    setVar(body, '--shift-y', `${y}px`);
  }

  function step() {
    if (now() - rotatedAt >= ROTATE_MS) rotate();
    else sync();
    applyShift();
  }

  function armCursor() {
    body.classList.remove('cursor-hidden');
    timers.clearTimeout(cursorTimer);
    cursorTimer = timers.setTimeout(() => body.classList.add('cursor-hidden'), CURSOR_IDLE_MS);
  }

  function exitFullscreen() {
    if (!ownFullscreen) return;
    ownFullscreen = false;
    if (!doc.fullscreenElement || typeof doc.exitFullscreen !== 'function') return;
    try { doc.exitFullscreen()?.catch?.(() => {}); } catch { /* already gone */ }
  }

  function apply(kiosk) {
    if (kiosk === on) return;
    on = kiosk;
    body.classList.toggle('wall', on);
    timers.clearInterval(stepTimer);
    timers.clearTimeout(cursorTimer);
    stepTimer = null;
    if (on) {
      toast(h('span', { className: 'toast-text' }, icon('wall'), 'Wall mode \u00B7 ', kbd('f'), ' or ', kbd('Esc'), ' to leave'), TOAST_MS);
      rotatedAt = now();
      stepTimer = timers.setInterval(step, 1000);
      armCursor();
      sync();
    } else {
      body.classList.remove('cursor-hidden');
      exitFullscreen();
    }
    applyShift();
  }

  function enter({ fullscreen = false } = {}) {
    const root = doc.documentElement;
    if (fullscreen && !doc.fullscreenElement && typeof root?.requestFullscreen === 'function') {
      let asked = null;
      try { asked = root.requestFullscreen(); } catch { /* refused */ }   // inside the key press or click
      asked?.then?.(() => {
        ownFullscreen = true;
        if (!on) exitFullscreen();   // left again before the browser said yes
      }, () => {});
    }
    store.set({ kiosk: true });
  }

  const leave = () => store.set({ kiosk: false });

  doc.addEventListener('pointermove', () => { if (on) armCursor(); });
  // Esc in fullscreen goes to the browser, not to the page: losing our fullscreen leaves the wall too
  doc.addEventListener('fullscreenchange', () => {
    if (doc.fullscreenElement || !ownFullscreen) return;
    ownFullscreen = false;
    leave();
  });

  store.subscribe((state, keys) => {
    if (keys.includes('kiosk')) apply(state.kiosk === true);
    if (on && (keys.includes('topTab') || keys.includes('range'))) sync();
  });
  apply(store.get().kiosk === true);

  return { enter, leave, rotate, sync };
}
