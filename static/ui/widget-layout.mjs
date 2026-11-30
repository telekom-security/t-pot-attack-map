import { FAMILIES } from '../families.mjs';
import { setVar } from './dom.mjs';

export const WIDGET_LAYOUT_KEY = 'attack-map-widget-layout';
export const WIDGET_LAYOUT_VERSION = 1;

export const ANALYSIS_WIDGETS = Object.freeze(['activity', 'sources', 'distribution', 'protocols', 'honeypots', 'hours']);
export const LIVE_WIDGETS = Object.freeze(['countries', 'feed', 'legend', ...ANALYSIS_WIDGETS]);
const ORIGINAL_LIVE_WIDGETS = Object.freeze(['countries', 'feed', 'legend']);
export const ALL_WIDGETS = LIVE_WIDGETS;

// widgets always sit on this grid; app.css sizes the untouched widgets in whole cells too
export const WIDGET_GRID = 16;
// the far edges keep the near edges' margin (--inset); the bottom one clears the map attribution
const EDGE = 16;
const EDGE_BOTTOM = 28;
const MIN_HEIGHT = 96;
const MIN_WIDTH = Object.freeze({ legend: 224 });
// a widget that is placed keeps this much air to the others and to the map controls
const PLACE_GAP = 8;

export const WIDGET_LAYOUT_DEFAULTS = Object.freeze({
  version: WIDGET_LAYOUT_VERSION,
  visible: Object.freeze(Object.fromEntries(ALL_WIDGETS.map((id) => [id, true]))),
  folded: Object.freeze({
    feed: false, legend: false, activity: false, sources: false, distribution: false,
    protocols: false, honeypots: false, hours: false,
  }),
  // always on; kept in the stored shape so layouts stay readable by older releases
  grid: true,
  bounds: Object.freeze(Object.fromEntries(LIVE_WIDGETS.map((id) => [id, null]))),
  placement: Object.freeze(Object.fromEntries(ANALYSIS_WIDGETS.map((id) => [id, 'analysis']))),
  // the analysis drawer shows its widgets at full width and height, in this order
  analysisOrder: ANALYSIS_WIDGETS,
});

const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.getPrototypeOf(value) === Object.prototype;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const copy = (value) => JSON.parse(JSON.stringify(value));

function report(onError, message, cause = null) {
  const error = new Error(message, cause ? { cause } : undefined);
  if (typeof onError === 'function') onError(error);
  else console.warn('[widget-layout]', error);
}

function defaults() {
  return copy(WIDGET_LAYOUT_DEFAULTS);
}

/** A size in whole grid cells within [min, max]; the limits round inwards. */
export function snapSize(value, min, max) {
  const lo = Math.ceil(min / WIDGET_GRID) * WIDGET_GRID;
  const hi = Math.max(lo, Math.floor(max / WIDGET_GRID) * WIDGET_GRID);
  return clamp(Math.round(value / WIDGET_GRID) * WIDGET_GRID, lo, hi);
}

/** A position on the grid inside the margins, or flush with the far margin when that is nearer:
 *  the stage is rarely a whole number of cells, and a docked widget keeps the near-edge margin. */
export function snapPosition(value, size, extent, near = EDGE, far = EDGE) {
  const max = Math.max(near, extent - far - size);
  const wanted = clamp(value, near, max);
  const onGrid = clamp(Math.round(wanted / WIDGET_GRID) * WIDGET_GRID, near, max);
  return Math.abs(max - wanted) < Math.abs(onGrid - wanted) ? max : onGrid;
}

/** The area of a that lies on b grown by gap on every side. */
export function overlapArea(a, b, gap = 0) {
  const w = Math.min(a.x + a.width, b.x + b.width + gap) - Math.max(a.x, b.x - gap);
  const h = Math.min(a.y + a.height, b.y + b.height + gap) - Math.max(a.y, b.y - gap);
  return w > 0 && h > 0 ? w * h : 0;
}

