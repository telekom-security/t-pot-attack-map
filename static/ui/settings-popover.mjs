// static/ui/settings-popover.mjs — the gear's popover: sound, motion and local cache. Every change
// applies and is saved at once; there is no Save button. Not
// modal: Escape, Tab out of it or a pointer outside close it.

import { FAMILIES, FAMILY_IDS } from '../families.mjs';
import { SOUNDS } from './settings.mjs';
import { h, icon, setVar } from './dom.mjs';

export const SOUND_NAMES = Object.freeze({
  beep: 'Beep', notification: 'Notification', alert: 'Alert', retro_videogame: 'Retro video game',
});

const GAP = 8;

/** settings: { get(), set(patch) }; sound: { unlock(), play(name) }; onClearCache() -> { open(), close(focus), isOpen(), sync() } */
export function mountSettings(root, { settings, sound, onClearCache = () => {}, doc = document, win = window }) {
  const gear = doc.getElementById('btn-settings');
  const more = doc.getElementById('btn-more');
  const seen = (el) => !!el && el.getClientRects().length > 0;
  let anchor = gear;
  let lastSome = null;   // the families chosen before a switch to "All attacks"

  const change = (patch) => {
    settings.set(patch);
    sync();
  };

  const toggle = h('button', {
    className: 'switch',
    attrs: { id: 'set-sound', type: 'button', role: 'switch', 'aria-checked': 'false', 'aria-labelledby': 'set-sound-name' },
    on: {
      click() {
        sound.unlock();
        change({ soundAlerts: !settings.get().soundAlerts });
      },
    },
  }, h('span', { className: 'knob' }));

  const select = h('select', {
    className: 'set-select',
    attrs: { id: 'set-alert', 'aria-label': 'Sound' },
    on: { change: () => change({ alertSound: select.value }) },
  }, SOUNDS.map((name) => h('option', { attrs: { value: name }, text: SOUND_NAMES[name] })));

  const test = h('button', {
    className: 'mini-button',
    attrs: { id: 'set-test', type: 'button', title: 'Play the sound once' },
    on: {
      click() {
        sound.unlock();
        sound.play(select.value);
      },
    },
  }, icon('sound'), 'Test');

  const radio = (name, value, label, note = null) => {
    const input = h('input', { attrs: { type: 'radio', name, value } });
    return { input, row: h('label', { className: 'set-choice' }, input, h('span', { text: label }),
      note && h('span', { className: 'set-note', text: note })) };
  };

  const forAll = radio('set-for', 'all', 'All attacks');
  const forSome = radio('set-for', 'some', 'Only these families');
  forAll.input.addEventListener('change', () => {
    const list = settings.get().soundFamilies;
    if (list !== null) lastSome = list;
    change({ soundFamilies: null });
  });
  forSome.input.addEventListener('change', () => change({ soundFamilies: lastSome ?? [...FAMILY_IDS] }));

  const boxes = FAMILIES.map(({ id, label }) => {
    const input = h('input', { attrs: { type: 'checkbox', name: 'set-family', value: id } });
    input.addEventListener('change', () =>
      change({ soundFamilies: boxes.filter((b) => b.input.checked).map((b) => b.id) }));
    const dot = h('span', { className: 'fam-dot', attrs: { 'aria-hidden': 'true' } });
    setVar(dot, '--fam', FAMILIES.find((f) => f.id === id).color);
    return { id, input, row: h('label', { className: 'set-choice' }, input, dot, h('span', { text: label })) };
  });
  const none = h('p', { className: 'set-note set-none', text: 'No family chosen, so no sound plays.', attrs: { hidden: true } });

  const familiesGroup = h('div', { className: 'set-families', attrs: { hidden: true } }, boxes.map((b) => b.row));

  const motionAuto = radio('set-motion', 'auto', 'Auto', 'as the system asks');
  const motionOn = radio('set-motion', 'on', 'On');
  for (const m of [motionAuto, motionOn]) m.input.addEventListener('change', () => change({ reduceMotion: m.input.value }));

  const clearButton = h('button', {
    className: 'mini-button',
    attrs: { id: 'set-clear', type: 'button' },
    on: { click: () => onClearCache() },
  }, 'Clear the local cache');

  root.replaceChildren(
    h('div', { className: 'set-row' },
      h('span', { className: 'set-name', attrs: { id: 'set-sound-name' }, text: 'Sound for new attacks' }), toggle),
    h('div', { className: 'set-row' }, select, test),
    h('fieldset', { className: 'set-group' },
      h('legend', { text: 'Play sound for' }),
      forAll.row, forSome.row,
      familiesGroup,
      none),
    h('fieldset', { className: 'set-group' },
      h('legend', { text: 'Reduce motion' }),
      motionAuto.row, motionOn.row),
    h('div', { className: 'set-foot' },
      clearButton, h('span', { className: 'set-note', text: 'the attacks this browser keeps' })),
  );

  function sync() {
    const s = settings.get();
    toggle.setAttribute('aria-checked', String(s.soundAlerts === true));
    select.value = s.alertSound;
    const all = s.soundFamilies === null;
    forAll.input.checked = all;
    forSome.input.checked = !all;
    familiesGroup.hidden = all;
    for (const b of boxes) {
      b.input.checked = all || s.soundFamilies.includes(b.id);
      b.input.disabled = all;
    }
    none.hidden = all || s.soundFamilies.length > 0;
    motionAuto.input.checked = s.reduceMotion !== 'on';
    motionOn.input.checked = s.reduceMotion === 'on';
  }

  const isOpen = () => !root.hidden;

  function place() {
    anchor = [gear, more].find(seen) ?? gear;
    const r = anchor.getBoundingClientRect();
    setVar(root, '--set-top', `${Math.round(r.bottom + GAP)}px`);
    setVar(root, '--set-right', `${Math.max(0, Math.round(doc.documentElement.clientWidth - r.right))}px`);
  }

  const api = {
    open() {
      if (isOpen()) return;
      sync();
      place();
      root.hidden = false;
      gear.setAttribute('aria-expanded', 'true');
      toggle.focus();
    },
    close(focus) {
      if (!isOpen()) return;
      root.hidden = true;
      gear.setAttribute('aria-expanded', 'false');
      if (focus) ([anchor, gear, more].find(seen))?.focus();
    },
    isOpen,
    sync,
  };

  gear.addEventListener('click', () => (isOpen() ? api.close(true) : api.open()));
  root.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopPropagation();   // the page's Escape order must not close more than the popover
    api.close(true);
  });
  root.addEventListener('focusout', (ev) => {
    const to = ev.relatedTarget;
    if (to && !root.contains(to) && to !== gear) api.close(false);
  });
  // a pointer outside picks what gets the focus next, so the gear does not take it back
  doc.addEventListener('pointerdown', (ev) => {
    if (isOpen() && !root.contains(ev.target) && !gear.contains(ev.target)) api.close(false);
  });
  win.addEventListener('resize', () => {
    if (isOpen()) place();
  });

  sync();
  return api;
}
