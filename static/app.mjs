// static/app.mjs — the page: state, the socket, the header, the band, the live feed, the family
// chips, the filter bar and the attacker popup, and the map through window.AttackMapCore. map.js is a deferred classic script before this module, so the facade exists
// when this runs; the map itself may still be loading or may have failed, and the page works either way.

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
import { FEED_ROWS, mountFeed } from './ui/feed.mjs';
import { FILTER_KEYS, mountChips, mountFilterBar } from './ui/chips.mjs';
import { attackerPopup } from './ui/popup.mjs';

const URL_KEYS = ['range', 'layers', 'families', 'country', 'src', 'port', 'honeypot', 'sensor', 'view', 'kiosk'];
const STORED_KEYS = ['range', 'layers', 'bandFolded', 'topCollapsed'];
const DEMO_MS = 15000;
const TOAST_MS = 2000;
const BACKLOG = 60;        // recent unpaused events, for the feed after a filter change
const PENDING_MAX = 500;   // Traffic that came in before the cache opened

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
function toast(text) {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, TOAST_MS);
}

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
const filterBar = mountFilterBar($('filter-bar'), { store, names });

function renderFilter() {
  const tokens = filterBar.render();
  feed.setTitleSuffix(tokens.map((t) => t.label).join(' \u00B7 '));
  stage.classList.toggle('has-filter', tokens.length > 0);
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

function openSource(ip, opener = null) {
  const at = core?.sourceAt(ip) ?? null;
  if (!at) return;   // not on the map: the source card (Task 7)
  const node = attackerPopup({
    ip, seen: session.ip(ip), info24h: sourceInfo(pulseFor('24h'), ip), range: store.get().range, actions: popupActions,
  });
  if (!node) return;
  const handle = core.openPopup({ lng: at.lng, lat: at.lat }, node, { focus: opener !== null });
  if (!handle) return;
  popup = { ip, handle, opener };
  store.set({ popup: ip });
  core.selectSource(ip);
  handle.on('close', () => {
    if (popup?.handle !== handle) return;
    popup = null;
    store.set({ popup: null });
    core.selectSource(null);
  });
}

function closePopup() {
  const opener = popup?.opener ?? null;
  core?.closePopup();
  if (opener?.isConnected) opener.focus();
}

core?.on('source-click', ({ ip }) => openSource(ip));

// ---------- state ----------

store.subscribe((state, keys) => {
  const changed = (k) => keys.includes(k);
  if (changed('range')) {
    band.render({ jump: true });
    pushCountries();
    renderChips();
  }
  if (changed('layers')) core?.setLayers(state.layers);
  if (changed('view')) syncGlobe(state);
  if (changed('bandFolded')) band.setFolded(state.bandFolded);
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
feed.setPaused(store.get().paused);
feed.setRate(0);
renderFilter();
if (settings.reduceMotion === 'on') {
  document.documentElement.classList.add('reduce-motion');
  core?.setReducedMotion(true);
}

// ---------- keys ----------

document.addEventListener('keydown', (ev) => {
  const action = keyAction(ev);
  if (action === 'globe') toggleGlobe();
  else if (action === 'band') toggleBand();
  else if (action === 'pause') {
    ev.preventDefault();
    togglePause();
  } else if (action === 'escape') {
    const step = escapeStep({ menu: header.menuOpen(), popup: store.get().popup !== null });
    if (step === 'menu') header.closeMenus();
    else if (step === 'popup') closePopup();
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
    if (msg.range !== store.get().range) return;
    band.render({ fresh: true });
    pushCountries();
    renderChips();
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
});
