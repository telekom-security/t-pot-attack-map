// node --test — renderer assertions of HANDOFF-v2 §9.3/§9.4 and §11 WP5.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AttackRenderer,
  calcMidpoint,
  arcIntensityFromSeed,
  bendFromSeed,
  easeCubicInOut,
  quadraticPoint,
  withAlpha,
  ARC_INTENSITY_MIN, ARC_INTENSITY_MAX,
  MAX_EVENTS, TRAVEL_MS, LIFETIME_MS, TRAIL_SAMPLES,
  LINE_WIDTH, OTHER_LINE_WIDTH, GLOW_BLUR, FLASH_MS, FALLBACK_COLOR,
} from '../../static/attack-renderer.mjs';

// ---- pure presentation maths (3.0.1 calcMidpoint parity) --------------------

test('calcMidpoint reproduces the 3.0.1 formula exactly (horizontal line)', () => {
  // x1=0,y1=0 -> x2=100,y2=0: radian=0, r=sqrt(100)=10, offset = ±(0, r*i)
  assert.deepEqual(calcMidpoint(0, 0, 100, 0, true, 5), { x: 50, y: -50 });
  assert.deepEqual(calcMidpoint(0, 0, 100, 0, false, 5), { x: 50, y: 50 });
  // deterministic and endpoint-order-normalised like 3.0.1's swap block
  assert.deepEqual(calcMidpoint(100, 0, 0, 0, true, 5), calcMidpoint(0, 0, 100, 0, true, 5));
});

test('calcMidpoint scales with sqrt of the deltas, not linearly', () => {
  const off = (d) => Math.abs(calcMidpoint(0, 0, d, 0, false, 5).y);
  // 4x the distance doubles (not quadruples) the offset — allow the floor()
  assert.ok(Math.abs(off(400) - 2 * off(100)) <= 1, `sqrt scaling: ${off(100)} vs ${off(400)}`);
});

test('calcMidpoint stays finite for vertical and steep lines', () => {
  for (const [x2, y2] of [[0, 100], [1, 100], [-1, -100]]) {
    const m = calcMidpoint(0, 0, x2, y2, true, 7.5);
    assert.ok(Number.isFinite(m.x) && Number.isFinite(m.y), `finite for ${x2},${y2}`);
  }
});

test('quadraticPoint returns the endpoints exactly', () => {
  const p0 = { x: 3, y: 4 }, c = { x: 100, y: -50 }, p1 = { x: -7, y: 9 };
  assert.deepEqual(quadraticPoint(p0, c, p1, 0), { x: 3, y: 4 });
  assert.deepEqual(quadraticPoint(p0, c, p1, 1), { x: -7, y: 9 });
});

// ---- test doubles -----------------------------------------------------------

function spyCtx() {
  const calls = [];
  const ctx = new Proxy({}, {
    get(_, prop) {
      if (prop === '__calls') return calls;
      if (prop === 'createLinearGradient') {
        return (...args) => {
          const gradient = { args, stops: [], addColorStop(o, c) { this.stops.push([o, c]); } };
          calls.push([prop, ...args]);
          return gradient;
        };
      }
      return (...args) => { calls.push([prop, ...args]); };
    },
    set(_, prop, value) { calls.push(['set:' + prop, value]); return true; },
  });
  return ctx;
}

function fakeCanvas(ctx) {
  return { width: 800, height: 600, style: {}, getContext: () => ctx };
}

// Linear "projection": x depends on lng relative to a movable centre.
function stubMap(centerLng = 0, extra = {}) {
  const m = {
    ...extra,
    _centerLng: centerLng,
    getCenter: () => ({ lng: m._centerLng, lat: 0 }),
    getContainer: () => ({ clientWidth: 800, clientHeight: 600 }),
    project: ([lng, lat]) => ({ x: (lng - m._centerLng) * 4 + 400, y: 300 - lat * 4 }),
    on: () => {},
  };
  return m;
}

