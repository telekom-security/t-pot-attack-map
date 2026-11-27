// static/ui/socket.mjs — the WebSocket to the map server: JSON objects in, connection states out,
// reconnects with backoff, a silence watchdog, and an immediate retry when the page comes back.

const BASE_MS = 1000;
const MAX_MS = 30000;

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 1 s, 2 s, 4 s … at most 30 s. */
export function backoffDelay(attempt) {
  const a = Number.isFinite(attempt) && attempt > 0 ? Math.min(Math.floor(attempt), 30) : 0;
  return Math.min(BASE_MS * 2 ** a, MAX_MS);
}

/** -> { close() }. onState('connecting' | 'open' | 'closed'); onMessage(object). */
export function connect({
  url, onMessage = () => {}, onState = () => {}, WebSocketImpl = globalThis.WebSocket,
  timers = globalThis, doc = globalThis.document, silenceMs = 60000,
} = {}) {
  let ws = null;
  let open = false;
  let attempt = 0;
  let retry = null;
  let silence = null;
  let stopped = false;
  let warned = false;

  const report = (state) => {
    try { onState(state); } catch (err) { console.error('[ui/socket] onState failed:', err); }
  };

  function disarm() {
    if (silence !== null) timers.clearTimeout(silence);
    silence = null;
  }

  // a Pulse comes every 4-15 s while someone watches, so a minute of nothing means trouble
  function arm() {
    disarm();
    silence = timers.setTimeout(() => {
      silence = null;
      if (!open) return;
      console.warn(`[ui/socket] no message for ${silenceMs / 1000} s, reconnecting`);
      drop();
      schedule();
    }, silenceMs);
  }

  function schedule() {
    if (stopped || retry !== null) return;
    retry = timers.setTimeout(() => { retry = null; start(); }, backoffDelay(attempt++));
  }

  /** Forgets the current socket without letting its events back in. */
  function drop() {
    const socket = ws;
    ws = null;
    open = false;
    disarm();
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      try { socket.close(); } catch { /* already closed */ }
      report('closed');
    }
  }

  function deliver(data) {
    let msg = null;
    try { msg = typeof data === 'string' ? JSON.parse(data) : null; } catch { msg = null; }
    if (!plain(msg)) {
      if (!warned) console.warn('[ui/socket] dropped a message that is not a JSON object');
      warned = true;
      return;
    }
    try { onMessage(msg); } catch (err) { console.error('[ui/socket] onMessage failed:', err); }
  }

  function start() {
    if (stopped) return;
    report('connecting');
    let socket;
    try {
      socket = new WebSocketImpl(url);
    } catch (err) {
      console.warn('[ui/socket] cannot open the socket:', err);
      report('closed');
      schedule();
      return;
    }
    ws = socket;
    warned = false;
    socket.onopen = () => {
      if (ws !== socket) return;
      open = true;
      attempt = 0;
      arm();
      report('open');
    };
    socket.onmessage = (ev) => {
      if (ws !== socket) return;
      if (open) arm();
      deliver(ev?.data);
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      ws = null;
      open = false;
      disarm();
      report('closed');
      schedule();
    };
    socket.onerror = () => { /* a close event follows */ };
  }

  function onVisibility() {
    if (stopped || doc?.visibilityState !== 'visible' || ws !== null) return;
    if (retry !== null) timers.clearTimeout(retry);
    retry = null;
    attempt = 0;
    start();
  }

  doc?.addEventListener?.('visibilitychange', onVisibility);
  start();

  return {
    close() {
      if (stopped) return;
      stopped = true;
      if (retry !== null) timers.clearTimeout(retry);
      retry = null;
      doc?.removeEventListener?.('visibilitychange', onVisibility);
      const socket = ws;
      ws = null;
      open = false;
      disarm();
      if (socket) {
        socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
        try { socket.close(); } catch { /* already closed */ }
      }
    },
  };
}
