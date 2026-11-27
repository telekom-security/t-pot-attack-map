// node --test — the event cache: record shapes (new and the old dashboard's), the LocalStorage
// and memory fallbacks, retention, the cap and failing storage. IndexedDB is covered by smoke U12.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CACHE_LS_KEY, MAX_EVENTS, RETENTION_MS, toRecord, toTraffic, openCache,
} from '../../../static/ui/cache.mjs';

const T0 = Date.UTC(2026, 10, 27, 12);

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    failWrites: false,
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) {
      if (this.failWrites) {
        const err = new Error('The quota has been exceeded.');
        err.name = 'QuotaExceededError';
        throw err;
      }
      data.set(key, String(value));
    },
    removeItem(key) { data.delete(key); },
  };
}

const raw = (ls) => JSON.parse(ls.getItem(CACHE_LS_KEY));

const traffic = (ip, extra = {}) => ({
  type: 'Traffic', protocol: 'SSH', family: 'shell', color: '#E20074', iso_code: 'CN', honeypot: 'Cowrie',
  src_port: 51234, event_time: '2026-11-27 13:42:01', src_lat: 39.9, src_ip: ip, ip_rep: 'Known Attacker',
  dst_long: 8.7, continent_code: 'AS', dst_lat: 50.1, event_count: 7, country: 'China', src_long: 116.4,
  dst_port: 22, dst_ip: '10.0.0.5', dst_iso_code: 'DE', dst_country_name: 'Germany', tpot_hostname: 'tpot-hive',
  ...extra,
});

// flushMs: 0 writes on the next macrotask, so an awaited add() has reached the storage
async function opened(ls, clock = { t: T0 }) {
  const cache = await openCache({ indexedDB: undefined, localStorage: ls, now: () => clock.t, flushMs: 0 });
  return { cache, clock };
}

test('a record keeps the Traffic fields and reads back as Traffic', () => {
  const t = traffic('203.0.113.47', { id: 99 });
  const rec = toRecord(t, 5000);
  assert.deepEqual([rec.source_ip, rec.timestamp, rec.cached_at, rec.color, rec.event_count], ['203.0.113.47', 5000, 5000, '#E20074', 7]);
  assert.equal('id' in rec, false);
  const { color, id, ...rest } = t;
  assert.deepEqual(toTraffic(rec), { ...rest, timestamp: 5000 });
});

test('a legacy dashboard record reads as Traffic', () => {
  const legacy = {
    ip: '203.0.113.47', source_ip: '203.0.113.47', src_ip: '203.0.113.47', ip_rep: 'Known Attacker',
    tpot_hostname: 'tpot-hive', color: '#E20074', country: 'China', country_code: 'CN', iso_code: 'CN',
    protocol: 'SSH', honeypot: 'Cowrie', port: 22, dst_port: 22, destination_ip: '10.0.0.5', destination_port: 22,
    dst_country_name: 'Germany', dst_iso_code: 'DE', destination_country: 'Germany', destination_country_code: 'DE',
    source_lat: 39.9, source_lng: 116.4, destination_lat: 50.1, destination_lng: 8.7,
    timestamp: 1000, event_time: '2026-11-27 13:42:01', cached_at: 1000, id: 4,
  };
  const t = toTraffic(legacy);
  assert.deepEqual(
    [t.type, t.src_ip, t.iso_code, t.src_lat, t.src_long, t.dst_lat, t.dst_long, t.dst_port, t.dst_ip, t.ip_rep, t.family],
    ['Traffic', '203.0.113.47', 'CN', 39.9, 116.4, 50.1, 8.7, 22, '10.0.0.5', 'Known Attacker', 'shell'],
  );
  assert.deepEqual([t.honeypot, t.tpot_hostname, t.country, t.dst_iso_code, t.timestamp], ['Cowrie', 'tpot-hive', 'China', 'DE', 1000]);
  const aliases = toTraffic({
    ip: '2001:DB8::1', country_code: 'DE', source_lat: 1, source_long: 2, destination_lat: 3, destination_long: 4,
    port: 3389, destination_ip: '10.0.0.6', ip_reputation: 'Mass Scanner', protocol: 'RDP',
  });
  assert.deepEqual(
    [aliases.src_ip, aliases.iso_code, aliases.src_long, aliases.dst_long, aliases.dst_port, aliases.dst_ip, aliases.ip_rep, aliases.family],
    ['2001:db8::1', 'DE', 2, 4, 3389, '10.0.0.6', 'Mass Scanner', 'desktop'],
  );
  assert.equal(toTraffic({ ip: '1.2.3.4', reputation: 'Bot' }).ip_rep, 'Bot');
});

test('strings pass cap and a record without a source IP is skipped', () => {
  const t = toTraffic(toRecord(traffic('1.2.3.4', { honeypot: `Cow\u0000rie${'x'.repeat(300)}`, src_lat: 'north' }), 1));
  assert.equal(t.honeypot.length, 128);
  assert.ok(t.honeypot.startsWith('Cowrie'));
  assert.equal(t.src_lat, null);
  for (const bad of [null, 'x', {}, { country: 'China' }, { src_ip: 5 }, { src_ip: '<script>' }, { ip: '' }]) {
    assert.equal(toTraffic(bad), null);
  }
});

