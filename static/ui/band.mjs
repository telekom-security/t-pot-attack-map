// static/ui/band.mjs — the band under the header: title, live pill, the total, four facts and the curve
// of the selected range, from its latest Pulse. Renders on every Pulse of that range and on a range
// switch; tick() keeps the "ago" texts, the live pill and the stale state current every second.

import { RANGE_META, bandModel, isStale } from './pulse-view.mjs';
import { areaPath, axisTicks, endPoint, linePath, sharedMax } from './charts.mjs';
import { clear, h, setVar } from './dom.mjs';
import { ago, fmt } from './format.mjs';

// the arrow of the trend fact, as on the landing page
const TREND = Object.freeze({ up: 'M4 15L15 4M8 4h7v7', down: 'M4 5l11 11M15 9v7H8', level: 'M3 10h13M11 5l5 5-5 5' });
const LIVE_TEXT = Object.freeze({ live: 'live', connecting: 'connecting', offline: 'offline', paused: 'paused' });
const CURVE_H = 58;
const CURVE_PAD = 4;
const DOT_R = 3.5;
const COUNT_MS = 900;
const ANNOUNCE_MS = 60000;
const SKELETON = '000,000';

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const dotPath = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

export function mountBand({ store, pulses, now = () => Date.now(), reducedMotion = () => false, doc = document }) {
  const $ = (id) => doc.getElementById(id);
  const band = $('band');
  const title = $('band-title');
  const live = $('live');
  const liveText = $('live-text');
  const total = $('band-total');
  const trendPath = $('trend-path');
  const chart = band.querySelector('.band-chart');
  const keyNow = band.querySelector('.key-now');
  const keyBefore = band.querySelector('.key-before');
  const curve = $('band-curve');
  const paths = {
    before: curve.querySelector('.curve-before'),
    area: curve.querySelector('.curve-area'),
    line: curve.querySelector('.curve-now'),
    dot: curve.querySelector('.curve-end'),
  };
  const axis = band.querySelector('.band-axis');
  const empty = $('band-empty');
  const fold = $('band-fold');
  const announce = $('announce');
  const fact = (id) => {
    const li = $(id);
    return { li, value: li.querySelector('.fact-value'), label: li.querySelector('.fact-label') };
  };
  const facts = {
    change: fact('fact-change'), latest: fact('fact-latest'),
    sources: fact('fact-sources'), honeypots: fact('fact-honeypots'),
  };

  let shown = null;          // the number the total shows (or counts towards)
  let shownRange = null;
  let anim = 0;
  let connection = 'connecting';
  let lost = false;          // a close was seen since the last open
  let lastAnnounce = -Infinity;
  let drawn = null;          // { model, range, at } of the last curve, for redraws on resize

  function setTotal(value, text, jump) {
    cancelAnimationFrame(anim);
    if (!finite(value) || !finite(shown) || jump || value === shown || reducedMotion()) {
      shown = finite(value) ? value : null;
      total.textContent = text;
      return;
    }
    const from = shown;
    const start = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - start) / COUNT_MS);
      total.textContent = fmt(Math.round(from + (value - from) * (1 - (1 - k) ** 3)));
      if (k < 1) anim = requestAnimationFrame(step);
    };
    step(start);
    shown = value;
  }

  function setFact(f, value, label, tip) {
    f.value.textContent = value;
    if (label !== null) f.label.textContent = label;
    f.li.title = tip;
  }

  function drawCurve() {
    if (!drawn) return;
    const { model, range, at } = drawn;
    chart.classList.toggle('empty', model.empty);
    empty.textContent = model.empty ? model.emptyText : '';
    if (model.empty) {
      for (const p of Object.values(paths)) p.setAttribute('d', '');
      clear(axis);
      return;
    }
    const w = Math.max(120, Math.round(curve.getBoundingClientRect().width) || 600);
    curve.setAttribute('viewBox', `0 0 ${w} ${CURVE_H}`);
    const opts = { max: sharedMax(model.slots, model.previousSlots), pad: CURVE_PAD };
    paths.before.setAttribute('d', linePath(model.previousSlots, w, CURVE_H, opts));
    paths.area.setAttribute('d', areaPath(model.slots, w, CURVE_H, opts));
    paths.line.setAttribute('d', linePath(model.slots, w, CURVE_H, opts));
    const end = endPoint(model.slots, w, CURVE_H, opts);
    paths.dot.setAttribute('d', end ? dotPath(end.x, end.y, DOT_R) : '');
    clear(axis);
    for (const tick of axisTicks(range, at, model.slots.length)) {
      const isNow = tick.x === 1;
      const el = h('span', { className: isNow ? 'tick now' : 'tick', text: tick.label });
      if (!isNow) setVar(el, '--x', tick.x);
      axis.appendChild(el);
    }
  }

  function skeleton() {
    cancelAnimationFrame(anim);
    shown = null;
    total.textContent = SKELETON;
    for (const f of Object.values(facts)) f.value.textContent = '000';
    drawn = null;
    for (const p of Object.values(paths)) p.setAttribute('d', '');
    chart.classList.remove('empty');
    empty.textContent = '';
    clear(axis);
  }

  // the ring fills from the last Pulse until the next one is due
  function restartRing(entry) {
    const elapsed = Math.max(0, (Date.now() - entry.receivedAt) / 1000);
    setVar(live, '--every', `${entry.pulse.every}s`);
    setVar(live, '--ago', `${Math.min(elapsed, entry.pulse.every).toFixed(2)}s`);
    live.classList.remove('turn');
    void live.offsetWidth;   // starts the animation anew
    live.classList.add('turn');
  }

  function liveState(entry, t) {
    if (connection !== 'open') return lost ? 'offline' : 'connecting';
    if (!entry) return 'connecting';
    if (isStale(entry, t)) return 'offline';
    return store.get().paused ? 'paused' : 'live';
  }

  function liveTitle(state, entry) {
    if (state === 'connecting') return 'Connecting to the map server';
    if (state === 'offline' && connection !== 'open') return 'No connection to the map server, retrying';
    if (state === 'offline') return `No update for ${ago(now() - entry.receivedAt).replace(/ ago$/, '')}, the numbers may be old`;
    const updated = `Updated ${ago(Date.now() - entry.receivedAt)}, every ${entry.pulse.every} s`;
    return state === 'paused' ? `Paused (space). ${updated}` : updated;
  }

  function tick() {
    const entry = pulses.get(store.get().range);
    const t = now();
    const state = liveState(entry, t);
    live.dataset.state = state;
    liveText.textContent = LIVE_TEXT[state];
    live.title = liveTitle(state, entry);
    band.dataset.state = state;
    band.classList.toggle('stale', Boolean(entry) && isStale(entry, t));
    if (!entry) return;
    const latest = entry.pulse.latest;
    if (latest === null) setFact(facts.latest, fmt(null), null, 'No attack yet');
    else {
      const when = ago(t - latest);
      setFact(facts.latest, when, null,
        `The latest attack came in ${when} (${new Date(latest).toLocaleTimeString('en-GB')})`);
    }
  }

  /** jump: show the total at once; fresh: a new Pulse of this range just arrived. */
  function render({ jump = false, fresh = false } = {}) {
    const range = store.get().range;
    const m = RANGE_META[range];
    const entry = pulses.get(range);
    title.textContent = m.title;
    keyNow.textContent = m.name;
    keyBefore.textContent = m.before;
    facts.change.label.textContent = `vs previous ${m.short}`;
    const model = bandModel(entry, now());
    band.classList.toggle('loading', !model);
    if (!model) {
      skeleton();
      shownRange = range;
      tick();
      return;
    }
    const p = entry.pulse;
    setTotal(model.value, model.total, jump || range !== shownRange);
    shownRange = range;

    trendPath.setAttribute('d', TREND[model.change.sign] ?? TREND.level);
    setFact(facts.change, model.change.text, null, model.change.title);
    setFact(facts.sources, model.sources, p.sources === 1 ? 'source' : 'sources',
      `${model.sources} different source addresses in the ${m.name}`);
    setFact(facts.honeypots, model.honeypots, 'honeypots hit', p.honeypots_known === null
      ? `${model.honeypots} honeypots hit in the ${m.name}`
      : `${model.honeypots} of ${model.honeypotsKnown} known honeypots hit`);

    drawn = { model, range, at: finite(p.at) ? p.at : now() };
    drawCurve();
    restartRing(entry);

    if (fresh && finite(model.value) && Date.now() - lastAnnounce >= ANNOUNCE_MS) {
      lastAnnounce = Date.now();
      announce.textContent = `${model.total} attacks in the ${m.name}`;
    }
    tick();
  }

  function setConnection(state) {
    connection = state;
    if (state === 'closed') lost = true;
    if (state === 'open') lost = false;
    tick();
  }

  function setFolded(on) {
    doc.body.classList.toggle('band-folded', on);
    fold.title = on ? 'Unfold the band (b)' : 'Fold the band (b)';
    fold.setAttribute('aria-expanded', String(!on));
  }

  fold.addEventListener('click', () => store.set({ bandFolded: !store.get().bandFolded }));
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => drawCurve()).observe(curve);
  setFolded(store.get().bandFolded === true);
  render({ jump: true });

  return { render, tick, setConnection, setFolded };
}