function makeRenderer(map, t0 = 0) {
  let now = t0;
  const r = new AttackRenderer({ clock: () => now });
  r.attach(map, { canvas: fakeCanvas(spyCtx()) });
  return { r, setNow: (t) => { now = t; } };
}

const EVENT = (over = {}) => ({
  id: 1,
  src: { lng: 10, lat: 50 },
  dst: { lng: 30, lat: 40 },
  color: '#FF9800',
  protocol: 'SSH',
  spawnedAt: 0,
  seed: 1,
  ...over,
});

const ops = (r) => r.ctx.__calls.map((c) => c[0]);

// ---- phase behaviour ---------------------------------------------------------

test('travel phase draws source ring, trail and head dot', () => {
  const { r } = makeRenderer(stubMap());
  r.spawn(EVENT());
  r.ctx.__calls.length = 0;
  r.renderFrame(300); // mid-travel
  const o = ops(r);
  assert.ok(o.includes('clearRect'));
  assert.ok(o.includes('stroke'), 'ring + trail strokes');
  assert.ok(o.includes('moveTo') && o.includes('lineTo'), 'trail path');
  assert.ok(o.includes('fill'), 'head dot');
});

test('fade phase keeps the completed trail (fading) plus the impact ring — no head dot', () => {
  const { r } = makeRenderer(stubMap());
  r.spawn(EVENT());
  r.ctx.__calls.length = 0;
  r.renderFrame(1000); // fade/impact phase (700-1400)
  const calls = r.ctx.__calls;
  const o = ops(r);
  assert.ok(o.includes('stroke'), 'impact ring + fading trail stroke');
  assert.ok(o.includes('lineTo'), 'the COMPLETED trail stays visible while fading (3.0.1 parity)');
  assert.ok(!o.includes('fill'), 'no head dot after travel');
  // the fading trail runs at reduced opacity (0.8 -> 0, cubicInOut)
  const alphas = calls.filter((c) => c[0] === 'set:globalAlpha').map((c) => c[1]);
  const fadeAlpha = 0.8 * (1 - easeCubicInOut((1000 - TRAVEL_MS) / (LIFETIME_MS - TRAVEL_MS)));
  assert.ok(alphas.some((a) => Math.abs(a - fadeAlpha) < 1e-9), `fade alpha ${fadeAlpha} applied`);
  // the trail's last point is exactly the projected destination
  const lineTos = calls.filter((c) => c[0] === 'lineTo');
  const last = lineTos[lineTos.length - 1];
  const D = stubMap().project([EVENT().dst.lng, EVENT().dst.lat]);
  assert.ok(Math.abs(last[1] - D.x) < 1e-9 && Math.abs(last[2] - D.y) < 1e-9, 'trail ends at the destination');
});

test('impact ring starts at the head-dot radius (6 -> 50, 3.0.1 parity)', () => {
  const { r } = makeRenderer(stubMap());
  r.spawn(EVENT());
  r.ctx.__calls.length = 0;
  r.renderFrame(TRAVEL_MS); // first impact frame
  const arcs = r.ctx.__calls.filter((c) => c[0] === 'arc');
  assert.ok(arcs.some((c) => Math.abs(c[3] - 6) < 1e-9), `ring starts at r=6 (got radii ${arcs.map((c) => c[3])})`);
});

test('near travel end the trail reaches the destination and nothing vanishes early', () => {
  const { r } = makeRenderer(stubMap());
  r.spawn(EVENT());
  // one frame just before the phase boundary, one just after
  for (const t of [TRAVEL_MS - 1, TRAVEL_MS + 1]) {
    r.ctx.__calls.length = 0;
    r.renderFrame(t);
    assert.ok(ops(r).includes('lineTo'), `trail drawn at t=${t}`);
  }
});

