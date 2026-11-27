// static/ui/cache.mjs — the browser's event cache for the feed backlog on reload: IndexedDB
// TPotAttackCache with a LocalStorage and a memory fallback. The stores and their shapes are
// the old dashboard's (dashboard.js AttackCache), so caches written before the redesign are
// read, legacy record fields included. Nothing here throws to the caller.

import { familyOf } from '../families.mjs';
import { normalizeFilter } from '../live-filter.mjs';
import { cap } from './format.mjs';

export const CACHE_DB = 'TPotAttackCache', CACHE_STORE = 'attacks', CACHE_VERSION = 1;
export const CACHE_LS_KEY = 'tpot_attack_cache';
export const RETENTION_MS = 24 * 60 * 60 * 1000, MAX_EVENTS = 10000;

// IndexedDB trims once its approximate count runs 10 % over the cap (as the dashboard did)
const TRIM_AT = Math.floor(MAX_EVENTS * 1.1);
const OPEN_TIMEOUT_MS = 3000;

// Traffic field -> the record keys to read it from, in order (the dashboard's names last)
const FIELDS = [
  ['protocol', ['protocol']],
  ['iso_code', ['iso_code', 'country_code']],
  ['country', ['country']],
  ['continent_code', ['continent_code']],
  ['src_port', ['src_port']],
  ['src_lat', ['src_lat', 'source_lat']],
  ['src_long', ['src_long', 'source_lng', 'source_long']],
  ['dst_ip', ['dst_ip', 'destination_ip']],
  ['dst_port', ['dst_port', 'destination_port', 'port']],
  ['dst_lat', ['dst_lat', 'destination_lat']],
  ['dst_long', ['dst_long', 'destination_lng', 'destination_long']],
  ['dst_iso_code', ['dst_iso_code', 'destination_country_code']],
  ['dst_country_name', ['dst_country_name', 'destination_country']],
  ['ip_rep', ['ip_rep', 'reputation', 'ip_reputation']],
  ['honeypot', ['honeypot']],
  ['tpot_hostname', ['tpot_hostname']],
  ['event_time', ['event_time']],
  ['event_count', ['event_count']],
];
const NUMERIC = new Set(['src_lat', 'src_long', 'dst_lat', 'dst_long', 'event_count']);
const PRIMITIVE = new Set(['string', 'number', 'boolean']);

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

function pick(record, keys) {
  for (const key of keys) {
    const v = record[key];
    if (v !== undefined && v !== null) return v;
  }
  return null;
}

function sourceIp(record) {
  const src = pick(record, ['src_ip', 'source_ip', 'ip']);
  return typeof src === 'string' ? normalizeFilter({ src })?.src ?? null : null;
}

function fieldValue(v, numeric) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  return !numeric && typeof v === 'string' ? cap(v) : null;
}

/** Traffic -> the stored record: its primitive fields (never an `id`, the store's key) plus
 *  source_ip (indexed), timestamp (the receive time) and cached_at. */
export function toRecord(traffic, now) {
  const rec = {};
  if (traffic !== null && typeof traffic === 'object') {
    for (const [key, v] of Object.entries(traffic)) {
      if (key !== 'id' && (v === null || PRIMITIVE.has(typeof v))) rec[key] = v;
    }
  }
  rec.source_ip = rec.src_ip ?? null;
  rec.timestamp = now;
  rec.cached_at = now;
  return rec;
}

/** A stored record (new or the dashboard's) -> a Traffic-shaped message with its receive
 *  time as `timestamp`, or null without a valid source IP. */
export function toTraffic(record) {
  if (record === null || typeof record !== 'object') return null;
  const ip = sourceIp(record);
  if (ip === null) return null;
  const out = { type: 'Traffic', src_ip: ip };
  for (const [field, keys] of FIELDS) out[field] = fieldValue(pick(record, keys), NUMERIC.has(field));
  out.family = familyOf({ family: record.family, protocol: out.protocol });
  out.timestamp = finite(record.timestamp) ? record.timestamp : null;
  return out;
}

const fresh = (rec, cutoff) => finite(rec?.timestamp) && rec.timestamp > cutoff;

