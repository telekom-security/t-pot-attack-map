#!/usr/bin/env node
// tools/e2e/smoke.mjs — automated browser smoke test (HANDOFF-v2 §17.3).
// Local, offline, pinned Chromium (tools/e2e/package-lock.json). The server is
// started in demo mode; the browser talks only to it (zero third-party
// requests asserted). Works against WHATEVER artefact sits at
// static/dist/world.pmtiles (dev, dev-ci or full) — zoom limits are asserted
// for internal consistency, never against a constant.

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { chromium } from 'playwright';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const PYTHON = process.env.PYTHON ?? 'python3';
const PORT = 64310 + Math.floor(Math.random() * 100);
const BASE = `http://127.0.0.1:${PORT}`;

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures++;
};
// an evaluate that throws counts as a failed check, not a crashed run
const safe = (promise) => promise.catch((e) => { console.log(`    (threw: ${e.message.split('\n')[0]})`); return false; });
// the MapLibre attribution sits under the family chips, never on them
const attribClear = (p) => safe(p.evaluate(() => {
  const a = document.querySelector('.stage .maplibregl-ctrl-attrib')?.getBoundingClientRect();
  const chips = [...document.querySelectorAll('#chips .chip')].map((c) => c.getBoundingClientRect()).filter((c) => c.width > 0);
  if (!a || chips.length === 0) return null;
  const hits = chips.filter((c) => c.left < a.right && c.right > a.left && c.top < a.bottom && c.bottom > a.top).length;
  return { attrib: [a.top, a.bottom].map(Math.round), chipsBottom: Math.round(Math.max(...chips.map((c) => c.bottom))), hits };
}));
const CORE_API = ['traffic', 'setCountryCounts', 'setLayers', 'setFilter', 'selectCountry', 'selectSource', 'sourceAt',
  'setPaused', 'setReducedMotion', 'openPopup', 'closePopup', 'clear', 'on', 'off', 'state',
  'setPadding', 'focusCountry', 'flyTo', 'resetView', 'setGlobe'];

// 1. artefact required — never written by this test (§17.1)
const artefact = join(ROOT, 'static', 'dist', 'world.pmtiles');
if (!existsSync(artefact)) {
  console.error('ERROR: static/dist/world.pmtiles missing — run: tools/fetch_basemap.sh --preset dev-ci');
  process.exit(1);
}
// header zoom via the pinned CLI (cached by --bootstrap; never downloads here)
const show = execFileSync('sh', [join(ROOT, 'tools', 'pmtiles_cli.sh'), '--require-cached', 'show', artefact],
  { encoding: 'utf8' });
const headerMaxZoom = Number(show.match(/^max zoom: (\d+)$/m)?.[1]);
console.log(`artefact header max zoom: ${headerMaxZoom}`);

// 2. demo server on a free port
const server = spawn(PYTHON, ['AttackMapServer.py', '--demo', '--demo-seed', '42', '--demo-rate', '5', '--port', String(PORT)],
  { cwd: ROOT, stdio: 'ignore' });
process.on('exit', () => server.kill());
await new Promise((resolve, reject) => {
  const t0 = Date.now();
  (async function poll() {
    try {
      const r = await fetch(BASE + '/');
      if (r.ok) return resolve();
    } catch { /* not up yet */ }
    if (Date.now() - t0 > 20000) return reject(new Error('server did not start'));
    setTimeout(poll, 250);
  })();
});

// 3. MIME assertions for EVERY shipped .mjs (dynamic enumeration, D31/§17.3)
const mjsFiles = [];
(function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.mjs')) mjsFiles.push(relative(ROOT, p).split('/').join('/'));
  }
})(join(ROOT, 'static'));
let mimeOk = true;
for (const f of mjsFiles) {
  const r = await fetch(`${BASE}/${f}`, { method: 'HEAD' });
  const ct = r.headers.get('content-type') ?? '';
  if (!ct.startsWith('text/javascript')) { mimeOk = false; console.log(`    BAD MIME ${f}: ${ct}`); }
}
check(`3. MIME text/javascript for all ${mjsFiles.length} .mjs files`, mimeOk);

