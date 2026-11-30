// static/app.mjs — the page: state, the socket, the header, the band, the live feed, the family
// chips, the filter bar, the attacker popup, the Top panel and the card in its slot, the analysis
// drawer with the search, wall mode, the phone's bottom sheet, and the map through window.AttackMapCore. map.js is a deferred classic script before this module, so the
// facade exists when this runs; the map itself may still be loading or may have failed, and the
// page works either way.

import { matches } from './live-filter.mjs';
import { RANGES, createStore, filterOf, initialState, toSearch } from './ui/state.mjs';
import { loadSettings, saveSettings } from './ui/settings.mjs';
import { createPulseStore, sourceInfo } from './ui/pulse-view.mjs';
import { connect } from './ui/socket.mjs';
import { escapeStep, keyAction } from './ui/keys.mjs';
import { mountHeader } from './ui/header.mjs';
import { mountBand } from './ui/band.mjs';
import { createSession } from './ui/session.mjs';
import { createRate } from './ui/rate.mjs';
import { openCache } from './ui/cache.mjs';
import { FEED_LIMITS, FEED_ROWS, mountFeed } from './ui/feed.mjs';
import { FILTER_KEYS, mountChips, mountFilterBar } from './ui/chips.mjs';
import { attackerPopup, sensorPopup } from './ui/popup.mjs';
import { mountTopPanel } from './ui/top-panel.mjs';
import { countryModel, mountCard, sourceModel } from './ui/card.mjs';
import { mountDrawer } from './ui/drawer.mjs';
import { search } from './ui/search.mjs';
import { mountWall } from './ui/wall.mjs';
import { mountSheet } from './ui/sheet.mjs';
import { mountSettings } from './ui/settings-popover.mjs';
import { createWidgetLayout, mountLiveWidgetLayout } from './ui/widget-layout.mjs';
import { mountLiveWidgets } from './ui/live-widgets.mjs';
import { mountWidgetToolbar } from './ui/widget-toolbar.mjs';
import { createSound, shouldPlay } from './ui/sound.mjs';
import { discoverUrl } from './ui/kibana.mjs';
import { icon, setVar } from './ui/dom.mjs';

const URL_KEYS = ['range', 'layers', 'families', 'country', 'src', 'port', 'honeypot', 'sensor', 'view', 'kiosk'];
const STORED_KEYS = ['range', 'layers', 'bandFolded', 'topCollapsed'];
const DEMO_MS = 15000;
const TOAST_MS = 2000;
const BACKLOG = 60;        // recent unpaused events, for the feed after a filter change
const PENDING_MAX = 500;   // Traffic that came in before the cache opened
const ISO2 = /^[A-Z]{2}$/;
const SENSOR_ZOOM = 4;
const SOURCE_ZOOM = 4;

const $ = (id) => document.getElementById(id);
const core = window.AttackMapCore ?? null;
const storage = (() => { try { return window.localStorage; } catch { return null; } })();

let settings = loadSettings(storage);
const store = createStore(initialState({ url: location.search, settings }));
const pulses = createPulseStore();

let skew = 0;   // test hook: moves the clock the staleness rules see
const now = () => Date.now() + skew;
const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
const reducedMotion = () => settings.reduceMotion === 'on' || Boolean(motionQuery?.matches);
const phoneQuery = window.matchMedia?.('(max-width: 767px)') ?? null;
const tabletQuery = window.matchMedia?.('(min-width: 768px) and (max-width: 1279px)') ?? null;
let phone = null;   // the layout on screen: true with the bottom sheet (applyLayout)
// folded by choice, or on a tablet until a choice; never inside the phone's sheet or on a wall
const topFolded = (s) => phone !== true && s.kiosk !== true &&
  (s.topCollapsed === true || (s.topCollapsed === null && tabletQuery?.matches === true));

function writeUrl(state) {
  const search = toSearch(state);
  if (search !== location.search) history.replaceState(null, '', location.pathname + search + location.hash);
}

function pick(state, keys) {
  return Object.fromEntries(keys.map((k) => [k, state[k]]));
}

// ---------- the map ----------

function pushCountries() {
  const entry = pulses.get(store.get().range);
  if (entry) core?.setCountryCounts(entry.pulse.countries);
}

