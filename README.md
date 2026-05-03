# Dark favicon (conditional invert)

Chrome extension (Manifest V3) that checks each page’s declared favicons (`<link rel="…icon…">`). If the icon looks **mostly dark** (after sampling pixels on a canvas), it replaces those links with an **inverted** PNG `data:` URL so the tab icon stays readable on **dark browser themes**. If the icon is already light or balanced, it leaves the page’s favicon unchanged.

## Install (unpacked)

1. Clone or copy this folder.
2. Open `chrome://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose this directory.
5. Reload tabs where you want favicons re-evaluated after code changes.

There is no build step: `manifest.json` and `content.js` are loaded as-is.

## How it works

- A **content script** runs at **`document_idle`** on **all** `http` and `https` pages (see [`manifest.json`](manifest.json)).
- For each matching `<link>`, it resolves the icon URL, **`fetch`es** it, decodes with **`createImageBitmap`** or an **`Image`** fallback (for SVGs that fail the bitmap path), then runs a **luminance heuristic** on a downscaled copy of the icon.
- If the opaque samples are sufficiently **dark**, it draws the icon to a canvas with **`filter: invert(1)`** and sets `link.href` to a **`data:image/png`** result (avoids many CSP issues with arbitrary icon hosts).
- SVG URLs that cannot be decoded may fall back to the same path with **`.png`** instead of **`.svg`** (e.g. GitHub’s assets).
- **`MutationObserver`** on `document.head` debounces re-runs when icon links change.

## Limitations

- **Cross-origin icons:** The script only sees what the page can **`fetch()`**. Icons on the **same origin** as the page usually work. Icons on other hosts require that server’s **CORS** headers to allow reading the response; many CDNs do not, so some sites will not get a replacement (check the page console for `[Dark Favicon]` messages if debug logging is on).
- **Heuristic:** “Mostly dark” is approximate; very colorful or noisy icons may be classified oddly. Adjust constants in `FaviconDarkHeuristic` if needed (see below).

## Debugging and tuning

All logging is gated by **`FaviconLog.debug`** in [`content.js`](content.js). Set it to `false` to silence logs.

Each pass logs under a collapsed **`[Dark Favicon] Pass (initial|dom-change) · /path`** group in the **page** DevTools console (inspect the tab, not the service worker).

Darkness detection knobs live on **`FaviconDarkHeuristic`** (same file): `DARK_LUM_MAX`, `DARK_FRACTION_MIN`, `MIN_OPAQUE_SAMPLES`, `ANALYSIS_MAX_SIDE`, `SAMPLE_STRIDE` (see comments there).

## Privacy

Processing happens **locally in the browser**. The extension does not add its own analytics or remote servers; it only fetches icon URLs the page already references (same rules as the page’s `fetch`).

## License

Use for personal projects as you like; there is no package license file in this repo unless you add one.