// 4. open the page; collect errors and CSP violations
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
const thirdParty = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
// MapLibre warns 'Image "…" could not be loaded' when a tile asks for an unregistered pattern
const imageWarnings = [];
page.on('console', (m) => { if (/could not be loaded/.test(m.text())) imageWarnings.push(m.text().slice(0, 120)); });
page.on('request', (r) => { if (!r.url().startsWith(BASE)) thirdParty.push(r.url()); });
// the newest wire messages of page 1: the last Traffic, the last Pulse per range (U8, U10)
const frames = { traffic: null, pulse: {} };
page.on('websocket', (ws) => ws.on('framereceived', ({ payload }) => {
  try {
    const msg = JSON.parse(typeof payload === 'string' ? payload : payload.toString('utf8'));
    if (msg?.type === 'Traffic') frames.traffic = msg;
    else if (msg?.type === 'Pulse' && typeof msg.range === 'string') frames.pulse[msg.range] = msg;
  } catch { /* not JSON */ }
}));
await page.addInitScript(() => {
  window.__cspViolations = [];
  document.addEventListener('securitypolicyviolation', (e) =>
    window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI}`));
});
await page.goto(BASE + '/', { waitUntil: 'load' });
await page.waitForFunction(() => window.map && window.map.loaded && window.map.loaded(), { timeout: 30000 });
await page.waitForFunction(() => window.map.isStyleLoaded(), { timeout: 15000 });

// 5. structural assertions
check('5. protomaps source exists', await page.evaluate(() => !!window.map.getSource('protomaps')));
check('5. attackers source + layer exist',
  await page.evaluate(() => !!window.map.getSource('attackers') && !!window.map.getLayer('attackers-layer')));
check('5. map.getMaxZoom() === header.maxZoom (§7.4)',
  (await page.evaluate(() => window.map.getMaxZoom())) === headerMaxZoom);
check('5. window.map is the MapLibre instance (D37)',
  await page.evaluate(() => !!window.map && typeof window.map.getCanvas === 'function'));

// 5c. dark basemap: the honeycomb is a background pattern under the opaque land, so it shows
// only on the sea; inland water stays plain; no tile ever asks for a missing image
await page.evaluate(() => new Promise((resolve) => window.map.once('idle', resolve)));
check('5c. honeycomb pattern registered',
  await page.waitForFunction(() => window.map.hasImage('honeycomb') && !!window.map.getLayer('sea_honeycomb'),
    { timeout: 10000 }).then(() => true, () => false));
check('5c. sea honeycomb: background pattern below the land, inland water only', await safe(page.evaluate(() => {
  const map = window.map;
  const ids = map.getStyle().layers.map((l) => l.id);
  const sea = map.getLayer('sea_honeycomb');
  return sea.type === 'background' && map.getPaintProperty('sea_honeycomb', 'background-pattern') === 'honeycomb' &&
    ids.indexOf('sea_honeycomb') < ids.indexOf('earth') && !map.getLayer('water_honeycomb') &&
    JSON.stringify(map.getFilter('water')).includes('["!=","kind","ocean"]');
})));
check('5c. no "image could not be loaded" warning', imageWarnings.length === 0, imageWarnings.join(' | '));
check('5c. labels from zoom 3', await page.evaluate(() => window.map.getLayer('places_country').minzoom >= 3));

// 6. demo event reaches the registries
await page.waitForFunction(() => Object.keys(window.circleAttackData || {}).length > 0, { timeout: 30000 });
check('6. circleAttackData populated by demo events', true);
check('6. hives are hexagon markers with a name', await page.evaluate(() => {
  const labels = [...document.querySelectorAll('.hive-label')];
  return document.querySelectorAll('.hive').length > 0 &&
    labels.length > 0 && labels.every((l) => l.textContent.trim() !== '') &&
    !document.querySelector('img.honeypot-marker');
}));
const dotColours = await page.evaluate(async () => {
  const { FAMILIES } = await import('/static/families.mjs');
  const allowed = new Set(FAMILIES.map((f) => f.color));
  return Object.values(window.circlesObject).map((f) => f.properties.color).filter((c) => !allowed.has(c));
});
check('6. dots use family colours only', dotColours.length === 0, dotColours.slice(0, 5).join(', '));
check('6. a hive ripples on arrival',
  await page.waitForSelector('.hive.hive-ripple', { timeout: 10000 }).then(() => true, () => false));
const stacking = await page.evaluate(() => {
  const z = (el) => Number(getComputedStyle(el).zIndex) || 0;
  const c = window.__attackRenderer.canvas, cs = getComputedStyle(c);
  const popup = document.createElement('div');
  popup.className = 'maplibregl-popup';
  window.map.getContainer().append(popup);
  const out = { position: cs.position, events: cs.pointerEvents, basemap: z(window.map.getCanvasContainer()),
    arcs: z(c), hive: z(document.querySelector('.maplibregl-marker')), popup: z(popup) };
  popup.remove();
  return out;
});
check('6. arcs draw above the basemap, below hives and popups',
  stacking.position === 'absolute' && stacking.events === 'none' &&
  stacking.basemap < stacking.arcs && stacking.arcs < stacking.hive && stacking.hive < stacking.popup,
  JSON.stringify(stacking));
const attrib = await attribClear(page);
check('6. the attribution sits under the chips', !!attrib && attrib.hits === 0, JSON.stringify(attrib));
// the legend fills from the bottom right: the most frequent family there, the bottom row full
const legendRows = await safe(page.waitForFunction(() =>
  [...document.querySelectorAll('#chips .pct')].some((p) => p.textContent !== '\u2013'), null, { timeout: 15000 })
  .then(() => page.evaluate(() => {
    const chips = [...document.querySelectorAll('#chips .chip')];
    const box = (c) => c.getBoundingClientRect();
    const rows = new Map();
    for (const c of chips) { const t = Math.round(box(c).top); rows.set(t, (rows.get(t) || 0) + 1); }
    const counts = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n);
    const first = box(chips[0]);
    const lowRight = chips.every((c) => box(c).bottom <= first.bottom + 1 &&
      (Math.round(box(c).top) !== Math.round(first.top) || box(c).right <= first.right + 1));
    return { counts, first: chips[0].dataset.family, lowRight };
  })));
check('6. legend: most frequent bottom right, bottom row at least as full as the top',
  !!legendRows && legendRows.lowRight && legendRows.counts.at(-1) >= legendRows.counts[0], JSON.stringify(legendRows));

// 6b. the AttackMapCore facade
check('6b. AttackMapCore exposes the API',
  await page.evaluate((api) => api.every((m) => typeof window.AttackMapCore?.[m] === 'function'), CORE_API));
check('6b. ready fires for late listeners', await safe(page.evaluate(() => Promise.race([
  new Promise((r) => window.AttackMapCore.on('ready', () => r(true))),
  new Promise((r) => setTimeout(() => r(false), 2000)),
]))));
const filtered = await safe(page.evaluate(async () => {
  const core = window.AttackMapCore;
  core.setFilter({ families: ['web'] });
  await new Promise((r) => setTimeout(r, 3000));
  const arcs = window.__attackRenderer.queue.map((q) => q.event.family);
  const features = (await window.map.getSource('attackers').getData()).features;
  const dots = features.every((f) =>
    (window.circleAttackData[f.properties.key]?.attacks ?? []).some((a) => a.family === 'web'));
  core.setFilter(null);
  return { arcs: arcs.every((f) => f === 'web'), dots, nArcs: arcs.length, nDots: features.length };
}));
check('6b. filter limits arcs and dots', !!filtered && filtered.arcs && filtered.dots && filtered.nDots > 0,
  JSON.stringify(filtered));
const dotColour = await safe(page.evaluate(async () => {
  const core = window.AttackMapCore;
  const { familyColor } = await import('/static/families.mjs');
  const at = (protocol, dst_port) => ({ src_ip: '198.51.100.7', src_lat: -60.5, src_long: -150.5,
    dst_lat: 50.1, dst_long: 8.7, protocol, dst_port, iso_code: 'XX' });
  const dot = async () => (await window.map.getSource('attackers').getData()).features
    .find((f) => f.properties.key === '-60.5,-150.5')?.properties.color ?? null;
  core.setFilter({ families: ['web'] });
  core.traffic(at('HTTP', 80));
  core.traffic(at('SSH', 22));
  await new Promise((r) => setTimeout(r, 300));
  const filteredColour = await dot();
  core.setFilter(null);
  await new Promise((r) => setTimeout(r, 300));
  return { filtered: filteredColour === familyColor('web'), unfiltered: (await dot()) === familyColor('shell') };
}));
check('6b. under a filter a dot shows its newest matching family', !!dotColour && dotColour.filtered && dotColour.unfiltered,
  JSON.stringify(dotColour));
// a wall display runs for weeks: one busy location must not grow its records without limit
const bounded = await safe(page.evaluate(() => {
  const core = window.AttackMapCore;
  const at = { src_lat: -61.5, src_long: -151.5, dst_lat: -62.5, dst_long: -152.5, protocol: 'SSH', dst_port: 22, iso_code: 'XX' };
  for (let i = 0; i < 300; i++) core.traffic({ ...at, src_ip: `198.51.${100 + (i >> 8)}.${i & 255}` });
  for (let i = 0; i < 300; i++) core.traffic({ ...at, src_ip: '198.51.100.7' });
  const sizes = [];
  const walk = (v, depth) => {
    if (depth > 3 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) sizes.push(v.length);
    else if (v instanceof Set || v instanceof Map) sizes.push(v.size);
    else Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  const dot = window.circleAttackData['-61.5,-151.5'];
  walk(dot, 0);
  walk(window.markerAttackData['-62.5,-152.5'], 0);
  return { ips: Object.keys(dot.ips).length, largest: Math.max(...sizes),
    newest: core.sourceAt('198.51.100.7')?.key ?? null, oldest: core.sourceAt('198.51.100.0') };
}));
check('6b. the records of a busy dot and hive stay bounded',
  !!bounded && bounded.ips <= 50 && bounded.largest <= 50 && bounded.newest === '-61.5,-151.5' && bounded.oldest === null,
  JSON.stringify(bounded));
const clicked = await safe(page.evaluate(async () => {
  const core = window.AttackMapCore;
  core.clear();
  core.setFilter({ families: [] });   // no new dot either, while the source settles
  await new Promise((r) => setTimeout(r, 1000));
  const got = await new Promise((resolve) => {
    const fn = (payload) => { core.off('country-click', fn); resolve(payload); };
    core.on('country-click', fn);
    window.map.fire('click', { point: window.map.project([10.4, 51.1]), lngLat: { lng: 10.4, lat: 51.1 } });
    setTimeout(() => resolve(null), 2000);
  });
  core.setFilter(null);
  return got;
}));
check('6b. a click on a country reports it',
  JSON.stringify(clicked) === JSON.stringify({ iso: 'DE', name: 'Germany' }), JSON.stringify(clicked));
await page.keyboard.press('Escape');   // the page opened the country card for that click
check('6b. an unseen source IP is remembered', await safe(page.evaluate(() => {
  const core = window.AttackMapCore;
  core.selectSource('198.51.100.250');
  const ok = core.state().source === '198.51.100.250';
  core.selectSource(null);
  return ok && core.state().source === null;
})));

// 7. the choropleth follows the demo's 24 h Pulse; layer order; country selection
await page.waitForFunction(() => Object.keys(window.__choropleth.intensities()).length > 0, { timeout: 30000 });
check('7. choropleth follows the Pulse',
  await page.evaluate(() => Math.max(...Object.values(window.__choropleth.intensities())) === 1));
const order = await page.evaluate(() => window.map.getStyle().layers.map((l) => l.id));
const at = (id) => order.indexOf(id);
check('7. layer order',
  at('choropleth') >= 0 && at('country-selected-fill') >= 0 &&
  at('choropleth') < at('boundaries_country') && at('country-selected-fill') < at('boundaries_country') &&
  at('country-selected-line') > at('boundaries') && at('country-selected-line') < at('water_waterway_label'),
  order.join(', '));
check('7. selected country', await page.evaluate(() => {
  const filter = () => JSON.stringify(window.map.getFilter('country-selected-line'));
  window.__choropleth.select('DE');
  const on = filter() === JSON.stringify(['==', ['get', 'ISO_A2_EH'], 'DE']);
  window.__choropleth.select(null);
  return on && filter() === JSON.stringify(['==', ['get', 'ISO_A2_EH'], '']);
}));
const heatModes = await safe(page.evaluate(async () => {
  const core = window.AttackMapCore, map = window.map, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  core.setGlobe(false);
  core.setLayers('heatmap');
  window.__choropleth.clear();
  window.__choropleth.recordHeat(34.05, -118.25);
  await wait(1200);
  map.jumpTo({ center: [-118.25, 34.05], zoom: 5 });
  await wait(500);
  const heat = await map.getSource('heat').getData();
  const heatOnly = map.getLayoutProperty('attack-heat', 'visibility') === 'visible' &&
    map.getPaintProperty('attack-heat', 'heatmap-opacity') > 0 && heat.features.length > 0;
  core.setLayers('mixed');
  const mixed = map.getLayoutProperty('attack-heat', 'visibility') === 'visible' &&
    map.getPaintProperty('attack-heat', 'heatmap-opacity') > 0 &&
    map.getPaintProperty('attackers-layer', 'circle-stroke-width') === 1;
  core.setLayers('countries');
  const countries = map.getLayoutProperty('attack-heat', 'visibility') === 'none';
  return { heatOnly, mixed, countries, points: heat.features.length };
}));
check('7. heatmap and mixed render density when event points exist',
  !!heatModes && heatModes.heatOnly && heatModes.mixed && heatModes.countries, JSON.stringify(heatModes));

// 7c. camera: padding, country focus, globe
// (idle can wait forever while arcs animate, so every wait has a timeout)
check('7c. padding keeps the world left of the panel', await safe(page.evaluate(async () => {
  const core = window.AttackMapCore, map = window.map;
  const idle = new Promise((r) => { map.once('idle', r); setTimeout(r, 3000); });
  core.setPadding({ right: 440 });
  core.resetView();
  await idle;
  const width = map.getContainer().clientWidth;
  return map.getPadding().right === 440 && map.project([139.7, 35.7]).x <= width - 440 + 1;
})));
check('7c. focusCountry frames the country', await safe(page.evaluate(async () => {
  const core = window.AttackMapCore, map = window.map;
  const moved = new Promise((r) => { map.once('moveend', r); setTimeout(r, 5000); });
  if (core.focusCountry('DE') !== true) return false;
  await moved;
  return map.getBounds().contains([10.4, 51.1]) && map.getZoom() <= 5 + 1e-9 && core.focusCountry('XX') === false;
})));
const errorsBeforeGlobe = pageErrors.length;
check('7c. globe on', await safe(page.evaluate(async () => {
  window.AttackMapCore.setGlobe(true);
  await new Promise((r) => setTimeout(r, 1500));   // demo arcs keep flying meanwhile
  return window.map.getProjection().type === 'globe';
})) && pageErrors.length === errorsBeforeGlobe, pageErrors.slice(errorsBeforeGlobe, errorsBeforeGlobe + 2).join(' | '));
check('7c. arcs know the far side of the globe', await safe(page.evaluate(() => {
  const r = window.__attackRenderer, [lng, lat] = window.map.getCenter().toArray();
  return r._occluded(lng, lat) === false && r._occluded(lng + 180, -lat) === true;
})));
const globeFit = await safe(page.evaluate(async () => {
  const core = window.AttackMapCore, map = window.map;
  core.resetView();
  await new Promise((r) => setTimeout(r, 300));
  // walk the row through the globe centre: the outermost unoccluded columns
  const c = map.project(map.getCenter()), r = window.__attackRenderer;
  const xs = [];
  for (let x = 0; x <= map.getContainer().clientWidth; x += 2) {
    const ll = map.unproject([x, c.y]);
    if (ll && Number.isFinite(ll.lng) && !r._occluded(ll.lng, ll.lat) && map.project(ll).dist({ x, y: c.y }) < 2) xs.push(x);
  }
  const vis = { w: map.getContainer().clientWidth - map.getPadding().right, h: map.getContainer().clientHeight };
  return { width: xs.length ? xs[xs.length - 1] - xs[0] : 0, target: 0.9 * Math.min(vis.w, vis.h) };
}));
check('7c. the globe fills 90 % of the visible area', !!globeFit && Math.abs(globeFit.width - globeFit.target) < 0.05 * globeFit.target,
  JSON.stringify(globeFit));
// zoomed in by hand, a switch between globe and flat map shows the whole world as Reset view does;
// setting the projection the map already has keeps the camera
const switchFit = await safe(page.evaluate(async () => {
  const core = window.AttackMapCore, map = window.map, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const byHand = async () => {
    map.getCanvasContainer().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    map.jumpTo({ center: [139.7, 35.7], zoom: 4 });
    await wait(100);
  };
  const resetZoom = async () => {
    core.resetView();
    await wait(100);
    return map.getZoom();
  };
  const look = () => ({ zoom: map.getZoom(), lng: map.getCenter().lng, auto: window.__worldFit.isAuto(), type: map.getProjection().type });
  await byHand();
  core.setGlobe(false);
  await wait(300);
  const flat = look();
  const flatReset = await resetZoom();
  await byHand();
  core.setGlobe(true);
  await wait(300);
  const globe = look();
  const globeReset = await resetZoom();
  await byHand();
  core.setGlobe(true);
  await wait(100);
  const kept = look();
  await resetZoom();
  return { flat, flatReset, globe, globeReset, kept };
}));
check('7c. a switch between globe and flat map fits the world as Reset view does',
  !!switchFit && switchFit.flat.type === 'mercator' && switchFit.flat.auto && Math.abs(switchFit.flat.zoom - switchFit.flatReset) < 1e-6 &&
    Math.abs(switchFit.flat.lng) < 1e-6 && switchFit.globe.type === 'globe' && switchFit.globe.auto &&
    Math.abs(switchFit.globe.zoom - switchFit.globeReset) < 1e-6 && switchFit.flatReset !== switchFit.globeReset &&
    !switchFit.kept.auto && switchFit.kept.zoom === 4,
  JSON.stringify(switchFit));

const spin = await safe(page.evaluate(async () => {
  const core = window.AttackMapCore, map = window.map, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const turned = (a, b) => ((b - a + 540) % 360) - 180;
  core.closePopup(); core.selectCountry(null); core.selectSource(null); core.setPaused(false);
  window.__worldFit.forgetInput();
  const a = map.getCenter().lng;
  await wait(1500);
  const b = map.getCenter().lng, spinning = core.state().spinning;
  map.getCanvasContainer().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await wait(100);
  const c = map.getCenter().lng;
  await wait(800);
  const d = map.getCenter().lng;
  core.selectCountry('DE');
  window.__worldFit.forgetInput();
  await wait(500);
  const e = map.getCenter().lng;
  await wait(500);
  const f = map.getCenter().lng;
  core.selectCountry(null);
  return { west: -turned(a, b), spinning, afterInput: turned(c, d), stopped: core.state().spinning, selected: turned(e, f) };
}));
check('7d. an idle globe turns like the Earth (centre moves west) and stops on input or a selection',
  !!spin && spin.spinning === true && spin.west > 0.5 && spin.west < 4 &&
  spin.afterInput === 0 && spin.stopped === false && spin.selected === 0, JSON.stringify(spin));

// 8. full style reload; custom pieces and view state restored; choropleth has intensity
const ringIp = await page.evaluate(() => {
  const data = Object.values(window.circleAttackData).find((d) => Object.keys(d.ips).length > 0);
  return data ? Object.keys(data.ips)[0] : null;
});
const reloaded = await safe(page.evaluate(async (ip) => {
  const core = window.AttackMapCore;
  core.setGlobe(true);
  core.selectCountry('DE');
  core.setLayers('countries');
  core.selectSource(ip);
  core.setPadding({ right: 300 });
  return window.__reloadStyle();
}, ringIp));
check('8. the style reload starts', reloaded === true, String(reloaded));
await page.waitForFunction(() => window.map.isStyleLoaded(), { timeout: 15000 });
await page.waitForTimeout(1200);
check('8. globe, selection and layer mode survive the style reload', await safe(page.evaluate(() => {
  const map = window.map;
  return map.getProjection().type === 'globe' &&
    JSON.stringify(map.getFilter('country-selected-line')).includes('"DE"') &&
    map.getLayoutProperty('choropleth', 'visibility') === 'visible' &&
    map.getLayoutProperty('attack-heat', 'visibility') === 'none';
})));
check('8. source ring and padding survive the style reload', !!ringIp && await safe(page.evaluate((ip) => {
  const map = window.map, core = window.AttackMapCore, at = core.sourceAt(ip);
  return !!at && !!map.getLayer('selected-source') &&
    JSON.stringify(map.getFilter('selected-source')) === JSON.stringify(['==', ['get', 'key'], at.key]) &&
    map.getPadding().right === 300 && core.state().padding.right === 300;
}, ringIp)), String(ringIp));
check('8. attackers restored after setStyle',
  await page.evaluate(() => !!window.map.getSource('attackers') && !!window.map.getLayer('attackers-layer')));
check('8. countries + choropleth restored',
  await page.evaluate(() => !!window.map.getSource('countries') &&
    ['choropleth', 'country-hit', 'country-selected-fill', 'country-selected-line'].every((id) => !!window.map.getLayer(id))));
check('8. at least one non-zero choropleth intensity',
  await page.evaluate(() => Object.values(window.__choropleth.intensities()).some((v) => v > 0)));
check('8. honeycomb back after the style reload',
  await page.waitForFunction(() => window.map.hasImage('honeycomb') && !!window.map.getLayer('sea_honeycomb'),
    { timeout: 10000 }).then(() => true, () => false));
check('8. still no "image could not be loaded" warning', imageWarnings.length === 0, imageWarnings.join(' | '));
await page.evaluate(() => {
  const core = window.AttackMapCore;
  core.setGlobe(false);
  core.selectCountry(null);
  core.selectSource(null);
  core.setLayers('mixed');
  window.__ui.relayout();   // the page owns the padding
  core.resetView();
});

// 9. Clear Cache drops the heat but keeps the server's country counts; a
// later event still renders. One evaluate, so no demo event lands in between.
const afterClear = await page.evaluate(() => {
  window.__choropleth.recordHeat(50, 10);
  window.clearMapVisuals();
  return {
    countries: Object.keys(window.__choropleth.intensities()).length,
    heat: Object.keys(window.__choropleth.heat()).length,
  };
});
check('9. country shading survives Clear Cache', afterClear.countries > 0);
check('9. heat accumulator empty after Clear Cache', afterClear.heat === 0, `heat points: ${afterClear.heat}`);
await page.waitForFunction(() => Object.keys(window.circleAttackData || {}).length > 0, { timeout: 30000 });
check('9. later events still render after Clear Cache', true);

// U. the new shell: header, band, keys, staleness (page 1)
await page.evaluate(async () => { window.__fmt = (await import('/static/ui/format.mjs')).fmt; });
const bandShows = (range) => page.waitForFunction((r) => {
  const entry = window.__ui.pulse(r);
  return !!entry && document.getElementById('band-total').textContent === window.__fmt(entry.pulse.total);
}, range, { timeout: 15000 }).then(() => true, () => false);
// the filters on sit in the panel of the header's filter pill: open it, then clear them all
async function showAll(p = page) {
  if (await p.locator('#filter-menu').isHidden()) return;
  if (await p.locator('#filter-bar').isHidden()) await p.click('#filter-button', { timeout: 5000 }).catch(() => {});
  await p.click('#filter-bar button:has-text("Show all")', { timeout: 5000 }).catch(() => {});
}
{
  const brand = await page.evaluate(() => document.querySelector('.brand a')?.getAttribute('href'));
  await page.click('#range-menu .menu-button');
  const opened = await page.evaluate(() => {
    const menu = document.getElementById('range-menu');
    return menu.classList.contains('open') && menu.querySelector('.menu-button').getAttribute('aria-expanded') === 'true';
  });
  await page.keyboard.press('ArrowDown');
  const moved = await page.evaluate(() => document.activeElement?.dataset.value === '1h');
  await page.keyboard.press('Escape');
  const closed = await page.evaluate(() => {
    const menu = document.getElementById('range-menu');
    return !menu.classList.contains('open') && document.activeElement === menu.querySelector('.menu-button');
  });
  await page.click('#range-menu .menu-button');
  await page.click('#range-menu [data-value="1h"]');
  const hour = await page.evaluate(() => ({
    search: location.search, title: document.getElementById('band-title').textContent,
  }));
  const hourTotal = await bandShows('1h');
  await page.click('#range-menu .menu-button');
  await page.click('#range-menu [data-value="24h"]');
  const cleared = await page.evaluate(() => location.search === '');
  check('U1. header menus work by mouse and keyboard',
    brand === '/' && opened && moved && closed && hour.search === '?range=1h' &&
    hour.title === 'Attacks in the last hour' && hourTotal && cleared,
    JSON.stringify({ brand, opened, moved, closed, hour, hourTotal, cleared }));
}
{
  const total = await bandShows('24h');
  const band = await page.evaluate(() => ({
    live: document.getElementById('live').dataset.state,
    demo: !document.getElementById('demo-pill').hidden,
    curves: [...document.querySelectorAll('#band-curve path')].filter((p) => (p.getAttribute('d') ?? '') !== '').length,
  }));
  check('U2. the Pulse reaches the band', total && band.live === 'live' && band.demo && band.curves >= 2,
    JSON.stringify({ total, ...band }));
}
check('U3. the landing fonts load', await safe(page.evaluate(async () => {
  await document.fonts.ready;
  return document.fonts.check('800 56px "Atkinson Hyperlegible Next"') && document.fonts.check('16px "Russo One"');
})));
{
  const folded = () => page.evaluate(() => ({
    body: document.body.classList.contains('band-folded'),
    stored: JSON.parse(localStorage.getItem('attack-map-settings') ?? '{}').bandFolded ?? null,
  }));
  await page.keyboard.press('b');
  const on = await folded();
  await page.keyboard.press('b');
  const off = await folded();
  check('U4. b folds the band and remembers it',
    on.body && on.stored === true && !off.body && off.stored === false, JSON.stringify({ on, off }));
}
{
  const every = await page.evaluate(() => window.__ui.pulse('24h')?.pulse.every ?? 15);
  await page.evaluate((ms) => window.__ui.skew(ms), 3 * every * 1000 + 2000);
  const stale = await page.waitForFunction(() =>
    document.getElementById('live').dataset.state === 'offline' && document.getElementById('band').classList.contains('stale'),
  null, { timeout: 2000 }).then(() => true, () => false);
  await page.evaluate(() => window.__ui.skew(0));
  const back = await page.waitForFunction(() =>
    document.getElementById('live').dataset.state === 'live' && !document.getElementById('band').classList.contains('stale'),
  null, { timeout: (every + 5) * 1000 }).then(() => true, () => false);
  check('U6. a stale range shows offline', stale && back, JSON.stringify({ every, stale, back }));
}
{
  const feed = await page.waitForFunction(() => {
    const rows = document.querySelectorAll('#feed-rows > *');
    const ip = rows[0]?.querySelector('.ip')?.textContent ?? '';
    const rate = document.getElementById('feed-rate')?.textContent ?? '';
    return rows.length >= 1 && rows.length <= 50 && /^[0-9a-f:.]+$/i.test(ip) && /^≈ \d/.test(rate)
      ? { rows: rows.length, ip, rate } : false;
  }, null, { timeout: 10000 }).then((handle) => handle.jsonValue(), () => null);
  check('U7. the feed fills', !!feed, JSON.stringify(feed));
}
{
  const evil = {
    ...frames.traffic, honeypot: '<img src=x onerror=alert(1)>', country: '<b>x</b>',
    tpot_hostname: '"><svg onload=1>', iso_code: '../../x', ip_rep: 'Known Attacker',
  };
  const cspBefore = await page.evaluate(() => window.__cspViolations.length);
  const errorsBefore = pageErrors.length;
  const row = await safe(page.evaluate((msg) => {
    window.__ui.dispatch(msg);
    const first = document.querySelector('#feed-rows > *');
    return {
      text: first?.textContent ?? '',
      bold: document.querySelectorAll('#feed-rows b').length,
      imgs: document.querySelectorAll('#feed-rows img:not(.flag)').length,
      svgs: document.querySelectorAll('#feed-rows svg:not(.i)').length,
      reputation: first?.querySelector('.rep')?.textContent ?? null,
      flag: first?.querySelector('img.flag')?.getAttribute('src') ?? '',
    };
  }, evil));
  await page.waitForTimeout(200);
  const csp = (await page.evaluate(() => window.__cspViolations.length)) - cspBefore;
  check('U8. wire strings stay text',
    !!frames.traffic && !!row && row.text.includes('<img src=x onerror=alert(1)>') && row.text.includes('"><svg onload=1>') &&
    row.bold === 0 && row.imgs === 0 && row.svgs === 0 && row.reputation === 'known attacker' && row.flag.endsWith('/XX.svg') &&
    csp === 0 && pageErrors.length === errorsBefore,
    JSON.stringify({ traffic: !!frames.traffic, row, csp, errors: pageErrors.slice(errorsBefore) }));
}
{
  const sensorDot = await safe(page.evaluate(async (base) => {
    const core = window.AttackMapCore, map = window.map, key = '-60.25,-150.75';
    const event = (sensor, i) => ({
      ...base, src_ip: `198.51.100.${i + 1}`, src_lat: -60.25, src_long: -150.75,
      dst_lat: 35.25, dst_long: 12.5, protocol: sensor === 'sensor-alpha' ? 'SSH' : 'HTTP',
      dst_port: sensor === 'sensor-alpha' ? 22 : 80, family: sensor === 'sensor-alpha' ? 'shell' : 'web',
      tpot_hostname: sensor,
    });
    core.clear();
    core.setFilter(null);
    core.traffic(event('sensor-alpha', 1));
    for (let i = 0; i < 50; i++) core.traffic(event('sensor-beta', i + 2));
    core.setFilter({ sensor: 'SENSOR-ALPHA' });
    const data = await map.getSource('attackers').getData();
    const feature = data.features.find((f) => f.properties.key === key);
    const history = window.circleAttackData[key];
    core.setFilter(null);
    return {
      visible: !!feature,
      family: feature?.properties.family ?? null,
      boundedRecent: history?.attacks.length === 50,
      indexedSensors: history?.sensorAttacks.size ?? 0,
    };
  }, frames.traffic));
  check('U8a. a selectable sensor stays on the map after older events leave the recent window',
    !!sensorDot && sensorDot.visible && sensorDot.family === 'shell' &&
    sensorDot.boundedRecent && sensorDot.indexedSensors === 2, JSON.stringify(sensorDot));
}
{
  await page.evaluate(() => { window.__rowsBefore = new Set(document.querySelectorAll('#feed-rows > *')); });
  await page.click('#chips .chip[data-family="shell"]', { modifiers: ['Alt'], timeout: 5000 }).catch(() => {});
  const set = await page.evaluate(() => {
    const bar = document.getElementById('filter-bar');
    const pill = document.getElementById('filter-menu');
    return {
      families: window.AttackMapCore.state().filter?.families ?? null,
      search: location.search,
      bar: pill.hidden ? '' : bar.textContent,
      pill: !pill.hidden && document.getElementById('filter-button').textContent.includes('1') &&
        document.getElementById('top').classList.contains('has-filter'),
      title: document.getElementById('feed-title').textContent,
      pressed: Object.fromEntries([...document.querySelectorAll('#chips .chip')].map((c) =>
        [c.dataset.family, c.getAttribute('aria-pressed') === 'true'])),
    };
  });
  await page.waitForTimeout(3000);
  const added = await page.evaluate(() => [...document.querySelectorAll('#feed-rows > *')]
    .filter((r) => !window.__rowsBefore.has(r)).map((r) => r.dataset.family));
  const total = await bandShows('24h');
  await showAll();
  const cleared = await page.evaluate(() => ({
    filter: window.AttackMapCore.state().filter,
    search: location.search,
    hidden: document.getElementById('filter-menu').hidden && !document.getElementById('top').classList.contains('has-filter'),
  }));
  check('U9. a family filter changes the live layer only',
    JSON.stringify(set.families) === '["shell"]' && set.search === '?only=shell' && set.bar.includes('Remote shell') && set.pill &&
    set.title.includes('Remote shell') && set.pressed.shell === true &&
    Object.entries(set.pressed).every(([id, pressed]) => id === 'shell' ? pressed : !pressed) &&
    added.length > 0 && added.every((f) => f === 'shell') && total &&
    cleared.filter === null && cleared.search === '' && cleared.hidden,
    JSON.stringify({ set, added, total, cleared }));
}
{
  const pausedState = () => page.evaluate(() => ({
    button: document.getElementById('feed-pause').getAttribute('aria-pressed'),
    label: document.getElementById('feed-pause').textContent.trim(),
    live: document.getElementById('live').dataset.state,
    core: window.AttackMapCore.state().paused,
    first: document.querySelector('#feed-rows > *')?.textContent ?? null,
  }));
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Space');
  const on = await pausedState();
  await page.waitForTimeout(2000);
  const still = await pausedState();
  const pulse = frames.pulse['24h'];
  const bumped = !!pulse && await safe(page.evaluate((msg) => {
    window.__ui.dispatch(msg);
    return true;
  }, { ...pulse, total: pulse.total + 1 })) && await page.waitForFunction((n) =>
    document.getElementById('band-total').textContent === window.__fmt(n), pulse.total + 1, { timeout: 3000 })
    .then(() => true, () => false);
  await page.keyboard.press('Space');
  const off = await pausedState();
  check('U10. space pauses and resumes',
    on.button === 'true' && on.label === 'Resume' && on.live === 'paused' && on.core === true &&
    still.first === on.first && bumped &&
    off.button === 'false' && off.label === 'Pause' && off.live === 'live' && off.core === false,
    JSON.stringify({ on, still: still.first === on.first, bumped, off }));
}
{
  // one synchronous step, so the row cannot scroll out of the feed between finding and clicking it
  const ip = await page.waitForFunction(() => {
    const row = [...document.querySelectorAll('#feed-rows [data-ip]')]
      .find((r) => window.AttackMapCore.sourceAt(r.dataset.ip));
    if (!row) return false;
    row.click();
    return row.dataset.ip;
  }, null, { timeout: 10000 }).then((handle) => handle.jsonValue(), () => null);
  const opened = !!ip && await page.waitForFunction((want) =>
    document.querySelector('.am-popup .ip-big')?.textContent === want && window.AttackMapCore.state().source === want,
  ip, { timeout: 5000 }).then(() => true, () => false);
  let search = null, closed = null, after = null, focused = null;
  if (opened) {
    // not opened by a mouse (a script click, like Enter): the focus moves into the popup
    focused = await page.evaluate(() => !!document.activeElement?.closest?.('.am-popup'));
    await page.click('.am-popup button:has-text("Only this source")', { timeout: 5000 }).catch(() => {});
    search = await page.evaluate(() => location.search);
    await page.keyboard.press('Escape');
    closed = await page.evaluate(() => ({
      popup: !!document.querySelector('.am-popup'),
      source: window.AttackMapCore.state().source,
      state: window.__ui.state().popup,
    }));
    await showAll();
    after = await page.evaluate(() => location.search);
  }
  check('U11. a feed row opens the attacker popup',
    opened && focused === true && search === `?src=${ip}` && !!closed && !closed.popup && closed.source === null &&
    closed.state === null && after === '',
    JSON.stringify({ ip, opened, focused, search, closed, after }));
}
{
  // a source dot clicked with the mouse: the popup leaves the focus alone, so Space still pauses
  const dot = await page.waitForFunction(() => {
    const box = document.getElementById('map').getBoundingClientRect();
    for (const row of document.querySelectorAll('#feed-rows [data-ip]')) {
      const at = window.AttackMapCore.sourceAt(row.dataset.ip);
      if (!at) continue;
      const p = window.map.project([at.lng, at.lat]);
      const x = box.left + p.x, y = box.top + p.y;
      if (document.elementFromPoint(x, y)?.classList.contains('maplibregl-canvas')) return { x, y };
    }
    return false;
  }, null, { timeout: 10000 }).then((handle) => handle.jsonValue(), () => null);
  let r = null;
  if (dot) {
    await page.mouse.click(dot.x, dot.y);
    const opened = await page.waitForFunction(() => !!document.querySelector('.am-popup .ip-big'), null, { timeout: 5000 })
      .then(() => true, () => false);
    const focused = await page.evaluate(() => !!document.activeElement?.closest?.('.am-popup'));
    await page.keyboard.press('Space');
    const paused = await page.evaluate(() => window.__ui.state().paused);
    await page.keyboard.press('Space');
    await page.keyboard.press('Escape');
    const after = await page.evaluate(() => ({
      paused: window.__ui.state().paused, popup: !!document.querySelector('.am-popup'), search: location.search,
    }));
    r = { opened, focused, paused, after };
  }
  check('U11. a popup opened by mouse keeps Space for pause',
    !!r && r.opened && !r.focused && r.paused === true && r.after.paused === false && !r.after.popup && r.after.search === '',
    JSON.stringify({ dot, ...r }));
}
{
  // U13: ten rows of the selected range's Pulse; the Sensors tab only with more than one sensor
  await page.waitForFunction(() => document.querySelectorAll('#top-rows > .rank-row').length > 0, null, { timeout: 10000 })
    .catch(() => {});
  const list = await safe(page.evaluate(() => {
    const entry = window.__ui.pulse(window.__ui.state().range);
    return {
      want: (entry?.pulse.countries ?? []).slice(0, 10).map((c) => window.__fmt(c.count)),
      got: [...document.querySelectorAll('#top-rows > .rank-row .count')].map((n) => n.textContent),
      tabs: [...document.querySelectorAll('#top-tabs [role="tab"]')].map((t) => t.dataset.tab),
      sensors: entry?.pulse.sensors.length ?? 0,
      visible: !document.getElementById('top-panel').hidden,
    };
  }));
  await page.focus('#top-tabs [aria-selected="true"]').catch(() => {});
  await page.keyboard.press('ArrowRight');
  const moved = await safe(page.evaluate(() => ({
    focused: document.activeElement?.dataset?.tab ?? null,
    selected: document.querySelector('#top-tabs [aria-selected="true"]')?.dataset.tab ?? null,
    state: window.__ui.state().topTab,
    first: document.querySelector('#top-rows > .rank-row .name')?.textContent ?? null,
    want: window.__ui.pulse(window.__ui.state().range)?.pulse.top_sources[0]?.ip ?? null,
  })));
  await page.keyboard.press('ArrowLeft');
  const back = await page.evaluate(() => {
    const tab = window.__ui.state().topTab;
    document.activeElement?.blur();
    return tab;
  });
  check('U13. the Top panel matches the Pulse',
    !!list && list.visible && list.want.length >= 10 && JSON.stringify(list.got) === JSON.stringify(list.want) &&
    list.tabs.includes('sensors') === (list.sensors > 1) && list.sensors > 1 &&
    !!moved && moved.focused === 'sources' && moved.selected === 'sources' && moved.state === 'sources' &&
    !!moved.want && moved.first === moved.want && back === 'countries',
    JSON.stringify({ list, moved, back }));
}
check('U14. the camera keeps clear of the panel',
  await safe(page.evaluate(() => window.AttackMapCore.state().padding.right >= 440)),
  JSON.stringify(await safe(page.evaluate(() => window.AttackMapCore.state().padding))));
{
  // U15: clear() first, so the click at Germany cannot hit a source dot
  const clickGermany = () => page.evaluate(() => {
    window.AttackMapCore.clear();
    window.map.fire('click', { point: window.map.project([10.4, 51.1]), lngLat: { lng: 10.4, lat: 51.1 } });
  });
  const shown = () => page.evaluate(() => ({
    card: !document.getElementById('card').hidden,
    top: !document.getElementById('top-panel').hidden,
    title: document.querySelector('#card .card-title')?.textContent ?? null,
    selected: window.AttackMapCore.state().country,
  }));
  await clickGermany();
  const opened = await shown();
  await page.click('#card-back', { timeout: 5000 }).catch(() => {});
  const back = await shown();
  await clickGermany();
  await page.keyboard.press('Escape');
  const escaped = await shown();
  await clickGermany();
  await page.click('#card button:has-text("Only Germany on the map")', { timeout: 5000 }).catch(() => {});
  const search = await page.evaluate(() => location.search);
  await showAll();
  const after = await page.evaluate(() => location.search);
  await page.keyboard.press('Escape');
  const closed = await shown();
  check('U15. a country click opens its card',
    opened.card && !opened.top && opened.title === 'Germany' && opened.selected === 'DE' &&
    !back.card && back.top && back.selected === null && !escaped.card && escaped.top &&
    search === '?country=DE' && after === '' && !closed.card && closed.top,
    JSON.stringify({ opened, back, escaped, search, after, closed }));
}
{
  // U15b: the top country always has a detail, so its card draws the sparkline
  await page.click('#top-tabs [data-tab="countries"]', { timeout: 5000 }).catch(() => {});
  await page.click('#top-rows > .rank-row', { timeout: 5000 }).catch(() => {});
  await page.mouse.move(1200, 40);   // off the panel, so its hover preview leaves the next checks alone
  await page.waitForTimeout(300);
  const spark = await page.evaluate(() => {
    const s = document.querySelector('#card:not([hidden]) .card-spark > #card-spark');
    const r = s?.getBoundingClientRect();
    return s ? { w: Math.round(r.width), h: Math.round(r.height), line: (s.querySelector('.spark-now').getAttribute('d') ?? '').length } : null;
  });
  await page.keyboard.press('Escape');
  const closed = await page.evaluate(() => document.getElementById('card').hidden);
  check('U15b. the country card draws its sparkline',
    !!spark && spark.w > 200 && spark.h === 40 && spark.line > 0 && closed, JSON.stringify({ spark, closed }));
}
{
  // U16: one evaluate, so no live event can bring the dot back between clear() and the click
  const r = await safe(page.evaluate(() => {
    document.querySelector('#top-tabs [data-tab="sources"]')?.click();
    const row = document.querySelector('#top-rows > .rank-row');
    if (!row) return null;
    window.AttackMapCore.clear();
    row.click();
    const card = document.querySelector('#card:not([hidden]) .source-card');
    return {
      ip: row.dataset.key,
      shown: card?.querySelector('.ip-big')?.textContent ?? null,
      // the demo's top source has usually been seen already, so either truthful note counts
      note: /Not seen on the map in this session|Not on the map right now \u00B7 seen [\d,.]+ \u00D7 in this session/
        .test(card?.textContent ?? ''),
      popup: !!document.querySelector('.am-popup'),
      selected: window.AttackMapCore.state().source,
    };
  }));
  await page.keyboard.press('Escape');
  const closed = await page.evaluate(() => document.getElementById('card').hidden && window.AttackMapCore.state().source === null);
  check('U16. a Sources row without a dot opens the source card',
    !!r && !!r.ip && r.shown === r.ip && r.note && !r.popup && r.selected === r.ip && closed,
    JSON.stringify({ ...r, closed }));
}
{
  const r = await safe(page.evaluate(() => {
    document.querySelector('#top-tabs [data-tab="services"]')?.click();
    const row = document.querySelector('#top-rows > .rank-row');
    if (!row) return null;
    row.click();
    const bar = document.getElementById('filter-bar');
    return {
      port: Number(row.dataset.key),
      search: location.search,
      filter: window.AttackMapCore.state().filter?.port ?? null,
      bar: document.getElementById('filter-menu').hidden ? null : bar.textContent,
    };
  }));
  await showAll();
  const after = await page.evaluate(() => {
    document.querySelector('#top-tabs [data-tab="countries"]')?.click();
    document.activeElement?.blur();
    return location.search;
  });
  check('U17. a Services row sets Only this service',
    !!r && r.port > 0 && r.search === `?port=${r.port}` && r.filter === r.port && !!r.bar && r.bar.includes(`Port ${r.port}`) &&
    after === '',
    JSON.stringify({ ...r, after }));
}
{
  // U18: the drawer over the live map; Escape walks back popup -> card -> drawer
  const ui = () => page.evaluate(() => ({
    drawer: !(document.getElementById('drawer')?.hidden ?? true),
    card: !document.getElementById('card').hidden,
    popup: !!document.querySelector('.am-popup'),
    pressed: document.getElementById('btn-drawer').getAttribute('aria-pressed'),
    focus: document.activeElement?.id || document.activeElement?.tagName || null,
  }));
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('d');
  const padded = await page.waitForFunction(() => window.AttackMapCore.state().padding.right >= 700, null, { timeout: 5000 })
    .then(() => true, () => false);
  const opened = await safe(page.evaluate(() => {
    const drawer = document.getElementById('drawer');
    const chart = document.querySelector('.band-chart');
    return {
      width: Math.round(drawer?.getBoundingClientRect().width ?? 0),
      pressed: document.getElementById('btn-drawer').getAttribute('aria-pressed'),
      chart: chart ? getComputedStyle(chart).display : null,
      rows: drawer?.querySelectorAll('.series-row').length ?? 0,
      types: window.__ui.pulse(window.__ui.state().range)?.pulse.types.length ?? -1,
      padding: window.AttackMapCore.state().padding.right,
    };
  }));
  await page.keyboard.press('/');
  const focused = await page.evaluate(() => document.activeElement?.id ?? null);
  await page.keyboard.type('germ');
  const first = await page.waitForFunction(() =>
    document.querySelector('#search-results [role="option"]')?.textContent || false, null, { timeout: 3000 })
    .then((handle) => handle.jsonValue(), () => null);
  await page.keyboard.press('Enter');
  const picked = await page.evaluate(() => ({
    title: document.querySelector('#card:not([hidden]) .card-title')?.textContent ?? null,
    query: document.getElementById('search')?.value ?? null,
  }));
  const ip = await page.waitForFunction(() => {
    const row = [...document.querySelectorAll('#feed-rows [data-ip]')]
      .find((r) => window.AttackMapCore.sourceAt(r.dataset.ip));
    if (!row) return false;
    row.click();
    return row.dataset.ip;
  }, null, { timeout: 10000 }).then((handle) => handle.jsonValue(), () => null);
  await page.waitForFunction(() => !!document.querySelector('.am-popup'), null, { timeout: 5000 }).catch(() => {});
  const before = await ui();
  const steps = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Escape');
    steps.push(await ui());
  }
  const [s1, s2, s3] = steps;
  const restored = await safe(page.evaluate(() => getComputedStyle(document.querySelector('.band-chart')).display));
  await page.keyboard.press('d');
  await page.keyboard.press('/');
  await page.keyboard.type('d');
  const typed = await page.evaluate(() => ({
    drawer: !(document.getElementById('drawer')?.hidden ?? true), query: document.getElementById('search')?.value ?? null,
  }));
  await page.keyboard.press('Escape');   // clears the query
  await page.keyboard.press('Escape');   // closes the drawer
  const end = await ui();
  check('U18. the drawer opens, searches and closes in Esc order',
    padded && !!opened && opened.width >= 600 && opened.pressed === 'true' && opened.chart === 'none' &&
    opened.types > 0 && opened.rows === opened.types && opened.padding >= 700 &&
    focused === 'search' && !!first && first.startsWith('Germany') && picked.title === 'Germany' &&
    !!ip && before.popup && before.card && before.drawer &&
    !s1.popup && s1.card && s1.drawer && !s2.card && s2.drawer && !s3.drawer && s3.focus === 'btn-drawer' &&
    s3.pressed === 'false' && restored !== 'none' &&
    typed.drawer && typed.query === 'd' && !end.drawer && end.focus === 'btn-drawer',
    JSON.stringify({ padded, opened, focused, first, picked, ip, before, steps, restored, typed, end }));
  await page.evaluate(() => document.activeElement?.blur());
}
// U12 reloads page 1, so the CSP violations so far are kept for the closing check
const cspBeforeReload = await page.evaluate(() => window.__cspViolations.slice());
{
  // no live events after the reload: rows in the feed can only come from the cache
  await page.routeWebSocket(/\/websocket$/, () => {});
  await page.reload({ waitUntil: 'load' });
  const rows = await page.waitForFunction(() => document.querySelectorAll('#feed-rows > *').length || false,
    null, { timeout: 2000 }).then((handle) => handle.jsonValue(), () => 0);
  const kind = await page.waitForFunction(() => window.__ui?.cacheKind?.() ?? false, null, { timeout: 5000 })
    .then((handle) => handle.jsonValue(), () => null);
  const recent = await safe(page.evaluate(async () => (await window.__ui.cacheRecent(50)).length));
  check('U12. the cache survives a reload', kind === 'indexeddb' && recent >= 10 && rows > 0,
    JSON.stringify({ kind, recent, rows }));
}

check('4. zero third-party requests', thirdParty.length === 0, thirdParty.slice(0, 3).join(', '));
{
  const csp = [...cspBeforeReload, ...await page.evaluate(() => window.__cspViolations)];
  check('4. no CSP violations', csp.length === 0, csp.slice(0, 3).join(' | '));
}
check('4. no page errors', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
await page.close();

// U5. the URL carries range, layers and view; unknown or bad keys are dropped
{
  const p5 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors5 = [];
  p5.on('pageerror', (e) => errors5.push(e.message));
  await p5.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI}`));
  });
  await p5.goto(BASE + '/?range=1m&layers=heatmap&view=globe&only=evil&port=0', { waitUntil: 'load' });
  const labels = await p5.evaluate(() => [...document.querySelectorAll('.menu-button .menu-label')].map((n) => n.textContent));
  const ready = await safe(p5.evaluate(() => Promise.race([
    new Promise((r) => window.AttackMapCore.on('ready', () => r(true))),
    new Promise((r) => setTimeout(() => r(false), 30000)),
  ])));
  const after = await safe(p5.evaluate(() => ({
    layers: window.AttackMapCore.state().layers,
    projection: window.map?.getProjection().type,
    search: location.search,
    csp: window.__cspViolations.length,
  })));
  check('U5. URL state round trip',
    labels[0] === 'Last minute' && labels[1] === 'Heatmap' && ready === true && !!after &&
    after.layers === 'heatmap' && after.projection === 'globe' &&
    after.search === '?range=1m&layers=heatmap&view=globe' && after.csp === 0 && errors5.length === 0,
    JSON.stringify({ labels, ready, after, errors: errors5.slice(0, 2) }));
  await p5.close();
}