function syncGlobe(state) {
  core?.setGlobe(state.view === 'globe');
  $('ctl-globe').setAttribute('aria-pressed', String(state.view === 'globe'));
}

const toggleGlobe = () => store.set({ view: store.get().view === 'globe' ? 'flat' : 'globe' });
const toggleBand = () => store.set({ bandFolded: !store.get().bandFolded });

$('ctl-zoom-in').addEventListener('click', () => window.map?.zoomIn());
$('ctl-zoom-out').addEventListener('click', () => window.map?.zoomOut());
$('ctl-reset').addEventListener('click', () => core?.resetView());
$('ctl-globe').addEventListener('click', toggleGlobe);
core?.on('ready', () => document.body.classList.add('map-ready'));
core?.on('failed', () => document.body.classList.add('map-failed'));

// ---------- header and band ----------

const header = mountHeader({ store });
const band = mountBand({ store, pulses, now, reducedMotion });

const demoPill = $('demo-pill');
let demoTimer = null;
function markDemo() {
  demoPill.hidden = false;
  clearTimeout(demoTimer);
  demoTimer = setTimeout(() => { demoPill.hidden = true; }, DEMO_MS);
}

// ---------- the live layer: feed, rate, chips and filter bar ----------

const session = createSession();
const rate = createRate();
let cache = null;
let pending = [];   // [traffic, receivedAt] until the cache is open
let backlog = [];   // oldest first; events that came in while paused never enter it
let liveFilter = filterOf(store.get());

const stage = $('stage');
const toastEl = $('toast');
let toastTimer = null;
/** a short note on top of the map: a string, or a node built with ui/dom.mjs */
function toast(content, ms = TOAST_MS) {
  if (typeof content === 'string') toastEl.textContent = content;
  else toastEl.replaceChildren(content);
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms);
}

const ATTRIBUTION_KEY = 'attack-map-attribution-expanded';
function mountAttributionPreference() {
  const control = stage.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
  const button = control?.querySelector('.maplibregl-ctrl-attrib-button');
  if (!control || !button || button.dataset.preferenceMounted === 'true') return;
  button.dataset.preferenceMounted = 'true';
  let expanded = true;
  try {
    if (!storage) throw new Error('Local storage is unavailable.');
    expanded = storage.getItem(ATTRIBUTION_KEY) !== 'false';
  } catch (error) {
    console.warn('[app] map attribution preference could not be read:', error);
    toast('Map attribution preference could not be read.', 4000);
  }
  const sync = () => {
    expanded = control.classList.contains('maplibregl-compact-show');
    button.setAttribute('aria-expanded', String(expanded));
  };
  control.classList.toggle('maplibregl-compact-show', expanded);
  sync();
  button.addEventListener('click', () => {
    requestAnimationFrame(() => {
      sync();
      try {
        if (!storage) throw new Error('Local storage is unavailable.');
        storage.setItem(ATTRIBUTION_KEY, String(expanded));
      } catch (error) {
        console.warn('[app] map attribution preference could not be saved:', error);
        toast('Map attribution preference could not be saved.', 4000);
      }
    });
  });
}

core?.on('ready', mountAttributionPreference);

const widgetLayout = createWidgetLayout(storage, (error) => {
  console.warn('[app] widget layout:', error);
  toast(error.message, 4000);
});

const togglePause = () => store.set({ paused: !store.get().paused });

const feed = mountFeed($('feed'), {
  // detail 0: Enter or Space on the row, not a mouse click
  onRow: (traffic, row, ev) => openSource(row.dataset.ip, ev?.detail === 0 ? row : null),
  onPause: togglePause,
});
const chips = mountChips($('chips'), { store });

function pulseFor(range) {
  return pulses.get(range)?.pulse ?? null;
}

// names for the filter bar: what a Pulse or this session knows, else the bare value
const names = {
  country(iso) {
    for (const range of RANGES) {
      const name = pulseFor(range)?.countries.find((c) => c.iso === iso)?.name;
      if (name) return name;
    }
    return session.country(iso)?.name ?? null;
  },
  protocol(port) {
    for (const range of RANGES) {
      const protocol = pulseFor(range)?.services.find((s) => s.port === port)?.protocol;
      if (protocol) return protocol;
    }
    return null;
  },
};
const filterBar = mountFilterBar($('filter-bar'), { store, names, menu: $('filter-menu'), button: $('filter-button') });

