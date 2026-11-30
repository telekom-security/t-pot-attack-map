import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WIDGET_GRID, WIDGET_LAYOUT_KEY, WIDGET_LAYOUT_DEFAULTS, blockedMove, blockedResize, createWidgetLayout, findFreeSpot,
  loadWidgetLayout, overlapArea, sanitizeWidgetLayout, saveWidgetLayout, shrinkFit, snapPosition, snapSize,
} from '../../../static/ui/widget-layout.mjs';

function memory(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
  };
}

test('defaults include all live and analysis widgets', () => {
  const layout = loadWidgetLayout(memory());
  assert.deepEqual(layout, WIDGET_LAYOUT_DEFAULTS);
  assert.equal(layout.visible.hours, true);
  assert.equal(layout.folded.legend, false);
});

test('layout validation drops unknown ids and clamps persisted geometry', () => {
  const layout = sanitizeWidgetLayout({
    version: 1,
    visible: { feed: false, unknown: false },
    folded: { hours: true, unknown: true },
    grid: false,
    bounds: { feed: { x: -9, y: 12000, width: 100, height: 905 }, unknown: { x: 1, y: 1, width: 1, height: 1 } },
    analysisOrder: ['hours', 'hours', 'unknown'],
    analysisWide: { hours: false, unknown: true },
    analysisHeights: { hours: 999, unknown: 500 },
  });
  assert.equal(layout.visible.feed, false);
  assert.equal(Object.hasOwn(layout.visible, 'unknown'), false);
  // the grid is always on, and stored sizes come back in whole cells
  assert.equal(layout.grid, true);
  assert.deepEqual(layout.bounds.feed, { x: 0, y: 10000, width: 224, height: 912 });
  assert.deepEqual(layout.analysisOrder, ['hours', 'activity', 'sources', 'distribution', 'protocols', 'honeypots']);
  // analysis widgets always take their full size: sizes saved by earlier builds are dropped
  assert.equal(Object.hasOwn(layout, 'analysisWide'), false);
  assert.equal(Object.hasOwn(layout, 'analysisHeights'), false);
});

test('invalid, corrupt and unsupported storage is reported and uses defaults', () => {
  const errors = [];
  const onError = (error) => errors.push(error.message);
  assert.deepEqual(loadWidgetLayout(memory({ [WIDGET_LAYOUT_KEY]: '{bad' }), onError), WIDGET_LAYOUT_DEFAULTS);
  assert.deepEqual(loadWidgetLayout(memory({ [WIDGET_LAYOUT_KEY]: '{"version":99}' }), onError), WIDGET_LAYOUT_DEFAULTS);
  assert.deepEqual(loadWidgetLayout(memory({ [WIDGET_LAYOUT_KEY]: '{"version":1,"visible":false}' }), onError), WIDGET_LAYOUT_DEFAULTS);
  assert.equal(errors.length, 3);
  assert.equal(saveWidgetLayout({ setItem() { throw new Error('quota'); } }, WIDGET_LAYOUT_DEFAULTS, onError), false);
  assert.equal(errors.length, 4);
});

test('layout updates persist and reset restores defaults', () => {
  const storage = memory();
  const layout = createWidgetLayout(storage);
  layout.setVisible('feed', false);
  layout.setBounds('feed', { x: 24, y: 48, width: 600, height: 250 });
  layout.setAnalysisOrder(['hours', 'activity']);
  assert.equal(JSON.parse(storage.map.get(WIDGET_LAYOUT_KEY)).visible.feed, false);
  const restored = createWidgetLayout(storage);
  assert.equal(restored.get().visible.feed, false);
  assert.deepEqual(restored.get().bounds.feed, { x: 24, y: 48, width: 608, height: 256 });
  restored.reset();
  assert.deepEqual(restored.get(), WIDGET_LAYOUT_DEFAULTS);
});

test('legacy layouts migrate and widget placement persists independently of visibility', () => {
  const legacy = structuredClone(WIDGET_LAYOUT_DEFAULTS);
  delete legacy.placement;
  for (const id of ['activity', 'sources', 'distribution', 'protocols', 'honeypots', 'hours']) {
    delete legacy.bounds[id];
  }
  const storage = memory({ [WIDGET_LAYOUT_KEY]: JSON.stringify(legacy) });
  const layout = createWidgetLayout(storage);
  assert.equal(layout.get().placement.hours, 'analysis');
  layout.setPlacement('hours', 'both');
  assert.equal(layout.get().visible.hours, true);
  assert.equal(JSON.parse(storage.map.get(WIDGET_LAYOUT_KEY)).placement.hours, 'both');
  layout.setPlacement('hours', 'hidden');
  assert.equal(layout.get().visible.hours, false);
});

test('widget sizes snap to whole grid cells and positions to the grid or the far margin', () => {
  assert.equal(WIDGET_GRID, 16);
  assert.equal(snapSize(437, 96, 1000), 432);
  assert.equal(snapSize(441, 96, 1000), 448);
  // the limits round inwards, so a clamped size is still whole cells
  assert.equal(snapSize(50, 220, 1000), 224);
  assert.equal(snapSize(2000, 96, 1000), 992);
  // a 1450 px stage is no whole number of cells: near the right edge the widget docks with the 16 px margin
  assert.equal(snapPosition(900, 448, 1450), 896);
  assert.equal(snapPosition(984, 448, 1450), 986);
  assert.equal(snapPosition(5000, 448, 1450), 986);
  assert.equal(snapPosition(-40, 448, 1450), 16);
  // the bottom margin clears the map attribution
  assert.equal(snapPosition(470, 208, 700, 16, 28), 464);
  assert.equal(snapPosition(462, 208, 707, 16, 28), 464);
  assert.equal(snapPosition(469, 208, 707, 16, 28), 471);
  // a widget wider than the stage keeps the near margin
  assert.equal(snapPosition(300, 900, 800), 16);
});

