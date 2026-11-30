# Attack Map style guide

The Attack Map web UI follows the T-Pot 24.04.2 landing page
([tpotce `dev-24.04.2`, `docker/nginx/dist/html`](https://github.com/telekom-security/tpotce/tree/dev-24.04.2/docker/nginx/dist/html),
`assets/css/tpot.css`). This guide describes the current state and the rules for extending
it. The design rationale and the original mockups are in
[the redesign spec](superpowers/specs/2026-11-27-webui-redesign-design.md) and
[its mockup sources](superpowers/specs/2026-11-27-webui-redesign/src/README.md). Where the
spec and this guide differ, this guide holds.

Where the styles live:

| What | File |
|---|---|
| Tokens, components, layout, breakpoints | [`static/app.css`](../static/app.css) |
| Map overlays (attack canvas, sensor hives) | [`static/map.css`](../static/map.css) |
| Protocol families and their colours | [`static/families.mjs`](../static/families.mjs), mirrored in [`tpot_catalog.py`](../tpot_catalog.py) |
| Country shading and heat ramp | [`static/choropleth.mjs`](../static/choropleth.mjs) |
| Arcs and their timing | [`static/attack-renderer.mjs`](../static/attack-renderer.mjs) |
| Widget grid and placement | [`static/ui/widget-layout.mjs`](../static/ui/widget-layout.mjs) |
| Basemap style | [`tools/styles/generate_styles.mjs`](../tools/styles/generate_styles.mjs) → `static/styles/dark.json` ([BASEMAP.md](BASEMAP.md)) |
| Icons | the inline SVG sprite at the top of [`static/index.html`](../static/index.html) |

## 1. Principles

- **One dark theme.** Black water, deep-petrol land, magenta as the brand and focus colour.
  There is no light theme.
- **The landing page's language, not a new one.** Its tokens, fonts, round controls, hairlines
  and row style come over 1:1. New components are built from them.
- **Colour carries meaning, never alone.** A protocol family is a colour, and the label,
  protocol name or port always shows with it.
- **The map comes first.** Panels are translucent, keep to the edges and never cover the
  header, the filter pill or each other on purpose.
- **Calm by default.** Motion is short, eases in and stops for reduced motion.

## 2. Tokens

Defined once in `:root` of `static/app.css`. Use the custom property, never the hex value.

| Token | Value | Used for |
|---|---|---|
| `--ink` | `#000000` | page, water, menu panels |
| `--deep` | `#010E15` | land, handle and cell interiors |
| `--comb` | `#1C000E` | hover, pressed buttons, active chips, selected rows |
| `--comb-lit` | `#38001D` | hairlines, panel borders, honeycomb, empty share bars |
| `--wax` | `#67003A` | reputation pills, icon boxes |
| `--magenta` | `#E20074` | brand, live state, focus ring, grid overlay, the band curve |
| `--rose` | `#E89BC2` | icons of external links |
| `--petrol` | `#014463` | control borders (buttons, menus, tabs, handles) |
| `--key` | `#5B9CC4` | IP addresses, links |
| `--mist` | `#97B4D3` | labels, notes, secondary numbers |
| `--glass` | `#ECEFF9` | text |
| `--ash` | `#A2A2AD` | inactive, fallback pill border |
| `--dim-ash` | `#7A7A85` | the "Other" family |
| `--ok` | `#3FA34D` | online state |
| `--warn` | `#F4B400` | offline or stale state |
| `--error` | `#E8453C` | errors only |
| `--veil` | `rgba(0, 0, 0, 0.8)` | panel and chip backgrounds over the map |

Layout tokens: `--header-h` 80 px, `--gutter` `clamp(16px, 4vw, 56px)` (whole pixels),
`--inset` 16 px (10 px on phones, 24 px on the wall), `--hit` 40 px (44 px for coarse
pointers and phones).

Text contrast on `--ink`: glass 18.3 : 1, mist 9.8, ash 8.3, key 7.0, magenta 4.5.

## 3. Type

- **Russo One** (`--display`): only the app name, card titles, the drawer title and the map
  failure notice.
- **Atkinson Hyperlegible Next** (`--text`, variable 200–800): everything else. Its slashed
  zero keeps `0` and `O` apart in IP addresses.
- Numbers use tabular figures (`.num`, `font-variant-numeric: tabular-nums`).
- Base 16/24 px. Common sizes: 12–13 px for pills, chips, tabs and notes; 14–15 px for rows
  and panel titles (600); 20–22 px for card and drawer titles; 56 px / 800 for the big number
  in the band. The wall mode scales these up.
- Both fonts are vendored in `static/fonts/` (OFL) and listed in `static/vendor.lock`. No
  font from a CDN, no icon font.

## 4. Icons

One inline SVG sprite in `static/index.html` (`<symbol id="i-…">`, used through
`<svg class="i"><use href="#i-…"/></svg>`). The symbols use a 16 × 16 view box, a 1.5 px
stroke, round caps and joins, and `currentColor`. Draw new icons in the same style and add
them to the sprite; never use an icon font or an image.

## 5. Protocol families

Arcs, source dots, feed pills, chips, legends and bars use twelve families instead of one
colour per service. The colour comes from `static/families.mjs` and reaches CSS only as
`--fam`; `app.css` holds no family hex values.

| Family | Id | Colour | Contrast on land | Protocols |
|---|---|---|---|---|
| Remote shell | `shell` | `#E20074` | 4.2 : 1 | SSH, Telnet, ADB |
| Web | `web` | `#5B9CC4` | 6.5 : 1 | HTTP, HTTPS |
| Files & directory | `files` | `#ECEFF9` | 17.0 : 1 | SMB, FTP, FTP-DATA, TFTP, NFS, LDAP, RPC |
| Remote desktop | `desktop` | `#E89BC2` | 9.2 : 1 | RDP, VNC |
| Databases | `data` | `#F4B400` | 10.6 : 1 | MySQL, SQL, PostgreSQL, Redis, MongoDB, Elasticsearch, Memcached, Oracle |
| ICS, IoT & medical | `ics` | `#3FA34D` | 6.1 : 1 | IEC 104, SCADA, Industrial, Modbus, MQTT, DICOM, HL7, IPMI, IPP, JetDirect |
| Mail | `mail` | `#A77CFF` | 6.5 : 1 | SMTP, SMTPS, POP3, POP3S, IMAP, IMAPS, Email |
| Network services | `network` | `#35C8BC` | 9.4 : 1 | DNS, NTP, SNMP, DHCP, SSDP, CHARGEN, WINS |
| VPN & Proxy | `vpn` | `#FF805A` | 7.9 : 1 | PPTP, IPsec, SOCKS |
| Voice & Messaging | `voice` | `#65B7F0` | 8.9 : 1 | SIP, IRC, XMPP |
| Containers & Cloud | `cloud` | `#D8BD55` | 10.5 : 1 | Docker, Kubernetes |
| Other | `other` | `#7A7A85` | 4.6 : 1 | everything unmapped |

Contrast is the WCAG ratio against `--deep` (land); against water it is higher.

Rules:

- The feed, cards and popups still show the exact protocol and port; the family is the
  colour of its pill.
- "Other" arcs are thinner (1.25 px instead of 2 px) and have no glow, so the mapped families
  stand out.
- The service-type legend fills from the bottom right: the most frequent family sits at the
  bottom right, next to the map's bottom edge, and the shares decrease leftwards and then row by
  row upwards. The bottom row is always filled first, so the remainder sits on top and no row
  hangs in the air. The drawer and the phone sheet read the same order from the left, largest
  first. Before the first numbers arrive, and on a tie, the family listed first (Remote shell)
  comes first.
- **Adding a protocol:** add its port to `PORT_MAP` in `tpot_catalog.py`, the protocol to one
  family in `_FAMILY_PROTOCOLS` there, the same entry to `FAMILY_BY_PROTOCOL` in
  `static/families.mjs`, and to `tests/fixtures/family_by_protocol.json`. Each protocol belongs
  to exactly one family; the tests keep the three tables equal.
- **Adding a family** is a design change: pick a hue that is at least 4.5 : 1 on land and
  clearly apart from its neighbours for the common colour-vision deficiencies (the spec,
  section 6.9, describes the check), and add it to `FAMILIES` on both sides.

## 6. Components

### Header

The landing page's `.top`: the magenta Telekom T in the corner (as high as the brand line,
not a link), then the brand "T-Pot | Attack Map" in Russo One 28 px, centred between the
logo and the range menu (in wall mode: the range text); only "T-Pot" links back to the
landing page. Then the menus and round buttons, right-aligned, in this order: range menu,
layers menu, **Filter** pill (only while filters are active), Arrange widgets, Customize
layout, sound, analysis drawer, wall mode, settings. Below 1024 px the layout tools move into
the "more" menu; below 768 px the header has two rows and the brand sits next to the logo.