function renderFilter() {
  const tokens = filterBar.render();
  feed.setTitleSuffix(tokens.map((t) => t.label).join(' \u00B7 '));
  $('top').classList.toggle('has-filter', tokens.length > 0);
}

function showFeed() {
  const list = [];
  for (let i = backlog.length - 1; i >= 0 && list.length < FEED_ROWS; i--) {
    if (matches(backlog[i], liveFilter)) list.push(backlog[i]);
  }
  feed.show(list);
}

function applyFilter(state) {
  liveFilter = filterOf(state);
  core?.setFilter(liveFilter);
  rate.clear();
  feed.setRate(rate.perMinute());
  renderFilter();
  showFeed();
}

const renderChips = () => chips.render(pulseFor(store.get().range));

function onTraffic(msg) {
  core?.traffic(msg);
  if (cache) {
    session.add(msg);
    cache.add(msg);
  } else {
    pending.push([msg, Date.now()]);
    if (pending.length > PENDING_MAX) pending.shift();
  }
  if (store.get().paused) return;
  backlog.push(msg);
  if (backlog.length > BACKLOG) backlog.shift();
  if (!matches(msg, liveFilter)) return;
  feed.add(msg);
  rate.add();
  ring(msg);
}

// ---------- sound ----------

const sound = createSound();
let lastSoundAt = 0;

function ring(traffic) {
  const at = Date.now();
  if (!shouldPlay({ settings, traffic, paused: store.get().paused, visible: !document.hidden, lastAt: lastSoundAt, now: at })) return;
  lastSoundAt = at;
  sound.play(settings.alertSound);
}

// browsers start audio only from a user gesture: a sound left on last time waits for the first one
for (const type of ['pointerdown', 'touchend', 'keydown']) {
  document.addEventListener(type, () => {
    if (settings.soundAlerts) sound.unlock();
  }, { capture: true, passive: true });
}

const NO_CACHE = Object.freeze({ kind: null, add() {}, recent: async () => [], clear: async () => {} });

// The cache opens in the background; live events never wait for it. It seeds the session
// (oldest first, at their receive times) and the feed, then takes what came in meanwhile.
(async () => {
  let c = null;
  try {
    c = await openCache({ indexedDB: window.indexedDB ?? null, localStorage: storage });
  } catch (err) {
    console.warn('[app] the cache did not open:', err);
  }
  c ??= NO_CACHE;
  const seed = await c.recent();   // newest first
  for (let i = seed.length - 1; i >= 0; i--) session.add(seed[i], seed[i].timestamp);
  for (const [msg, at] of pending) {
    session.add(msg, at);
    c.add(msg);
  }
  pending = [];
  cache = c;
  backlog = [...seed.slice(0, BACKLOG).reverse(), ...backlog].slice(-BACKLOG);
  showFeed();
})();

// ---------- the attacker popup ----------

let popup = null;   // { ip, handle, opener }; opener: the row it was opened from by keyboard

const popupActions = {
  only: (ip) => store.set({ src: ip }),
  copy(ip) {
    navigator.clipboard?.writeText(ip).then(() => toast('Copied'), () => {});
  },
};

/** The popup at the source's dot; without a dot (or without a map) the source card. On a phone the
 *  popup is the sheet's content, and a source picked on a card stays there as the source card. */
function openSource(ip, opener = null) {
  const at = core?.sourceAt(ip) ?? null;
  if (!at || (phone && store.get().card !== null)) {
    openCard({ kind: 'source', ip }, opener);
    return;
  }
  const node = attackerPopup({
    ip, seen: session.ip(ip), info24h: sourceInfo(pulseFor('24h'), ip), range: store.get().range, actions: popupActions,
    onClose: phone ? () => closePopup() : null,
  });
  if (!node) return;
  presentPopup(node, at, ip, opener);
}

function presentPopup(node, at, ip, opener) {
  if (phone) {
    sheet.showContent(node);
    popup = { ip, handle: null, opener, sheet: true };
    store.set({ popup: ip });
    syncSelection();
    return;
  }
  const handle = core.openPopup({ lng: at.lng, lat: at.lat }, node, { focus: opener !== null });
  if (!handle) return;
  popup = { ip, handle, opener };
  store.set({ popup: ip });
  syncSelection();
  handle.on('close', () => {
    if (popup?.handle !== handle) return;
    popup = null;
    store.set({ popup: null });
  });
}

