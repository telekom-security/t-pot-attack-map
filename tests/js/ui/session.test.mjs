// node --test — the browser session: per-IP records with LRU eviction and per-country aggregates.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../../../static/ui/session.mjs';

const traffic = (ip, extra = {}) => ({
  type: 'Traffic', src_ip: ip, iso_code: 'CN', country: 'China', ip_rep: 'Known Attacker',
  family: 'shell', protocol: 'SSH', dst_port: 22, honeypot: 'Cowrie', tpot_hostname: 'tpot-hive', ...extra,
});

function clocked(options = {}) {
  const clock = { t: 1000 };
  return { clock, session: createSession({ ...options, now: () => clock.t }) };
}

test('counts per IP with first and last seen', () => {
  const { clock, session } = clocked();
  session.add(traffic('203.0.113.47'));
  clock.t = 5000;
  session.add(traffic('203.0.113.47', { dst_port: 2222, honeypot: 'Honeytrap' }));
  assert.deepEqual(session.ip('203.0.113.47'), {
    count: 2, first: 1000, last: 5000, iso: 'CN', country: 'China', rep: 'Known Attacker',
    family: 'shell', protocol: 'SSH', port: 2222, honeypot: 'Honeytrap', sensor: 'tpot-hive',
  });
  session.add(traffic('2001:DB8::1'));
  assert.equal(session.ip('2001:db8::1').count, 1);
  assert.equal(session.ip('2001:DB8::1').count, 1);
  assert.equal(session.ip('198.51.100.1'), null);
});

test('the least recently seen IP is evicted above maxIps', () => {
  const { session } = clocked({ maxIps: 2 });
  session.add(traffic('10.0.0.1'));
  session.add(traffic('10.0.0.2'));
  session.add(traffic('10.0.0.1'));
  session.add(traffic('10.0.0.3'));
  assert.deepEqual(session.ips().sort(), ['10.0.0.1', '10.0.0.3']);
  assert.equal(session.ip('10.0.0.2'), null);
});

test('country sums services by port, sources and honeypots', () => {
  const { session } = clocked();
  session.add(traffic('10.0.0.1'));
  session.add(traffic('10.0.0.1'));
  session.add(traffic('10.0.0.2', { dst_port: 2222 }));
  session.add(traffic('10.0.0.3', { dst_port: 80, protocol: 'HTTP', family: 'web', honeypot: 'Tanner' }));
  session.add(traffic('10.0.0.9', { iso_code: 'DE', country: 'Germany' }));
  const cn = session.country('CN');
  assert.deepEqual([cn.iso, cn.name, cn.count], ['CN', 'China', 4]);
  assert.deepEqual(cn.services, [
    { port: 22, protocol: 'SSH', family: 'shell', count: 2 },
    { port: 2222, protocol: 'SSH', family: 'shell', count: 1 },
    { port: 80, protocol: 'HTTP', family: 'web', count: 1 },
  ]);
  assert.deepEqual(cn.sources[0], { ip: '10.0.0.1', rep: 'Known Attacker', count: 2 });
  assert.deepEqual(cn.honeypots, [{ name: 'Cowrie', count: 3 }, { name: 'Tanner', count: 1 }]);
  assert.equal(session.country('cn').count, 4);
  assert.equal(session.country('DE').count, 1);
  assert.equal(session.country('FR'), null);
});

test('country lists keep their top 10', () => {
  const { session } = clocked();
  for (let port = 1; port <= 12; port++) {
    for (let i = 0; i < port; i++) session.add(traffic(`10.0.${port}.${i}`, { dst_port: port, protocol: 'OTHER', family: 'other' }));
  }
  const services = session.country('CN').services;
  assert.equal(services.length, 10);
  assert.deepEqual([services[0].port, services[9].port], [12, 3]);
  assert.equal(session.country('CN').sources.length, 10);
});

test('junk is ignored and clear empties the session', () => {
  const { session } = clocked();
  for (const bad of [null, 'x', {}, traffic('<script>'), traffic('')]) session.add(bad);
  assert.deepEqual(session.ips(), []);
  session.add(traffic('10.0.0.1', { iso_code: 'evil', dst_port: 'x', country: '\u0000', honeypot: 5 }));
  assert.deepEqual(
    (({ iso, country, port, honeypot }) => ({ iso, country, port, honeypot }))(session.ip('10.0.0.1')),
    { iso: null, country: null, port: null, honeypot: '5' },
  );
  assert.equal(session.country('EV'), null);
  session.clear();
  assert.deepEqual(session.ips(), []);
  assert.equal(session.ip('10.0.0.1'), null);
});

test('add takes the time it was seen, never later than now (the cache seeds the session)', () => {
  const { clock, session } = clocked();
  clock.t = 10000;
  session.add(traffic('203.0.113.47'), 2000);
  session.add(traffic('203.0.113.47'), 4000);
  session.add(traffic('198.51.100.1'), 99999);
  assert.deepEqual((({ count, first, last }) => ({ count, first, last }))(session.ip('203.0.113.47')),
    { count: 2, first: 2000, last: 4000 });
  assert.equal(session.ip('198.51.100.1').last, 10000);
  session.add(traffic('192.0.2.1'), NaN);
  assert.equal(session.ip('192.0.2.1').last, 10000);
});
