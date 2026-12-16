# Ticket 04: Mobile Minimap, Routing & Crowd Controls

- **Ticket ID**: `04`
- **Priority / Phase**: Phase 2 (depends on `01`, `02`, and layout coordination with `03`)
- **Status**: Planned (Step 1 — Audit & Specification Only)
- **Web-Layer Capacitor Readiness**: Strictly web-layer (touch-first 2D canvas gestures, `touch-action: none` on interactive map overlay, responsive `100dvh` & `env(safe-area-inset-*)` sizing; no native Capacitor configuration).

---

## 1. Exact Target Files

When approved for implementation, **only** the following files will be modified:
- `assets/js/minimap.js` — Mobile-adaptive corner/expanded minimap lifecycle, landscape collapse fix, expanded modal canvas sizing, pinch-to-zoom / zoom controls, on-map Floor 1 / Floor 2 toggle, high-contrast dual-color crowd reroute & NPC/GPS clarity, and compact legend.
- `index.html` — Minimap HTML controls (expanded overlay container/backdrop, Floor 1/2 toggle button, zoom controls, legend slot), relocation/mirroring of `Collection Mode` (`#routeModeToggleBtn`) and `Crowd` (`#crowdLessBtn`, `#crowdMediumBtn`, `#crowdMoreBtn`) into a thumb-reachable mobile control dock/strip, and floor/crowd callback wiring to `focusFloor(1|2)` and `npcManager`.
- `assets/css/storepilot.css` — Responsive styles for compact corner minimap, expanded tap-to-open map overlay, on-map controls (`>= 44×44px`), and thumb-reachable mobile Collection Mode + Crowd control dock across `375×844` / `390×844` portrait and `844×390` landscape.

*(Strictly NO edits to native Capacitor files, `shopkeeper.html`, or test tolerance files.)*

---

## 2. Audit Baseline & Current Gaps

### 2.1 Minimap Collapse & Landscape Overlap (`assets/js/minimap.js`, `assets/css/storepilot.css`)
- **Landscape Auto-Expand Collision**: `assets/js/minimap.js:35` initializes `let expanded = window.innerWidth > 768;` and `onResize()` (`495-501`) resets `applyExpanded(window.innerWidth > 768)` whenever `!userToggled`. At `844×390` landscape (`844 > 768`), the minimap starts expanded (`156×156px` at `top: 74px; left: 12px` via desktop `.minimap-wrap`), colliding with the wrapped `.hud-top` bar and `.mobile-controls-wrap` (`bottom: 138px; left: 14px`).
- **No Tap-to-Expand Overlay on Mobile**: Under `@media (max-width: 768px)` (`assets/css/storepilot.css:1454-1470`), `.minimap-wrap` anchors at top-right (`top: calc(max(8px, env(safe-area-inset-top)) + 58px); right: max(8px, env(safe-area-inset-right))`) and shrinks `#minimapCanvas` to `136×136px`. Tapping the canvas does nothing; users must hit `#minimapToggleBtn` (`Map` / `Hide`) to view a cramped `136×136px` canvas with no full-screen/expanded inspection overlay.
- **No Pinch-to-Zoom or On-Map Floor Switcher**: `assets/js/minimap.js:483-486` only writes `MAP • F${floor}` into `#minimapTitle` (`index.html:248`). There is no on-map Floor 1 / Floor 2 toggle synced with `window.focusFloor` (`index.html:1612-1638`) and no zoom/pan support in expanded view. Also, `#minimapCanvas` (`index.html:252`) lacks `touch-action: none` in CSS for pinch/pan gestures.

### 2.2 Dual-Color Crowd Reroute, NPC & GPS Ring Clarity (`assets/js/minimap.js`, `assets/js/npc-shoppers.js`, `index.html`)
- **Cross-Module Crowd & Reroute Coupling**:
  - `index.html:7532-7587` drives demo crowd density (`CROWD_MODE_COUNTS = { less: 2, medium: 8, more: 28 }`, `CROWD_CHECKOUT_SEEDS = { less: { 1: 0, 2: 0 }, medium: { 1: 2, 2: 0 }, more: { 1: 5, 2: 1 } }`), calling `npcManager.setTargetCount(targetN, { distributeInAisles: true, checkoutSeedCounts })` (`assets/js/npc-shoppers.js:1160-1210`) and `updateChecklistNavigation()` (`index.html:7578`).
  - `assets/js/npc-shoppers.js` provides live shopper positions via `getMinimapMarkers()` (`1217`) and checkout queue load/wait estimates via `getCheckoutQueueCounts()` (`1218`) and `getCheckoutEstimatedWaitSeconds()` (`1050-1074`, `1219`), which `index.html:788` passes into `minimap.update(...)` via `refreshMinimapFromState()` (`index.html:770-796`).
  - `index.html:7490-7810` (`computeWalkableSegmentBetween`, `buildCrowdCostGrid`, `selectNearestChecklistRoute`, `planFullChecklistRoute`) computes `baselinePolylinePoints` (uncrowded) and `polylinePoints` (crowd-rerouted) along with `routeState.crowdRerouted`.
