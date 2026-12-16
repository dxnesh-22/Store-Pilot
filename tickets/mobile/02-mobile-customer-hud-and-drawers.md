# Ticket 02: Mobile Customer HUD, Search & Bottom-Sheet Drawers

- **Priority:** P0 (Core Customer Mobile Layout)
- **Dependencies:** Ticket `01` (`01-pwa-mobile-shell.md`)
- **Capacitor Readiness Scope:** Web-layer safe-area inset margins, touch target sizing, and `100dvh` bottom sheets only.

---

## 1. Exact Target Files

| Action | File Path | Purpose |
|---|---|---|
| Modify | `index.html` | Refactor Customer top bar markup/inline styles, bottom-sheet drawer open/close positioning, `16px` search input, and dead `#hudRightDrawer` cleanup |
| Modify | `assets/css/storepilot.css` | Add mobile portrait (`<= 768px`) and mobile landscape (`<= 920px` + `orientation: landscape` / `max-height: 500px`) HUD, search, and bottom-sheet styles with `>= 44×44px` touch targets |

---

## 2. Audit Baseline & Current Gaps

1. **Mobile Landscape Blind Spot (`assets/css/storepilot.css:1323-1566`)**:
   - Mobile HUD styles live only inside `@media (max-width: 768px)` (`storepilot.css:1323`). At `844×390` landscape, `844px > 768px`, so the **desktop layout renders inside `390px` of vertical height**: `.hud-top` wraps into 2 rows (~110px), `.minimap-wrap` (`156×156px`) overlaps `.hud-top` row 2 and `.mobile-controls-wrap` (`bottom: 138px`), and `.hud-bottom` collides with the lower HUD.
2. **Cramped Top Bar & Undersized Buttons (`index.html:42-79`, `assets/css/storepilot.css:1324-1413`)**:
   - At `<= 768px`, `.hud-top` uses horizontal scrolling (`overflow-x: auto; flex-wrap: nowrap`), hides `.hud-brand-panel` (`1341`), and squeezes `#hudSearchWrap` to `flex: 0 1 112px; min-width: 88px; max-width: 120px !important` (`1400-1404`).
   - `#productSearchInput` (`index.html:65-67`) uses inline `font-size: 12px` (and `storepilot.css:1388` sets `12px`), triggering automatic iOS Safari page zoom on focus.
   - `#checklistBtn`, `#scanListBtn`, `#reanchorBtn`, `#miniCartBtn` (`index.html:71-78`) sit outside `.hud-nav-panel`, bypassing `.hud-nav-panel .btn { min-height: 44px }` (`storepilot.css:1371-1376`) and remaining ~28px tall.
   - `#crowdDemoGroup` (`index.html:56-62`) uses inline `padding: 3px 7px; font-size: 10.5px;` inside `.hud-nav-panel`, breaking single-row height and failing `44×44px`.
3. **Orphaned Drawer Code vs Active Inline-Positioned Drawers (`index.html:98-131`, `470-524`, `3744-3755`, `3987-4000`, `assets/css/storepilot.css:368-457`, `1414-1452`)**:
   - `index.html:470-524`, `2579-2581`, `9174`, `9185` and `storepilot.css:368-457`, `1414-1452` reference `#hudRightDrawer`, `#btnHudDrawer`, `#btnHudDrawerClose`, `#cartCount`, and `#listCount` — **none of these elements exist in `index.html` DOM**.
   - Active drawers `#checklistDrawer` (`index.html:98-114`) and `#miniCartDrawer` (`116-131`) carry inline `position:fixed; top:56px; width:300px; max-height:70vh` and JS handlers (`3987-4000`, `3744-3753`) that hardcode `top = rect.bottom + 8`, `drawerW = 300`, `left`/`right`, ignoring mobile bottom-sheet ergonomics.