function closePopup() {
  const opener = popup?.opener ?? null;
  if (popup?.sheet) {
    popup = null;
    store.set({ popup: null });
    sheet.restore();
  } else {
    core?.closePopup();
  }
  if (opener?.isConnected) opener.focus();
}

core?.on('source-click', ({ ip }) => openSource(ip));

// ---------- the Top panel and the card in its slot ----------

const topEl = $('top-panel');
const cardEl = $('card');
const backLabel = $('card-back-label');
let cardOpener = null;   // the element a card was opened from by keyboard

/** The map shows the store's selection: the card's country, the popup's or the card's source. */
function syncSelection() {
  const { card: c, popup: ip } = store.get();
  core?.selectCountry(c?.kind === 'country' ? c.iso : null);
  core?.selectSource(ip ?? (c?.kind === 'source' ? c.ip : null));
}

// keyboard opens focus the card itself, so Tab goes on to its buttons and Space still pauses
function openCard(next, opener = null) {
  if (popup?.sheet) {   // the card takes the popup's place in the sheet
    popup = null;
    store.set({ popup: null });
  }
  cardOpener = opener;
  if (topEl.contains(document.activeElement)) document.activeElement.blur();   // it hides
  store.set({ card: next });
  if (opener && !cardEl.hidden) cardEl.focus();
}

function openCountry(iso, { name = null, opener = null, fly = false } = {}) {
  if (typeof iso !== 'string' || !ISO2.test(iso)) return;
  openCard({ kind: 'country', iso, name: typeof name === 'string' ? name : null }, opener);
  if (fly) core?.focusCountry(iso);
}

/** keyboard: Esc, or Enter or Space on Back or Close; focus goes back to where the card came from */
function closeCard(keyboard = false) {
  if (store.get().card === null) return;
  const focused = cardEl.contains(document.activeElement);
  const opener = cardOpener;
  cardOpener = null;
  if (focused) document.activeElement.blur();
  store.set({ card: null });
  if (!focused || !keyboard) return;
  if (opener?.isConnected && !cardEl.contains(opener) && !opener.closest('[hidden]')) opener.focus();
  else if (store.get().drawer) drawer.open();
  else topPanel.focusTab();
}

function renderCard() {
  const { card: c, range } = store.get();
  if (c?.kind === 'country') {
    card.showCountry(countryModel({
      iso: c.iso, name: c.name ?? names.country(c.iso), pulse: pulseFor(range), local: session.country(c.iso), range,
    }));
  } else if (c?.kind === 'source') {
    card.showSource(sourceModel({ ip: c.ip, info24h: sourceInfo(pulseFor('24h'), c.ip), seen: session.ip(c.ip), range }));
  } else {
    card.hide();
  }
  // over the drawer the card goes back to the analysis, else to the Top lists
  const inDrawer = store.get().drawer === true;
  topEl.hidden = !cardEl.hidden || inDrawer;
  backLabel.textContent = inDrawer ? 'Analysis' : 'Top lists';
  $('card-back').title = inDrawer ? 'Back to the analysis' : 'Back to the Top lists';
  if (phone) {
    if (!cardEl.hidden) sheet.showContent(cardEl);
    else if (!popup?.sheet) sheet.restore();
  }
}

function showSensor(name, at = null) {
  if (typeof name !== 'string' || name === '') return;
  store.set({ sensor: name });
  if (Number.isFinite(at?.lng) && Number.isFinite(at?.lat)) core?.flyTo({ lng: at.lng, lat: at.lat, zoom: SENSOR_ZOOM });
}

function onTopRow(tab, row, el, ev) {
  const opener = ev?.detail === 0 ? el : null;
  if (tab === 'countries') openCountry(row.iso, { opener, fly: true });
  else if (tab === 'sources') openSource(row.ip, opener);
  else if (tab === 'services') store.set({ port: row.port });
  else if (tab === 'honeypots') store.set({ honeypot: row.label });
  else if (tab === 'sensors') showSensor(row.label, row.lat === null ? null : { lng: row.lon, lat: row.lat });
}