- **Small-Canvas Readability Gaps (`assets/js/minimap.js`)**:
  - At `136×136px`, `baselinePolylinePoints` (dashed `#38bdf8`, `lineWidth: 1.8` at `256-269`) and active `polylinePoints` (`#22c55e`, `lineWidth: 2.6` at `285-298`) sit closely together with no mobile legend explaining dashed blue = baseline vs solid green = crowd-rerouted.
  - NPC markers (`npcMarkers` loop at `400-430`) render `3px` pink `#f472b6` diamonds (`r = 3`), which easily visually merge with rack borders or checklist pins (`#38bdf8`, `3.8px` radius at `391`) when `More` crowd spawns `28` NPCs (`npc-shoppers.js` + `CROWD_MODE_COUNTS.more`).
  - GPS accuracy ring (`435-455`) scales `gpsAccuracyMeters * pxPerMeter` and clamps to `maxRingRadius = Math.min(drawW, drawH) * 0.45`; at `136px`, low-precision mobile GPS fixes (`10–30m`) fill almost the entire canvas, while the `gpsStatus` (`locked` / `degraded` / `searching`) & checkout wait pill (`chkLabel` at `340-362`, `8.5px` font, `14px` tall) become hard to read at phone viewing distance.

### 2.3 Buried Collection Mode & Tiny Crowd Controls (`index.html`, `assets/css/storepilot.css`)
- **Collection Mode Buried Inside Drawer**: `#routeModeToggleBtn` (`Full Tour + Checkout` / `Nearest Item`, `index.html:108-111`, wired at `7501-7530` via `getRouteMode` / `setRouteMode`) lives exclusively inside `#checklistDrawer`, forcing mobile shoppers to open the checklist drawer just to switch routing modes while walking. Its current inline style (`padding: 3px 9px; font-size: 11px`) is also under `44px` tall.
- **Crowd Density Buttons Undersized & Crowded in Top Bar**: `#crowdDemoGroup` (`#crowdLessBtn`, `#crowdMediumBtn`, `#crowdMoreBtn`, `index.html:56-62`, wired at `7532-7587` via `getCrowdMode` / `setCrowdMode`) sits inside `.hud-nav-panel` with inline `padding: 3px 7px; font-size: 10.5px;` (~22px tall), failing `>= 44×44px` and crowding the top bar on narrow phones.

---

## 3. Detailed Requirements

### 3.1 Mobile-Adaptive Minimap & Tap-to-Expand Overlay (`assets/js/minimap.js`, `index.html`, `assets/css/storepilot.css`)
1. **Fix Compact Default on Both Portrait & Landscape**:
   - Replace `window.innerWidth > 768` check (`minimap.js:35, 497`) with a viewport/pointer helper (e.g., `isCompactViewport()` checking `window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 900 || window.innerHeight <= 520`) so **both** `390×844` portrait and `844×390` landscape start in compact corner mode (`is-collapsed` or compact corner thumbnail chip) with zero overlap against `.hud-top` or `.mobile-controls-wrap`.
   - Maintain a compact corner preview or `Map • F1/F2` chip (`>= 44×44px`) in the top-right safe area (`top: calc(max(8px, env(safe-area-inset-top)) + 56px); right: max(8px, env(safe-area-inset-right))` in portrait; cleanly offset in landscape) so shoppers can glance at direction or tap once to expand.
2. **Tap-to-Expand Modal / Fullscreen Map Overlay**:
   - Tapping the compact minimap canvas or expand button opens an expanded overlay state (`minimapWrap.classList.add('is-modal-expanded')` or dedicated backdrop/modal wrapper) sized safely within `100vw × 100dvh` (`env(safe-area-inset-*)`), leaving room for the map header, legend, and close button (`>= 44×44px`).
   - Support closing via close button (`>= 44×44px`), backdrop tap, or `Escape` key without interfering with 3D `renderer.domElement` pointer events (`e.stopPropagation()`).
   - Ensure `createMinimap` preserves all existing public return methods (`update`, `markDirty`, `setExpanded`, `isExpanded`, `destroy`) and `#minimapCanvas` / `#minimapWrap` / `#minimapToggleBtn` / `#minimapTitle` IDs.
