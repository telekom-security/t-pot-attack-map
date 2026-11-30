// static/attack-geometry.mjs — pure geographic helpers (HANDOFF-v2 §9.2).
// Imported by the renderer AND by node --test; no DOM, no MapLibre, no state.
// Nothing in here is ever persisted: shape/pixel/projection values stay
// renderer-local (§9.2 rules).

/**
 * World-copy offset (k*360) that places the route nearest the map centre.
 * Called ONCE per spawn (§9.3); the result is frozen for the event's
 * lifetime — recomputing per frame teleports a live arc by ±360° when the
 * centre crosses the half-world threshold.
 *
 * dstLng is the RAW destination longitude in [-180, 180]: since the 3.0.1
 * parity decision of 2026-09-01 routes are never unwrapped across the
 * antimeridian — an arc always connects the two points within ONE world
 * copy (the "long way" across the visible map), exactly like the Leaflet
 * noWrap renderer of 3.0.1. This replaces the shortest-path unwrap of
 * HANDOFF-v2 §9.2.
 */
export function chooseWorldCopy(srcLng, dstLng, centerLng) {
  const routeMeanLng = (srcLng + dstLng) / 2;
  return 360 * Math.round((centerLng - routeMeanLng) / 360);
}

/** d3.easeCircleIn equivalent (the only easing the old renderer used). */
export function easeCircleIn(t) {
  return 1 - Math.sqrt(1 - t * t);
}

/** Globe view centre: Europe/Africa in front, the Americas and Asia at the rims. */
export const GLOBE_CENTER = [10, 20];

const finitePoint = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// planar shoelace area in lng/lat units; enough to tell a mainland from its islands
function ringArea(ring) {
  let twice = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    twice += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  }
  return Math.abs(twice) / 2;
}

/**
 * [[west, south], [east, north]] of the outer ring of the largest polygon, so a
 * frame lands on the mainland (USA without Alaska and Guam). null for anything
 * but a well-formed Polygon or MultiPolygon.
 */
export function countryBounds(geometry) {
  if (!geometry || typeof geometry !== 'object' || !Array.isArray(geometry.coordinates)) return null;
  let polygons;
  if (geometry.type === 'Polygon') polygons = [geometry.coordinates];
  else if (geometry.type === 'MultiPolygon') polygons = geometry.coordinates;
  else return null;

  let best = null, bestArea = -1;
  for (const polygon of polygons) {
    const ring = Array.isArray(polygon) ? polygon[0] : null;
    if (!Array.isArray(ring) || ring.length === 0) continue;
    if (!ring.every(finitePoint)) return null;
    const area = ringArea(ring);
    if (area > bestArea) { best = ring; bestArea = area; }
  }
  if (!best) return null;

  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const [lng, lat] of best) {
    west = Math.min(west, lng); east = Math.max(east, lng);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  return [[west, south], [east, north]];
}

/**
 * Globe camera whose silhouette fills 90 % of the shorter visible side.
 * MapLibre draws the globe with radius R = 512 · 2^z / (2π) / cos(centre lat)
 * and views it from cameraDistance px above the surface (0.5 · height /
 * tan(fov / 2)), so the silhouette is 2·D·R / √(D² + 2·D·R), smaller than 2R.
 * Without a usable distance the globe is treated as seen from infinity.
 */
export function globeFitCamera(visW, visH, cameraDistance) {
  const r = 0.45 * Math.min(visW, visH);   // target silhouette radius
  const D = cameraDistance;
  const R = (Number.isFinite(D) && D > 0) ? (r * r + r * Math.sqrt(r * r + D * D)) / D : r;
  const zoom = Math.log2((R * 2 * Math.PI * Math.cos((GLOBE_CENTER[1] * Math.PI) / 180)) / 512);
  return { center: GLOBE_CENTER, zoom: Math.max(0, zoom) };
}

// The globe's idle spin: one turn in four minutes. The Earth turns west to east, so its
// surface moves right across the view and the view centre moves west.
export const GLOBE_SPIN_DEG_PER_S = 1.5;
export const GLOBE_SPIN_IDLE_MS = 30000;
const SPIN_MAX_STEP_MS = 100;   // a long frame gap (hidden tab) never jumps

/** The centre longitude after dtMs of spin, wrapped into [-180, 180). */
export function spinLongitude(lng, dtMs) {
  const from = Number.isFinite(lng) ? lng : 0;
  const dt = Number.isFinite(dtMs) ? Math.min(Math.max(dtMs, 0), SPIN_MAX_STEP_MS) : 0;
  const to = from - (GLOBE_SPIN_DEG_PER_S * dt) / 1000;
  return Math.round(((((to + 180) % 360) + 360) % 360 - 180) * 1e9) / 1e9;
}

/** Spin only a free globe: no reduced motion, no pause, nothing open or selected
 *  (busy), and at least GLOBE_SPIN_IDLE_MS since the last user input. */
export function globeSpinAllowed({ globe, reducedMotion, paused, busy, idleMs }) {
  return Boolean(globe) && !reducedMotion && !paused && !busy && idleMs >= GLOBE_SPIN_IDLE_MS;
}