// hovering a country or source row previews it on the map; leaving restores the selection
function previewRow(tab, row) {
  if (tab === 'countries') core?.selectCountry(row.iso);
  else if (tab === 'sources') core?.selectSource(row.ip);
  else syncSelection();
}

const topPanel = mountTopPanel(topEl, { store, now, onRow: onTopRow, onHover: previewRow, folded: topFolded });
const liveWidgets = mountLiveWidgets(stage, {
  onSource: (ip) => openSource(ip),
  onCountry: (iso) => store.set({ country: iso }),
  onService: (family) => store.set({ families: [family] }),
  onHoneypot: (name) => store.set({ honeypot: name }),
});
const liveWidgetLayout = mountLiveWidgetLayout(stage, widgetLayout, {
  limits: { countries: topPanel.limits, feed: FEED_LIMITS, ...liveWidgets.limits },
  blockers: [$('ctl')],
  overlays: [cardEl],
});
const card = mountCard(cardEl, {
  actions: {
    back: (keyboard) => closeCard(keyboard),
    close: (keyboard) => closeCard(keyboard),
    onlyCountry: (iso) => store.set({ country: iso }),
    openSource: (ip, opener) => openSource(ip, opener),
    onlySource: popupActions.only,
    copy: popupActions.copy,
  },
});

core?.on('country-click', ({ iso, name }) => openCountry(iso, { name }));
core?.on('sensor-click', (sensor) => {
  if (phone && store.get().card) closeCard();
  const node = sensorPopup(sensor, {
    only() { closePopup(); showSensor(sensor.name, sensor.lngLat); },
    close: closePopup,
  });
  presentPopup(node, sensor.lngLat, null, sensor.opener);
  if (phone && sensor.opener) node.querySelector('button').focus();
});

// ---------- the analysis drawer and the search ----------

const drawerEl = $('drawer');
const regionNames = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  } catch {
    return null;
  }
})();
// one function for the page's lifetime: search builds its list of every country once per function
function regionName(iso) {
  try {
    return regionNames?.of(iso) ?? null;
  } catch {
    return null;
  }
}

/** search() over the selected range; an address neither the Pulse nor this session knows links to Kibana */
function find(query) {
  const { range } = store.get();
  const pulse = pulseFor(range);
  return search(query, { pulse, session, regionName }).map((r) => {
    if (r.kind !== 'source' || sourceInfo(pulse, r.value) || session.ip(r.value)) return r;
    const kibana = discoverUrl('src', r.value, range);
    return kibana ? { ...r, kibana } : r;
  });
}

/** a search result or a drawer row; opener: the element it was picked from by keyboard */
function onPick(r, opener = null) {
  if (r.kibana) {
    window.open(r.kibana, '_blank', 'noopener,noreferrer');
  } else if (r.kind === 'country') {
    openCountry(r.value, { name: r.label, opener, fly: true });
  } else if (r.kind === 'source') {
    const at = core?.sourceAt(r.value) ?? null;
    if (at) core.flyTo({ lng: at.lng, lat: at.lat, zoom: SOURCE_ZOOM });
    openSource(r.value, opener);
  } else if (r.kind === 'port') {
    store.set({ port: r.value });
  } else if (r.kind === 'honeypot') {
    store.set({ honeypot: r.value });
  } else if (r.kind === 'sensor') {
    const s = pulseFor(store.get().range)?.sensors.find((x) => x.name === r.value);
    showSensor(r.value, s && s.lat !== null ? { lng: s.lon, lat: s.lat } : null);
  }
}

const drawer = mountDrawer(drawerEl, { store, chips: (el) => mountChips(el, { store }), find, onPick, layout: widgetLayout });
const toggleDrawer = () => (store.get().drawer ? drawer.close() : drawer.open());
$('btn-drawer').addEventListener('click', toggleDrawer);
$('top-drawer').addEventListener('click', (ev) => {
  ev.preventDefault();
  drawer.open();
});

// ---------- wall mode ----------