function gridPositions(size, extent, near, far) {
  const max = Math.max(near, extent - far - size);
  const out = [];
  for (let v = near; v <= max; v += WIDGET_GRID) out.push(v);
  if (out[out.length - 1] !== max) out.push(max);
  return out;
}

/** The grid position nearest to preferred where a widget of size keeps PLACE_GAP clear of every
 *  obstacle; with no such position, the one that covers the least of them. -> { x, y, free } */
export function findFreeSpot(size, preferred, obstacles, extent) {
  let best = null;
  for (const y of gridPositions(size.height, extent.height, EDGE, EDGE_BOTTOM)) {
    for (const x of gridPositions(size.width, extent.width, EDGE, EDGE)) {
      const rect = { x, y, width: size.width, height: size.height };
      const covered = obstacles.reduce((sum, o) => sum + overlapArea(rect, o, PLACE_GAP), 0);
      const distance = Math.hypot(x - preferred.x, y - preferred.y);
      if (!best || covered < best.covered || (covered === best.covered && distance < best.distance)) {
        best = { x, y, covered, distance };
      }
    }
  }
  return { x: best.x, y: best.y, free: best.covered === 0 };
}

function boundsOf(value) {
  if (!plain(value) || !['x', 'y', 'width', 'height'].every((key) => finite(value[key]))) return null;
  // positions stay exact (a docked widget sits off the grid); the stage snaps them when shown
  return {
    x: Math.round(clamp(value.x, 0, 10000)),
    y: Math.round(clamp(value.y, 0, 10000)),
    width: snapSize(value.width, MIN_WIDTH.legend, 1600),
    height: snapSize(value.height, MIN_HEIGHT, 1200),
  };
}

function validStoredShape(raw) {
  if (!plain(raw) || !plain(raw.visible) || !plain(raw.folded) || !plain(raw.bounds)
    || (raw.grid !== undefined && typeof raw.grid !== 'boolean') || !Array.isArray(raw.analysisOrder)) return false;
  if (raw.placement !== undefined && (!plain(raw.placement)
    || !ANALYSIS_WIDGETS.every((id) => ['hidden', 'live', 'analysis', 'both'].includes(raw.placement[id])))) return false;
  if (!ALL_WIDGETS.every((id) => typeof raw.visible[id] === 'boolean')) return false;
  if (!Object.keys(WIDGET_LAYOUT_DEFAULTS.folded).every((id) => typeof raw.folded[id] === 'boolean')) return false;
  if (!ORIGINAL_LIVE_WIDGETS.every((id) => raw.bounds[id] === null || (
    plain(raw.bounds[id]) && ['x', 'y', 'width', 'height'].every((key) => finite(raw.bounds[id][key]))))) return false;
  if (!LIVE_WIDGETS.every((id) => raw.bounds[id] === undefined || raw.bounds[id] === null || (
    plain(raw.bounds[id]) && ['x', 'y', 'width', 'height'].every((key) => finite(raw.bounds[id][key]))))) return false;
  return raw.analysisOrder.every((id) => typeof id === 'string');
}

export function sanitizeWidgetLayout(raw) {
  const out = defaults();
  if (!plain(raw) || raw.version !== WIDGET_LAYOUT_VERSION) return out;

  if (plain(raw.visible)) {
    for (const id of ALL_WIDGETS) {
      if (typeof raw.visible[id] === 'boolean') out.visible[id] = raw.visible[id];
    }
  }
  if (plain(raw.folded)) {
    for (const id of Object.keys(out.folded)) {
      if (typeof raw.folded[id] === 'boolean') out.folded[id] = raw.folded[id];
    }
  }
  if (plain(raw.bounds)) {
    for (const id of LIVE_WIDGETS) out.bounds[id] = boundsOf(raw.bounds[id]);
  }
  if (plain(raw.placement)) {
    for (const id of ANALYSIS_WIDGETS) {
      if (['hidden', 'live', 'analysis', 'both'].includes(raw.placement[id])) {
        out.placement[id] = raw.placement[id];
        out.visible[id] = raw.placement[id] !== 'hidden';
      }
    }
  } else if (plain(raw.visible)) {
    for (const id of ANALYSIS_WIDGETS) {
      out.placement[id] = raw.visible[id] === false ? 'hidden' : 'analysis';
    }
  }
  if (Array.isArray(raw.analysisOrder)) {
    const seen = new Set();
    const valid = raw.analysisOrder.filter((id) => ANALYSIS_WIDGETS.includes(id) && !seen.has(id) && seen.add(id));
    out.analysisOrder = [...valid, ...ANALYSIS_WIDGETS.filter((id) => !seen.has(id))];
  }
  return out;
}