4. **Undersized Drawer / Search Action Targets (`index.html:103-123`, `3678-3681`, `3888`, `4215-4239`, `storepilot.css:144-147`)**:
   - `#checklistScanBtn`, `#checklistClearBtn`, `#checklistCloseBtn`, `#routeModeToggleBtn`, `#miniCartClearBtn`, `#miniCartCloseBtn`, `[data-cl-del]`, `[data-mc-dec]`, `[data-mc-inc]`, `[data-mc-del]`, `[data-sr-add-list]`, `.sp-alt-item`, and `.btn-icon-close` (`min-width: 30px`) are all `< 44×44px`.
5. **Search Dropdown Overlap (`storepilot.css:1406-1412`)**:
   - `#productSearchResults` anchors at `top + 58px` with `max-height: 46vh`, overlapping the minimap, `#nearBanner`, and `.mobile-controls-toggle` below the top bar.

---

## 3. Detailed Requirements

### 3.1 Dual Mobile Breakpoint Strategy (`assets/css/storepilot.css`)
Define a unified mobile HUD layout activation for both portrait and landscape phones:
- **Mobile Portrait:** `@media (max-width: 768px)` (covers `375×844` and `390×844`).
- **Mobile Landscape:** `@media (max-width: 920px) and (orientation: landscape), (max-height: 500px) and (pointer: coarse)` (covers `844×390` cleanly without affecting `1024×768`+ tablets/desktops).

### 3.2 Compact Single-Row Mobile Top Bar (`index.html` + `assets/css/storepilot.css`)
1. **Top Bar Structure**:
   - Move inline styles out of `#hudSearchWrap`, `#productSearchInput`, `#checklistBtn`, `#scanListBtn`, `#reanchorBtn`, `#miniCartBtn`, and `#crowdDemoGroup` into semantic CSS classes so desktop layout remains unchanged while mobile breakpoints cleanly restyle them.
   - Keep a **single compact non-wrapping top row** (`height ~52–56px` + `env(safe-area-inset-top)`) containing high-priority controls:
     - Floor toggle (`#btnFloor1` / `#btnFloor2` or compact `F1` / `F2` labels on `<= 420px`, `>= 44×44px`)
     - Search trigger/bar: On mobile portrait (`<= 768px`), either a `>= 44×44px` Search toggle button (`#mobileSearchToggleBtn`) that expands a full-width top search bar + results sheet, OR a flex search input with `min-width >= 140px` when expanded so typing is never squeezed into `88px`. On mobile landscape (`844×390`), keep `#hudSearchWrap` inline with `min-width: 170px` (`font-size: 16px`).
     - Primary action buttons: `#checklistBtn` (`List (N)`), `#scanListBtn` (`Scan`), `#reanchorBtn` (`Anchor`/`Re-anchor`), `#miniCartBtn` (`Cart (N)`), all `min-width: 44px; min-height: 44px`.
   - Hide `.hud-brand-panel` on mobile portrait and landscape (`844×390`) to preserve horizontal space.
   - Coordinate `#crowdDemoGroup` with Ticket `04`: hide `#crowdDemoGroup` from the narrow mobile `.hud-top` bar on mobile viewports so it does not bloat the single-row top bar (Ticket `04` renders it in the thumb-reachable mobile dock, while desktop keeps it in `.hud-nav-panel`).

### 3.3 Full-Width Bottom-Sheet Drawers (`#checklistDrawer` & `#miniCartDrawer`)
1. **Responsive Drawer Positioning (`index.html` + `storepilot.css`)**:
   - Create a helper `isCompactMobileHud()` matching `(window.innerWidth <= 768) || (window.innerWidth <= 920 && window.innerHeight <= 500)`.
   - On desktop (`!isCompactMobileHud()`): preserve existing anchored popover positioning (`top: rect.bottom + 8`, `width: 300px`).
   - On mobile (`isCompactMobileHud()`):
     - Clear inline `top`/`left`/`right` overrides or apply a `.sp-bottom-sheet` class so `#checklistDrawer` and `#miniCartDrawer` render as **full-width bottom sheets**:
       - `position: fixed; left: max(8px, env(safe-area-inset-left)); right: max(8px, env(safe-area-inset-right)); bottom: max(0px, env(safe-area-inset-bottom)); top: auto; width: auto;`
       - Portrait (`390×844`): `max-height: min(68dvh, 520px);`
       - Landscape (`844×390`): `max-height: min(76dvh, 290px);`
       - Rounded top corners (`border-radius: 16px 16px 0 0`), optional backdrop scrim (`rgba(2, 6, 23, 0.55)`) that closes the active sheet on tap, and drag-handle visual pill at the top.
   - Opening a bottom sheet MUST close any other open drawer/search dropdown (`closeTopPopovers`) and temporarily yield/lower z-index or hide conflicting floating controls (`.loc-hud`, `.controls-bar`, `#nearBanner`) while the sheet is open so zero UI elements overlap.
