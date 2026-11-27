// node --test — the country and source card models, and the Top panel's footer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { countryModel, sourceModel } from '../../../static/ui/card.mjs';
import { footText } from '../../../static/ui/top-panel.mjs';
import { sanitizePulse } from '../../../static/ui/pulse-view.mjs';
import { AT, wirePulse } from './pulse-fixture.mjs';

const pulse = sanitizePulse(wirePulse());
const local = {
  iso: 'DE', name: 'Germany', count: 40,
  services: [{ port: 22, protocol: 'SSH', family: 'shell', count: 30 }, { port: 80, protocol: 'HTTP', family: 'web', count: 10 }],
  sources: [{ ip: '198.51.100.7', rep: 'Mass Scanner', count: 25 }],
  honeypots: [{ name: 'Cowrie', count: 30 }, { name: 'Tanner', count: 10 }],
};

test('a country in the Pulse details gets the complete card', () => {
  const m = countryModel({ iso: 'CN', pulse, range: '24h' });
  assert.equal(m.name, 'China');
  assert.deepEqual(m.lead, { value: '500', text: 'attacks in the last 24 hours' });
  assert.equal(m.share, '50.0 % of all');
  assert.deepEqual(m.change, { text: '+25 %', sign: 'up', vs: 'vs previous 24 h' });
  assert.equal(m.spark.slots.length, 48);
  assert.deepEqual(m.services.map((s) => [s.protocol, s.port, s.family, s.shareText]),
    [['SSH', 22, 'shell', '80.0 %'], ['HTTP', 80, 'web', '20.0 %']]);
  assert.equal(m.sourcesTitle, 'Top sources from China');
  assert.deepEqual(m.sources, [{ ip: '203.0.113.47', rep: 'known attacker', countText: '300' }]);
  assert.deepEqual(m.honeypots, [{ name: 'Cowrie', shareText: '90.0 %' }, { name: 'Dionaea', shareText: '10.0 %' }]);
  assert.equal(m.moreHoneypots, 0);
  assert.equal(m.only, 'Only China on the map');
  assert.ok(m.kibana.startsWith('/kibana/'));
  assert.equal(m.note, null);
  assert.equal(m.empty, null);
});

test('the card lists at most six services, three sources and four honeypots', () => {
  const many = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  const p = sanitizePulse(wirePulse({
    details: {
      CN: {
        previous: 400, slots: [1, 2],
        services: many(9, (i) => ({ port: 1000 + i, protocol: 'TCP', family: 'other', count: 10 })),
        sources: many(5, (i) => ({ ip: `203.0.113.${i + 1}`, rep: null, count: 10 })),
        honeypots: many(7, (i) => ({ name: `Pot${i}`, count: 10 })),
      },
    },
  }));
  const m = countryModel({ iso: 'CN', pulse: p, range: '24h' });
  assert.equal(m.services.length, 6);
  assert.equal(m.sources.length, 3);
  assert.equal(m.sources[0].rep, null);
  assert.equal(m.honeypots.length, 4);
  assert.equal(m.moreHoneypots, 3);
});

test('a country outside the details: its count, then what this session saw, and says so', () => {
  const m = countryModel({ iso: 'DE', pulse, local, range: '24h' });
  assert.deepEqual(m.lead, { value: '200', text: 'attacks in the last 24 hours' });
  assert.equal(m.share, '20.0 % of all');
  assert.equal(m.change, null);
  assert.equal(m.spark, null);
  assert.deepEqual(m.services.map((s) => s.shareText), ['75.0 %', '25.0 %']);
  assert.deepEqual(m.sources, [{ ip: '198.51.100.7', rep: 'mass scanner', countText: '25' }]);
  assert.deepEqual(m.honeypots, [{ name: 'Cowrie', shareText: '75.0 %' }, { name: 'Tanner', shareText: '25.0 %' }]);
  assert.equal(m.note, 'From this browser session only \u00B7 the full numbers are in Kibana');
  assert.equal(m.empty, null);

  const bare = countryModel({ iso: 'DE', pulse, range: '24h' });
  assert.equal(bare.lead.value, '200');
  assert.deepEqual([bare.services, bare.sources, bare.honeypots], [[], [], []]);
  assert.equal(bare.note, 'The breakdown is in Kibana');

  const seenOnly = countryModel({ iso: 'DE', pulse: null, local, range: '24h' });
  assert.deepEqual(seenOnly.lead, { value: '40', text: 'attacks seen in this browser session' });
  assert.equal(seenOnly.share, null);
});