test('localStorage fallback stores, returns newest first and keeps 24 h', async () => {
  const ls = fakeStorage();
  const { cache, clock } = await opened(ls);
  assert.equal(cache.kind, 'localstorage');
  await cache.add(traffic('1.1.1.1'));
  clock.t += 1000;
  await cache.add(traffic('2.2.2.2'));
  assert.deepEqual((await cache.recent(10)).map((e) => e.src_ip), ['2.2.2.2', '1.1.1.1']);
  assert.equal((await cache.recent(1)).length, 1);
  clock.t = T0 + RETENTION_MS + 500;
  assert.deepEqual((await cache.recent(10)).map((e) => e.src_ip), ['2.2.2.2']);
  await cache.close();

  const again = await opened(ls, clock);
  const stored = raw(ls);
  assert.deepEqual(stored.events.map((e) => e.src_ip), ['2.2.2.2']);
  assert.deepEqual([stored.version, stored.lastCleanup], [1, clock.t]);
  await again.cache.close();
});

test('existing dashboard caches survive', async () => {
  const legacy = { ip: '203.0.113.9', country_code: 'CN', protocol: 'SSH', timestamp: T0 - 1000 };
  const ls = fakeStorage({ [CACHE_LS_KEY]: JSON.stringify({ events: [legacy], lastCleanup: T0 - 1000, version: 1 }) });
  const { cache } = await opened(ls);
  const [first] = await cache.recent(6);
  assert.deepEqual([first.src_ip, first.iso_code, first.family], ['203.0.113.9', 'CN', 'shell']);
  await cache.close();
});

test('the cap holds', async () => {
  const ls = fakeStorage();
  const { cache } = await opened(ls);
  for (let i = 0; i < MAX_EVENTS + 50; i++) cache.add(traffic(`10.0.${i >> 8}.${i & 255}`, { event_count: i }));
  const all = await cache.recent(MAX_EVENTS * 2);
  assert.equal(all.length, MAX_EVENTS);
  assert.equal(all[0].event_count, MAX_EVENTS + 49);
  await cache.close();
  const stored = raw(ls).events;
  assert.equal(stored.length, MAX_EVENTS);
  assert.equal(stored[0].event_count, 50);
});

test('corrupted localStorage JSON is reset, not thrown', async () => {
  for (const junk of ['{not json', '{"events": 5}', 'null', '[]']) {
    const ls = fakeStorage({ [CACHE_LS_KEY]: junk });
    const { cache } = await opened(ls);
    assert.equal(cache.kind, 'localstorage');
    assert.deepEqual(await cache.recent(6), []);
    assert.deepEqual(raw(ls).events, []);
    await cache.close();
  }
});

test('setItem throwing QuotaExceededError switches to memory', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const ls = fakeStorage();
  const { cache, clock } = await opened(ls);
  await cache.add(traffic('1.1.1.1'));
  ls.failWrites = true;
  clock.t += 1000;
  await cache.add(traffic('2.2.2.2'));
  assert.equal(cache.kind, 'memory');
  clock.t += 1000;
  await cache.add(traffic('3.3.3.3'));
  assert.deepEqual((await cache.recent(6)).map((e) => e.src_ip), ['3.3.3.3', '2.2.2.2', '1.1.1.1']);
  assert.equal(warn.mock.callCount(), 1);
  await cache.close();
});

test('no storage at all gives a memory cache', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const blocked = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); } };
  const readOnly = fakeStorage();
  readOnly.failWrites = true;
  for (const localStorage of [undefined, null, blocked, readOnly]) {
    const cache = await openCache({ localStorage, now: () => T0 });
    assert.equal(cache.kind, 'memory');
    await cache.add(traffic('1.1.1.1'));
    assert.equal((await cache.recent(6))[0].src_ip, '1.1.1.1');
    await cache.close();
  }
  const cache = await openCache();
  assert.equal(cache.kind, 'memory');
  await cache.close();
});

test('a failing IndexedDB falls back to localStorage', async () => {
  const broken = { open() { throw new Error('denied'); } };
  const cache = await openCache({ indexedDB: broken, localStorage: fakeStorage(), now: () => T0 });
  assert.equal(cache.kind, 'localstorage');
  await cache.close();
});

test('clear empties the store', async () => {
  const ls = fakeStorage();
  const { cache } = await opened(ls);
  await cache.add(traffic('1.1.1.1'));
  await cache.add(traffic('2.2.2.2'));
  await cache.clear();
  assert.deepEqual(await cache.recent(6), []);
  assert.deepEqual(raw(ls).events, []);
  await cache.close();
  const memory = await openCache({ now: () => T0 });
  await memory.add(traffic('1.1.1.1'));
  await memory.clear();
  assert.deepEqual(await memory.recent(6), []);
  await memory.close();
});
