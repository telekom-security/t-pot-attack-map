# Attack Map WebUI redesign · design

Date: 2026-11-27 · Status: approved (recommended options, see section 11) · Branch: `next`

Mockups (rendered from static HTML with invented data, IPs from the RFC 5737
documentation ranges):

| | Screen | Viewport |
|---|---|---|
| M0 | [Building blocks](2026-11-27-webui-redesign/m0-components.png) | 1600, full page |
| M1 | [Map, everyday view](2026-11-27-webui-redesign/m1-map.png) | 1600 × 900 |
| M2 | [Country card and attacker popup](2026-11-27-webui-redesign/m2-detail.png) | 1600 × 900 |
| M3 | [Analysis drawer with a family filter](2026-11-27-webui-redesign/m3-analysis.png) | 1600 × 900 |
| M4 | [Wall mode](2026-11-27-webui-redesign/m4-wall.png) | 1920 × 1080 |
| M5 | [Phone](2026-11-27-webui-redesign/m5-phone.png) | 390 × 844 |

## 1. Intent

The T-Pot 24.04.2 landing page (`tpotce`, branch `dev-24.04.2`,
`docker/nginx/dist/html`) set a new look for T-Pot: black and comb tones,
one magenta accent, Russo One and Atkinson Hyperlegible Next, a live pill with
a filling hex ring, a big number with four facts and a 24-hour curve. The
Attack Map sits one click away under `/map/` and still looks like the
previous generation: Bootstrap cards, Inter and JetBrains Mono, Font Awesome,
a light theme, a rainbow of about 50 protocol colours, a modal settings
dialog with a Save button and a bottom panel of Chart.js charts.

The redesign makes the map feel like the same product as the landing page,
and adds what people expect from an attack map today: a live layer that can
be filtered, details on click, rankings, a wall mode for SOC screens, a phone
layout, and numbers that agree with the landing page.

## 2. Who it is for

Two uses, both first class (my call: the request named no single audience):

- **Wall display.** A screen in a SOC, a lab or a booth. Nobody touches it.
  It must read from a distance, run for days and never show stale numbers
  without saying so.
- **Operator at a desk.** Someone who runs this T-Pot opens the map to see
  what is going on right now: which countries, which sources, which
  services, which honeypots, and wants to jump into Kibana for more.

The map dominates the screen for both. Information floats on top of it in
panels; nothing pushes the map into a small box.

## 3. Goals, non-goals, anti-goals

Goals

1. One visual language with the landing page: same tokens, type, icon
   style, header, band, live pill, menus and kiosk behaviour.
2. The same numbers as the landing page for the same range (24 h, 1 h,
   1 m): total, change against the previous period, sources, honeypots hit,
   latest attack, the curve.
3. Expected attack-map features: animated attacks coloured by protocol
   family, a filterable live layer, a live feed, rankings (countries,
   sources, services, honeypots, sensors), a country card, an attacker
   popup, search, Kibana jumps, wall mode, globe view, sound, keyboard
   control, shareable URL state.
4. Works from a 390 px phone to a 4K wall without a separate app.
5. No loss in robustness: strict CSP, no external hosts, vendored and
   SRI-pinned assets, the no-WebGL fallback, page-visibility handling and
   the arc cap all stay.

Non-goals

- A light theme. The landing page has one dark theme; so will the map.
- A new map engine. MapLibre GL, PMTiles and the attack renderer stay.
- A front-end framework or a build step.
- History beyond 24 hours, or a query UI. Kibana does that.
- Telemetry, external fonts, CDNs.
- Changes to the tpotce nginx configuration.

Anti-goals (it fails even if it works)

- A generic "cyber" neon look that no longer reads as T-Pot.
- Numbers that differ from the landing page for the same range.
- A wall display that slows down, leaks memory or burns in after a day.
- Colour as the only carrier of meaning.

## 4. Constraints

- Served by `AttackMapServer.py` (aiohttp) under `/map/` behind the tpotce
  nginx, same origin as the landing page. WebSocket at `/websocket`.
- CSP as in `static/index.html` and mirrored in `AttackMapServer.py`:
  no inline scripts or styles, `connect-src 'self' ws: wss:`. Every style is
  in a stylesheet; dynamic values go through CSS custom properties set from
  script (`element.style.setProperty`), which CSP allows.
- `tools/check_all.sh` rejects external hosts. Every shipped file is pinned
  in `static/vendor.lock` and through `update_hashes.py`; every module is
  preloaded with `integrity` like the current `modulepreload` links.
