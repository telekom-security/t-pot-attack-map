# T-Pot Attack Map - AI Coding Instructions

## Project Overview
Real-time cyber attack visualization tool for the [T-Pot honeypot system](https://github.com/telekom-security/tpotce). Python backend processes honeypot events from Elasticsearch and streams to a MapLibre GL JS frontend via WebSocket.

## Architecture & Data Flow
**Producer-Consumer model decoupled by Redis Pub/Sub:**

1. **Data Source**: Elasticsearch with `logstash-*` indices (T-Pot honeypot events)
2. **Producer** ([DataServer.py](../DataServer.py)):
   - Polls Elasticsearch every 0.5s, sorted and paged (`EVENT_PAGE_SIZE` = 100, at most `MAX_EVENT_PAGES_PER_POLL` pages per tick)
   - Queries stats every 10s (1m/1h/24h aggregations)
   - Maps ports → protocols via `port_to_type()` from [tpot_catalog.py](../tpot_catalog.py)
   - Runs one Pulse loop per range (`24h`, `1h`, `1m`) as daemon threads (`start_pulse()`, logic in [pulse.py](../pulse.py)), only while the Redis key `attack-map:viewers` exists
   - Publishes JSON to Redis channel `attack-map-production`
   - **Synchronous** (`redis.StrictRedis`, blocking operations)
3. **Consumer & Web Server** ([AttackMapServer.py](../AttackMapServer.py)):
   - aiohttp server on `127.0.0.1:64299` by default (`--host`, `--port`; the container passes `--host 0.0.0.0`)
   - Subscribes to Redis channel, forwards to WebSocket clients
   - Keeps the newest Pulse per range and replays it to new clients (`remember_pulse`, `fresh_pulses`)
   - Keeps `attack-map:viewers` alive while clients are connected (`ViewerBeacon`)
   - `--demo`: synthetic events, Stats and Pulses from [demo_events.py](../demo_events.py) and [demo_pulse.py](../demo_pulse.py), no Redis or Elasticsearch
   - Serves static files from `static/` directory
   - **Fully async** (`redis.asyncio`, aiohttp, asyncio)
4. **Frontend** ([static/index.html](../static/index.html), [app.css](../static/app.css), [app.mjs](../static/app.mjs), [static/ui/](../static/ui/), [map.js](../static/map.js)):
   - [app.mjs](../static/app.mjs) wires the UI: header, band, Top panel, live feed, service-type legend, country/source cards, attacker and sensor popups, analysis drawer, widget layout, wall mode, phone bottom sheet, settings popover; one module per part in `static/ui/`
   - WebSocket client ([ui/socket.mjs](../static/ui/socket.mjs)) connects to `/websocket`; the band, Top lists, cards, drawer and analysis widgets show only Pulse numbers ([ui/pulse-view.mjs](../static/ui/pulse-view.mjs)), `Traffic` feeds the map, the feed and the rate
   - UI state in [ui/state.mjs](../static/ui/state.mjs) (`createStore`, URL keys); stored settings in [ui/settings.mjs](../static/ui/settings.mjs) (LocalStorage `attack-map-settings`, one-time migration of the old dashboard keys); widget layout separately in `attack-map-widget-layout` (see "Widget Layout")
   - MapLibre GL JS map on a local PMTiles basemap (`static/styles/dark.json` with a honeycomb sea, the only style)
   - Canvas renderer ([attack-renderer.mjs](../static/attack-renderer.mjs)) for the animated arcs; MapLibre layers for dots, country shading and the source-focus heatmap; DOM markers for the sensor hives
   - `window.AttackMapCore` (in map.js) is the map's API for the UI; see the README "Map stack" section
   - Feed backlog cache in [ui/cache.mjs](../static/ui/cache.mjs): IndexedDB `TPotAttackCache` with LocalStorage and memory fallback (24h retention, 10,000 events)

## Critical Developer Patterns

### Connection Settings
Defaults are the production values inside T-Pot Docker; local development overrides them on the command line:
- `AttackMapServer.py --redis-url redis://127.0.0.1:6379` (default `redis://map_redis:6379`)
- `DataServer.py --redis-host 127.0.0.1 --es-url http://127.0.0.1:64298` (defaults `map_redis`, `http://elasticsearch:9200`)

**Rule**: Keep the production values as the defaults (`DEFAULT_*` constants); never hardcode local values.

### Data: tpot_catalog.py
[tpot_catalog.py](../tpot_catalog.py) (stdlib only) is the single source for the data server, the Pulse and the demo:
- `HONEYPOT_TYPES`: the honeypot type list of the T-Pot landing page
- `PORT_MAP` and `port_to_type()`: port → protocol
- `FAMILIES`, `_FAMILY_PROTOCOLS` (protocols grouped by family), the derived `FAMILY_BY_PROTOCOL` and `family_of()`: protocol → one of twelve families (`shell`, `web`, `files`, `desktop`, `data`, `ics`, `mail`, `network`, `vpn`, `voice`, `cloud`, `other`); each protocol belongs to exactly one family

The legacy protocol-to-colour table `service_rgb` stays in [DataServer.py](../DataServer.py) (the `color` field of Traffic, kept for older clients). The UI and the map never use it: colours come only from the families in [static/families.mjs](../static/families.mjs).

**Adding a protocol**:
1. Add the port to `PORT_MAP` in tpot_catalog.py
2. Add the protocol to its family in `_FAMILY_PROTOCOLS` in tpot_catalog.py
3. Regenerate the parity fixture: `.venv/bin/python -c 'import json, tpot_catalog; print(json.dumps(tpot_catalog.FAMILY_BY_PROTOCOL, indent=2, sort_keys=True))' > tests/fixtures/family_by_protocol.json`
4. Add the same entry to `FAMILY_BY_PROTOCOL` in static/families.mjs (`tests/test_catalog.py` and `tests/js/families.test.mjs` compare both with the fixture), plus a colour in `service_rgb` in DataServer.py for older clients

**Adding a family** is a design change: a hue with at least 4.5:1 contrast on the land colour `#010E15`, distinct for common colour-vision deficiencies, added to `FAMILIES` on both sides; see [docs/STYLE_GUIDE.md](../docs/STYLE_GUIDE.md) section 5.

### Async/Sync Boundary
- **AttackMapServer.py**: 100% async (use `await`, `asyncio.create_task`)
- **DataServer.py**: 100% sync (no async/await, uses `time.sleep()`); the Pulse loops are threads with their own Elasticsearch and Redis clients
- Redis clients are different: `redis.asyncio` vs `redis.StrictRedis`
- `tpot_catalog.py`, `pulse.py`, `demo_pulse.py` and `demo_events.py` are stdlib-only at import time; clients are passed in. Demo code never reads environment variables.

### Frontend Animation Management
[map.js](../static/map.js) is a classic `<script defer>`; it loads its ES modules with `await import` in `initMap`. A new top-level `static/*.mjs` must be listed in the local-modules loop of `tools/vendor_frontend.sh` (`static/ui/*.mjs` is picked up by a glob); every new module gets a `modulepreload` in index.html. Tests in `tests/js/*.test.mjs` and `tests/js/ui/*.test.mjs` run automatically in `tools/check_all.sh`. Then refresh `static/vendor.lock` and the SRI hashes (`update_hashes.py`).
- The canvas renderer ([attack-renderer.mjs](../static/attack-renderer.mjs)) draws each arc with a gradient trail and a glowing head in its family colour ("Other" thinner and without glow); `easeCircleIn` from [attack-geometry.mjs](../static/attack-geometry.mjs) keeps the easing
- Reduced motion (OS setting or `AttackMapCore.setReducedMotion`): new arcs flash once, hives do not ripple
- Globe mode (`AttackMapCore.setGlobe`): no world-copy offset; `_visibleRoute` clips each arc at the horizon, so an arc to or from the far side stops and fades at the edge instead of being skipped or drawn through the globe. While idle the globe turns west to east (`spinFrame` in map.js), starting 30 s after the last input
- Shading modes (`setLayers`: `mixed`, `countries`, `heatmap`, `lines`): the source-focus heat (`attack-heat`, muted plum ramp `HEAT_COLOR` in [choropleth.mjs](../static/choropleth.mjs), opacity 0.62 in Heatmap, 0.43 in Mixed) stays below the family-coloured dots, which get a thin dark outline while it shows; in Mixed the country shading fades out on zoom-in (`HEAT_FADE_START`/`HEAT_FADE_END`), in Countries it stays
- Source dots have an invisible hit radius (`SOURCE_HIT_RADIUS`, 22 px) independent of the visible dot; the nearest source wins; a click on a sensor hive or its label opens the sensor popup
- No new arcs while the tab is hidden, and for 1 s after it becomes visible again (`isWakingUp`)
- A style reload (test hook `window.__reloadStyle`) calls `setStyle`; `reAddCustomLayers` restores every custom source, layer, the selection and the projection on `style.load`
- Untrusted event fields reach the DOM only through `textContent`; the CSP forbids inline styles

### UI Modules (static/ui/)
- **No HTML sinks**: never `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write`. Build DOM only with `h(tag, { className, text, attrs, on, ns }, ...children)` and `icon(name)` from [ui/dom.mjs](../static/ui/dom.mjs); `attrs` has an allowlist (no `style`, `checked`, `selected`: set those as properties)
- Dynamic styles only through CSS custom properties (`setVar(el, '--x', value)`); no inline `style`
- Icons are the inline SVG `<symbol id="i-…">` sprite in index.html
- `createStore` accepts only keys of the initial state; subscribers run synchronously
- UI text is English; filters change only the live layer (arcs, dots, feed, rate), never the Pulse numbers
- After every edit of a static `.mjs` or `.css`: `python3 update_hashes.py` (SRI in index.html), otherwise the browser refuses the file

### Widget Layout
- [ui/widget-layout.mjs](../static/ui/widget-layout.mjs): the layout model and its storage (`attack-map-widget-layout`, `WIDGET_LAYOUT_VERSION`; stored layouts are sanitized and snapped on load, never trusted) and `mountLiveWidgetLayout` for drag and resize on the map
- [ui/widget-toolbar.mjs](../static/ui/widget-toolbar.mjs): the two round header buttons left of sound, **Arrange widgets** (`#btn-arrange`, handles on, Esc finishes) and **Customize layout** (`#btn-layout`, visibility, placement, reset)
- [ui/live-widgets.mjs](../static/ui/live-widgets.mjs): analysis widgets shown on the live map
- `LIVE_WIDGETS` are `countries` (Top panel), `feed`, `legend` and the `ANALYSIS_WIDGETS`; each analysis widget has a placement `live`, `analysis`, `both` or `hidden`
- Always on a 16 px grid (`WIDGET_GRID`): position and size snap to whole cells, edges 16 px (28 px at the bottom for the map attribution), new widgets open on free space (`findFreeSpot`, 8 px gap); arrow keys move or resize by one cell, Shift by three
- Widgets never overlap. Drag and resize (mouse and keys) stop at neighbours and slide along them (`blockedMove`, `blockedResize`). On screen only, widgets placed by hand give way in `YIELD_ORDER` (`shrinkFit`, then a free spot, then `repack` of the analysis widgets); stored bounds stay unchanged. Pass map controls as `blockers` and the card as `overlays`
- The untouched Top panel drops whole rows (`fit()`, at least `MIN_ROWS`) instead of scrolling; call `topPanel.refit()` when the room below it changes
- A widget grows only until all of its content shows (e.g. `FEED_LIMITS` 400–992 px in [ui/feed.mjs](../static/ui/feed.mjs), ten Top rows); content adapts to the size (feed rows and columns via container queries, Top bars)
- Analysis drawer widgets always use the full width and height: reorder and fold only, no resize
- Free layout only from 768 px up; phone and wall layouts stay fixed. Below 1024 px both tools sit in the "more" menu

## Data Schema

**WebSocket message types**:
```javascript
{type: "Traffic", ...}  // Individual attack event
{type: "Stats", ...}    // Aggregate statistics (1m/1h/24h), kept for older clients
{type: "Pulse", range: "24h"|"1h"|"1m", ...}  // One time range: totals, slots, tops, details
```

**Attack event fields** (`push()` in DataServer.py):
- `src_ip`, `src_lat`, `src_long`, `src_port`, `iso_code`
- `dst_ip`, `dst_lat`, `dst_long`, `dst_port`, `dst_iso_code`
- `protocol`, `family`, `color`, `honeypot`, `event_time`, `ip_rep`
- `country`, `continent_code`, `tpot_hostname`

**Pulse**: built by `build_pulse()` in [pulse.py](../pulse.py) (keys in `PULSE_KEYS`); cadence per range in `RANGES` (overview every 15/10/4 s, lists every 60/30/10 s for 24h/1h/1m). Every value from Elasticsearch is checked before it is published.

## Environment & Dependencies

**Python setup** (use virtual environment):
```bash
python3 -m venv .venv          # once; tools/check_all.sh uses .venv/bin/python when it exists
.venv/bin/pip install -r requirements.txt
```

**Dependencies** ([requirements.txt](../requirements.txt)):
- `aiohttp` (async web server)
- `elasticsearch==9.3.0` (specific version!)
- `redis` (includes asyncio support)
- `pytz`, `tzlocal` (timezone handling)

**Frontend assets** (all local in `static/`, pinned in `static/vendor.lock`, written by `tools/vendor_frontend.sh --write-lock`):
- MapLibre GL JS 6 and PMTiles (with fflate)
- The T-Pot landing fonts (Atkinson Hyperlegible Next, Russo One) and favicon
- Flagpack icons in `static/flags/`
- No CSS or JS framework

## Common Workflows

### Local Development Setup
1. **Start Redis**: `redis-server` (port 6379)
2. **Elasticsearch**: SSH tunnel or local instance on port 64298
   ```bash
   ssh -L 64298:localhost:9200 tpot-server
   ```
3. **Data Server**: `python3 DataServer.py --redis-host 127.0.0.1 --es-url http://127.0.0.1:64298` (terminal 1)
4. **Web Server**: `python3 AttackMapServer.py --redis-url redis://127.0.0.1:6379` (terminal 2)
5. **Access**: http://localhost:64299

Without Elasticsearch and Redis: `python3 AttackMapServer.py --demo` (seeded synthetic data, never in production).

### Verification
- Full suite: `tools/check_all.sh` (offline; `--bootstrap` once per clone) must end with `check_all: ALL GREEN`
- Python tests (unittest, no pytest): `.venv/bin/python -m unittest discover tests`
- JS unit tests: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs`
- Browser smoke test: `PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
- Vendor lock: `tools/vendor_frontend.sh --write-lock`, then `python3 update_hashes.py --check-vendor`

### Debugging Data Flow
- **No attacks showing**: Check DataServer.py console for Elasticsearch errors
- **WebSocket disconnects**: Check Redis connection in AttackMapServer.py
- **Protocol showing as OTHER**: Add the port to `PORT_MAP` in tpot_catalog.py
- **No Pulse arriving**: Check that `attack-map:viewers` exists in Redis and the DataServer log for `Pulse <range>: round failed`

### Style Development
- [docs/STYLE_GUIDE.md](../docs/STYLE_GUIDE.md) is the reference for tokens, type, families, components, layout, widgets, map styling, motion and accessibility; keep it in step with style changes
- One dark theme; the tokens of the T-Pot 24.04.2 landing page are CSS custom properties at the top of [app.css](../static/app.css); new colours become tokens first
- Family colours come only from [static/families.mjs](../static/families.mjs) (`--fam`); never hex values for families in CSS
- Breakpoints: desktop ≥ 1280 px, tablet 768–1279 px (header tools in the "more" menu below 1024 px), phone < 768 px (bottom sheet)
- The basemap style `static/styles/dark.json` is generated by `tools/styles/generate_styles.mjs` (`--verify` checks it); `loadStyle` in [map.js](../static/map.js) loads it

## Performance Gotchas
- **Elasticsearch query size**: 100 events per page, at most `MAX_EVENT_PAGES_PER_POLL` pages per poll (DataServer.py)
- **Pulse load**: aggregations run only while watched; `[!] Pulse <range>: round took …` means a successful round needed more than half its cadence; failures log once per outage
- **Cache limits**: Max 10,000 events in IndexedDB (`MAX_EVENTS` in [ui/cache.mjs](../static/ui/cache.mjs))
- **Animation throttling**: no new arcs while the tab is hidden (prevents a burst on return)
- **Redis pubsub**: Single channel `attack-map-production`, all clients receive all events
