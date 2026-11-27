// A wire-format Pulse (spec §7.1) for the UI model tests; totals add up so shares can be checked.

const series = (n, v) => Array.from({ length: n }, () => v);

export function wirePulse(overrides = {}) {
  return {
    type: 'Pulse',
    range: '24h',
    at: '2026-11-27T13:42:03Z',
    lists_at: '2026-11-27T13:41:51Z',
    every: 15,
    slot: 1800,
    total: 1000,
    previous: 800,
    slots: series(48, 20),
    previous_slots: series(48, 16),
    sources: 120,
    honeypots: 21,
    honeypots_known: 29,
    latest: '2026-11-27T13:42:01Z',
    types: [
      { name: 'Cowrie', count: 600, slots: series(48, 12) },
      { name: 'Dionaea', count: 250, slots: series(48, 5) },
      { name: 'Honeytrap', count: 150, slots: series(48, 3) },
    ],
    top_sources: [
      { ip: '203.0.113.47', country: 'China', iso: 'CN', rep: 'known attacker', count: 300 },
      { ip: '2001:DB8::1', country: 'Germany', iso: 'DE', rep: null, count: 100 },
    ],
    countries: [
      { iso: 'CN', name: 'China', count: 500 },
      { iso: 'US', name: 'United States', count: 300 },
      { iso: 'DE', name: 'Germany', count: 200 },
    ],
    services: [
      { port: 22, protocol: 'SSH', family: 'shell', count: 500 },
      { port: 80, protocol: 'HTTP', family: 'web', count: 250 },
      { port: 445, protocol: 'SMB', family: 'files', count: 150 },
      { port: 2222, protocol: 'SSH', family: 'shell', count: 100 },
    ],
    families: [
      { id: 'shell', count: 600 }, { id: 'web', count: 250 }, { id: 'files', count: 150 },
      { id: 'desktop', count: 0 }, { id: 'data', count: 0 }, { id: 'ics', count: 0 }, { id: 'other', count: 0 },
    ],
    sensors: [{ name: 'tpot-hive', count: 1000, latest: '2026-11-27T13:42:01Z', lat: 50.11, lon: 8.68 }],
    details: {
      CN: {
        previous: 400,
        slots: series(48, 10),
        sources: [{ ip: '203.0.113.47', rep: 'known attacker', count: 300 }],
        services: [{ port: 22, protocol: 'SSH', family: 'shell', count: 400 }, { port: 80, protocol: 'HTTP', family: 'web', count: 100 }],
        honeypots: [{ name: 'Cowrie', count: 450 }, { name: 'Dionaea', count: 50 }],
      },
    },
    demo: false,
    ...overrides,
  };
}

export const AT = Date.parse('2026-11-27T13:42:03Z');
export const LATEST = Date.parse('2026-11-27T13:42:01Z');