- `DataServer.py` is synchronous (`redis.StrictRedis`, `time.sleep`);
  `AttackMapServer.py` is fully async. That split stays.
- Elasticsearch client as pinned in `requirements.txt` (`elasticsearch==9.3.0`).
- Arc cap of 300 in `attack-renderer.mjs`; animations pause while the tab is
  hidden (`isPageVisible`, `isWakingUp`).
- Licences: Atkinson Hyperlegible Next and Russo One are OFL 1.1, the same
  files the landing page ships. Flagpack stays (MIT).

## 5. Approaches

1. **Reskin in place.** Keep `index.html`, `dashboard.js` (3,753 lines)
   and Bootstrap; swap colours and fonts; move panels.
   Cheap at first, but the monolith, Bootstrap and Chart.js keep pulling the
   look back, and features such as filters, cards and wall mode have nowhere
   clean to live. The numbers still would not match the landing page.
2. **New UI shell on the existing map core.** A new `index.html` and
   stylesheet, the UI split into small ES modules without a build step,
   inline SVG icons and own SVG charts. `map-boot.mjs`,
   `attack-renderer.mjs`, `attack-geometry.mjs`, MapLibre and PMTiles stay;
   the event cache moves into its own module (section 8). `DataServer.py`
   gains a "Pulse" message with landing-page semantics. Bootstrap,
   Font Awesome, Inter, JetBrains Mono, Chart.js and `cache-bridge.js` go.
3. **Framework rewrite with a bundler.** Fastest to grow later, but it
   breaks the vendoring and SRI model, adds a toolchain to a project that
   ships plain files, and throws away a tested map core.

**Pick: approach 2** (my call; the request handed over the how). It is the
only one that reaches the look and the matching numbers without fighting the
project's security and shipping model.

## 6. Design

### 6.1 Visual language

> Current state: [docs/STYLE_GUIDE.md](../../STYLE_GUIDE.md). This section records the
> original design decision; the style guide follows the code.

Tokens, copied 1:1 from the landing page `tpot.css`:

| Token | Value | Used for |
|---|---|---|
| ink | `#000000` | page, water |
| deep | `#010E15` | land |
| comb | `#1C000E` | hover, active chips, selected rows |
| comb lit | `#38001D` | hairlines, honeycomb, panel borders |
| wax | `#67003A` | icon boxes, rep pills |
| magenta | `#E20074` | brand, live, focus ring, the curve |
| rosé | `#E89BC2` | remote-desktop family |
| petrol | `#014463` | control borders |
| key | `#5B9CC4` | IP addresses, web family |
| mist | `#97B4D3` | labels, notes, previous-period line |
| glass | `#ECEFF9` | text, files family |
| ash | `#A2A2AD` | inactive |
| dim ash | `#7A7A85` | "Other" family (new) |
| ok | `#3FA34D` | ICS family |
| warn | `#F4B400` | offline state, databases family |
| error | `#E8453C` | errors only |

Type: Russo One for the app name and drawer titles; Atkinson Hyperlegible
Next (variable, 200–800) for everything else, tabular figures for numbers.
Its slashed zero keeps `0` and `O` apart in IP addresses. Big number
weight 800.

Icons: one inline SVG sprite, 16 and 20 px, 1.5 px stroke, round caps,
drawn in the landing page's style (M0 shows the set). No icon font.

Motion: the live ring fills until the next poll; arcs ease in; new feed rows
fade in. Everything respects `prefers-reduced-motion` (arcs become short
static flashes, no ring animation, no ripples).

### 6.2 Desktop layout (M1)

```
┌ header 80 px ─────────────────────────────────────────────────────────────┐
│ T-Pot | Attack Map 24.04.2   [◷ Last 24 hours ▾] [≋ Mixed ▾] 🔇 ▥ ⛶ ⚙  date 13:42 │
├ band (foldable, b) ───────────────────────────────────────────────────────┤
│ Attacks in the last 24 hours (live)  +6.1 %  2 s ago  18,402  21   ~~curve~~ │
│ 412,857                              vs prev latest   sources hits         │
├ map ──────────────────────────────────────────────────────────────────────┤
│ [+][-]                                                   ┌ Top countries ┐ │
│ [◎][◍]                                                   │ tabs, 10 rows │ │
│                    arcs, hives, dots                     │ share bars    │ │
│ ┌ Live attacks ─────────────── ≈ 287/min [Pause] ┐       └───────────────┘ │
│ │ time flag country  IP  [SSH 22] Cowrie tpot-hive│   ( family chips )      │
│ └─────────────────────────────────────────────────┘   ( 2 rows, filter )    │
└────────────────────────────────────────────────────────────────────────────┘
```