const wall = mountWall({ store, top: topPanel, toast });
// f and the button: nothing open over the map, and fullscreen if the browser allows it
function enterWall() {
  header.closeMenus();
  widgetToolbar.setEditing(false);
  widgetToolbar.close(false);
  closePopup();
  closeCard();
  if (store.get().drawer) drawer.close();
  wall.enter({ fullscreen: true });
}
const toggleWall = () => (store.get().kiosk ? wall.leave() : enterWall());
$('btn-wall').addEventListener('click', enterWall);

// The camera keeps clear of the right-hand slot: the drawer (flush right, under the card it may
// carry), else the card, else the Top panel unless it is folded or placed by hand, like any widget.
function sidePadding() {
  const inset = parseFloat(getComputedStyle(stage).getPropertyValue('--inset')) || 16;
  if (!drawerEl.hidden) return { right: Math.round(drawerEl.getBoundingClientRect().width + inset), bottom: 0 };
  const inSlot = !topEl.hidden && !topFolded(store.get()) && !topEl.classList.contains('widget-customized');
  const slot = !cardEl.hidden ? cardEl : inSlot ? topEl : null;
  const width = slot ? slot.getBoundingClientRect().width : 0;
  return { right: width > 0 ? Math.round(width + 2 * inset) : 0, bottom: 0 };
}

// On a phone it keeps clear of the sheet; a full sheet or the drawer covers the map, so the camera stays.
let sheetPx = 0;
let sheetSize = 'peek';
function sheetPadding() {
  if (!drawerEl.hidden || sheetSize === 'full') return null;
  const box = stage.getBoundingClientRect();
  const over = box.bottom - (window.innerHeight - sheetPx);   // the settled height, not the one mid-transition
  return { right: 0, bottom: Math.round(Math.max(0, Math.min(box.height, over))) };
}

let pad = null;   // the padding last sent, as "right/bottom"
function relayout(force = false) {
  setVar(drawerEl, '--drawer-top', `${Math.round($('top').getBoundingClientRect().bottom)}px`);
  // a widget being dragged changes the padding only once it is put down
  if (stage.classList.contains('widget-dragging')) return;
  const next = phone ? sheetPadding() : sidePadding();
  if (!next) return;
  const key = `${next.right}/${next.bottom}`;
  if (!force && key === pad) return;
  pad = key;
  core?.setPadding(next);
}
// the Top panel and the card in their slot stop above the legend, however many rows its chips take
const legendEl = $('family-legend');
function legendRoom() {
  const room = legendEl.parentNode === stage && !legendEl.classList.contains('widget-customized') && legendEl.getClientRects().length
    ? Math.ceil(legendEl.offsetHeight + parseFloat(getComputedStyle(legendEl).bottom) + 16) : 0;
  if (room > 0) setVar(stage, '--legend-room', `${room}px`);
  else stage.style.removeProperty('--legend-room');
  topPanel.refit();
}
widgetLayout.subscribe(() => { legendRoom(); relayout(); });
legendRoom();
if (typeof ResizeObserver === 'function') {
  const observer = new ResizeObserver(() => relayout());
  observer.observe(topEl);
  observer.observe(cardEl);
  observer.observe(drawerEl);
  observer.observe($('top'));
  new ResizeObserver(legendRoom).observe(legendEl);
}

// ---------- tablet and phone ----------

const sheetEl = $('sheet');
const sheet = mountSheet(sheetEl, {
  store,
  header: $('top'),
  onHeight(px, size) {
    sheetPx = px;
    sheetSize = size;
    setVar(stage, '--sheet-h', `${px}px`);   // the map controls stand on the sheet
    relayout();
  },
});

/** el goes into a slot of the sheet and back to the place it had in the page */
function movable(el) {
  const mark = document.createComment(` ${el.id} `);
  el.before(mark);
  return {
    into(parent) { if (el.parentNode !== parent) parent.appendChild(el); },
    back() { if (mark.nextSibling !== el) mark.after(el); },
  };
}
const moves = [
  [movable($('feed')), sheet.slots.live],
  [movable($('family-legend')), sheet.slots.live],
  [movable(topEl), sheet.slots.top],
  [movable(cardEl), sheet.slots.content],
  // the band's curve, which holds the fold button, is not shown on a phone
  [movable($('band-fold')), document.querySelector('#band .band-in')],
];