test('arcIntensityFromSeed: deterministic, in [2.5, 7.5], 3.0.1-wide spread', () => {
  for (const seed of [0, 1, 2, 42, 999999, 2147483647]) {
    const a = arcIntensityFromSeed(seed);
    assert.equal(a, arcIntensityFromSeed(seed), 'deterministic');
    assert.ok(a >= ARC_INTENSITY_MIN && a <= ARC_INTENSITY_MAX, `in range: ${a}`);
  }
  const seeds = Array.from({ length: 20 }, (_, i) => i + 1);
  const vals = seeds.map(arcIntensityFromSeed);
  const spread = Math.max(...vals) - Math.min(...vals);
  assert.ok(spread > 2.5, `20 consecutive seeds span > half the 3.0.1 range (got ${spread})`);
});

test('bendFromSeed: real coin flip, NOT the parity of the sequential counter', () => {
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
  const flips = seeds.map(bendFromSeed);
  assert.deepEqual(flips, seeds.map(bendFromSeed), 'deterministic');
  assert.ok(flips.includes(true) && flips.includes(false), 'both sides occur');
  // regression for the seed % 2 bug: consecutive event counters must not
  // strictly alternate up/down/up/down like 3.0.1 never did
  const parity = seeds.map((s) => s % 2 === 1);
  const antiParity = parity.map((p) => !p);
  assert.ok(
    flips.some((f, i) => f !== parity[i]) && flips.some((f, i) => f !== antiParity[i]),
    `strictly alternating flips: ${flips}`,
  );
});

test('head runs by arc length, not by Bézier parameter (3.0.1 parity)', () => {
  const map = stubMap();
  const { r } = makeRenderer(map);
  r.spawn(EVENT());
  // pick t so that easeCircleIn(t/TRAVEL_MS) = 0.5  ->  t = TRAVEL_MS * sqrt(0.75)
  const t = TRAVEL_MS * Math.sqrt(0.75);
  r.ctx.__calls.length = 0;
  r.renderFrame(t);
  const partial = r.ctx.__calls.filter((c) => c[0] === 'lineTo' || c[0] === 'moveTo').map((c) => [c[1], c[2]]);
  r.ctx.__calls.length = 0;
  r.renderFrame(1000); // fade phase draws the full curve
  const full = r.ctx.__calls.filter((c) => c[0] === 'lineTo' || c[0] === 'moveTo').map((c) => [c[1], c[2]]);
  const len = (pts) => pts.reduce((acc, p, i) => i ? acc + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0, 0);
  const ratio = len(partial) / len(full);
  assert.ok(Math.abs(ratio - 0.5) < 0.02, `drawn length ratio ${ratio} ≈ eased progress 0.5`);
});

test('events self-expire after the 1.4 s lifetime', () => {
  const { r } = makeRenderer(stubMap());
  r.spawn(EVENT());
  r.renderFrame(LIFETIME_MS + 1);
  assert.equal(r.queue.length, 0);
});

test('identical endpoints: rings only, no trail, no NaN', () => {
  const { r } = makeRenderer(stubMap());
  r.spawn(EVENT({ dst: { lng: 10, lat: 50 } }));
  r.ctx.__calls.length = 0;
  r.renderFrame(300);
  const calls = r.ctx.__calls;
  assert.ok(!calls.some((c) => c[0] === 'lineTo'), 'no trail');
  for (const c of calls) for (const a of c.slice(1)) {
    if (typeof a === 'number') assert.ok(Number.isFinite(a), `NaN in ${c[0]}`);
  }
});

test('non-finite projection results are skipped', () => {
  const map = stubMap();
  map.project = () => ({ x: NaN, y: NaN });
  const { r } = makeRenderer(map);
  r.spawn(EVENT());
  r.ctx.__calls.length = 0;
  r.renderFrame(300);
  assert.ok(!ops(r).includes('stroke'), 'nothing drawn for a non-finite projection');
});

test(`the ${MAX_EVENTS}-event cap drops the oldest event`, () => {
  const { r } = makeRenderer(stubMap());
  for (let i = 0; i < MAX_EVENTS + 5; i++) r.spawn(EVENT({ id: i }));
  assert.equal(r.queue.length, MAX_EVENTS);
  assert.equal(r.queue[0].event.id, 5, 'oldest dropped');
  assert.equal(r.queue.at(-1).event.id, MAX_EVENTS + 4);
});

