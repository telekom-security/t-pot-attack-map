// static/ui/dom.mjs — the one way the UI builds DOM: wire strings only ever become text nodes,
// attributes go through an allowlist, links and image sources through their own rules.
// No HTML parsing anywhere; styles that change come in as CSS custom properties.

import { familyColor } from '../families.mjs';
import { cap, flagSrc } from './format.mjs';

const NS = Object.freeze({ svg: 'http://www.w3.org/2000/svg' });

const ATTRS = new Set([
  'id', 'role', 'title', 'type', 'alt', 'tabindex', 'hidden', 'disabled', 'value', 'for', 'name',
  'placeholder', 'autocomplete', 'spellcheck', 'target', 'rel', 'width', 'height', 'viewBox', 'd',
  'href', 'src', 'datetime',
]);
const PREFIXED = /^(?:aria|data)-[a-z][a-z0-9-]*$/;
const FLAG = /^static\/flags\/(?:[A-Z]{2}|XX)\.svg$/;
const NO_FLAG = flagSrc(null);

// icons drawn as a filled shape, and the viewBox of the ones not on a 16 grid (mock.js ICONS)
const SOLID = new Set(['clock', 'pause', 'play', 'bolt', 'pin', 'hex', 'book']);
const VIEWBOX = Object.freeze({ chevron: 12, ext: 12, trend: 20, bolt: 20, pin: 20, hex: 20 });
const ICON_NAME = /^[a-z][a-z0-9-]*$/;

const safeHref = (v) => v === '/' || v.startsWith('#') || v.startsWith('/kibana/');

function allowed(name, value) {
  if (!ATTRS.has(name) && !PREFIXED.test(name)) return false;
  if (name === 'href') return safeHref(value);
  if (name === 'src') return FLAG.test(value);
  return true;
}

function append(el, child) {
  if (child === null || child === undefined || child === false || child === true) return;
  if (Array.isArray(child)) {
    for (const c of child) append(el, c);
    return;
  }
  if (typeof child === 'string' || typeof child === 'number') {
    el.appendChild(document.createTextNode(String(child)));
    return;
  }
  if (typeof child === 'object' && typeof child.nodeType === 'number') el.appendChild(child);
}

/** h('button', { className, text, attrs, on, ns: 'svg' }, ...children) -> Element */
export function h(tag, props = {}, ...children) {
  const p = props && typeof props === 'object' ? props : {};
  const ns = Object.hasOwn(NS, p.ns) ? NS[p.ns] : null;
  const el = ns ? document.createElementNS(ns, tag) : document.createElement(tag);
  if (typeof p.className === 'string' && p.className !== '') el.setAttribute('class', p.className);
  if (p.attrs && typeof p.attrs === 'object') {
    for (const [name, raw] of Object.entries(p.attrs)) {
      if (raw === null || raw === undefined || raw === false) continue;
      const value = raw === true ? '' : String(raw);
      if (allowed(name, value)) el.setAttribute(name, value);
    }
  }
  if (p.on && typeof p.on === 'object') {
    for (const [type, fn] of Object.entries(p.on)) if (typeof fn === 'function') el.addEventListener(type, fn);
  }
  if (p.text !== undefined && p.text !== null) el.textContent = String(p.text);
  append(el, children);
  return el;
}

/** <svg class="i [solid] cls" aria-hidden="true"><use href="#i-name"></use></svg> */
export function icon(name, className = '') {
  const id = typeof name === 'string' && ICON_NAME.test(name) ? name : 'hex';
  const size = VIEWBOX[id] ?? 16;
  const cls = ['i', SOLID.has(id) && 'solid', typeof className === 'string' && className.trim()].filter(Boolean).join(' ');
  return h('svg', { ns: 'svg', className: cls, attrs: { viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' } },
    h('use', { ns: 'svg', attrs: { href: `#i-${id}` } }));
}

export function flagImg(iso) {
  const img = h('img', { className: 'flag', attrs: { src: flagSrc(iso), alt: '', width: 20, height: 15 } });
  // a valid code without a file (CQ, IC, GeoIP's AP ...) shows the neutral flag
  img.addEventListener('error', () => {
    if (img.getAttribute('src') !== NO_FLAG) img.setAttribute('src', NO_FLAG);
  });
  return img;
}

const portOf = (v) => {
  const n = typeof v === 'string' && /^[0-9]{1,5}$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
};

/** The protocol pill "SSH 22" in its family's colour (--fam). */
export function protoPill(protocol, port, family) {
  const name = cap(protocol, 32).trim() || 'Other';
  const p = portOf(port);
  const pill = h('span', { className: 'proto' }, name, p === null ? null : [' ', h('span', { className: 'port', text: p })]);
  setVar(pill, '--fam', familyColor(family));
  return pill;
}

export function clear(node) {
  while (node?.firstChild) node.removeChild(node.firstChild);
}

/** el.style.setProperty for custom properties only: the CSP allows no inline styles. */
export function setVar(el, name, value) {
  if (el?.style && typeof name === 'string' && name.startsWith('--')) el.style.setProperty(name, String(value));
}