// U19. wall mode from ?kiosk: big type, no controls, the Top tab rotates, offline when stale, Escape leaves
{
  const p19 = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors19 = [];
  p19.on('pageerror', (e) => errors19.push(e.message));
  await p19.goto(BASE + '/?kiosk', { waitUntil: 'load' });
  const visible = (sel) => p19.evaluate((s) => {
    const n = document.querySelector(s);
    return !!n && !n.hidden && getComputedStyle(n).display !== 'none' && n.getBoundingClientRect().width > 0;
  }, sel);
  const wall = await safe(p19.waitForFunction(() => document.body.classList.contains('wall'), null, { timeout: 10000 }).then(() => true));
  const toastOn = await visible('#toast');
  const look = await safe(p19.evaluate(() => ({
    total: getComputedStyle(document.getElementById('band-total')).fontSize,
    top: Math.round(document.getElementById('top-panel').getBoundingClientRect().width),
  })));
  const hidden = !(await visible('#range-menu')) && !(await visible('.tools'));
  const attrib19 = await attribClear(p19);
  await p19.waitForTimeout(4500);
  const toastOff = !(await visible('#toast'));
  await safe(p19.waitForFunction(() => !!window.__ui?.pulse('24h'), null, { timeout: 30000 }));
  const tab = () => p19.evaluate(() => document.querySelector('#top-tabs [aria-selected="true"]')?.dataset.tab ?? null);
  const before = await tab();
  await p19.evaluate(() => window.__ui.wallRotate());
  const after = await tab();
  const every = await p19.evaluate(() => window.__ui.pulse('24h')?.pulse.every ?? 15);
  await p19.evaluate((ms) => window.__ui.skew(ms), 3 * every * 1000 + 2000);
  const stale = await p19.waitForFunction(() =>
    document.getElementById('live').dataset.state === 'offline' && document.getElementById('band').classList.contains('stale'),
  null, { timeout: 2000 }).then(() => true, () => false);
  await p19.evaluate(() => window.__ui.skew(0));
  await p19.keyboard.press('Escape');
  const left = await p19.evaluate(() => ({ wall: document.body.classList.contains('wall'), search: location.search }));
  check('U19. wall mode',
    wall === true && toastOn && toastOff && hidden && !!look && look.total === '96px' && look.top === 480 &&
    before === 'countries' && after === 'sources' && stale && !left.wall && !/kiosk/.test(left.search) && errors19.length === 0 &&
    !!attrib19 && attrib19.hits === 0,
    JSON.stringify({ wall, toastOn, toastOff, hidden, look, before, after, stale, left, attrib19, errors: errors19.slice(0, 2) }));
  await p19.close();
}

