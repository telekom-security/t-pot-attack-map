// node --test — stored settings: load with migration, validation, save.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_KEY, SETTINGS_DEFAULTS, loadSettings, saveSettings } from '../../../static/ui/settings.mjs';

function memory(entries = {}) {
  const map = new Map(Object.entries(entries));
  const writes = [];
  return {
    map, writes,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { writes.push(k); map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

function quota() {
  const e = new Error('The quota has been exceeded.');
  e.name = 'QuotaExceededError';
  return e;
}

const throwing = {
  getItem() { throw new Error('SecurityError'); },
  setItem() { throw quota(); },
  removeItem() { throw new Error('SecurityError'); },
};

const stored = (storage) => JSON.parse(storage.map.get(SETTINGS_KEY));

test('defaults for an empty, a corrupted, a missing and a throwing storage', () => {
  for (const value of [undefined, '{not json', 'null', '42', '[1,2]', '"x"']) {
    const storage = memory(value === undefined ? {} : { [SETTINGS_KEY]: value });
    assert.deepEqual(loadSettings(storage), SETTINGS_DEFAULTS, String(value));
  }
  assert.deepEqual(loadSettings(throwing), SETTINGS_DEFAULTS);
  assert.deepEqual(loadSettings(null), SETTINGS_DEFAULTS);
  const copy = loadSettings(null);
  copy.range = '1h';
  assert.equal(SETTINGS_DEFAULTS.range, '24h');
});

test('shadingMode and choroplethEnabled migrate to layers once', () => {
  const cases = [
    [{ shadingMode: 'mixed' }, 'mixed'],
    [{ shadingMode: 'choropleth' }, 'countries'],
    [{ shadingMode: 'heatmap' }, 'heatmap'],
    [{ shadingMode: 'off' }, 'lines'],
    [{ choroplethEnabled: false }, 'lines'],
    [{ choroplethEnabled: false, shadingMode: 'heatmap' }, 'heatmap'],
    [{ choroplethEnabled: true }, 'mixed'],
  ];
  for (const [legacy, layers] of cases) {
    const storage = memory({ [SETTINGS_KEY]: JSON.stringify({ soundAlerts: true, alertSound: 'alert', ...legacy }) });
    const settings = loadSettings(storage);
    assert.equal(settings.layers, layers, JSON.stringify(legacy));
    assert.equal(settings.soundAlerts, true);
    assert.equal(settings.alertSound, 'alert');
    assert.deepEqual(stored(storage), settings);
  }
});

test('the old panel and theme keys migrate and disappear', () => {
  const storage = memory({ sidePanelCollapsed: 'true', theme: 'light', bottomPanelHeight: '420' });
  assert.equal(loadSettings(storage).topCollapsed, true);
  assert.deepEqual([...storage.map.keys()], [SETTINGS_KEY]);
  assert.equal(stored(storage).topCollapsed, true);
  assert.equal(loadSettings(memory({ sidePanelCollapsed: 'false' })).topCollapsed, false);
  assert.equal(loadSettings(memory({ sidePanelCollapsed: 'maybe' })).topCollapsed, null);
});

test('invalid stored values fall back, valid new settings are not rewritten', () => {
  const storage = memory({ [SETTINGS_KEY]: JSON.stringify({
    alertSound: 'nope', soundFamilies: ['shell', 'evil'], reduceMotion: 'x', range: '7d',
    layers: '<x>', bandFolded: 'yes', topCollapsed: 1, soundAlerts: 'true', junk: 1,
  }) });
  assert.deepEqual(loadSettings(storage), { ...SETTINGS_DEFAULTS, soundFamilies: ['shell'] });
  assert.deepEqual(storage.writes, []);
  const fresh = { ...SETTINGS_DEFAULTS, range: '1h', reduceMotion: 'on', soundFamilies: [] };
  const again = memory({ [SETTINGS_KEY]: JSON.stringify(fresh) });
  assert.deepEqual(loadSettings(again), fresh);
  assert.deepEqual(again.writes, []);
});

test('a migration that cannot be saved still returns the migrated settings', () => {
  const storage = { ...memory({ [SETTINGS_KEY]: '{"shadingMode":"off"}' }), setItem() { throw quota(); } };
  assert.equal(loadSettings(storage).layers, 'lines');
});

test('saveSettings writes known, valid keys only and never throws', () => {
  const storage = memory();
  assert.equal(saveSettings(storage, { ...SETTINGS_DEFAULTS, soundAlerts: true, alertSound: 'nope', theme: 'light', junk: 1 }), true);
  assert.deepEqual(stored(storage), { ...SETTINGS_DEFAULTS, soundAlerts: true });
  assert.equal(saveSettings(throwing, SETTINGS_DEFAULTS), false);
  assert.equal(saveSettings(null, SETTINGS_DEFAULTS), false);
  assert.equal(saveSettings(memory(), null), true);
});
