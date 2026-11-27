// static/ui/settings.mjs — the stored settings: load (with the one-time migration of the
// old dashboard's keys), validate, save. Pure apart from the storage passed in; never throws.

import { FAMILY_IDS } from '../families.mjs';
import { RANGES, LAYERS } from './state.mjs';

export const SETTINGS_KEY = 'attack-map-settings';
export const SOUNDS = Object.freeze(['beep', 'notification', 'alert', 'retro_videogame']);
const MOTION = Object.freeze(['auto', 'on']);

export const SETTINGS_DEFAULTS = Object.freeze({
  soundAlerts: false, alertSound: 'beep', soundFamilies: null, reduceMotion: 'auto',
  range: '24h', layers: 'mixed', bandFolded: false, topCollapsed: null,
});

// the old dashboard: settings fields and separate keys that the new UI replaces or drops
const SHADING_TO_LAYERS = Object.freeze({ mixed: 'mixed', choropleth: 'countries', heatmap: 'heatmap', off: 'lines' });
const LEGACY_FIELDS = ['shadingMode', 'choroplethEnabled'];
const LEGACY_KEYS = ['sidePanelCollapsed', 'theme', 'bottomPanelHeight'];

const plain = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const D = SETTINGS_DEFAULTS;

function sanitize(raw) {
  const r = plain(raw) ? raw : {};
  return {
    soundAlerts: typeof r.soundAlerts === 'boolean' ? r.soundAlerts : D.soundAlerts,
    alertSound: SOUNDS.includes(r.alertSound) ? r.alertSound : D.alertSound,
    soundFamilies: Array.isArray(r.soundFamilies) ? FAMILY_IDS.filter((id) => r.soundFamilies.includes(id)) : D.soundFamilies,
    reduceMotion: MOTION.includes(r.reduceMotion) ? r.reduceMotion : D.reduceMotion,
    range: RANGES.includes(r.range) ? r.range : D.range,
    layers: LAYERS.includes(r.layers) ? r.layers : D.layers,
    bandFolded: typeof r.bandFolded === 'boolean' ? r.bandFolded : D.bandFolded,
    topCollapsed: typeof r.topCollapsed === 'boolean' ? r.topCollapsed : D.topCollapsed,
  };
}

function read(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}

function parse(text) {
  if (typeof text !== 'string') return {};
  try {
    const value = JSON.parse(text);
    return plain(value) ? value : {};
  } catch { return {}; }
}

/** -> the settings in the current shape. Old fields and keys migrate once and are then saved. */
export function loadSettings(storage) {
  if (!storage) return sanitize(null);
  const raw = { ...parse(read(storage, SETTINGS_KEY)) };
  let migrate = LEGACY_FIELDS.some((f) => Object.hasOwn(raw, f));
  if (migrate && !LAYERS.includes(raw.layers)) {
    if (Object.hasOwn(SHADING_TO_LAYERS, raw.shadingMode)) raw.layers = SHADING_TO_LAYERS[raw.shadingMode];
    else if (raw.choroplethEnabled === false) raw.layers = 'lines';
  }
  const legacy = LEGACY_KEYS.filter((key) => read(storage, key) !== null);
  if (legacy.length) migrate = true;
  const panel = read(storage, 'sidePanelCollapsed');
  if (typeof raw.topCollapsed !== 'boolean' && (panel === 'true' || panel === 'false')) raw.topCollapsed = panel === 'true';
  const settings = sanitize(raw);
  // the old keys go only once the new shape is stored, so a full storage loses nothing
  if (migrate && saveSettings(storage, settings)) {
    for (const key of legacy) {
      try { storage.removeItem(key); } catch { /* the next load migrates again */ }
    }
  }
  return settings;
}

/** Writes the known keys, validated. -> true when stored; false (never a throw) otherwise. */
export function saveSettings(storage, settings) {
  if (!storage) return false;
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(sanitize(settings)));
    return true;
  } catch {
    return false;
  }
}