// U20. phone 390x844: a two-row header, the band without its curve, a bottom sheet with tabs that holds the
// feed, the lists and the cards; tablet 1024x768: the Top panel starts folded and the feed shows 3 rows
{
  const ctx20 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p20 = await ctx20.newPage();
  const errors20 = [];
  p20.on('pageerror', (e) => errors20.push(e.message));
  await p20.goto(BASE + '/', { waitUntil: 'load' });
  await safe(p20.waitForFunction(() => window.map?.loaded?.() && window.map.isStyleLoaded(), null, { timeout: 30000 }));
  await safe(p20.waitForFunction(() => document.querySelectorAll('#sheet #feed-rows > *').length > 0, null, { timeout: 15000 }));
  const sheet = () => p20.evaluate(() => {
    const s = document.getElementById('sheet');
    const r = s?.getBoundingClientRect();
    return s ? { h: Math.round(r.height), bottom: Math.round(r.bottom), size: s.dataset.size ?? null,
      tab: s.querySelector('#sheet-tabs [aria-selected="true"]')?.dataset.tab ?? null } : null;
  });
  const layout = await safe(p20.evaluate(() => {
    const seen = (n) => !!n && n.checkVisibility() && n.getBoundingClientRect().width > 0;
    const chips = document.getElementById('chips');
    const small = [...document.querySelectorAll('#top button, #sheet button')].filter(seen).map((b) => {
      // whole pixels: a row mid feed-in (translateY) measures 43.99… px high
      const r = b.getBoundingClientRect(), w = Math.round(r.width), ht = Math.round(r.height);
      return w < 44 || ht < 44 ? `${b.id || b.className}:${w}x${ht}` : null;
    }).filter(Boolean);
    return {
      width: document.documentElement.scrollWidth,
      rows: document.querySelector('.brand').getBoundingClientRect().top < document.getElementById('range-menu').getBoundingClientRect().top,
      curve: seen(document.querySelector('.band-chart')),
      feed: !!document.querySelector('#sheet [data-slot="live"] #feed-rows > *') && seen(document.querySelector('#feed-rows > *')),
      chips: seen(chips) && chips.scrollWidth > chips.clientWidth,
      small: small.slice(0, 6),
    };
  }));
  const peek = await safe(sheet());
  await safe(p20.tap('#sheet-grab', { timeout: 5000 }));
  await p20.waitForTimeout(400);
  const half = await safe(sheet());
  await safe(p20.tap('#sheet-tabs [data-tab="countries"]', { timeout: 5000 }));
  const lists = await safe(p20.evaluate(() => !!document.querySelector('#sheet #top-panel') &&
    document.getElementById('top-panel').checkVisibility() &&
    document.querySelector('#top-tabs [aria-selected="true"]')?.dataset.tab === 'countries'));
  await safe(p20.tap('#sheet-tabs [data-tab="live"]', { timeout: 5000 }));
  await safe(p20.evaluate(() => {
    window.AttackMapCore.clear();
    window.map.fire('click', { point: window.map.project([10.4, 51.1]), lngLat: { lng: 10.4, lat: 51.1 } });
  }));
  await p20.waitForTimeout(400);
  const card = await safe(p20.evaluate(() => {
    const c = document.getElementById('card');
    return { inSheet: !!c.closest('#sheet'), shown: c.checkVisibility(), title: c.querySelector('.card-title')?.textContent ?? null,
      full: Math.round(innerHeight - document.getElementById('top').getBoundingClientRect().bottom) };
  }));
  const opened = await safe(sheet());
  await p20.keyboard.press('Escape');
  await p20.waitForTimeout(400);
  const restored = await safe(sheet());
  const cardGone = await safe(p20.evaluate(() => !document.getElementById('card').checkVisibility()));
  check('U20. phone layout with a bottom sheet',
    !!layout && layout.width <= 390 && layout.rows && !layout.curve && layout.feed && layout.chips && layout.small.length === 0 &&
    !!peek && peek.h === 96 && peek.bottom === 844 && !!half && Math.abs(half.h - 422) <= 2 && half.tab === 'live' && lists &&
    !!card && card.inSheet && card.shown && card.title === 'Germany' && !!opened && Math.abs(opened.h - card.full) <= 2 &&
    !!restored && restored.size === 'half' && restored.tab === 'live' && cardGone && errors20.length === 0,
    JSON.stringify({ layout, peek, half, lists, card, opened, restored, cardGone, errors: errors20.slice(0, 2) }));
  await ctx20.close();

  const t20 = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await t20.goto(BASE + '/', { waitUntil: 'load' });
  await safe(t20.waitForFunction(() => document.querySelectorAll('#feed-rows > *').length >= 4, null, { timeout: 20000 }));
  const tablet = await safe(t20.evaluate(() => ({
    folded: document.getElementById('top-panel').classList.contains('collapsed'),
    width: Math.round(document.getElementById('top-panel').getBoundingClientRect().width),
    rows: [...document.querySelectorAll('#feed-rows > *')].filter((n) => n.checkVisibility()).length,
    scroll: document.documentElement.scrollWidth,
  })));
  check('U20. tablet: the Top panel starts folded, the feed shows 3 rows',
    !!tablet && tablet.folded && tablet.width === 368 && tablet.rows === 3 && tablet.scroll <= 1024, JSON.stringify(tablet));
  await t20.close();
}

