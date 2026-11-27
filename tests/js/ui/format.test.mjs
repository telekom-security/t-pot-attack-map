// node --test — UI formatting: numbers, shares, change, ago, date and clock, flags, capped text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fmt, share, change, ago, dateLine, clock, timeOfDay, flagSrc, cap, eventDate } from '../../../static/ui/format.mjs';

const DASH = '\u2013';

test('fmt groups finite numbers and gives a dash for anything else', () => {
  assert.equal(fmt(412857), '412,857');
  assert.equal(fmt(0), '0');
  for (const bad of [NaN, '12', null, undefined, Infinity, -Infinity, {}, [1]]) assert.equal(fmt(bad), DASH);
});

test('share has one decimal, a floor for tiny shares and a dash without a usable total', () => {
  assert.equal(share(415, 1000), '41.5 %');
  assert.equal(share(1, 2000), '<0.1 %');
  assert.equal(share(0, 1000), '0.0 %');
  for (const [count, total] of [[5, 0], [0, 0], [NaN, 10], ['1', 10], [-1, 10], [1, Infinity], [1, '10']]) {
    assert.equal(share(count, total), DASH, `${count}/${total}`);
  }
});

test('change matches the landing page', () => {
  assert.deepEqual(change(106, 100), { text: '+6 %', sign: 'up' });
  assert.deepEqual(change(97, 100), { text: '\u22123 %', sign: 'down' });
  assert.deepEqual(change(100, 100), { text: '\u00B10 %', sign: 'level' });
  assert.deepEqual(change(5, 0), { text: 'new', sign: 'up' });
  assert.deepEqual(change(0, 0), { text: DASH, sign: 'level' });
  for (const [now, before] of [['5', 1], [5, null], [NaN, 1], [-1, 5], [5, -1]]) {
    assert.deepEqual(change(now, before), { text: DASH, sign: 'level' }, `${now}/${before}`);
  }
});

test('ago counts seconds, minutes, hours and then days', () => {
  assert.equal(ago(12_000), '12 s ago');
  assert.equal(ago(4 * 60_000), '4 min ago');
  assert.equal(ago(3 * 3_600_000), '3 h ago');
  assert.equal(ago(47 * 3_600_000), '47 h ago');
  assert.equal(ago(49 * 3_600_000), '2 days ago');
  assert.equal(ago(-5_000), '0 s ago');
  for (const bad of [NaN, Infinity, '12', null]) assert.equal(ago(bad), DASH);
});

test('dateLine, clock and timeOfDay use the landing formats', () => {
  assert.equal(dateLine(new Date(2026, 10, 27)), 'Fri, 27 Nov 2026');
  assert.equal(clock(new Date(2026, 0, 1, 9, 5, 7)), '09:05');
  assert.equal(timeOfDay(new Date(2026, 0, 1, 13, 42, 7)), '13:42:07');
  for (const bad of [new Date(NaN), null, '2026-01-01', 0]) {
    assert.equal(dateLine(bad), DASH);
    assert.equal(clock(bad), DASH);
    assert.equal(timeOfDay(bad), DASH);
  }
});

test('flagSrc accepts two upper-case letters only', () => {
  assert.equal(flagSrc('DE'), 'static/flags/DE.svg');
  for (const bad of ['de', 'DEU', '../x', 'D1', '', null, undefined, {}, ['DE']]) {
    assert.equal(flagSrc(bad), 'static/flags/XX.svg', String(bad));
  }
});

test('cap removes control characters, cuts to n and refuses objects', () => {
  assert.equal(cap('a\u0000b\u001Fc\u007Fd\u0085e'), 'abcde');
  assert.equal(cap('x'.repeat(200)).length, 128);
  assert.equal(cap('abcdef', 3), 'abc');
  assert.equal(cap('\u{1F600}\u{1F600}', 1), '\u{1F600}');
  assert.equal(cap(42), '42');
  for (const bad of [{}, [1], null, undefined]) assert.equal(cap(bad), '');
});

test('eventDate reads event_time as UTC, else the receive time, else the fallback', () => {
  assert.equal(eventDate({ event_time: '2026-11-27 12:34:56' }, 0).getTime(), Date.UTC(2026, 10, 27, 12, 34, 56));
  assert.equal(eventDate({ event_time: '2026-11-27T12:34:56' }, 0).getTime(), Date.UTC(2026, 10, 27, 12, 34, 56));
  assert.equal(eventDate({ event_time: 'yesterday', timestamp: 5000 }, 0).getTime(), 5000);
  assert.equal(eventDate({ event_time: '2026-13-45 99:99:99' }, 7000).getTime(), 7000);
  for (const bad of [null, 'x', {}, { timestamp: NaN }, { timestamp: '12' }]) assert.equal(eventDate(bad, 9000).getTime(), 9000);
});
