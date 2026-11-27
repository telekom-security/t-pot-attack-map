# Mockup sources

The HTML, CSS and JS behind the PNG mockups one level up (`../m0-components.png` …
`../m5-phone.png`). The PNGs are the reference rendering; these files are kept so the
implementation can reuse the component styles (`assets/mock.css`), the icon paths
(`ICONS` in `assets/mock.js`) and the header and band markup (`assets/shell.js`).

They are design material, not shipped code: they use inline styles and `innerHTML`,
which the real UI must not (see the plans in `docs/superpowers/plans/`).

## Rebuilding the rendering

Large or third-party inputs are not committed. To open the pages locally, put these
next to the files in `assets/`:

- `assets/world.js`: `python3 gen_world.py ../../../../../static/data/countries.geojson > assets/world.js`
- `assets/fonts/`: the two landing-page fonts from `static/fonts/` (after Plan C Task 1)
- `assets/flags/`: the needed SVGs from `static/flags/`
