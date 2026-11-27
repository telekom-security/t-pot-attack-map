// node --test — UI state: URL parse and write, initial state, filter, store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, parseUrl, toSearch, initialState, filterOf, createStore } from '../../../static/ui/state.mjs';
import { FAMILY_IDS } from '../../../static/families.mjs';

const URL_KEYS = ['range', 'layers', 'families', 'country', 'src', 'port', 'honeypot', 'sensor', 'view', 'kiosk'];
const urlPart = (state) => Object.fromEntries(URL_KEYS
  .filter((k) => JSON.stringify(state[k]) !== JSON.stringify(DEFAULTS[k]))
  .map((k) => [k, state[k]]));

test('parseUrl drops every invalid value', () => {
  assert.deepEqual(parseUrl('?range=7d&layers=<x>&only=evil&country=USA&src=1.2.3.4<script>&port=0&view=moon'), {});
  assert.deepEqual(parseUrl(`?honeypot=a%00b&sensor=${'a'.repeat(65)}&kiosk=0&off=evil&port=65536`), {});
  for (const bad of [null, undefined, 42, {}, '', '?']) assert.deepEqual(parseUrl(bad), {});
});

test('parseUrl reads the valid keys', () => {
  assert.deepEqual(parseUrl('?range=1h&only=shell,web&country=de&kiosk'),
    { range: '1h', families: ['shell', 'web'], country: 'DE', kiosk: true });
  assert.deepEqual(parseUrl('layers=heatmap&view=globe&port=22&src=1.2.3.4&honeypot=Cowrie&sensor=hive%201&kiosk=true'),
    { layers: 'heatmap', view: 'globe', port: 22, src: '1.2.3.4', honeypot: 'Cowrie', sensor: 'hive 1', kiosk: true });
  assert.deepEqual(parseUrl('?kiosk=1'), { kiosk: true });
});

test('only wins over off, off lists the missing families, only=none switches every chip off', () => {
  assert.deepEqual(parseUrl('?only=shell&off=shell').families, ['shell']);
  assert.deepEqual(parseUrl('?off=other').families, FAMILY_IDS.filter((id) => id !== 'other'));
  assert.deepEqual(parseUrl('?only=none').families, []);
  assert.deepEqual(parseUrl('?only=web,shell,evil').families, ['shell', 'web']);
  assert.deepEqual(parseUrl(`?only=${FAMILY_IDS.join(',')}`), {});
});

test('toSearch leaves defaults out and writes the keys in order', () => {
  assert.equal(toSearch(DEFAULTS), '');
  assert.equal(toSearch({ ...DEFAULTS, range: '1h', layers: 'heatmap', families: ['shell'] }),
    '?range=1h&layers=heatmap&only=shell');
  assert.equal(toSearch({ ...DEFAULTS, families: FAMILY_IDS.filter((id) => id !== 'other') }), '?off=other');
  assert.equal(toSearch({ ...DEFAULTS, families: [] }), '?only=none');
  assert.equal(toSearch({ ...DEFAULTS, families: [...FAMILY_IDS] }), '');
  assert.equal(toSearch({ ...DEFAULTS, kiosk: true, view: 'globe', country: 'DE' }), '?country=DE&view=globe&kiosk');
  assert.equal(toSearch({ ...DEFAULTS, range: '7d', port: 0, country: 'USA' }), '');
});

test('parseUrl(toSearch(state)) gives back the URL part of the state', () => {
  const states = [
    DEFAULTS,
    { ...DEFAULTS, range: '1m', layers: 'lines', families: ['shell', 'web', 'ics'] },
    { ...DEFAULTS, families: ['shell', 'web', 'files', 'desktop'], country: 'FR', port: 3389 },
    { ...DEFAULTS, families: [], src: '2001:db8::1', view: 'globe', kiosk: true },
    { ...DEFAULTS, honeypot: 'Dionaea & co+1 ?=', sensor: 'hive-1', paused: true, drawer: true },
  ];
  for (const state of states) assert.deepEqual(parseUrl(toSearch(state)), urlPart(state), toSearch(state));
});

test('initialState: defaults, then the settings, then the URL', () => {
  const settings = { range: '1m', layers: 'countries', bandFolded: true, topCollapsed: null, soundAlerts: true };
  const state = initialState({ url: '?range=1h', settings });
  assert.equal(state.range, '1h');
  assert.equal(state.layers, 'countries');
  assert.equal(state.bandFolded, true);
  assert.equal(state.topCollapsed, null);
  assert.equal('soundAlerts' in state, false);
  assert.deepEqual(initialState(), DEFAULTS);
  assert.deepEqual(initialState({ url: '?range=7d', settings: { range: '7d', bandFolded: 'yes', topCollapsed: 1 } }), DEFAULTS);
  assert.equal(initialState({ settings: { topCollapsed: true } }).topCollapsed, true);
});

test('filterOf gives the filter keys of the state, or null', () => {
  assert.equal(filterOf(DEFAULTS), null);
  assert.deepEqual(filterOf({ ...DEFAULTS, families: ['shell'], port: 22 }), { families: ['shell'], port: 22 });
  assert.deepEqual(filterOf({ ...DEFAULTS, families: [] }), { families: [] });
  assert.equal(filterOf({ ...DEFAULTS, families: [...FAMILY_IDS] }), null);
  assert.equal(filterOf({ ...DEFAULTS, country: 'USA', port: 0 }), null);
  assert.equal(filterOf(null), null);
});

test('the store notifies real changes only and survives a throwing subscriber', (t) => {
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));
  const store = createStore(DEFAULTS);
  const seen = [];
  store.subscribe(() => { throw new Error('boom'); });
  const off = store.subscribe((state, keys) => seen.push([state.range, keys]));

  store.set({ range: '24h' });
  store.set({ range: '1h', layers: 'mixed' });
  store.set({ families: ['shell'] });
  store.set({ families: ['shell'] });
  store.set({ card: { kind: 'country', iso: 'DE' } });
  store.set({ card: { kind: 'country', iso: 'DE' } });
  store.set({ bogus: 1 });
  off();
  store.set({ range: '1m' });

  assert.deepEqual(seen, [['1h', ['range']], ['1h', ['families']], ['1h', ['card']]]);
  assert.equal(errors.length, 4);
  assert.equal(store.get().range, '1m');
  assert.equal('bogus' in store.get(), false);
  assert.throws(() => { store.get().range = 'x'; }, TypeError);
  assert.throws(() => { store.get().families.push('web'); }, TypeError);
});