**Header.** As on the landing page: 80 px, gutter `clamp(16px, 4vw, 56px)`.
"T-Pot" in magenta links back to `/`; a hairline; "Attack Map" in Russo One;
the version in mist. Two menus, 40 px pills with petrol borders, magenta on
hover:

- Range: Last 24 hours (a point every 30 minutes), Last hour (every minute),
  Last minute (every 2 seconds). Same names and slot widths as the landing
  page.
- Layers: Mixed (countries far out, heat up close; default), Countries,
  Heatmap, Lines only. These are today's shading modes `mixed`,
  `choropleth`, `heatmap`, `off`.

Icon buttons: sound on/off, analysis drawer (`d`, pressed state while open),
wall mode (`f`), settings. Date and clock on the right.

**Band.** One row, compact version of the landing band: title and live
pill, big number (56 px), four facts in 40 px wax icon boxes (change against
the previous period, latest attack, sources, honeypots hit), then the curve
with "last 24 hours" in magenta and "24 h before" as a mist line, glass dot
at the end. A fold button (`b`) collapses the band to the header for more
map; the state is remembered.

**Map stage.** Fills the rest. Controls top left: zoom in/out, reset view,
globe/flat (`g`). The camera fits the world into the free area left of the
right-hand panel (MapLibre `padding`), so the panel never hides East Asia.
Attribution bottom right, small, mist.

**Top panel (right, 440 px).** Title "Top countries · last 24 hours" with a
collapse button; tabs Countries, Sources, Services, Honeypots, Sensors
(Sensors only when more than one sensor reports). Ten rows: flag or pill,
name, share bar, count, share. Footer "updated 12 s ago · every 60 s" (the
list cadence, 7.1) and "All in the analysis `d`". Hovering a row highlights
the matching country or dots on the map. Clicking does what fits the row:
a country opens its card, a source opens its popup or source card (6.4), a
service, honeypot or sensor sets its "Only" filter (6.5), and a sensor also
flies to its hive.

**Live feed (bottom left, 680 px).** Five rows, newest on top: time, flag,
country, source IP (key colour), protocol pill with port in the family
colour, honeypot and sensor. Header shows the rate ("≈ 287 / min") and a
Pause button (space). Paused means the feed and arcs stop and the live pill
says "paused"; the band numbers keep updating. Clicking a row opens the
attacker popup at its dot.

**Family chips (bottom right).** One chip per protocol family with its share
of the range. The chips are both the legend and the filter (6.5).

### 6.3 The map

- **Basemap.** Regenerated dark style from `tools/styles/generate_styles.mjs`:
  water ink with a faint comb-lit honeycomb pattern (a sprite image, so it
  tiles under CSP), land deep, borders petrol, labels mist and only from
  zoom 3. The light style goes.
- **Countries layer (far out).** Choropleth on a square-root scale with the
  ramp deep → comb → comb lit → `#55002F` → `#73003F`. Kept dark on purpose:
  the arcs must stay the brightest thing on the map (`#B0005C` at the top
  was tested in the mockups and drowned the arcs).
- **Heat layer (up close).** Mixed mode crossfades to the heatmap between
  zoom 3.5 and 4.5 as today (`HEAT_FADE_START`, `HEAT_FADE_END` in
  `map.js`); the heat ramp runs from transparent wax through magenta and
  rosé to glass. The heatmap stays fed by browser-side event coordinates; the
  Pulse has no city-level data.
- **Attacks.** Arcs coloured by family with a gradient from transparent at
  the source to full colour at the head; a glowing head while in flight.
  "Other" is thinner and has no glow. Cap and visibility handling unchanged.
- **Hives.** Each sensor is a magenta hexagon with two faint hex rings (a
  slow ripple on arrival) and a label pill with its name.
- **Source dots.** Small dots in family colour with a faint ring; a
  selected dot gets a glass ring.
- **Selected country.** A magenta outline and a slightly brighter fill.

### 6.4 Details on click (M2)

