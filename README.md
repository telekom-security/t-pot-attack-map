# T-Pot Attack Map

This fork of the GeoIP Attack Map was adjusted for [T-Pot](https://github.com/telekom-security/tpotce), also introducing new features (i.e. dynamic destination IPs to represent T-Pots), better performance for the Attack Map Server by using aiohttp and asyncio and, since 4.0.0, a **fully offline map stack**: no CDN, no tile service, no API key.

### T-Pot Attack Map Visualization
This geoip attack map visualizer was forked and adjusted to display T-Pot Honeypot events in real time. The data server connects to elasticsearch, parses out source IP, destination IP, source port, destination port, timestamp, honeypot type and honeypot statistics (events per last 1m, 1h, 1d). Protocols are determined via common ports, and the visualizations vary in color based on protocol type while keeping stats regarding top source IPs and countries. Since 4.0.0 an activity shading layer shades countries by observed event volume at world view and crossfades into a density heatmap (built from the same GeoIP coordinates) when zooming in — source-IP geolocation, not attribution, with city/centroid precision at best; a settings toggle turns it off.

![img.png](docs/img.png)

### Map stack (4.0.0)
The map runs on [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) with a local
[PMTiles](https://github.com/protomaps/PMTiles) vector basemap served by the app itself via
HTTP range requests — **zero third-party network requests at runtime**, enforced by a strict
same-origin CSP and verified by the browser test suite. The basemap artefact
(`static/dist/world.pmtiles`, ≈ 45 MB, world z0–6, derived from
[Protomaps](https://github.com/protomaps/basemaps) / © OpenStreetMap contributors) is never
committed: it is pinned by URL and SHA-256 in `tools/basemap.lock` and downloaded from an
immutable GitHub release by `tools/fetch_basemap.sh` (see `docs/BASEMAP.md`).

**Requirements:** a WebGL2-capable browser (MapLibre 6 removed WebGL1 support). Without WebGL2
the map area shows a clear failure notice while the dashboard, live feed and statistics keep
working — the data channel never depends on the map.

**Look.** The map follows the T-Pot 24.04.2 landing page:
- **Basemap:** the dark style (`static/styles/dark.json`) draws the water with a honeycomb
  texture; the light style stays available through the theme toggle.
- **Families:** every protocol belongs to one of seven families. Each family has one colour,
  used for arcs and dots: `shell` (Remote shell), `web`, `files` (Files &
  directory), `desktop` (Remote desktop), `data` (Databases), `ics` (ICS, IoT & medical) and
  `other`. Map colours come only from `static/families.mjs`, never from the `color` field of
  a message. The "Service Types" legend and the live feed of the current dashboard still use
  the legacy per-protocol colours; the new UI replaces them with the families.
- **Country shading:** countries are shaded by their event count in the 24 h Pulse
  (`countries`). The shading crossfades into a density heatmap of the source coordinates
  when zooming in.
- **Hives and dots:** every T-Pot sensor is a hexagon "hive" with its hostname; it ripples
  when an attack arrives (at most once per 2 s). Attack sources are small dots in the family
  colour of their newest attack.
- **Arcs:** a family-coloured arc with a gradient trail and a glowing head runs from the
  source to the hive. With reduced motion (OS setting or `setReducedMotion`) every arc
  flashes once instead, and the hives do not ripple.
- **Globe view:** `AttackMapCore.setGlobe(true)` switches to a globe that fills 90 % of the
  visible area; arcs to the far side are hidden.

**`window.AttackMapCore`** is the map's API for the UI and for integrators. It exists from the
first script run. Setters work in every lifecycle state and take effect once the map is
ready; queries return `null` until then and after a map failure. Attacker strings never
become HTML: popups take DOM nodes only.

| Method | Effect |
|---|---|
| `traffic(msg)` | renders one `Traffic` message (queued while the map starts); a message without an IP-like `src_ip` or with invalid coordinates is ignored |
| `setCountryCounts(countries)` | the Pulse `countries` list for the shading |
| `setLayers(mode)` | `mixed` (default), `countries`, `heatmap` or `lines` (no shading) |
| `setFilter(filter)` | live filter for arcs and dots: `{ families: [...], country, src, port, honeypot, sensor }` (all optional, AND); `null` shows everything |
| `selectCountry(iso)` / `selectSource(ip)` | outlines a country / rings the newest dot of an IP; `null` clears |
| `sourceAt(ip)` | `{ lng, lat, key }` of the newest dot holding the IP, or `null` |
| `setPaused(on)` / `setReducedMotion(on)` | no new arcs and ripples / flashes instead of arcs |
| `openPopup(lngLat, node, { offset })` / `closePopup()` | one map popup with the given DOM node |
| `setPadding({ top, right, bottom, left })` | px covered by UI panels; the world view and country focus stay in the free area |
| `focusCountry(iso)` / `flyTo({ lng, lat, zoom })` / `resetView()` | frames a country (returns `false` if unknown) / flies to a point / back to the automatic world view |
| `setGlobe(on)` | globe or flat map |
| `clear()` | the same as Clear Cache for the map |
| `on(type, fn)` / `off(type, fn)` | events, see below |
| `state()` | the current settings, for tests |

Events: `ready` and `failed` (`{ title, detail }`) fire once; a listener added later still gets
them once. At `ready` every query works; `focusCountry` too, unless the country geometry
could not be loaded within 5 s. `source-click` (`{ ip, key, lngLat }`), `country-click` (`{ iso, name }`) and
`sensor-click` (`{ name, lngLat }`) fire on map clicks. A throwing listener is logged and does
not stop the others.

### Messages and load
`DataServer.py` publishes three message types to the Redis channel `attack-map-production`;
`AttackMapServer.py` forwards every one of them to all WebSocket clients (`/websocket`):

| Type | Content | Cadence |
|---|---|---|
| `Traffic` | one honeypot event (source, sensor, port, `protocol`, `honeypot`, …), now with its protocol `family` (`shell`, `web`, `files`, `desktop`, `data`, `ics`, `other`) | as events arrive (polled every 0.5 s) |
| `Stats` | event counts for 1m/1h/24h — kept for older clients, the new UI does not use it | every 10 s |
| `Pulse` | one time range in one message: totals and the previous period, a slot series, top honeypot types, top sources, countries, services, families, sensors and per-country details | per range, see below |

| Pulse range | Window | Slots | Overview every | Lists every |
|---|---|---|---|---|
| `24h` | last 24 h vs. the 24 h before | 48 × 30 min | 15 s | 60 s |
| `1h` | last hour vs. the hour before | 60 × 1 min | 10 s | 30 s |
| `1m` | last minute vs. the minute before | 30 × 2 s | 4 s | 10 s |

The web server keeps the newest Pulse per range and replays it to every new client, so a
fresh page is complete at once instead of after the next round.

**Only while watched.** Pulse rounds run aggregations on Elasticsearch, so `DataServer.py`
runs them only while someone is looking: `AttackMapServer.py` sets the Redis key
`attack-map:viewers` (30 s TTL, refreshed every 10 s and on every new connection) while at
least one WebSocket client is connected, and the Pulse loops pause while the key is missing.
`Traffic` and `Stats` are not affected. A successful round that takes longer than half its cadence
logs `[!] Pulse <range>: round took … s (every … s)` — a sign that Elasticsearch is overloaded;
during an outage there is one failure line per range and one on recovery.

**Shared catalog.** `tpot_catalog.py` is the single source for the honeypot type list
(`HONEYPOT_TYPES`, the same list as the T-Pot landing page), the port map and the protocol
families; the data server, the Pulse and the demo all use it. Adding a protocol means an entry
in `PORT_MAP` and in `FAMILY_BY_PROTOCOL` in `tpot_catalog.py`, the same family entry in
`static/families.mjs` (the parity fixture `tests/fixtures/family_by_protocol.json` is
regenerated from the catalog and checked by both test suites), plus a colour in the legacy
`service_rgb` table in `DataServer.py` (used by the old UI).

### Local development (no Elasticsearch, no Redis, no Docker)
```sh
tools/fetch_basemap.sh --preset dev        # world z0-4 extract of the pinned artefact (a few MB)
python3 AttackMapServer.py --demo          # deterministic synthetic events
# open http://127.0.0.1:64299
```
Demo flags: `--demo-seed N` (default 42), `--demo-rate R` (events/s, default 2),
`--demo-burst N`, `--demo-scenario basic|antimeridian|single-location|flood`.
Demo mode also sends `Pulse` messages for all three ranges, built from a seeded 48 h synthetic
history that every demo event is counted into.
The server listens on `127.0.0.1` by default (`--host`); the T-Pot container starts it
with `--host 0.0.0.0` explicitly so nginx can reach it on the docker network.
Demo mode is **CLI-only, never a default and never enabled via environment variable**; every
demo message carries `demo: true` and the UI shows a DEMO DATA badge. Never run demo mode in
production.

Full-chain test against a real Redis pubsub instead of `--demo`:
```sh
docker run --rm -p 6379:6379 redis:8.4.6-alpine
python3 AttackMapServer.py --redis-url redis://127.0.0.1:6379
python3 -m demo_events --publish-redis redis://127.0.0.1:6379 --demo-rate 5 --demo-seed 42
```

### Verification
```sh
tools/check_all.sh --bootstrap   # once per clone; the only mode that downloads tooling
tools/fetch_basemap.sh --preset dev
tools/check_all.sh               # full local suite, offline (unit, vendor, browser smoke test)
tools/check_all.sh --release     # additionally verifies the pinned full artefact
```

### Regenerating committed artefacts
| Artefact | Command |
|---|---|
| `static/styles/{dark,light}.json` | `node tools/styles/generate_styles.mjs` |
| `static/data/countries.geojson(.gz)` | `node tools/vendor_countries.mjs --rebuild` |
| `static/vendor.lock` | `tools/vendor_frontend.sh --write-lock` |
| SRI hashes in `index.html` | `python3 update_hashes.py` |
| Vendored engine/assets/licences | `tools/vendor_frontend.sh --engine --basemap-assets --licenses` |

Generated artefacts are produced under Node.js 24.20.0 LTS (`.node-version`); details in
`docs/UPDATE_HASHES_README.md`.

### Credits
The original attack map was created by [Matthew Clark May](https://github.com/MatthewClarkMay/geoip-attack-map).<br>
First T-Pot based fork was released by [Eddie4](https://github.com/eddie4/geoip-attack-map).

### Licenses / Copyright
All notices ship with the app under `static/licenses/`:
[MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js/blob/main/LICENSE.txt),
[PMTiles](https://github.com/protomaps/PMTiles/blob/main/LICENSE),
[fflate](https://github.com/101arrowz/fflate/blob/master/LICENSE),
[Protomaps basemaps](https://github.com/protomaps/basemaps/blob/main/LICENSE.md) (styles) and
basemap tiles © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL),
sprite icons derived from MIT-licensed [tangrams/icons](https://github.com/tangrams/icons),
[Noto Sans glyphs](https://github.com/protomaps/basemaps-assets) (OFL 1.1),
[Natural Earth](https://github.com/nvkelso/natural-earth-vector) (public domain, country geometry),
[Bootstrap](https://github.com/twbs/bootstrap/blob/main/LICENSE),
[Chart.js](https://github.com/chartjs/Chart.js/blob/master/LICENSE.md),
[Flagpack](https://github.com/Yummygum/flagpack-core/blob/main/LICENSE),
[Font Awesome](https://github.com/FortAwesome/Font-Awesome/blob/7.x/LICENSE.txt),
[Inter](https://github.com/rsms/inter/blob/master/LICENSE.txt),
[JetBrains Mono](https://github.com/JetBrains/JetBrainsMono/blob/master/OFL.txt).
