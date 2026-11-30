// node --test — the Pulse view model: sanitising, the per-range store, staleness, band, tabs, rows, cards.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RANGE_META, sanitizePulse, createPulseStore, isStale, bandModel, tabsFor, topRows,
  familyShares, countryDetail, sourceInfo,
} from '../../../static/ui/pulse-view.mjs';
import { FAMILY_IDS } from '../../../static/families.mjs';
import { wirePulse, AT, LATEST } from './pulse-fixture.mjs';

const clean = (overrides) => sanitizePulse(wirePulse(overrides));

test('RANGE_META carries the range table', () => {
  assert.deepEqual(Object.keys(RANGE_META), ['24h', '1h', '1m']);
  assert.equal(RANGE_META['1m'].name, 'last minute');
  assert.equal(RANGE_META['1h'].title, 'Attacks in the last hour');
  assert.deepEqual([RANGE_META['24h'].every, RANGE_META['24h'].listsEvery, RANGE_META['24h'].slotSec], [15, 60, 1800]);
});

test('sanitizePulse cleans counts, slots, lists and details', () => {
  const p = sanitizePulse({
    type: 'Pulse', range: '24h', total: '12', slots: null, sources: -3,
    countries: [{ iso: 'DE', count: 5 }, { count: 2 }], details: { de: {}, DE: {} },
  });
  assert.equal(p.total, null);
  assert.deepEqual(p.slots, []);
  assert.equal(p.sources, null);
  assert.deepEqual(p.countries, [{ iso: 'DE', name: null, count: 5 }]);
  assert.deepEqual(Object.keys(p.details), ['DE']);
  assert.deepEqual(p.details.DE.sources, []);
  assert.equal(p.every, RANGE_META['24h'].every);
  assert.equal(p.demo, false);
});

test('sanitizePulse keeps a valid Pulse and converts its times', () => {
  const p = clean({ slots: [1, -1, 2.7, 'x'], demo: 1, every: 0, honeypots: 3.9 });
  assert.equal(p.at, AT);
  assert.equal(p.latest, LATEST);
  assert.deepEqual(p.slots, [1, null, 2, null]);
  assert.equal(p.demo, false);
  assert.equal(p.every, 15);
  assert.equal(p.honeypots, 3);
  assert.equal(p.top_sources[1].ip, '2001:db8::1');
  assert.equal(clean({ demo: true, at: 'yesterday' }).demo, true);
  assert.equal(clean({ at: 'yesterday' }).at, null);
});

test('sanitizePulse caps strings and drops list entries without their key', () => {
  const p = clean({
    types: [{ name: 'Cow\u0000rie', count: 1 }, { count: 9 }, { name: 'x'.repeat(200), count: 1 }],
    services: [{ port: 0, protocol: 'SSH', count: 1 }, { port: 23, protocol: 'TELNET', family: 'evil', count: 1 }],
    top_sources: [{ ip: '<script>', count: 1 }, { ip: '1.2.3.4', iso: 'cn', count: 2 }],
    sensors: [{ name: 'hive', count: 1, lat: 91, lon: 8 }],
    families: [{ id: 'evil', count: 1 }, { id: 'web', count: 2 }],
  });
  assert.deepEqual(p.types.map((t) => t.name.length), [6, 64]);
  assert.deepEqual(p.services, [{ port: 23, protocol: 'TELNET', family: 'shell', count: 1 }]);
  assert.deepEqual(p.top_sources, [{ ip: '1.2.3.4', country: null, iso: null, rep: null, count: 2 }]);
  assert.deepEqual([p.sensors[0].lat, p.sensors[0].lon], [null, null]);
  assert.deepEqual(p.families, [{ id: 'web', count: 2 }]);
});

test('sanitizePulse rejects anything that is not a Pulse of a known range', () => {
  for (const bad of [{ type: 'Pulse', range: '7d' }, 'x', null, [], { type: 'Stats', range: '24h' }, { range: '24h' }]) {
    assert.equal(sanitizePulse(bad), null);
  }
});

test('the store keeps one entry per range and rejects junk', () => {
  const store = createPulseStore();
  assert.equal(store.put({ type: 'Traffic' }, 1), false);
  assert.equal(store.get('24h'), null);
  assert.equal(store.put(wirePulse(), 1000), true);
  assert.equal(store.put(wirePulse({ range: '1h', total: 7 }), 2000), true);
  assert.equal(store.put(wirePulse({ total: 5 }), 3000), true);
  assert.equal(store.get('24h').pulse.total, 5);
  assert.equal(store.get('24h').receivedAt, 3000);
  assert.equal(store.get('1h').pulse.total, 7);
  assert.equal(store.get('1m'), null);
  assert.equal(store.get('7d'), null);
  store.clear();
  assert.equal(store.get('24h'), null);
});

test('isStale after three intervals', () => {
  const entry = { pulse: clean(), receivedAt: 1000 };
  assert.equal(isStale(entry, 1000 + 3 * 15 * 1000), false);
  assert.equal(isStale(entry, 1000 + 3 * 15 * 1000 + 1), true);
  assert.equal(isStale(null, 1000), true);
});