function applyLayout() {
  const on = phoneQuery?.matches === true;
  if (on === phone) return;
  phone = on;
  if (on) {
    if (popup) core?.closePopup();   // a floating popup has no place on a phone
    for (const [m, slot] of moves) m.into(slot);
  } else {
    if (popup?.sheet) closePopup();
    sheet.restore();
    for (const [m] of moves) m.back();
  }
  sheetEl.hidden = !on;
  if (on && !cardEl.hidden) sheet.showContent(cardEl);
  sheet.refresh();
  topPanel.refold();
  liveWidgetLayout.refresh();
  relayout(true);
}
phoneQuery?.addEventListener?.('change', applyLayout);
tabletQuery?.addEventListener?.('change', () => {
  topPanel.refold();
  relayout(true);
});
applyLayout();

// ---------- settings: the gear's popover and the sound button ----------

let motionOn = null;
function applyPrefs() {
  const on = settings.soundAlerts === true;
  const button = $('btn-sound');
  button.replaceChildren(icon(on ? 'sound' : 'mute'));
  button.setAttribute('aria-pressed', String(on));
  button.title = on ? 'Sound (on)' : 'Sound (off)';
  const item = document.querySelector('#more-list [data-value="sound"]');
  item?.querySelector('.glyph')?.replaceWith(icon(on ? 'sound' : 'mute', 'glyph'));
  const name = item?.querySelector('.item-name');
  if (name) name.textContent = on ? 'Sound: on' : 'Sound: off';
  // Auto leaves it to the system setting, which the CSS and the map read themselves
  const reduce = settings.reduceMotion === 'on';
  if (reduce === motionOn) return;
  motionOn = reduce;
  document.body.classList.toggle('reduce-motion', reduce);
  core?.setReducedMotion(reduce);
}

const prefs = {
  get: () => settings,
  set(patch) {
    settings = { ...settings, ...patch };
    saveSettings(storage, settings);
    applyPrefs();
  },
};

async function clearLocal() {
  pending = [];
  backlog = [];
  if (popup) closePopup();
  session.clear();
  rate.clear();
  feed.clear();
  feed.setRate(rate.perMinute());
  core?.clear();
  try {
    await (cache ?? NO_CACHE).clear();
  } catch (err) {
    console.warn('[app] the cache did not clear:', err);
  }
  if (store.get().card) renderCard();
  toast('Local cache cleared');
}

const settingsPopover = mountSettings($('settings'), {
  settings: prefs,
  sound,
  onClearCache: clearLocal,
});
const widgetToolbar = mountWidgetToolbar($('layout-controls'), {
  layout: widgetLayout,
  onEditing: (editing) => {
    liveWidgetLayout.setEditing(editing);
    drawer.refreshLayout();
    toast(editing ? 'Arrange widgets: drag Move or Resize · Esc to finish' : 'Layout saved');
  },
});

$('btn-sound').addEventListener('click', () => {
  sound.unlock();
  prefs.set({ soundAlerts: !settings.soundAlerts });
  settingsPopover.sync();
  toast(settings.soundAlerts ? 'Sound on' : 'Sound off');
});

// ---------- state ----------

// a wall shows the whole band without forgetting that the page had it folded
const syncBandFold = (state) => band.setFolded(state.bandFolded === true && state.kiosk !== true);

store.subscribe((state, keys) => {
  const changed = (k) => keys.includes(k);
  if (changed('range')) {
    band.render({ jump: true });
    pushCountries();
    renderChips();
    topPanel.render(pulses.get(state.range));
    drawer.render(pulseFor(state.range), pulseFor('24h'));
    liveWidgets.render(pulseFor(state.range), pulseFor('24h'), state.range);
  }
  if (changed('drawer')) document.body.classList.toggle('drawer-open', state.drawer === true);
  if (changed('card') || changed('range') || changed('drawer')) renderCard();
  if (changed('card') || changed('popup')) syncSelection();
  if (changed('card') || changed('topCollapsed') || changed('drawer') || changed('kiosk')) relayout();
  if (changed('layers')) core?.setLayers(state.layers);
  if (changed('view')) syncGlobe(state);
  if (changed('bandFolded') || changed('kiosk')) syncBandFold(state);
  if (changed('kiosk') && state.kiosk === true) settingsPopover.close(false);
  if (changed('kiosk')) liveWidgetLayout.refresh();
  if (changed('paused')) {
    core?.setPaused(state.paused);
    feed.setPaused(state.paused);
    band.tick();
  }
  if (keys.some((k) => FILTER_KEYS.includes(k))) applyFilter(state);
  if (keys.some((k) => URL_KEYS.includes(k))) writeUrl(state);
  if (keys.some((k) => STORED_KEYS.includes(k))) {
    settings = { ...settings, ...pick(state, STORED_KEYS) };
    saveSettings(storage, settings);
  }
});

