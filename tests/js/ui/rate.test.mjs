// node --test — the live rate: events per minute over a sliding window, extrapolated in the first window.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRate } from '../../../static/ui/rate.mjs';

const T0 = 1_000_000;

function clocked() {
  const clock = { t: T0 };
  const rate = createRate({ now: () => clock.t });
  return { clock, rate };
}

test('30 events in a full minute give 30', () => {
  const { rate } = clocked();
  for (let s = 1; s < 60; s += 2) rate.add(T0 + s * 1000);
  assert.equal(rate.perMinute(T0 + 60000), 30);
});

test('the first window extrapolates after 10 s', () => {
  const { rate } = clocked();
  for (let s = 0; s < 20; s += 2) rate.add(T0 + s * 1000);
  assert.equal(rate.perMinute(T0 + 20000), 30);
  const early = clocked().rate;
  for (let s = 0; s < 5; s++) early.add(T0 + s * 1000);
  assert.equal(early.perMinute(T0 + 5000), 5);
});

test('events older than the window drop out', () => {
  const { rate } = clocked();
  for (let s = 1; s < 60; s += 2) rate.add(T0 + s * 1000);
  assert.equal(rate.perMinute(T0 + 90000), 15);
  assert.equal(rate.perMinute(T0 + 120000), 0);
});

test('add and perMinute default to the clock; clear restarts the first window', () => {
  const { clock, rate } = clocked();
  clock.t = T0 + 30000;
  rate.add();
  rate.add();
  clock.t = T0 + 60000;
  assert.equal(rate.perMinute(), 2);
  clock.t = T0 + 200000;
  rate.clear();
  assert.equal(rate.perMinute(), 0);
  for (let s = 0; s < 20; s += 2) rate.add(T0 + 200000 + s * 1000);
  clock.t = T0 + 220000;
  assert.equal(rate.perMinute(), 30);
  rate.add(NaN);
  assert.equal(rate.perMinute(), 30);
});
