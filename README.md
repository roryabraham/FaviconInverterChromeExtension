# Favicon Inverter

Chrome extension (Manifest V3) that inverts dark favicons so tab icons stay readable on dark browser themes.

## Install

1. Clone this repo.
2. Open `chrome://extensions` → enable **Developer mode**.
3. Click **Load unpacked** and select this directory.

No build step — `manifest.json` and `content.js` are loaded as-is.

## Tuning

Darkness detection knobs are static fields on `DarkHeuristic` in `content.js`.

**Logging:** Set `Log.debug = true` at the top of `content.js` (inside the `Log` class) to enable verbose `[Dark Favicon]` logs in the **page** DevTools console. Default is off for performance.

## Limitations

Icons on cross-origin hosts require that server's CORS headers to allow `fetch()`. Many CDNs don't, so some favicons won't be replaced.

## License

Personal use. No license file included.
