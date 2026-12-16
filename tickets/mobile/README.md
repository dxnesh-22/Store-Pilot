# Store Pilot — Mobile Conversion Audit & Ticket Plan

> **Status:** Step 1 (Audit & Ticket Plan Only — **No application source files have been modified**).  
> **Scope:** Converting Store Pilot (`index.html` Customer 3D Store & `shopkeeper.html` Shopkeeper Portal) into a touch-first, installable PWA and web-layer Capacitor-ready application.  
> **Target Viewports:** `375×844` / `390×844` (mobile portrait) and `844×390` (mobile landscape) against `http://127.0.0.1:8010/`.

---

## 1. Mobile Readiness Audit Summary

A full static and behavioral audit was performed across the primary UI/control files (`index.html`, `shopkeeper.html`, `assets/css/storepilot.css`, `assets/js/mobile-controls.js`, `assets/js/minimap.js`, `assets/js/pdr.js`) and supporting ES modules (`assets/js/npc-shoppers.js`, `assets/js/telemetry-store.js`, `assets/js/store-catalog-meta.js`).

### 1.1 Primary Audited Files & Verified Gaps

| File | Verified Mobile Readiness Gaps | Target Ticket |
|---|---|---|
| `index.html` & `shopkeeper.html` (`<head>`, PWA Shell) | `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />` is present (`index.html:6`, `shopkeeper.html:6`), but both pages use `<link rel="icon" href="data:," />` with **no** `manifest.webmanifest`, **no** `theme-color`, **no** Apple PWA tags (`apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style`, `apple-touch-icon`), **no** `assets/icons/` icon set, and **no** `sw.js` service worker. `index.html:340,342` also import versioned ES modules (`./assets/js/minimap.js?v=20261213c`, `./assets/js/npc-shoppers.js?v=20261214a`), while `assets/` hosts 1,633 `.glb` models (~111.55 MB total, up to 9.22 MB each) that must not be precached on SW install. | [`01`](./01-pwa-mobile-shell.md) |
| `assets/css/storepilot.css` (Global & Breakpoints) | `html, body` (`28-37`) lacks `overscroll-behavior: none` and `-webkit-tap-highlight-color: transparent`. `.hud-right` (`384`) and `#geoAnchorPanel` (`1531`) use `100vh` instead of `100dvh`. `touch-action` is missing on `#minimapCanvas`, `#inspectorCanvas`, `#hmCanvas1`, `#hmCanvas2`, and scrollable drawers. Safe-area insets (`env(safe-area-inset-*)`) are omitted on `.sp-modal` (`734-744`), `#cartToast`, `#hoverProductCard`, `.search-dd`, `#productSearchResults`, and all of `shopkeeper.html`. **Critical Landscape Blind Spot:** `@media (max-width: 768px)` (`1323-1566`) does **not** trigger at `844×390` landscape (`844 > 768`), causing desktop HUD + 2-row top bar + expanded minimap + joystick to collide inside `390px` height. | [`01`](./01-pwa-mobile-shell.md), [`02`](./02-mobile-customer-hud-and-drawers.md) |
| `index.html` (Customer HUD, Drawers & Search) | `#hudRightDrawer` / `#btnHudDrawer` / `.hud-right` (`index.html:470-524`, `storepilot.css:368-457`) are orphaned code referencing nonexistent DOM elements, while active drawers `#checklistDrawer` and `#miniCartDrawer` (`index.html:98-131`) hardcode `top: 56px; width: 300px` (`3744-3753`, `3987-4000`). At `<= 768px`, `.hud-top` (`1324-1335`) scrolls horizontally, hides `.hud-brand-panel`, squeezes `#hudSearchWrap` to `88–120px` (`1400-1404`), sets `#productSearchInput` to `12px` (triggers iOS auto-zoom), and leaves `#checklistBtn`, `#scanListBtn`, `#reanchorBtn`, `#miniCartBtn`, `#crowdDemoGroup`, `.btn-icon-close`, `[data-cl-del]`, `[data-mc-*]`, and `[data-sr-add-list]` below `44×44px`. | [`02`](./02-mobile-customer-hud-and-drawers.md) |
| `assets/js/mobile-controls.js` & `index.html` (Touch & Picking) | `.mobile-controls-toggle` sits bottom-right at `<= 900px` (`storepilot.css:1212-1215`, colliding with right-thumb look drag) and top-left at `<= 768px` (`1473-1477`). `index.html:6851-6868` runs hover raycasts (`updateHoverAt`) on `pointermove` even for touch pointers, while `#hoverProductCard` (`81-93`, `pointer-events: none`) is desktop hover-only—giving touch users no product inspect card, no one-tap Add to Cart, and no inline Similar In-Stock Alternatives (`findSimilarInStockProducts`). Tap threshold `dist > 5` (`6898`) drops finger taps, single taps on `target.kind === 'checkout'` (`6901-6904`) immediately finalize checkout without confirmation, and `pickPointerTargetAt` (`6707`) uses a single exact ray with small `flatPickProxyTargets` (`2035-2038`). | [`03`](./03-mobile-touch-controls-and-picking.md) |
| `assets/js/minimap.js` (Minimap, Routing & Crowd UI) | Initial `expanded = window.innerWidth > 768` (`35`, `497`) starts the minimap expanded in `844×390` landscape, overlapping HUD/joystick. On `<= 768px`, `#minimapCanvas` is capped at `136×136px` (`storepilot.css:1468-1469`) with no tap-to-expand fullscreen/modal overlay, no pinch-to-zoom, and no interactive Floor 1/2 toggle button (`485`). Dual-color crowd reroute lines (green `#22c55e` vs dashed sky `#38bdf8`), pink NPC dots (`3px`), GPS ring, and checkout wait pill are cramped on small screens. `Collection Mode` (`#routeModeToggleBtn`) is buried inside `#checklistDrawer`, and `#crowdDemoGroup` uses tiny `10.5px` header buttons. | [`04`](./04-mobile-minimap-routing-and-crowd-controls.md) |
| `assets/js/pdr.js` & `index.html` (GPS, IMU & Camera Modals) | `.loc-hud` buttons (`#btnImuToggle`, `#btnCalibrateEntrance`) shrink to `32px` height (`storepilot.css:1509-1513`). `#geoAnchorPanel` opens at `bottom: 160px` (`1528`), colliding with `.mobile-controls-wrap` (`bottom: 168px`), with `36px` buttons and `12px` inputs. `pdr.js:944-1060` (`requestSensorPermission`) and `770-780` (`AbsoluteOrientationSensor`) fall back silently/briefly on denied iOS Safari / Android Chrome / WebView permissions. `#listScannerModal` (`index.html:133-180`, `facingMode: 'environment'` at `4875`) and `#reanchorModal` (`182-239`, `storepilot.css:767-1123`) are non-fullscreen cards with capped `140–190px` viewfinders, `12px` textareas, and `< 44px` chips/buttons. | [`05`](./05-mobile-gps-imu-camera-reanchor-and-scanner.md) |
| `shopkeeper.html` (Shopkeeper Portal) | `.sk-header` consumes ~`240px` in `390×844` and ~`170px` in `844×390`; `.sk-restock-grid` (`991-996`) hardcodes `grid-template-rows: 340px auto auto` at `<= 920px` (overflows `844×390`). `.sk-tab-btn`, `#btnRestockAllOos`, `.sk-twin-pad-btn` (`28×26px`), `.btn-xs` (`+6`, `+10`, `Set 0`, `Focus in 3D`, `Apply`, queue/table actions) are all `< 44×44px`; `.sk-input`/`.sk-select` are `12px`. `#twinPinTooltip` (`2481-2516`) and `attachHeatmapHover` (`3758-3801`, `mousemove`/`mouseleave` only) depend on desktop hover. `#inspectorCanvas` lacks `touch-action: none` and isn't collapsible. `.sk-table-wrap` (`743-748`) forces `min-height: 460px` and Drop-Off (8 cols) / Reports (10 cols) tables lack touch-friendly horizontal scroll UX. | [`06`](./06-mobile-shopkeeper-portal.md) |

