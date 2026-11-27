// node --test — the live filter: validation of untrusted filter input and matching.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matches, normalizeFilter } from '../../static/live-filter.mjs';

const ssh = (iso) => ({ protocol: 'SSH', family: 'shell', iso_code: iso, src_ip: '1.2.3.4', dst_port: 22 });
const http = (iso) => ({ protocol: 'HTTP', family: 'web', iso_code: iso, src_ip: '5.6.7.8', dst_port: 80 });
const rdp = (iso) => ({ protocol: 'RDP', family: 'desktop', iso_code: iso, src_ip: '9.9.9.9', dst_port: 3389 });

test('no filter matches everything', () => {
  assert.equal(matches(ssh('DE'), null), true);
  assert.equal(matches({}, null), true);
  assert.equal(normalizeFilter({}), null);
  assert.equal(normalizeFilter(null), null);
  assert.equal(normalizeFilter('shell'), null);
});

test('families are an OR inside, every other key an AND', () => {
  const filter = normalizeFilter({ families: ['shell', 'web'], country: 'de' });
  assert.ok(Object.isFrozen(filter));
  assert.equal(matches(ssh('DE'), filter), true);
  assert.equal(matches(http('DE'), filter), true);
  assert.equal(matches(ssh('FR'), filter), false);
  assert.equal(matches(rdp('DE'), filter), false);
});

test('an empty families list matches nothing', () => {
  const filter = normalizeFilter({ families: [] });
  assert.deepEqual(filter.families, []);
  assert.equal(matches(ssh('DE'), filter), false);
  assert.equal(matches(http('DE'), filter), false);
});

test('malformed values are dropped; nothing left gives null', () => {
  for (const raw of [
    { country: 'DEU' }, { country: '<b>' },
    { port: 0 }, { port: 70000 }, { port: '22a' }, { port: 2.5 },
    { src: '1.2.3.4<script>' },
    { honeypot: '' }, { honeypot: 'x'.repeat(200) }, { honeypot: 'a\u0000b' },
    { sensor: '   ' }, { families: 'shell' },
    { x: 1 },
  ]) assert.equal(normalizeFilter(raw), null, JSON.stringify(raw));

  assert.deepEqual(normalizeFilter({ families: ['shell', 'evil', 'shell'], x: 1 }), { families: ['shell'] });
  assert.deepEqual(normalizeFilter({ families: ['web', 'shell'] }).families, ['shell', 'web']);
  assert.deepEqual(normalizeFilter({ country: 'de', src: '2001:DB8::1', port: '22', honeypot: 'Cowrie', sensor: 'hive-1' }),
    { country: 'DE', src: '2001:db8::1', port: 22, honeypot: 'Cowrie', sensor: 'hive-1' });
});

test('string ports, case and legacy events still match', () => {
  assert.equal(matches({ dst_port: '22' }, normalizeFilter({ port: 22 })), true);
  assert.equal(matches({ dst_port: 23 }, normalizeFilter({ port: 22 })), false);
  assert.equal(matches({ iso_code: 'de' }, normalizeFilter({ country: 'DE' })), true);
  assert.equal(matches({ protocol: 'SSH' }, normalizeFilter({ families: ['shell'] })), true);
  assert.equal(matches({ honeypot: 'cowrie' }, normalizeFilter({ honeypot: 'Cowrie' })), true);
  assert.equal(matches({ tpot_hostname: 'HIVE-1' }, normalizeFilter({ sensor: 'hive-1' })), true);
  assert.equal(matches({ src_ip: '2001:DB8::1' }, normalizeFilter({ src: '2001:db8::1' })), true);
  assert.equal(matches({}, normalizeFilter({ honeypot: 'Cowrie' })), false);
});

test('event fields of the wrong type never throw and never match', () => {
  const hostile = { toString: 1, valueOf: 1 };
  const event = { protocol: hostile, family: hostile, iso_code: hostile, src_ip: hostile, dst_port: hostile,
    honeypot: hostile, tpot_hostname: hostile };
  const filter = normalizeFilter({ families: ['shell'], country: 'DE', src: '1.2.3.4', port: 22, honeypot: 'x', sensor: 'y' });
  for (const key of Object.keys(filter)) {
    assert.equal(matches(event, normalizeFilter({ [key]: filter[key] })), false, key);
  }
  assert.equal(matches({ iso_code: ['DE'] }, normalizeFilter({ country: 'DE' })), false);
  assert.equal(matches({ src_ip: ['1.2.3.4'] }, normalizeFilter({ src: '1.2.3.4' })), false);
  assert.equal(matches({ dst_port: [22] }, normalizeFilter({ port: 22 })), false);
});

test('honeypot and sensor names are stored trimmed', () => {
  assert.deepEqual(normalizeFilter({ honeypot: ' Cowrie ', sensor: '\thive-1 ' }), { honeypot: 'Cowrie', sensor: 'hive-1' });
  assert.equal(matches({ honeypot: 'cowrie' }, normalizeFilter({ honeypot: ' Cowrie' })), true);
});
