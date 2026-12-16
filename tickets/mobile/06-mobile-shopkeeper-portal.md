# Ticket 06: Mobile Shopkeeper Portal (`shopkeeper.html`)

- **Ticket ID**: `06`
- **Priority / Phase**: Phase 2 / Parallelizable after Ticket `01`
- **Status**: Planned (Step 1 — Audit & Specification Only)
- **Web-Layer Capacitor Readiness**: Strictly web-layer (`100dvh`, `env(safe-area-inset-*)`, `touch-action: none` on `#twinCanvas`/`#inspectorCanvas`/`#hmCanvas1`/`#hmCanvas2`, `-webkit-overflow-scrolling: touch` tables, relative `./` asset & module imports; **no** native Capacitor project initialization).

---

## 1. Exact Target Files

When approved for implementation, **only** the following files will be modified:
- `shopkeeper.html` — Mobile-first responsive CSS (`<= 920px` portrait & `<= 520px` height landscape), collapsible/compact header & `>= 44×44px` horizontal tab bar, responsive 3D Store Twin (`#twinCanvas`) with multi-pointer pinch guard on `pointerDownPos`, tap-triggered pin card replacing hover-only `#twinPinTooltip`, collapsible `.glb` Product Inspector (`.sk-inspector-card`), `>= 44×44px` restock buttons & `16px` inputs/selects, tap-to-inspect & tap-to-highlight Aisle Heatmaps (`#hmCanvas1`, `#hmCanvas2`), and touch-scrollable Drop-Off & Reports tables.
- `assets/css/storepilot.css` *(only if shared mobile safe-area/button utility classes are referenced from Ticket `01`; otherwise keep `shopkeeper.html` self-contained while inheriting Ticket `01`'s PWA `<head>` tags and `sw.js` registration)*.

*(Strictly NO edits to `assets/js/telemetry-store.js`, `assets/js/store-catalog-meta.js`, `index.html`, or native Capacitor files unless a separate bug fix is required.)*

---

## 2. Audit Baseline & Current Gaps

### 2.1 Shared Data Contracts (`assets/js/telemetry-store.js`, `assets/js/store-catalog-meta.js`)
- `shopkeeper.html:1592-1644` consumes canonical schemas and helpers directly from:
  - **`assets/js/store-catalog-meta.js`**: `NAV_COLS` (`39`), `NAV_ROWS` (`31`), `NAV_CELL_COUNT` (`1209`), `NAV_MIN_X/MAX_X/MIN_Z/MAX_Z/GRID_RES`, `RACK_DEFS`, `getDefaultStockForMeta`, `getFloorZoneDefs`, `resolveZoneForCell`, `getZoneStatusLabel`, `computeZoneStats`, `getAisleTrafficAt`. These power `#hmCanvas1` / `#hmCanvas2`, `#hmAisleBreakdown`, `#hmRecommendations`, and 3D Twin / Inspector shelf coordinates.
  - **`assets/js/telemetry-store.js`**: `PRODUCT_STOCK_KEY`, `MINI_CART_KEY`, `SKU_TELEMETRY_V2_KEY`, `HEATMAP_V2_KEY`, `HEATMAP_DAILY_KEY`, `RESTOCK_ALERTS_V2_KEY`, `SYNC_CHANNEL_NAME`, `readTelemetryV2Store`, `commitTelemetryBatch`, `readRestockAlertsV2`, `writeRestockAlertsV2`, `syncAlertForStock`, `reconcileAllAlerts`, `readHeatmapV2Store`, `readHeatmapDailyStore`, `queryHistoricalHeatmapGrid`, `buildPeriodReport`, `buildDailyCsv`/`buildWeeklyCsv`/`buildMonthlyCsv`/`buildReportCsv`, `buildReportJson`. These power live BroadcastChannel/localStorage sync, Prioritized Restock Queue, Drop-Off Tracking (`#dropoffContentWrap`), Aisle Heatmaps, and Daily/Weekly/Monthly Reports (`#repTableWrap`).
- All mobile UI refactoring in `shopkeeper.html` must preserve these exact data flows, DOM IDs, `data-*` attributes, and sync channels.

### 2.2 Shell, Header, Tabs & Mobile Landscape Overflow (`shopkeeper.html`)
- **Oversized Fixed Header**: `.sk-shell` (`100dvh; overflow: hidden`) pins `.sk-header` (`1025-1062`) containing `.sk-brand-group`, `Open Customer Store ↗`, 4 wrapping `.sk-tab-btn` buttons (`131-141`, `padding: 6px 12px` ≈ 28px), `#btnRestockAllOos` (`1048`), and 5 `.sk-kpi-pill` cards (`1053-1059`), with zero `env(safe-area-inset-*)` padding. On `390×844` portrait `.sk-header` consumes ~240px; on `844×390` landscape it consumes ~170px+, leaving `< 200px` for `.sk-main`.
- **Single-Break Landscape Blind Spot**: `shopkeeper.html:991-1003` only defines `@media (max-width: 920px)` with `.sk-restock-grid { grid-template-rows: 340px auto auto; }`. At `844×390` landscape (`844 <= 920`), a `340px` fixed row exceeds the remaining viewport height beneath `.sk-header`, clipping `#twinCanvas` and forcing cramped scrolling.

### 2.3 3D Store Twin (`#twinCanvas`) & Pinch-Zoom Pin-Selection Bug (`shopkeeper.html`)
- **Two-Finger Pinch-Zoom Accidental Pin Selection (`shopkeeper.html:2441-2477`)**:
  - `pointerdown` (`2446-2452`) unconditionally overwrites `pointerDownPos = { x: ev.clientX, y: ev.clientY }` on any `ev.button === 0` event without tracking active pointer count (`activePointers`).
  - During a two-finger pinch-zoom gesture via `OrbitControls` (`2149`), if one finger barely moves before lifting (`dist < 5` at `2459-2461`), `pointerup` fires `twinRaycaster.intersectObjects(...)` and calls `selectProduct(key, { focusTwin: true })` (`2474`), unintentionally snapping the camera away mid-pinch.
  - Furthermore, the `dist >= 5` threshold (`2461`) is too strict for single-finger mobile taps on high-DPR displays.
- **Hover-Only Pin Tooltip (`#twinPinTooltip`, `2480-2516`)**: Binds `pointermove` / `pointerleave` with `pointer-events: none` — touch users never see pin metadata (`item.name`, `stock`, `F/rack/S`) without triggering selection, and have no touch-friendly floating pin card/action bar.
- **Undersized Pan Pad**: `.sk-twin-pad-btn` (`332-335`) is `28×26px` (`< 44×44px`).

### 2.4 `.glb` Product Inspector & Restock Controls (`shopkeeper.html`)
- **Non-Collapsible Inspector & Missing `touch-action`**: `.sk-inspector-card` (`1172-1240`) always expands in the 1-column mobile stack, `#inspectorCanvas` (`648-653`) lacks `touch-action: none` (causing page scroll bleed when rotating `.glb` models), and `inspPointerDownPos` (`2696-2714`) also lacks a multi-pointer pinch guard and uses `dist < 5` to toggle spin.
- **Undersized Buttons & Inputs**: `#inspSpinToggleBtn` (`1183`), `#inspAdd6Btn` (`1223`), `#inspAdd10Btn` (`1224`), `#inspFocusBtn` (`1225`), `#inspSetZeroBtn` (`1226`), `#inspCustomApplyBtn` (`1236`), queue row buttons `[data-q-act="locate"|"add6"|"add10"|"custom"]` (`3091-3094`), `#modeAlertsBtn`/`#modeCatalogBtn`, `#floorAllBtn`/`#floor1Btn`/`#floor2Btn`/`#resetTwinViewBtn`, pagination buttons (`1156-1158`), and `#btnRestockAllOos` (`1048`) use `.btn-xs` (`padding: 3px 8px` ≈ 22px height). `.sk-input` and `.sk-select` (`432-441`) use `12px` font (iOS zoom risk).

### 2.5 Aisle Heatmaps, Drop-Off & Reports Tables (`shopkeeper.html`)
- **Hover-Only Heatmap Inspection (`3758-3801`)**: `attachHeatmapHover` binds only `mousemove` and `mouseleave` on `#hmCanvas1` and `#hmCanvas2`. Touch users cannot tap a heatmap cell to inspect congestion percentage or tap directly on a canvas zone to highlight it (`selectedHeatmapZone`). `.sk-hm-canvas-box` (`798-807`) has `max-height: 360px` and canvases lack `touch-action: manipulation` / clean tap handling. `.sk-hm-selectable` rows (`3622, 3690`, `padding: 6px 8px`) fall under `44px` height.
- **Tables Clipping & No Touch Scroll Polish (`743-788`, `1245-1306`, `1387-1580`, `3271-3308`, `3999-4047`)**:
  - `.sk-table-wrap` (`743-748`) enforces `min-height: 460px; max-height: 68vh`, overflowing `844×390` landscape.
  - 8-column Drop-Off table (`#dropoffContentWrap`) and 10-column Reports table (`#repTableWrap`) overflow narrow screens without sticky Product column, `-webkit-overflow-scrolling: touch`, or horizontal scroll affordances; row action buttons (`[data-inspect-sku]`, `[data-rep-inspect]`) and filter/export controls (`#exportReportCsvBtn`, `#exportReportJsonBtn`, `#exportDailyCsvBtn`, `#exportWeeklyCsvBtn`, `#exportMonthlyCsvBtn`, `#repDailyBtn`, `#repWeeklyBtn`, `#repMonthlyBtn`, `#repPagePrevBtn`, `#repPageNextBtn`) use `.btn-xs`.

---

## 3. Detailed Requirements

### 3.1 Mobile Header, Tabs & Viewport Architecture (`shopkeeper.html`)
1. **Safe-Area & Dynamic Viewport Shell**:
   - Apply `env(safe-area-inset-top|right|bottom|left)` to `.sk-header`, `.sk-main`, and `.sk-toast` (`961-977`).
   - Add dedicated mobile breakpoints for **portrait (`<= 768px`, covering `375×844` & `390×844`)** and **landscape (`(max-width: 920px) and (orientation: landscape), (max-height: 520px) and (orientation: landscape)`, covering `844×390`)**.
2. **Compact / Collapsible Mobile Header & Scrollable Tab Bar**:
   - On mobile portrait and landscape, convert `.sk-nav-tabs` into a single-row horizontally scrollable touch strip (`overflow-x: auto; flex-wrap: nowrap; -webkit-overflow-scrolling: touch; scrollbar-width: none`) where every `.sk-tab-btn` has `min-height: 44px; flex: 0 0 auto; white-space: nowrap`.
   - Make `.sk-kpi-strip` collapsible or compactly horizontally scrollable on mobile (and collapsed/compact single-line toggle in `844×390` landscape) so `.sk-header` never steals excessive vertical height from `#twinCanvas` or data views.
   - Ensure `#btnRestockAllOos` and `Open Customer Store ↗` link meet `>= 44×44px` on mobile.

### 3.2 Responsive 3D Store Twin (`#twinCanvas`) & Multi-Touch Pin Guard (`shopkeeper.html`)
1. **Adaptive Twin Height (Portrait & Landscape)**:
   - Replace rigid `grid-template-rows: 340px auto auto` at `<= 920px` (`994`) with adaptive sizing: e.g., `clamp(240px, 42dvh, 360px)` in portrait (`390×844`) and `clamp(210px, 62dvh, 300px)` in landscape (`844×390`) inside a scrollable `.sk-restock-grid` (`touch-action: pan-y` on container, `touch-action: none` on `#twinCanvas`).
   - Enlarge `.sk-twin-pad-btn` to `min-width: 44px; min-height: 44px` on touch/mobile (or compact collapsible toggle if needed in `844×390` landscape so pan pad never obscures the center of `#twinCanvas`), and make `#floorAllBtn`, `#floor1Btn`, `#floor2Btn`, `#resetTwinViewBtn` `>= 44×44px`.
2. **Multi-Pointer Pinch Guard on `pointerDownPos` (`shopkeeper.html:2446-2477`)**:
   - Maintain an active pointer set (`twinActivePointers = new Set()`) on `twinCanvas` (`pointerdown`, `pointerup`, `pointercancel`).
   - Whenever `twinActivePointers.size > 1` (two-finger pinch-zoom or multi-touch pan via `OrbitControls`), **explicitly cancel `pointerDownPos = null`** and mark `twinPinchSuppressClick = true` until `twinActivePointers.size === 0`, so lifting one or both fingers after pinch-zoom **never** triggers raycast pin selection (`selectProduct`).
   - Apply the same multi-pointer guard to `inspPointerDownPos` on `#inspectorCanvas` (`2696-2714`) and tune single-tap threshold from `5px` to `10–12px` (`dist >= 12`).
3. **Tap-Triggered Pin Card (Zero Hover Dependency)**:
   - On touch pointers (`ev.pointerType === 'touch'`) or mobile viewports, skip `pointermove` hover tooltip positioning (`2481-2511`) and instead render a crisp **tap-triggered pin info bar/banner** inside `#twinCanvasWrap` (or auto-sync the selected pin summary with a `1-tap Inspect / +6` quick pill) when a pin is tapped, preserving `#twinPinTooltip` on desktop mouse hover.

### 3.3 Collapsible `.glb` Product Inspector & Touch-Friendly Restock Controls (`shopkeeper.html`)
1. **Collapsible Mobile `.glb` Product Inspector**:
   - On mobile (`<= 920px`), add an accessible accordion toggle header (`aria-expanded`, `>= 44×44px` header/toggle) on `.sk-inspector-card` so staff can collapse/expand the 3D `.glb` preview while keeping SKU name, stock badge, and instant `+6` / `+10` actions immediately accessible, and auto-expand when `selectProduct(..., { focusTwin: true })` or `"Inspect"` is tapped.
   - Add `touch-action: none` to `#inspectorCanvas` (`648-653`) and resize `#inspSpinToggleBtn` to `>= 44×44px`.
2. **Touch-Friendly Restock Actions & `16px` Inputs**:
   - Override `.btn-xs` on mobile/coarse pointer (or add mobile sizing rules) so `#inspAdd6Btn`, `#inspAdd10Btn`, `#inspFocusBtn`, `#inspSetZeroBtn`, `#inspCustomApplyBtn`, queue row `[data-q-act]` buttons (`+6`, `+10`, `Locate in 3D`, `Custom`), `#modeAlertsBtn`, `#modeCatalogBtn`, `#queueChimeToggleBtn`, `#queuePagePrevBtn`, `#queuePageNextBtn`, and `#recentlyRestockedToggleBtn` all measure `>= 44×44px`.
   - Set `font-size: 16px` on `#queueSearchInput`, `#queueFloorSelect`, `#queueRackSelect`, `#queueSeveritySelect`, `#inspCustomQtyInput`, and `#inspCustomModeSelect` on mobile to prevent iOS Safari auto-zoom.

### 3.4 Mobile Aisle Heatmaps (`#hmCanvas1`, `#hmCanvas2`) (`shopkeeper.html`)
1. **Tap-to-Inspect & Tap-to-Highlight Zones**:
   - Upgrade `attachHeatmapHover` (`3758-3801`, or rename/extend to `attachHeatmapInteractions`) to handle `pointerdown`/`click` on `#hmCanvas1` and `#hmCanvas2` in addition to desktop `mousemove`/`mouseleave`:
     - Tapping a heatmap cell computes `(c, r)` -> `(wx, wz)` -> `resolveZoneLabelAt(floor, wx, wz)` and displays `#hmTooltip1` / `#hmTooltip2` cleanly clamped within `.sk-hm-canvas-box` (never overflowing off-screen on `375px` width).
     - **Tap-to-Highlight Zone**: Resolve the matching zone definition from `getFloorZoneDefs(floor)` (`assets/js/store-catalog-meta.js`) and toggle `selectedHeatmapZone` (`{ id, floor, minX, maxX, minZ, maxZ, label, status }`) directly on canvas tap, calling `renderHeatmaps()` so the zone highlights on the canvas AND its corresponding `.sk-hm-selectable` row in `#hmAisleBreakdown` highlights in sync (tapping the same zone again clears selection).
2. **Mobile Sizing & Touch Targets**:
   - Constrain `.sk-hm-canvas-box` nicely in portrait (`max-height: 280px`) and landscape (`max-height: 250px`), set `min-height: 44px` on `.sk-hm-selectable` rows (`#hmAisleBreakdown`, `#hmRecommendations`), `#hmModeLiveBtn`, `#hmModeSimBtn`, `#hmSubCumulativeBtn`, `#hmSubInstantBtn`, and `font-size: 16px` on `#hmWindowSelect`.

### 3.5 Responsive Drop-Off & Reports Tables (`shopkeeper.html`)
1. **Fluid Scrollable Table Containers**:
   - Remove rigid `min-height: 460px` on `.sk-table-wrap` (`745`) at mobile breakpoints (`<= 920px` / landscape `<= 520px` height); use `min-height: 180px; max-height: 62dvh; overflow: auto; -webkit-overflow-scrolling: touch; touch-action: pan-x pan-y;`.
   - Set `min-width` on `table.sk-table` (`680px` Drop-Off / `820px` Reports) so columns never crush into illegible 2-letter wraps, add a sticky first column (`th:first-child, td:first-child { position: sticky; left: 0; background: #0f172a; z-index: 1; }`) and subtle horizontal scroll cue so staff keep Product context while swiping metrics.
2. **Touch-Friendly Filters, Cards & Action Buttons**:
   - Stack `.sk-summary-grid` (2 columns on `390×844`, 3 columns on `844×390`), `.sk-report-highlights` (`1fr` on mobile), and `.sk-analytics-grid` (`1fr` on mobile) cleanly with zero horizontal overflow.
   - Set `font-size: 16px` and `min-height: 44px` on all Drop-Off and Reports inputs/selects (`#doWindowSelect`, `#dropoffSearchInput`, `#dropoffFloorSelect`, `#dropoffSortSelect`, `#repDateInput`, `#repWeekModeSelect`, `#repWeekInput`, `#repMonthModeSelect`, `#repMonthInput`, `#repDataModeSelect`, `#repSearchInput`, `#repClassSelect`, `#repFloorSelect`, `#repPageSizeSelect`) and `>= 44×44px` on `#repDailyBtn`, `#repWeeklyBtn`, `#repMonthlyBtn`, export buttons, `[data-inspect-sku]`, `[data-rep-inspect]`, and pagination buttons.

---

## 4. Objective Acceptance Criteria

- [ ] **Zero Viewport Overflow & Safe Header**: At `390×844` portrait and `844×390` landscape, `document.documentElement.scrollWidth <= window.innerWidth`; `.sk-nav-tabs` scrolls horizontally with every `.sk-tab-btn >= 44×44px`; header & KPI strip leave `>= 55%` vertical space for `.sk-main`.
- [ ] **3D Twin Multi-Touch Pinch Safety**: Performing a two-finger pinch/zoom gesture on `#twinCanvas` cancels `pointerDownPos` and triggers `0` accidental `selectProduct` calls when fingers lift; single-finger taps (`dist < 12px`) still select pins and open the tap pin info banner; `.sk-twin-pad-btn` buttons measure `>= 44×44px`.
- [ ] **Collapsible Inspector & Restock Touch Targets**: `.sk-inspector-card` collapses/expands via `>= 44px` header toggle on mobile, `#inspectorCanvas` has `touch-action: none`, all restock buttons (`+6`, `+10`, `Set 0`, `Focus in 3D`, `Apply`, queue row `+6`/`+10`, `#btnRestockAllOos`) measure `>= 44×44px`, and all inputs/selects use `font-size >= 16px`.
- [ ] **Heatmap Tap-to-Inspect & Zone Highlight**: Tapping a zone on `#hmCanvas1` or `#hmCanvas2` displays the clamped congestion tooltip AND sets `selectedHeatmapZone` + `.sk-hm-selectable.is-selected` in `#hmAisleBreakdown` (and tapping again clears it), with `>= 44px` row height.
- [ ] **Scrollable Drop-Off & Reports Tables**: Switching to `Drop-Off Tracking` and `Daily, Weekly & Monthly Reports` (including `Weekly` & `Monthly` sub-panels) renders cleanly at `390×844` and `844×390` with smooth horizontal/vertical table scrolling, sticky Product column, `>= 44×44px` action/export buttons, `100%` live `telemetry-store.js` & `store-catalog-meta.js` data parity, and `0` console/page errors.

---

## 5. Mobile Viewport Test Plan (`http://127.0.0.1:8010/shopkeeper.html`)

### Test A — Portrait `390×844` (`hasTouch: true`)
1. Open `http://127.0.0.1:8010/shopkeeper.html` at `390×844`. Assert zero console/page errors and `document.documentElement.scrollWidth === 390`.
2. Measure `.sk-tab-btn` bounding boxes (`>= 44×44px`) and verify `.sk-header` does not clip or overlap `.sk-main`.
3. In `3D Restock Queue`:
   - Verify `#twinCanvas` height is adaptive (`240–360px`), `.sk-twin-pad-btn` >= `44×44px`, and `#inspectorCanvas` has `touch-action: none`.
   - Simulate two-finger pinch (`pointerdown` x2 with `pointerId: 1, 2` then `pointerup`) over a pin on `#twinCanvas`; assert `selectedSkuKey` does **not** change unexpectedly.
   - Tap a queue item (`+6` / `Locate in 3D`), assert button >= `44×44px`, stock increments in `sp_product_stock_v1`, and collapsible `.sk-inspector-card` toggles cleanly.
4. Switch to `Drop-Off Tracking`: verify `.sk-table-wrap` scrolls horizontally without expanding page `scrollWidth`, and `[data-inspect-sku]` buttons measure `>= 44×44px`.
5. Switch to `Aisle Heatmaps`, select `Simulated Peak`, tap a populated zone on `#hmCanvas1`; assert `#hmTooltip1` appears inside canvas bounds and the matching `#hmAisleBreakdown` row gains `.is-selected`.
6. Switch to `Daily, Weekly & Monthly Reports`, cycle `Daily` -> `Weekly` -> `Monthly`, verify `.sk-analytics-grid` & `.sk-report-highlights` stack into 1 column, `#repTableWrap` scrolls smoothly with sticky first column, and `Export CSV` / `[data-rep-inspect]` buttons measure `>= 44×44px`.

### Test B — Landscape `844×390` (`hasTouch: true`)
1. Resize/open `http://127.0.0.1:8010/shopkeeper.html` at `844×390`.
2. Assert `.sk-header` compacts cleanly, `document.documentElement.scrollWidth === 844`, and `#twinCanvas` renders visibly inside `390px` height (`>= 200px` visible height, no clipped `340px` fixed row overflow).
3. Cycle all 4 tabs (`3D Restock Queue`, `Drop-Off Tracking`, `Aisle Heatmaps`, `Daily, Weekly & Monthly Reports`), verify every `.sk-table-wrap` fits within `390px` viewport without clipping pagination bars, all interactive buttons meet `>= 44×44px`, and zero console/page errors occur.
