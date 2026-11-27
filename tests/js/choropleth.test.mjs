// node --test — country shading from the Pulse `countries` list (spec decision 9).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHOROPLETH_RAMP,
  countryIntensities,
  rampColor,
  fillColorExpression,
  fillOpacityExpression,
} from '../../static/choropleth.mjs';

test('square-root scale relative to the largest country', () => {
  const m = countryIntensities([{ iso: 'US', count: 100 }, { iso: 'DE', count: 25 }]);
  assert.equal(m.get('US'), 1);
  assert.equal(m.get('DE'), 0.5);
});

test('invalid entries are dropped and duplicates summed', () => {
  const m = countryIntensities([
    { iso: 'XX', count: 9 }, { iso: 'us', count: 9 }, { iso: 'USA', count: 9 }, { iso: '', count: 9 }, { count: 9 },
    { iso: 'FR', count: 0 }, { iso: 'FR', count: -3 }, { iso: 'FR', count: NaN }, { iso: 'FR', count: '12' },
    { iso: 'FR', count: Infinity }, { iso: 'CN', count: 4 }, { iso: 'CN', count: 5 }, null]);
  assert.deepEqual([...m], [['CN', 1]]);
});

test('empty, all-invalid or non-array input gives an empty map', () => {
  for (const input of [[], [{ iso: 'XX', count: 1 }], null, {}, 'x', undefined, 42]) {
    const m = countryIntensities(input);
    assert.ok(m instanceof Map, String(input));
    assert.equal(m.size, 0, String(input));
  }
});

test('rampColor hits the stops and interpolates between them', () => {
  assert.equal(rampColor(0), '#010e15');
  assert.equal(rampColor(0.5), '#38001d');
  assert.equal(rampColor(1), '#73003f');
  assert.equal(rampColor(0.125), '#0f0712');
  for (const [t, hex] of CHOROPLETH_RAMP) assert.equal(rampColor(t), hex.toLowerCase());
});

test('rampColor clamps and treats NaN as 0', () => {
  assert.equal(rampColor(-1), '#010e15');
  assert.equal(rampColor(2), '#73003f');
  assert.equal(rampColor(NaN), '#010e15');
  for (const bad of [undefined, null, '0.5', {}]) assert.equal(rampColor(bad), '#010e15', String(bad));
  assert.equal(rampColor(Infinity), '#73003f');
});

test('expressions list every country once; empty input gives null', () => {
  const m = countryIntensities([{ iso: 'US', count: 100 }, { iso: 'DE', count: 25 }, { iso: 'US', count: 0 }]);
  assert.deepEqual(fillColorExpression(m),
    ['match', ['get', 'ISO_A2_EH'], 'US', '#73003f', 'DE', '#38001d', '#010e15']);
  assert.deepEqual(fillOpacityExpression(m), ['match', ['get', 'ISO_A2_EH'], ['US', 'DE'], 1, 0]);
  assert.equal(fillColorExpression(new Map()), null);
  assert.equal(fillOpacityExpression(new Map()), null);
  assert.equal(fillColorExpression(countryIntensities(null)), null);
});

test('sums that overflow to Infinity are capped, not dropped', () => {
  const m = countryIntensities([{ iso: 'US', count: 1e308 }, { iso: 'US', count: 1e308 }, { iso: 'DE', count: 1 }]);
  assert.equal(m.get('US'), 1);
  assert.ok(m.get('DE') > 0 && m.get('DE') < 1);
});