// ---- world-copy continuity (§9.3): centres 170 -> 179 -> 181 -> 190 ----------

test('worldCopyOffsetLng is frozen at spawn; projected midpoint moves continuously', () => {
  const map = stubMap(170);
  const { r } = makeRenderer(map);
  // route mean 0 (src -10, dst 10) — the classic half-world-threshold case
  r.spawn(EVENT({ src: { lng: -10, lat: 0 }, dst: { lng: 10, lat: 0 } }));
  const frozen = r.queue[0].worldCopyOffsetLng;

  const midAt = (centerLng) => {
    map._centerLng = centerLng;
    const re = r.queue[0];
    const S = map.project([re.event.src.lng + re.worldCopyOffsetLng, 0]);
    const D = map.project([re.dstLng + re.worldCopyOffsetLng, 0]);
    return (S.x + D.x) / 2;
  };

  let prevMid = midAt(170);
  for (const c of [179, 181, 190]) {
    const mid = midAt(c);
    assert.equal(r.queue[0].worldCopyOffsetLng, frozen, 'offset never recomputed');
    // continuous: a 360° copy jump would move the midpoint by 360*4 = 1440 px
    assert.ok(Math.abs(mid - prevMid) < 100,
      `midpoint jumped ${Math.abs(mid - prevMid)} px between centres`);
    prevMid = mid;
  }
});

test('no antimeridian crossing (3.0.1 parity): HK -> SF stays on the visible map', () => {
  // Europe-centred view (10°): the arc must run WESTWARDS across the map to
  // the visible destination pin at -122°, never eastwards out of the frame
  // to an unwrapped +238° copy (the reported bug).
  const map = stubMap(10);
  const { r } = makeRenderer(map);
  r.spawn(EVENT({ src: { lng: 114, lat: 22 }, dst: { lng: -122, lat: 37 } }));
  const re = r.queue[0];
  assert.equal(re.dstLng, -122, 'destination longitude is used raw, never unwrapped');
  assert.equal(re.worldCopyOffsetLng, 0);
  const S = map.project([re.event.src.lng + re.worldCopyOffsetLng, 22]);
  const D = map.project([re.dstLng + re.worldCopyOffsetLng, 37]);
  assert.ok(D.x < S.x, `arc runs westwards over the map (S.x=${S.x}, D.x=${D.x})`);
});

test('a newly spawned event picks the copy nearest the CURRENT centre', () => {
  const map = stubMap(365); // one world to the east
  const { r } = makeRenderer(map);
  r.spawn(EVENT({ src: { lng: -10, lat: 0 }, dst: { lng: 10, lat: 0 } }));
  assert.equal(r.queue[0].worldCopyOffsetLng, 360);
});

test('clear() empties the queue and wipes the canvas', () => {
  const { r } = makeRenderer(stubMap());
  r.spawn(EVENT());
  r.clear();
  assert.equal(r.queue.length, 0);
  assert.ok(ops(r).includes('clearRect'));
});

// ---- family styling, reduced motion and globe mode --------------------------

const trailStroke = (calls) => {
  const start = calls.findIndex((c) => c[0] === 'moveTo');
  return calls.findIndex((c, i) => i > start && c[0] === 'stroke');
};
const lastSet = (calls, end, prop) => calls.slice(0, end).filter((c) => c[0] === 'set:' + prop).at(-1)?.[1];
const alphasOf = (calls) => calls.filter((c) => c[0] === 'set:globalAlpha').map((c) => c[1]);