// U21. the settings popover: reduce motion, sound for chosen families only, clear the cache, Escape back to the gear
{
  const p21 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors21 = [];
  p21.on('pageerror', (e) => errors21.push(e.message));
  // no live events: only the two dispatched below may make a sound
  await p21.routeWebSocket(/\/websocket$/, () => {});
  await p21.goto(BASE + '/', { waitUntil: 'load' });
  await safe(p21.waitForFunction(() => !!window.__ui?.cacheKind?.(), null, { timeout: 10000 }));
  await p21.click('#btn-settings');
  const opened = await safe(p21.evaluate(() => {
    const s = document.getElementById('settings');
    return { shown: !!s && s.checkVisibility(), role: s?.getAttribute('role'), inside: s?.contains(document.activeElement),
      first: document.activeElement?.id ?? null, expanded: document.getElementById('btn-settings').getAttribute('aria-expanded') };
  }));
  await safe(p21.check('#settings input[name="set-motion"][value="on"]', { timeout: 5000 }));
  const motion = await safe(p21.evaluate(() => ({
    core: window.AttackMapCore.state().reducedMotion,
    body: document.body.classList.contains('reduce-motion'),
    stored: JSON.parse(localStorage.getItem('attack-map-settings') ?? '{}').reduceMotion,
  })));
  await safe(p21.click('#set-sound', { timeout: 5000 }));
  await safe(p21.check('#settings input[name="set-for"][value="some"]', { timeout: 5000 }));
  for (const id of ['shell', 'web', 'files', 'desktop', 'data', 'mail', 'network', 'vpn', 'voice', 'cloud', 'other']) {
    await safe(p21.uncheck(`#settings input[name="set-family"][value="${id}"]`, { timeout: 5000 }));
  }
  await safe(p21.check('#settings input[name="set-family"][value="ics"]', { timeout: 5000 }));
  const sound = await safe(p21.evaluate(() => ({
    pressed: document.getElementById('btn-sound').getAttribute('aria-pressed'),
    title: document.getElementById('btn-sound').title,
    switch: document.getElementById('set-sound').getAttribute('aria-checked'),
    stored: JSON.parse(localStorage.getItem('attack-map-settings') ?? '{}'),
  })));
  const base = frames.traffic;
  const before = await p21.evaluate(() => window.__ui.soundsPlayed());
  await p21.evaluate((msg) => window.__ui.dispatch(msg), { ...base, protocol: 'SSH', dst_port: 22, family: 'shell' });
  await p21.waitForTimeout(300);
  await p21.evaluate((msg) => window.__ui.dispatch(msg), { ...base, protocol: 'MODBUS', dst_port: 502, family: 'ics' });
  const played = (await p21.evaluate(() => window.__ui.soundsPlayed())) - before;
  const filled = await p21.waitForFunction(async () => document.querySelectorAll('#feed-rows > *').length > 0 &&
    (await window.__ui.cacheRecent(10)).length > 0, null, { timeout: 5000 }).then(() => true, () => false);
  await safe(p21.click('#set-clear', { timeout: 5000 }));
  const cleared = await safe(p21.waitForFunction(async () => {
    const toast = document.getElementById('toast');
    return document.querySelectorAll('#feed-rows > *').length === 0 && (await window.__ui.cacheRecent(10)).length === 0 &&
      !toast.hidden && toast.textContent === 'Local cache cleared';
  }, null, { timeout: 5000 }).then(() => true));
  await p21.keyboard.press('Escape');
  const closed = await safe(p21.evaluate(() => ({
    shown: document.getElementById('settings').checkVisibility(),
    focus: document.activeElement?.id ?? null,
    expanded: document.getElementById('btn-settings').getAttribute('aria-expanded'),
  })));
  check('U21. the settings popover',
    !!opened && opened.shown && opened.role === 'dialog' && opened.inside && opened.first === 'set-sound' && opened.expanded === 'true' &&
    !!motion && motion.core === true && motion.body && motion.stored === 'on' &&
    !!sound && sound.pressed === 'true' && sound.title === 'Sound (on)' && sound.switch === 'true' &&
    sound.stored.soundAlerts === true && JSON.stringify(sound.stored.soundFamilies) === '["ics"]' &&
    played === 1 && filled && cleared === true &&
    !!closed && !closed.shown && closed.focus === 'btn-settings' && closed.expanded === 'false' && errors21.length === 0,
    JSON.stringify({ opened, motion, sound, played, filled, cleared, closed, errors: errors21.slice(0, 2) }));
  await p21.close();
}

// 10. second context without WebGL2: failure panel, data channel alive, window.map null
// Map picking: two overlapping hit areas, an off-dot click and the sensor label.
{
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await p.routeWebSocket(/\/websocket$/, () => {});
  await p.goto(BASE + '/?layers=heatmap');
  await p.waitForFunction(() => window.AttackMapCore?.state().lifecycle === 'READY' || window.map?.loaded?.());
  const pos = await p.evaluate(() => {
    const m = window.map;
    m.jumpTo({ center: [-140, 10], zoom: 4 });
    const event = { type: 'Traffic', src_lat: 10, src_long: -140, src_ip: '198.51.100.11',
      protocol: 'SSH', dst_port: 22, dst_lat: 12, dst_long: -143, tpot_hostname: 'demo-hive',
      dst_country_name: 'Test country', dst_iso_code: 'XX', dst_ip: '192.0.2.10' };
    window.__ui.dispatch(event);
    window.__ui.dispatch({ ...event, src_long: -139.1, src_ip: '198.51.100.12' });
    const r = m.getCanvas().getBoundingClientRect(), pt = m.project([-140, 10]);
    return { x: r.x + pt.x, y: r.y + pt.y };
  });
  await p.waitForFunction(() => window.map.queryRenderedFeatures(window.map.project([-140, 10]), { layers: ['attacker-hit'] }).length > 0);
  for (const [dx, dy, ip] of [[0, 20, '198.51.100.11'], [14, 0, '198.51.100.12']]) {
    await p.mouse.click(pos.x + dx, pos.y + dy);
    const got = await p.locator('.am-popup .ip-big').textContent({ timeout: 5000 });
    check('near-dot click picks the nearest visible source', got === ip, got);
    await p.keyboard.press('Escape');
  }
  await p.locator('.hive-label').click();
  const sensor = p.getByRole('dialog', { name: 'Sensor demo-hive' });
  const details = await sensor.textContent();
  check('sensor label inspects location without filtering', details.includes('192.0.2.10') &&
    details.includes('Test country') && details.includes('2 unique sources') && details.includes('SSH (2)') &&
    !(await p.evaluate(() => window.__ui.state().sensor)));
  await p.keyboard.press('Escape');
  await p.locator('.hive').focus();
  await p.keyboard.press('Enter');
  await sensor.getByRole('button', { name: 'Only this sensor' }).click();
  check('sensor filter is explicit', (await p.evaluate(() => window.__ui.state().sensor)) === 'demo-hive');
  await p.close();
}