2. **Orphaned Code Cleanup**:
   - Remove dead references to nonexistent `#hudRightDrawer`, `#btnHudDrawer`, `#btnHudDrawerClose`, `#cartCount`, `#listCount` in `index.html:470-524`, `2579-2581`, `9174`, `9185` and dead `.hud-right` / `.hud-drawer-*` CSS rules in `storepilot.css:368-457`, `1414-1452` (confirming first via search that no `tests/*.mjs` or `window.storePilot` consumer depends on them).

### 3.4 Full-Width Accessible Search Input & Dropdown (`#productSearchInput` & `#productSearchResults`)
1. **iOS Auto-Zoom Prevention**:
   - Set `font-size: 16px; min-height: 44px;` on `#productSearchInput` on mobile (`<= 768px` and mobile landscape).
2. **Non-Overlapping Search Results Sheet**:
   - On mobile (`isCompactMobileHud()`), render `#productSearchResults` as a clean full-width overlay sheet below the top bar (`position: fixed; top: calc(max(8px, env(safe-area-inset-top)) + 56px); left: max(8px, env(safe-area-inset-left)); right: max(8px, env(safe-area-inset-right)); bottom: auto; max-height: calc(100dvh - 80px - env(safe-area-inset-top) - env(safe-area-inset-bottom)); z-index: 55;`) with a close/dismiss affordance and `touch-action: pan-y`.
   - When `#productSearchResults` is visible on mobile, ensure `#minimapWrap`, `#nearBanner`, and `.mobile-controls-toggle` sit at lower z-index (`<= 30`) so the search sheet cleanly overlays the scene without visual clutter or trapped taps.

### 3.5 `>= 44×44px` Touch Targets Across All HUD & Drawer Controls
Enforce `min-width: 44px; min-height: 44px;` on mobile for:
- Top bar buttons: `#btnFloor1`, `#btnFloor2`, `#checklistBtn`, `#scanListBtn`, `#reanchorBtn`, `#miniCartBtn`, `#mobileSearchToggleBtn` (if added).
- Drawer headers & controls: `#checklistScanBtn`, `#checklistClearBtn`, `#checklistCloseBtn`, `#routeModeToggleBtn`, `#miniCartClearBtn`, `#miniCartCloseBtn`, `.btn-icon-close`.
- Dynamic checklist & cart rows: `[data-cl-del]` (`index.html:3888`), `[data-mc-dec]`, `[data-mc-inc]`, `[data-mc-del]` (`3678-3681`), `[data-sr-add-list]` (`4238`), and `.sp-alt-item` (`4215`, `min-height: 48px` with comfortable padding).

### 3.6 Backwards Compatibility
- Preserve exact DOM IDs (`#btnFloor1`, `#btnFloor2`, `#productSearchInput`, `#productSearchResults`, `#checklistBtn`, `#checklistDrawer`, `#checklistItems`, `#checklistRouteEta`, `#routeModeToggleBtn`, `#scanListBtn`, `#reanchorBtn`, `#miniCartBtn`, `#miniCartDrawer`, `#miniCartItems`, `#miniCartTotal`) and `window.storePilot` APIs (`addMetaToChecklist`, `addMetaToMiniCart`, `addToShoppingList`, `getShoppingList`, `getCartState`, `getRouteState`) as well as `localStorage['sp_mini_cart_v1']` persistence.