writeUrl(store.get());   // keys that did not validate leave the address bar at once
core?.setLayers(store.get().layers);
core?.setFilter(liveFilter);
core?.setPaused(store.get().paused);
syncGlobe(store.get());
syncBandFold(store.get());
feed.setPaused(store.get().paused);
feed.setRate(0);
renderFilter();
renderCard();
relayout();
applyPrefs();

// ---------- keys ----------

document.addEventListener('keydown', (ev) => {
  const action = keyAction(ev);
  if (action === 'wall') toggleWall();
  else if (action === 'globe') toggleGlobe();
  else if (action === 'band') toggleBand();
  else if (action === 'drawer') toggleDrawer();
  else if (action === 'search') {
    ev.preventDefault();   // no "/" in the search it focuses
    drawer.open({ focusSearch: true });
  } else if (action === 'pause') {
    ev.preventDefault();
    togglePause();
  } else if (action === 'escape') {
    const { card: c, drawer: open, kiosk } = store.get();
    const step = escapeStep({
      menu: header.menuOpen() || filterBar.isOpen(), settings: settingsPopover.isOpen(), layout: widgetToolbar.isOpen(),
      popup: popup !== null, card: c !== null, arrange: widgetToolbar.isEditing(),
      drawer: open === true, wall: kiosk === true,
    });
    if (step === 'menu') {
      header.closeMenus();
      filterBar.close(true);
    }
    else if (step === 'settings') settingsPopover.close(true);
    else if (step === 'layout') widgetToolbar.close(true);
    else if (step === 'popup') closePopup();
    else if (step === 'card') closeCard(true);
    else if (step === 'arrange') widgetToolbar.setEditing(false);
    else if (step === 'drawer') drawer.close();
    else if (step === 'wall') wall.leave();
  }
});

// ---------- the socket ----------

function onMessage(msg) {
  if (msg.demo === true) markDemo();
  if (msg.type === 'Traffic') {
    onTraffic(msg);
  } else if (msg.type === 'Pulse') {
    // receipt in real time; the skew hook only moves the clock that judges staleness
    if (!pulses.put(msg, Date.now())) return;
    if (liveFilter) renderFilter();   // names the Pulse may know now
    if (store.get().card) renderCard();   // a source card reads the 24h Pulse in any range
    if (msg.range !== store.get().range) {
      if (msg.range === '24h') {
        drawer.render(pulseFor(store.get().range), pulseFor('24h'));
        liveWidgets.render(pulseFor(store.get().range), pulseFor('24h'), store.get().range);
      }
      return;
    }
    band.render({ fresh: true });
    pushCountries();
    renderChips();
    topPanel.render(pulses.get(msg.range));
    drawer.render(pulses.get(msg.range).pulse, pulseFor('24h'));
    liveWidgets.render(pulses.get(msg.range).pulse, pulseFor('24h'), msg.range);
  }
}

connect({
  url: `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/websocket`,
  onMessage,
  onState(state) {
    window.webSocketConnected = state === 'open';
    band.setConnection(state);
  },
});

setInterval(() => {
  band.tick();
  feed.setRate(rate.perMinute());
  topPanel.tick();
}, 1000);

// ---------- test hook ----------

window.__ui = Object.freeze({
  dispatch: (msg) => onMessage(msg),
  state: () => store.get(),
  pulse: (range) => pulses.get(range),
  skew(ms) {
    skew = Number.isFinite(ms) ? ms : 0;
    band.tick();
  },
  cacheKind: () => cache?.kind ?? null,
  cacheRecent: (n) => (cache ?? NO_CACHE).recent(n),
  relayout: () => relayout(true),
  wallRotate: () => wall.rotate(),
  soundsPlayed: () => sound.played,
});