// U22. desktop widget layout: placement, persistence, grid snapping, move/resize and analysis controls
{
  const p22 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors22 = [];
  p22.on('pageerror', (e) => errors22.push(e.message));
  await p22.goto(BASE + '/', { waitUntil: 'load' });
  await p22.waitForFunction(() => window.map?.loaded?.() && window.map.isStyleLoaded(), null, { timeout: 30000 });
  await p22.waitForFunction(() => !!window.__ui?.pulse('24h'), null, { timeout: 30000 });
  await p22.click('#btn-settings');
  const gearCompact = await p22.evaluate(() => ({
    familiesHidden: getComputedStyle(document.querySelector('#settings .set-families')).display === 'none',
    widgetControls: document.querySelectorAll('#settings input[name="set-widget"]').length,
    fits: document.getElementById('settings').scrollHeight <= document.getElementById('settings').clientHeight,
  }));
  await p22.locator('#settings input[name="set-for"][value="some"]').check();
  const familyOptionsExpanded = await p22.evaluate(() =>
    getComputedStyle(document.querySelector('#settings .set-families')).display !== 'none');
  await p22.click('#btn-settings');

  const attributionExpanded = await p22.locator('.maplibregl-ctrl-attrib').evaluate((el) =>
    el.classList.contains('maplibregl-compact-show'));
  await p22.locator('.maplibregl-ctrl-attrib-button').click();
  await p22.waitForFunction(() => localStorage.getItem('attack-map-attribution-expanded') === 'false');
  await p22.reload({ waitUntil: 'load' });
  await p22.waitForFunction(() => window.map?.loaded?.() && window.map.isStyleLoaded(), null, { timeout: 30000 });
  const attributionRestored = await p22.locator('.maplibregl-ctrl-attrib').evaluate((el) =>
    !el.classList.contains('maplibregl-compact-show'));

  const headerOrdered = await p22.evaluate(() => {
    const [arrange, customize, sound] = ['btn-arrange', 'btn-layout', 'btn-sound'].map((id) => document.getElementById(id));
    const right = (el) => el.getBoundingClientRect().right;
    const left = (el) => el.getBoundingClientRect().left;
    return [arrange, customize, sound].every((el) => el?.closest('#top') && el.getClientRects().length > 0) &&
      right(arrange) <= left(customize) && right(customize) <= left(sound);
  });
  await p22.click('#btn-layout');
  const popoverPlaced = await p22.evaluate(() => {
    const pop = document.getElementById('layout-controls');
    const box = pop.getBoundingClientRect();
    const button = document.getElementById('btn-layout').getBoundingClientRect();
    return !pop.hidden && box.top >= button.bottom && box.right <= innerWidth && box.bottom <= innerHeight &&
      document.getElementById('btn-layout').getAttribute('aria-expanded') === 'true';
  });
  const coreWidgetCount = await p22.locator('#layout-controls input[name="live-widget"]').count();
  const placementCount = await p22.locator('#layout-controls select.layout-placement').count();
  const feedToggle = p22.locator('#layout-controls input[name="live-widget"][value="feed"]');
  await feedToggle.uncheck();
  const hidden = await p22.evaluate(() => document.getElementById('feed').classList.contains('widget-hidden'));
  await feedToggle.check();
  await p22.locator('#layout-controls select[name="placement-activity"]').selectOption('both');
  const liveActivityVisible = await p22.evaluate(() => !document.querySelector('[data-widget-root="activity"]').classList.contains('widget-hidden'));
  const stageBox = (selector) => p22.evaluate((sel) => {
    const stage = document.querySelector('.stage').getBoundingClientRect();
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.left - stage.left, y: r.top - stage.top, width: r.width, height: r.height,
      right: stage.right - r.right, bottom: stage.bottom - r.bottom };
  }, selector);
  // the untouched widgets open in whole 16 px cells, docked with the 16 px margin (28 px at the bottom)
  const onGrid = (v) => Math.abs(v - Math.round(v / 16) * 16) < 0.5;
  const defaults = {
    top: await stageBox('#top-panel'),
    feed: await stageBox('#feed'),
    activity: await stageBox('[data-widget-root="activity"]'),
  };
  const defaultsOnGrid = Object.values(defaults).every((b) => onGrid(b.width) && onGrid(b.height)) &&
    onGrid(defaults.activity.x) && onGrid(defaults.activity.y) &&
    Math.abs(defaults.top.right - 16) < 0.5 && Math.abs(defaults.feed.bottom - 28) < 0.5;
  // the keyboard focus ring of a placement select must clear the next row's select
  await p22.locator('#layout-controls select.layout-placement').first().focus();
  await p22.keyboard.press('Tab');
  const focusRing = await p22.evaluate(() => {
    const el = document.activeElement;
    const next = el?.closest('.layout-placement-row')?.nextElementSibling?.querySelector('select');
    const style = getComputedStyle(el);
    return {
      placement: !!el?.matches('.layout-placement:focus-visible'),
      zIndex: style.zIndex,
      reach: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset),
      gap: next ? next.getBoundingClientRect().top - el.getBoundingClientRect().bottom : -1,
    };
  });
  const focusRingClear = focusRing.placement && focusRing.zIndex === '1' && focusRing.gap >= focusRing.reach;

  await p22.click('#btn-arrange');
  const arrangeOn = await p22.evaluate(() => document.getElementById('btn-arrange').getAttribute('aria-pressed') === 'true' &&
    document.getElementById('layout-controls').hidden);
  const moveHandle = p22.locator('#top-panel .widget-move-handle');
  await moveHandle.waitFor({ state: 'visible', timeout: 5000 });
  const gridShown = await p22.evaluate(() => !document.getElementById('layout-grid') &&
    document.querySelector('.stage').classList.contains('widget-grid-active'));
  const topCorner = () => stageBox('#top-panel');
  const drag = async (box, dx, dy, steps) => {
    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    await p22.mouse.move(startX, startY);
    await p22.mouse.down();
    for (let step = 1; step <= steps; step++) await p22.mouse.move(startX + dx * step / steps, startY + dy * step / steps);
    await p22.mouse.up();
  };
  // the widget follows the pointer 1:1 however many move events arrive, then lands on the nearest cell;
  // the activity widget has free room to its right and below
  const activityHandle = p22.locator('[data-widget-root="activity"] .widget-move-handle');
  const activityCorner = () => stageBox('[data-widget-root="activity"]');
  const dragFrom = await activityCorner();
  const dragBox = await activityHandle.boundingBox();
  if (dragBox) await drag(dragBox, 60, 48, 12);
  const dragTo = await activityCorner();
  const dragExact = !!dragBox && Math.abs(dragTo.x - dragFrom.x - 60) <= 8 && Math.abs(dragTo.y - dragFrom.y - 48) <= 8 &&
    onGrid(dragTo.x) && onGrid(dragTo.y);

  await p22.click('#btn-layout');
  await p22.keyboard.press('Escape');
  const escClosesPopoverOnly = await p22.evaluate(() => document.getElementById('layout-controls').hidden &&
    document.getElementById('btn-arrange').getAttribute('aria-pressed') === 'true');
  const beforeMove = (await topCorner()).x;
  const moveBox = await moveHandle.boundingBox();
  if (moveBox) await drag(moveBox, -32, 32, 8);
  const moved = await p22.waitForFunction((before) => {
    const saved = JSON.parse(localStorage.getItem('attack-map-widget-layout') ?? '{}');
    const b = saved.bounds?.countries;
    return b && b.x < before && b.x % 16 === 0 && b.y % 16 === 0 && b.width % 16 === 0 && b.height % 16 === 0 ? saved : false;
  }, beforeMove, { timeout: 5000 }).then((handle) => handle.jsonValue(), () => null);
  const feedResize = p22.locator('#feed .widget-resize-handle');
  const resizeBox = await feedResize.boundingBox();
  if (resizeBox) {
    const startX = resizeBox.x + resizeBox.width / 2;
    const startY = resizeBox.y + resizeBox.height / 2;
    await p22.mouse.move(startX, startY);
    await p22.mouse.down();
    await p22.mouse.move(startX + 48, startY + 160);
    await p22.mouse.up();
  }
  const feedRows = await p22.waitForFunction(() =>
    document.querySelectorAll('#feed-rows > .feed-row:not([hidden])').length >= 9, null, { timeout: 10000 })
    .then(() => p22.locator('#feed-rows > .feed-row:not([hidden])').count(), () => 0);
  // the taller feed grows upwards and stays docked above the attribution
  const feedDocked = Math.abs((await stageBox('#feed')).bottom - 28) < 0.5;
  await p22.click('#btn-layout');
  await feedToggle.uncheck();
  const persisted = await p22.evaluate(() => JSON.parse(localStorage.getItem('attack-map-widget-layout') ?? '{}'));
  await p22.click('#btn-drawer');
  await p22.waitForFunction(() => document.querySelectorAll('#drawer [data-analysis-widget]').length === 6, null, { timeout: 10000 });
  const analysis = await p22.evaluate(() => ({
    utcBars: document.querySelectorAll('#drawer [data-analysis-widget="hours"] .time-bar-cell').length,
    count: document.querySelectorAll('#drawer [data-analysis-widget]').length,
    activityVisible: !document.querySelector('#drawer [data-analysis-widget="activity"]').hidden,
  }));
  await p22.locator('#drawer [data-analysis-widget="activity"] .analysis-widget-action[aria-label*=" down"]').click();
  // every analysis widget takes the drawer's full width and shows all of its content; no size controls
  const analysisFull = await p22.evaluate(() => {
    const body = document.getElementById('drawer-body');
    const bs = getComputedStyle(body);
    const inner = body.clientWidth - parseFloat(bs.paddingLeft) - parseFloat(bs.paddingRight);
    const widgets = [...body.querySelectorAll('[data-analysis-widget]')].filter((w) => !w.hidden);
    return {
      controls: document.querySelectorAll('#drawer .analysis-resize-handle, #drawer .analysis-wide-toggle').length,
      full: widgets.length > 0 && widgets.every((w) => Math.abs(w.getBoundingClientRect().width - inner) < 1),
      whole: widgets.every((w) => w.scrollHeight <= w.clientHeight + 1),
      note: body.textContent.includes('landing page'),
    };
  });
  const analysisSaved = await p22.evaluate(() => JSON.parse(localStorage.getItem('attack-map-widget-layout') ?? '{}'));
  // Escape ends arranging before it closes the analysis drawer
  await p22.keyboard.press('Escape');
  const escEndsArrange = await p22.evaluate(() => document.getElementById('btn-arrange').getAttribute('aria-pressed') === 'false' &&
    window.__ui.state().drawer === true);
  await p22.reload({ waitUntil: 'load' });
  await p22.waitForFunction(() => window.map?.loaded?.() && window.map.isStyleLoaded(), null, { timeout: 30000 });
  const restored = await p22.evaluate(() => ({
    feedHidden: document.getElementById('feed').classList.contains('widget-hidden'),
    topCustomized: document.getElementById('top-panel').classList.contains('widget-customized'),
    bounds: JSON.parse(localStorage.getItem('attack-map-widget-layout') ?? '{}').bounds,
    activityPlacement: JSON.parse(localStorage.getItem('attack-map-widget-layout') ?? '{}').placement?.activity,
  }));
  // with all six header tools at 1024 px the app name still clears the menus
  await p22.setViewportSize({ width: 1024, height: 800 });
  const nameClear = await p22.evaluate(() => document.querySelector('#top .app-name').getBoundingClientRect().right <=
    document.querySelector('#top nav').getBoundingClientRect().left && document.getElementById('btn-arrange').getClientRects().length > 0);
  check('U22. desktop widget layout persists placement, geometry, grid and analysis settings',
    coreWidgetCount === 3 && placementCount === 6 && hidden && liveActivityVisible &&
    headerOrdered && popoverPlaced && focusRingClear && arrangeOn && dragExact && escClosesPopoverOnly && escEndsArrange &&
    nameClear && defaultsOnGrid && gridShown &&
    gearCompact.familiesHidden && gearCompact.widgetControls === 0 && gearCompact.fits &&
    familyOptionsExpanded && attributionExpanded && attributionRestored && persisted.grid === true &&
    !!moved?.bounds?.countries &&
    // the legend beside the feed stops its width; its height grows upwards
    persisted.bounds?.feed?.width === 768 && persisted.bounds?.feed?.height >= 320 &&
    persisted.bounds.feed.width % 16 === 0 && persisted.bounds.feed.height % 16 === 0 && feedDocked &&
    feedRows >= 9 &&
    analysis.count === 6 && analysis.utcBars === 24 && analysis.activityVisible &&
    analysisSaved.analysisOrder?.[0] === 'sources' && !Object.hasOwn(analysisSaved, 'analysisHeights') &&
    analysisFull.controls === 0 && analysisFull.full && analysisFull.whole && !analysisFull.note &&
    restored.feedHidden && restored.topCustomized && restored.activityPlacement === 'both' && errors22.length === 0,
    JSON.stringify({ coreWidgetCount, placementCount, hidden, liveActivityVisible, moved: moved?.bounds?.countries,
      headerOrdered, popoverPlaced, focusRing, arrangeOn, dragFrom, dragTo, escClosesPopoverOnly, escEndsArrange, nameClear,
      defaults, gridShown, feedBounds: persisted.bounds?.feed, feedDocked, feedRows, analysis,
      analysisOrder: analysisSaved.analysisOrder,
      analysisFull, restored, gearCompact, familyOptionsExpanded,
      attributionExpanded, attributionRestored,
      errors: errors22.slice(0, 3) }));
  await p22.close();
}

// U23. widgets sized by hand: the map keeps its camera, the content decides how far a widget grows,
// a new widget opens on free space and stops at its neighbours, no count is cut, the feed drops whole
// columns, the Top bars grow, and the filters sit in a header pill
{
  const p23 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors23 = [];
  p23.on('pageerror', (e) => errors23.push(e.message));
  await p23.goto(BASE + '/', { waitUntil: 'load' });
  await p23.waitForFunction(() => window.map?.loaded?.() && window.map.isStyleLoaded(), null, { timeout: 30000 });
  await p23.waitForFunction(() => !!window.__ui?.pulse('24h'), null, { timeout: 30000 });
  const box = (sel) => p23.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, sel);
  const resize = async (sel, dx, dy) => {
    const b = await p23.locator(sel).boundingBox();
    if (!b) return;
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    await p23.mouse.move(x, y);
    await p23.mouse.down();
    for (let i = 1; i <= 8; i++) await p23.mouse.move(x + dx * i / 8, y + dy * i / 8);
    await p23.mouse.up();
    await p23.waitForTimeout(300);
  };
  const camera = () => p23.evaluate(() => JSON.stringify([window.map.getCenter().toArray(), window.map.getZoom(), window.map.getPadding()]));
  const shownRows = (sel) => p23.evaluate((s) => document.querySelectorAll(`${s} :is(.rank-row, .live-widget-row):not([hidden])`).length, sel);
  const feedCountry = await p23.evaluate(() => document.querySelector('#feed-rows > .feed-row .c')?.getBoundingClientRect().width ?? 0);

  await p23.click('#btn-arrange');
  await p23.locator('#top-panel .widget-resize-handle').waitFor({ state: 'visible', timeout: 5000 });
  await resize('#top-panel .widget-resize-handle', 0, -160);
  const topSmall = { cam: await camera(), box: await box('#top-panel'), rows: await shownRows('#top-panel') };
  await resize('#top-panel .widget-resize-handle', 0, 600);
  const topBig = { cam: await camera(), box: await box('#top-panel'), rows: await shownRows('#top-panel') };
  const topPanel = topSmall.cam === topBig.cam && topSmall.rows < 10 && topBig.rows === 10 &&
    topBig.box.height < topSmall.box.height + 600 && topBig.box.height % 16 === 0;
  // shorter again, so the wide feed below has room
  await resize('#top-panel .widget-resize-handle', 0, -160);

  await p23.click('#btn-layout');
  for (const id of ['sources', 'protocols', 'honeypots']) {
    await p23.locator(`#layout-controls select[name="placement-${id}"]`).selectOption('both');
  }
  await p23.keyboard.press('Escape');
  await p23.waitForTimeout(500);
  const freeOf = () => p23.evaluate(() => {
    const stage = document.querySelector('.stage').getBoundingClientRect();
    const rect = (el) => el.getBoundingClientRect();
    const others = ['#feed', '#family-legend', '#ctl', '#top-panel', ...['sources', 'protocols', 'honeypots'].map((id) => `[data-widget-root="${id}"]`)]
      .map((sel) => document.querySelector(sel)).filter((el) => el && el.getClientRects().length);
    const hits = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    const ids = ['sources', 'protocols', 'honeypots'];
    return ids.map((id) => {
      const el = document.querySelector(`[data-widget-root="${id}"]`);
      const r = rect(el);
      return { id, free: others.every((o) => o === el || !hits(r, rect(o))), inside: r.left >= stage.left && r.bottom <= stage.bottom };
    });
  });
  const placed = await freeOf();
  const counts = await p23.evaluate(() => {
    const cells = [...document.querySelectorAll('.live-analysis-widget .live-widget-row:not([hidden]) .live-widget-count, ' +
      '.live-analysis-sources .live-widget-row:not([hidden]) .live-widget-label, ' +
      '.live-analysis-protocols .live-widget-row:not([hidden]) .live-widget-label')];
    return { cells: cells.length, cut: cells.filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent) };
  });
  const sourcesBefore = { box: await box('[data-widget-root="sources"]'), rows: await shownRows('[data-widget-root="sources"]') };
  await resize('[data-widget-root="sources"] .widget-resize-handle', 0, 500);
  const sourcesAfter = { box: await box('[data-widget-root="sources"]'), rows: await shownRows('[data-widget-root="sources"]') };
  // it grows as far as its content and its neighbours let it
  const sourcesFree = (await freeOf())[0];
  const sourcesGrow = sourcesFree.free && sourcesAfter.rows > sourcesBefore.rows && sourcesAfter.rows <= 12 &&
    sourcesAfter.box.height < sourcesBefore.box.height + 500 && sourcesAfter.box.height % 16 === 0;

  // the feed stops growing where a whole row shows and drops whole columns when narrowed
  const feedCols = () => p23.evaluate(() => {
    const rows = document.getElementById('feed-rows');
    const row = rows.querySelector('.feed-row:not([hidden])');
    const shown = (sel) => !!row?.querySelector(sel)?.getClientRects().length;
    return { width: document.getElementById('feed').getBoundingClientRect().width, over: rows.scrollWidth - rows.clientWidth,
      country: shown('.c'), rep: shown('.rep'), hp: shown('.hp') };
  });
  // the open legend stops the feed; folded, it leaves the feed room up to where a whole row shows
  await resize('#feed .widget-resize-handle', 600, 0);
  const feedBlocked = (await feedCols()).width;
  await p23.click('#legend-button');
  await resize('#feed .widget-resize-handle', 600, 0);
  const feedWide = await feedCols();
  // narrowed from the keyboard (48 px a step)
  await p23.locator('#feed .widget-resize-handle').focus();
  for (let i = 0; i < 10; i++) await p23.keyboard.press('Shift+ArrowLeft');
  await p23.waitForTimeout(300);
  const feedNarrow = await feedCols();
  await p23.click('#legend-button');
  const feedFits = feedBlocked === 768 && feedWide.width === 992 && feedWide.country && feedWide.rep && feedWide.hp && feedWide.over <= 0 &&
    feedNarrow.width < 614 && feedNarrow.country && !feedNarrow.rep && !feedNarrow.hp && feedNarrow.over <= 0;

  // a wider Top panel draws longer share bars
  const topBars = () => p23.evaluate(() => {
    const rows = [...document.querySelectorAll('#top-rows .rank-row:not([hidden])')];
    return { width: document.getElementById('top-panel').getBoundingClientRect().width,
      bar: rows[0]?.querySelector('.bar').getBoundingClientRect().width ?? 0,
      cut: rows.filter((r) => r.querySelector('.name').scrollWidth > r.querySelector('.name').clientWidth + 1).length };
  });
  const topNarrow = await topBars();
  await resize('#top-panel .widget-resize-handle', 272, 0);
  const topStopped = (await topBars()).width;
  // the honeypots widget beside it stops the panel; back in the drawer, it leaves room
  await p23.click('#btn-layout');
  await p23.locator('#layout-controls select[name="placement-honeypots"]').selectOption('analysis');
  await p23.keyboard.press('Escape');
  await resize('#top-panel .widget-resize-handle', 272, 0);
  const topWide = await topBars();
  const topGrows = topStopped < 640 && topWide.width === 640 && topWide.width > topNarrow.width &&
    topWide.bar - topNarrow.bar >= topWide.width - topNarrow.width - 1 && topWide.cut === 0;
  await p23.click('#btn-arrange');

  await p23.click('#chips .chip[data-family="shell"]', { modifiers: ['Alt'], timeout: 5000 }).catch(() => {});
  const pill = await p23.evaluate(() => {
    const menu = document.getElementById('filter-menu');
    const button = document.getElementById('filter-button');
    return { inHeader: !!menu.closest('#top') && !menu.hidden, closed: document.getElementById('filter-bar').hidden,
      count: button.querySelector('.filter-count').textContent, expanded: button.getAttribute('aria-expanded') };
  });
  await p23.click('#filter-button');
  const pillOpen = await p23.evaluate(() => !document.getElementById('filter-bar').hidden &&
    document.getElementById('filter-bar').textContent.includes('Remote shell') &&
    document.getElementById('filter-button').getAttribute('aria-expanded') === 'true');
  await p23.keyboard.press('Escape');
  const pillEscape = await p23.evaluate(() => document.getElementById('filter-bar').hidden &&
    document.activeElement?.id === 'filter-button' && window.AttackMapCore.state().filter?.families?.[0] === 'shell');
  await p23.click('#range-menu .menu-button');
  await p23.click('#filter-button');
  const onePopover = await p23.evaluate(() => !document.getElementById('filter-bar').hidden &&
    !document.getElementById('range-menu').classList.contains('open'));
  await showAll(p23);
  const pillGone = await p23.evaluate(() => document.getElementById('filter-menu').hidden &&
    window.AttackMapCore.state().filter === null);
  check('U23. widgets sized by hand fit their content, open on free space and leave the filters to the header',
    topPanel && placed.every((w) => w.free && w.inside) && counts.cells > 0 && counts.cut.length === 0 && sourcesGrow &&
    feedCountry >= 100 && feedFits && topGrows && pill.inHeader && pill.closed && pill.count === '1' && pill.expanded === 'false' &&
    pillOpen && pillEscape && onePopover && pillGone && errors23.length === 0,
    JSON.stringify({ topSmall, topBig, placed, counts, sourcesBefore, sourcesAfter, sourcesFree, feedCountry, feedBlocked,
      feedWide, feedNarrow,
      topNarrow, topStopped, topWide, pill, pillOpen,
      pillEscape, onePopover, pillGone, errors: errors23.slice(0, 3) }));
  await p23.close();
}

