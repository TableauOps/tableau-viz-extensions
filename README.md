# Tableau Viz Extensions

A small collection of [viz extensions](https://help.tableau.com/current/pro/desktop/en-us/dashboard_extensions.htm)
for Tableau — extensions that render inside a worksheet on the Marks card.

Each one is built with **React + Babel in the browser**, so there's **no build step
and no toolchain**: serve the folder over HTTP and point Tableau at the manifest.

## Extensions

| Extension | What it does |
|-----------|--------------|
| [**KPI Card**](kpi-card/) | A configurable KPI card with a trend chart, period-over-period comparison, year-over-year overlay, auto-insight narrative, and one-click style presets. |

## Quick start

Each extension folder is self-contained. To run one:

1. Serve the extension's folder over HTTP (each folder has a `serve.bat` for Windows,
   or use `python -m http.server 1111`).
2. In a Tableau worksheet, on the **Marks card**, click ▾ → **Add Extension** →
   **My Extensions**, and pick that extension's `.trex` file.

See the README inside each extension folder for full instructions.

## Requirements

- Tableau Desktop / Server / Cloud **2023.1+** (Extensions API 1.12).
- A local static file server (Python or Node) to host the files during development.

## License

[MIT](LICENSE).