The name is never cut. When room gets tight, the header gives way in this order:

- the version goes when the filter pill appears and below 1366 px;
- the range and layers menus are narrower (160 and 140 px) below 1536 px;
- the pill hides its "Filter" label below 1440 px;
- with the pill between 1280 and 1439 px, the clock shows only the time;
- between 1024 and 1279 px, the round buttons sit closer together; with the pill, they move
  into the "more" menu.

### Buttons and menus

- **Menu button / round icon button:** height `--hit`, fully rounded, 1 px `--petrol` border,
  `--ink` background, 15 px / 600. Icon buttons are square (`width: --hit`) with a `--mist`
  icon. Hover, open, `aria-pressed="true"` and `aria-expanded="true"` all show a `--magenta`
  border on `--comb`.
- **Menu and popover panels:** `--ink`, 1 px `--petrol` border, radius 10 px, 6 px padding,
  shadow `0 16px 40px rgba(0, 0, 0, 0.7)`, 8 px below their button. Items (`.mi`) are a
  grid of glyph, name and check mark with radius 6 px; a note sits under the name.
- Only one menu or popover is open at a time; Esc closes it and returns focus to its button.

### Panels and widgets

- `.panel`: absolute over the map, 1 px `--comb-lit` border, radius 10 px, `--veil`
  background with `backdrop-filter: blur(6px)`, shadow `0 16px 40px rgba(0, 0, 0, 0.6)`.