3. **Interactive Pinch-to-Zoom, Pan & On-Map Floor 1 / Floor 2 Toggle**:
   - In expanded mode, attach multi-touch pointer/touch handlers (`touch-action: none` on `#minimapCanvas`) supporting two-finger pinch-to-zoom (`1.0×` to `3.0×`), single-finger pan when zoomed (`> 1.0×`), plus accessible `+` / `−` / `Reset` zoom buttons (`>= 44×44px`) for single-handed operation.
   - Add an on-map **Floor 1 / Floor 2** segmented toggle (`>= 44×44px` buttons) inside the expanded minimap header (and optionally a quick `F1/F2` indicator in corner mode). Allow previewing Floor 1 or Floor 2 on the map (`previewFloor` override) with an optional sync/jump callback `onFloorSelect(floor)` wired to `window.focusFloor(floor)` (`index.html:1612`), keeping `#btnFloor1` / `#btnFloor2` and `minimap.update({ floor })` synchronized.

### 3.2 Dual-Color Crowd Reroute, NPC & GPS Ring Clarity (`assets/js/minimap.js`, `assets/js/npc-shoppers.js`)
1. **Crowd Reroute & Legend Clarity**:
   - Scale stroke widths, font sizes, and marker radii proportionally with canvas size (`scaleFactor = Math.max(1, Math.min(cssW, cssH) / 180)`): in expanded mode (`>= 280px` CSS), render crisp `11–12px` labels, `3.2px` green `#22c55e` active rerouted path, and `2.2px` dashed sky-blue `#38bdf8` baseline path.
   - Add a compact, scannable legend strip inside the expanded minimap overlay showing: Active Route (Blue) / Crowd-Rerouted (Green `#22c55e`) / Original Uncrowded Path (Dashed `#38bdf8`), NPC Shoppers (`#f472b6` diamond), Target Stops (`#5eead4`), and GPS Accuracy Ring (`#2dd4bf` / `#fbbf24` dashed when degraded).
2. **NPC Density & Checkout Wait Readability**:
   - Keep `npcMarkers` fed from `npcManager.getMinimapMarkers()` (`assets/js/npc-shoppers.js:1217`) clearly distinguishable under `More` crowd (`28` NPCs): draw crisp dark outline (`#020617`) around `#f472b6` diamonds with subtle alpha/clustering clarity so checklist target pins (`#38bdf8` with white stroke) remain visually dominant over NPC diamonds.
   - Render the checkout wait pill (`getCheckoutEstimatedWaitSeconds()`, `assets/js/npc-shoppers.js:1050-1074`) with legible padding and `>= 10px` CSS font in expanded mode, and show a concise `CHK Wait` badge that never clips rack labels.
3. **GPS Accuracy Ring & Status Tag**:
   - Improve GPS accuracy ring visibility (`minimap.js:435-455`) with a subtle `gpsStatus` / accuracy badge (`±Xm` when `gpsAccuracyMeters` is finite, or `ANCHOR` / `GPS+IMU` / `QR` tag) and clear amber dashed ring when `gpsStatus === 'degraded'` or `'searching'`.

### 3.3 Thumb-Reachable Collection Mode & Crowd Controls (`index.html`, `assets/css/storepilot.css`)
1. **Mobile Quick-Control Dock / Strip**:
   - Create a thumb-reachable mobile routing & crowd dock (e.g., `#mobileRouteCrowdDock` anchored cleanly above `.hud-bottom` on the right/bottom-center or inside a dedicated compact bottom-right thumb strip — coordinated so it **never** overlaps `.mobile-controls-wrap` on the bottom-left, `#minimapWrap` on the top-right, or `#hoverProductCard` / tap-inspect bottom card from Ticket `03`).
   - On desktop (`> 900px` and fine pointer), keep existing placement intact or seamlessly synchronized so desktop UX and tests are unaffected.