test('bandModel formats a full Pulse', () => {
  const m = bandModel({ pulse: clean(), receivedAt: AT }, AT);
  assert.equal(m.title, 'Attacks in the last 24 hours');
  assert.equal(m.total, '1,000');
  assert.deepEqual([m.change.text, m.change.sign], ['+25 %', 'up']);
  assert.equal(m.latest, '2 s ago');
  assert.deepEqual([m.sources, m.honeypots, m.honeypotsKnown], ['120', '21', '29']);
  assert.deepEqual([m.empty, m.stale, m.demo], [false, false, false]);
  assert.equal(m.slots.length, 48);
  assert.equal(m.previousSlots.length, 48);
  assert.equal(bandModel(null, AT), null);
});

test('bandModel shows the empty state and dashes', () => {
  const empty = bandModel({ pulse: clean({ range: '1m', total: 0, previous: 0 }), receivedAt: AT }, AT);
  assert.equal(empty.empty, true);
  assert.equal(empty.emptyText, 'No attacks in the last minute');
  const unknown = bandModel({
    pulse: clean({ total: null, previous: null, sources: null, honeypots: null, honeypots_known: null, latest: null }),
    receivedAt: AT,
  }, AT);
  assert.deepEqual([unknown.total, unknown.change.text, unknown.latest, unknown.sources, unknown.honeypots, unknown.honeypotsKnown],
    ['\u2013', '\u2013', '\u2013', '\u2013', '\u2013', '\u2013']);
  assert.equal(unknown.empty, false);
});

test('tabsFor shows Sensors only for more than one sensor', () => {
  const four = ['countries', 'sources', 'services', 'honeypots'];
  assert.deepEqual(tabsFor(clean()), four);
  const two = clean({ sensors: [{ name: 'a', count: 1 }, { name: 'b', count: 1 }] });
  assert.deepEqual(tabsFor(two), [...four, 'sensors']);
  assert.deepEqual(tabsFor(null), four);
});

test('topRows builds the rows of each tab', () => {
  const p = clean();
  const services = topRows(p, 'services');
  assert.equal(services[0].label, 'SSH 22');
  assert.deepEqual([services[0].key, services[0].port, services[0].family], [22, 22, 'shell']);
  const countries = topRows(p, 'countries');
  assert.deepEqual(countries.map((r) => r.key), ['CN', 'US', 'DE']);
  assert.equal(countries[0].label, 'China');
  assert.equal(countries[0].shareText, '50.0 %');
  assert.ok(Math.abs(countries.reduce((sum, r) => sum + r.share, 0) - 1) < 1e-9);
  const sources = topRows(p, 'sources');
  assert.deepEqual([sources[0].label, sources[0].note, sources[0].rep, sources[0].iso], ['203.0.113.47', 'China', 'known attacker', 'CN']);
  assert.deepEqual(topRows(p, 'honeypots')[0].slots.length, 48);
  assert.deepEqual(topRows(p, 'sensors')[0].lat, 50.11);
  assert.equal(topRows(p, 'countries', 2).length, 2);
  assert.deepEqual(topRows(p, 'evil'), []);
  assert.deepEqual(topRows(null, 'countries'), []);
  assert.equal(topRows(clean({ total: 0 }), 'countries')[0].share, 0);
});

test('familyShares always has all families in catalogue order', () => {
  const shares = familyShares(clean());
  assert.deepEqual(shares.map((f) => f.id), FAMILY_IDS);
  assert.equal(shares[0].label, 'Remote shell');
  assert.deepEqual([shares[0].count, shares[0].share], [600, 0.6]);
  const odd = familyShares(clean({ families: [{ id: 'evil', count: 5 }, { id: 'web', count: 5 }] }));
  assert.equal(odd.length, FAMILY_IDS.length);
  assert.deepEqual(odd.find((f) => f.id === 'web').share, 1);
  assert.equal(odd.find((f) => f.id === 'shell').count, 0);
  assert.equal(familyShares(null).length, FAMILY_IDS.length);
});

test('countryDetail is complete inside details and null outside', () => {
  const p = clean();
  assert.equal(countryDetail(p, 'US'), null);
  assert.equal(countryDetail(p, 'evil'), null);
  const cn = countryDetail(p, 'CN');
  assert.deepEqual([cn.iso, cn.name, cn.count, cn.share, cn.previous], ['CN', 'China', 500, 0.5, 400]);
  assert.equal(cn.change.text, '+25 %');
  assert.equal(cn.slots.length, 48);
  assert.deepEqual(cn.previousSlots, []);
  assert.equal(cn.services[0].label, 'SSH 22');
  assert.equal(cn.services[0].shareText, '80.0 %');
  assert.deepEqual(cn.sources, [{ ip: '203.0.113.47', rep: 'known attacker', count: 300 }]);
  assert.deepEqual(cn.honeypots.map((h) => [h.name, h.shareText]), [['Cowrie', '90.0 %'], ['Dionaea', '10.0 %']]);
});

test('sourceInfo ranks a top source', () => {
  const p = clean();
  assert.deepEqual(sourceInfo(p, '203.0.113.47'), { rank: 1, count: 300, iso: 'CN', country: 'China', rep: 'known attacker' });
  assert.equal(sourceInfo(p, '2001:db8::1').rank, 2);
  assert.equal(sourceInfo(p, '2001:DB8::1').rank, 2);
  assert.equal(sourceInfo(p, '1.2.3.4'), null);
  assert.equal(sourceInfo(null, '1.2.3.4'), null);
});
