// node --test — the family chips' click rule and the filter bar's tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextFamilies, filterTokens, NO_FILTER } from '../../../static/ui/chips.mjs';

test('a click toggles one family; all on again gives null', () => {
  assert.deepEqual(nextFamilies(null, 'web'), ['shell', 'files', 'desktop', 'data', 'ics', 'other']);
  assert.equal(nextFamilies(['shell', 'files', 'desktop', 'data', 'ics', 'other'], 'web'), null);
  assert.deepEqual(nextFamilies(['shell'], 'shell'), []);
  assert.deepEqual(nextFamilies([], 'ics'), ['ics']);
  assert.deepEqual(nextFamilies(['ics', 'shell'], 'web'), ['shell', 'web', 'ics']);
  assert.equal(nextFamilies(null, 'evil'), null);
  assert.deepEqual(nextFamilies(['web'], '__proto__'), ['web']);
});

test('only shows that family alone; only on the solo family shows all again', () => {
  assert.deepEqual(nextFamilies(null, 'shell', true), ['shell']);
  assert.deepEqual(nextFamilies(['web', 'data'], 'shell', true), ['shell']);
  assert.equal(nextFamilies(['shell'], 'shell', true), null);
  // a double click: the first click toggles, the second shows only that family
  assert.deepEqual(nextFamilies(nextFamilies(null, 'data'), 'data', true), ['data']);
});

test('filter tokens: one for the families, then country, source, port, honeypot, sensor', () => {
  const names = { country: (iso) => (iso === 'CN' ? 'China' : null), protocol: (port) => (port === 22 ? 'SSH' : null) };
  assert.deepEqual(filterTokens({ ...NO_FILTER }, names), []);
  assert.deepEqual(filterTokens({
    families: ['shell'], country: 'CN', src: '203.0.113.47', port: 22, honeypot: 'Cowrie', sensor: 'tpot-hive',
  }, names).map(({ key, label }) => [key, label]), [
    ['families', 'Remote shell'], ['country', 'China'], ['src', '203.0.113.47'], ['port', 'Port 22 · SSH'],
    ['honeypot', 'Honeypot Cowrie'], ['sensor', 'Sensor tpot-hive'],
  ]);
  assert.equal(filterTokens({ families: ['web', 'shell'] })[0].label, 'Remote shell, Web');
  assert.equal(filterTokens({ families: ['shell', 'web', 'files', 'desktop', 'data'] })[0].label,
    'All but ICS, IoT & medical, Other');
  assert.equal(filterTokens({ families: [] })[0].label, 'No families');
  assert.deepEqual(filterTokens({ country: 'DE', port: 8080 }).map((t) => t.label), ['DE', 'Port 8080']);
});

test('filter tokens come only from valid filter values', () => {
  assert.deepEqual(filterTokens({ country: 'USA', src: '1.2.3.4<script>', port: 0, honeypot: '\u0000', families: 'shell' }), []);
  assert.deepEqual(filterTokens(null), []);
  assert.deepEqual(filterTokens({ families: ['shell', 'web', 'files', 'desktop', 'data', 'ics', 'other'] }), []);
});
