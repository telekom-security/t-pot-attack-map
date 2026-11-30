// static/ui/keys.mjs — keyboard shortcuts and the order in which Escape closes things.
// Pure: takes a KeyboardEvent-like object, no DOM access beyond reading the target.

const KEYS = Object.freeze({
  f: 'wall', ' ': 'pause', d: 'drawer', '/': 'search', g: 'globe', b: 'band',
  escape: 'escape', esc: 'escape',
});

const TYPING = new Set(['input', 'textarea', 'select']);
const CONTROLS = new Set(['button', 'a']);
const CONTROL_ROLES = new Set(['button', 'tab', 'menuitemradio', 'switch', 'option']);

const ESCAPE_ORDER = ['menu', 'settings', 'layout', 'popup', 'card', 'arrange', 'drawer', 'wall'];

const tagOf = (t) => (typeof t?.tagName === 'string' ? t.tagName.toLowerCase() : '');
const roleOf = (t) => (typeof t?.getAttribute === 'function' ? t.getAttribute('role') : null);

function typing(target) {
  if (!target) return false;
  if (TYPING.has(tagOf(target)) || target.isContentEditable === true) return true;
  return typeof target.closest === 'function'
    && target.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

/** -> 'wall' | 'pause' | 'drawer' | 'search' | 'globe' | 'band' | 'escape' | null */
export function keyAction(ev) {
  if (!ev || typeof ev.key !== 'string' || ev.key === '') return null;
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  if (ev.isComposing || ev.keyCode === 229 || ev.repeat) return null;
  const name = ev.key.toLowerCase();
  if (!Object.hasOwn(KEYS, name)) return null;
  const action = KEYS[name];
  if (action === 'escape') return action;
  if (typing(ev.target)) return null;
  if (action === 'pause' && (CONTROLS.has(tagOf(ev.target)) || CONTROL_ROLES.has(roleOf(ev.target)))) return null;
  return action;
}

/** ui = { menu, settings, layout, popup, card, arrange, drawer, wall } -> the first open one in that order | null */
export function escapeStep(ui) {
  if (!ui || typeof ui !== 'object') return null;
  return ESCAPE_ORDER.find((name) => ui[name] === true) ?? null;
}
