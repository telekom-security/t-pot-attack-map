// node --test — the committed dark basemap follows the T-Pot 24.04.2 tokens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dark = JSON.parse(readFileSync(new URL('../../static/styles/dark.json', import.meta.url), 'utf8'));
const layer = (id) => dark.layers.find((l) => l.id === id);
const symbols = dark.layers.filter((l) => l.type === 'symbol');

test('dark style uses the T-Pot tokens', () => {
  assert.equal(layer('background').paint['background-color'], '#000000');
  assert.equal(layer('earth').paint['fill-color'], '#010E15');
  assert.equal(layer('water').paint['fill-color'], '#000000');
  const boundaries = dark.layers.filter((l) => l.id.startsWith('boundaries'));
  assert.equal(boundaries.length, 2);
  for (const l of boundaries) assert.equal(l.paint['line-color'], '#014463', l.id);
  assert.ok(symbols.length > 0);
  for (const l of symbols) {
    assert.equal(l.paint['text-color'], '#97B4D3', l.id);
    assert.ok(['#000000', '#010E15'].includes(l.paint['text-halo-color']), `${l.id} halo ${l.paint['text-halo-color']}`);
  }
});

test('labels start at zoom 3', () => {
  for (const l of symbols) assert.ok(l.minzoom >= 3, `${l.id} minzoom ${l.minzoom}`);
  assert.equal(layer('water_waterway_label').minzoom, 13);
});

test('honeycomb water sits right above the water fill', () => {
  const ids = dark.layers.map((l) => l.id);
  assert.equal(ids.indexOf('water_honeycomb'), ids.indexOf('water') + 1);
  const comb = layer('water_honeycomb');
  assert.equal(comb.paint['fill-pattern'], 'honeycomb');
  assert.equal(comb['source-layer'], 'water');
  assert.deepEqual(comb.filter, layer('water').filter);
});

test('no style references a remote host', () => {
  for (const name of ['dark', 'light']) {
    const style = JSON.parse(readFileSync(new URL(`../../static/styles/${name}.json`, import.meta.url), 'utf8'));
    delete style.sources.protomaps.attribution;
    assert.ok(!JSON.stringify(style).includes('http'), `${name}.json`);
  }
});
