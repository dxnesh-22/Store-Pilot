# Ticket 01: PWA Mobile Shell, Manifest, Icons, Service Worker & Global Touch CSS

- **Priority:** P0 (Foundation — Implement First)
- **Dependencies:** None
- **Capacitor Readiness Scope:** Strictly web-layer (`manifest.webmanifest`, `sw.js`, icons, `viewport-fit=cover`, safe-area CSS, `overscroll-behavior`, `touch-action`, relative `./` paths). **NO** native Capacitor project files (`capacitor.config.*`, `android/`, `ios/`, `npx cap`).

---

## 1. Exact Target Files

| Action | File Path | Purpose |
|---|---|---|
| Create | `manifest.webmanifest` | Installable PWA web app manifest (`standalone`, icons, relative `./` scope & start URL) |
| Create | `sw.js` | Lightweight Service Worker with query-string-aware shell matching & runtime-only `.glb` caching |
| Create | `assets/icons/icon-192.png` | Standard PWA icon (`192×192`, `purpose: "any"`) |
| Create | `assets/icons/icon-512.png` | High-res PWA icon (`512×512`, `purpose: "any"`) |
| Create | `assets/icons/icon-maskable-512.png` | Adaptive Android maskable icon (`512×512`, `purpose: "maskable"`, safe-zone padded) |
| Create | `assets/icons/apple-touch-icon-180.png` | iOS Home Screen icon (`180×180`, opaque background) |
| Modify | `index.html` | Add PWA `<head>` meta/icon/manifest links and `sw.js` registration |
| Modify | `shopkeeper.html` | Add PWA `<head>` meta/icon/manifest links, `sw.js` registration, and safe-area shell rules |
| Modify | `assets/css/storepilot.css` | Global `overscroll-behavior: none`, `100dvh`, `env(safe-area-inset-*)`, `touch-action`, tap-highlight rules |

---

## 2. Audit Baseline & Current Gaps

1. **Missing Manifest & Icons (`index.html:6-8`, `shopkeeper.html:6-8`, `assets/`)**:
   - Both `index.html:6` and `shopkeeper.html:6` include `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />`, but both set `<link rel="icon" href="data:," />` (`index.html:8`, `shopkeeper.html:8`).
   - Neither document links `manifest.webmanifest`, `theme-color`, `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style`, `apple-mobile-web-app-title`, or `apple-touch-icon`.
   - `assets/` currently contains only `css/`, `js/`, `people/`, `products/`, `rack*`, `rack_products/`, and `CREDITS.md` — no `assets/icons/` directory and no `sw.js` exist.
2. **Versioned Script URLs & Large `.glb` Footprint (`index.html:338-389`, `assets/`)**:
   - `index.html:340` imports `'./assets/js/minimap.js?v=20261213c'` and `index.html:342` imports `'./assets/js/npc-shoppers.js?v=20261214a'`. A naive precache of `'./assets/js/minimap.js'` without query-string handling would miss cache lookups for `?v=...` URLs.
   - `assets/` contains **1,633 `.glb` files (~111.55 MB total, max single file 9.22 MB)**. Precaching `.glb` models during SW `install` would stall installation on mobile networks and exceed mobile browser cache quotas.
3. **Viewport Height (`100vh` vs `100dvh`) & Overscroll (`assets/css/storepilot.css`)**:
   - `storepilot.css:28-37` (`html, body`) sets `width: 100%; height: 100%; overflow: hidden;`, omitting `overscroll-behavior: none;` (allowing pull-to-refresh / rubber-band bounce to interfere with drag gestures) and `-webkit-tap-highlight-color: transparent;`.
   - `storepilot.css:384` (`.hud-right`), `1313` (compact desktop `.hud-right`), and `1531` (`#geoAnchorPanel` `max-height: calc(100vh - 220px)`) still use `100vh` instead of `100dvh`, causing clipping behind dynamic mobile URL bars.