function kept(records, t) {
  const cutoff = t - RETENTION_MS;
  return records.filter((r) => fresh(r, cutoff)).slice(-MAX_EVENTS);
}

function newest(records, n, t) {
  const cutoff = t - RETENTION_MS;
  const out = [];
  for (let i = records.length - 1; i >= 0 && out.length < n; i--) {
    if (!fresh(records[i], cutoff)) continue;
    const traffic = toTraffic(records[i]);
    if (traffic) out.push(traffic);
  }
  return out;
}

function capped(records) {
  if (records.length > MAX_EVENTS) records.splice(0, records.length - MAX_EVENTS);
}

function memoryBackend(now, seed = []) {
  let records = seed.slice(-MAX_EVENTS);
  return {
    kind: 'memory',
    async add(rec) { records.push(rec); capped(records); },
    async recent(n) { return newest(records, n, now()); },
    async cleanup() { records = kept(records, now()); },
    async clear() { records = []; },
    async close() {},
    stop() {},
  };
}

function readLocal(storage) {
  const text = storage.getItem(CACHE_LS_KEY);
  if (text === null || text === undefined) return [];
  try {
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' && Array.isArray(parsed.events) ? parsed.events : [];
  } catch {
    return [];
  }
}

// A mirror of the stored events; writes are coalesced to one per flushMs, because each one
// serialises the whole list (up to MAX_EVENTS records).
function localBackend(storage, records, now, flushMs, failed) {
  let lastCleanup = now();
  let timer = null;
  let pending = null;
  let release = null;
  const write = () => storage.setItem(CACHE_LS_KEY, JSON.stringify({ events: records, lastCleanup, version: 1 }));

  function settle() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const done = release;
    pending = null;
    release = null;
    done?.();
  }
  function flush() {
    try {
      write();
    } catch (err) {
      failed(self, err, records.slice());
    }
    settle();
  }
  const self = {
    kind: 'localstorage',
    init: write,
    add(rec) {
      records.push(rec);
      capped(records);
      if (!pending) {
        pending = new Promise((resolve) => { release = resolve; });
        timer = setTimeout(flush, flushMs);
        timer.unref?.();
      }
      return pending;
    },
    async recent(n) { return newest(records, n, now()); },
    async cleanup() {
      records = kept(records, now());
      lastCleanup = now();
      flush();
    },
    async clear() {
      records = [];
      flush();
    },
    async close() { if (pending) flush(); },
    stop: settle,
  };
  return self;
}

function openDb(idb) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(v);
    };
    const timer = setTimeout(() => finish(reject, new Error('IndexedDB open timed out')), OPEN_TIMEOUT_MS);
    let request;
    try {
      request = idb.open(CACHE_DB, CACHE_VERSION);
    } catch (err) {
      finish(reject, err);
      return;
    }
    // exactly as dashboard.js creates it, so either version can open the other's database
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CACHE_STORE)) {
        const store = db.createObjectStore(CACHE_STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('timestamp', 'timestamp', { unique: false });
        store.createIndex('source_ip', 'source_ip', { unique: false });
        store.createIndex('honeypot', 'honeypot', { unique: false });
      }
    };
    request.onblocked = () => finish(reject, new Error('IndexedDB open blocked'));
    request.onerror = () => finish(reject, request.error);
    request.onsuccess = () => {
      if (settled) request.result.close();
      else finish(resolve, request.result);
    };
  });
}