### 1.2 Supporting Modules Audited to Scope Tickets `04` and `06`

- **`assets/js/npc-shoppers.js`**: Manages 4–6 autonomous rigged NPC shoppers (`DEFAULT_MODEL_URLS` `.glb` characters under `./assets/people/`), A\* aisle/stairway navigation across Floor 1 and Floor 2, queue zone occupancy (`QUEUE_ZONE` around `{ x: 0.0, z: -2.92 }`), live stock deductions, and `Crowd (Less / Medium / More)` density scaling. Its state feeds `minimap.js` (pink NPC dots, crowd congestion avoidance, dual-color green/blue reroutes, and checkout wait estimates) and `index.html` checklist risk badges—directly scoping the mobile minimap legend, tap-to-expand overlay, and thumb-reachable Crowd/Collection controls in **Ticket `04`** (as well as runtime-only `.glb` caching in **Ticket `01`**).
- **`assets/js/telemetry-store.js`**: Pure, DOM-free, Three.js-free ES module defining canonical `localStorage` keys (`sp_product_stock_v1`, `sp_mini_cart_v1`, `sp_checklist_v1`, `sp_sku_telemetry_v2`, `sp_aisle_heatmap_v2`, `sp_restock_alerts_v2`), `BroadcastChannel` (`storepilot_stock_sync_v1`), retention policies, and analytics/report/heatmap aggregation shared by `index.html` and `shopkeeper.html`. Auditing it confirms **Ticket `06`** can transform the Shopkeeper Portal layout, touch tables, and canvas heatmap tap-to-highlight interactions inside `shopkeeper.html` without changing any pure storage/telemetry contracts tested by `tests/telemetry-store.test.mjs`.
- **`assets/js/store-catalog-meta.js`**: Pure, DOM-free ES module exporting the canonical 39×31 navigation grid (`NAV_COLS`, `NAV_ROWS`, `NAV_GRID_RES = 0.20`), `RACK_DEFS` (Floor 1 & Floor 2 Racks A–D), `FLOOR_SURFACE_Y`, and `computeZoneStats` / `buildNavWalkableMask`. Auditing it guarantees **Ticket `04`** (minimap coordinate transforms & Floor 1/2 toggle) and **Ticket `06`** (heatmap cell-to-zone tap mapping & 3D twin rack focusing) reuse canonical grid math unchanged.