export function loadWidgetLayout(storage, onError) {
  if (!storage || typeof storage.getItem !== 'function') {
    report(onError, 'Widget layout storage is unavailable; using defaults.');
    return defaults();
  }
  let text;
  try {
    text = storage.getItem(WIDGET_LAYOUT_KEY);
  } catch (error) {
    report(onError, 'Widget layout could not be read; using defaults.', error);
    return defaults();
  }
  if (text === null) return defaults();
  try {
    const raw = JSON.parse(text);
    if (!plain(raw) || raw.version !== WIDGET_LAYOUT_VERSION) {
      report(onError, 'Saved widget layout is unrecognized; using defaults.');
      return defaults();
    }
    if (!validStoredShape(raw)) {
      report(onError, 'Saved widget layout is corrupt; using defaults.');
      return defaults();
    }
    return sanitizeWidgetLayout(raw);
  } catch (error) {
    report(onError, 'Saved widget layout is invalid; using defaults.', error);
    return defaults();
  }
}

export function saveWidgetLayout(storage, layout, onError) {
  if (!storage || typeof storage.setItem !== 'function') {
    report(onError, 'Widget layout storage is unavailable; changes could not be saved.');
    return false;
  }
  try {
    storage.setItem(WIDGET_LAYOUT_KEY, JSON.stringify(sanitizeWidgetLayout(layout)));
    return true;
  } catch (error) {
    report(onError, 'Widget layout could not be saved.', error);
    return false;
  }
}

export function createWidgetLayout(storage, onError) {
  let current = loadWidgetLayout(storage, onError);
  const subscribers = new Set();

  function commit(next) {
    current = sanitizeWidgetLayout(next);
    saveWidgetLayout(storage, current, onError);
    for (const subscriber of [...subscribers]) {
      try {
        subscriber(current);
      } catch (error) {
        console.error('[widget-layout] subscriber failed:', error);
      }
    }
  }

  function update(mutator) {
    const next = copy(current);
    mutator(next);
    commit(next);
  }

  return {
    get: () => current,
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
    setVisible(id, visible) {
      if (!ALL_WIDGETS.includes(id) || typeof visible !== 'boolean') {
        report(onError, 'Invalid widget visibility change.');
        return;
      }
      update((next) => {
        next.visible[id] = visible;
        if (ANALYSIS_WIDGETS.includes(id)) next.placement[id] = visible ? 'analysis' : 'hidden';
      });
    },
    setPlacement(id, placement) {
      if (!ANALYSIS_WIDGETS.includes(id) || !['hidden', 'live', 'analysis', 'both'].includes(placement)) {
        report(onError, 'Invalid analysis widget placement.');
        return;
      }
      update((next) => {
        next.placement[id] = placement;
        next.visible[id] = placement !== 'hidden';
      });
    },
    setFolded(id, folded) {
      if (!Object.hasOwn(current.folded, id) || typeof folded !== 'boolean') {
        report(onError, 'Invalid widget fold change.');
        return;
      }
      update((next) => { next.folded[id] = folded; });
    },
    setBounds(id, bounds) {
      if (!LIVE_WIDGETS.includes(id) || !boundsOf(bounds)) {
        report(onError, 'Invalid live widget bounds.');
        return;
      }
      update((next) => { next.bounds[id] = boundsOf(bounds); });
    },
    /** entries: { id: bounds }; one save and one notification for all of them */
    setManyBounds(entries) {
      if (!plain(entries) || !Object.entries(entries).every(([id, bounds]) => LIVE_WIDGETS.includes(id) && boundsOf(bounds))) {
        report(onError, 'Invalid live widget bounds.');
        return;
      }
      update((next) => {
        for (const [id, bounds] of Object.entries(entries)) next.bounds[id] = boundsOf(bounds);
      });
    },
    setAnalysisOrder(order) {
      if (!Array.isArray(order)) {
        report(onError, 'Invalid analysis widget order.');
        return;
      }
      update((next) => { next.analysisOrder = order; });
    },
    reset() {
      commit(defaults());
    },
  };
}

