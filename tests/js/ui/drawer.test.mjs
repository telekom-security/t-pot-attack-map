// node --test — the analysis drawer's model: one series per honeypot type, the top lists, the heads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawerModel, slotText } from '../../../static/ui/drawer.mjs';
import { sanitizePulse } from '../../../static/ui/pulse-view.mjs';
import { wirePulse } from './pulse-fixture.mjs';

const pulse = (overrides) => sanitizePulse(wirePulse(overrides));

test('one series per honeypot type with its peak per slot and a Kibana link', () => {
  const m = drawerModel(pulse({ types: [{ name: 'Cowrie', count: 600, slots: [1, 9, 4] }, { name: 'bad name!', count: 3, slots: [] }] }), '1h');
  assert.equal(m.name, 'last hour');
  assert.equal(m.honeypotsTitle, 'Attacks per honeypot \u00B7 21 of 29 hit');
  assert.equal(m.peakHead, 'peak / 30 min');
  assert.deepEqual(m.honeypots.map((r) => [r.name, r.peakText, r.countText, r.slots.length]), [['Cowrie', '9', '600', 3], ['bad name!', '0', '3', 0]]);
  assert.match(m.honeypots[0].kibana, /^\/kibana\/app\/discover#.*type%3A%22Cowrie%22/);
  assert.equal(m.honeypots[1].kibana, null);
});

test('the slot length reads as the landing page writes it', () => {
  assert.deepEqual([1800, 3600, 60, 2, 90].map(slotText), ['30 min', '1 h', '1 min', '2 s', '90 s']);
  assert.equal(drawerModel(pulse({ honeypots_known: null })).honeypotsTitle, 'Attacks per honeypot \u00B7 21 hit');
});

test('the top sources, countries and services of the range', () => {
  const m = drawerModel(pulse());
  assert.deepEqual(m.sources.map((s) => [s.ip, s.iso, s.country, s.rep, s.countText]),
    [['203.0.113.47', 'CN', 'China', 'known attacker', '300'], ['2001:db8::1', 'DE', 'Germany', null, '100']]);
  assert.match(m.sources[0].kibana, /src_ip/);
  assert.deepEqual(m.countries.map((c) => [c.iso, c.label, c.countText, c.shareText]),
    [['CN', 'China', '500', '50.0 %'], ['US', 'United States', '300', '30.0 %'], ['DE', 'Germany', '200', '20.0 %']]);
  assert.deepEqual(m.services.map((s) => [s.port, s.protocol, s.family]), [[22, 'SSH', 'shell'], [80, 'HTTP', 'web'], [445, 'SMB', 'files'], [2222, 'SSH', 'shell']]);
});

test('without a Pulse the drawer says so instead of showing zeros', () => {
  const m = drawerModel(null, '1m');
  assert.equal(m.name, 'last minute');
  assert.equal(m.ready, false);
  assert.deepEqual([m.honeypots, m.sources, m.countries, m.services], [[], [], [], []]);
  assert.equal(m.honeypotsTitle, 'Attacks per honeypot');
});

test('the drawer exposes time slots, all protocol families, and daily UTC-hour bins', () => {
  const daily = pulse({ slots: Array.from({ length: 48 }, () => 1) });
  const selected = pulse({ range: '1h', slot: 60, slots: Array.from({ length: 60 }, () => 2) });
  const m = drawerModel(selected, '1h', daily);
  assert.equal(m.activity.length, 60);
  assert.equal(m.families.length, 12);
  assert.equal(m.hours.length, 24);
  assert.ok(m.hours.every((row) => row.count === 2));
  assert.equal(m.hours[0].label, '00:00 UTC');
});