4. **Incomplete Safe-Area Insets & `touch-action` Rules (`assets/css/storepilot.css`, `shopkeeper.html`)**:
   - `env(safe-area-inset-*)` is missing on `.sp-modal` (`storepilot.css:734-744`), `#cartToast` (`index.html:241-243`), `#hoverProductCard` (`index.html:81`), `.search-dd` (`storepilot.css:1391-1398`), `#productSearchResults` (`1406-1412`), and **all** of `shopkeeper.html` (`.sk-header`, `.sk-main`, `.sk-toast`).
   - `touch-action: none` is only applied to `renderer.domElement` (`index.html:437`), `.mobile-controls-wrap` (`storepilot.css:1228`), `.joystick-base` (`1247`), and `.sk-twin-wrap canvas` (`shopkeeper.html:312`). It is missing on `#minimapCanvas`, `#inspectorCanvas`, `#hmCanvas1`, `#hmCanvas2`, and `touch-action: pan-y` is missing on scrollable drawers/lists.

---

## 3. Detailed Requirements

### 3.1 Web App Manifest (`manifest.webmanifest`)
Create `manifest.webmanifest` at the repo root with relative `./` paths for both standalone PWA hosting and future Capacitor WebView wrapping:
```json
{
  "name": "Store Pilot — 3D Supermarket & Operations",
  "short_name": "Store Pilot",
  "description": "Touch-first 3D indoor supermarket navigation, live inventory, and shopkeeper digital twin.",
  "start_url": "./index.html",
  "scope": "./",
  "display": "standalone",
  "orientation": "any",
  "theme_color": "#0f172a",
  "background_color": "#0f172a",
  "icons": [
    { "src": "./assets/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "./assets/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "./assets/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ]
}
```

### 3.2 App Icons (`assets/icons/`)
- Generate clean, crisp Store Pilot brand PNG icons (`#0f172a` slate background, `#14b8a6` / `#5eead4` teal emblem):
  - `assets/icons/icon-192.png` (`192×192`, RGBA PNG)
  - `assets/icons/icon-512.png` (`512×512`, RGBA PNG)
  - `assets/icons/icon-maskable-512.png` (`512×512`, safe-zone centered inside inner 80% / `409×409` circle, opaque `#0f172a` bleed)
  - `assets/icons/apple-touch-icon-180.png` (`180×180`, opaque `#0f172a` background — no transparency for iOS)

### 3.3 PWA `<head>` Meta Tags (`index.html` & `shopkeeper.html`)
In both `index.html` and `shopkeeper.html`:
- Keep `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />` (`index.html:6`, `shopkeeper.html:6`).
- Replace `<link rel="icon" href="data:," />` with:
  - `<link rel="icon" type="image/png" sizes="192x192" href="./assets/icons/icon-192.png" />`
  - `<link rel="apple-touch-icon" sizes="180x180" href="./assets/icons/apple-touch-icon-180.png" />`
  - `<link rel="manifest" href="./manifest.webmanifest" />`
- Add mobile PWA meta tags:
  - `<meta name="theme-color" content="#0f172a" />`
  - `<meta name="mobile-web-app-capable" content="yes" />`
  - `<meta name="apple-mobile-web-app-capable" content="yes" />`
  - `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />`
  - `<meta name="apple-mobile-web-app-title" content="Store Pilot" />` (and `"Store Pilot Staff"` or `"Store Pilot"` in `shopkeeper.html`).

### 3.4 Global Safe-Area, `100dvh`, Overscroll & `touch-action` CSS (`assets/css/storepilot.css` & `shopkeeper.html`)
1. **Global Root Rules (`storepilot.css:28-37`)**:
   - Add `overscroll-behavior: none;` on `html, body` (and in `shopkeeper.html:37-44`).
   - Add `-webkit-tap-highlight-color: transparent;` and `touch-action: manipulation;` on `html, body` / interactive `.btn` elements to remove 300ms tap delay and gray iOS tap flash.
   - Provide CSS custom properties for safe-area fallbacks (`--sp-sat: env(safe-area-inset-top, 0px); --sp-sar: env(safe-area-inset-right, 0px); --sp-sab: env(safe-area-inset-bottom, 0px); --sp-sal: env(safe-area-inset-left, 0px);`).
2. **Dynamic Viewport Height (`100dvh`)**:
   - Replace `100vh` with `100dvh` (with `100vh` fallback immediately above) in `storepilot.css:384`, `1313`, `1531`, and any mobile sheet/modal `max-height` calculations.
