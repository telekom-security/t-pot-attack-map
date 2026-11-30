// static/choropleth.mjs — country shading from the Pulse `countries` list
// (spec decision 9) and the T-Pot heat ramp. Pure functions, no DOM, so
// node --test can import it; map.js turns the results into paint properties.

export const CHOROPLETH_RAMP = [[0, '#010E15'], [0.25, '#1C000E'], [0.5, '#38001D'], [0.75, '#55002F'], [1, '#73003F']];
export const HEAT_COLOR = ['interpolate', ['linear'], ['heatmap-density'],
  0, 'rgba(95,55,80,0)', 0.1, 'rgba(95,55,80,0.12)', 0.35, 'rgba(128,73,102,0.48)',
  0.7, 'rgba(146,85,115,0.75)', 1, '#a26584'];
export const SELECTED_COLOR = '#E20074';

const ISO2 = /^[A-Z]{2}$/;
const countryKey = () => ['get', 'ISO_A2_EH'];

/** Pulse `countries` -> Map(iso -> t), t = sqrt(sum) / sqrt(max sum), in (0, 1].
 *  The list comes from the network, so every entry is validated. */
export function countryIntensities(countries) {
  const sums = new Map();
  if (!Array.isArray(countries)) return sums;
  for (const entry of countries) {
    if (entry === null || typeof entry !== 'object') continue;
    const { iso, count } = entry;
    if (typeof iso !== 'string' || !ISO2.test(iso) || iso === 'XX') continue;
    if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) continue;
    // a sum of finite counts can still overflow to Infinity
    sums.set(iso, Math.min(Number.MAX_VALUE, (sums.get(iso) ?? 0) + count));
  }
  let max = 0;
  for (const sum of sums.values()) max = Math.max(max, sum);
  const root = Math.sqrt(max);
  for (const [iso, sum] of sums) sums.set(iso, Math.sqrt(sum) / root);
  return sums;
}

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex2 = (n) => n.toString(16).padStart(2, '0');

/** Linear sRGB interpolation along CHOROPLETH_RAMP -> lower-case '#rrggbb'. */
export function rampColor(t) {
  const x = (typeof t !== 'number' || Number.isNaN(t)) ? 0 : Math.min(1, Math.max(0, t));
  let i = 1;
  while (i < CHOROPLETH_RAMP.length - 1 && x > CHOROPLETH_RAMP[i][0]) i++;
  const [t0, c0] = CHOROPLETH_RAMP[i - 1];
  const [t1, c1] = CHOROPLETH_RAMP[i];
  const f = (x - t0) / (t1 - t0);
  const a = channels(c0), b = channels(c1);
  return '#' + a.map((v, k) => hex2(Math.round(v + (b[k] - v) * f))).join('');
}

const NO_COUNTRY = rampColor(0);

export function fillColorExpression(intensities) {
  if (!intensities || intensities.size === 0) return null;
  const expr = ['match', countryKey()];
  for (const [iso, t] of intensities) expr.push(iso, rampColor(t));
  expr.push(NO_COUNTRY);
  return expr;
}

export function fillOpacityExpression(intensities) {
  if (!intensities || intensities.size === 0) return null;
  return ['match', countryKey(), [...intensities.keys()], 1, 0];
}