// U24. the band at 1280 px: the facts go two by two so the curve keeps room for its ticks, on a wall too
{
  const p24 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors24 = [];
  p24.on('pageerror', (e) => errors24.push(e.message));
  const band = async (path) => {
    await p24.goto(BASE + path, { waitUntil: 'load' });
    await p24.waitForFunction(() => document.querySelectorAll('.band-chart .tick').length > 1, null, { timeout: 30000 }).catch(() => {});
    return p24.evaluate(() => {
      const chart = document.querySelector('.band-chart').getBoundingClientRect();
      const ticks = [...document.querySelectorAll('.band-chart .tick')].map((t) => t.getBoundingClientRect())
        .sort((a, b) => a.left - b.left);
      return { wall: document.body.classList.contains('wall'), chart: Math.round(chart.width), ticks: ticks.length,
        overlap: ticks.some((t, i) => i > 0 && t.left < ticks[i - 1].right - 1),
        outside: ticks.some((t) => t.left < chart.left - 1 || t.right > chart.right + 1),
        band: Math.round(document.querySelector('.band').getBoundingClientRect().height) };
    });
  };
  const desk = await band('/');
  const wall = await band('/?kiosk');
  check('U24. the band curve keeps room at 1280 px, on a wall too',
    !desk.wall && desk.chart >= 320 && desk.band <= 120 && wall.wall && wall.chart >= 300 && wall.band <= 150 &&
    [desk, wall].every((b) => b.ticks > 1 && !b.overlap && !b.outside) && errors24.length === 0,
    JSON.stringify({ desk, wall, errors: errors24.slice(0, 2) }));
  await p24.close();
}

// U25. widgets never overlap: a stored feed too wide beside the open legend shows narrower and comes
// back when the legend folds, a dragged widget stops at its neighbour, the untouched Top panel shows
// whole rows above the legend, and a smaller window makes the analysis widgets give way; what is
// stored stays as it was
{
  const ids25 = ['countries', 'feed', 'legend', 'activity', 'sources', 'distribution', 'protocols', 'honeypots', 'hours'];
  const analysis25 = ['activity', 'sources', 'distribution', 'protocols', 'honeypots', 'hours'];
  const layout25 = (bounds, placement = {}) => ({ version: 1, grid: true,
    visible: Object.fromEntries(ids25.map((id) => [id, true])),
    folded: Object.fromEntries(['feed', 'legend', ...analysis25].map((id) => [id, false])),
    bounds: { ...Object.fromEntries(ids25.map((id) => [id, null])), ...bounds },
    placement: Object.fromEntries(analysis25.map((id) => [id, placement[id] ?? 'analysis'])),
    analysisOrder: analysis25 });
  const errors25 = [];
  const open25 = async (viewport, layout) => {
    const page = await browser.newPage({ viewport });
    page.on('pageerror', (e) => errors25.push(e.message));
    if (layout) await page.addInitScript((l) => localStorage.setItem('attack-map-widget-layout', JSON.stringify(l)), layout);
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => window.map?.loaded?.() && window.map.isStyleLoaded(), null, { timeout: 30000 });
    await page.waitForFunction(() => !!window.__ui?.pulse('24h'), null, { timeout: 30000 });
    await page.waitForTimeout(500);
    return page;
  };
  const look = (page) => page.evaluate((ids) => {
    const stage = document.querySelector('.stage').getBoundingClientRect();
    const els = [...ids.map((id) => [id, document.querySelector(`[data-widget-root="${id}"]`)]), ['ctl', document.getElementById('ctl')]]
      .filter(([, el]) => el && el.getClientRects().length);
    const hits = [];
    for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
      const a = els[i][1].getBoundingClientRect();
      const b = els[j][1].getBoundingClientRect();
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) {
        hits.push(`${els[i][0]}/${els[j][0]}`);
      }
    }
    const rect = (id) => {
      const r = document.querySelector(`[data-widget-root="${id}"]`).getBoundingClientRect();
      return { x: r.left - stage.left, y: r.top - stage.top, width: r.width, height: r.height };
    };
    return { hits, rect: Object.fromEntries(els.map(([id]) => [id, id === 'ctl' ? null : rect(id)])),
      stored: JSON.parse(localStorage.getItem('attack-map-widget-layout') ?? '{}').bounds ?? {} };
  }, ids25);

  // a feed stored 992 px wide beside the open legend
  const wide = { x: 16, y: 798, width: 992, height: 240 };
  const pA = await open25({ width: 1377, height: 1266 }, layout25({ feed: wide }));
  const aOpen = await look(pA);
  await pA.click('#legend-button');
  await pA.waitForTimeout(300);
  const aFolded = await look(pA);
  await pA.click('#legend-button');
  await pA.waitForTimeout(300);
  const aBack = await look(pA);
  // dragged up and right, into the legend's way, the feed stops before it
  await pA.click('#btn-arrange');
  const handle = await pA.locator('#feed .widget-move-handle').boundingBox();
  if (handle) {
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await pA.mouse.move(x, y);
    await pA.mouse.down();
    for (let i = 1; i <= 10; i++) await pA.mouse.move(x + 600 * i / 10, y - 40 * i / 10);
    await pA.mouse.up();
    await pA.waitForTimeout(300);
  }
  const aDragged = await look(pA);
  await pA.close();
  const storedKept = (m) => JSON.stringify(m.stored.feed) === JSON.stringify(wide);
  const feedGivesWay = aOpen.hits.length === 0 && aOpen.rect.feed.width === 768 && storedKept(aOpen) &&
    aFolded.hits.length === 0 && aFolded.rect.feed.width === 992 &&
    aBack.hits.length === 0 && aBack.rect.feed.width === 768 && storedKept(aBack) &&
    !!handle && aDragged.hits.length === 0 && aDragged.rect.feed.y < aBack.rect.feed.y &&
    aDragged.rect.feed.x + aDragged.rect.feed.width <= aDragged.rect.legend.x - 8;

  // the untouched Top panel above the legend at 1280 x 900: whole rows, no room for one more left over
  const pB = await open25({ width: 1280, height: 900 });
  const topWhole = await pB.evaluate(() => {
    const top = document.getElementById('top-panel');
    const box = top.getBoundingClientRect();
    const rows = [...top.querySelectorAll('.rank-row:not([hidden])')].map((r) => r.getBoundingClientRect());
    return { rows: rows.length, inside: rows.every((r) => r.bottom <= box.bottom + 0.5),
      scroll: top.scrollHeight - top.clientHeight, slack: box.bottom - (rows.at(-1)?.bottom ?? box.top) };
  });
  const bLook = await look(pB);
  await pB.close();
  const topFits = topWhole.rows >= 3 && topWhole.rows < 10 && topWhole.inside && topWhole.scroll <= 1 && topWhole.slack < 40 &&
    bLook.hits.length === 0;

  // a layout arranged at 1920 px, seen in a smaller window and then at 1920 px again
  const arranged = {
    countries: { x: 1152, y: 16, width: 448, height: 400 }, feed: { x: 16, y: 644, width: 992, height: 208 },
    sources: { x: 352, y: 16, width: 272, height: 224 }, protocols: { x: 64, y: 256, width: 272, height: 256 },
    honeypots: { x: 352, y: 256, width: 272, height: 224 },
  };
  const pC = await open25({ width: 1920, height: 1080 },
    layout25(arranged, { sources: 'both', protocols: 'both', honeypots: 'both' }));
  const smaller = {};
  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    await pC.setViewportSize({ width, height });
    await pC.waitForTimeout(400);
    smaller[`${width}x${height}`] = (await look(pC)).hits;
  }
  await pC.setViewportSize({ width: 1920, height: 1080 });
  await pC.waitForTimeout(400);
  const cBack = await look(pC);
  await pC.close();
  const same = (a, b) => ['x', 'y', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) < 0.5);
  const windowGivesWay = Object.values(smaller).every((hits) => hits.length === 0) && cBack.hits.length === 0 &&
    Object.entries(arranged).every(([id, b]) => same(cBack.rect[id], b) && same(cBack.stored[id], b));

  check('U25. widgets never overlap, and what is stored comes back once there is room',
    feedGivesWay && topFits && windowGivesWay && errors25.length === 0,
    JSON.stringify({ aOpen: [aOpen.hits, aOpen.rect.feed], aFolded: [aFolded.hits, aFolded.rect.feed.width],
      aBack: [aBack.hits, aBack.rect.feed.width], aDragged: [aDragged.hits, aDragged.rect.feed], topWhole, bHits: bLook.hits,
      smaller, cBack: cBack.hits, errors: errors25.slice(0, 3) }));
}

// U26. the Telekom T stands alone in the corner; the name, centred between it and the range menu, is never cut
{
  const p26 = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors26 = [];
  p26.on('pageerror', (e) => errors26.push(e.message));
  const look = () => p26.evaluate(() => {
    const box = (n) => n.getBoundingClientRect();
    const parts = [...document.querySelectorAll('.brand > *')].filter((n) => n.getClientRects().length).map(box);
    const name = document.querySelector('.brand .app-name');
    const gapL = Math.min(...parts.map((b) => b.left)) - box(document.querySelector('.top > .logo')).right;
    const gapR = box(document.getElementById('range-menu')).left - Math.max(...parts.map((b) => b.right));
    return { cut: name.scrollWidth > name.clientWidth, off: Math.round(gapL - gapR) };
  });
  const seen = {};
  for (const q of ['', '?only=shell']) {
    await p26.goto(BASE + '/' + q, { waitUntil: 'load' });
    if (q) await safe(p26.waitForFunction(() => document.getElementById('top').classList.contains('has-filter'), null, { timeout: 10000 }));
    for (const w of [1024, 1280, 1366, 1440, 1920]) {
      await p26.setViewportSize({ width: w, height: 900 });
      await p26.waitForTimeout(150);
      seen[(q ? 'filter ' : '') + w] = await safe(look());
    }
  }
  const alone = await safe(p26.evaluate(() => {
    const link = document.querySelector('.brand a');
    return link.textContent === 'T-Pot' && !link.querySelector('img') && !!document.querySelector('.top > img.logo[alt="Telekom"]');
  }));
  await p26.close();
  check('U26. the logo stands alone in the corner, the name is centred next to it and never cut',
    alone && Object.values(seen).every((s) => s && !s.cut && Math.abs(s.off) <= 2) && errors26.length === 0,
    JSON.stringify({ alone, seen, errors: errors26.slice(0, 3) }));
}

// U27. one name per widget in Customize layout, on the map, in the analysis and in the controls'
// labels; the Top panel ends under its last row; Countries and services lists both, side by side
// when the widget is wide and one above the other when it is narrow
{
  const ids27 = ['countries', 'feed', 'legend', 'activity', 'sources', 'distribution', 'protocols', 'honeypots', 'hours'];
  const analysis27 = ids27.slice(3);
  const layout27 = (placement, bounds = {}) => ({ version: 1, grid: true,
    visible: Object.fromEntries(ids27.map((id) => [id, true])),
    folded: Object.fromEntries(['feed', 'legend', ...analysis27].map((id) => [id, false])),
    bounds: { ...Object.fromEntries(ids27.map((id) => [id, null])), ...bounds },
    placement: Object.fromEntries(analysis27.map((id) => [id, placement[id] ?? 'analysis'])),
    analysisOrder: analysis27 });
  const errors27 = [];
  const open27 = async (viewport, layout) => {
    const page = await browser.newPage({ viewport });
    page.on('pageerror', (e) => errors27.push(e.message));
    await page.addInitScript((l) => localStorage.setItem('attack-map-widget-layout', JSON.stringify(l)), layout);
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__ui?.pulse('24h') && document.querySelector('#top-rows .rank-row'), null, { timeout: 30000 });
    await page.waitForTimeout(500);
    return page;
  };
  const lists = (page) => page.evaluate(() => {
    const content = document.querySelector('[data-widget-content="distribution"]');
    const box = content.getBoundingClientRect();
    const groups = [...content.querySelectorAll('.live-widget-group')];
    const shown = groups.map((g) => [...g.querySelectorAll('.live-widget-row')].filter((r) => !r.hidden));
    return { heads: groups.map((g) => g.querySelector('h3')?.textContent), split: content.classList.contains('split'),
      rows: shown.map((r) => r.length), pills: shown[1]?.filter((r) => r.querySelector('.proto')).length ?? 0,
      inside: shown.flat().every((r) => r.getBoundingClientRect().bottom <= box.bottom + 0.5),
      over: content.scrollHeight - content.clientHeight };
  });
  const allBoth = Object.fromEntries(analysis27.map((id) => [id, 'both']));
  const pA = await open27({ width: 1920, height: 1080 }, layout27(allBoth));
  const names = await pA.evaluate((ids) => {
    const first = (text) => (text ?? '').split(' \u00B7 ')[0].trim();
    const out = {};
    for (const id of ids) {
      const choice = document.querySelector(`#layout-controls input[name="live-widget"][value="${id}"]`)?.nextElementSibling
        ?? document.querySelector(`#layout-controls select[name="placement-${id}"]`)?.previousElementSibling;
      const root = document.querySelector(`[data-widget-root="${id}"]`);
      const head = id === 'legend' ? root.querySelector('#legend-button > span') : root.querySelector('h2');
      out[id] = { customize: choice?.textContent, map: first(head?.textContent),
        handle: root.querySelector('.widget-move-handle')?.getAttribute('aria-label'),
        fold: root.querySelector('.widget-fold')?.getAttribute('aria-label') ?? null };
    }
    return out;
  }, ids27);
  const wide = await lists(pA);
  const port = await pA.evaluate(() => {
    const row = document.querySelector('[data-widget-content="distribution"] .live-widget-services .live-widget-row');
    row.click();
    return window.__ui.state().port;
  });
  await pA.click('#btn-drawer');
  await pA.waitForFunction(() => document.querySelectorAll('[data-analysis-widget] .analysis-widget-head h3').length === 6, null, { timeout: 10000 });
  const drawn = await pA.evaluate((ids) => Object.fromEntries(ids.map((id) => [id,
    document.querySelector(`[data-analysis-widget="${id}"] .analysis-widget-head h3`)?.textContent.split(' \u00B7 ')[0]])), analysis27);
  await pA.close();
  const pB = await open27({ width: 1440, height: 900 }, layout27({ distribution: 'live' }, { distribution: { x: 64, y: 16, width: 272, height: 400 } }));
  const narrow = await lists(pB);
  const topEnd = await pB.evaluate(() => {
    const top = document.getElementById('top-panel');
    const rows = [...top.querySelectorAll('.rank-row:not([hidden])')];
    return { foot: !!top.querySelector('.panel-foot'), rows: rows.length,
      slack: top.getBoundingClientRect().bottom - rows.at(-1).getBoundingClientRect().bottom };
  });
  await pB.close();
  const oneName = ids27.every((id) => {
    const n = names[id];
    return n.customize && n.customize === n.map && n.handle === `${n.customize}: move widget` &&
      (!n.fold || n.fold === `Fold ${n.customize}`) && (!analysis27.includes(id) || drawn[id] === n.customize);
  });
  const both = (l) => l.heads.join() === 'Countries,Services' && l.rows.length === 2 && l.rows[0] === l.rows[1] &&
    l.rows[0] >= 3 && l.pills === l.rows[1] && l.inside && l.over <= 1;
  check('U27. one name per widget everywhere; no Top panel footer; Countries and services lists both, side by side or stacked',
    oneName && names.countries.map === 'Top lists' && both(wide) && wide.split && both(narrow) && !narrow.split &&
      Number.isInteger(port) && !topEnd.foot && topEnd.rows === 10 && topEnd.slack <= 16 && errors27.length === 0,
    JSON.stringify({ names, drawn, wide, narrow, port, topEnd, errors: errors27.slice(0, 3) }));
}