3. **Safe-Area Padding on Overlays & Portals**:
   - Apply `env(safe-area-inset-*)` to `.sp-modal` (`storepilot.css:734-744`), `#cartToast` (`bottom: max(60px, calc(env(safe-area-inset-bottom) + 52px))`), `#hoverProductCard`, `.search-dd`, `#productSearchResults`, and `shopkeeper.html` `.sk-header`, `.sk-main`, `.sk-toast`.
4. **`touch-action` Rules**:
   - Set `touch-action: none;` on `#minimapCanvas`, `#inspectorCanvas`, `#hmCanvas1`, `#hmCanvas2` (and `.sk-twin-wrap canvas`).
   - Set `touch-action: pan-y; -webkit-overflow-scrolling: touch;` on `.sp-modal-card`, `#checklistDrawer`, `#miniCartDrawer`, `#productSearchResults`, and `#geoAnchorPanel`.

### 3.5 Lightweight Service Worker (`sw.js`) & Registration
1. **Install-Time Precache (App Shell Only)**:
   - Cache version constant (e.g., `SHELL_CACHE = 'storepilot-shell-v1'`, `RUNTIME_CACHE = 'storepilot-runtime-v1'`, `GLB_CACHE = 'storepilot-glb-v1'`).
   - Precache **only** lightweight core shell assets (~15–25 files total):
     - `./`, `./index.html`, `./shopkeeper.html`, `./manifest.webmanifest`
     - `./assets/css/storepilot.css`
     - `./assets/js/pdr.js`, `./assets/js/mobile-controls.js`, `./assets/js/minimap.js`, `./assets/js/npc-shoppers.js`, `./assets/js/store-catalog-meta.js`, `./assets/js/telemetry-store.js`
     - `./assets/icons/icon-192.png`, `./assets/icons/icon-512.png`, `./assets/icons/icon-maskable-512.png`, `./assets/icons/apple-touch-icon-180.png`
     - `./data/store.json`, `./data/product_models.json`, `./data/rack_a_layout.json`, `./data/rack_b_layout.json`, `./data/rack_c_layout.json`, `./data/rack_d_layout.json`, `./data/rack2_a_layout.json`, `./data/rack2_b_layout.json`, `./data/rack2_c_layout.json`, `./data/rack2_d_layout.json`
2. **Query-String Matching for Versioned Script URLs**:
   - `index.html` loads versioned ES modules (`./assets/js/minimap.js?v=20261213c` at `340`, `./assets/js/npc-shoppers.js?v=20261214a` at `342`, and any future `?v=` tags).
   - In `sw.js` `fetch` handling for same-origin `/assets/js/*` and `/assets/css/*`:
     - Normalize cache keys or call `cache.match(request, { ignoreSearch: true })` as fallback so `./assets/js/minimap.js?v=20261213c` matches the precached `./assets/js/minimap.js` offline, **and** when online, fetch with the full query-string URL and store under a normalized key (e.g., `url.origin + url.pathname`) or refresh the cache entry in stale-while-revalidate so versioned `?v=` bumps immediately update the cached module without duplicate entries.
3. **Runtime / Selective Caching for `.glb` Models (No Install-Time Precache)**:
   - **Never** include `.glb` files in `install` `cache.addAll(...)` (prevents 111.55 MB / 1,633-file install stall).
   - For `.glb` requests (`.pathname.endsWith('.glb')`): use **runtime selective cache-first** (`GLB_CACHE`) only for HTTP `200 OK` non-range responses, with a bounded entry cap (e.g., max 150 most-recent entries evicted FIFO/LRU) so mobile storage stays bounded and Three.js `GLTFLoader` never receives corrupt/partial `206` cache entries.
4. **Fetch Strategy & Bypass Rules**:
   - Bypass SW entirely (`return;`) for: non-`GET` requests, `/api/*` or `/ws*` endpoints, `Range` header requests, non-HTTP(S) schemes (`chrome-extension:`, `capacitor:`, `file:`), and cross-origin requests unless explicitly handling CDN immutable modules (`three@0.160.0` / `three-mesh-bvh@0.7.8` optional runtime cache or browser HTTP cache passthrough).
   - **HTML & `./data/*.json`**: Network-first with timeout/offline cache fallback (prevents stale HTML referencing mismatched JS/CSS).
   - **Static JS/CSS/Icons**: Stale-while-revalidate with `{ ignoreSearch: true }` fallback matching.
   - **Activate Cleanup**: Delete old `storepilot-*` caches not matching current version constants and call `self.clients.claim()`.
