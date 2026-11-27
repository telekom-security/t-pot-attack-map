// static/app.mjs — the page: state, the socket, the header and the band, and the map through
// window.AttackMapCore. map.js is a deferred classic script before this module, so the facade exists
// when this runs; the map itself may still be loading or may have failed, and the page works either way.

import { createStore, initialState, toSearch } from './ui/state.mjs';
import { loadSettings, saveSettings } from './ui/settings.mjs';
import { createPulseStore } from './ui/pulse-view.mjs';
import { connect } from './ui/socket.mjs';
import { keyAction } from './ui/keys.mjs';
import { mountHeader } from './ui/header.mjs';
import { mountBand } from './ui/band.mjs';

const URL_KEYS = ['range', 'layers', 'families', 'country', 'src', 'port', 'honeypot', 'sensor', 'view', 'kiosk'];
const STORED_KEYS = ['range', 'layers', 'bandFolded', 'topCollapsed'];
const DEMO_MS = 15000;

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

// ---------- state ----------

store.subscribe((state, keys) => {
  const changed = (k) => keys.includes(k);
  if (changed('range')) {
    band.render({ jump: true });
    pushCountries();
  }
  if (changed('layers')) core?.setLayers(state.layers);
  if (changed('view')) syncGlobe(state);
  if (changed('bandFolded')) band.setFolded(state.bandFolded);
  if (changed('paused')) band.tick();
  if (keys.some((k) => URL_KEYS.includes(k))) writeUrl(state);
  if (keys.some((k) => STORED_KEYS.includes(k))) {
    settings = { ...settings, ...pick(state, STORED_KEYS) };
    saveSettings(storage, settings);
  }
});

writeUrl(store.get());   // keys that did not validate leave the address bar at once
core?.setLayers(store.get().layers);
syncGlobe(store.get());
if (settings.reduceMotion === 'on') {
  document.documentElement.classList.add('reduce-motion');
  core?.setReducedMotion(true);
}

// ---------- keys ----------

document.addEventListener('keydown', (ev) => {
  const action = keyAction(ev);
  if (action === 'globe') toggleGlobe();
  else if (action === 'band') toggleBand();
  else if (action === 'escape' && header.menuOpen()) header.closeMenus();
});

// ---------- the socket ----------

function onMessage(msg) {
  if (msg.demo === true) markDemo();
  if (msg.type === 'Traffic') {
    core?.traffic(msg);
  } else if (msg.type === 'Pulse') {
    // receipt in real time; the skew hook only moves the clock that judges staleness
    if (!pulses.put(msg, Date.now()) || msg.range !== store.get().range) return;
    band.render({ fresh: true });
    pushCountries();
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

setInterval(() => band.tick(), 1000);

// ---------- test hook ----------

window.__ui = Object.freeze({
  dispatch: (patch) => store.set(patch),
  state: () => store.get(),
  pulse: (range) => pulses.get(range),
  skew(ms) {
    skew = Number.isFinite(ms) ? ms : 0;
    band.tick();
  },
});