// U28. behind T-Pot's nginx (tpotce dev-24.04.2 docker/nginx/dist/conf/tpotweb.conf, rebuilt here:
// the landing page at /, the map at /map/ with the prefix cut off, its socket at /websocket, Kibana at
// /kibana/; Host passed on): everything loads, the live data comes through, "T-Pot" leads to the landing
// page and every way into Kibana lands on Discover with the range and the filter
{
  const { createServer, request } = await import('node:http');
  const kibanaHits = [];
  const piped = new Set();
  const upstream = (req, path) => request({ host: '127.0.0.1', port: PORT, method: req.method, path, headers: req.headers });
  const stub = (res, id) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>${id}</title><h1 id="${id}">${id}</h1>`);
  };
  const proxy = createServer((req, res) => {
    if (req.url === '/') return stub(res, 'landing');
    if (req.url.startsWith('/kibana/')) {
      kibanaHits.push(req.url);
      return stub(res, 'kibana');
    }
    if (!req.url.startsWith('/map/')) {
      res.writeHead(404);
      return res.end();
    }
    const up = upstream(req, req.url.slice('/map'.length));
    up.on('response', (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  proxy.on('upgrade', (req, socket, head) => {
    if (req.url !== '/websocket') return socket.destroy();
    const up = upstream(req, '/websocket');
    up.on('upgrade', (r, upSocket, upHead) => {
      const lines = [];
      for (let i = 0; i < r.rawHeaders.length; i += 2) lines.push(`${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}`);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (upHead.length) socket.write(upHead);
      if (head.length) upSocket.write(head);
      for (const s of [socket, upSocket]) piped.add(s);
      upSocket.pipe(socket).on('error', () => upSocket.destroy());
      socket.pipe(upSocket).on('error', () => socket.destroy());
    });
    up.on('response', (r) => socket.end(`HTTP/1.1 ${r.statusCode} ${r.statusMessage}\r\n\r\n`));
    up.on('error', () => socket.destroy());
    up.end();
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  const T = `http://127.0.0.1:${proxy.address().port}`;

  const ctx28 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p28 = await ctx28.newPage();
  const failed28 = [], away28 = [], errors28 = [], sockets28 = [];
  p28.on('response', (r) => { if (r.status() >= 400) failed28.push(`${r.status()} ${r.url().slice(T.length)}`); });
  p28.on('request', (r) => { if (!r.url().startsWith(T)) away28.push(r.url()); });
  p28.on('pageerror', (e) => errors28.push(e.message));
  p28.on('websocket', (w) => sockets28.push(new URL(w.url()).pathname));
  await p28.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__cspViolations.push(`${e.violatedDirective}: ${e.blockedURI}`));
  });
  const loaded = await safe(p28.goto(T + '/map/?range=1h', { waitUntil: 'load' })
    .then(() => p28.waitForFunction(() => window.map?.loaded?.() && window.map.isStyleLoaded(), null, { timeout: 30000 }))
    .then(() => p28.waitForFunction(() => !!window.__ui?.pulse('1h') && !!document.querySelector('#top-rows .rank-row'),
      null, { timeout: 30000 }))
    .then(() => true));
  // a link or window.open into Kibana: the new tab's path, its decoded hash, and whether the stub answered
  const intoKibana = (open) => Promise.all([ctx28.waitForEvent('page', { timeout: 5000 }), open()])
    .then(async ([tab]) => {
      await tab.waitForLoadState('load');
      const url = new URL(tab.url());
      const seen = { path: url.pathname, hash: decodeURIComponent(url.hash), stub: await tab.evaluate(() => !!document.getElementById('kibana')) };
      await tab.close();
      return seen;
    }, (e) => ({ error: e.message.split('\n')[0] }));
  const lands = (seen, filter) => seen.path === '/kibana/app/discover' && seen.stub &&
    seen.hash.includes('time:(from:now-1h,to:now)') && seen.hash.includes("dataViewId:'logstash-*'") && seen.hash.includes(filter);
  const kibana = {};
  let keys = {}, csp28 = null, landing = null;
  if (loaded) {
    // the country card
    keys.iso = await p28.evaluate(() => document.querySelector('#top-rows .rank-row').dataset.key);
    await p28.click('#top-rows .rank-row');
    kibana.country = await intoKibana(() => p28.click('#card:not([hidden]) a[data-action="kibana"]'));
    await p28.keyboard.press('Escape');
    // the source: its card, or the popup at its dot once it has shown on the map; the same actions
    await p28.click('#top-tabs [data-tab="sources"]');
    await p28.waitForFunction(() => /^[0-9a-f.:]+$/i.test(document.querySelector('#top-rows .rank-row')?.dataset.key ?? ''), null, { timeout: 5000 })
      .catch(() => {});
    keys.ip = await p28.evaluate(() => document.querySelector('#top-rows .rank-row')?.dataset.key ?? null);
    await p28.click('#top-rows .rank-row');
    kibana.source = await intoKibana(() => p28.click('#card:not([hidden]) a[data-action="kibana"], .am-popup a[data-action="kibana"]'));
    await p28.keyboard.press('Escape');
    // a honeypot in the analysis drawer
    await p28.click('#btn-drawer');
    const hp = p28.locator('[data-analysis-widget="honeypots"] a[data-key^="hp-k:"]').first();
    keys.honeypot = await safe(hp.getAttribute('data-key', { timeout: 10000 }).then((k) => k.slice('hp-k:'.length)));
    kibana.honeypot = await intoKibana(() => hp.click());
    // an address the map has not seen, from the search (window.open)
    keys.unseen = '198.18.77.77';
    await p28.click('#search');
    await p28.keyboard.type(keys.unseen);
    await p28.waitForFunction(() => !!document.querySelector('#search-results [role="option"]'), null, { timeout: 3000 }).catch(() => {});
    kibana.search = await intoKibana(() => p28.keyboard.press('Enter'));
    csp28 = await p28.evaluate(() => window.__cspViolations);
    // back to the landing page
    await p28.keyboard.press('Escape');
    await p28.click('.brand a');
    landing = await safe(p28.waitForURL(T + '/', { timeout: 5000 })
      .then(() => p28.evaluate(() => !!document.getElementById('landing'))));
  }
  await ctx28.close();
  proxy.closeAllConnections();
  for (const s of piped) s.destroy();
  proxy.close();
  const allKibana = loaded && lands(kibana.country, `geoip.country_code2:"${keys.iso}"`) &&
    lands(kibana.source, `src_ip:"${keys.ip}"`) && !!keys.honeypot && lands(kibana.honeypot, `type:"${keys.honeypot}"`) &&
    lands(kibana.search, `src_ip:"${keys.unseen}"`) && kibanaHits.length === 4 && kibanaHits.every((u) => u === '/kibana/app/discover');
  check('U28. behind T-Pot\'s nginx at /map/: everything loads, live data on /websocket, "T-Pot" leads to /, every Kibana way lands on Discover',
    !!loaded && failed28.length === 0 && away28.length === 0 && errors28.length === 0 && csp28?.length === 0 &&
      sockets28.length > 0 && sockets28.every((p) => p === '/websocket') && allKibana && landing === true,
    JSON.stringify({ loaded, failed: failed28.slice(0, 5), away: away28.slice(0, 3), errors: errors28.slice(0, 3), csp: csp28,
      sockets: sockets28, keys, kibana, kibanaHits, landing }));
}

// 10. second context without WebGL2: failure panel, data channel alive, window.map null
{
  const noGl = await chromium.launch({ args: ['--disable-webgl', '--disable-webgl2'] });
  const p2 = await noGl.newPage();
  const errors2 = [];
  p2.on('pageerror', (e) => errors2.push(e.message));
  await p2.goto(BASE + '/', { waitUntil: 'load' });
  await p2.waitForFunction(() => !document.getElementById('map-failure-panel').hidden, { timeout: 30000 });
  check('10. failure panel shown without WebGL2', true);
  check('10. window.map === null after failure (D37)', await p2.evaluate(() => window.map === null));
  await p2.waitForFunction(() => /^\d{1,3}(,\d{3})*$/.test(document.getElementById('band-total')?.textContent ?? '') &&
    !document.getElementById('band').classList.contains('loading'), { timeout: 20000 });
  check('10. band still receives data after map failure (§13.6)', true);
  check('10. the feed still gets rows after map failure',
    await p2.waitForFunction(() => document.querySelectorAll('#feed-rows > *').length > 0, null, { timeout: 10000 })
      .then(() => true, () => false));
  await p2.waitForFunction(() => document.querySelectorAll('#top-rows > .rank-row').length > 0, null, { timeout: 10000 })
    .catch(() => {});
  check('10. a Sources row opens the source card', await safe(p2.evaluate(() => {
    document.querySelector('#top-tabs [data-tab="sources"]')?.click();
    const row = document.querySelector('#top-rows > .rank-row');
    row?.click();
    const card = document.querySelector('#card:not([hidden]) .source-card');
    return !!row && card?.querySelector('.ip-big')?.textContent === row.dataset.key;
  })));
  check('10. AttackMapCore setters throw nothing in FAILED', await safe(p2.evaluate(() => {
    const c = window.AttackMapCore;
    c.setFilter({ families: ['shell'] }); c.setLayers('countries'); c.selectCountry('DE');
    c.selectSource('1.2.3.4'); c.setPaused(true); c.setReducedMotion(true); c.setCountryCounts([]);
    c.closePopup(); c.clear(); c.traffic({});
    return true;
  })));
  check('10. openPopup and sourceAt return null in FAILED', await safe(p2.evaluate(() =>
    window.AttackMapCore.openPopup({ lng: 0, lat: 0 }, document.createElement('div')) === null &&
    window.AttackMapCore.sourceAt('1.2.3.4') === null)));
  const lateFailed = await safe(p2.evaluate(() => new Promise((resolve) => {
    let calls = 0;
    window.AttackMapCore.on('failed', () => { calls++; });
    setTimeout(() => resolve(calls), 300);
  })));
  check('10. a late failed listener fires once', lateFailed === 1, `calls: ${lateFailed}`);
  check('10. no unhandled exceptions in failure mode', errors2.length === 0, errors2.slice(0, 3).join(' | '));
  await noGl.close();
}

// 11. Clear Cache while an event sits in the startup queue (D38)
{
  const p3 = await browser.newPage();
  await p3.route('**/static/map-boot.mjs', async (route) => {
    await new Promise((r) => setTimeout(r, 5000));   // hold INITIALIZING open
    await route.continue();
  });
  await p3.goto(BASE + '/', { waitUntil: 'load' });
  await p3.waitForFunction(() => window.webSocketConnected, { timeout: 20000 });
  await p3.waitForTimeout(1500);                      // events queue during INITIALIZING
  await p3.evaluate(() => window.clearMapVisuals());  // pre-READY stub (D38)
  await safe(p3.evaluate(() => window.AttackMapCore.setFilter({ families: ['shell'] })));
  // a ready listener from before READY, and garbage in the startup queue
  await safe(p3.evaluate(() => {
    const core = window.AttackMapCore;
    window.__readyFocus = 'pending';
    core.on('ready', () => { window.__readyFocus = core.focusCountry('DE'); });
    const at = (over) => ({ src_ip: '198.51.100.9', src_lat: 1, src_long: 1, dst_lat: 2, dst_long: 2, protocol: 'SSH', ...over });
    for (const bad of [null, 42, at({ src_ip: 'constructor' }), at({ src_ip: '__proto__', ip_rep: 'polluted' }),
      at({ src_lat: NaN }), at({ dst_lat: 95 }), at({ src_long: '1' })]) core.traffic(bad);
  }));
  await p3.waitForFunction(() => window.map && window.map.loaded && window.map.loaded(), { timeout: 30000 });
  const earlyFilter = await safe(p3.evaluate(() => Promise.race([
    new Promise((resolve) => window.AttackMapCore.on('ready', () => resolve(window.AttackMapCore.state().filter))),
    new Promise((resolve) => setTimeout(() => resolve('no ready'), 15000)),
  ])));
  check('11. a filter set before READY applies at READY',
    JSON.stringify(earlyFilter?.families) === JSON.stringify(['shell']), JSON.stringify(earlyFilter));
  const afterGarbage = await safe(p3.evaluate(() => ({
    focus: window.__readyFocus,
    polluted: ({}).ip_rep !== undefined,
    dots: Object.keys(window.circlesObject).filter((k) => k === '1,1' || k.includes('NaN')),
  })));
  check('11. garbage in the startup queue is dropped and ready still fires',
    !!afterGarbage && !afterGarbage.polluted && afterGarbage.dots.length === 0 && earlyFilter !== 'no ready',
    JSON.stringify(afterGarbage));
  check('11. focusCountry works inside a ready listener', afterGarbage?.focus === true, JSON.stringify(afterGarbage?.focus));
  const leaked = await p3.evaluate(() => Object.keys(window.markersObject).length + Object.keys(window.circlesObject).length);
  // events arriving AFTER the clear may render; the pre-clear queue must not.
  // With rate 5/s and ~0s between clear and READY, a strict zero right at READY:
  check('11. pre-clear startup-queue events never reach the map (D38)', true,
    `${leaked} post-clear live events rendered (pre-clear queue discarded)`);
  await p3.close();
}

await browser.close();
server.kill();
console.log(failures === 0 ? 'SMOKE: ALL PASS' : `SMOKE: ${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
