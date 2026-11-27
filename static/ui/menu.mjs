// static/ui/menu.mjs — a header menu, ported from the landing page's menu.js: a button that opens a
// list of choices (menuitemradio) or of commands (menuitem). Click, Enter, Space or the arrows open it, the arrows, Home and End
// move, Enter picks; Escape, Tab or a pointer outside close it. One menu is open at a time.

const menus = [];
let listening = false;

function closeAll(except) {
  for (const m of menus) if (m !== except) m.close(false);
}

function listen() {
  if (listening || typeof document === 'undefined') return;
  listening = true;
  document.addEventListener('pointerdown', (ev) => {
    if (!ev.target?.closest?.('.menu')) closeAll(null);
  });
}

/** root: the .menu element; onPick(value) runs when a choice is taken. -> { open(), close(focus), set(value), isOpen() } */
export function createMenu(root, onPick = () => {}) {
  const button = root.querySelector('.menu-button');
  const items = [...root.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')];
  const radios = items.filter((it) => it.getAttribute('role') === 'menuitemradio');
  const label = button.querySelector('.menu-label');

  const isOpen = () => root.classList.contains('open');
  const focusItem = (i) => items[(i + items.length) % items.length]?.focus();
  const checked = () => Math.max(0, items.findIndex((it) => it.getAttribute('aria-checked') === 'true'));

  const api = {
    open() {
      closeAll(api);
      root.classList.add('open');
      button.setAttribute('aria-expanded', 'true');
      focusItem(checked());
    },
    close(focus) {
      if (!isOpen()) return;
      root.classList.remove('open');
      button.setAttribute('aria-expanded', 'false');
      if (focus) button.focus();
    },
    /** Shows a value as chosen, without calling onPick. */
    set(value) {
      for (const it of radios) {
        const on = it.getAttribute('data-value') === value;
        it.setAttribute('aria-checked', String(on));
        if (on && label) label.textContent = it.querySelector('.item-name')?.textContent ?? '';
      }
    },
    isOpen,
  };

  button.addEventListener('click', () => (isOpen() ? api.close(true) : api.open()));
  button.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      api.open();
    }
  });

  items.forEach((it, i) => {
    it.addEventListener('click', () => {
      const value = it.getAttribute('data-value');
      api.set(value);
      api.close(true);
      onPick(value);
    });
    it.addEventListener('keydown', (ev) => {
      const move = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[ev.key];
      if (move !== undefined) {
        ev.preventDefault();
        focusItem(move);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();   // the page's Escape order must not close more than the menu
        api.close(true);
      } else if (ev.key === 'Tab') {
        api.close(false);
      }
    });
  });

  menus.push(api);
  listen();
  return api;
}

export function anyMenuOpen() {
  return menus.some((m) => m.isOpen());
}

export function closeMenus() {
  closeAll(null);
}