---

## 2. Ticket Index

| ID | Ticket File | Title | Target Files | Priority / Order | Dependencies |
|---|---|---|---|---|---|
| `01` | [`01-pwa-mobile-shell.md`](./01-pwa-mobile-shell.md) | PWA Shell, Manifest, Icons, Service Worker & Global Touch CSS | `manifest.webmanifest`, `sw.js`, `assets/icons/*`, `index.html`, `shopkeeper.html`, `assets/css/storepilot.css` | **P0 (Step 1)** | None |
| `02` | [`02-mobile-customer-hud-and-drawers.md`](./02-mobile-customer-hud-and-drawers.md) | Mobile Customer HUD, Search & Bottom-Sheet Drawers | `index.html`, `assets/css/storepilot.css` | **P0 (Step 2)** | `01` |
| `03` | [`03-mobile-touch-controls-and-picking.md`](./03-mobile-touch-controls-and-picking.md) | Mobile Touch Walk Controls, Tap-to-Inspect Card & Raycast Picking | `assets/js/mobile-controls.js`, `index.html`, `assets/css/storepilot.css` | **P1 (Step 3)** | `01`, `02` |
| `04` | [`04-mobile-minimap-routing-and-crowd-controls.md`](./04-mobile-minimap-routing-and-crowd-controls.md) | Mobile Adaptive Minimap, Crowd Reroute Clarity & Thumb Controls | `assets/js/minimap.js`, `index.html`, `assets/css/storepilot.css` | **P1 (Step 4)** | `01`, `02` |
| `05` | [`05-mobile-gps-imu-camera-reanchor-and-scanner.md`](./05-mobile-gps-imu-camera-reanchor-and-scanner.md) | Mobile GPS/IMU Permissions, Geo-Anchor & Full-Screen Camera Scanners | `index.html`, `assets/js/pdr.js`, `assets/css/storepilot.css` | **P1 (Step 5)** | `01`, `02` |
| `06` | [`06-mobile-shopkeeper-portal.md`](./06-mobile-shopkeeper-portal.md) | Mobile Shopkeeper Portal, 3D Twin, Touch Heatmaps & Scrollable Tables | `shopkeeper.html`, `assets/css/storepilot.css` | **P1 (Parallel after `01`)** | `01` |

---

## 3. Recommended Implementation Order & Dependency Graph

```text
[01] PWA & Mobile Shell Foundation
  ├──► [02] Customer HUD & Bottom-Sheet Drawers
  │      ├──► [03] Touch Controls & Shelf Product Picking
  │      ├──► [04] Adaptive Minimap, Routing & Crowd Controls
  │      └──► [05] GPS, IMU, Geo-Anchor & Full-Screen Camera Modals
  └──► [06] Shopkeeper Portal Mobile Redesign (can run in parallel after 01)
```