function completion(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

async function idbBackend(idb, now) {
  const db = await openDb(idb);
  if (!db.objectStoreNames.contains(CACHE_STORE)) {
    db.close();
    throw new Error(`IndexedDB store ${CACHE_STORE} missing`);
  }
  db.onversionchange = () => db.close();
  const Range = globalThis.IDBKeyRange;
  let count = 0;
  let trimming = false;
  const store = (mode) => {
    const tx = db.transaction([CACHE_STORE], mode);
    return [tx, tx.objectStore(CACHE_STORE)];
  };

  // the oldest records go first: primary keys grow with each insert, legacy records included
  function trimIn(s) {
    const counted = s.count();
    counted.onsuccess = () => {
      let excess = counted.result - MAX_EVENTS;
      count = Math.min(counted.result, MAX_EVENTS);
      if (excess <= 0) return;
      const cursor = s.openCursor();
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (c && excess-- > 0) {
          c.delete();
          c.continue();
        }
      };
    };
  }

  return {
    kind: 'indexeddb',
    async add(rec) {
      const [tx, s] = store('readwrite');
      s.add(rec);
      await completion(tx);
      if (++count > TRIM_AT && !trimming) {
        trimming = true;
        try {
          const [trimTx, trimStore] = store('readwrite');
          trimIn(trimStore);
          await completion(trimTx);
        } finally {
          trimming = false;
        }
      }
    },
    async recent(n) {
      const out = [];
      const [tx, s] = store('readonly');
      const req = s.index('timestamp').openCursor(Range.lowerBound(now() - RETENTION_MS, true), 'prev');
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return;
        const traffic = toTraffic(c.value);
        if (traffic) out.push(traffic);
        if (out.length < n) c.continue();
      };
      await completion(tx);
      return out;
    },
    async cleanup() {
      const [tx, s] = store('readwrite');
      const old = s.index('timestamp').openCursor(Range.upperBound(now() - RETENTION_MS));
      old.onsuccess = () => {
        const c = old.result;
        if (c) {
          c.delete();
          c.continue();
        } else {
          trimIn(s);
        }
      };
      await completion(tx);
    },
    async clear() {
      const [tx, s] = store('readwrite');
      s.clear();
      await completion(tx);
      count = 0;
    },
    async close() { db.close(); },
    stop() {
      try { db.close(); } catch { /* already closed */ }
    },
  };
}

export async function openCache({ indexedDB, localStorage, now = Date.now, cleanupEveryMs = 300000, flushMs = 1000 } = {}) {
  let backend = null;
  let warned = false;

  // a backend that fails at run time hands over to memory, with what it still holds
  function failed(from, err, records) {
    if (backend !== from) {
      for (const rec of records) backend.add(rec);
      return;
    }
    if (!warned) {
      warned = true;
      console.warn('[ui/cache] storage failed; caching in memory from now on:', err);
    }
    from.stop();
    backend = memoryBackend(now, records);
  }

  async function guard(op, fallback) {
    const b = backend;
    try {
      return await op(b);
    } catch (err) {
      failed(b, err, []);
      return fallback;
    }
  }

  if (indexedDB) {
    let b = null;
    try {
      b = await idbBackend(indexedDB, now);
      await b.cleanup();
      backend = b;
    } catch (err) {
      b?.stop();
      console.warn('[ui/cache] IndexedDB unavailable, using localStorage:', err);
    }
  }
  let seed = [];
  if (!backend && localStorage) {
    try {
      seed = kept(readLocal(localStorage), now());
      const b = localBackend(localStorage, seed, now, flushMs, failed);
      b.init();
      backend = b;
    } catch (err) {
      console.warn('[ui/cache] localStorage unavailable, caching in memory:', err);
    }
  }
  if (!backend) backend = memoryBackend(now, seed);

  let interval = null;
  if (finite(cleanupEveryMs) && cleanupEveryMs > 0) {
    interval = setInterval(() => guard((b) => b.cleanup()), cleanupEveryMs);
    interval.unref?.();
  }

  return {
    get kind() { return backend.kind; },
    async add(traffic) {
      if (traffic === null || typeof traffic !== 'object' || sourceIp(traffic) === null) return;
      const rec = toRecord(traffic, now());
      const b = backend;
      try {
        await b.add(rec);
      } catch (err) {
        failed(b, err, [rec]);
      }
    },
    recent(n) {
      const limit = Number.isInteger(n) && n > 0 ? n : MAX_EVENTS;
      return guard((b) => b.recent(limit), []);
    },
    async clear() {
      await guard((b) => b.clear());
    },
    async close() {
      if (interval !== null) clearInterval(interval);
      interval = null;
      await guard((b) => b.close());
    },
  };
}
