# Mockup sources

The HTML, CSS and JavaScript behind the Attack Map design mockups. The original
M0–M5 screens define the visual baseline; the current feedback round extends that
design rather than replacing it.
The state that shipped is described in [docs/STYLE_GUIDE.md](../../../../STYLE_GUIDE.md).

## Current review round

- [Live source density comparison](heat-review/index.html) compares the previous
  style (`Original`), first proposal (`Bright glow`) and approved `Source focus` on the same
  synthetic stream and camera. `Source focus` uses muted plum density behind a
  family-coloured dot with a thin dark outline, only in Heatmap and Mixed.
  The preview needs the **demo server** and the `heat-review/` directory
  mounted at `/review/` on the same origin. It changes paint properties only
  inside that preview; the source points are those received since opening.
- [M8 live core](m8-live-core.html) keeps the original map, statistics band,
  Top countries panel, Live attacks feed and Analysis entry point. Reputation is
  added to the existing feed; there is no separate event-tracker widget.
- Screenshots: [live map](../m8-live-core.png) and
  [expanded service-type legend](../m8-service-types.png), plus the
  [1280 px view](../m8-live-core-1280.png).
- [M9 analysis](m9-analysis.html) keeps the map and original Analysis drawer,
  then adds the requested dashboard views: activity timeline, top sources with
  reputation, attack distribution, protocol breakdown, honeypot performance and
  the hourly threat heatmap. These are actual visible analysis panels, not only
  items in a settings screen.
- Screenshots: [analysis overview](../m9-analysis.png) and
  [lower dashboard panels](../m9-analysis-lower.png), plus the
  [1280 px view](../m9-analysis-1280.png).
- The live map's Top lists switch between countries and sensors. The sensor view
  explicitly keeps every location visible and avoids zooming. The service-type
  legend is a single collapsible map control with shares for all 12 families.
- The Settings control opens an integrated widget editor on both views. It
  toggles map and analysis panels, supports folding, map-widget move/resize and
  analysis-panel reorder/resize, with an optional 24 px grid. Layout choices
  persist in local storage and are shared between the two mockup pages.
- Screenshot: [widget settings and edit mode](../m10-widget-settings.png).
- Screenshot: [analysis widget settings](../m11-analysis-widget-settings.png).
- All visible copy and family names in M8/M9 are in English. Their data and
  colors are illustrative proposals, not production mappings.

## Previous feedback round

M6/M7 are retained as design history but superseded by M8/M9. In particular,
their separate widget-editor page and changed map treatment are not the current
direction.

## Rebuilding the renderings

Large inputs and landing-page fonts are not committed. To open the pages locally,
provide these assets next to the files in `assets/`:

- `assets/world.js`: from this directory run
  `python3 gen_world.py ../../../../../static/data/countries.geojson > assets/world.js`
- `assets/fonts/`: the two T-Pot landing-page fonts from `static/fonts/`
- Country flags load directly from the repository's `/static/flags/` assets.

`assets/mock.css`, `assets/mock.js` and `assets/shell.js` are shared by the
original screens. `assets/feedback.css` contains only the feedback-round
extensions.
