// node --test — keyboard shortcuts and the order of Escape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keyAction, escapeStep } from '../../../static/ui/keys.mjs';

const el = (tagName, attrs = {}) => ({
  tagName: tagName.toUpperCase(),
  isContentEditable: attrs.contenteditable === 'true',
  getAttribute: (name) => (Object.hasOwn(attrs, name) ? attrs[name] : null),
});
const body = el('body');
const ev = (key, extra = {}) => ({
  key, target: body, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
  isComposing: false, repeat: false, ...extra,
});

test('each key maps to its action', () => {
  const map = { f: 'wall', ' ': 'pause', d: 'drawer', '/': 'search', g: 'globe', b: 'band', Escape: 'escape', Esc: 'escape' };
  for (const [key, action] of Object.entries(map)) assert.equal(keyAction(ev(key)), action, key);
  assert.equal(keyAction(ev('F', { shiftKey: true })), 'wall');
  assert.equal(keyAction(ev('/', { shiftKey: true })), 'search');
  for (const other of ['x', 'Enter', 'Tab', 'ArrowUp', '', undefined]) assert.equal(keyAction(ev(other)), null);
  assert.equal(keyAction(null), null);
  assert.equal(keyAction({}), null);
});

test('modifiers, composition and auto-repeat give null', () => {
  assert.equal(keyAction(ev('d', { ctrlKey: true })), null);
  assert.equal(keyAction(ev('f', { metaKey: true })), null);
  assert.equal(keyAction(ev('g', { altKey: true })), null);
  assert.equal(keyAction(ev('d', { isComposing: true })), null);
  assert.equal(keyAction(ev('Process', { keyCode: 229 })), null);
  assert.equal(keyAction(ev('f', { repeat: true })), null);
});

test('typing targets swallow the shortcuts but not Escape', () => {
  for (const target of [el('input'), el('textarea'), el('select'), el('div', { contenteditable: 'true' })]) {
    assert.equal(keyAction(ev('d', { target })), null, target.tagName);
    assert.equal(keyAction(ev(' ', { target })), null, target.tagName);
    assert.equal(keyAction(ev('Escape', { target })), 'escape', target.tagName);
  }
});

test('space on a control presses the control, not pause', () => {
  const controls = [el('button'), el('a'), ...['button', 'tab', 'menuitemradio', 'switch', 'option'].map((role) => el('div', { role }))];
  for (const target of controls) assert.equal(keyAction(ev(' ', { target })), null, target.getAttribute('role') ?? target.tagName);
  assert.equal(keyAction(ev(' ', { target: body })), 'pause');
  assert.equal(keyAction(ev(' ', { target: el('div', { role: 'region' }) })), 'pause');
  assert.equal(keyAction(ev('f', { target: el('button') })), 'wall');
});

test('escapeStep closes menu, settings, layout, popup, card, arrange, drawer, then wall mode', () => {
  const order = ['menu', 'settings', 'layout', 'popup', 'card', 'arrange', 'drawer', 'wall'];
  order.forEach((name, i) => {
    const ui = Object.fromEntries(order.map((k, j) => [k, j >= i]));
    assert.equal(escapeStep(ui), name);
  });
  assert.equal(escapeStep({ wall: true, menu: false }), 'wall');
  assert.equal(escapeStep({}), null);
  assert.equal(escapeStep(null), null);
});