1. **Phase 1 — Foundation (`01`)**: Establish `manifest.webmanifest`, icons, `sw.js`, `viewport-fit=cover`, `100dvh`, `overscroll-behavior: none`, `touch-action`, and safe-area inset plumbing across both `index.html` and `shopkeeper.html`.
2. **Phase 2 — Customer Viewport Layout (`02`)**: Fix both portrait (`<= 768px`) and mobile landscape (`844×390`) HUD geometry, convert Checklist/Cart/Search into non-overlapping bottom sheets/overlays, and clean up orphaned drawer code.
3. **Phase 3 — Customer Touch & Spatial UX (`03` & `04`, then `05`)**:
   - `03` replaces desktop hover dependency with tap-to-inspect + generous touch raycasting + safe checkout tap prompt.
   - `04` resolves landscape minimap auto-expand collision, adds tap-to-expand/pinch/Floor 1–2 minimap controls, and moves `Collection Mode` & `Crowd` into thumb reach.
   - `05` upgrades GPS/IMU permission flows, `#geoAnchorPanel`, and full-screen rear-camera `#listScannerModal` / `#reanchorModal`.
4. **Phase 4 — Staff Portal (`06`)**: Can start immediately after `01` in parallel with Customer work; makes `shopkeeper.html` fully usable on phones in portrait and landscape.

---

## 4. Cross-Cutting Constraints & Guardrails

1. **Touch & Mobile UX Standards**:
   - **Touch Target Floor**: Every interactive button, tab, chip, close `✕`, cart/list row action, and map/twin pad button MUST measure `>= 44×44px` on mobile/coarse-pointer viewports.
   - **iOS Auto-Zoom Prevention**: All `<input>`, `<select>`, and `<textarea>` elements on mobile MUST use `font-size >= 16px`.
   - **Zero Desktop Hover Dependencies**: No product details, checkout prompts, 3D twin pin tooltips, or heatmap cell readouts may require mouse `hover` / `mousemove`.
   - **Zero UI Overlap**: Top bar, bottom sheets, minimap, walk pad, `#nearBanner`, `.loc-hud`, and modals must never intersect at `375×844`, `390×844`, or `844×390`.
2. **Web-Layer-Only Capacitor Readiness (R3)**:
   - Scope compatibility strictly to the web layer: `manifest.webmanifest`, `assets/icons/`, `sw.js`, `viewport-fit=cover`, `env(safe-area-inset-*)`, `overscroll-behavior: none`, `touch-action`, HTTPS/WebView-safe `getUserMedia` / `navigator.geolocation` / `DeviceMotionEvent` handling, and relative `./` asset paths.
   - **Explicitly PROHIBITED in this plan**: Initializing or configuring a native Capacitor project (`capacitor.config.*`, `android/`, `ios/`, `package.json` Capacitor dependencies, or `npx cap`).
3. **Public API & Test Compatibility**:
   - Preserve `window.storePilot` (`index.html:8937`) and pure ES module exports in `pdr.js`, `store-catalog-meta.js`, and `telemetry-store.js` so existing Node tests remain green.
4. **Step 1 Guardrail (R4)**:
   - Zero application source files (`index.html`, `shopkeeper.html`, `assets/**`, `tests/**`) are modified in Step 1. Implementation of Ticket `01` begins only after explicit user approval of this ticket plan.

---

## 5. Global Verification Baseline

All tickets verify against a local HTTP server at `http://127.0.0.1:8010/` (`http://127.0.0.1:8010/index.html` and `http://127.0.0.1:8010/shopkeeper.html`) using headless/mobile Chromium emulation:
- **Portrait Target:** `390×844` (and spot-check `375×844`), `hasTouch: true`, `isMobile: true`, `deviceScaleFactor: 3`.
- **Landscape Target:** `844×390`, `hasTouch: true`, `isMobile: true`, `deviceScaleFactor: 3`.
- **Baseline Checks (Every Ticket):**
  1. `0` uncaught `pageerror` and `0` unexpected `console.error` logs.
  2. `document.documentElement.scrollWidth <= window.innerWidth` (`0px` horizontal overflow).
  3. Automated bounding-box audit confirming `width >= 44 && height >= 44` for visible interactive controls and zero bounding-box overlap between simultaneously visible HUD regions.
  4. Existing test suite regression pass (`node --test tests/pdr-fusion.test.mjs tests/telemetry-store.test.mjs tests/browser-positioning.test.mjs`).
