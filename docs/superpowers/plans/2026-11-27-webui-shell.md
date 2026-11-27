# WebUI shell Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Bootstrap dashboard is replaced by a UI in the T-Pot 24.04.2 style:
- a header with range and layers menus, tool buttons and the clock
- the band with the Pulse numbers and the curve
- a Top panel with tabs, a live feed, and family chips that are legend and filter in one
- a country card, an attacker popup and a source card
- an analysis drawer with search
- wall mode, tablet and phone layouts
- a settings popover with sound and reduced motion

The numbers come from the Pulse (Plan A); the map is driven through `window.AttackMapCore` (Plan B). At the end the old UI files are gone.

**Architecture:**
- `static/index.html` (new), `static/app.css` (tokens and components, ported from the mockups' `mock.css`), `static/app.mjs` (the entry point; wiring only), and `static/ui/*.mjs`, one concern each.
- Two kinds of UI modules:
  - **model modules** are pure (no DOM, no `window`) and tested with `node --test`;
  - **view modules** build DOM through `ui/dom.mjs` and touch `document` only inside functions, so Node can still import them. The smoke test covers them.
- One store (`ui/state.mjs`) holds range, layers, filters, selection, pause, view, wall mode and panel state. Views subscribe to it. The URL and the stored settings are written from it.
- Data flow: `ui/socket.mjs` → `app.mjs`:
  - `Pulse` → the Pulse store → band, Top panel, chips, drawer, card, and `AttackMapCore.setCountryCounts` for the selected range;
  - `Traffic` → session, cache, rate, feed, sound, and `AttackMapCore.traffic`.
- `map.js` keeps only the map. Its socket, dashboard calls, old popups and theme switch go in Task 5.

**Tech Stack:**
- Plain ES modules, no build step
- CSS custom properties; an inline SVG sprite; own SVG charts
- Web Audio; IndexedDB with LocalStorage fallback
- `node:test` (Node 24.20.0 baseline); Playwright Chromium for the smoke test

**Spec:** `docs/superpowers/specs/2026-11-27-webui-redesign-design.md`, sections 6 (all), 7.3 (client side), 7.4, 8, 9 and 10, and decisions 1, 3, 4, 7, 8, 10 and 11 in section 11. Mockups: `docs/superpowers/specs/2026-11-27-webui-redesign/` (PNGs) and its `src/` (HTML, `assets/mock.css`, `assets/mock.js`, `assets/shell.js`).

Order between the plans:
- Plan A (`2026-11-27-pulse-backend.md`) and Plan B (`2026-11-27-map-core.md`) must be done first.

## Global Constraints

- **Plans A and B are merged.** `Traffic` carries `family`; demo mode sends `Pulse` for all three ranges; `static/families.mjs`, `static/live-filter.mjs` and `window.AttackMapCore` exist with the API of Plan B Tasks 6 and 7.
- **The CSP stays byte-identical.** Copy the `<meta http-equiv="Content-Security-Policy">` line of today's `static/index.html` verbatim.
  - In `static/app.mjs` and `static/ui/`: no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `setAttribute('style', …)` or `style.cssText`. Task 2 adds a `check_all.sh` grep for them; Task 5 extends it to `style="` and `on…="` in `index.html`.
  - Wire strings (from `Traffic`, `Pulse`, the URL, the cache) reach the DOM only as text, through `ui/dom.mjs`.
  - Dynamic sizes and colours go through CSSOM custom properties: `el.style.setProperty('--share', '41%')`.
- **Links and images built from data** come from two helpers only:
  - `kibana.mjs` (a fixed `/kibana/app/discover` prefix; the value validated per field, then encoded);
  - `flagSrc` in `format.mjs` (`static/flags/<ISO>.svg` for `/^[A-Z]{2}$/`, else `static/flags/XX.svg`).
- **Family colours** come from `families.mjs` and reach CSS as `--fam` through CSSOM. `app.css` holds the §6.1 tokens and no family hex values.
- **Text and numbers:** UI text in English, as the landing page.
  - Numbers `toLocaleString('en-US')` (`412,857`).
  - The date `toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })` (`Fri, 27 Nov 2026`) and a 24 h `HH:MM` clock, as the landing page's `app.js` line 39.
  - `ago` and the change against the previous period as the landing page's `view.js` lines 23–29 and 74–84: `12 s ago`, `4 min ago`, `3 h ago`, `2 days ago`; `+6 %`, `−3 %`, `±0 %`, `new` (no previous, total > 0), `–` (both 0).
- **Old and new UI.** Tasks 1–4 only add files; the old UI stays the page. Task 5 switches `index.html` to the new UI. The old files stay on disk but unused until Task 12 deletes them.
- **Wiring of new modules.**
  - `vendor.lock`: Task 2 adds `add_glob(static, "ui/*.mjs", "local", "repository source", "-")` and `"app.mjs"` to the local-modules loop of `tools/vendor_frontend.sh`, so every UI module is picked up by `--write-lock`.
  - `index.html`: a module gets `<link rel="modulepreload" href="static/ui/x.mjs" integrity="sha384-pending">` in the task where `app.mjs` first imports it.
  - Tests: Task 2 replaces the explicit `node --test` file list in `tools/check_all.sh` with `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs`.
- **Locks and hashes**, as in Plan B:
  - after changing a file listed in `static/vendor.lock`: `VENDOR_LEGACY_DONE=1 sh tools/vendor_frontend.sh --write-lock`, then `.venv/bin/python update_hashes.py --check-vendor`;
  - after changing a file with an `integrity` attribute in `index.html`: `.venv/bin/python update_hashes.py`, then `.venv/bin/python update_hashes.py --check`.
- **Test commands.**
  - JS units: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs`
  - Python: `.venv/bin/python -m unittest discover tests`
  - Smoke: `PYTHON=.venv/bin/python node tools/e2e/smoke.mjs` (needs `tools/check_all.sh --bootstrap` and `tools/fetch_basemap.sh --preset dev-ci` once)
  - Everything: `tools/check_all.sh`
- **Smoke step names and order.** Plan B's map steps keep their numbers (3–11). The UI steps added here are `U1` … `U21`, so the two sets never collide.
  - UI steps on page 1 run in number order after step 9 and before the closing step 4 checks (third-party requests, CSP violations, page errors) and `page.close()`, so those checks cover them.
  - Steps marked "new page" or "new context" open their own page and assert no CSP violations and no page errors themselves.
- **Test hook.** `app.mjs` publishes `window.__ui` (like `__choropleth` and `__attackRenderer`):

```js
dispatch(msg)          // runs the socket's message handler
state()                // the store's state
pulse(range)           // -> { pulse, receivedAt } | null
skew(ms)               // shifts the UI clock (stale checks); 0 resets
cacheKind()            // 'indexeddb' | 'localstorage' | 'memory'
cacheRecent(n)         // -> Promise<Traffic[]>
relayout()             // Task 7: re-measures the panels and re-sends AttackMapCore.setPadding
wallRotate()           // Task 9
soundsPlayed()         // Task 11
```

- **Commit trailer.** Every commit ends with `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`.

## Review Focus

1. **Wire strings in the DOM.** Examples:
   - `"honeypot": "<img src=x onerror=alert(1)>"`, `"country": "<b>x</b>"`, `"tpot_hostname": "\"><svg onload=1>"`
   - `"iso_code": "../../x"`, a Pulse `top_sources[].ip` of `javascript:alert(1)`
   - `?honeypot=<script>` in the URL

   Every string is shown as text; flags fall back to `XX`; a link exists only for values that pass the Kibana validation. The tests: the `check_all.sh` grep (Task 2), `dom.test.mjs` (Task 5) and smoke `U8` (Task 6).
2. **A Pulse the UI cannot trust, or an old one.** Examples:
   - missing or wrongly typed fields (`"total": "12"`, `"slots": null`, negative counts), an unknown `range`
   - no Pulse for three times its `every`; a range with zero attacks

   Bad fields show `–`, never `NaN` or `undefined`. A stale range turns the live pill to "offline" and dims the numbers, in wall mode too. Zero attacks show "No attacks in the last minute". The tests: `pulse-view.test.mjs` (Task 3), smoke `U6` (Task 5) and `U19` (Task 9).
3. **Old and broken stored state.** Examples:
   - `?range=7d&layers=<x>&only=evil&country=USA&src=1.2.3.4<script>&port=0`
   - legacy `attack-map-settings` with `shadingMode`, `choroplethEnabled: false` or `theme`; `sidePanelCollapsed`; corrupted JSON; a storage that throws on `getItem` or `setItem`
   - cache records in the old dashboard shape

   Invalid values fall back to defaults, legacy values migrate once, nothing throws. The tests: `state.test.mjs`, `settings.test.mjs` (Task 2), `cache.test.mjs` (Task 4) and smoke `U5` (Task 5).
4. **Degraded browsers.** No WebGL, no IndexedDB, no storage at all, no `AudioContext`, no clipboard.
   - Without WebGL the band, Top panel, feed and cards keep working; a feed or Sources row opens the source card, because there is no popup.
   - The cache falls back from IndexedDB to LocalStorage to memory; sound and "Copy IP" turn into no-ops.

   The tests: `cache.test.mjs` (Task 4), `sound.test.mjs` (Task 11) and smoke step 10 (Tasks 5–7).
5. **Keyboard and focus.**
   - Shortcuts are ignored while typing and with Ctrl, Meta or Alt; space on a focused button presses the button.
   - Esc closes menu or settings, then popup, then card, then drawer, then wall mode.
   - Menus, the settings popover and the drawer return focus to their button; tabs use a roving tabindex; hit targets are at least 40 px (44 px on touch).

   The tests: `keys.test.mjs` (Task 2), smoke `U1` (Task 5), `U18` (Task 8), `U20` (Task 10) and `U21` (Task 11).

## File Structure

| File | Responsibility |
|---|---|
| `static/index.html` (rewritten in Task 5) | CSP, the icon sprite, the static skeleton of every region, script tags |
| `static/app.css` (new) | tokens, fonts, base, components and the three layouts |
| `static/app.mjs` (new) | the entry point: store, socket, dispatch, wiring of the views, `window.__ui` |
| `static/ui/format.mjs` | numbers, shares, change, `ago`, date and clock, `flagSrc` |
| `static/ui/state.mjs` | defaults, URL parse and write, the store, `filterOf` |
| `static/ui/settings.mjs` | stored settings: load, migrate, save |
| `static/ui/keys.mjs` | keyboard shortcuts and the Esc order |
| `static/ui/pulse-view.mjs` | Pulse sanitising and store, staleness, band model, Top rows, family shares, country detail, source info |
| `static/ui/charts.mjs` | SVG path data for curve, area, sparkline; axis ticks |
| `static/ui/rate.mjs` | the "≈ N / min" rate |
| `static/ui/session.mjs` | what this browser saw: per IP and per country |
| `static/ui/search.mjs` | search classification and results |
| `static/ui/kibana.mjs` | Discover links |
| `static/ui/cache.mjs` | the event cache (IndexedDB `TPotAttackCache`, LocalStorage `tpot_attack_cache`, memory) |
| `static/ui/dom.mjs` | safe element builder, icons, flags |
| `static/ui/socket.mjs` | WebSocket with backoff and heartbeat |
| `static/ui/menu.mjs` | the menu-button pattern (port of the landing page's `menu.js`) |
| `static/ui/header.mjs`, `band.mjs`, `feed.mjs`, `chips.mjs`, `popup.mjs`, `top-panel.mjs`, `card.mjs`, `drawer.mjs`, `wall.mjs`, `sheet.mjs`, `settings-popover.mjs`, `sound.mjs` | one view each |
| `static/map.js` | loses socket, `Stats`, dashboard calls, old popups, theme switch and bottom-panel sync (Task 5) |
| `static/fonts/`, `static/licenses/`, `static/images/favicon.png` | the two landing fonts, their OFL texts, the T-Pot favicon |
| `tools/vendor_frontend.sh`, `static/vendor.lock`, `tools/check_all.sh`, `update_hashes.py` targets | vendoring, lock, checks |
| `tools/styles/generate_styles.mjs` | `THEMES = { dark }` (Task 12) |
| `tools/e2e/smoke.mjs` | the checks named in each task |
| `tests/js/ui/*.test.mjs` (new) | unit tests of the model modules |

Deleted in Task 12: `static/dashboard.js`, `static/cache-bridge.js`, `static/index.css`, `static/bootstrap.min.css`, `static/chart.umd.js`, `static/fontawesome/`, Inter, JetBrains Mono and `static/fonts/fonts.css`, `static/styles/light.json`, `static/basemaps/sprites/v4/light*`, and the licence files of Bootstrap, Chart.js, Font Awesome, Inter and JetBrains Mono.

---

### Task 1: Landing fonts, favicon and the base stylesheet

**Files:**
- Create: `static/fonts/atkinson-hyperlegible-next-wght.woff2`, `static/fonts/russo-one-v16-latin-regular.woff2`, `static/images/favicon.png`
- Create: `static/licenses/atkinson-hyperlegible-next-OFL-1.1.txt`, `static/licenses/russo-one-OFL-1.1.txt`
- Create: `static/app.css`
- Modify: `tools/vendor_frontend.sh`, `static/vendor.lock`

**Interfaces:**
- Pins in `tools/vendor_frontend.sh`, next to the others:
  - `TPOTCE_COMMIT=9efac144f8841fd97537a44acdf2bca242c6a553` (tpotce `dev-24.04.2`)
  - `GOOGLE_FONTS_COMMIT=5026800714d07231937d92eb4cceabf06e05d74e`
- Sources:

| File | Source |
|---|---|
| both `.woff2` | `telekom-security/tpotce@TPOTCE_COMMIT:docker/nginx/dist/html/assets/fonts/` (48,188 and 7,368 bytes) |
| `favicon.png` | `…/assets/icons/favicon.png` (15,824 bytes) |
| `atkinson-hyperlegible-next-OFL-1.1.txt` | `…/assets/fonts/OFL-atkinson-hyperlegible-next.txt` |
| `russo-one-OFL-1.1.txt` | `google/fonts@GOOGLE_FONTS_COMMIT:ofl/russoone/OFL.txt` (tpotce ships none for Russo One) |

- `do_fonts` keeps the Inter and JetBrains Mono part until Task 12 and gains the two landing fonts. `do_licenses` fetches the two OFL texts; the favicon goes into `do_fonts` too (one tpotce fetch block). Use `raw.githubusercontent.com/<repo>/<commit>/<path>` like the other fetches.
- `do_write_lock`:
  - pass `TPOTCE_COMMIT` and `GOOGLE_FONTS_COMMIT` into the Python environment;
  - `add_glob(static, "fonts/atkinson-*", "vendored", f"telekom-security/tpotce@{E['TPOTCE_COMMIT'][:8]} (landing assets)", "-")`, the same for `fonts/russo-one-*` and `images/favicon.png`;
  - `lic_src` gains the two OFL files with their sources.
- `static/app.css`, first part:
  - the §6.1 tokens as custom properties, with the landing names: `--ink`, `--deep`, `--comb`, `--comb-lit`, `--wax`, `--magenta`, `--rose`, `--petrol`, `--key`, `--mist`, `--glass`, `--ash`, `--dim-ash`, `--ok`, `--warn`, `--error`;
  - layout tokens: `--header-h: 80px`, `--gutter: clamp(16px, 4vw, 56px)`, `--hit: 40px` (44 px under `@media (pointer: coarse)`);
  - the two `@font-face` rules of the landing `tpot.css` lines 5–19, with `url("fonts/…")`;
  - base: ink page, glass text, Atkinson Hyperlegible Next, `.num { font-variant-numeric: tabular-nums; }`, `:focus-visible { outline: 3px solid var(--magenta); outline-offset: 3px; }`, `.sprite` (zero size, absolutely positioned, `overflow: hidden`), `.visually-hidden`, `[hidden] { display: none !important; }`;
  - `@media (prefers-reduced-motion: reduce)` and `.reduce-motion` both switch off animations and transitions;
  - the breakpoints, as comments the later tasks fill: desktop ≥ 1280, tablet 768–1279, phone < 768.
- Port the token block, the frame (`mock.css` from line 100) and the header section (from line 109) of `docs/superpowers/specs/2026-11-27-webui-redesign/src/assets/mock.css`. Later tasks port their own sections.

- [ ] **Step 1: Pin and fetch**

Run: `sh tools/vendor_frontend.sh --fonts --licenses`
Expected: the five new files exist; the font sizes are 48,188 and 7,368 bytes; no existing file changes.

- [ ] **Step 2: Write `static/app.css` (first part)**

- [ ] **Step 3: Refresh and check the lock**

Run: `VENDOR_LEGACY_DONE=1 sh tools/vendor_frontend.sh --write-lock && .venv/bin/python update_hashes.py --check-vendor && sh -n tools/vendor_frontend.sh`
Expected: PASS; `vendor.lock` lists the five files with their tpotce or google/fonts sources.

- [ ] **Step 4: Commit**

```bash
git add static/fonts/atkinson-hyperlegible-next-wght.woff2 static/fonts/russo-one-v16-latin-regular.woff2 \
        static/images/favicon.png static/licenses/atkinson-hyperlegible-next-OFL-1.1.txt \
        static/licenses/russo-one-OFL-1.1.txt static/app.css tools/vendor_frontend.sh static/vendor.lock
git commit -m "feat: landing fonts, favicon and the base stylesheet"
```

---

### Task 2: Format, state and URL, settings, keys

**Files:**
- Create: `static/ui/format.mjs`, `static/ui/state.mjs`, `static/ui/settings.mjs`, `static/ui/keys.mjs`
- Create: `tests/js/ui/format.test.mjs`, `state.test.mjs`, `settings.test.mjs`, `keys.test.mjs`
- Modify: `tools/vendor_frontend.sh` (the `ui/*.mjs` glob and `app.mjs`), `tools/check_all.sh` (the node line and the new grep step), `static/vendor.lock`

**Interfaces:**

```js
// format.mjs
export function fmt(n)               // finite -> '412,857'; else '–'
export function share(count, total)  // -> '41.5 %' | '<0.1 %' | '–'  (one decimal)
export function change(now, before)  // -> { text, sign }: '+6 %' | '−3 %' | '±0 %' | 'new' | '–'
export function ago(ms)              // -> '12 s ago' | '4 min ago' | '3 h ago' | '2 days ago'; negative -> '0 s ago'; non-finite -> '–'
export function dateLine(d)          // 'Fri, 27 Nov 2026'
export function clock(d)             // '13:42'
export function timeOfDay(d)         // '13:42:07'
export function flagSrc(iso)         // 'static/flags/DE.svg'; anything else -> 'static/flags/XX.svg'
export function cap(s, n = 128)      // String(s ?? ''), control characters removed, cut to n characters; '' for objects
```

```js
// state.mjs
export const RANGES = ['24h', '1h', '1m'];
export const LAYERS = ['mixed', 'countries', 'heatmap', 'lines'];
export const VIEWS = ['flat', 'globe'];
export const DEFAULTS;   // frozen: { range:'24h', layers:'mixed', families:null, country:null, src:null, port:null,
                         //   honeypot:null, sensor:null, view:'flat', kiosk:false, paused:false, drawer:false,
                         //   card:null, popup:null, topTab:'countries', bandFolded:false, topCollapsed:false }
export function parseUrl(search)               // -> partial state with valid keys only
export function toSearch(state)                // -> '' | '?range=1h&layers=heatmap&only=shell'
export function initialState({ url, settings }) // DEFAULTS <- settings (range, layers, bandFolded, topCollapsed) <- URL
export function filterOf(state)                // -> raw filter for AttackMapCore.setFilter and matches(), or null
export function createStore(initial)           // { get(), set(patch), subscribe(fn) -> unsubscribe }
```

- URL keys: `range`, `layers`, `only` and `off` (comma lists of family ids), `country`, `src`, `port`, `honeypot`, `sensor`, `view`, `kiosk`.
  - `only` wins over `off`. `only=none` means every chip off (`families: []`).
  - `kiosk` counts when present with no value, `1` or `true`.
  - The filter keys are validated by `normalizeFilter` from `../live-filter.mjs`, so the URL and the map share one rule.
- `toSearch` writes keys in the order above and leaves out defaults. It writes `only` when the selection has three or fewer families, otherwise `off` with the missing ones.
- `createStore.set` ignores a patch that changes nothing; subscribers get `(state, changedKeys)`; a throwing subscriber is logged and the others still run.

```js
// settings.mjs
export const SETTINGS_KEY = 'attack-map-settings';
export const SOUNDS = ['beep', 'notification', 'alert', 'retro_videogame'];
export const SETTINGS_DEFAULTS; // { soundAlerts:false, alertSound:'beep', soundFamilies:null, reduceMotion:'auto',
                                //   range:'24h', layers:'mixed', bandFolded:false, topCollapsed:null }
export function loadSettings(storage)           // never throws; storage may be null or throw
export function saveSettings(storage, settings) // known keys only; -> boolean; swallows quota and security errors
```

Migration in `loadSettings`, done once and then saved in the new shape:

| Stored | Becomes |
|---|---|
| `shadingMode` `mixed`, `choropleth`, `heatmap`, `off` | `layers` `mixed`, `countries`, `heatmap`, `lines` |
| `choroplethEnabled: false` without a valid `shadingMode` | `layers: 'lines'` |
| key `sidePanelCollapsed` = `'true'` / `'false'` | `topCollapsed: true` / `false`; the key is removed |
| key `theme`, key `bottomPanelHeight`, `shadingMode`, `choroplethEnabled` | removed |
| `soundAlerts`, `alertSound` | kept |

`topCollapsed: null` means "not chosen": collapsed on tablets, open on desktops (Task 10).

```js
// keys.mjs
export function keyAction(ev)  // -> 'wall' | 'pause' | 'drawer' | 'search' | 'globe' | 'band' | 'escape' | null
export function escapeStep(ui) // ui = { menu, settings, popup, card, drawer, wall } booleans -> the first open one in that order | null
```

`keyAction` maps `f`, space, `d`, `/`, `g`, `b` and Escape. It returns `null`:
- with Ctrl, Meta or Alt, during IME composition, or on auto-repeat;
- when the target is an `input`, `textarea`, `select` or `[contenteditable]` (Escape still counts);
- for space when the target is a `button`, an `a`, or has the role `button`, `tab`, `menuitemradio`, `switch` or `option`.

`check_all.sh`:
- the node step runs `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs`;
- a new step "No HTML sinks in the UI" fails on any hit of `grep -rnE "innerHTML|outerHTML|insertAdjacentHTML|document\.write|setAttribute\(['\"]style|style\.cssText" static/app.mjs static/ui/` (missing paths are fine).

- [ ] **Step 1: Write the failing tests**

`format.test.mjs`:
- `fmt` gives `412,857`, and `–` for `NaN`, `'12'`, `null`, `Infinity`
- `share(1, 2000)` is `<0.1 %`; `share(415, 1000)` is `41.5 %`; a total of 0 gives `–`
- `change` matches the landing page: (106, 100) `+6 %`, (97, 100) `−3 %` (U+2212), (100, 100) `±0 %`, (5, 0) `new`, (0, 0) `–`
- `ago`: 12 s, 4 min, 3 h, 47 h → `47 h ago`, 49 h → `2 days ago`
- `dateLine(new Date(2026, 10, 27))` is `Fri, 27 Nov 2026`; `clock` pads to `09:05`
- `flagSrc('de')`, `'DEU'`, `'../x'`, `null` all give the `XX` path except `'DE'`
- `cap` removes `\u0000`–`\u001f` and `\u007f`, cuts to n, and gives `''` for `{}`

`state.test.mjs`:
- `parseUrl('?range=7d&layers=<x>&only=evil&country=USA&src=1.2.3.4<script>&port=0&view=moon')` gives `{}`
- `parseUrl('?range=1h&only=shell,web&country=de&kiosk')` gives `{ range:'1h', families:['shell','web'], country:'DE', kiosk:true }`
- `only` wins over `off`; `off=other` gives the six other families; `only=none` gives `[]`
- round trip: `parseUrl(toSearch(s))` equals the URL part of `s` for a handful of states; `toSearch(DEFAULTS)` is `''`
- `initialState`: the URL beats the settings (`range` from both)
- `filterOf` gives `null` for defaults and `{ families:['shell'], port:22 }` for those keys
- the store: no-op patches do not notify; `changedKeys` lists only real changes; a throwing subscriber does not stop the next one

`settings.test.mjs` uses a Map-backed fake storage and one that throws:
- defaults for an empty storage, for `'{not json'`, and for a storage whose `getItem` throws
- `{ shadingMode: 'choropleth' }` → `layers: 'countries'`; `{ choroplethEnabled: false }` → `layers: 'lines'`
- `sidePanelCollapsed = 'true'` → `topCollapsed: true` and the key is gone; `theme` and `bottomPanelHeight` are gone
- `alertSound: 'nope'` → `'beep'`; `soundFamilies: ['shell','evil']` → `['shell']`; `reduceMotion: 'x'` → `'auto'`
- `saveSettings` writes only known keys and returns `false` instead of throwing on `QuotaExceededError`

`keys.test.mjs`:
- each key maps to its action; `F` with Shift still maps to `wall`
- Ctrl+`d`, Meta+`f`, Alt+`g`, `isComposing` and `repeat` give `null`
- `d` in an `input` gives `null`; Escape in an `input` gives `escape`
- space on a `button` or `[role=tab]` gives `null`; space on `body` gives `pause`
- `escapeStep` follows menu → settings → popup → card → drawer → wall

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/js/ui/*.test.mjs`
Expected: FAIL with `Cannot find module`.

- [ ] **Step 3: Implement the four modules; update `vendor_frontend.sh` and `check_all.sh`; refresh the lock**

- [ ] **Step 4: Run the tests**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && .venv/bin/python update_hashes.py --check-vendor && sh -n tools/check_all.sh`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add static/ui tests/js/ui tools/vendor_frontend.sh tools/check_all.sh static/vendor.lock
git commit -m "feat: UI model modules for formatting, state and URL, settings and keys"
```

---

### Task 3: Pulse view, charts, rate, session, search, Kibana

**Files:**
- Create: `static/ui/pulse-view.mjs`, `charts.mjs`, `rate.mjs`, `session.mjs`, `search.mjs`, `kibana.mjs`
- Create: `tests/js/ui/pulse-view.test.mjs`, `charts.test.mjs`, `rate.test.mjs`, `session.test.mjs`, `search.test.mjs`, `kibana.test.mjs`
- Modify: `static/vendor.lock`

**Interfaces:**

```js
// pulse-view.mjs
export const RANGE_META; // per range: { name, title, short, before, every, listsEvery, slotSec } (Plan A's range table)
//   24h: 'last 24 hours', 'Attacks in the last 24 hours', '24 h', '24 h before', 15, 60, 1800
//   1h:  'last hour',     'Attacks in the last hour',     '1 h',  '1 h before',  10, 30, 60
//   1m:  'last minute',   'Attacks in the last minute',   '1 min','1 min before', 4, 10, 2
export function sanitizePulse(msg)       // -> a clean Pulse or null
export function createPulseStore()       // { put(msg, receivedAt) -> boolean, get(range) -> { pulse, receivedAt } | null, clear() }
export function isStale(entry, now)      // true without entry, or when now − receivedAt > 3 × every × 1000
export function bandModel(entry, now)    // see below
export function tabsFor(pulse)           // ['countries','sources','services','honeypots'] + 'sensors' when sensors.length > 1
export function topRows(pulse, tab, limit = 10) // -> rows, see below
export function familyShares(pulse)      // -> 7 entries in FAMILY_IDS order: { id, label, count, share }
export function countryDetail(pulse, iso) // -> { iso, name, count, share, previous, change, slots, previousSlots, services, sources, honeypots } | null
export function sourceInfo(pulse, ip)    // -> { rank, count, iso, country, rep } | null
```

- **`sanitizePulse`** returns `null` for a non-object, a `type` other than `Pulse` or a range outside `RANGES`. Otherwise:
  - counts become integers ≥ 0, or `null` when not finite or negative;
  - `slots` and `previous_slots` become arrays of such counts, or `[]`;
  - `every` must be a positive number, else it becomes `RANGE_META[range].every`;
  - `at`, `lists_at` and `latest` become millisecond numbers or `null`;
  - list entries with a missing key field are dropped, and strings pass through `cap`;
  - `details` keeps only keys matching `/^[A-Z]{2}$/`; `demo` becomes a boolean.
- **`bandModel`** returns `{ title, total, change, latest, sources, honeypots, honeypotsKnown, empty, emptyText, stale, demo, slots, previousSlots }`:
  - every number is already formatted (`'–'` when `null`);
  - `empty` when `total === 0`, with `emptyText` `No attacks in the last minute` (with the range's name);
  - `latest` is `ago(now − latest)`.
- **Top rows:**

| Tab | Row |
|---|---|
| countries | `{ key: iso, iso, label: name, count, share }` |
| sources | `{ key: ip, ip, iso, label: ip, note: country, rep, count, share }` |
| services | `{ key: port, port, protocol, family, label: 'SSH 22', count, share }` |
| honeypots | from `types`: `{ key: name, label: name, count, share, slots }` |
| sensors | `{ key: name, label: name, count, share, lat, lon, latest }` |

  `share` is `count / total` of the Pulse.

```js
// charts.mjs
export function sharedMax(a, b)                  // max over both series, at least 1
export function linePath(values, w, h, { max, pad = 2 } = {}) // 'M0 38.5L…'; one decimal; [] -> ''
export function areaPath(values, w, h, opts)     // the line closed along the bottom edge
export function endPoint(values, w, h, opts)     // { x, y } of the last value | null
export function axisTicks(range, atMs, count)    // -> [{ x: 0..1, label }], last one { x: 1, label: 'now' }
```

Ticks every 6 h for 24h, every 15 min for 1h, every 15 s for 1m, on round local times.

```js
// rate.mjs
export function createRate({ windowMs = 60000, now = Date.now } = {}) // { add(t), perMinute(t) -> integer, clear() }
```

`perMinute` counts the window. During the first window after `clear()` or creation it extrapolates `count × 60000 / elapsed` once at least 10 s have passed (before that, the plain count).

```js
// session.mjs
export function createSession({ maxIps = 5000 } = {})
// { add(traffic), ip(ip) -> { count, first, last, iso, country, rep, family, protocol, port, honeypot, sensor } | null,
//   country(iso) -> { iso, name, count, services, sources, honeypots } | null, ips() -> string[], clear() }
```

The least recently seen IP is evicted above `maxIps`. Country aggregates keep their top 10 per list.

```js
// search.mjs
export function search(query, { pulse, session, regionName }) // -> up to 8 { kind, value, label, note }
// kind: 'country' | 'source' | 'port' | 'honeypot' | 'sensor'
```

- An IPv4 or IPv6 shape gives one `source` result: known from the Pulse or the session (with its note), else the note `not seen · open in Kibana`.
- Two letters give the ISO country; text matches country names from `pulse.countries`, then `regionName(iso)` (the UI passes `Intl.DisplayNames(['en'], { type: 'region' })`).
- A number 1–65535 gives a `port`; a protocol name (`ssh`) gives a `port` result for each matching `pulse.services` row.
- Names match `types` (honeypots) and `sensors`, case-insensitive prefix first, then substring.

```js
// kibana.mjs
export const KIBANA_FIELDS = { country: 'geoip.country_code2', src: 'src_ip', port: 'dest_port', honeypot: 'type', sensor: 't-pot_hostname' };
export function discoverUrl(kind, value, range) // -> string | null
```

- The value must pass: country `/^[A-Z]{2}$/`; src the `normalizeFilter` IP rule; port 1–65535; honeypot and sensor `/^[A-Za-z0-9._-]{1,64}$/`. Anything else gives `null`, and the UI shows no link.
- The URL is `/kibana/app/discover#/?_g=(time:(from:now-<range>,to:now))&_a=(dataSource:(dataViewId:'logstash-*',type:dataView),query:(language:kuery,query:'<q>'))` with `<range>` `24h`, `1h` or `1m` and `<q>` = `encodeURIComponent(field + ':"' + value + '"')`.

- [ ] **Step 1: Write the failing tests**

- `pulse-view`:
  - `sanitizePulse` turns `{ type:'Pulse', range:'24h', total:'12', slots:null, sources:-3, countries:[{ iso:'DE', count:5 }, { count:2 }], details:{ de:{}, DE:{} } }` into `total: null`, `slots: []`, `sources: null`, one country, `details` with `DE` only
  - `sanitizePulse({ type:'Pulse', range:'7d' })` and `sanitizePulse('x')` give `null`
  - the store keeps one entry per range and rejects junk
  - `isStale` at 3 × every + 1 ms is `true`, at 3 × every is `false`
  - `bandModel` with `total: 0` is `empty` with `No attacks in the last minute` for `1m`; with `total: null` every number is `–`
  - `tabsFor` hides Sensors for one sensor and shows it for two
  - `topRows(p, 'services')` labels `SSH 22`; shares add up for a full list
  - `familyShares` always has seven entries; unknown ids in `families` are ignored
  - `countryDetail` is `null` for a country outside `details` and complete for one inside
- `charts`: a flat zero series sits on the bottom edge; `linePath([0, 10], 100, 50, { max: 10 })` is `M0 48L100 2`; `areaPath` ends with `Z`; the last tick is `now` at `x: 1`; 24h ticks fall on multiples of 6 h
- `rate`: with a fake clock, 30 events in 60 s give 30; 10 events in the first 20 s give 30; events older than the window drop out
- `session`: counts per IP and last-seen; eviction of the oldest IP above `maxIps`; `country('CN')` sums services by port
- `search`: `1.2.3.4` gives one source with the Kibana note; `de` gives Germany; `germ` gives Germany; `22` gives one port; `ssh` gives the SSH service rows; `cow` gives Cowrie; an empty query gives `[]`
- `kibana`: the exact URL for `('country', 'DE', '24h')`; `null` for `('honeypot', 'a"b')`, `('src', 'javascript:alert(1)')`, `('port', 0)` and an unknown kind

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/js/ui/*.test.mjs`
Expected: FAIL with `Cannot find module` for the six new modules.

- [ ] **Step 3: Implement the six modules; refresh the lock**

- [ ] **Step 4: Run the tests**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && .venv/bin/python update_hashes.py --check-vendor`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add static/ui tests/js/ui static/vendor.lock
git commit -m "feat: UI model modules for the Pulse, charts, rate, session, search and Kibana links"
```

---

### Task 4: The event cache module

**Files:**
- Create: `static/ui/cache.mjs`, `tests/js/ui/cache.test.mjs`
- Modify: `static/vendor.lock`

**Interfaces:**

```js
export const CACHE_DB = 'TPotAttackCache', CACHE_STORE = 'attacks', CACHE_VERSION = 1;
export const CACHE_LS_KEY = 'tpot_attack_cache';
export const RETENTION_MS = 24 * 60 * 60 * 1000, MAX_EVENTS = 10000;
export function toRecord(traffic, now)  // -> the stored record
export function toTraffic(record)       // -> a Traffic-shaped message | null
export async function openCache({ indexedDB, localStorage, now = Date.now, cleanupEveryMs = 300000 } = {})
// -> { kind: 'indexeddb' | 'localstorage' | 'memory', add(traffic), recent(n) -> Promise<Traffic[]> (newest first), clear(), close() }
```

- **Same stores as today**, so existing caches survive:
  - IndexedDB `TPotAttackCache` version 1, store `attacks` (`keyPath: 'id'`, `autoIncrement`, indexes `timestamp`, `source_ip`, `honeypot`), created in `onupgradeneeded` exactly as `dashboard.js` lines 55–88 do;
  - LocalStorage `tpot_attack_cache` = `{ events: [], lastCleanup, version: 1 }`.
- **`toRecord`** keeps every `Traffic` field and adds `source_ip` (= `src_ip`, for the index), `timestamp` (= `now`) and `cached_at`.
- **`toTraffic`** reads new records and the old dashboard shape (`updateDashboardState` in `map.js`):

| Traffic field | Read from, in order |
|---|---|
| `src_ip` | `src_ip`, `source_ip`, `ip` |
| `iso_code` | `iso_code`, `country_code` |
| `src_lat`, `src_long` | `src_lat`, `source_lat`; `src_long`, `source_lng`, `source_long` |
| `dst_lat`, `dst_long` | `dst_lat`, `destination_lat`; `dst_long`, `destination_lng`, `destination_long` |
| `dst_port` | `dst_port`, `destination_port`, `port` |
| `dst_ip` | `dst_ip`, `destination_ip` |
| `ip_rep` | `ip_rep`, `reputation`, `ip_reputation` |
| `family` | `familyOf(record)` |

  Strings pass `cap`; a record without a source IP gives `null`.
- **Limits as today:** 24 h retention, `MAX_EVENTS` 10,000; IndexedDB trims once its approximate count passes 110 % of the cap; LocalStorage slices to the cap on every write; cleanup on open (before the first read) and every `cleanupEveryMs`.
- **Fallbacks:** IndexedDB missing, blocked or failing → LocalStorage; LocalStorage missing or throwing → memory (same limits). A write that fails later (quota) switches to memory and logs once. Nothing throws to the caller.

- [ ] **Step 1: Write the failing tests**

All with `indexedDB: undefined` and a fake LocalStorage; IndexedDB is covered by smoke `U12` (Task 6).
- `a legacy dashboard record reads as Traffic`: the full `updateDashboardState` shape gives the right `src_ip`, `iso_code`, coordinates, `dst_port`, `ip_rep` and `family`
- `a record without a source IP is skipped`
- `localStorage fallback stores, returns newest first and keeps 24 h`: with a fake clock, an event older than 24 h is gone after cleanup
- `the cap holds`: 10,050 adds keep 10,000
- `corrupted localStorage JSON is reset, not thrown`
- `setItem throwing QuotaExceededError switches to memory`: `kind` becomes `memory`, `add` and `recent` keep working
- `no storage at all gives a memory cache`
- `clear empties the store`

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/js/ui/cache.test.mjs`
Expected: FAIL with `Cannot find module`.

- [ ] **Step 3: Implement `cache.mjs`; refresh the lock**

- [ ] **Step 4: Run the tests**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && .venv/bin/python update_hashes.py --check-vendor`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add static/ui/cache.mjs tests/js/ui/cache.test.mjs static/vendor.lock
git commit -m "feat: event cache module compatible with the dashboard's stores"
```

---

### Task 5: The switch: new page, socket, header and band

**Files:**
- Rewrite: `static/index.html`
- Create: `static/app.mjs`, `static/ui/dom.mjs`, `static/ui/socket.mjs`, `static/ui/menu.mjs`, `static/ui/header.mjs`, `static/ui/band.mjs`
- Create: `tests/js/ui/dom.test.mjs`, `tests/js/ui/socket.test.mjs`
- Modify: `static/map.js`, `static/app.css` (header, band, stage, controls, failure panel, live and demo pills, attribution), `tools/check_all.sh` (the `index.html` part of the sink grep), `tools/e2e/smoke.mjs`, `static/vendor.lock`

**Interfaces:**

```js
// dom.mjs
export function h(tag, props = {}, ...children) // -> Element
//   props: { className, text, attrs, on, ns }
//   attrs allowlist: id, role, aria-*, data-*, title, type, alt, tabindex, hidden, disabled, value, for, name,
//     placeholder, autocomplete, spellcheck, target, rel, width, height, viewBox, d, href, src, datetime;
//   href only '#…', '/' or a string starting with '/kibana/'; src only a flagSrc() result; anything else is dropped
//   children: Node | string | number (-> text node) | null | false (skipped) | arrays (flattened)
export function icon(name, className = '')     // <svg class="i …" aria-hidden="true"><use href="#i-name"></use></svg>
export function flagImg(iso)                   // <img class="flag" src=flagSrc(iso) alt="" width="20" height="15">
export function clear(node)
export function setVar(el, name, value)        // el.style.setProperty(name, String(value))
```

```js
// socket.mjs
export function backoffDelay(attempt)          // 1000 · 2^attempt, at most 30000
export function connect({ url, onMessage, onState, WebSocketImpl = globalThis.WebSocket,
                          timers = globalThis, doc = globalThis.document, silenceMs = 60000 })
// -> { close() }; onState('connecting' | 'open' | 'closed')
```

- Messages are parsed with `JSON.parse`; bad JSON and non-objects are dropped with one warning.
- Any close not caused by `close()` reconnects after `backoffDelay(attempt++)`; `attempt` resets on open.
- No message for `silenceMs` while open closes the socket and reconnects. A Pulse arrives every 4–15 s while someone watches, so silence means trouble.
- When the page becomes visible and the socket is not open, it reconnects at once with `attempt` reset.
- It replaces the fixed 60 s retry of today's `map.js`.

`menu.mjs` exports `createMenu(root, onPick)` → `{ open(), close(focus), set(value) }`, a module port of the landing page's `menu.js` (same keyboard rules, one menu open at a time, pointerdown outside closes).

**`index.html`:**
- `<html lang="en">`; the CSP line verbatim; `<title>Attack Map · T-Pot</title>`; `<link rel="icon" href="static/images/favicon.png">`
- stylesheets with integrity: `maplibre-gl.css`, `map.css`, `app.css`
- modulepreload links for Plan B's graph, `families.mjs`, `live-filter.mjs`, and the UI modules `app.mjs` imports in this task
- `<body class="app">`, in this order:
  - the icon sprite `<svg class="sprite" aria-hidden="true">` with one `<symbol id="i-<name>">` per entry of `ICONS` in `src/assets/mock.js` (clock, layers, chevron, check, sound, mute, drawer, wall, sliders, plus, minus, target, globe, flat, pause, play, close, ext, filter, copy, search, up, down, left, trend, bolt, pin, hex, book, keyboard). `hex` keeps `fill-rule="evenodd"`.
  - `header.top#top`: brand (`<a href="/">T-Pot</a>`, `.app-name` "Attack Map", `.version` "24.04.2"), `#range-menu` and `#layers-menu` (markup of `shell.js` `rangeMenu` and `layersMenu`, with `role="menu"`, `role="menuitemradio"`, `data-value` `24h|1h|1m` and `mixed|countries|heatmap|lines`), `.tools` with `#btn-sound`, `#btn-drawer`, `#btn-wall`, `#btn-settings`, and `<time id="clock">`
  - `section.band#band`: `#band-title`, `#live` (ring and text), `#demo-pill` (hidden), `#band-total`, the facts `#fact-change`, `#fact-latest`, `#fact-sources`, `#fact-honeypots`, `.band-chart` with `#band-curve` (svg), `.band-axis`, `#band-fold`, and `#announce` (`aria-live="polite"`, visually hidden)
  - `main.stage#stage`: `.map-container` with `#map`, `#map-failure-panel` (the same ids as today, restyled, the Font Awesome icon replaced by `#i-bolt`), `.ctl#ctl` (zoom in, zoom out, reset view, globe)
  - scripts: `<script src="static/map.js" defer integrity>`, then `<script type="module" src="static/app.mjs" integrity>`. Both are deferred in document order, so `AttackMapCore` exists when `app.mjs` runs.
- No `style="…"` and no `on…="…"` attributes. `check_all.sh` now also greps `static/index.html` for ` style="` and ` on[a-z]+="`.

**`app.mjs` in this task:**
- `settings = loadSettings(localStorage)`; `store = createStore(initialState({ url: location.search, settings }))`
- `connect({ url: (https ? 'wss:' : 'ws:') + '//' + location.host + '/websocket', … })`:
  - state → live pill and `window.webSocketConnected` (smoke step 11 waits for it);
  - `Pulse` → `pulses.put(msg, now())`; for the selected range: band render and `AttackMapCore.setCountryCounts(pulse.countries)`;
  - `Traffic` → `AttackMapCore.traffic(msg)`;
  - `msg.demo === true` → the demo pill for 15 s, as today's `markDemoData`;
  - `Stats` and unknown types are ignored.
- Store subscriptions:
  - `range` → band render (no count-up) and `setCountryCounts` with that range's Pulse;
  - `layers` → `AttackMapCore.setLayers`; `view` → `AttackMapCore.setGlobe(view === 'globe')`;
  - URL keys → `history.replaceState(null, '', location.pathname + toSearch(state))`;
  - stored keys → `saveSettings`.
- Map controls: zoom through `window.map?.zoomIn()` / `zoomOut()`; reset → `AttackMapCore.resetView()`; globe toggles `view`. `AttackMapCore.on('ready')` adds `body.map-ready` (the map fades in).
- Keys in this task: `g`, `b`, Escape (menus). `now()` is `Date.now() + skew` for `__ui.skew`.

**`header.mjs`:** binds both menus to the store, ticks the clock every second (`dateLine` and `clock`, `datetime` attribute), and sets the tool buttons' `aria-pressed` and titles. The sound, drawer, wall and settings buttons get their actions in Tasks 8, 9 and 11.

**`band.mjs`:**
- On a Pulse of the selected range, and every second: title, total, facts, curve, live pill, stale and empty states, from `bandModel`.
- The total counts up over 900 ms with an ease-out cubic, as the landing page's `setTotal`. It jumps instead on the first Pulse, after a range switch, and under reduced motion.
- Facts: change (`title` with both totals), latest attack, sources, honeypots hit (`title` "21 of 29 known honeypots hit").
- Curve in `#band-curve`: `previous_slots` as a mist line, `slots` as a magenta line over a faint area, a glass dot at the end; axis ticks positioned with `setVar(tick, '--x', …)`.
- Live pill `data-state`: `live`, `connecting`, `offline`, `paused`. Stale → `offline` and `.band.stale` (numbers dim). The ring's fill animation runs for `every` seconds (`--every`) and restarts on each Pulse.
- No Pulse yet: skeleton numbers. Empty range: the curve is replaced by the empty text.
- Fold: `b` or `#band-fold` toggles `bandFolded` → `body.band-folded`.
- `#announce` gets "412,857 attacks in the last 24 hours" at most once every 60 s.

**`map.js` loses:**
- the socket: `connectWebSocket`, `startHeartbeat`, `stopHeartbeat`, `checkConnectionHealth`, `markDemoData`, `startDataChannel` and its boot call, and the globals `webSocket`, `reconnectAttempts`, `reconnectDelay`, `heartbeatInterval`, `isReconnecting`, `connectionHealthCheck`, `lastWebSocketMessageTime`, `lastValidDataTime`, `webSocketConnected`
- `messageHandlers`, `handleStats`, `updateDashboardState` and every `window.attackMapDashboard` call. `AttackMapCore.traffic` keeps the lifecycle branch.
- the old popups: `createAttackerPopup`, `createHoneypotPopup`, `formatReputation`, `formatTimeAgo`, `getReputationClass` and their click handlers. Clicks now only emit Plan B's events.
- the theme: the `data-theme` MutationObserver, `pendingTheme`, `themeTheMapWasBuiltWith`; the map always starts with `dark`
- the `FullscreenControl` (wall mode replaces it) and the bottom-panel overlap in `applyWorldFit` and `syncMapViewportToPanel`; the fit uses the container and `setPadding` only

**`map.js` keeps** the visibility handling for the renderer (`isPageVisible`, `isWakingUp`, `renderer.clear()`), `clearMapVisuals`, the failure panel and the compact attribution. `updateMapTheme(theme)` becomes `reloadStyle()`: it loads `dark` and calls `map.setStyle(style, { diff: false })`, so the style is rebuilt in full. It is exposed as the test hook `window.__reloadStyle`.

- [ ] **Step 1: Write the failing tests**

`dom.test.mjs`, with a small fake `document` on `globalThis` (elements record attributes, listeners, children and `textContent`):
- a string child becomes a text node, even `'<b>x</b>'`
- an unknown attribute (`onclick`, `style`, `srcdoc`) is dropped
- `href: 'javascript:alert(1)'` and `href: '//evil'` are dropped; `'/kibana/app/discover#/…'` and `'#top'` are kept
- `src` that is not a `flagSrc` result is dropped
- `on: { click }` uses `addEventListener`
- `flagImg('../x')` points at `XX.svg`

`socket.test.mjs`, with a fake WebSocket class and manual timers:
- `backoffDelay` for attempts 0–6 is 1000, 2000, 4000, 8000, 16000, 30000, 30000
- open → `onState('open')`; a JSON message reaches `onMessage`; `'not json'` and `'42'` do not
- a server close schedules a reconnect after 1 s, the next after 2 s; an open resets to 1 s
- `close()` stops all reconnects
- 60 s of silence closes and reconnects
- a `visibilitychange` to visible while closed reconnects at once

Smoke, rewritten steps (page 1, before step 9):
- `8. a style reload keeps everything`: Plan B's round trip, with `await __reloadStyle()` instead of the light switch, then `map.isStyleLoaded()`. Same checks: projection `globe`, the `country-selected-line` filter holds `DE`, `choropleth` visible and `attack-heat` hidden in `countries` mode, `hasImage('honeycomb')`, `water_honeycomb` exists, then the reset.
- `10.` (no WebGL): the failure panel and `window.map === null` stay; "dashboard still receives data" becomes `#band-total` matching `/^\d{1,3}(,\d{3})*$/` within 20 s; a late `failed` listener still fires; no page errors.

New smoke steps:
- `U1. header menus work by mouse and keyboard`:
  - the brand link's `href` is `/`;
  - clicking `#range-menu .menu-button` opens it; ArrowDown moves; Escape closes it and focuses the button;
  - picking "Last hour" sets `range=1h` in `location.search`, `#band-title` "Attacks in the last hour", and `#band-total` equals `fmt(__ui.pulse('1h').pulse.total)` within 15 s;
  - picking "Last 24 hours" again clears the URL.
- `U2. the Pulse reaches the band`: within 15 s `#band-total` equals the formatted 24h total; `#live` has `data-state="live"`; `#demo-pill` is visible; `#band-curve` has two non-empty `path` elements.
- `U3. the landing fonts load`: after `document.fonts.ready`, `document.fonts.check('800 56px "Atkinson Hyperlegible Next"')` and `document.fonts.check('16px "Russo One"')` are `true`.
- `U4. b folds the band and remembers it`: `b` toggles `body.band-folded`; `JSON.parse(localStorage['attack-map-settings']).bandFolded` follows; `b` again unfolds.
- `U5. URL state round trip` (new page): `/?range=1m&layers=heatmap&view=globe&only=evil&port=0`:
  - the menu labels read "Last minute" and "Heatmap";
  - `AttackMapCore.state().layers === 'heatmap'` and `map.getProjection().type === 'globe'` after `ready`;
  - `location.search` is `?range=1m&layers=heatmap&view=globe` (the bad keys are gone).
- `U6. a stale range shows offline`: `__ui.skew(3 * every * 1000 + 2000)` → within 2 s `#live` has `data-state="offline"` and `#band` has `.stale`; `__ui.skew(0)` and the next Pulse → `live` again.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/js/ui/dom.test.mjs tests/js/ui/socket.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: the units FAIL with `Cannot find module`; the smoke FAILS at `U1` (no `#range-menu`).

- [ ] **Step 3: Implement**

Write `index.html`, `app.css` (header, band, stage, controls, failure panel, pills, attribution; port `mock.css` from lines 109, 264, 402 and 460), the five modules and `app.mjs`; trim `map.js`; update `check_all.sh`; refresh the lock and the hashes.

- [ ] **Step 4: Run the units and the smoke test**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: all pass, including steps 3–11, no CSP violations and no page errors.

- [ ] **Step 5: Commit**

```bash
git add static/index.html static/app.mjs static/app.css static/ui static/map.js tests/js/ui \
        tools/check_all.sh tools/e2e/smoke.mjs static/vendor.lock
git commit -m "feat: new page with header, band and socket; map.js keeps only the map"
```

---

### Task 6: Live feed, pause, rate, chips, filter bar and the attacker popup

**Files:**
- Create: `static/ui/feed.mjs`, `static/ui/chips.mjs`, `static/ui/popup.mjs`
- Modify: `static/app.mjs`, `static/app.css` (feed, chips, filter pill, popup; `mock.css` from lines 566, 628, 676 and 714), `static/index.html` (`#feed`, `#chips`, `#filter-bar`, `#toast`; modulepreload links for `feed`, `chips`, `popup`, `rate`, `session`, `cache`, `kibana`, `pulse-view`, `format`), `tools/e2e/smoke.mjs`, `static/vendor.lock`

**Interfaces:**
- `mountFeed(root, { onRow })` → `{ add(traffic), clear(), setRate(n), setTitleSuffix(text), setPaused(on) }`
  - Rows, newest on top: time (`timeOfDay`), flag, country, source IP (`.ip`, key colour), a protocol pill `SSH 22` in its family colour (`--fam`), honeypot, sensor. Each row is a `button` with `data-ip` and `data-family`.
  - The DOM keeps the 6 newest rows. CSS shows 5 on desktop, 3 on tablets and 6 in wall mode (`:nth-child`). New rows fade in, except under reduced motion.
  - Header: "Live attacks", the filter suffix ("· Remote shell"), "≈ 287 / min", and the Pause button (`aria-pressed`; "Pause" / "Resume").
- `mountChips(root, { store })` → `{ render(pulse) }` and `mountFilterBar(root, { store, names })` → `{ render() }`
  - One chip per family (`familyShares`): swatch, label, share. `aria-pressed` follows `state.families` (`null` = all on).
  - A click toggles that family. Alt-click or a double click shows only that family. When every chip is on again, `families` becomes `null`.
  - The filter bar shows "Showing only" and a pill per active filter, each with a ✕: the included families, the country name, the IP, `Port 22` (with the protocol when the Pulse knows it), the honeypot, the sensor. "Show all" clears every filter. Hidden without filters.
- `attackerPopup({ traffic, seen, info24h, range, actions })` → a DOM node, 360 px:
  - IP (key colour) and a reputation pill; From (flag, country); Attack (protocol pill → honeypot · sensor); Last seen (`timeOfDay` and "41 × in this session");
  - with `info24h`: "24 hours: 9,412 attacks · top source no. 1"; without: a "Kibana" link;
  - actions: "Only this source", "Kibana" (when `discoverUrl` gives a link), "Copy IP" (`navigator.clipboard.writeText`; a toast "Copied"; a no-op without clipboard).

**Wiring in `app.mjs`:**
- `cache = await openCache({ indexedDB, localStorage })`; on start the feed shows `cache.recent(6)`.
- `Traffic`: `session.add`, `cache.add`, then `AttackMapCore.traffic`. When not paused and `matches(msg, filter)`: `feed.add` and `rate.add`. Events that come in while paused are cached and counted in the session, but never replayed into the feed.
- Filter keys change → `AttackMapCore.setFilter(filterOf(state))`, `rate.clear()`, the feed suffix, the filter bar and the URL.
- Space or the Pause button → `paused` → `AttackMapCore.setPaused`, the live pill `paused`, the feed. The band keeps updating.
- `source-click` and a feed-row click → `openSource(ip)`:
  - with `AttackMapCore.sourceAt(ip)`: `AttackMapCore.openPopup(lngLat, attackerPopup(…))` and `selectSource(ip)`;
  - otherwise the source card (Task 7; until then nothing).
  - Closing the popup → `selectSource(null)` and `popup: null`.
- `info24h` is `sourceInfo` of the 24h Pulse, whatever range is selected.

- [ ] **Step 1: Write the failing smoke checks**

- `U7. the feed fills`: within 10 s `#feed-rows > *` has 1–6 children and the first `.ip` matches `/^[0-9a-f:.]+$/i`; `#feed-rate` matches `/^≈ \d/`.
- `U8. wire strings stay text`: `__ui.dispatch` a `Traffic` copied from the last demo event with `honeypot: '<img src=x onerror=alert(1)>'`, `country: '<b>x</b>'`, `tpot_hostname: '"><svg onload=1>'` and `iso_code: '../../x'`:
  - the newest row's text contains `<img src=x onerror=alert(1)>` literally;
  - `#feed-rows b` and `#feed-rows img:not(.flag)` are empty;
  - its flag `src` ends with `/XX.svg`;
  - no CSP violation and no page error.
- `U9. a family filter changes the live layer only`:
  - remember `#band-total`; Alt-click the "Remote shell" chip;
  - `AttackMapCore.state().filter.families` deep-equals `['shell']`; `location.search` has `only=shell`; `#filter-bar` shows "Remote shell";
  - after 3 s every row added since has `data-family="shell"`; `#band-total` still equals the formatted Pulse total;
  - "Show all" clears the filter and the URL.
- `U10. space pauses and resumes`: focus `body`, press space:
  - `#feed-pause[aria-pressed="true"]`, `#live[data-state="paused"]`, `AttackMapCore.state().paused === true`;
  - the first row's text stays the same for 2 s;
  - `__ui.dispatch` a Pulse with `total + 1` → `#band-total` shows it;
  - space again resumes.
- `U11. a feed row opens the attacker popup`:
  - wait for a row whose IP has `AttackMapCore.sourceAt(ip)`; click it;
  - `.am-popup` shows that IP; `AttackMapCore.state().source === ip`;
  - "Only this source" puts `src=` in the URL; Escape closes the popup; `state().source === null`; "Show all".
- `U12. the cache survives a reload`: reload; `__ui.cacheKind() === 'indexeddb'`; `(await __ui.cacheRecent(50)).length >= 10`; within 2 s of load the feed has rows.
- Step 10 (no WebGL) also checks that `#feed-rows` gets rows.

- [ ] **Step 2: Run the smoke test to verify it fails**

Run: `PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: FAIL at `U7`.

- [ ] **Step 3: Implement the three views and the wiring; refresh the lock and the hashes**

- [ ] **Step 4: Run the units and the smoke test**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add static/ui static/app.mjs static/app.css static/index.html tools/e2e/smoke.mjs static/vendor.lock
git commit -m "feat: live feed with pause and rate, family chips and filter bar, attacker popup"
```

---

### Task 7: Top panel, country card and source card

**Files:**
- Create: `static/ui/top-panel.mjs`, `static/ui/card.mjs`
- Modify: `static/app.mjs`, `static/app.css` (panels, tabs, rank rows, card; `mock.css` from lines 417, 494, 512 and 714), `static/index.html` (`#top-panel`, `#card`; modulepreload links), `tools/e2e/smoke.mjs`, `static/vendor.lock`

**Interfaces:**
- `mountTopPanel(root, { store, onRow, onHover })` → `{ render(pulse, entry, now) }`
  - 440 px wide, at the stage's inset (`mock.css` line 513). Title "Top countries · last 24 hours" (the tab and range names); a collapse button (`topCollapsed`).
  - A `tablist` from `tabsFor(pulse)` with a roving tabindex (arrows, Home, End); the tab is `state.topTab`.
  - Ten rows from `topRows`: flag or pill, name, a share bar (`--share`), count, share. Rows are buttons.
  - Footer: "updated 12 s ago · every 60 s" (`lists_at`, `RANGE_META[range].listsEvery`) and "All in the analysis `d`" (opens the drawer from Task 8; until then hidden).
- Row click, by tab:

| Tab | Action |
|---|---|
| countries | `card: { kind: 'country', iso }`, `AttackMapCore.focusCountry(iso)`, `selectCountry(iso)` |
| sources | `openSource(ip)` (popup at the dot or the source card) |
| services | `port` filter |
| honeypots | `honeypot` filter |
| sensors | `sensor` filter and `AttackMapCore.flyTo({ lng: lon, lat, zoom: 4 })` |

- Row hover previews on the map: a country row calls `selectCountry(iso)` and a source row `selectSource(ip)`; leaving the row restores the store's selection.
- `mountCard(root, { store, actions })` → `{ showCountry(model), showSource(model), hide() }`
  - The card takes the Top panel's slot, with "‹ Top lists" (back) and ✕ (close; Esc).
  - **Country card**, from `countryDetail(pulse, iso)`:
    - flag and name; attacks in the range, share of all, change against the previous period; a sparkline (current magenta, previous mist);
    - services as pills with shares; top sources with reputation and count (a click opens the source); honeypots with shares and "+ N more";
    - actions "Only <name> on the map" (the `country` filter) and "Discover in Kibana" (`discoverUrl('country', …)`, `target="_blank" rel="noopener noreferrer"`).
  - **A country outside `details`**: `session.country(iso)`, the note "From this browser session only · the full numbers are in Kibana", and the Kibana link. Without session data: "No attacks from <name> in the last 24 hours" (with the range's name).
  - **Source card**, from `sourceInfo` of the 24h Pulse: IP and reputation, flag and country, "24 hours: 9,412 attacks · top source no. 1", the popup's actions, the note "Not seen on the map in this session". `AttackMapCore.selectSource(ip)` is called too, so the ring appears if the address shows up live.
- Names: the `country-click` payload, then `pulse.countries`, then `Intl.DisplayNames(['en'], { type: 'region' })`.
- `country-click` → the country card (and `selectCountry`); `sensor-click` → what a Sensors row does.
- Padding: a `ResizeObserver` on the right-hand slot → `AttackMapCore.setPadding({ right: width + gutter })`; collapsed → `right: 0`. `__ui.relayout()` runs the same measurement on demand.
- The app owns the padding from this task on. Plan B's smoke steps 7c and 8 set their own padding, so step 8's reset calls `__ui.relayout()` instead of `setPadding({})`.
- `openSource(ip)` without a dot, and every source in FAILED, opens the source card.

- [ ] **Step 1: Write the failing smoke checks**

- `U13. the Top panel matches the Pulse`:
  - `#top-rows` has 10 rows whose counts equal the first ten `pulse.countries` counts, formatted;
  - the Sensors tab is shown exactly when `pulse.sensors.length > 1` (the demo has three sensors);
  - ArrowRight on the focused tab moves to Sources; the rows change to IPs.
- `U14. the camera keeps clear of the panel`: `AttackMapCore.state().padding.right >= 440`.
- `U15. a country click opens its card`:
  - `AttackMapCore.clear()`, then the map click on Germany from Plan B's step 6b;
  - `#card` shows "Germany"; `#top-panel` is hidden;
  - "‹ Top lists" brings the panel back; clicking again, then Escape, closes the card;
  - "Only Germany on the map" puts `country=DE` in the URL; "Show all".
- `U16. a Sources row without a dot opens the source card`: `AttackMapCore.clear()`; the Sources tab; click the first row → `#card .source-card` shows its IP and "Not seen on the map in this session".
- `U17. a Services row sets Only this service`: the Services tab; click the first row → `port=<n>` in the URL, `AttackMapCore.state().filter.port === n`, `#filter-bar` shows the port; "Show all".
- Step 10 (no WebGL): a Sources row opens the source card.

- [ ] **Step 2: Run the smoke test to verify it fails**

Run: `PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: FAIL at `U13`.

- [ ] **Step 3: Implement the two views and the wiring; refresh the lock and the hashes**

- [ ] **Step 4: Run the units and the smoke test**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add static/ui static/app.mjs static/app.css static/index.html tools/e2e/smoke.mjs static/vendor.lock
git commit -m "feat: Top panel with tabs, country card and source card"
```

---

### Task 8: Analysis drawer and search

**Files:**
- Create: `static/ui/drawer.mjs`
- Modify: `static/app.mjs`, `static/app.css` (drawer, drawer-open band; `mock.css` from lines 762, 959 and 983), `static/index.html` (`#drawer`; modulepreload links for `drawer`, `search`, `charts`), `tools/e2e/smoke.mjs`, `static/vendor.lock`

**Interfaces:**
- `mountDrawer(root, { store, chips, onPick })` → `{ open({ focusSearch }), close(), render(pulse) }`
  - `role="dialog"`, `aria-modal="false"`, `aria-labelledby` its title. It hangs below the header, 700 px wide, scrolls on its own, and the map keeps animating.
  - Opening focuses the title, or the search with `/`. Closing returns focus to `#btn-drawer`, which shows `aria-pressed`.
  - `body.drawer-open`: the band hides the curve and the honeypots fact; the right-hand slot is the drawer, so the padding follows it.
- Contents, top to bottom:
  1. "Analysis · last 24 hours" (the range name), the `d` hint, close.
  2. The search: an `input` with `role="combobox"`, `aria-controls="search-results"`, `aria-expanded`, and a `role="listbox"` of `search()` results. Arrows move, Enter picks, Escape clears and then closes. A second chips mount follows the same store.
  3. "Attacks per honeypot · 21 of 29 hit": one row per `types` entry with name, sparkline, peak per slot, total and a Kibana link.
  4. Top sources (12): IP, country, reputation pill, count, Kibana link.
  5. Two columns: Top countries | Top services.
  6. The footer "Same numbers as the T-Pot landing page."
- Picking a result:

| Kind | Action |
|---|---|
| country | the country card and `focusCountry` |
| source | `openSource(ip)` and `flyTo` its dot when there is one |
| unknown IP | no action; the result is a Kibana link |
| port | the `port` filter |
| honeypot | the `honeypot` filter |
| sensor | the `sensor` filter and `flyTo` its hive |

- `d` toggles the drawer; `/` opens it and focuses the search; `#btn-drawer` toggles it; the Top panel footer link opens it.

- [ ] **Step 1: Write the failing smoke checks**

- `U18. the drawer opens, searches and closes in Esc order`:
  - `d` → `#drawer` visible, `#btn-drawer[aria-pressed="true"]`, `.band-chart` hidden, the honeypot rows equal `pulse.types.length`, `AttackMapCore.state().padding.right >= 700`;
  - `/` focuses `#search`; typing `germ` makes the first option "Germany"; Enter opens the Germany card;
  - open the popup of a feed row (as in `U11`); Escape closes the popup, the next Escape the card, the next the drawer; focus is back on `#btn-drawer`;
  - typing `d` inside `#search` does not close the drawer.

- [ ] **Step 2: Run the smoke test to verify it fails**

Run: `PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: FAIL at `U18`.

- [ ] **Step 3: Implement the drawer and the wiring; refresh the lock and the hashes**

- [ ] **Step 4: Run the units and the smoke test**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add static/ui static/app.mjs static/app.css static/index.html tools/e2e/smoke.mjs static/vendor.lock
git commit -m "feat: analysis drawer with honeypot series, top lists and search"
```

---

### Task 9: Wall mode

**Files:**
- Create: `static/ui/wall.mjs`, `tests/js/ui/wall.test.mjs`
- Modify: `static/app.mjs`, `static/app.css` (`mock.css` from line 844), `static/index.html` (modulepreload link), `tools/e2e/smoke.mjs`, `static/vendor.lock`

**Interfaces:**

```js
export const ROTATE_MS = 15000, TOAST_MS = 4000, CURSOR_IDLE_MS = 3000, SHIFT_EVERY_MS = 240000;
export function nextTab(tabs, current)  // the next tab, wrapping; the first one for an unknown current
export function burnInOffset(tMs)       // -> { x, y }, integers in −4..4 px, constant within SHIFT_EVERY_MS, deterministic
export function mountWall({ store, top, toast }) // -> { enter(), leave(), rotate() }
```

- `?kiosk` or `f` or `#btn-wall` sets `kiosk` → `body.wall`. `f` and the button also call `document.documentElement.requestFullscreen()` when available, and leaving exits it again only if wall mode entered it. `?kiosk` does not ask for fullscreen (no user gesture).
- On entry: the toast "Wall mode · f or Esc to leave" for 4 s; the cursor hides after 3 s without pointer movement (`body.cursor-hidden`).
- CSS for `body.wall` (the mockups' `.kiosk` rules):
  - header: brand, the range as text, a large date and clock; menus and tool buttons hidden;
  - band: the total at 96 px, larger facts and curve, no fold button;
  - Top panel 480 px; feed with 6 rows and larger type; chips as a legend (`pointer-events: none`).
- The Top tab rotates every 15 s with `nextTab(tabsFor(pulse), …)`. Dots show the current tab; the footer reads "Next: Sources".
- Every 4 min the panels and the clock move by `burnInOffset` (`--shift-x`, `--shift-y`).
- Stale data shows "offline" and dims the numbers (Task 5).
- Escape leaves wall mode when nothing else is open; `kiosk` leaves the URL.

- [ ] **Step 1: Write the failing tests**

- `wall.test.mjs`:
  - `nextTab` wraps from Sensors to Countries, and from Honeypots to Countries when there is no Sensors tab
  - `burnInOffset` stays within −4..4, is equal within one 4 min window, and changes across windows
- `U19. wall mode via ?kiosk` (new page `/?kiosk` at 1920 × 1080):
  - `body.wall`; `#range-menu` and `.tools` not visible; the toast is visible, then hidden after 4.5 s;
  - the computed `font-size` of `#band-total` is `96px`; the Top panel is 480 px wide;
  - `__ui.wallRotate()` moves the selected tab from Countries to Sources;
  - `__ui.skew(…)` past 3 × every → `#live[data-state="offline"]` and `.band.stale`;
  - Escape leaves wall mode and `kiosk` leaves `location.search`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/js/ui/wall.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: the unit FAILS with `Cannot find module`; the smoke FAILS at `U19`.

- [ ] **Step 3: Implement `wall.mjs`, the CSS and the wiring; refresh the lock and the hashes**

- [ ] **Step 4: Run the units and the smoke test**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add static/ui tests/js/ui static/app.mjs static/app.css static/index.html tools/e2e/smoke.mjs static/vendor.lock
git commit -m "feat: wall mode with rotation, burn-in shift and offline state"
```

---

### Task 10: Tablet and phone layouts

**Files:**
- Create: `static/ui/sheet.mjs`, `tests/js/ui/sheet.test.mjs`
- Modify: `static/app.mjs`, `static/app.css` (the two `@media` blocks; `mock.css` from line 888), `static/index.html` (`#btn-more` and its menu, `#sheet`; modulepreload link), `tools/e2e/smoke.mjs`, `static/vendor.lock`

**Interfaces:**

```js
export const SHEET_TABS = ['live', 'countries', 'sources', 'more'];
export function sheetHeights(viewportH, headerH)  // -> { peek: 96, half: round(viewportH / 2), full: viewportH − headerH }
export function snapHeight(h, heights)            // the nearest of peek, half, full
export function mountSheet(root, { store, slots }) // -> { setHeight(name), showContent(node), restore() }
```

- **Tablet (768–1279 px):** the Top panel is 360 px; with `topCollapsed: null` it starts collapsed; the feed shows 3 rows.
- **Phone (< 768 px):**
  - the header in two rows: brand and clock; then the range menu, the layers menu and `#btn-more` (a menu with Sound, Analysis, Wall mode, Settings);
  - the band without the curve, the facts in a 2 × 2 grid, foldable;
  - map controls bottom right above the sheet, without zoom buttons;
  - a bottom sheet (`role="dialog"`, `aria-label="Live data"`) with a grab handle (a button: click cycles peek → half → full, drag snaps with `snapHeight`) and the tabs Live, Countries, Sources, More;
  - Live holds the feed in its compact form (time, flag, IP, protocol pill); Countries and Sources hold the Top lists; More holds Services, Honeypots and Sensors;
  - the chips scroll sideways.
- **Moving, not copying:** a `matchMedia('(max-width: 767px)')` listener moves the feed, the Top panel and the card into the sheet's slots, and back on the way out. Each view exists once.
- On a phone, cards and the attacker popup open as the sheet's full-height content (`showContent`) instead of floating: `openSource` passes the popup node to the sheet instead of `openPopup`. Closing restores the previous tab and height.
- Padding on a phone: `{ bottom: sheet height }`, `right: 0`.

- [ ] **Step 1: Write the failing tests**

- `sheet.test.mjs`: `sheetHeights(844, 112)` gives `{ peek: 96, half: 422, full: 732 }`; `snapHeight` picks the nearest and ties go to the larger height
- `U20. phone layout at 390 px` (new context, 390 × 844, `isMobile`, `hasTouch`):
  - `document.documentElement.scrollWidth <= 390`;
  - the brand's top is above the range menu's top (two rows); `.band-chart` is hidden;
  - `#sheet` is visible at 96 px; tapping the handle gives about 422 px; the Live tab has feed rows;
  - `#chips` has `scrollWidth > clientWidth`;
  - every visible `button` in the header and the sheet is at least 44 × 44 px;
  - the Germany map click opens the card inside `#sheet` at full height; Escape restores the sheet.
- A tablet check in `U20`'s context at 1024 × 768: the Top panel is collapsed on first load, and the feed shows 3 rows.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/js/ui/sheet.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: the unit FAILS with `Cannot find module`; the smoke FAILS at `U20`.

- [ ] **Step 3: Implement the sheet, the media blocks and the wiring; refresh the lock and the hashes**

- [ ] **Step 4: Run the units and the smoke test**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add static/ui tests/js/ui static/app.mjs static/app.css static/index.html tools/e2e/smoke.mjs static/vendor.lock
git commit -m "feat: tablet layout and phone bottom sheet"
```

---

### Task 11: Settings popover, sound and reduced motion

**Files:**
- Create: `static/ui/settings-popover.mjs`, `static/ui/sound.mjs`, `tests/js/ui/sound.test.mjs`
- Modify: `static/app.mjs`, `static/app.css`, `static/index.html` (`#settings`; modulepreload links), `tools/e2e/smoke.mjs`, `static/vendor.lock`

**Interfaces:**

```js
// sound.mjs
export const MIN_GAP_MS = 250;
export function shouldPlay({ settings, traffic, paused, visible, lastAt, now }) // -> boolean
export function createSound({ AudioContextImpl = globalThis.AudioContext ?? globalThis.webkitAudioContext })
// -> { unlock(), play(name), get played() }
```

- `shouldPlay` is true when sound is on, not paused, the page is visible, `now − lastAt >= MIN_GAP_MS`, and `familyOf(traffic)` is in `soundFamilies` (`null` = all).
- `app.mjs` asks `shouldPlay` only for events that pass the live filter.
- The four generators are ported from `dashboard.js` lines 2454–2605 with the same waveforms, frequencies, gains and timings:

| Sound | Generator |
|---|---|
| `beep` | 800 Hz sine, 0.1 s |
| `notification` | 523, 659, 784 Hz sine, 0.15 s, 50 ms apart |
| `alert` | 400, 800, 400 Hz square, 0.2 s / 3, 100 ms apart |
| `retro_videogame` | a 220 → 55 Hz square sweep over 0.3 s plus a 1.5 × harmonic 20 ms later |

- The `AudioContext` is created and resumed in `unlock()`, which runs on the first user gesture after sound is turned on. Without `AudioContext`, `play` is a no-op.
- `played` counts the sounds started (for `__ui.soundsPlayed()`).

- `mountSettings(root, { store, settings, sound, onClearCache })` → `{ open(), close() }`, anchored under `#btn-settings`:
  - `role="dialog"`, `aria-label="Settings"`; opening focuses the first control; Escape or a pointerdown outside closes it and focuses the gear.
  - Sound: a switch (`role="switch"`); the sound as a `select` (Beep, Notification, Alert, Retro video game) with a "Test" button.
  - "Play sound for": All attacks | Only these families (seven checkboxes).
  - "Reduce motion": Auto | On (radio buttons).
  - "Clear the local cache": `cache.clear()`, `session.clear()`, `rate.clear()`, `feed.clear()` and `AttackMapCore.clear()`; the toast "Local cache cleared".
  - Every change applies at once and is saved; there is no Save button.
- `#btn-sound` toggles `soundAlerts` (icon `sound` or `mute`, `aria-pressed`, title "Sound (on)" / "Sound (off)") and calls `unlock()`.
- Reduced motion: `On` → `AttackMapCore.setReducedMotion(true)` and `body.reduce-motion`; `Auto` → `setReducedMotion(false)` and the CSS media query.

- [ ] **Step 1: Write the failing tests**

- `sound.test.mjs`, with a fake `AudioContext` that records oscillators (type, frequency calls, start and stop times):
  - each of the four sounds creates the oscillators listed above
  - without `AudioContextImpl`, `play('beep')` does not throw and `played` stays 0
  - `shouldPlay` is false when off, paused, hidden, within 250 ms, or for a family outside `soundFamilies`; true otherwise
- `U21. settings apply at once`:
  - click `#btn-settings` → `#settings` is visible and holds the focus;
  - "Reduce motion: On" → `AttackMapCore.state().reducedMotion === true`, `body.reduce-motion`, and `reduceMotion: 'on'` in the stored settings;
  - turn sound on, pick "Only these families" with only "ICS, IoT & medical"; `__ui.dispatch` one `shell` and one `ics` `Traffic` 300 ms apart → `__ui.soundsPlayed()` grows by exactly 1 (Chromium allows the `AudioContext` after the click);
  - "Clear the local cache" → `#feed-rows` is empty and `(await __ui.cacheRecent(10)).length === 0` right after;
  - Escape closes the popover and focuses `#btn-settings`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test tests/js/ui/sound.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: the unit FAILS with `Cannot find module`; the smoke FAILS at `U21`.

- [ ] **Step 3: Implement both modules and the wiring; refresh the lock and the hashes**

- [ ] **Step 4: Run the units and the smoke test**

Run: `node --test tests/js/*.test.mjs tests/js/ui/*.test.mjs && PYTHON=.venv/bin/python node tools/e2e/smoke.mjs`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add static/ui tests/js/ui static/app.mjs static/app.css static/index.html tools/e2e/smoke.mjs static/vendor.lock
git commit -m "feat: settings popover, sound for chosen families, reduced motion"
```

---

### Task 12: Remove the old UI, finish vendoring and docs, visual check

**Files:**
- Delete: `static/dashboard.js`, `static/cache-bridge.js`, `static/index.css`, `static/bootstrap.min.css`, `static/chart.umd.js`, `static/fontawesome/`
- Delete: `static/fonts/InterVariable.woff2`, `InterVariable-Italic.woff2`, `JetBrainsMono-Regular.woff2`, `JetBrainsMono-Bold.woff2`, `fonts.css`
- Delete: `static/styles/light.json`, `static/basemaps/sprites/v4/light.json`, `light.png`, `light@2x.json`, `light@2x.png`
- Delete: `static/licenses/bootstrap-MIT.txt`, `chartjs-MIT.txt`, `fontawesome-LICENSE.txt`, `inter-OFL-1.1.txt`, `jetbrains-mono-OFL-1.1.txt`
- Delete: `static/images/honeypot-marker.svg`, if `grep -rn honeypot-marker static tools tests` finds nothing after Plan B
- Modify: `static/map.js` (the dormant restore contract: `realProcessRestoredAttack`, `restoreMarkerData`, `pendingRestored`, the `processRestoredAttack` stub in `installSafeGlobals`; and `getProtocolColor` if unused)
- Modify: `tools/styles/generate_styles.mjs` (`THEMES = { dark: "dark" }`, the header comment), `tools/vendor_frontend.sh`, `static/vendor.lock`, `README.md`, `.github/copilot-instructions.md`

**Interfaces:**
- `tools/vendor_frontend.sh`:
  - drop the pins `BOOTSTRAP_VERSION`, `CHARTJS_VERSION`, `FONTAWESOME_VERSION`, `INTER_TAG`, `JBMONO_TAG`, and `do_legacy` with its `--legacy` option;
  - `do_fonts` keeps only the landing fonts and the favicon, and writes no `fonts.css`;
  - `do_basemap_assets` copies only the `dark*` sprites;
  - `do_licenses` and `lic_src` drop the five licences;
  - in `do_write_lock`, the `LEGACY_DONE` branch drops the Bootstrap, Chart.js, Font Awesome, Inter, JetBrains Mono and `fonts.css` entries; the flags stay; the pre-WP8 legacy branch drops the names of files that no longer exist.
- `README.md`: the UI section (header, band, Top panel, feed, chips and filters, cards, drawer, wall mode with `?kiosk`, phone), the keyboard table, the URL keys, the settings, and the removed light theme.
- `.github/copilot-instructions.md`: the frontend part describes `index.html`, `app.css`, `app.mjs`, `static/ui/` (model and view modules, the no-HTML-sink rule), the Pulse in the UI and the cache module. It drops `dashboard.js`, the light theme, the bottom panel, IndexedDB in `dashboard.js`, and the Bootstrap and Font Awesome assets.

- [ ] **Step 1: Delete, then prove nothing points at the deleted files**

Run: `grep -rnE "dashboard\.js|cache-bridge|index\.css|bootstrap|chart\.umd|fontawesome|InterVariable|JetBrainsMono|fonts\.css|light\.json|data-theme" static tools tests update_hashes.py`
Expected: no hits outside `static/licenses/` and comments that describe history.

- [ ] **Step 2: Regenerate and check**

Run: `(cd tools/styles && node generate_styles.mjs && node generate_styles.mjs --verify) && VENDOR_LEGACY_DONE=1 sh tools/vendor_frontend.sh --write-lock && .venv/bin/python update_hashes.py && .venv/bin/python update_hashes.py --check && .venv/bin/python update_hashes.py --check-vendor`
Expected: PASS; `static/styles/dark.json` unchanged; the lock has no entry for a deleted file.

- [ ] **Step 3: Update the docs**

- [ ] **Step 4: Run the full suite**

Run: `tools/check_all.sh`
Expected: `check_all: ALL GREEN (dev mode)`.

- [ ] **Step 5: Visual check against the mockups**

Start `.venv/bin/python AttackMapServer.py --demo --demo-seed 42 --port 1234` and take Playwright screenshots after 20 s:

| Viewport | Page | Compare with |
|---|---|---|
| 1600 × 900 | `/` | `m1-map.png` |
| 1600 × 900 | `/` with the Germany card open | `m2-detail.png` |
| 1600 × 900 | `/` with the drawer open | `m3-analysis.png` |
| 1920 × 1080 | `/?kiosk` | `m4-wall.png` |
| 390 × 844 | `/` | `m5-phone.png` |

The numbers differ (demo data); layout, type, colours, spacing and the map look must match. Fix differences in `app.css`, re-run Step 4, and keep the screenshots out of the repository.

- [ ] **Step 6: Commit**

```bash
git add -A static tools tests README.md .github/copilot-instructions.md
git commit -m "chore: remove the old dashboard UI, light theme and their assets; docs for the new UI"
```