test('trail is a gradient from transparent at the source to the colour at the head', () => {
  const map = stubMap();
  const { r } = makeRenderer(map);
  r.spawn(EVENT({ color: '#E20074' }));
  r.ctx.__calls.length = 0;
  r.renderFrame(300);
  const calls = r.ctx.__calls;
  const i = trailStroke(calls);
  const style = lastSet(calls, i, 'strokeStyle');
  assert.deepEqual(style?.stops, [[0, 'rgba(226,0,116,0)'], [1, '#E20074']]);
  const S = map.project([EVENT().src.lng, EVENT().src.lat]);
  assert.deepEqual(style.args.slice(0, 2), [S.x, S.y], 'gradient starts at the projected source');
  const tip = calls.slice(0, i).filter((c) => c[0] === 'lineTo').at(-1);
  assert.deepEqual(style.args.slice(2), [tip[1], tip[2]], 'gradient ends at the head');
  assert.equal(lastSet(calls, i, 'lineWidth'), LINE_WIDTH);
});

test('the head glows in flight; shadowBlur is reset after it', () => {
  const { r } = makeRenderer(stubMap());
  r.spawn(EVENT({ color: '#5B9CC4' }));
  r.ctx.__calls.length = 0;
  r.renderFrame(300);
  const calls = r.ctx.__calls;
  const fillAt = calls.findIndex((c) => c[0] === 'fill');
  assert.equal(lastSet(calls, fillAt, 'shadowBlur'), GLOW_BLUR);
  assert.equal(lastSet(calls, fillAt, 'shadowColor'), '#5B9CC4');
  assert.equal(calls.slice(fillAt + 1).find((c) => c[0] === 'set:shadowBlur')?.[1], 0);
});

test('"other" arcs are thinner and never glow', () => {
  for (const t of [300, 1000]) {
    const { r } = makeRenderer(stubMap());
    r.spawn(EVENT({ family: 'other', color: '#7A7A85' }));
    r.ctx.__calls.length = 0;
    r.renderFrame(t);
    const calls = r.ctx.__calls;
    assert.equal(lastSet(calls, trailStroke(calls), 'lineWidth'), OTHER_LINE_WIDTH, `trail width at ${t} ms`);
    assert.ok(!calls.some((c) => c[0] === 'set:shadowBlur' && c[1] > 0), `no glow at ${t} ms`);
  }
});

test('reduced motion: one static flash of the whole arc, no head, no rings, gone after FLASH_MS', () => {
  const { r } = makeRenderer(stubMap());
  r.spawn(EVENT({ id: 'before' }));
  r.setReducedMotion(true);
  assert.ok(!r.queue[0].flash, 'events spawned before the switch keep animating');
  r.queue.length = 0;
  r.spawn(EVENT());
  r.ctx.__calls.length = 0;
  r.renderFrame(0);
  let calls = r.ctx.__calls;
  assert.equal(calls.filter((c) => c[0] === 'lineTo').length, TRAIL_SAMPLES);
  assert.ok(!calls.some((c) => c[0] === 'arc'), 'no head, no rings');
  assert.ok(alphasOf(calls).includes(0.8));
  const style = lastSet(calls, trailStroke(calls), 'strokeStyle');
  assert.deepEqual(style?.stops, [[0, 'rgba(255,152,0,0)'], [1, '#FF9800']]);
  r.ctx.__calls.length = 0;
  r.renderFrame(300);
  assert.ok(alphasOf(r.ctx.__calls).includes(0.4));
  r.renderFrame(FLASH_MS);
  assert.equal(r.queue.length, 0);

  r.spawn(EVENT({ dst: { lng: 10, lat: 50 } }));   // identical endpoints
  r.ctx.__calls.length = 0;
  r.renderFrame(FLASH_MS + 100);
  calls = r.ctx.__calls;
  assert.ok(!calls.some((c) => c[0] === 'stroke' || c[0] === 'arc'), 'identical endpoints draw nothing');
});