2. **Relocate / Surface `Collection Mode` & `Crowd (Less / Medium / More)`**:
   - Ensure **Collection Mode** (`Full Tour + Checkout` / `Nearest Item`) is reachable in 1 tap while walking without opening `#checklistDrawer`: either relocate `#routeModeToggleBtn` into a shared responsive dock visible on mobile (while keeping `#checklistDrawer`'s header/summary in sync) or provide synced mobile quick-toggle controls that invoke `setRouteMode(...)` (`index.html:7520`) and preserve `window.storePilot.getRouteMode` / `setRouteMode` (`9049-9050`) and `#routeModeToggleBtn` ID behavior.
   - Surface `#crowdDemoGroup` (`#crowdLessBtn`, `#crowdMediumBtn`, `#crowdMoreBtn`) in the thumb-reachable mobile dock on `<= 900px` / coarse pointer (removing it from `.hud-nav-panel` crowding on mobile via CSS flex/grid or responsive container) with `min-width: 44px; min-height: 44px` on every button and active-state border/color feedback (`#38bdf8` Less / `#fbbf24` Medium / `#22c55e` More) synced with `setCrowdMode(...)` (`index.html:7568-7581`) and `npcManager.setTargetCount(...)` (`assets/js/npc-shoppers.js:1160`).
   - Preserve `window.storePilot.getCrowdMode`, `setCrowdMode`, `getRouteMode`, `setRouteMode`, `getNpcMinimapMarkers`, `getCheckoutQueueCounts`, and `getNavigationDebugState` (`index.html:9015-9056`).

---

## 4. Objective Acceptance Criteria

- [ ] **Landscape & Portrait Auto-Collapse**: On initial load at both `390×844` portrait and `844×390` landscape, the minimap starts in compact corner mode (`isExpanded() === false` or compact chip/mini-card) and `getBoundingClientRect()` has `0px` intersection with `.hud-top`, `.mobile-controls-wrap`, and `.hud-bottom`.
- [ ] **Tap-to-Expand Overlay & Controls**: Tapping the minimap opens the expanded map overlay centered within the viewport (`env(safe-area-inset-*)` respected); close button, zoom `+`/`−`/`Reset` buttons, and on-map `Floor 1` / `Floor 2` buttons all measure `>= 44×44px`.
- [ ] **Pinch-to-Zoom & Floor Sync**: In expanded mode, pinch-to-zoom (or `+`/`−` buttons) scales the floor plan between `1.0×` and `3.0×` without scrolling the document (`0px` page scroll); tapping on-map `Floor 2` switches the active floor via `focusFloor(2)` and updates `#btnFloor2`, `#charFloorBadge`, and `MAP • F2`.
- [ ] **Dual-Color Crowd Reroute & NPC Visibility**: Adding checklist items and switching Crowd to `More` (`28` NPCs via `npcManager.setTargetCount`) renders `28` NPC markers, triggers `routeState.crowdRerouted === true` when an aisle is congested, displays both dashed `#38bdf8` baseline and solid `#22c55e` active polylines on the minimap, and displays the expanded legend + readable checkout wait badge.
- [ ] **Thumb-Reachable Collection Mode & Crowd Buttons**: On `390×844` and `844×390`, `Collection Mode` and `Less` / `Medium` / `More` buttons are directly tappable without opening `#checklistDrawer`, each button measures `>= 44×44px`, clicking each triggers `setRouteMode` / `setCrowdMode` and updates `localStorage` (`sp_route_mode_v1`, `storepilot_crowd_mode_v1`), with `0` overlapping controls and `0` console/page errors.

---

## 5. Mobile Viewport Test Plan (`http://127.0.0.1:8010/index.html`)

### Test A — Portrait `390×844` (`hasTouch: true`)
1. Navigate to `http://127.0.0.1:8010/index.html` at `390×844`. Verify zero console/page errors and `document.documentElement.scrollWidth === 390`.
2. Assert minimap starts compact (not overlapping `.hud-top`, `#nearBanner`, `.mobile-controls-toggle`, or `.hud-bottom`).
3. Tap the minimap toggle/preview to open the expanded map overlay. Measure bounding boxes of close, zoom `+`/`−`/`Reset`, and `Floor 1`/`Floor 2` buttons (`width >= 44 && height >= 44`).
4. Tap `Floor 2` inside the expanded minimap; assert `window.storePilot.getMovementState().floor === 2` and `#btnFloor2.classList.contains('active')`.
5. Tap zoom `+` twice (verify zoom scale `> 1.0`), drag to pan, then tap `Reset` and close (`✕`).
6. Tap `More` in the thumb-reachable Crowd dock; assert `window.storePilot.getCrowdMode() === 'more'` and `window.storePilot.getNpcMinimapMarkers().length === 28` (once NPCs finish spawning).
7. Add 2+ Floor 1 items to checklist via search or `window.storePilot.addMetaToChecklist(...)`, toggle `Collection Mode` between `Full Tour + Checkout` and `Nearest Item` directly from the mobile dock, verify `window.storePilot.getRouteMode()` toggles and `window.storePilot.getNavigationDebugState().active === true`.
8. Re-open expanded minimap and confirm dual-color polylines (when `crowdRerouted` is active), NPC diamonds, legend, and checkout wait pill are legible with zero clipping.

### Test B — Landscape `844×390` (`hasTouch: true`)
1. Resize/open `http://127.0.0.1:8010/index.html` at `844×390`.
2. Assert `minimap.isExpanded()` is `false` on initial load (regression check for `window.innerWidth > 768` bug) and verify `0px` overlap across `.hud-top`, `#minimapWrap`, `#mobileControlsWrap`, `#mobileRouteCrowdDock`, and `.hud-bottom`.
3. Tap minimap to expand; assert expanded overlay fits within `844×390` (`height <= 390`, `overflow: hidden` on body, internal controls accessible) with `>= 44×44px` close and floor toggle buttons.
4. Toggle Crowd (`Less` -> `More`) and Collection Mode (`Full Tour + Checkout` -> `Nearest Item`) from the landscape thumb dock; verify `0` layout shifts, `0` overlapping rects, and `0` console errors.
