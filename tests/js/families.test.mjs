// node --test — protocol families: one table for Python and the browser (spec §6.1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FAMILIES,
  FAMILY_BY_PROTOCOL,
  FAMILY_IDS,
  familyColor,
  familyLabel,
  familyOf,
  isFamily,
} from '../../static/families.mjs';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/family_by_protocol.json', import.meta.url)));

test('FAMILY_BY_PROTOCOL equals the Python catalog', () => {
  assert.deepEqual({ ...FAMILY_BY_PROTOCOL }, fixture);
  assert.equal(Object.getPrototypeOf(FAMILY_BY_PROTOCOL), null);
  assert.ok(Object.isFrozen(FAMILY_BY_PROTOCOL));
});

test('ids, labels and colours are the spec table', () => {
  assert.deepEqual(FAMILY_IDS, [
    'shell', 'web', 'files', 'desktop', 'data', 'ics', 'mail', 'network', 'vpn', 'voice', 'cloud', 'other',
  ]);
  assert.deepEqual(FAMILIES.map((f) => [f.id, f.label, f.color]), [
    ['shell', 'Remote shell', '#E20074'],
    ['web', 'Web', '#5B9CC4'],
    ['files', 'Files & directory', '#ECEFF9'],
    ['desktop', 'Remote desktop', '#E89BC2'],
    ['data', 'Databases', '#F4B400'],
    ['ics', 'ICS, IoT & medical', '#3FA34D'],
    ['mail', 'Mail', '#A77CFF'],
    ['network', 'Network services', '#35C8BC'],
    ['vpn', 'VPN & Proxy', '#FF805A'],
    ['voice', 'Voice & Messaging', '#65B7F0'],
    ['cloud', 'Containers & Cloud', '#D8BD55'],
    ['other', 'Other', '#7A7A85'],
  ]);
  assert.ok(Object.isFrozen(FAMILY_IDS) && Object.isFrozen(FAMILIES));
  assert.ok(FAMILIES.every((f) => Object.isFrozen(f)));
  for (const f of FAMILIES) {
    assert.equal(familyColor(f.id), f.color);
    assert.equal(familyLabel(f.id), f.label);
    assert.ok(isFamily(f.id));
  }
});

test('familyOf prefers a valid family, then the protocol, then other', () => {
  assert.equal(familyOf({ family: 'web', protocol: 'SSH' }), 'web');
  assert.equal(familyOf({ protocol: 'ssh' }), 'shell');
  assert.equal(familyOf({ family: '<img src=x>', protocol: 'RDP' }), 'desktop');
  assert.equal(familyOf({ protocol: 'nope' }), 'other');
  assert.equal(familyOf({}), 'other');
  assert.equal(familyOf(null), 'other');
  assert.equal(familyOf(undefined), 'other');
  assert.equal(familyOf({ protocol: { toString: 1, valueOf: 1 } }), 'other');
  assert.equal(familyOf({ protocol: ['SSH'] }), 'other');
});

test('lookups read own entries only', () => {
  for (const p of ['constructor', '__proto__', 'toString', 'hasOwnProperty'])
    assert.equal(familyOf({ protocol: p }), 'other', p);
  assert.equal(familyOf({ family: 'constructor' }), 'other');
  assert.equal(isFamily('__proto__'), false);
  assert.equal(isFamily(undefined), false);
  assert.equal(familyColor('__proto__'), '#7A7A85');
  assert.equal(familyLabel('toString'), 'Other');
});
