// node --test — the WebSocket client: backoff, message parsing, reconnects, the silence watchdog
// and the reconnect when the page comes back. A fake WebSocket, manual timers and a fake document.
import test from 'node:test';
import assert from 'node:assert/strict';
import { backoffDelay, connect } from '../../../static/ui/socket.mjs';

function fakeTimers() {
  let now = 0, seq = 0;
  const pending = new Map();
  return {
    setTimeout(fn, ms) { const id = ++seq; pending.set(id, { at: now + ms, fn }); return id; },
    clearTimeout(id) { pending.delete(id); },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = [...pending.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        pending.delete(next[0]);
        now = next[1].at;
        next[1].fn();
      }
      now = end;
    },
    get count() { return pending.size; },
  };
}

function fakeDoc() {
  const listeners = new Set();
  return {
    visibilityState: 'visible',
    addEventListener(type, fn) { if (type === 'visibilitychange') listeners.add(fn); },
    removeEventListener(type, fn) { if (type === 'visibilitychange') listeners.delete(fn); },
    show() { this.visibilityState = 'visible'; for (const fn of [...listeners]) fn(); },
    hide() { this.visibilityState = 'hidden'; for (const fn of [...listeners]) fn(); },
    get listening() { return listeners.size; },
  };
}

function fakeSocketClass() {
  const sockets = [];
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.closed = false;
      sockets.push(this);
    }
    close() { this.closed = true; this.readyState = 3; }
    serverOpen() { this.readyState = 1; this.onopen?.({}); }
    serverMessage(data) { this.onmessage?.({ data }); }
    serverClose() { this.readyState = 3; this.onclose?.({ code: 1006 }); }
  }
  return { FakeWebSocket, sockets };
}

function setup(t, opts = {}) {
  const timers = fakeTimers();
  const doc = fakeDoc();
  const { FakeWebSocket, sockets } = fakeSocketClass();
  const states = [], messages = [];
  const warn = t.mock.method(console, 'warn', () => {});
  const conn = connect({
    url: 'ws://host/websocket', WebSocketImpl: FakeWebSocket, timers, doc,
    onMessage: (m) => messages.push(m), onState: (s) => states.push(s), ...opts,
  });
  return { timers, doc, sockets, states, messages, warn, conn };
}

test('backoffDelay doubles from 1 s and stops at 30 s', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(backoffDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
  assert.equal(backoffDelay(-1), 1000);
  assert.equal(backoffDelay(NaN), 1000);
  assert.equal(backoffDelay(1e9), 30000);
});

test('connects at once, reports the states and passes on JSON objects only', (t) => {
  const { sockets, states, messages, warn } = setup(t);
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, 'ws://host/websocket');
  assert.deepEqual(states, ['connecting']);
  sockets[0].serverOpen();
  assert.deepEqual(states, ['connecting', 'open']);
  sockets[0].serverMessage('{"type":"Pulse","range":"24h"}');
  sockets[0].serverMessage('not json');
  sockets[0].serverMessage('42');
  sockets[0].serverMessage('null');
  sockets[0].serverMessage('[1,2]');
  sockets[0].serverMessage('{"type":"Traffic"}');
  assert.deepEqual(messages, [{ type: 'Pulse', range: '24h' }, { type: 'Traffic' }]);
  assert.equal(warn.mock.callCount(), 1, 'one warning per connection, not one per bad message');
});

test('a handler that throws does not stop the next message', (t) => {
  const err = t.mock.method(console, 'error', () => {});
  const seen = [];
  const { sockets } = setup(t, { onMessage: (m) => { seen.push(m.n); if (m.n === 1) throw new Error('boom'); } });
  sockets[0].serverOpen();
  sockets[0].serverMessage('{"n":1}');
  sockets[0].serverMessage('{"n":2}');
  assert.deepEqual(seen, [1, 2]);
  assert.equal(err.mock.callCount(), 1);
});

test('a server close reconnects after 1 s, then 2 s; an open resets to 1 s', (t) => {
  const { timers, sockets, states } = setup(t);
  sockets[0].serverOpen();
  sockets[0].serverClose();
  assert.equal(states.at(-1), 'closed');
  timers.advance(999);
  assert.equal(sockets.length, 1);
  timers.advance(1);
  assert.equal(sockets.length, 2);
  assert.equal(states.at(-1), 'connecting');
  sockets[1].serverClose();
  timers.advance(1999);
  assert.equal(sockets.length, 2);
  timers.advance(1);
  assert.equal(sockets.length, 3);
  sockets[2].serverOpen();
  sockets[2].serverClose();
  timers.advance(1000);
  assert.equal(sockets.length, 4);
});

test('a constructor that throws is retried like a close', (t) => {
  const timers = fakeTimers();
  let tries = 0;
  t.mock.method(console, 'warn', () => {});
  function Broken() { tries += 1; throw new Error('blocked'); }
  const states = [];
  connect({ url: 'ws://x', WebSocketImpl: Broken, timers, doc: fakeDoc(), onState: (s) => states.push(s) });
  assert.equal(tries, 1);
  assert.equal(states.at(-1), 'closed');
  timers.advance(1000);
  assert.equal(tries, 2);
});

test('close() stops every reconnect and closes the socket', (t) => {
  const { timers, sockets, doc, conn } = setup(t);
  sockets[0].serverOpen();
  conn.close();
  assert.equal(sockets[0].closed, true);
  sockets[0].serverClose();
  timers.advance(120000);
  doc.show();
  assert.equal(sockets.length, 1);
  assert.equal(timers.count, 0);
  assert.equal(doc.listening, 0);
});

test('close() while waiting for a retry cancels it', (t) => {
  const { timers, sockets, conn } = setup(t);
  sockets[0].serverClose();
  conn.close();
  timers.advance(60000);
  assert.equal(sockets.length, 1);
});

test('60 s without a message closes the socket and reconnects', (t) => {
  const { timers, sockets, states } = setup(t);
  sockets[0].serverOpen();
  timers.advance(59999);
  sockets[0].serverMessage('{"type":"Pulse"}');
  timers.advance(59999);
  assert.equal(sockets[0].closed, false);
  timers.advance(1);
  assert.equal(sockets[0].closed, true);
  assert.equal(states.at(-1), 'closed');
  timers.advance(1000);
  assert.equal(sockets.length, 2);
});

test('the silence watchdog only runs while open', (t) => {
  const { timers, sockets } = setup(t);
  timers.advance(60000);
  assert.equal(sockets[0].closed, false, 'a socket still connecting is left to the browser');
  sockets[0].serverClose();
  timers.advance(1000);
  assert.equal(sockets.length, 2);
});

test('the page coming back while closed reconnects at once, with the backoff reset', (t) => {
  const { timers, sockets, doc } = setup(t);
  sockets[0].serverClose();
  timers.advance(1000);
  sockets[1].serverClose();
  doc.hide();
  assert.equal(sockets.length, 2);
  doc.show();
  assert.equal(sockets.length, 3);
  timers.advance(2000);
  assert.equal(sockets.length, 3, 'the pending retry was cancelled');
  sockets[2].serverClose();
  timers.advance(1000);
  assert.equal(sockets.length, 4, 'the attempt counter started again at 1 s');
});

test('the page coming back while open or connecting changes nothing', (t) => {
  const { sockets, doc } = setup(t);
  doc.show();
  assert.equal(sockets.length, 1);
  sockets[0].serverOpen();
  doc.show();
  assert.equal(sockets.length, 1);
});
