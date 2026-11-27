// node --test — wall mode: the Top tab rotation and the burn-in shift.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextTab, burnInOffset, ROTATE_MS, SHIFT_EVERY_MS } from '../../../static/ui/wall.mjs';

test('the Top tab rotates through the tabs on screen and wraps', () => {
  const all = ['countries', 'sources', 'services', 'honeypots', 'sensors'];
  assert.equal(nextTab(all, 'countries'), 'sources');
  assert.equal(nextTab(all, 'sensors'), 'countries');
  assert.equal(nextTab(all.slice(0, 4), 'honeypots'), 'countries');
  assert.equal(nextTab(all, 'nope'), 'countries');
  assert.equal(nextTab([], 'countries'), null);
  assert.equal(ROTATE_MS, 15000);
});

test('the burn-in offset stays within 4 px, holds for a window and moves on the next', () => {
  const seen = new Set();
  for (let w = 0; w < 40; w += 1) {
    const t = w * SHIFT_EVERY_MS;
    const { x, y } = burnInOffset(t);
    assert.ok(Number.isInteger(x) && Number.isInteger(y) && Math.abs(x) <= 4 && Math.abs(y) <= 4, `${x},${y}`);
    assert.deepEqual(burnInOffset(t + SHIFT_EVERY_MS - 1), { x, y });
    assert.notDeepEqual(burnInOffset(t + SHIFT_EVERY_MS), { x, y });
    seen.add(`${x},${y}`);
  }
  assert.ok(seen.size > 4);
  assert.deepEqual(burnInOffset(NaN), { x: 0, y: 0 });
  assert.deepEqual(burnInOffset(-1), burnInOffset(-1));
});