5. **SW Registration (`index.html` & `shopkeeper.html`)**:
   - Register `./sw.js` (`scope: './'`) on `'load'` when `'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')`.

### 3.6 Web-Layer-Only Capacitor Readiness Boundary
- All URLs in `manifest.webmanifest`, `sw.js`, `index.html`, and `shopkeeper.html` MUST remain relative (`./...`), avoiding root-relative `/assets/...` paths that break under custom WebView base paths.
- **Explicitly out of scope:** Do NOT create `capacitor.config.*`, `package.json`, `android/`, `ios/`, or run `npx cap`.

---

## 4. Objective Acceptance Criteria

- [ ] `manifest.webmanifest` passes JSON validation and Chromium Application > Manifest checks with `display: "standalone"`, `start_url: "./index.html"`, `scope: "./"`, and valid `192×192` + `512×512` (`any` and `maskable`) icons.
- [ ] All 4 PNG icon files exist in `assets/icons/` with exact pixel dimensions (`192×192`, `512×512`, `512×512`, `180×180`) and load with HTTP `200`.
- [ ] `sw.js` installs cleanly in < 3 seconds without fetching `.glb` models during `install`, reaches `activated` state on both `index.html` and `shopkeeper.html`, and caches `./assets/js/minimap.js?v=20261213c` and `./assets/js/npc-shoppers.js?v=20261214a` cleanly (`ignoreSearch: true` / normalized cache key verified on reload).
- [ ] Reloading `index.html` after initial load serves cached app shell assets cleanly and triggers runtime `.glb` caching without WebGL/GLTFLoader errors or `206` cache errors.
- [ ] `getComputedStyle(document.documentElement).overscrollBehavior` evaluates to `'none'` on both `index.html` and `shopkeeper.html`.
- [ ] `getComputedStyle(el).touchAction` evaluates to `'none'` on `#minimapCanvas` and `renderer.domElement` (the main Three.js `canvas` in `index.html`) and on `#twinCanvas`, `#inspectorCanvas`, `#hmCanvas1`, `#hmCanvas2` in `shopkeeper.html`.
- [ ] `0` `pageerror` and `0` `console.error` events at `390×844` and `844×390`; `0px` horizontal document overflow (`scrollWidth <= innerWidth`).
- [ ] Zero native Capacitor files (`capacitor.config.*`, `android/`, `ios/`) exist in the repository.

---

## 5. Mobile Viewport Test Plan

Test target: `http://127.0.0.1:8010/index.html` and `http://127.0.0.1:8010/shopkeeper.html`

1. **Portrait (`390×844`, `hasTouch: true`, `deviceScaleFactor: 3`)**:
   - Load `index.html`; inspect `document.querySelector('link[rel="manifest"]')?.href`, `apple-touch-icon`, and `theme-color`.
   - Fetch `./manifest.webmanifest` and verify all icon URLs resolve with status `200`.
   - Wait for `navigator.serviceWorker.ready`; inspect `CacheStorage` keys (`storepilot-shell-v1`) to confirm core HTML/CSS/JS/JSON/icons are cached, **zero `.glb` files** were cached during `install`, and versioned imports (`minimap.js?v=20261213c`, `npc-shoppers.js?v=20261214a`) resolve offline/on reload via `caches.match(..., { ignoreSearch: true })` / normalized keys.
   - Navigate to `shopkeeper.html`; verify SW controls the page, `overscrollBehavior === 'none'`, `100dvh` shell height fits `844px` without document scrollbars, and `touch-action: none` is active on `#twinCanvas`, `#inspectorCanvas`, `#hmCanvas1`, `#hmCanvas2`.
2. **Landscape (`844×390`, `hasTouch: true`, `deviceScaleFactor: 3`)**:
   - Open `index.html` and `shopkeeper.html` with simulated safe-area CSS env vars (or Chromium device emulation); verify no modal (`.sp-modal`), `#cartToast`, or `.sk-toast` clips outside `844×390` bounds and `0` console/page errors occur across reload.
3. **Regression Check**:
   - Run `node --test tests/pdr-fusion.test.mjs tests/telemetry-store.test.mjs` to confirm zero module breakage.
