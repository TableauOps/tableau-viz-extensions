# KPI Card — Tableau Viz Extension

A configurable KPI card with a trend chart and period-over-period comparison.
It's a **viz extension** (lives inside a worksheet on the Marks card), built with
React + Babel-in-the-browser, so there's **no build step** — just serve the files.

## What's in here

| File | What it is |
|------|------------|
| `kpi-card.trex` | The manifest you add to Tableau |
| `index.html` | The card itself |
| `configure.html` | The settings dialog |
| `extension.jsx` | Data plumbing (reads the worksheet, builds the series) |
| `kpi-card.jsx` | The card UI / chart rendering |
| `tableau-config.jsx`, `configure.jsx` | The configure dialog UI |
| `styles.css` | Styling |
| `tableau.extensions.1.latest.js` | Tableau's Extensions API (bundled so it runs offline) |

## Run it (Tableau Desktop)

1. **Serve this folder** on `localhost:1111`. Easiest: **double-click `serve.bat`**
   (Windows) and leave the window open. It uses Python or Node if you have either.

   Prefer to do it by hand? From inside the folder:
   ```
   python -m http.server 1111
   ```
   (Any static server works. If you use a different port, change the `<url>` in
   `kpi-card.trex` to match.)

2. In Tableau, open a **worksheet**. On the **Marks card**, click the dropdown ▾ →
   **Add Extension** → **My Extensions** → pick `kpi-card.trex`.

3. Assign encodings on the Marks card:
   - **Value** → the measure you want as the headline number
   - **Time** → a date field (drives the trend chart)
   - **Detail** → optional (e.g. a prior-period flag for comparison)

4. Right-click the extension → **Configure** to set number format, date grain,
   comparison mode, and pick a style preset (Executive / Trend+YoY / Distribution /
   Labeled / Minimal).

## Notes

- Requires Tableau **2023.1+** (manifest `min-api-version` 1.12).
- The `?v=N` query string on the `.jsx` `<script>` tags in the HTML files is a
  cache-buster — Tableau's embedded webview caches hard. Bump the number after any
  edit so it reloads the new code.
- `tableau.extensions.1.latest.js` is bundled locally so nothing needs the network.
  You can swap it for the CDN copy if you prefer a smaller folder.
