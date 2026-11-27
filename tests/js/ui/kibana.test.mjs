// node --test — Kibana Discover links: validated values only, the exact URL shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KIBANA_FIELDS, discoverUrl } from '../../../static/ui/kibana.mjs';

test('the exact Discover URL for a country', () => {
  assert.equal(discoverUrl('country', 'DE', '24h'),
    "/kibana/app/discover#/?_g=(time:(from:now-24h,to:now))&_a=(dataSource:(dataViewId:'logstash-*',type:dataView),query:(language:kuery,query:'geoip.country_code2%3A%22DE%22'))");
});

test('each kind queries its field over the range', () => {
  assert.equal(KIBANA_FIELDS.sensor, 't-pot_hostname');
  assert.ok(discoverUrl('src', '2001:db8::1', '1h').includes("from:now-1h,to:now"));
  assert.ok(discoverUrl('src', '2001:db8::1', '1h').endsWith("query:'src_ip%3A%222001%3Adb8%3A%3A1%22'))"));
  assert.ok(discoverUrl('port', 22, '1m').includes("query:'dest_port%3A%2222%22'"));
  assert.ok(discoverUrl('port', '8080', '24h').includes('dest_port%3A%228080%22'));
  assert.ok(discoverUrl('honeypot', 'Cowrie', '24h').includes('type%3A%22Cowrie%22'));
  assert.ok(discoverUrl('sensor', 'tpot-hive_1.lab', '24h').includes('t-pot_hostname%3A%22tpot-hive_1.lab%22'));
});

test('anything unvalidated gives no link', () => {
  const bad = [
    ['honeypot', 'a"b'], ['honeypot', "a'b"], ['honeypot', 'a b'], ['honeypot', 'x'.repeat(65)], ['sensor', ''],
    ['src', 'javascript:alert(1)'], ['src', 42], ['port', 0], ['port', 65536], ['port', 22.5], ['port', '22a'],
    ['country', 'de'], ['country', 'DEU'], ['evil', 'x'], ['toString', 'x'],
  ];
  for (const [kind, value] of bad) assert.equal(discoverUrl(kind, value, '24h'), null, `${kind} ${value}`);
  assert.equal(discoverUrl('country', 'DE', '7d'), null);
});
