// static/live-filter.mjs — the live filter (families, country, source, port,
// honeypot, sensor). Filter input comes from the UI and the URL, so every key
// is validated; events come from the network, so matching never trusts types.
// Pure functions, no DOM, so node --test can import it.

import { FAMILY_IDS, familyOf } from './families.mjs';

const COUNTRY = /^[A-Za-z]{2}$/;
const SOURCE = /^[0-9A-Fa-f:.]{2,45}$/;
const DIGITS = /^[0-9]+$/;
// C0, DEL and C1 control characters
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;

function validPort(value) {
  const n = typeof value === 'number' ? value
    : (typeof value === 'string' && DIGITS.test(value)) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

function validName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name.length >= 1 && name.length <= 64 && !CONTROL.test(name) ? name : null;
}

/** Untrusted filter input -> frozen Filter | null. Each key survives only with
 *  a valid value; unknown keys are ignored; nothing left gives null. */
export function normalizeFilter(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  const out = {};
  if (Array.isArray(raw.families)) {
    const wanted = raw.families;
    out.families = Object.freeze(FAMILY_IDS.filter((id) => wanted.includes(id)));
  }
  if (typeof raw.country === 'string' && COUNTRY.test(raw.country)) out.country = raw.country.toUpperCase();
  if (typeof raw.src === 'string' && SOURCE.test(raw.src)) out.src = raw.src.toLowerCase();
  const port = validPort(raw.port);
  if (port !== null) out.port = port;
  for (const key of ['honeypot', 'sensor']) {
    const name = validName(raw[key]);
    if (name !== null) out[key] = name;
  }
  return Object.keys(out).length ? Object.freeze(out) : null;
}

const sameText = (value, wanted) => typeof value === 'string' && value.toLowerCase() === wanted.toLowerCase();

/** AND over the keys present; a null filter matches everything. */
export function matches(event, filter) {
  if (filter == null) return true;
  const e = event ?? {};
  if (filter.families && !filter.families.includes(familyOf(e))) return false;
  if (filter.country !== undefined && !(typeof e.iso_code === 'string' && e.iso_code.toUpperCase() === filter.country)) return false;
  if (filter.src !== undefined && !(typeof e.src_ip === 'string' && e.src_ip.toLowerCase() === filter.src)) return false;
  if (filter.port !== undefined && validPort(e.dst_port) !== filter.port) return false;
  if (filter.honeypot !== undefined && !sameText(e.honeypot, filter.honeypot)) return false;
  if (filter.sensor !== undefined && !sameText(e.tpot_hostname, filter.sensor)) return false;
  return true;
}
