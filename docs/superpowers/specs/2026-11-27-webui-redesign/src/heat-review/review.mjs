// Compare the native layer in place so the source, camera, dots and arcs are shared.
const proposed = {
  'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
    0, 'rgba(170,0,85,0)', 0.06, 'rgba(194,0,97,0.42)', 0.22, '#cc146c',
    0.5, '#e94091', 0.8, '#f4a8cc', 1, '#fff1f8'],
  'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 24, 4, 36, 7, 54],
  'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 1.6, 4, 2, 7, 2.4],
};
const originalHeat = {
  'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
    0, 'rgba(103,0,58,0)', 0.3, 'rgba(103,0,58,0.6)', 0.6, '#E20074', 0.85, '#E89BC2', 1, '#ECEFF9'],
  'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 4, 16, 7, 40],
  'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 4, 0.9, 7, 1.6],
};
const frame = document.querySelector('#preview');
const summary = document.querySelector('#summary');
const started = performance.now();
let activeMap, baseline, previous;

function refresh() {
  const w = frame.contentWindow;
  const m = w.map;
  if (!m?.getLayer('attack-heat') || !m.getLayer('attackers-layer')) {
    summary.value = performance.now() - started < 15000 ? 'Loading the demo map…' : 'Map not ready. Check WebGL and the local basemap.';
    return;
  }
  if (activeMap !== m) {
    activeMap = m;
    baseline = Object.fromEntries(Object.keys(proposed).map(k => [k, m.getPaintProperty('attack-heat', k)]));
    previous = null;
    m.on('style.load', () => { previous = null; });
  }
  const { mode, heatPoints } = w.__choropleth.debug();
  const treatment = document.querySelector('[name=treatment]:checked').value;
  const key = `${mode}/${treatment}`;
  if (key !== previous) {
    // Let the production control restore its own per-mode opacity first.
    w.__choropleth.setMode(mode);
    const heat = { original: originalHeat, proposal: proposed, focus: baseline }[treatment];
    for (const [k, value] of Object.entries(heat)) {
      m.setPaintProperty('attack-heat', k, value);
    }
    const densityOn = mode === 'mixed' || mode === 'heatmap';
    if (treatment !== 'focus' && densityOn) {
      m.setPaintProperty('attackers-layer', 'circle-stroke-color', ['get', 'color']);
      m.setPaintProperty('attackers-layer', 'circle-stroke-width', 3);
      m.setPaintProperty('attackers-layer', 'circle-stroke-opacity', 0.3);
      const bright = treatment === 'proposal';
      m.setPaintProperty('attack-heat', 'heatmap-opacity', mode === 'heatmap' ? (bright ? 0.9 : 0.75) :
        (bright ? ['interpolate', ['linear'], ['zoom'], 0, 0.48, 3.5, 0.6, 4.5, 0.9] :
          ['interpolate', ['linear'], ['zoom'], 3.5, 0, 4.5, 0.75]));
    }
    previous = key;
  }
  const text = `${heatPoints} source locations since opening · synthetic live events`;
  if (summary.value !== text) summary.value = text;
}
document.querySelector('fieldset').addEventListener('change', refresh);
window.setInterval(refresh, 300);