**Country card.** Clicking a country (map, Top list, feed) replaces the Top
panel in the same slot, with "‹ Top lists" to go back and ✕ to close (Esc).
It shows: flag and name; attacks in the range with share of all and change
against the previous period; a sparkline with the previous period; services
as pills with shares; top sources from that country with reputation and
count; honeypots hit with shares and "+ N more"; two actions, "Only China on
the map" (a filter, 6.5) and "Discover in Kibana" (opens Discover with the
range and country prefilled, new tab).

For the ten countries in the Pulse detail block (section 7) the card is
complete. For any other country it shows what the browser has seen in this
session plus the Kibana link, and says so.

**Attacker popup.** Clicking a source dot (or a feed row) opens a small
anchored popup at the dot, 360 px: IP (key colour) and reputation pill;
From (flag and country); Attack (protocol pill, arrow, honeypot and sensor);
Last seen (time and "41 × in this session", counted in the browser); and
"24 hours: 9,412 attacks · top source no. 1" only when the IP is in the
Pulse top sources, otherwise a Kibana link instead. Actions: "Only this
source", "Kibana", "Copy IP". The popup never covers its own dot; it flips
to stay on screen.

**Source card.** A source without a dot on the map (a Sources row or an IP
search hit for an address not seen in this session) shows the popup's
content as a card in the right-hand slot instead, filled from
`top_sources`: IP and reputation, flag and country, "24 hours: 9,412
attacks · top source no. 1", the same actions, and the note "Not seen on the
map in this session". It has no Attack or Last seen line. If the address
later shows up live, its dot gets the selection ring.

Services, honeypots and sensors get no card of their own; the Top tabs and
the drawer already show their numbers. The Pulse needs no extra detail
blocks for them.

### 6.5 Filter and search

- **Filters change only the live layer**: arcs, dots, the feed and the rate.
  They never change the band, the Top lists, the drawer or the card. Those
  always show the full numbers, the same as on the landing page; matching
  rows may be highlighted.
- Filters are: family chips (click toggles, Alt-click or double-click shows
  only that one), "Only this country", "Only this source", and from a row of
  the Services, Honeypots or Sensors tab "Only this service" (port),
  "Only this honeypot" and "Only this sensor". All of them match fields the
  `Traffic` message already carries.
- Active filters show as a pill bar at the top centre of the map:
  "Showing only [Remote shell ✕] [Show all]". The feed title adds
  "· Remote shell". Filters live in the URL.
- **Search finds and focuses.** The drawer search (`/`) takes an IP, a
  country name or ISO code, a port or protocol, a honeypot or a sensor name.
  Picking a country or a source flies the map there and opens the card,
  popup or source card; it does not filter. Picking a port, protocol,
  honeypot or sensor does what a click on its Top row does: it sets that
  "Only" filter. Unknown IPs offer the Kibana link.

### 6.6 Analysis drawer (M3)