/** limits: { id: { minWidth?, maxWidth?, height?() -> { min, max } | null } }, what a widget's content needs and can fill;
 *  blockers: elements on the stage that a widget is not placed on (the map controls, the card). */
export function mountLiveWidgetLayout(stage, layout, { doc = document, win = window, limits = {}, blockers = [] } = {}) {
  const roots = new Map(LIVE_WIDGETS.map((id) => [id, doc.querySelector(`[data-widget-root="${id}"]`)]));
  const handles = new Map();
  let editing = false;
  let active = null;
  let shown = null;   // the widgets on screen at the last refresh; null before the first one

  const rendered = (el) => !!el && el.getClientRects().length > 0;

  function rectOf(el) {
    const stageRect = stage.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    return { x: rect.left - stageRect.left, y: rect.top - stageRect.top, width: rect.width, height: rect.height };
  }

  // the stage's size and the content's limits decide; widths first, as the height can follow them
  function showBounds(id, bounds) {
    const root = roots.get(id);
    const stageRect = stage.getBoundingClientRect();
    const limit = limits[id] ?? {};
    root.classList.add('widget-customized');
    const width = snapSize(bounds.width, Math.max(MIN_WIDTH[id] ?? 240, limit.minWidth ?? 0),
      Math.min(stageRect.width - 2 * EDGE, limit.maxWidth ?? Infinity));
    setVar(root, '--widget-width', `${width}px`);
    const content = rendered(root) ? limit.height?.() ?? null : null;
    const stageMax = stageRect.height - EDGE - EDGE_BOTTOM;
    const height = content
      ? snapSize(bounds.height, content.min, Math.min(stageMax, Math.ceil(content.max / WIDGET_GRID) * WIDGET_GRID))
      : snapSize(bounds.height, MIN_HEIGHT, stageMax);
    const next = {
      x: snapPosition(bounds.x, width, stageRect.width),
      y: snapPosition(bounds.y, height, stageRect.height, EDGE, EDGE_BOTTOM),
      width,
      height,
    };
    for (const [key, value] of Object.entries(next)) setVar(root, `--widget-${key}`, `${value}px`);
    return next;
  }

  function clearBounds(root) {
    root.classList.remove('widget-customized');
    for (const key of ['x', 'y', 'width', 'height']) root.style.removeProperty(`--widget-${key}`);
  }

  function commitPreview() {
    if (!active) return;
    const { id, pointerId, bounds, button, moved } = active;
    button.releasePointerCapture?.(pointerId);
    active = null;
    stage.classList.remove('widget-dragging');
    roots.get(id)?.classList.remove('widget-active');
    if (moved) layout.setBounds(id, bounds);
  }

  function begin(id, mode, button, event) {
    if (!editing || !canPosition()) return;
    event.preventDefault();
    const bounds = rectOf(roots.get(id));
    active = {
      id, mode, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      origin: bounds, bounds, button, moved: false,
    };
    // the map keeps its padding until the widget is put down
    stage.classList.add('widget-dragging');
    roots.get(id).classList.add('widget-active');
    button.setPointerCapture?.(event.pointerId);
  }

  function move(event) {
    if (!active || active.pointerId !== event.pointerId) return;
    // the pointer's total travel applies to the bounds at pointerdown, so the widget follows it 1:1
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    const next = { ...active.origin };
    active.moved ||= dx !== 0 || dy !== 0;
    if (active.mode === 'move') {
      next.x += dx;
      next.y += dy;
    } else {
      next.width += dx;
      next.height += dy;
    }
    active.bounds = showBounds(active.id, next);
  }

  function keyboardAdjust(id, mode, event) {
    if (!editing || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const delta = event.shiftKey ? 3 * WIDGET_GRID : WIDGET_GRID;
    const bounds = { ...(layout.get().bounds[id] ?? rectOf(roots.get(id))) };
    if (mode === 'move') {
      if (event.key === 'ArrowLeft') bounds.x -= delta;
      if (event.key === 'ArrowRight') bounds.x += delta;
      if (event.key === 'ArrowUp') bounds.y -= delta;
      if (event.key === 'ArrowDown') bounds.y += delta;
    } else {
      if (event.key === 'ArrowLeft') bounds.width -= delta;
      if (event.key === 'ArrowRight') bounds.width += delta;
      if (event.key === 'ArrowUp') bounds.height -= delta;
      if (event.key === 'ArrowDown') bounds.height += delta;
    }
    layout.setBounds(id, showBounds(id, bounds));
  }

  function makeHandle(id, mode, label) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = `widget-${mode}-handle`;
    button.textContent = mode === 'move' ? 'Move' : 'Resize';
    button.setAttribute('aria-label', `${label}: ${mode} widget`);
    button.title = `${mode === 'move' ? 'Drag to move' : 'Drag to resize'}; use arrow keys when focused`;
    button.addEventListener('pointerdown', (event) => begin(id, mode, button, event));
    button.addEventListener('pointermove', move);
    button.addEventListener('pointerup', commitPreview);
    button.addEventListener('pointercancel', commitPreview);
    button.addEventListener('keydown', (event) => keyboardAdjust(id, mode, event));
    return button;
  }

  for (const [id, root] of roots) {
    if (!root) continue;
    const label = root.querySelector('h2')?.textContent ?? (id === 'legend' ? 'Service types' : id);
    const moveHandle = makeHandle(id, 'move', label);
    const resizeHandle = makeHandle(id, 'resize', label);
    const header = root.querySelector('.panel-head, .legend-controls');
    header?.prepend(moveHandle);
    root.append(resizeHandle);
    handles.set(id, [moveHandle, resizeHandle]);
  }

  const feed = roots.get('feed');
  const feedRows = feed?.querySelector('#feed-rows');
  const feedFold = feed?.querySelector('#feed-fold');
  feedFold?.addEventListener('click', () => layout.setFolded('feed', !layout.get().folded.feed));

  const legend = roots.get('legend');
  const legendPopover = legend?.querySelector('#legend-popover');
  const legendButton = legend?.querySelector('#legend-button');
  const familyCount = legend?.querySelector('#family-count');
  if (familyCount) familyCount.textContent = `${FAMILIES.length} families`;
  legendButton?.addEventListener('click', () => layout.setFolded('legend', !layout.get().folded.legend));

  for (const id of ANALYSIS_WIDGETS) {
  const root = roots.get(id);
  const fold = root?.querySelector('.widget-fold');
  fold?.addEventListener('click', () => layout.setFolded(id, !layout.get().folded[id]));
  }

  function canPosition() {
    return (win.matchMedia?.('(min-width: 768px)')?.matches ?? win.innerWidth >= 768)
      && !doc.body.classList.contains('wall');
  }

  function refresh() {
    const current = layout.get();
    const onScreen = new Set();
    stage.classList.toggle('widget-grid-active', editing && canPosition());
    for (const [id, root] of roots) {
      if (!root) continue;
      const placement = current.placement[id];
      const visible = ANALYSIS_WIDGETS.includes(id)
        ? placement === 'live' || placement === 'both'
        : current.visible[id] !== false;
      if (visible) onScreen.add(id);
      root.classList.toggle('widget-hidden', !visible);
      root.classList.toggle('widget-folded', current.folded[id] === true);
      const bounds = current.bounds[id];
      if (bounds && canPosition()) showBounds(id, bounds);
      else clearBounds(root);
      for (const button of handles.get(id) ?? []) button.hidden = !editing || !canPosition();
    }
    if (feedRows && feedFold) {
      feedRows.hidden = current.folded.feed;
      feedFold.setAttribute('aria-expanded', String(!current.folded.feed));
      feedFold.title = current.folded.feed ? 'Unfold Live attacks' : 'Fold Live attacks';
      feedFold.querySelector('use')?.setAttribute('href', current.folded.feed ? '#i-down' : '#i-up');
    }
    if (legendPopover && legendButton) {
      legendPopover.hidden = current.folded.legend;
      legendButton.setAttribute('aria-expanded', String(!current.folded.legend));
      legend.classList.toggle('legend-open', !current.folded.legend);
    }
    for (const id of ANALYSIS_WIDGETS) {
      const root = roots.get(id);
      const content = root?.querySelector('.widget-live-content');
      const fold = root?.querySelector('.widget-fold');
      if (!root || !fold) continue;
      if (content) content.hidden = current.folded[id] === true;
      fold.setAttribute('aria-expanded', String(!current.folded[id]));
      fold.setAttribute('aria-label', `${current.folded[id] ? 'Unfold' : 'Fold'} ${root.querySelector('h2')?.textContent ?? 'widget'}`);
      fold.title = current.folded[id] ? 'Unfold widget' : 'Fold widget';
      fold.querySelector('use')?.setAttribute('href', current.folded[id] ? '#i-down' : '#i-up');
    }
    if (!canPosition()) {
      shown = null;
      return;
    }
    // a widget that comes on screen lands on free space; at the start, the analysis widgets
    // that open in their default place
    const before = shown;
    shown = onScreen;
    const fresh = before === null
      ? ANALYSIS_WIDGETS.filter((id) => onScreen.has(id) && !current.bounds[id])
      : LIVE_WIDGETS.filter((id) => onScreen.has(id) && !before.has(id));
    if (fresh.length) place(fresh);
  }

  // the widgets on screen and the blockers, which a widget being placed keeps clear of
  function obstaclesFor(id) {
    const out = [];
    for (const [other, root] of roots) {
      if (other === id || !root || root.classList.contains('widget-hidden')) continue;
      if (rendered(root)) out.push(rectOf(root));
      // the card covers the Top panel for a while; the place stays taken
      else if (root.hidden && layout.get().bounds[other]) out.push(layout.get().bounds[other]);
    }
    for (const el of blockers) if (rendered(el)) out.push(rectOf(el));
    return out;
  }

  function place(ids) {
    const stageRect = stage.getBoundingClientRect();
    const extent = { width: stageRect.width, height: stageRect.height };
    const placed = {};
    for (const id of ids) {
      const root = roots.get(id);
      if (!rendered(root)) continue;
      const own = rectOf(root);
      const obstacles = obstaclesFor(id);
      if (!obstacles.some((o) => overlapArea(own, o, PLACE_GAP) > 0)) continue;
      const size = showBounds(id, own);
      const spot = findFreeSpot(size, size, obstacles, extent);
      // applied at once, so the next widget sees this one where it lands
      placed[id] = showBounds(id, { ...size, x: spot.x, y: spot.y });
    }
    if (Object.keys(placed).length) layout.setManyBounds(placed);
  }

  const unsubscribe = layout.subscribe(refresh);
  win.addEventListener('resize', refresh);
  refresh();

  return {
    refresh,
    setEditing(value) {
      editing = value === true;
      stage.classList.toggle('widget-edit-mode', editing);
      doc.body.classList.toggle('widget-edit-mode', editing);
      refresh();
    },
    destroy() {
      unsubscribe();
      win.removeEventListener('resize', refresh);
      if (active) commitPreview();
    },
  };
}
