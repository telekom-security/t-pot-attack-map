// node --test — the band and sparkline geometry: shared scale, paths, end point, axis ticks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedMax, linePath, areaPath, endPoint, axisTicks } from '../../../static/ui/charts.mjs';

test('sharedMax spans both series and is at least 1', () => {
  assert.equal(sharedMax([1, 5], [7, 2]), 7);
  assert.equal(sharedMax([], []), 1);
  assert.equal(sharedMax([0, null], [NaN]), 1);
  assert.equal(sharedMax(null, [3]), 3);
});

test('linePath maps values onto the box with one decimal', () => {
  assert.equal(linePath([0, 10], 100, 50, { max: 10 }), 'M0 48L100 2');
  assert.equal(linePath([0, 0, 0], 100, 50), 'M0 48L50 48L100 48');
  assert.equal(linePath([0, 1, 2], 10, 11, { max: 3 }), 'M0 9L5 6.7L10 4.3');
  assert.equal(linePath([0, null, 10], 10, 10, { max: 10, pad: 0 }), 'M0 10L5 10L10 0');
  assert.equal(linePath([], 100, 50), '');
  assert.equal(linePath(null, 100, 50), '');
});

test('areaPath closes the line along the bottom edge', () => {
  const area = areaPath([0, 10], 100, 50, { max: 10 });
  assert.equal(area, 'M0 48L100 2L100 50L0 50Z');
  assert.ok(area.endsWith('Z'));
  assert.equal(areaPath([], 100, 50), '');
});

test('endPoint is the last value', () => {
  assert.deepEqual(endPoint([0, 10], 100, 50, { max: 10 }), { x: 100, y: 2 });
  assert.equal(endPoint([], 100, 50), null);
});

const AT = new Date(2026, 10, 27, 13, 42, 3).getTime();

function checkTicks(ticks, unit, step) {
  const last = ticks.at(-1);
  assert.deepEqual(last, { x: 1, label: 'now' });
  const inner = ticks.slice(0, -1);
  assert.ok(inner.length >= 2, `expected inner ticks, got ${JSON.stringify(ticks)}`);
  for (let i = 0; i < inner.length; i++) {
    assert.ok(inner[i].x >= 0 && inner[i].x < 1);
    if (i) assert.ok(inner[i].x > inner[i - 1].x);
    const parts = inner[i].label.split(':').map(Number);
    if (unit === 'h') assert.deepEqual([parts[0] % step, parts[1]], [0, 0]);
    if (unit === 'min') assert.equal(parts[1] % step, 0);
    if (unit === 's') assert.equal(parts[2] % step, 0);
  }
}

test('axisTicks fall on round local times and end with now', () => {
  checkTicks(axisTicks('24h', AT, 48), 'h', 6);
  checkTicks(axisTicks('1h', AT, 60), 'min', 15);
  checkTicks(axisTicks('1m', AT, 30), 's', 15);
  assert.deepEqual(axisTicks('24h', AT, 48).slice(0, -1).map((t) => t.label), ['18:00', '00:00', '06:00']);
  assert.deepEqual(axisTicks('7d', AT, 48), []);
});

test('axisTicks places a tick by its distance from now', () => {
  const ticks = axisTicks('24h', AT, 48);
  const sixAm = new Date(2026, 10, 27, 6, 0, 0).getTime();
  const span = 47 * 1800 * 1000;
  assert.equal(ticks.at(-2).x, Math.round((1 - (AT - sixAm) / span) * 1000) / 1000);
});