---

## 4. Objective Acceptance Criteria

- [ ] On both `390×844` (and `375×844`) portrait and `844×390` landscape, `.hud-top` renders in a single compact row (`height <= 64px` excluding safe-area top) with zero text clipping and `0px` horizontal document overflow (`document.documentElement.scrollWidth <= window.innerWidth`).
- [ ] Every visible interactive control in `.hud-top`, `#checklistDrawer`, `#miniCartDrawer`, and `#productSearchResults` has `getBoundingClientRect().width >= 44` and `height >= 44`.
- [ ] `getComputedStyle(document.getElementById('productSearchInput')).fontSize` is `>= 16px` on mobile portrait and mobile landscape.
- [ ] Opening `#checklistDrawer` or `#miniCartDrawer` at `390×844` and `844×390` positions it as a full-width bottom sheet (`bottom: 0`, `width >= window.innerWidth - 24`, `max-height` fitting within `100dvh`) with zero overlap against `.hud-top`, and mutually closes the other drawer / search dropdown.
- [ ] Opening `#productSearchResults` (typing e.g. `"milk"` or `"apple"`) displays full-width results and Similar In-Stock Alternatives (when OOS) with `>= 44px` `+ List` and `.sp-alt-item` tap targets, without overlapping `.hud-top`.
- [ ] Zero orphaned `#hudRightDrawer` / `#btnHudDrawer` errors or dead listeners remain, and active `miniCart` (`addMetaToMiniCart` / `sp_mini_cart_v1`) plus legacy `window.storePilot` APIs (`getShoppingList()`, `getCartState()`) continue working identically.
- [ ] `0` `pageerror` and `0` `console.error` across all interactions.

---

## 5. Mobile Viewport Test Plan

Test target: `http://127.0.0.1:8010/index.html`

1. **Portrait (`390×844` & `375×844`, `hasTouch: true`, `deviceScaleFactor: 3`)**:
   - Verify `.hud-top` bounding box height `<= 64px`, `scrollWidth <= 390` (or `375`), and all visible buttons measure `>= 44×44px`.
   - Tap/focus `#productSearchInput` (or `#mobileSearchToggleBtn` → `#productSearchInput`); verify computed `fontSize === '16px'`. Type `"apple"`, assert `#productSearchResults` spans full mobile width below `.hud-top`, `[data-sr-add-list]` buttons are `>= 44×44px`, and tapping `+ List` increments `#checklistBtn` to `List (1)`.
   - Tap `#checklistBtn`; assert `#checklistDrawer` opens docked to bottom edge (`rect.bottom <= 844`, `rect.left <= 16`, `rect.right >= 374`), does not intersect `.hud-top`, and tapping `#checklistCloseBtn` (`>= 44×44px`) closes it.
   - Add an item to the active mini-cart via `window.storePilot.addMetaToMiniCart(window.storePilot.getRackCatalog()[0])` or a shelf pick, then tap `#miniCartBtn`; assert `#miniCartDrawer` opens as a full-width bottom sheet with `>= 44×44px` `−`, `+`, `✕`, `Clear`, and `Close` buttons; verify `+` / `−` updates `#miniCartTotal`, `#miniCartBtn`, `#miniCartItems`, and `localStorage.getItem('sp_mini_cart_v1')`.
2. **Landscape (`844×390`, `hasTouch: true`, `deviceScaleFactor: 3`)**:
   - Verify mobile landscape media query activates: `.hud-brand-panel` is hidden, `.hud-top` stays single-row (`height <= 64px`), and no HUD panels overlap in the `390px` vertical viewport.
   - Open `#checklistDrawer`, `#miniCartDrawer`, and `#productSearchResults` sequentially; assert each fits cleanly inside `390px` height (`rect.top >= hudTopRect.bottom`, `rect.bottom <= 390`) with scrollable inner content and `>= 44×44px` close buttons.
