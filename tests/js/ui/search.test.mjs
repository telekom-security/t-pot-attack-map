// node --test — the search: IPs, ISO codes and country names, ports and protocols, honeypots and sensors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../../../static/ui/search.mjs';
import { sanitizePulse } from '../../../static/ui/pulse-view.mjs';
import { createSession } from '../../../static/ui/session.mjs';
import { wirePulse } from './pulse-fixture.mjs';

const names = new Intl.DisplayNames(['en'], { type: 'region' });
const regionName = (iso) => names.of(iso);

function context(overrides = {}) {
  const session = createSession();
  session.add({ src_ip: '198.51.100.7', iso_code: 'BR', country: 'Brazil', dst_port: 23, protocol: 'TELNET' });
  return { pulse: sanitizePulse(wirePulse(overrides)), session, regionName };
}

test('an unknown IP gives one source with the Kibana note', () => {
  assert.deepEqual(search('1.2.3.4', context()), [{ kind: 'source', value: '1.2.3.4', label: '1.2.3.4', note: 'not seen · open in Kibana' }]);
  assert.deepEqual(search(' ::1 ', context()).map((r) => [r.kind, r.value]), [['source', '::1']]);
});

test('a known IP carries its Pulse or session note', () => {
  const top = search('203.0.113.47', context());
  assert.equal(top.length, 1);
  assert.equal(top[0].note, 'China · top source no. 1');
  const v6 = search('2001:DB8::1', context());
  assert.deepEqual([v6[0].value, v6[0].note], ['2001:db8::1', 'Germany · top source no. 2']);
  assert.equal(search('198.51.100.7', context())[0].note, 'Brazil · 1 × in this session');
});

test('two letters give the ISO country, text matches country names', () => {
  assert.deepEqual(search('de', context())[0], { kind: 'country', value: 'DE', label: 'Germany', note: '200 attacks' });
  assert.deepEqual(search('germ', context())[0], { kind: 'country', value: 'DE', label: 'Germany', note: '200 attacks' });
  assert.deepEqual(search('fr', context())[0], { kind: 'country', value: 'FR', label: 'France', note: 'no attacks in the last 24 hours' });
  assert.equal(search('xx', context()).some((r) => r.kind === 'country'), false);
  const nameless = context({ countries: [{ iso: 'DE', count: 200 }] });
  assert.equal(search('germ', nameless)[0].label, 'Germany');
});

test('a port number gives one port, a protocol name its service rows', () => {
  assert.deepEqual(search('22', context()), [{ kind: 'port', value: 22, label: 'SSH 22', note: '500 attacks' }]);
  assert.deepEqual(search('8443', context()), [{ kind: 'port', value: 8443, label: 'Port 8443', note: 'not in the top services' }]);
  assert.deepEqual(search('ssh', context()).map((r) => [r.kind, r.value, r.label]), [['port', 22, 'SSH 22'], ['port', 2222, 'SSH 2222']]);
});

test('names match honeypots and sensors, prefix first', () => {
  assert.deepEqual(search('cow', context())[0], { kind: 'honeypot', value: 'Cowrie', label: 'Cowrie', note: '600 attacks' });
  assert.deepEqual(search('HIVE', context())[0], { kind: 'sensor', value: 'tpot-hive', label: 'tpot-hive', note: '1,000 attacks' });
  const types = [{ name: 'ADBHoney', count: 9 }, { name: 'Honeytrap', count: 1 }];
  assert.deepEqual(search('honey', context({ types })).map((r) => r.value), ['Honeytrap', 'ADBHoney']);
});

test('names match every country regionName knows, not only the Pulse rows', () => {
  assert.deepEqual(search('swed', context())[0], { kind: 'country', value: 'SE', label: 'Sweden', note: 'no attacks in the last 24 hours' });
  assert.equal(search('kosovo', context())[0]?.value, 'XK');
  for (const q of ['european', 'united nations', 'unknown region', 'pseudo', 'outlying oceania']) {
    assert.equal(search(q, context()).some((r) => r.kind === 'country'), false, q);
  }
  // a Pulse row under another name keeps its count when the region name matches
  const renamed = context({ countries: [{ iso: 'CZ', name: 'Czech Republic', count: 7 }] });
  assert.deepEqual(search('czechia', renamed)[0], { kind: 'country', value: 'CZ', label: 'Czechia', note: '7 attacks' });
  assert.equal(search('germ', { pulse: null })[0]?.kind, undefined);
});

test('deprecated region aliases (DD, UK, SU, YU, CS) never shadow the current code', () => {
  const countries = (q) => search(q, context()).filter((r) => r.kind === 'country').map((r) => r.value);
  assert.deepEqual(countries('germany'), ['DE']);
  assert.deepEqual(countries('united kingdom'), ['GB']);
  assert.deepEqual(countries('russia'), ['RU']);
  assert.deepEqual(countries('serbia'), ['RS']);
});

test('at most eight results; empty and junk queries give none', () => {
  const countries = 'ABCDEFGHIJ'.split('').map((c, i) => ({ iso: `A${c}`, name: `Land ${c}`, count: 10 - i }));
  assert.equal(search('land', context({ countries })).length, 8);
  for (const q of ['', '   ', null, undefined, 42, {}]) assert.deepEqual(search(q, context()), []);
  assert.deepEqual(search('cow', { pulse: null, session: null }), []);
  assert.deepEqual(search('1.2.3.4', {}).length, 1);
});
