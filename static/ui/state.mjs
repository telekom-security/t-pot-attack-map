// static/ui/state.mjs — the UI state: defaults, URL parse and write, the initial state,
// the live filter derived from it, and a small store. Pure, no DOM. The filter keys are
// validated by live-filter.mjs, so the URL and the map share one rule.

import { FAMILY_IDS } from '../families.mjs';
import { normalizeFilter } from '../live-filter.mjs';

export const RANGES = Object.freeze(['24h', '1h', '1m']);
export const LAYERS = Object.freeze(['mixed', 'countries', 'heatmap', 'lines']);
export const VIEWS = Object.freeze(['flat', 'globe']);

export const DEFAULTS = Object.freeze({
  range: '24h', layers: 'mixed', families: null, country: null, src: null, port: null,
  honeypot: null, sensor: null, view: 'flat', kiosk: false, paused: false, drawer: false,
  card: null, popup: null, topTab: 'countries', bandFolded: false, topCollapsed: false,
});

const FILTER_KEYS = ['country', 'src', 'port', 'honeypot', 'sensor'];
const ENCODED = new Set(['honeypot', 'sensor']);
const KIOSK_ON = new Set(['', '1', 'true']);
const ONLY_MAX = 3;

const plain = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

/** families -> the valid ids in catalogue order; all families (or not a list) -> null */
function familyList(value) {
  if (!Array.isArray(value)) return null;
  const list = FAMILY_IDS.filter((id) => value.includes(id));
  return list.length === FAMILY_IDS.length ? null : list;
}

function idsIn(text) {
  const wanted = text.split(',').map((s) => s.trim());
  return FAMILY_IDS.filter((id) => wanted.includes(id));
}

function familiesFromUrl(params) {
  const only = params.get('only');
  if (only === 'none') return [];
  if (only !== null) {
    const ids = idsIn(only);
    if (ids.length) return familyList(ids);
  }
  const off = params.get('off');
  if (off !== null) {
    const ids = idsIn(off);
    if (ids.length) return FAMILY_IDS.filter((id) => !ids.includes(id));
  }
  return undefined;
}

/** A query string -> the valid URL keys as a partial state. Never throws. */
export function parseUrl(search) {
  if (typeof search !== 'string') return {};
  let params;
  try { params = new URLSearchParams(search); } catch { return {}; }
  const out = {};
  const range = params.get('range');
  if (RANGES.includes(range)) out.range = range;
  const layers = params.get('layers');
  if (LAYERS.includes(layers)) out.layers = layers;
  const families = familiesFromUrl(params);
  if (families !== undefined && families !== null) out.families = families;
  const filter = normalizeFilter(Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k)]))) ?? {};
  for (const key of FILTER_KEYS) if (filter[key] !== undefined) out[key] = filter[key];
  const view = params.get('view');
  if (VIEWS.includes(view)) out.view = view;
  if (params.has('kiosk') && KIOSK_ON.has(params.get('kiosk'))) out.kiosk = true;
  return out;
}

/** The URL keys of a state -> '' | '?range=1h&layers=heatmap&only=shell' (defaults left out). */
export function toSearch(state) {
  const s = plain(state) ? state : {};
  const parts = [];
  if (RANGES.includes(s.range) && s.range !== DEFAULTS.range) parts.push(`range=${s.range}`);
  if (LAYERS.includes(s.layers) && s.layers !== DEFAULTS.layers) parts.push(`layers=${s.layers}`);
  const families = familyList(s.families);
  if (families !== null) {
    if (families.length === 0) parts.push('only=none');
    else if (families.length <= ONLY_MAX) parts.push(`only=${families.join(',')}`);
    else parts.push(`off=${FAMILY_IDS.filter((id) => !families.includes(id)).join(',')}`);
  }
  const filter = normalizeFilter(Object.fromEntries(FILTER_KEYS.map((k) => [k, s[k]]))) ?? {};
  for (const key of FILTER_KEYS) {
    if (filter[key] === undefined) continue;
    const value = String(filter[key]);
    parts.push(`${key}=${ENCODED.has(key) ? encodeURIComponent(value) : value}`);
  }
  if (VIEWS.includes(s.view) && s.view !== DEFAULTS.view) parts.push(`view=${s.view}`);
  if (s.kiosk === true) parts.push('kiosk');
  return parts.length ? `?${parts.join('&')}` : '';
}

/** DEFAULTS <- stored settings (range, layers, bandFolded, topCollapsed) <- URL.
 *  topCollapsed null ("not chosen") is kept, so the layout can decide per screen size. */
export function initialState({ url = '', settings = null } = {}) {
  const state = { ...DEFAULTS };
  const s = plain(settings) ? settings : {};
  if (RANGES.includes(s.range)) state.range = s.range;
  if (LAYERS.includes(s.layers)) state.layers = s.layers;
  if (typeof s.bandFolded === 'boolean') state.bandFolded = s.bandFolded;
  if (typeof s.topCollapsed === 'boolean' || s.topCollapsed === null) state.topCollapsed = s.topCollapsed;
  return Object.assign(state, parseUrl(url));
}

/** The filter keys of a state -> a validated filter for AttackMapCore.setFilter and matches(), or null. */
export function filterOf(state) {
  if (!plain(state)) return null;
  const raw = Object.fromEntries(FILTER_KEYS.map((k) => [k, state[k]]));
  const families = familyList(state.families);
  if (families !== null) raw.families = families;
  return normalizeFilter(raw);
}

function same(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (plain(a) && plain(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
  }
  return false;
}

function frozen(v) {
  if (Array.isArray(v)) return Object.freeze(v.map(frozen));
  if (plain(v)) return Object.freeze(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, frozen(x)])));
  return v;
}

/** { get(), set(patch), subscribe(fn) -> unsubscribe }. Only the keys of the initial state
 *  exist; a patch that changes nothing notifies nobody; subscribers get (state, changedKeys). */
export function createStore(initial) {
  const keys = new Set(Object.keys(plain(initial) ? initial : {}));
  let state = frozen({ ...initial });
  const subscribers = new Set();
  return {
    get: () => state,
    set(patch) {
      if (!plain(patch)) return;
      const changed = Object.keys(patch).filter((k) => keys.has(k) && !same(state[k], patch[k]));
      if (!changed.length) return;
      const next = { ...state };
      for (const k of changed) next[k] = frozen(patch[k]);
      state = Object.freeze(next);
      const snapshot = state;
      const changedKeys = Object.freeze(changed);
      for (const fn of [...subscribers]) {
        try { fn(snapshot, changedKeys); } catch (err) { console.error('[ui/state] subscriber failed:', err); }
      }
    },
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      subscribers.add(fn);
      return () => { subscribers.delete(fn); };
    },
  };
}