- `.panel-head`: title 15 px / 600 (13 px in the small analysis widgets on the map), then
  the panel's controls; the fold button is a small round icon button at the right.
- Panels have no footer; the header and the band already show the range and the data's state.
- A sub-head inside a small widget on the map (Countries, Services): 12 px / 700 in `--mist`.

### Rows and lists

- **Rank rows** (Top panel, drawer, cards): 30 px high, subgrid columns, hover `--comb`, the
  row that matches the map selection gets `--comb` and a 2 px magenta bar on its left.
- **Share bars:** 4 px, radius 2 px, `--comb-lit` track and a `--fam` (or magenta) fill whose
  width is `--share`.
- **Feed rows:** 28 px high; time, flag, country, IP (`--key`), protocol pill, reputation
  pill, honeypot (600) and sensor (`--mist`).

### Pills, chips and tabs

- **Protocol pill (`.proto`):** 22 px high, 1 px `--fam` border, a 6 px `--fam` dot,
  12 px / 700, protocol and port.
- **Reputation pill (`.rep`):** 1 px `--wax` border, fully rounded, 13 px.
- **Family chip (`.chip`):** 30 px high, `--veil` on a `--comb-lit` border, a glowing 10 px
  `--fam` dot; switched off it shows only a ring, shown alone (`.solo`) it gets a `--fam`
  border on `--comb`.
- **Tabs:** 28 px pills with a `--petrol` border and `--mist` text; the selected tab has a
  `--magenta` border on `--comb` in `--glass`.

### Overlays

- **Toast:** centred at the top of the map, 40 px pill, `--petrol` border, `--veil`.
- **Popup and card:** the panel style, 360 px wide popups; key/value lists with `--mist`
  keys; links in `--key` with a `--petrol` underline that turns magenta on hover.
