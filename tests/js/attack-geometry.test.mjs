// node --test — exact geometry assertions of HANDOFF-v2 §9.3.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseWorldCopy,
  countryBounds,
  easeCircleIn,
  globeFitCamera,
  globeSpinAllowed,
  spinLongitude,
} from '../../static/attack-geometry.mjs';

// unwrapLongitude was removed with the 3.0.1 parity decision of 2026-09-01:
// routes are never unwrapped across the antimeridian; chooseWorldCopy now
// takes the raw destination longitude.

test('chooseWorldCopy keeps the shifted route mean within 180° of the centre', () => {
  for (const [srcLng, dstLng] of [[139.7, -121.9], [-10, 10], [170, -170]]) {
    for (const centerLng of [0, 350, -350, 710]) {
      const off = chooseWorldCopy(srcLng, dstLng, centerLng);
      const mean = (srcLng + dstLng) / 2 + off;
      assert.ok(Math.abs(centerLng - mean) <= 180,
        `src=${srcLng} dst=${dstLng} centre=${centerLng} off=${off} mean=${mean}`);
      assert.equal(Math.abs(off % 360), 0);
    }
  }
});

test('easeCircleIn endpoints are exact', () => {
  assert.equal(easeCircleIn(0), 0);
  assert.equal(easeCircleIn(1), 1);
  assert.ok(easeCircleIn(0.5) > 0 && easeCircleIn(0.5) < 1);
});

test('countryBounds of a polygon is the bounding box of its outer ring', () => {
  const g = { type: 'Polygon', coordinates: [[[5, 47], [15, 47], [15, 55], [5, 55], [5, 47]], [[8, 50], [9, 50], [9, 51], [8, 50]]] };
  assert.deepEqual(countryBounds(g), [[5, 47], [15, 55]]);
});

test('countryBounds of a multipolygon uses the largest polygon', () => {
  const square = (x, y, s) => [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]];
  const g = { type: 'MultiPolygon', coordinates: [square(170, 0, 1), square(0, 0, 10)] };
  assert.deepEqual(countryBounds(g), [[0, 0], [10, 10]]);
});

test('countryBounds rejects junk', () => {
  assert.equal(countryBounds(null), null);
  assert.equal(countryBounds({ type: 'Point', coordinates: [1, 2] }), null);
  assert.equal(countryBounds({ type: 'Polygon', coordinates: [] }), null);
  assert.equal(countryBounds({ type: 'MultiPolygon', coordinates: [] }), null);
  assert.equal(countryBounds({ type: 'Polygon', coordinates: [[[0, 0], [NaN, 1], [1, 1], [0, 0]]] }), null);
});

test('globeFitCamera fills 90 % of the shorter side without a camera distance', () => {
  for (const [w, h] of [[1600, 900], [390, 844]]) {
    const cam = globeFitCamera(w, h);
    const diameter = (512 * 2 ** cam.zoom) / (Math.PI * Math.cos((20 * Math.PI) / 180));
    assert.ok(Math.abs(diameter - 0.9 * Math.min(w, h)) < 0.5, `${w}x${h}: ${diameter}`);
    assert.deepEqual(cam.center, [10, 20]);
  }
});

test('globeFitCamera fills 90 % under the perspective camera', () => {
  // the silhouette of a sphere of radius R seen from D px above its surface
  for (const [w, h, D] of [[1600, 900, 1350], [390, 844, 1266], [1240, 480, 720]]) {
    const cam = globeFitCamera(w, h, D);
    const R = (512 * 2 ** cam.zoom) / (2 * Math.PI * Math.cos((20 * Math.PI) / 180));
    const silhouette = (2 * D * R) / Math.sqrt(D * D + 2 * D * R);
    assert.ok(Math.abs(silhouette - 0.9 * Math.min(w, h)) < 0.5, `${w}x${h} D=${D}: ${silhouette}`);
  }
});

test('globeFitCamera floors at zoom 0', () => {
  assert.equal(globeFitCamera(10, 10).zoom, 0);
});

// The Earth turns west to east, so its surface moves right: the view centre moves west.
test('spinLongitude moves the centre west at 1.5° per second and wraps into [-180, 180)', () => {
  assert.equal(spinLongitude(10, 100), 9.85);
  assert.equal(spinLongitude(-179.95, 100), 179.9);
  assert.equal(spinLongitude(-180, 0), -180);
});

test('spinLongitude caps a long frame gap (hidden tab) at 100 ms and ignores bad input', () => {
  assert.equal(spinLongitude(0, 60000), -0.15);
  assert.equal(spinLongitude(5, -50), 5);
  assert.equal(spinLongitude(5, NaN), 5);
  assert.equal(spinLongitude(NaN, 0), 0);
});

test('globeSpinAllowed: only a free globe 30 s after the last input', () => {
  const free = { globe: true, reducedMotion: false, paused: false, busy: false, idleMs: 30000 };
  assert.equal(globeSpinAllowed(free), true);
  assert.equal(globeSpinAllowed({ ...free, idleMs: 29999 }), false);
  for (const key of ['reducedMotion', 'paused', 'busy']) {
    assert.equal(globeSpinAllowed({ ...free, [key]: true }), false, key);
  }
  assert.equal(globeSpinAllowed({ ...free, globe: false }), false);
});
