// static/ui/chips.mjs — the family chips (legend and filter in one, bottom right) and the filter
// pill in the header, whose panel reads "Showing only [Remote shell ✕] [Show all]". Filters
// change only the live layer: arcs, dots, the feed and its rate (spec 6.5).

import { FAMILIES, FAMILY_IDS, familyLabel } from '../families.mjs';
import { filterOf } from './state.mjs';
import { familyShares } from './pulse-view.mjs';
import { cap } from './format.mjs';
import { h, icon, flagImg, clear, setVar } from './dom.mjs';
import { closeMenus } from './menu.mjs';

export const FILTER_KEYS = Object.freeze(['families', 'country', 'src', 'port', 'honeypot', 'sensor']);
export const NO_FILTER = Object.freeze(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])));

const ONLY_MAX = 3;
const CHIP_TITLE = 'Click to show or hide · Alt-click or double-click to show only this one';
const FAMILY_ORDER = new Map(FAMILY_IDS.map((id, index) => [id, index]));

/** Most attacks first. The legend lays the chips out from the bottom right, leftwards and then
 *  row by row upwards, so the bottom row is always full and the remainder sits on top; the drawer
 *  and the phone sheet read them left to right. Ties and the order before the first Pulse: the
 *  families listed first come first. */
export function descendingFamilyShares(pulse) {
  return familyShares(pulse).sort((a, b) => b.count - a.count || FAMILY_ORDER.get(a.id) - FAMILY_ORDER.get(b.id));
}

/** The families after a chip click (only: Alt-click or double click). All on again -> null. */
export function nextFamilies(current, id, only = false) {
  const on = Array.isArray(current) ? FAMILY_IDS.filter((f) => current.includes(f)) : [...FAMILY_IDS];
  const result = () => (on.length === FAMILY_IDS.length ? null : on);
  if (!FAMILY_IDS.includes(id)) return result();
  if (only) return on.length === 1 && on[0] === id ? null : [id];
  const next = on.includes(id) ? on.filter((f) => f !== id) : FAMILY_IDS.filter((f) => f === id || on.includes(f));
  return next.length === FAMILY_IDS.length ? null : next;
}

function familiesLabel(on) {
  if (on.length === 0) return 'No families';
  if (on.length <= ONLY_MAX) return on.map(familyLabel).join(', ');
  return `All but ${FAMILY_IDS.filter((f) => !on.includes(f)).map(familyLabel).join(', ')}`;
}

const named = (fn, value) => {
  const text = typeof fn === 'function' ? cap(fn(value) ?? '', 64).trim() : '';
  return text === '' ? null : text;
};

/** The active filters of a state -> [{ key, label, families?, iso? }], validated, in a fixed order.
 *  names = { country(iso) -> name | null, protocol(port) -> name | null } */
export function filterTokens(state, names = {}) {
  const f = filterOf(state);
  if (!f) return [];
  const out = [];
  if (f.families) out.push({ key: 'families', label: familiesLabel(f.families), families: f.families });
  if (f.country !== undefined) out.push({ key: 'country', label: named(names.country, f.country) ?? f.country, iso: f.country });
  if (f.src !== undefined) out.push({ key: 'src', label: f.src });
  if (f.port !== undefined) {
    const protocol = named(names.protocol, f.port);
    out.push({ key: 'port', label: protocol ? `Port ${f.port} · ${protocol}` : `Port ${f.port}` });
  }
  if (f.honeypot !== undefined) out.push({ key: 'honeypot', label: `Honeypot ${f.honeypot}` });
  if (f.sensor !== undefined) out.push({ key: 'sensor', label: `Sensor ${f.sensor}` });
  return out;
}