test('no count and no session data: no attacks in the range, or no numbers yet', () => {
  const m = countryModel({ iso: 'FR', pulse, range: '1h' });
  assert.equal(m.name, 'France');
  assert.equal(m.lead, null);
  assert.equal(m.empty, 'No attacks from France in the last hour');
  assert.equal(m.only, 'Only France on the map');
  assert.ok(m.kibana.includes('now-1h'));
  assert.equal(countryModel({ iso: 'FR', pulse: null, range: '24h' }).empty, 'Waiting for the first numbers');
});

test('the name: the given one, then the Pulse, then the session, then the browser, then the code', () => {
  assert.equal(countryModel({ iso: 'CN', name: 'Volksrepublik', pulse }).name, 'Volksrepublik');
  assert.equal(countryModel({ iso: 'CN', name: '   ', pulse }).name, 'China');
  assert.equal(countryModel({ iso: 'DE', local: { ...local, name: 'Deutschland' } }).name, 'Deutschland');
  assert.equal(countryModel({ iso: 'JP' }).name, 'Japan');
  assert.equal(countryModel({ iso: 'XX' }).name, 'XX');
  assert.equal(countryModel({ iso: 'ZZ' }).name, 'ZZ');
  assert.equal(countryModel({ iso: 'CN', name: 'x'.repeat(200), pulse }).name.length, 64);
});

test('a country card needs a valid code', () => {
  for (const iso of [null, 'de', 'DEU', '', 42, '__proto__']) assert.equal(countryModel({ iso, pulse }), null);
});

test('the source card: from the 24h Pulse, else from the session', () => {
  const info = { rank: 1, count: 9412, iso: 'CN', country: 'China', rep: 'Known Attacker' };
  assert.deepEqual(sourceModel({ ip: '203.0.113.47', info24h: info, range: '1h' }), {
    kind: 'source', ip: '203.0.113.47', rep: 'known attacker', iso: 'CN', country: 'China', range: '1h',
    day: { value: '9,412 attacks', rank: '\u00B7 top source no. 1' },
    note: 'Not seen on the map in this session',
  });
  const seen = { count: 3, iso: 'de', country: 'Germany', rep: 'unknown' };
  const m = sourceModel({ ip: '2001:db8::1', seen });
  assert.equal(m.ip, '2001:db8::1');
  assert.deepEqual([m.iso, m.country, m.rep, m.day], ['DE', 'Germany', null, null]);
  assert.equal(m.note, 'Not on the map right now \u00B7 seen 3 \u00D7 in this session');
  assert.equal(sourceModel({ ip: '10.0.0.1' }).country, 'Unknown');
  for (const ip of [null, '', 'not an ip', 42]) assert.equal(sourceModel({ ip }), null);
});

test('the Top panel footer: the lists age since the Pulse computed them', () => {
  const entry = { pulse, receivedAt: AT };
  assert.equal(footText(entry, AT), 'updated 12 s ago \u00B7 every 60 s');
  assert.equal(footText(entry, AT + 5000), 'updated 17 s ago \u00B7 every 60 s');
  assert.equal(footText({ pulse: { ...pulse, lists_at: null }, receivedAt: AT }, AT + 3000), 'updated 3 s ago \u00B7 every 60 s');
  assert.equal(footText({ pulse: { ...pulse, range: '1m' }, receivedAt: AT }, AT), 'updated 12 s ago \u00B7 every 10 s');
  assert.equal(footText(null, AT), 'waiting for the first numbers');
});