- **Analysis drawer:** fixed at the right below the header, `--ink`, a `--comb-lit` hairline
  on its left, title in Russo One 22 px.

## 7. Layout

| Width | Layout |
|---|---|
| ≥ 1600 px | desktop; Top panel open, feed 768 px, the band's four facts in one row |
| 1280–1599 px | desktop; the band's facts go two by two so the curve keeps its room |
| 1024–1279 px | tablet; Top panel starts collapsed, feed 512 px |
| 768–1023 px | tablet; layout tools in the "more" menu, the band's facts under the number |
| < 768 px | phone; two-row header, bottom sheet (Live, Countries, Sources, More) |
| wall mode (`f`, `?kiosk`) | big type, `--gutter` 64 px, `--inset` 24 px, no menus; the band's facts in one row from 1800 px, two by two from 1280 px, under the number on tablets |

Free widget layouts exist only from 768 px up; phone and wall layouts stay fixed.

The untouched Top panel shows whole rows only. When the legend below leaves it less room, it
drops its last rows (down to three) rather than cut one.

Stacking order: map overlays (arcs 2, hives 3, map popups 4) < widget grid overlay 8 <
panels and widgets 10 < popups on the stage 11 < toast 12 < the widget being dragged 13 <
band 20 < drawer and phone sheet 25 < header 30 < menus and popovers 40.

## 8. Widgets

- **Names:** every widget has one name, kept in `WIDGET_NAMES`
  ([`static/ui/widget-layout.mjs`](../static/ui/widget-layout.mjs)). Customize layout, the
  heading on the map, the heading in the drawer and the labels of the fold, move and resize
  controls all use it as it is. A name never repeats the range, which the header shows. Text
  after " · " is added only where it tells something new: the tab on screen in the Top panel
  ("Top lists · Countries"), the honeypots hit in the drawer.

  | Widget | Name |
  |---|---|
  | Top panel | Top lists |
  | Feed | Live attacks |
  | Legend | Service types |
  | Analysis | Attacks over time, Top sources, Countries and services, Attacks per service type, Attacks per honeypot, Attacks by hour (UTC) |

- **Grid:** every widget sits on a 16 px grid (`WIDGET_GRID`); its position and size are
  whole cells. While arranging, the grid shows as magenta lines (16 px cells, a stronger
  line every 64 px).
- **Edges:** 16 px margin to the stage, 28 px at the bottom to clear the map attribution. A
  widget near the right or bottom edge docks to it.
- **Placement:** a newly shown widget opens on free space with 8 px air to the others and the
  map controls; only when there is none does it take the spot with the least overlap.
- **No overlap:** widgets never cover each other or the map controls.
  - Dragged or resized, with the mouse or the arrow keys, a widget stops before its neighbour
    (8 px air, one cell on the grid) and slides along its edge.
  - A stored layout, a smaller window or a neighbour that grows or unfolds can make widgets
    meet. Then the widgets placed by hand give way, in this order: the analysis widgets, the
    legend, the feed, the Top panel.
  - A widget that gives way first gets smaller where it is. If that is not enough, it moves to
    the nearest free place at its size, then at its smallest. If needed, the analysis widgets
    are laid out again together.
  - This changes only the screen; the stored sizes come back once there is room. An untouched
    widget keeps its docked place.
  - Widgets are not put down under the country card, but they do not move away when it opens.
  - Only when the stage has no room for everything does the widget that gives way cover as
    little as it can.
- **Size follows content:** a widget shows as many rows as fit and stops growing once all of
  its content shows (ten Top rows, twelve sources, ten countries and ten services, every
  family, seven honeypots). Charts stretch with it.