/** root: #chips. -> { render(pulse) } — the shares of the selected range's Pulse. */
export function mountChips(root, { store }) {
  const chips = new Map();
  const byId = new Map(FAMILIES.map((f) => [f.id, f]));
  for (const { id } of descendingFamilyShares(null)) {
    const f = byId.get(id);
    const pct = h('span', { className: 'pct', text: '\u2013' });
    const chip = h('button', {
      className: 'chip',
      attrs: { type: 'button', 'data-family': f.id, 'aria-pressed': 'true', title: CHIP_TITLE },
      on: {
        click(ev) {
          const only = ev.altKey || ev.detail === 2;
          store.set({ families: nextFamilies(store.get().families, f.id, only) });
        },
      },
    }, h('span', { className: 'chip-label', text: f.label }), ' ', pct);
    setVar(chip, '--fam', f.color);
    chips.set(f.id, { chip, pct });
    root.appendChild(chip);
  }

  function sync(families) {
    const solo = Array.isArray(families) && families.length === 1 ? families[0] : null;
    for (const [id, { chip }] of chips) {
      chip.setAttribute('aria-pressed', String(!Array.isArray(families) || families.includes(id)));
      chip.classList.toggle('solo', id === solo);
    }
  }

  store.subscribe((state, keys) => { if (keys.includes('families')) sync(state.families); });
  sync(store.get().families);

  return {
    render(pulse) {
      for (const row of descendingFamilyShares(pulse)) {
        const chip = chips.get(row.id);
        chip.pct.textContent = row.shareText;
        root.appendChild(chip.chip);
      }
    },
  };
}

/** root: #filter-bar, the panel; menu: #filter-menu, the header item around the pill (button)
 *  and the panel, shown while a filter is on. -> { render() -> the tokens shown, isOpen(), close(focus) } */
export function mountFilterBar(root, { store, names = {}, menu, button, doc = document }) {
  const list = h('span', { className: 'tokens' });
  const count = button.querySelector('.filter-count');
  const showAll = h('button', {
    className: 'mini-button', text: 'Show all', attrs: { type: 'button', title: 'Clear every filter' },
    on: { click: () => store.set({ ...NO_FILTER }) },
  });
  clear(root);
  root.append(h('span', { className: 'lbl', text: 'Showing only' }), list, showAll);

  const isOpen = () => !root.hidden;

  function setOpen(on) {
    // one header popover at a time
    if (on) closeMenus();
    root.hidden = !on;
    menu.classList.toggle('open', on);
    button.setAttribute('aria-expanded', String(on));
  }

  function close(focus = false) {
    if (!isOpen()) return;
    const inside = root.contains(doc.activeElement);
    setOpen(false);
    if (focus || inside) button.focus();
  }

  button.addEventListener('click', () => (isOpen() ? close(false) : setOpen(true)));
  menu.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !isOpen()) return;
    ev.stopPropagation();
    close(true);
  });
  doc.addEventListener('pointerdown', (ev) => {
    if (isOpen() && !menu.contains(ev.target)) close(false);
  });
  menu.addEventListener('focusout', (ev) => {
    if (isOpen() && ev.relatedTarget && !menu.contains(ev.relatedTarget)) close(false);
  });

  function token(t) {
    const lead = [];
    if (t.families) {
      for (const id of t.families) {
        const sw = h('span', { className: 'sw', attrs: { 'aria-hidden': 'true' } });
        setVar(sw, '--fam', FAMILIES.find((f) => f.id === id).color);
        lead.push(sw);
      }
    }
    if (t.iso) lead.push(flagImg(t.iso));
    return h('button', {
      className: 'token',
      attrs: { type: 'button', 'data-key': t.key, title: `Remove the filter "${t.label}"` },
      on: {
        click() {
          store.set({ [t.key]: null });
          if (!menu.hidden && isOpen()) showAll.focus();
        },
      },
    }, lead, h('span', { text: t.label }), icon('close'));
  }

  function render() {
    const tokens = filterTokens(store.get(), names);
    clear(list);
    for (const t of tokens) list.appendChild(token(t));
    const labels = tokens.map((t) => t.label).join(' \u00B7 ');
    count.textContent = String(tokens.length);
    button.title = `Showing only: ${labels}`;
    button.setAttribute('aria-label', `Filters on: ${labels}`);
    // focus in a pill that hides would be lost, and would keep Space from pausing
    if (tokens.length === 0) {
      if (menu.contains(doc.activeElement)) doc.activeElement.blur();
      setOpen(false);
    }
    menu.hidden = tokens.length === 0;
    return tokens;
  }

  render();
  return { render, isOpen, close };
}
