// static/ui/widget-toolbar.mjs — the two layout tools in the header: Arrange (move and resize the
// widgets) and Customize layout (which widgets show where, reset). The popover opens
// under its button, or under More where the header tools give way to the More menu.

import { ANALYSIS_WIDGETS, WIDGET_GRID } from './widget-layout.mjs';
import { h, setVar } from './dom.mjs';

const LIVE_WIDGETS = Object.freeze([
  ['countries', 'Top countries'],
  ['feed', 'Live attacks'],
  ['legend', 'Service types'],
]);

const ANALYSIS_LABELS = Object.freeze({
  activity: 'Activity over time',
  sources: 'Top sources · reputation',
  distribution: 'Attack distribution',
  protocols: 'Protocol breakdown',
  honeypots: 'Honeypot performance',
  hours: 'Threat activity by hour',
});

const PLACEMENTS = Object.freeze([
  ['hidden', 'Off'],
  ['live', 'Live map'],
  ['analysis', 'Analysis'],
  ['both', 'Both'],
]);

const GAP = 8;

export function mountWidgetToolbar(root, { layout, onEditing = () => {}, doc = document, win = window } = {}) {
  const trigger = doc.getElementById('btn-layout');
  const arrange = doc.getElementById('btn-arrange');
  const more = doc.getElementById('btn-more');
  const seen = (el) => !!el && el.getClientRects().length > 0;
  let anchor = trigger;
  let editing = false;

  const liveInputs = new Map();
  const liveControls = h('fieldset', { className: 'layout-control-group' },
    h('legend', { text: 'Live map' }),
    LIVE_WIDGETS.map(([id, label]) => {
      const input = h('input', { attrs: { type: 'checkbox', name: 'live-widget', value: id } });
      input.addEventListener('change', () => layout.setVisible(id, input.checked));
      liveInputs.set(id, input);
      return h('label', { className: 'set-choice' }, input, h('span', { text: label }));
    }));

  const placementInputs = new Map();
  const analysisControls = h('fieldset', { className: 'layout-control-group' },
    h('legend', { text: 'Analysis widgets' }),
    ANALYSIS_WIDGETS.map((id) => {
      const select = h('select', {
        className: 'layout-placement',
        attrs: { 'aria-label': `${ANALYSIS_LABELS[id]} placement`, name: `placement-${id}` },
        on: { change: () => layout.setPlacement(id, select.value) },
      }, PLACEMENTS.map(([value, label]) => h('option', { attrs: { value }, text: label })));
      placementInputs.set(id, select);
      return h('label', { className: 'layout-placement-row' },
        h('span', { text: ANALYSIS_LABELS[id] }), select);
    }));

  const gridNote = h('span', { className: 'set-note', text: `Widgets snap to a ${WIDGET_GRID} px grid` });

  const reset = h('button', {
    className: 'mini-button',
    attrs: { id: 'layout-reset', type: 'button' },
    on: { click: () => layout.reset() },
  }, 'Reset layout');

  const status = h('p', { className: 'set-note layout-status', attrs: { role: 'status' } });
  root.replaceChildren(
    h('div', { className: 'layout-controls-head' },
      h('strong', { text: 'Customize layout' }),
      h('button', {
        className: 'mini-button',
        attrs: { type: 'button', 'aria-label': 'Close layout options' },
        on: { click: () => close(true) },
      }, '×')),
    liveControls,
    analysisControls,
    h('div', { className: 'layout-foot' }, gridNote, reset),
    status,
  );

  function sync() {
    const current = layout.get();
    for (const [id, input] of liveInputs) input.checked = current.visible[id] !== false;
    for (const [id, select] of placementInputs) select.value = current.placement[id];
    arrange.setAttribute('aria-pressed', String(editing));
    arrange.title = editing ? 'Arrange widgets (on) · Esc to finish' : 'Arrange widgets';
    const item = doc.querySelector('#more-list [data-value="arrange"] .item-name');
    if (item) item.textContent = editing ? 'Arrange widgets: on' : 'Arrange widgets';
    status.textContent = editing
      ? `Arranging: drag Move or Resize on a widget; it snaps to the ${WIDGET_GRID} px grid and docks to the edges. Arrow keys work too. Esc or the arrange button finishes.`
      : 'Use the arrange button in the header to move and resize widgets. Layouts are saved on this device.';
  }

  function place() {
    anchor = [trigger, more].find(seen) ?? trigger;
    const r = anchor.getBoundingClientRect();
    setVar(root, '--layout-top', `${Math.round(r.bottom + GAP)}px`);
    setVar(root, '--layout-right', `${Math.max(0, Math.round(doc.documentElement.clientWidth - r.right))}px`);
  }

  const isOpen = () => !root.hidden;

  function open() {
    if (isOpen()) return;
    sync();
    place();
    root.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    root.querySelector('input, select, button')?.focus();
  }

  function close(focus = false) {
    if (!isOpen()) return;
    root.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (focus) ([anchor, trigger, more].find(seen))?.focus();
  }

  function setEditing(value) {
    const next = value === true;
    if (next === editing) return;
    editing = next;
    // the popover would sit on the widgets that are about to move
    if (editing) close(false);
    onEditing(editing);
    sync();
  }

  trigger.addEventListener('click', () => (isOpen() ? close(true) : open()));
  arrange.addEventListener('click', () => setEditing(!editing));
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();   // the page's Escape order must not close more than the popover
    close(true);
  });
  doc.addEventListener('pointerdown', (event) => {
    if (isOpen() && !root.contains(event.target) && !trigger.contains(event.target)) close();
  });
  win.addEventListener('resize', () => {
    if (isOpen()) place();
  });
  layout.subscribe(sync);
  sync();

  return { open, close, sync, setEditing, isOpen, isEditing: () => editing };
}