test('globe: no world-copy offset; routes to the far side fade at the horizon', () => {
  const map = stubMap(400, { transform: { isLocationOccluded: ({ lng }) => lng > 20 } });
  const { r } = makeRenderer(map);
  r.setGlobe(true);
  r.spawn(EVENT());
  assert.equal(r.queue[0].worldCopyOffsetLng, 0);
  r.ctx.__calls.length = 0;
  r.renderFrame(TRAVEL_MS);
  assert.ok(ops(r).includes('stroke'), 'visible source section remains visible');
  assert.ok(!ops(r).includes('arc'), 'hidden destination has no impact ring');
  const end = r.ctx.__calls.filter((call) => call[0] === 'lineTo').at(-1);
  assert.ok(Math.abs(end[1] - map.project([20, 45]).x) < 1e-5, 'the line stops at the horizon');
  assert.equal(r.queue.length, 1);

  // MapLibre 6.6 keeps the transform under map._camera, not map.transform
  const v6 = makeRenderer(stubMap(400, { _camera: { transform: { isLocationOccluded: ({ lng }) => lng > 20 } } })).r;
  v6.setGlobe(true);
  v6.spawn(EVENT());
  v6.ctx.__calls.length = 0;
  v6.renderFrame(300);
  assert.ok(ops(v6).includes('stroke'), 'horizon clipping also reads map._camera.transform');

  // without transform.isLocationOccluded nothing counts as occluded
  const plain = makeRenderer(stubMap(400)).r;
  plain.setGlobe(true);
  plain.spawn(EVENT());
  plain.ctx.__calls.length = 0;
  plain.renderFrame(300);
  assert.ok(ops(plain).includes('stroke'));
});

test('globe: a hidden source and a route crossing the visible hemisphere start and stop at horizons', () => {
  const hiddenSourceMap = stubMap(400, { transform: { isLocationOccluded: ({ lng }) => lng < 20 } });
  const hiddenSource = makeRenderer(hiddenSourceMap).r;
  hiddenSource.setGlobe(true);
  hiddenSource.spawn(EVENT());
  hiddenSource.ctx.__calls.length = 0;
  hiddenSource.renderFrame(300);
  const start = hiddenSource.ctx.__calls.find((call) => call[0] === 'moveTo');
  assert.ok(start && Math.abs(start[1] - hiddenSourceMap.project([20, 45]).x) < 1e-5);
  const rings = hiddenSource.ctx.__calls.filter((call) => call[0] === 'arc');
  assert.equal(rings.length, 1);
  assert.equal(rings[0][3], 6, 'a clipped source has only the travelling head, not a source ring');

  const crossingMap = stubMap(400, { transform: { isLocationOccluded: ({ lng }) => lng < 20 || lng > 25 } });
  const crossing = makeRenderer(crossingMap).r;
  crossing.setGlobe(true);
  crossing.spawn(EVENT());
  crossing.ctx.__calls.length = 0;
  crossing.renderFrame(TRAVEL_MS);
  const lines = crossing.ctx.__calls.filter((call) => call[0] === 'lineTo');
  assert.ok(lines.length > 0);
  assert.ok(Math.abs(lines.at(-1)[1] - crossingMap.project([25, 42.5]).x) < 1e-5,
    'a route between two hidden endpoints is clipped to its visible segment');
});

test('withAlpha parses #RRGGBB and falls back for anything else', () => {
  assert.equal(withAlpha('#5B9CC4', 0.5), 'rgba(91,156,196,0.5)');
  assert.equal(withAlpha('red', 1), 'rgba(122,122,133,1)');
  assert.equal(withAlpha(undefined, 0), 'rgba(122,122,133,0)');
  assert.equal(FALLBACK_COLOR, '#7A7A85');
});

test('events with unusable coordinates are never queued', () => {
  const { r } = makeRenderer(stubMap());
  for (const over of [
    { src: { lng: NaN, lat: 0 } }, { dst: { lng: 10, lat: Infinity } }, { src: { lng: 10, lat: 95 } },
    { dst: { lng: 10, lat: -90.5 } }, { src: { lng: '10', lat: 50 } }, { dst: null }, { src: undefined },
  ]) r.spawn(EVENT(over));
  r.spawn(null);
  assert.equal(r.queue.length, 0);
  r.spawn(EVENT({ dst: { lng: 190, lat: 90 } }));   // a world copy and the pole are fine
  assert.equal(r.queue.length, 1);
});