- **Columns adapt instead of stretching:**
  - The live feed's country and honeypot/sensor columns grow to their full length and the feed
    stops at 992 px. Narrower (container queries on the feed), it drops whole columns: first
    the reputation, then honeypot and sensor, then the country name; the flag stays. The
    smallest feed is 400 px.
  - In the Top panel (368–640 px) the name column is as wide as the longest name and the share
    bars take the rest.
  - Countries and services stand side by side from 400 px of inner width (the widget opens at
    448 px) and one above the other when narrower; both lists always show the same number of
    rows.
- **Analysis drawer:** its widgets always use the full width and their natural height; they can
  be reordered and folded, not resized.
- **Handles:** while arranging, "Move" and "Resize" are small `--deep` buttons with a `--petrol`
  border; "Move" sits in the widget's head, "Resize" in its bottom right corner.
- The layout is saved under the LocalStorage key `attack-map-widget-layout`.

## 9. The map

- **Basemap:** one dark style generated from an allowlist by `tools/styles/generate_styles.mjs`:
  water `--ink`, land `--deep`, borders `--petrol`, labels `--mist`. The tiles are local
  (PMTiles). The honeycomb shows only on the sea: it is a background pattern under the opaque
  land (`sea_honeycomb`), and only inland water (lakes) gets an `--ink` fill, without the comb.
  A background pattern is looked up at draw time, so no tile can miss it.
- **Country shading:** a ramp from `#010E15` through `#1C000E`, `#38001D` and `#55002F` to
  `#73003F`, by the square root of a country's count relative to the largest; the selected
  country is magenta.
- **Density heatmap ("Source focus"):** muted plum, from transparent through
  `rgba(128, 73, 102, 0.48)` to `#A26584`, at opacity 0.62 in Heatmap and 0.43 in Mixed.
  Source dots keep their family colour and get a thin dark outline while the heatmap shows,
  so origins stay readable.
- **Source dots** have an invisible 44 px hit area (`SOURCE_HIT_RADIUS` 22); the nearest
  visible source wins.
- **Arcs:** 2 px in the family colour with a 12 px glow; they travel in 700 ms and live for
  1.4 s, at most 300 at once. With reduced motion each event is a short static flash (600 ms).
- **Sensors:** magenta hexagon hives (48 px) with a label and a ripple when attacks arrive
  (at most one every 2 s); a click opens the sensor's summary.
- **Globe:** turns slowly from west to east (1.5° per second) after 30 s without input and
  stops on any drag, zoom, click, selection, Pause or reduced motion. Switching between globe
  and flat map shows the whole world in the new view, as Reset view does.

## 10. Motion

- Arcs ease in, new feed rows fade in (0.35 s), the live ring fills until the next poll,
  loading lists pulse as skeletons.
- `prefers-reduced-motion` and the "Reduce motion" setting (`.reduce-motion`) switch off all
  CSS animations and transitions, the globe spin and the arc travel.
- A hidden tab draws nothing and does not catch up on its return.

## 11. Accessibility

- Focus: `:focus-visible` draws a 3 px magenta outline with a 3 px offset; never remove it.
- Targets are at least `--hit` (40 px, 44 px for touch); small map targets get invisible hit
  areas.
- Every control has a visible label or an `aria-label`; toggles use `aria-pressed`, menus
  `aria-expanded`, tabs a roving tabindex. Rows are buttons.
- Colour is never the only cue (see section 5); text meets 4.5 : 1.
- Keyboard: see the key table in the [README](../README.md). Keys are ignored while typing.

## 12. Rules for code

- **CSP:** no inline scripts or styles. Changing values (positions, sizes, `--fam`, `--share`)
  are set as custom properties through the CSSOM (`setVar` in `static/ui/dom.mjs`).
- **No HTML sinks:** build DOM with `h()` and `textContent`; never `innerHTML` with data.
- **No hex values for families in CSS**; use `--fam` from `families.mjs`.
- New colours become tokens in `:root` first, and only when the landing palette has nothing
  that fits.
- After changing CSS or JavaScript, run `python3 update_hashes.py`; after changing vendored
  files or modules, also `tools/vendor_frontend.sh --write-lock` and
  `python3 update_hashes.py --check-vendor`. `tools/check_all.sh` must end with "ALL GREEN".