Opened with `d` or the drawer button; Esc or ✕ closes. It slides in from the
right below the header (700 px), replaces the Top panel and covers the
curve of the band; the band keeps the big number and three facts, and
"honeypots hit" moves into the drawer ("Attacks per honeypot · 21 of 29
hit"). The map camera re-fits into the free area.

Contents, top to bottom:

1. Title "Analysis · last 24 hours", `d` hint, close.
2. Search field (6.5) and the family chips (same state as on the map).
3. Attacks per honeypot: name, sparkline of the range, peak per slot,
   total; Kibana link. Same data and look as the landing page series.
4. Top sources: IP, country, reputation pill, count, Kibana link per row.
5. Two columns: Top countries | Top services.
6. Footer note: "Same numbers as the T-Pot landing page."

The drawer scrolls on its own; the map keeps animating.

### 6.7 Wall mode (M4)

`?kiosk` in the URL or `f` toggles it, as on the landing page. On entry a
toast says "Wall mode · f or Esc to leave" for 4 s; the cursor hides after
3 s idle.

- Header: brand, the range as text, a large date and clock. No menus, no
  buttons.
- Band: big number at 96 px, larger facts and curve. No fold button.
- Top panel at 480 px rotates its tabs every 15 s (dots show which; the
  footer says what comes next). Countries, Sources, Services, Honeypots,
  Sensors if present.
- Feed: six rows, larger type. Chips stay as the legend.
- Burn-in care: panels and the clock shift by a few pixels every few minutes.
- If data is stale (no Pulse for 3 × its interval) the live pill turns warn
  and says "offline", and the numbers dim. A wall never shows old numbers as
  if they were live.

### 6.8 Tablet and phone (M5)

Breakpoints: ≥ 1280 desktop as above; 768–1279 tablet (Top panel narrower
and collapsed by default, feed three rows); < 768 phone:

- Header in two rows: brand and clock; range menu, layers menu and a
  "more" button (sound, wall mode, settings, analysis).
- Band without the curve; facts in a 2 × 2 grid; foldable.
- Map controls bottom right above the sheet; no zoom buttons (pinch).
- A bottom sheet with a grab handle and tabs Live, Countries, Sources,
  More; it has peek, half and full heights. Live shows compact feed rows
  (time, flag, IP, protocol pill). The family chips scroll sideways.
- Cards and popups open as the sheet's full height instead of floating.

### 6.9 Protocol families

> Current state: [docs/STYLE_GUIDE.md](../../STYLE_GUIDE.md). This section records the
> original design decision; the style guide follows the code.

The rainbow of about 50 service colours goes. Arcs, dots, pills and chips
use seven families, each in a theme hue:

| Family | Token | Members |
|---|---|---|
| Remote shell | magenta | SSH, Telnet, ADB |
| Web | key | HTTP, HTTPS and web ports |
| Files & directory | glass | SMB, FTP, TFTP, NFS, LDAP, RPC |
| Remote desktop | rosé | RDP, VNC |
| Databases | warn | MySQL, MSSQL, PostgreSQL, Redis, MongoDB, Elasticsearch, Memcached, Oracle |
| ICS, IoT & medical | ok | IEC 104, SCADA, Modbus, MQTT, DICOM, HL7, IPMI, printers |
| Other | dim ash | Mail (SMTP, POP3, IMAP), SIP, DNS, NTP, SNMP, VPN, IRC, everything unmapped |

The feed and the cards still show the exact protocol and port.

Checked for this doc (WCAG relative luminance; Machado 2009 colour-vision
simulation; CIE76 ΔE between every pair):

- Contrast against land and water: 4.2 : 1 or more for every family
  (magenta is the lowest, the same magenta the landing page uses).
- An earlier draft had Mail in mist as an eighth family. It failed:
  web / mail 14.8 ΔE with normal vision, remote desktop / mail 5.3 ΔE for
  protanopia, remote desktop / other 7.5 ΔE for deuteranopia. Merging Mail
  into Other and dimming Other to `#7A7A85` lifts the closest pairs to
  26.1 ΔE (normal), 11.8 (protan), 16.8 (deutan), 11.3 (tritan).
- Colour is never the only cue: chips carry names, feed pills carry
  protocol and port, "Other" differs in width and glow.

Ok and warn also mean status elsewhere (the live pill uses warn for
offline). That is acceptable because status never appears on the map, and
the pill carries a word.

### 6.10 Interaction

Keyboard (ignored while typing in a field):

| Key | Action |
|---|---|
| `f` | wall mode on and off |
| space | pause or resume the live layer |
| `d` | analysis drawer |
| `/` | focus the search (opens the drawer) |
| `g` | globe or flat map |
| `b` | fold the band |
| Esc | close the popup, then the card, then the drawer, then wall mode |

URL state, readable and shareable, for example
`/map/?range=1h&layers=heatmap&only=shell&view=globe&kiosk`. Keys: `range`
(24h, 1h, 1m), `layers` (mixed, countries, heatmap, lines), `only` and `off`
(family ids), `country` (ISO code), `src` (IP), `view` (flat, globe),
`kiosk`. The URL wins over stored settings.

Settings (gear button) is a small popover, not a modal, and applies at once
(no Save button): sound on/off and the sound (the four current sounds),
"Play sound for" (all attacks or only selected families), reduce motion
(auto, on), clear the local cache. Range and layers are in the header, not
in settings.

### 6.11 States

- **Loading:** header and band with skeleton numbers, the map fades in; no
  separate splash screen.
- **Connecting / offline:** the live pill says "connecting" (petrol dot) or
  "offline" (warn border and dot); reconnect with backoff; numbers dim when
  stale.
- **No WebGL:** keep today's failure panel, restyled; band, Top lists and
  feed keep working without the map.
- **Empty range:** the band says "No attacks in the last minute" instead of
  a zero curve.
- **Demo mode:** a "demo data" pill next to the live pill, warn border, on
  every screen including wall mode.

### 6.12 Accessibility

- All controls are buttons or links with names; tabs are a tablist;
  menus follow the menu-button pattern; the drawer and the phone sheet are
  dialogs with focus handling; Esc order as above.
- Focus ring: 3 px magenta outline with 3 px offset (as the landing page).
- Text contrast at least 4.5 : 1 on its background, mist on ink 9.8 : 1.
- The live feed is not a live region (too chatty); the band total is
  announced politely at most once a minute.
- Hit targets at least 40 px on desktop, 44 px on touch.

## 7. Data

### 7.1 The Pulse message

`DataServer.py` publishes a new message type on `attack-map-production`,
one per range, on the landing page's cadence:

| Range | Window | Previous window | Slots | Every | Lists every |
|---|---|---|---|---|---|
| 24h | now-24h .. now | now-48h .. now-24h | 48 × 30 min | 15 s | 60 s |
| 1h | now-1h .. now | now-2h .. now-1h | 60 × 1 min | 10 s | 30 s |
| 1m | now-1m .. now | now-2m .. now-1m | 30 × 2 s | 4 s | 10 s |

The overview part (`total`, `previous`, the slots, `types`, `sources`,
`honeypots`, `latest`) is queried at "Every". The lists (`top_sources`,
`countries`, `services`, `families`, `sensors`, `details`) are queried at
"Lists every", as on the landing page. Each Pulse carries the full state:
between list rounds it repeats the last lists, and `lists_at` says when
they were taken.

```json
{
  "type": "Pulse",
  "range": "24h",
  "at": "2026-11-27T13:42:03Z",
  "lists_at": "2026-11-27T13:41:51Z",
  "every": 15,
  "slot": 1800,
  "total": 412857,
  "previous": 389120,
  "slots": [0, 0, "..."],
  "previous_slots": [0, 0, "..."],
  "sources": 18402,
  "honeypots": 21,
  "honeypots_known": 29,
  "latest": "2026-11-27T13:42:01Z",
  "types": [{ "name": "Cowrie", "count": 168204, "slots": ["..."] }],
  "top_sources": [{ "ip": "203.0.113.47", "country": "China", "iso": "CN", "rep": "known attacker", "count": 9412 }],
  "countries": [{ "iso": "US", "name": "United States", "count": 61204 }],
  "services": [{ "port": 22, "protocol": "SSH", "family": "shell", "count": 171402 }],
  "families": [{ "id": "shell", "count": 194812 }],
  "sensors": [{ "name": "tpot-hive", "count": 309640, "latest": "...", "lat": 50.11, "lon": 8.68 }],
  "details": {
    "CN": {
      "previous": 46950,
      "slots": ["..."],
      "sources": [{ "ip": "...", "rep": "...", "count": 9412 }],
      "services": [{ "port": 22, "protocol": "SSH", "family": "shell", "count": 28380 }],
      "honeypots": [{ "name": "Cowrie", "count": 29850 }]
    }
  },
  "demo": false
}
```

Semantics, matching the landing page `assets/queries.json`:

- The query set is the landing page's `overview` and `sources` queries,
  the latter with the source country code added, plus four map additions:
  `countries` (terms on the source country code, all countries, for the
  choropleth and the Top list), `services` (terms on the destination port,
  mapped to protocol and family in Python), `sensors` and `details` (nested
  aggregations for the ten top countries). `sensors` counts per
  `t-pot_hostname`, with the hive's position from `geoip_ext`, instead of
  the landing page's `t-pot_sensor`: Logstash sets `t-pot_sensor` only on
  events forwarded by remote sensors, so the hive itself would be missing,
  and `Traffic` carries `tpot_hostname` too.
- Filter by the same honeypot `type.keyword` list as the landing page and
  **no** `exists geoip.ip` filter. Today `get_honeypot_stats` adds that
  filter and uses a different list, so today's numbers differ from the
  landing page. The difference in the list is Tanner: Tanner is deprecated
  in T-Pot 24.04.2 (`docker/deprecated/tanner`, in none of the `compose/`
  files), so the landing list is right to leave it out. One constant
  `HONEYPOT_TYPES`, the landing list, serves the event poll, the Pulse and
  `demo_events.py` (which drops Tanner too).
- `types` is the landing page's top-7 honeypot series; the drawer shows them
  and the Honeypots tab. `top_sources` is the landing page's top 12.
- The choropleth moves from browser-side counts to `countries`, so the map
  shading agrees with the numbers beside it.

### 7.2 Load on Elasticsearch

- **Only while watched.** Like the landing page, which queries only while
  its tab is open, `DataServer.py` runs Pulse rounds only while someone
  watches. `AttackMapServer.py` sets the Redis key `attack-map:viewers`
  (the client count, TTL 30 s) on the first connect and refreshes it every
  10 s while at least one client is connected. `DataServer.py` reads the
  key before each round. Without it, it pauses the Pulse and checks again
  every second, so a new viewer gets fresh numbers within about one second
  plus the query time. The 0.5 s event poll stays as it is.
- **Own thread.** The Pulse runs in a worker thread with its own
  Elasticsearch and Redis clients, so a slow aggregation never delays the
  event poll. It stays synchronous code (no asyncio in `DataServer.py`).
- **Never overlapping.** Rounds of one range never overlap and never queue
  up. A round that overruns its interval is followed by the next one right
  away. A round that takes longer than half its interval logs a warning
  with its duration. Each request has a timeout. A failed round keeps the
  last Pulse, and the UI ages it (6.11).
- **One feed for all tabs.** Each open landing tab runs its own queries.
  The map runs one set per range for all its clients, however many there
  are.

### 7.3 Delivery

- Pulse shares the channel `attack-map-production` with `Traffic` and
  `Stats` and is told apart by `type`, as they are. No consumer other than
  this UI is known (none in this repo or in T-Pot). Consumers that switch
  on `type` ignore the new message.
- `AttackMapServer.py` keeps the latest Pulse per range in memory and sends
  it to every new WebSocket client right after the handshake, but only if
  it is younger than three times its `every`. Otherwise the client shows
  its loading state until the next Pulse, which follows within about a
  second (7.2). A fresh tab or a rebooted wall thus never starts with
  numbers that are hours old.
- The client shows the Pulse of the selected range and ignores the others
  until the range changes; switching range is instant.
- `Traffic` gains `family` (the family id), computed in `DataServer.py`
  from the port map. All existing fields stay, including `color`, which the
  UI ignores. `Stats` keeps being published; the new UI does not use it.
- **Demo mode** (`--demo` and `python3 -m demo_events --publish-redis`)
  publishes Pulse messages with `"demo": true` for all three ranges. On
  start it builds a seeded 48 h history at the configured `--demo-rate`,
  with a day curve and the same country, port and honeypot weights as its
  events. Every emitted event is counted into that history. So the 24 h,
  1 h and 1 min numbers, the live rate and the feed agree from the first
  second, and the curves are full. The numbers follow the rate, so they are
  not the mockups' numbers.

### 7.4 Browser-side data

The IndexedDB cache (24 h, 10,000 events, LocalStorage fallback) stays and
feeds: the feed backlog on reload, "N × in this session" in the popup, the
card for countries outside the Pulse detail block, and the search for IPs
seen in this session.

## 8. Front end

- New `static/index.html` with the same CSP. New `static/app.css` with the
  tokens and components (replaces `index.css` and `bootstrap.min.css`).
- UI as ES modules under `static/ui/`, one concern each: state and URL,
  socket and live pill, header and menus, band and curve, Top panel, feed,
  chips and filters, card, popup, drawer and search, wall mode, phone sheet,
  settings, sound, keyboard, icons, SVG charts. Each preloaded with
  `integrity` like today's modules.
- Kept: `map-boot.mjs`, `attack-renderer.mjs`, `attack-geometry.mjs`,
  MapLibre, PMTiles, fflate, flags, the sounds.
  `map.js` keeps the MapLibre layers and gains camera padding, the
  selection outline, filter hooks and the family colours; its UI parts move
  to modules.
- The event cache lives inside `dashboard.js` today (`cache-bridge.js` only
  reaches into `window.attackMapDashboard.attackCache`). It moves into its
  own module with the same IndexedDB database `TPotAttackCache` and the same
  LocalStorage fallback key `tpot_attack_cache`, so existing caches survive.
  `cache-bridge.js` goes once nothing calls it.
- Removed: `dashboard.js`, `cache-bridge.js`, `bootstrap.min.css`, `chart.umd.js`,
  `static/fontawesome/`, Inter, JetBrains Mono, `styles/light.json`, the
  light sprites, and their licence files. Added: the two OFL fonts and their
  licence.
- `.github/copilot-instructions.md` is updated (it still describes
  `service_rgb`, D3 and the light theme).

## 9. Migration

| Today | After |
|---|---|
| `theme` (dark, light) | ignored and removed; always dark |
| `attack-map-settings.shadingMode` | read once, becomes `layers` (mixed, countries, heatmap, lines) |
| `attack-map-settings.soundAlerts`, `.alertSound` | kept under the same keys |
| `sidePanelCollapsed` | becomes the Top panel's collapsed state |
| `bottomPanelHeight` | removed (no resizable bottom panel) |
| IndexedDB `TPotAttackCache`, LocalStorage `tpot_attack_cache` | unchanged, read by the new cache module |

Feature parity with the current UI:

| Current | New home |
|---|---|
| Side panel stats 1m / 1h / 24h | band plus range menu |
| Service Types legend | family chips |
| Live feed tab | live feed panel |
| Top IPs tab | Sources tab, drawer, popup |
| Countries tab | Countries tab, card |
| Overview: attack distribution, protocol breakdown | family chips with shares, Services tab |
| Overview: activity timeline | band curve |
| Overview: honeypot performance | drawer honeypot series |
| Overview: threat heatmap | dropped (the band curve and series cover it) |
| Settings modal | settings popover, header menus |
| Theme toggle | removed |

## 10. Tests

- `tools/e2e/smoke.mjs`: update DOM ids; remove the light-theme step; keep
  the CSP, third-party, demo, shading-restore, clear-cache and no-WebGL
  checks; add: Pulse arrives on connect, range switch changes the band,
  family filter hides arcs and feed rows but not the band, wall mode via
  `?kiosk`, phone layout at 390 px, keyboard shortcuts, URL round trip,
  Sources row without a dot opens the source card, Services row sets
  "Only this service".
- Python: Pulse query builders against fixtures (windows, slots, the type
  list, no geo filter), family mapping for every port in `PORT_MAP`, the
  Pulse cache and replay in `AttackMapServer.py` (no replay of a Pulse older
  than three times its `every`), the viewer key (set on first connect,
  refreshed, expires), the Pulse thread pausing without the key and never
  overlapping rounds, list rounds at the list cadence with `lists_at`, and
  demo Pulse consistency (seeded backfill, 1 min total close to
  60 × `--demo-rate`, every emitted event counted).
- `tools/check_all.sh` and `update_hashes.py` cover the new files.
- Visual check against the mockups at 1600 × 900, 1920 × 1080 and
  390 × 844 with demo data.

## 11. Calls I made

The owner was asked about the calls only they can make: the light theme,
the families, the numbers and a test system. They were not available and
left the choice to me, so each takes the recommended option. The light
theme goes (3), Mail joins Other (5), the numbers follow the landing page
without Tanner (7.1), and no test T-Pot is assumed (12). Any of these can
still be revisited before the matching step of the implementation plan.

1. Both uses (wall and desk) are first class; the map dominates.
2. Approach 2, new UI shell on the existing map core.
3. One dark theme; the light theme goes.
4. Fonts and tokens from the landing page; Bootstrap, Font Awesome, Inter,
   JetBrains Mono and Chart.js go.
5. Seven protocol families in theme hues; Mail joins Other (section 6.9).
6. Numbers come from a new server-side Pulse with landing-page semantics,
   not from browser counts and not from the browser querying
   Elasticsearch.
7. Filters touch only the live layer. Search focuses on countries and
   sources; for services, honeypots and sensors it sets the same "Only"
   filter as their Top row.
8. Details open in the right-hand slot; only single sources get a popup.
   A source without a dot gets a source card in the slot; services,
   honeypots and sensors get no card.
9. The choropleth uses Pulse country counts.
10. Settings apply at once; no Save button.
11. The threat heatmap card is dropped.
12. Pulse rounds run only while a client is connected, in their own
    thread, at the landing page's overview and list cadence (7.2).
13. Demo mode backfills a seeded 48 h history at the demo rate, and the
    Redis demo publisher sends Pulse too (7.3).
14. Pulse shares the existing channel; `color` and `Stats` stay (7.3).

## 12. Left to the builder

- Module boundaries and file names under `static/ui/`.
- Exact Elasticsearch aggregation layout, as long as the semantics in 7.1
  and the load rules in 7.2 hold. Measure the round times on a real T-Pot
  if one is available; otherwise rely on the warning log from 7.2.
- Which field names the sensors join on (`t-pot_sensor` on the landing
  page, `t-pot_hostname` and `geoip_ext` in the event poll). Decided in the
  plan: `t-pot_hostname` (7.1).
- The honeycomb sprite, the arc easing and the ripple timing.
- Breakpoint fine-tuning between the three layouts.
- Kibana link format (Discover with range and filters).