test('several widgets placed at once are saved and announced once', () => {
  const storage = memory();
  const layout = createWidgetLayout(storage);
  let calls = 0;
  layout.subscribe(() => { calls += 1; });
  layout.setManyBounds({
    sources: { x: 352, y: 16, width: 272, height: 224 },
    honeypots: { x: 640, y: 16, width: 272, height: 224 },
  });
  assert.equal(calls, 1);
  const saved = JSON.parse(storage.map.get(WIDGET_LAYOUT_KEY)).bounds;
  assert.deepEqual(saved.sources, { x: 352, y: 16, width: 272, height: 224 });
  assert.deepEqual(saved.honeypots, { x: 640, y: 16, width: 272, height: 224 });
  // one bad entry keeps all of them out
  layout.setManyBounds({ sources: { x: 0, y: 0, width: 300, height: 300 }, nope: { x: 0, y: 0, width: 300, height: 300 } });
  assert.equal(calls, 1);
  assert.equal(layout.get().bounds.sources.width, 272);
});

test('a new widget goes to the nearest free cell, or covers as little as it can', () => {
  const size = { width: 272, height: 224 };
  const extent = { width: 1440, height: 700 };
  assert.equal(overlapArea({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 10, height: 10 }), 0);
  assert.equal(overlapArea({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 10, height: 10 }, 8), 80);
  assert.deepEqual(findFreeSpot(size, { x: 352, y: 16 }, [], extent), { x: 352, y: 16, free: true });
  // taken: the next cell keeps the 8 px gap to the widget already there
  const taken = [{ x: 352, y: 16, width: 272, height: 224 }];
  assert.deepEqual(findFreeSpot(size, { x: 352, y: 16 }, taken, extent), { x: 352, y: 256, free: true });
  // a full stage: the spot that covers the least
  const full = [{ x: 0, y: 0, width: 1440, height: 400 }];
  const spot = findFreeSpot(size, { x: 64, y: 16 }, full, { width: 1440, height: 600 });
  assert.equal(spot.free, false);
  assert.equal(spot.y, 600 - 28 - 224);
});

test('a dragged widget stops at a neighbour, slides along its edge and never jumps over it', () => {
  const extent = { width: 1440, height: 800 };
  const widget = { x: 16, y: 16, width: 256, height: 160 };
  const neighbour = [{ x: 400, y: 0, width: 200, height: 400 }];
  // the right edge stops 8 px short of the neighbour, on the last whole cell
  assert.deepEqual(blockedMove(widget, { x: 600, y: 16 }, neighbour, extent), { x: 128, y: 16 });
  // blocked on x, it still follows the pointer down along the neighbour's edge
  assert.deepEqual(blockedMove(widget, { x: 608, y: 208 }, neighbour, extent), { x: 128, y: 208 });
  // below the neighbour the way is clear again
  assert.deepEqual(blockedMove(widget, { x: 608, y: 608 }, neighbour, extent), { x: 608, y: 608 });
  // a thin neighbour is not tunnelled through by a fast pointer
  const thin = [{ x: 400, y: 0, width: 40, height: 400 }];
  assert.deepEqual(blockedMove(widget, { x: 1000, y: 16 }, thin, extent), { x: 128, y: 16 });
  // a widget that already overlaps may leave, but not go deeper
  const stuck = { ...widget, x: 300 };
  assert.deepEqual(blockedMove(stuck, { x: 16, y: 16 }, neighbour, extent), { x: 16, y: 16 });
  assert.deepEqual(blockedMove(stuck, { x: 500, y: 16 }, neighbour, extent), { x: 300, y: 16 });
});

test('a resized widget grows up to a neighbour, also when the far margin pushes it back', () => {
  const extent = { width: 1440, height: 800 };
  const widget = { x: 16, y: 16, width: 256, height: 160 };
  const neighbour = [{ x: 400, y: 0, width: 200, height: 400 }];
  assert.deepEqual(blockedResize(widget, { width: 592, height: 304 }, widget, neighbour, extent), { width: 368, height: 304 });
  // docked right, a wider widget grows to the left until it meets the neighbour there
  const docked = { x: 1168, y: 16, width: 256, height: 160 };
  const left = [{ x: 900, y: 0, width: 100, height: 400 }];
  assert.deepEqual(blockedResize(docked, { width: 640, height: 160 }, docked, left, extent), { width: 416, height: 160 });
});

test('an overlapping widget gets smaller where it is, keeping as much of itself as it can', () => {
  const feed = { x: 16, y: 500, width: 992, height: 240 };
  const least = { width: 400, height: 96 };
  const legend = [{ x: 801, y: 420, width: 560, height: 224 }];
  assert.deepEqual(shrinkFit(feed, least, legend), { ...feed, width: 768 });
  // a neighbour on the left: the right edge stays
  const controls = [{ x: 0, y: 480, width: 200, height: 100 }];
  assert.deepEqual(shrinkFit(feed, least, controls), { ...feed, x: 208, width: 800 });
  // a neighbour below: the panel gets shorter, not narrower
  const top = { x: 816, y: 16, width: 448, height: 448 };
  assert.deepEqual(shrinkFit(top, least, [{ x: 800, y: 310, width: 464, height: 262 }]), { ...top, height: 272 });
  assert.equal(shrinkFit(feed, { width: 900, height: 240 }, legend), null);
});
