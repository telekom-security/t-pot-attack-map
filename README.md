# T-Pot Attack Map

This fork of the GeoIP Attack Map was adjusted for [T-Pot](https://github.com/telekom-security/tpotce), also introducing new features (i.e. dynamic destination IPs to represent T-Pots), better performance for the Attack Map Server by using aiohttp and asyncio and, since 4.0.0, a **fully offline map stack**: no CDN, no tile service, no API key.

### T-Pot Attack Map Visualization
This geoip attack map visualizer was forked and adjusted to display T-Pot Honeypot events in real time. The data server connects to elasticsearch, parses out source IP, destination IP, source port, destination port, timestamp, honeypot type and honeypot statistics (events per last 1m, 1h, 1d). Protocols are determined via common ports, and the visualizations vary in color based on protocol type while keeping stats regarding top source IPs and countries. Since 4.0.0 an activity shading layer shades countries by observed event volume at world view and crossfades into a density heatmap (built from the same GeoIP coordinates) when zooming in — source-IP geolocation, not attribution, with city/centroid precision at best; "Lines only" in the layers menu turns it off.

![img.png](docs/img.png)

### The web UI
The UI follows the T-Pot 24.04.2 landing page: one dark theme, the landing fonts
(Atkinson Hyperlegible Next, Russo One), petrol and magenta accents. It is plain ES modules
(`static/index.html`, `static/app.css`, `static/app.mjs`, `static/ui/`) without a framework and
works with the CSP that forbids inline scripts and styles.
Colours, type, components, widget rules and map styling are described in
[docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md).

- **Header:** the Telekom logo and "T-Pot | Attack Map", the range menu (last 24 hours, last
  hour, last minute), the layers menu (Mixed, Countries, Heatmap, Lines only), buttons for
  sound, the analysis drawer, wall mode and settings, date and clock.
- **Band:** the attacks in the range with a live pill, the change against the previous
  period, the latest attack, sources, honeypots hit, and a curve of the range against the
  period before. It folds away (`b`) and remembers that.
- **Map:** zoom, reset view and globe/flat (`g`) at the top left. The camera keeps the world
  in the area the panels leave free; switching between globe and flat shows the whole world
  again, as reset view does. The globe turns slowly like the Earth, west to east
  (one turn in four minutes); it stops on any drag, zoom or click, while a card, popup or
  hovered Top row holds a selection, on Pause and with reduced motion, and turns on 30 s
  after the last input.
- **Top lists (right):** tabs Countries, Sources, Services, Honeypots and, when more than one
  sensor reports, Sensors; the heading names the tab on screen ("Top lists · Countries"); ten
  rows with share bars, which grow when the panel is widened.
  Hovering a row highlights it on the map.
  A country row opens its card, a source row its popup or card, the other rows set their
  "Only" filter.
- **Live feed (bottom left):** the newest attacks with time, country, source IP, protocol and
  port in the family colour, reputation, honeypot and sensor; the rate per minute and Pause
  (space). The number of visible rows adapts to the resized widget. It grows up to 992 px,
  where every column shows in full; narrower, it drops the reputation first, then honeypot and
  sensor, then the country name (the flag stays). Pause stops the feed and the arcs; the band
  keeps updating.
- **Service types (bottom right):** a hideable legend and filter in one; the most frequent
  service family sits at the bottom right, the shares decrease leftwards and upwards, and the
  bottom row is always the full one. A click toggles a family; Alt-click or double-click shows
  only that one.
- **Details on click:** the country card (attacks, change, sparkline, services, top sources,
  honeypots, "Only … on the map", "Discover in Kibana") replaces the Top panel. Clicking a
  source dot or a feed row opens the attacker popup with "Only this source", "Kibana" and
  "Copy IP". Source dots have an invisible 44 px diameter hit area; the nearest visible
  source wins when areas overlap. A source without a dot gets a source card instead.
  Click the sensor hexagon or its label to inspect the hostname, location, destination
  IP, session count and last activity. Unique sources and the top three protocols refer
  to the last 50 events at that location. Filtering is a separate **Only this sensor** action.
- **Filters** change only the live layer (arcs, dots, feed and rate), never the band, the Top
  lists, the drawer or a card. Active filters show as a **Filter** pill with their count in the
  header; it opens "Showing only … [Show all]", where each filter can be removed. Filters are
  kept in the URL.
- **Analysis drawer (`d`):** a search (`/`) for an IP, country, port, protocol, honeypot or
  sensor, and six widgets: Attacks over time; Top sources (with reputation); Countries and
  services; Attacks per service type; Attacks per honeypot (with sparklines); and Attacks by
  hour (UTC). Each widget has the same name in Customize layout, on the map and in the drawer.
  In the drawer every analysis widget uses the full width and height; on desktop and tablet
  they can be reordered and folded. **Customize layout** lets each analysis widget appear on the
  live map, in the Analysis drawer, in both, or be hidden; on the map it keeps its own size and
  position, and Countries and services shows its two lists side by side when it is wide enough,
  one above the other when it is narrow. The numbers are the same as on the T-Pot landing page.
- **Layout controls:** two round header buttons next to sound. **Arrange widgets** turns on
  move and resize handles on the widgets (Esc finishes); **Customize layout** chooses which
  widgets show where and resets the layout. The layout is saved locally. The gear is
  reserved for sound, motion and local data. Map attribution starts expanded and remembers when
  it is collapsed.
- **Wall mode (`f` or `?kiosk`):** big type, no menus, the Top lists rotate their tabs every
  15 s (dots in the heading show which one), the cursor hides after 3 s, panels shift a few pixels every 4 minutes against
  burn-in. Stale data shows "offline" and dims the numbers.
- **Tablet and phone:** below 1280 px the Top panel starts collapsed. Below 768 px the header
  has two rows with a "more" menu, the band has no curve, and a bottom sheet (Live,
  Countries, Sources, More) with peek, half and full heights holds the lists; cards and
  popups open in the sheet. Phone and wall layouts stay fixed.

| Key | Action |
|---|---|
| `f` | wall mode on and off |
| space | pause or resume the live layer |
| `d` | analysis drawer |
| `/` | search (opens the drawer) |
| `g` | globe or flat map |
| `b` | fold the band |
| Esc | close the menu, then the settings, the layout options, the popup, the card, stop arranging, close the drawer, wall mode |

Keys are ignored while typing in a field and with Ctrl, Alt or Cmd held.

**URL keys** (the URL wins over stored settings), for example
`/map/?range=1h&layers=heatmap&only=shell&view=globe&kiosk`:
`range` (`24h`, `1h`, `1m`), `layers` (`mixed`, `countries`, `heatmap`, `lines`), `only` or
`off` (comma-separated family ids, `only=none` hides all), `country` (ISO code), `src` (IP),
`port`, `honeypot`, `sensor`, `view` (`flat`, `globe`) and `kiosk`.

**Settings** (gear button) is a popover that applies at once: sound on or off and which of
the four sounds, sound for all attacks or only chosen families, reduce motion (auto follows
the OS, or on), and clearing the local cache. **Customize layout** in the header controls widget
visibility and placement. With **Arrange widgets** on, live widgets can be dragged and resized
on desktop and tablet; they follow the pointer 1:1 and land on a 16 px grid, which is always
on and shown while arranging. Position and size snap to whole cells, the default widgets come
in grid sizes, and a widget near the right or bottom edge docks to it (16 px margin, 28 px at
the bottom to keep the map attribution clear). Arrow keys move or resize by one cell, with
Shift by three; saved layouts are snapped when they load. A resized widget shows as many rows
as fit and stops growing once all of its content shows (ten Top rows, twelve sources, ten
countries and ten services, every service family, seven honeypots; the feed at 992 px); charts
stretch with it.
A widget that is shown on the map opens on free space next to the others, and once the Top
panel is moved or resized the map no longer keeps room for it. Widgets never overlap. Dragged
or resized, a widget stops at its neighbour and slides along its edge. When a stored layout or
a smaller window would make widgets overlap, the widgets placed by hand get smaller or move
aside on screen only; their saved sizes come back once there is room. The untouched Top panel
shows only whole rows above the legend. Below 1024 px both tools sit in
the "more" menu. Reset restores the default layout. Settings live in LocalStorage
(`attack-map-settings`) and widget layout is stored separately as `attack-map-widget-layout`;
settings of the old dashboard are migrated once. The feed backlog for a reload is cached in
IndexedDB `TPotAttackCache` (LocalStorage fallback) for up to 24 h and 10,000 events.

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
the map area shows a clear failure notice while the band, the Top lists and the live feed
keep working — the data channel never depends on the map.

**Look.** The map follows the T-Pot 24.04.2 landing page:
- **Basemap:** the dark style (`static/styles/dark.json`, the only style) draws the sea
  with a honeycomb texture; land and lakes stay plain.
- **Families:** every protocol belongs to one of twelve families. Each family has one colour,
  used for arcs and dots: `shell` (Remote shell), `web`, `files` (Files &
  directory), `desktop` (Remote desktop), `data` (Databases), `ics` (ICS, IoT & medical),
  `mail`, `network` (Network services), `vpn` (VPN & Proxy), `voice` (Voice & Messaging),
  `cloud` (Containers & Cloud) and `other`. Map and UI colours come only from
  `static/families.mjs`, never from the `color` field of a message.
- **Country shading:** countries are shaded by their event count in the 24 h Pulse
  (`countries`). Mixed keeps muted source density visible at every zoom and fades
  out country shading on zoom-in. Heatmap shows the density alone, behind outlined
  family-coloured dots. Density uses source locations observed since opening the map.
- **Hives and dots:** every T-Pot sensor is a hexagon "hive" with its hostname; it ripples
  when an attack arrives (at most once per 2 s). Attack sources are small dots in the family
  colour of their newest attack.
- **Arcs:** a family-coloured arc with a gradient trail and a glowing head runs from the
  source to the hive. With reduced motion (OS setting or `setReducedMotion`) every arc
  flashes once instead, and the hives do not ripple.
- **Globe view:** `AttackMapCore.setGlobe(true)` switches to a globe that fills 90 % of the
  visible area (a switch either way refits the world, as `resetView()` does); arcs that reach the far side stop and fade at the horizon, never drawing through
  the globe.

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
| `clear()` | removes arcs, dots, hives and the heat; the country shading stays (server numbers). Part of clearing the local cache |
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
| `Traffic` | one honeypot event (source, sensor, port, `protocol`, `honeypot`, …), now with its protocol `family` (`shell`, `web`, `files`, `desktop`, `data`, `ics`, `mail`, `network`, `vpn`, `voice`, `cloud`, `other`) | as events arrive (polled every 0.5 s) |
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
`service_rgb` table in `DataServer.py` (sent as `color` for older clients; the UI ignores it).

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
| `static/styles/dark.json` | `node tools/styles/generate_styles.mjs` |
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
[Flagpack](https://github.com/Yummygum/flagpack-core/blob/main/LICENSE),
Atkinson Hyperlegible Next (OFL 1.1, from the [T-Pot](https://github.com/telekom-security/tpotce) landing page),
[Russo One](https://github.com/google/fonts/blob/main/ofl/russoone/OFL.txt) (OFL 1.1).
