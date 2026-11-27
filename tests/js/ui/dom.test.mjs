// node --test — the DOM helpers: wire strings only ever become text, attributes go through an
// allowlist, links and image sources through their own rules. A small fake document stands in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { h, icon, flagImg, protoPill, clear, setVar } from '../../../static/ui/dom.mjs';

class FakeNode {
  constructor() { this.childNodes = []; this.parentNode = null; }
  get firstChild() { return this.childNodes[0] ?? null; }
  appendChild(child) {
    child.parentNode?.removeChild(child);
    this.childNodes.push(child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    this.childNodes = this.childNodes.filter((c) => c !== child);
    child.parentNode = null;
    return child;
  }
}

class FakeText extends FakeNode {
  constructor(data) { super(); this.nodeType = 3; this.data = data; }
  get textContent() { return this.data; }
}

class FakeElement extends FakeNode {
  constructor(tag, ns = null) {
    super();
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.namespaceURI = ns;
    this.attributes = new Map();
    this.listeners = [];
    this.vars = new Map();
    this.style = { setProperty: (name, value) => this.vars.set(name, value) };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  addEventListener(type, fn) { this.listeners.push([type, fn]); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(text) {
    this.childNodes = [];
    if (text !== '') this.appendChild(new FakeText(String(text)));
  }
}

globalThis.document = {
  createElement: (tag) => new FakeElement(tag, 'http://www.w3.org/1999/xhtml'),
  createElementNS: (ns, tag) => new FakeElement(tag, ns),
  createTextNode: (data) => new FakeText(String(data)),
};

const SVG = 'http://www.w3.org/2000/svg';

test('a string child becomes a text node, markup included', () => {
  const el = h('p', {}, '<b>x</b>', 42);
  assert.equal(el.childNodes.length, 2);
  assert.ok(el.childNodes.every((c) => c.nodeType === 3));
  assert.equal(el.textContent, '<b>x</b>42');
});

test('text sets the text content; className becomes the class attribute', () => {
  const el = h('span', { className: 'num mist', text: '<i>1</i>' });
  assert.equal(el.getAttribute('class'), 'num mist');
  assert.equal(el.childNodes.length, 1);
  assert.equal(el.childNodes[0].nodeType, 3);
  assert.equal(el.textContent, '<i>1</i>');
});

test('children: null and false are skipped, arrays are flattened, nodes are kept', () => {
  const inner = h('i');
  const el = h('div', {}, null, false, undefined, ['a', ['b', inner]], 'c');
  assert.equal(el.childNodes.length, 4);
  assert.equal(el.childNodes[2], inner);
  assert.equal(el.textContent, 'abc');
});

test('attributes outside the allowlist are dropped', () => {
  const el = h('div', {
    attrs: {
      id: 'x', role: 'menu', 'aria-label': 'Range', 'data-value': '1h', title: 't', tabindex: -1,
      onclick: 'alert(1)', style: 'color:red', srcdoc: '<p>', class: 'evil', 'xlink:href': '#a',
      'aria-': 'bad', 'data-': 'bad',
    },
  });
  for (const name of ['id', 'role', 'aria-label', 'data-value', 'title', 'tabindex']) assert.ok(el.hasAttribute(name), name);
  for (const name of ['onclick', 'style', 'srcdoc', 'class', 'xlink:href', 'aria-', 'data-']) assert.ok(!el.hasAttribute(name), name);
  assert.equal(el.getAttribute('tabindex'), '-1');
});

test('boolean attributes: true sets an empty value, false and null leave them out', () => {
  const el = h('button', { attrs: { hidden: true, disabled: false, title: null } });
  assert.equal(el.getAttribute('hidden'), '');
  assert.ok(!el.hasAttribute('disabled'));
  assert.ok(!el.hasAttribute('title'));
});

test('href: only fragments, "/" and /kibana/ links are kept', () => {
  for (const bad of ['javascript:alert(1)', '//evil', 'https://evil.example/', '/static/x', 'data:text/html,x', ' #top']) {
    assert.ok(!h('a', { attrs: { href: bad } }).hasAttribute('href'), bad);
  }
  for (const good of ['/kibana/app/discover#/?_g=()', '#top', '/']) {
    assert.equal(h('a', { attrs: { href: good } }).getAttribute('href'), good);
  }
});

test('src: only a flagSrc() result is kept', () => {
  for (const bad of ['https://evil.example/x.svg', 'static/flags/../x.svg', 'static/flags/de.svg', 'javascript:1', 'static/images/x.png']) {
    assert.ok(!h('img', { attrs: { src: bad } }).hasAttribute('src'), bad);
  }
  assert.equal(h('img', { attrs: { src: 'static/flags/DE.svg' } }).getAttribute('src'), 'static/flags/DE.svg');
  assert.equal(h('img', { attrs: { src: 'static/flags/XX.svg' } }).getAttribute('src'), 'static/flags/XX.svg');
});

test('on handlers are added with addEventListener; non-functions are ignored', () => {
  const click = () => {};
  const el = h('button', { on: { click, keydown: 'alert(1)' } });
  assert.deepEqual(el.listeners, [['click', click]]);
  assert.ok(!el.hasAttribute('onclick'));
});

test('ns "svg" creates SVG elements with case-sensitive attributes', () => {
  const el = h('svg', { ns: 'svg', attrs: { viewBox: '0 0 10 10' } }, h('path', { ns: 'svg', attrs: { d: 'M0 0L1 1' } }));
  assert.equal(el.namespaceURI, SVG);
  assert.equal(el.getAttribute('viewBox'), '0 0 10 10');
  assert.equal(el.childNodes[0].namespaceURI, SVG);
  assert.equal(el.childNodes[0].getAttribute('d'), 'M0 0L1 1');
});

test('icon: an SVG that uses the sprite symbol, solid icons get the solid class', () => {
  const plus = icon('plus', 'big');
  assert.equal(plus.namespaceURI, SVG);
  assert.equal(plus.getAttribute('class'), 'i big');
  assert.equal(plus.getAttribute('aria-hidden'), 'true');
  assert.equal(plus.getAttribute('viewBox'), '0 0 16 16');
  const use = plus.childNodes[0];
  assert.equal(use.tagName, 'USE');
  assert.equal(use.namespaceURI, SVG);
  assert.equal(use.getAttribute('href'), '#i-plus');
  assert.equal(icon('pause').getAttribute('class'), 'i solid');
  assert.equal(icon('bolt').getAttribute('viewBox'), '0 0 20 20');
  assert.equal(icon('chevron').getAttribute('viewBox'), '0 0 12 12');
});

test('flagImg: the flag class, a fixed size, an empty alt, and XX for anything not ISO 2', () => {
  const img = flagImg('DE');
  assert.equal(img.tagName, 'IMG');
  assert.equal(img.getAttribute('class'), 'flag');
  assert.equal(img.getAttribute('src'), 'static/flags/DE.svg');
  assert.equal(img.getAttribute('alt'), '');
  assert.equal(img.getAttribute('width'), '20');
  assert.equal(img.getAttribute('height'), '15');
  assert.equal(flagImg('../x').getAttribute('src'), 'static/flags/XX.svg');
  assert.equal(flagImg(null).getAttribute('src'), 'static/flags/XX.svg');
});

test('a flag file that fails to load falls back to XX, and XX failing does not loop', () => {
  const img = flagImg('CQ');
  const onError = img.listeners.filter(([type]) => type === 'error').map(([, fn]) => fn);
  assert.equal(onError.length, 1);
  onError[0]();
  assert.equal(img.getAttribute('src'), 'static/flags/XX.svg');
  let sets = 0;
  img.setAttribute = () => { sets += 1; };
  onError[0]();
  assert.equal(sets, 0);
});

test('clear removes every child; setVar sets custom properties only', () => {
  const el = h('ul', {}, h('li'), h('li'), 'x');
  clear(el);
  assert.equal(el.childNodes.length, 0);
  setVar(el, '--x', 0.25);
  setVar(el, 'color', 'red');
  assert.deepEqual([...el.vars], [['--x', '0.25']]);
});

test('protoPill: the protocol as text, a valid port, the family colour as --fam', () => {
  const pill = protoPill('<b>SSH</b>', '22', 'shell');
  assert.equal(pill.getAttribute('class'), 'proto');
  assert.equal(pill.textContent, '<b>SSH</b> 22');
  assert.equal(pill.vars.get('--fam'), '#E20074');
  for (const bad of [0, 70000, '22x', null, NaN]) assert.equal(protoPill('SSH', bad, 'shell').textContent, 'SSH');
  const other = protoPill('', 5, '__proto__');
  assert.equal(other.textContent, 'Other 5');
  assert.equal(other.vars.get('--fam'), '#7A7A85');
});
