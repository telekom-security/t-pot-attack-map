// node --test — the family chips' click rule and the filter bar's tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { descendingFamilyShares, nextFamilies, filterTokens, NO_FILTER } from '../../../static/ui/chips.mjs';
import { FAMILY_IDS } from '../../../static/families.mjs';

test('a click toggles one family; all on again gives null', () => {
  const withoutWeb = FAMILY_IDS.filter((id) => id !== 'web');
  assert.deepEqual(nextFamilies(null, 'web'), withoutWeb);
  assert.equal(nextFamilies(withoutWeb, 'web'), null);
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

test('service family chips are ordered from most attacks to fewest, ties in family order', () => {
  const pulse = { families: FAMILY_IDS.map((id, index) => ({ id, count: index % 4 })) };
  const rows = descendingFamilyShares(pulse);
  assert.deepEqual(rows.map((row) => row.count), [...rows.map((row) => row.count)].sort((a, b) => b - a));
  for (const count of [0, 1, 2, 3]) {
    assert.deepEqual(rows.filter((row) => row.count === count).map((row) => row.id),
      FAMILY_IDS.filter((id, index) => index % 4 === count));
  }
  // before the first Pulse the families come in their listed order, Remote shell at the bottom right
  assert.deepEqual(descendingFamilyShares(null).map((row) => row.id), [...FAMILY_IDS]);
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
  assert.equal(filterTokens({ families: FAMILY_IDS.filter((id) => !['ics', 'other'].includes(id)) })[0].label,
    'All but ICS, IoT & medical, Other');
  assert.equal(filterTokens({ families: [] })[0].label, 'No families');
  assert.deepEqual(filterTokens({ country: 'DE', port: 8080 }).map((t) => t.label), ['DE', 'Port 8080']);
});

test('filter tokens come only from valid filter values', () => {
  assert.deepEqual(filterTokens({ country: 'USA', src: '1.2.3.4<script>', port: 0, honeypot: '\u0000', families: 'shell' }), []);
  assert.deepEqual(filterTokens(null), []);
  assert.deepEqual(filterTokens({ families: FAMILY_IDS }), []);
});
