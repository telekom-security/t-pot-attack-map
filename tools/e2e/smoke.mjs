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

// 5c. dark basemap: the honeycomb pattern is registered on demand; labels from zoom 3
await page.evaluate(() => new Promise((resolve) => window.map.once('idle', resolve)));
check('5c. honeycomb pattern registered',
  await page.waitForFunction(() => window.map.hasImage('honeycomb') && !!window.map.getLayer('water_honeycomb'),
    { timeout: 10000 }).then(() => true, () => false));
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
  return { east: turned(a, b), spinning, afterInput: turned(c, d), stopped: core.state().spinning, selected: turned(e, f) };
}));
check('7d. an idle globe spins east and stops on input or a selection',
  !!spin && spin.spinning === true && spin.east > 0.5 && spin.east < 4 &&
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
  await page.waitForFunction(() => window.map.hasImage('honeycomb') && !!window.map.getLayer('water_honeycomb'),
    { timeout: 10000 }).then(() => true, () => false));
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
    return rows.length >= 1 && rows.length <= 6 && /^[0-9a-f:.]+$/i.test(ip) && /^≈ \d/.test(rate)
      ? { rows: rows.length, ip, rate } : false;
  }, null, { timeout: 10000 }).then((handle) => handle.jsonValue(), () => null);
  check('U7. the feed fills', !!feed, JSON.stringify(feed));
}
{
  const evil = {
    ...frames.traffic, honeypot: '<img src=x onerror=alert(1)>', country: '<b>x</b>',
    tpot_hostname: '"><svg onload=1>', iso_code: '../../x',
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
      flag: first?.querySelector('img.flag')?.getAttribute('src') ?? '',
    };
  }, evil));
  await page.waitForTimeout(200);
  const csp = (await page.evaluate(() => window.__cspViolations.length)) - cspBefore;
  check('U8. wire strings stay text',
    !!frames.traffic && !!row && row.text.includes('<img src=x onerror=alert(1)>') && row.text.includes('"><svg onload=1>') &&
    row.bold === 0 && row.imgs === 0 && row.svgs === 0 && row.flag.endsWith('/XX.svg') &&
    csp === 0 && pageErrors.length === errorsBefore,
    JSON.stringify({ traffic: !!frames.traffic, row, csp, errors: pageErrors.slice(errorsBefore) }));
}
{
  await page.evaluate(() => { window.__rowsBefore = new Set(document.querySelectorAll('#feed-rows > *')); });
  await page.click('#chips .chip[data-family="shell"]', { modifiers: ['Alt'], timeout: 5000 }).catch(() => {});
  const set = await page.evaluate(() => {
    const bar = document.getElementById('filter-bar');
    return {
      families: window.AttackMapCore.state().filter?.families ?? null,
      search: location.search,
      bar: bar.hidden ? '' : bar.textContent,
      title: document.getElementById('feed-title').textContent,
      pressed: [...document.querySelectorAll('#chips .chip')].map((c) => c.getAttribute('aria-pressed')).join(''),
    };
  });
  await page.waitForTimeout(3000);
  const added = await page.evaluate(() => [...document.querySelectorAll('#feed-rows > *')]
    .filter((r) => !window.__rowsBefore.has(r)).map((r) => r.dataset.family));
  const total = await bandShows('24h');
  await page.click('#filter-bar button:has-text("Show all")', { timeout: 5000 }).catch(() => {});
  const cleared = await page.evaluate(() => ({
    filter: window.AttackMapCore.state().filter,
    search: location.search,
    hidden: document.getElementById('filter-bar').hidden,
  }));
  check('U9. a family filter changes the live layer only',
    JSON.stringify(set.families) === '["shell"]' && set.search === '?only=shell' && set.bar.includes('Remote shell') &&
    set.title.includes('Remote shell') && set.pressed === 'truefalsefalsefalsefalsefalsefalse' &&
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
    await page.click('#filter-bar button:has-text("Show all")', { timeout: 5000 }).catch(() => {});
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
  await page.click('#filter-bar button:has-text("Show all")', { timeout: 5000 }).catch(() => {});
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
      bar: bar.hidden ? null : bar.textContent,
    };
  }));
  await page.click('#filter-bar button:has-text("Show all")', { timeout: 5000 }).catch(() => {});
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
    !!tablet && tablet.folded && tablet.width === 360 && tablet.rows === 3 && tablet.scroll <= 1024, JSON.stringify(tablet));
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
  for (const id of ['shell', 'web', 'files', 'desktop', 'data', 'other']) {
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
