# Ticket 03: Mobile Touch Controls, Tap-to-Inspect Card & Raycast Picking

- **Priority:** P1 (Core Customer 3D Interaction)
- **Dependencies:** Tickets `01` and `02`
- **Capacitor Readiness Scope:** Web-layer Pointer Events (`pointerType === 'touch'`), `touch-action: none`, multi-touch isolation, and WebView-safe tap tolerances only.

---

## 1. Exact Target Files

| Action | File Path | Purpose |
|---|---|---|
| Modify | `assets/js/mobile-controls.js` | Ergonomic portrait/landscape thumbstick, smooth response curve, optional floating/re-center behavior, and `>= 44×44px` toggle management |
| Modify | `index.html` | Suppress touch `pointermove` hover tooltips, tune touch look + tap-vs-drag threshold, add tap-to-inspect bottom product card + safe checkout prompt, and upgrade touch raycast hit radius & flat proxies |
| Modify | `assets/css/storepilot.css` | Style tap-to-inspect bottom product card, safe touch checkout card, and ergonomic portrait/landscape walk-pad + toggle placement |

---

## 2. Audit Baseline & Current Gaps

1. **Virtual Joystick Placement & Toggle Collisions (`assets/js/mobile-controls.js:7-207`, `assets/css/storepilot.css:1212-1294`, `1472-1492`)**:
   - `isTouchOrNarrowViewport()` (`mobile-controls.js:7-13`) checks `(pointer: coarse)` or `innerWidth <= 900`.
   - `createMobileControls()` (`15-207`) only supports a fixed-center `.joystick-base` (`114×114` / `104×104`, `maxRadius = 38`, `deadzone = 0.12`).
   - In landscape (`844×390`, `<= 900px` and `> 768px`), `.mobile-controls-toggle` renders at `bottom: 12px; right: 12px` (`storepilot.css:1212-1215`), directly colliding with the right-thumb camera look drag zone, while `.mobile-controls-wrap` sits at `bottom: 138px` (`1284`), colliding with the expanded desktop minimap (`top: 74px`).
2. **Touch Hover Leakage (`index.html:6804-6868`)**:
   - `renderer.domElement.addEventListener('pointermove', ...)` (`6851-6868`) invokes `updateHoverAt(e.clientX, e.clientY)` unconditionally — **even when `e.pointerType === 'touch'`**.
   - On touch devices, this causes `#hoverProductCard` (`81-93`) and `#checkoutHoverHint` (`94-96`, `6806-6828`) to flash or remain stuck at the last touch coordinate.
3. **Desktop Hover-Only Product Card & Immediate Checkout Trap (`index.html:81-93`, `3319-3339`, `6893-6917`)**:
   - `#hoverProductCard` has `pointer-events: none` and instructs `"Click product to add to cart"` or `"Out of stock — search for similar alternatives"`. Touch users cannot hover to preview price, location, stock, or alternatives before adding.
   - `pointerup` (`6893-6917`) rejects taps if `dist > 5 || elapsed > 450` (`6898` — `5px` is too tight for capacitive finger taps on 3x DPR screens).
   - When a tap succeeds, `target.kind === 'product'` (`6905-6908`) immediately calls `addMetaToMiniCart(target.meta)` with no inspection/OOS alternative UI, and `target.kind === 'checkout'` (`6901-6904`) **immediately calls `completeMiniCartCheckout(target.floor)`**, risking accidental premature checkout from a single stray tap near the counter.
4. **Strict Single-Ray Picking on Thin/Flat Shelf Products (`index.html:2035-2038`, `2222-2248`, `6707-6795`)**:
   - `flatPickProxyTargets` (`2035-2038`, `2222-2248`) only generates `0.040×0.045×0.040m` boxes for items with `instSizeY < 0.045 || instSizeX < 0.040 || instSizeZ < 0.040`.
   - `pickPointerTargetAt(clientX, clientY)` (`6707`) casts only a single zero-radius ray, causing thin packets, bottles, trays, and plates to miss frequent finger taps.

---

## 3. Detailed Requirements

### 3.1 Upgrade `assets/js/mobile-controls.js`
1. **Ergonomic Portrait & Landscape Positioning**:
   - In both portrait (`<= 768px`) and landscape (`<= 920px` + `orientation: landscape` / `max-height: 500px`), dock `.mobile-controls-wrap` cleanly in the bottom-left thumb zone above `.loc-hud` without overlapping `.loc-hud`, `.controls-bar`, or `.minimap-wrap`.
   - Move `.mobile-controls-toggle` (`>= 44×44px`) out of the bottom-right look-drag corner in landscape (`844×390`)—e.g., top-left below `.hud-top` (matching portrait `1473-1477`) or integrated cleanly beside the left thumb-dock—so the entire right half of the 3D canvas remains unobstructed for camera look drags.
2. **Smooth Responsive Thumbstick & Multi-Touch Isolation**:
   - Support an optional `recenterOnDown: true` mode (or generous outer touch capture padding around `.joystick-base`) so if the shopper's left thumb lands slightly off-center inside the walk-pad zone, the stick origin smoothly tracks or captures reliably without snapping the shopper backward.
   - Apply a smooth quadratic/cubic response curve after deadzone (`scaled * (0.45 + 0.55 * scaled)`) for fine shelf-aisle micro-stepping as well as brisk aisle walking.
   - Maintain strict `pointerId` isolation (`activePointerId`, `isPointerActive(pointerId)`, `stopPropagation()`) and keep existing public return contract (`{ getInput, isPointerActive, setVisible, isVisible, destroy }`).

### 3.2 Smooth Touch-Drag Look & Touch Hover Suppression (`index.html`)
1. **Suppress `#hoverProductCard` & `#checkoutHoverHint` on Touch (`index.html:6804-6868`)**:
   - In `renderer.domElement`'s `pointermove` listener (`6851-6868`), if `e.pointerType === 'touch'`, **skip `updateHoverAt`** and immediately ensure both `hideProductHoverCard()` and `hideCheckoutHoverHint()` are called (`#hoverProductCard` and `#checkoutHoverHint` stay hidden for touch pointers).
   - Also in `updateHoverAt` (`6804-6828`), guard with a `pointerType` check or `lastPointerType === 'touch'` early return so neither `#hoverProductCard` nor `#checkoutHoverHint` can ever appear during or after touch input.
2. **Touch Look Sensitivity & Tap-vs-Drag Tuning (`index.html:2895-2909`, `6876-6917`)**:
   - Track `downPos.pointerType = e.pointerType` on `pointerdown` (`6880`).
   - When `e.pointerType === 'touch'`, use a `12px` tap movement threshold (`const maxTapDist = e.pointerType === 'touch' ? 12 : 5;`) in `pointerup` (`6898`), while keeping `elapsed <= 450`.
   - Ensure simultaneous left-thumb joystick (`mobileControls.isPointerActive(e.pointerId)`) and right-thumb look (`povPointerId`) remain isolated across multi-touch `pointerdown`/`pointermove`/`pointerup`/`pointercancel`.

### 3.3 Tap-to-Inspect Bottom Product Card & Safe Checkout Prompt (`index.html` + `storepilot.css`)
1. **Touch Product Inspect Card (`#touchInspectCard`)**:
   - On touch taps (`e.pointerType === 'touch'` or `isTouchOrNarrowViewport()` when `target.kind === 'product' && target.meta`), open an interactive bottom product card (`#touchInspectCard`, `pointer-events: auto`, `z-index: 46`, anchored at bottom with `env(safe-area-inset-bottom)` and responsive max-width `<= 460px` centered on landscape / full-width with `8px` side gutters on portrait):
     - Header: Product name (`meta.name`), price (`₹...`), category (`meta.category`), Location (`Floor • Rack (Side) • Shelf • Slot`), live stock badge (`getStockBadgeInfo(stock)`), and `>= 44×44px` Close (`✕`) button.
     - Primary Actions (`>= 44×44px` touch targets):
       - **One-Tap `Add to Cart`**: calls `addMetaToMiniCart(meta)`, updates live stock badge inside the card, and shows confirmation feedback (disabled with `"Out of Stock"` label when `stock <= 0`).
       - **`+ List`**: calls `addMetaToChecklist(meta)` (when `stock > 0`).
     - **Inline Similar In-Stock Alternatives (`stock === 0`)**: calls `findSimilarInStockProducts(meta, 4)` (`index.html:4021-4136`) and renders up to 4 tappable alternative cards inside `#touchInspectCard` (name, Floor/Rack/Price, stock badge, and `>= 44×44px` one-tap `+ Cart` button calling `addMetaToMiniCart(altMeta)`).
   - Sync stock updates: `refreshStockDependentUi()` (`index.html:3341`) MUST also refresh `#touchInspectCard` if open.
   - Desktop mouse hover (`e.pointerType === 'mouse'`) keeps existing `#hoverProductCard` + click-to-add behavior unchanged.
2. **Safe Touch Tap Behavior on `target.kind === 'checkout'` (`index.html:6901-6904`)**:
   - When `target.kind === 'checkout'` is tapped with `e.pointerType === 'touch'`:
     - **Do NOT** immediately call `completeMiniCartCheckout(target.floor)` on the raw single tap.
     - Instead, open the bottom inspect/confirm prompt (`#touchInspectCard` in checkout mode or dedicated `#touchCheckoutCard`) showing:
       - `Floor ${target.floor} Checkout Counter`
       - Queue & estimated wait (`getCheckoutWaitInfo(target.floor)`)
       - Current Cart summary (`${cnt} item(s) • ₹${tot.toFixed(0)}`)
       - Explicit `>= 44×44px` **`Complete Checkout`** button (which invokes `completeMiniCartCheckout(target.floor)` and closes the card) and **`Cancel`** (`>= 44×44px`) button. If cart is empty, disable `Complete Checkout` and show `"Add items to cart before checking out"`.
   - Preserve `window.storePilot.completeMiniCartCheckout`, `window.storePilot.addMetaToMiniCart`, `window.storePilot.checkoutCart`, and desktop mouse click behavior intact (optionally expose a `window.storePilot.getMiniCartState()` helper returning `{ count, total, items }` alongside `#miniCartBtn` / `localStorage['sp_mini_cart_v1']`).

### 3.4 Generous Touch Hit Radius & Expanded Flat Product Proxies (`index.html`)
1. **Expanded Flat/Thin Product Proxies (`index.html:2035-2038`, `2222-2248`)**:
   - Expand `needsFlatProxy` threshold (`instSizeY < 0.060 || instSizeX < 0.055 || instSizeZ < 0.055`) and minimum proxy dimensions (`pw >= 0.055`, `ph >= 0.060`, `pd >= 0.055`) so thin packets, pouches, bottles, and plates have forgiving invisible pick volumes without clipping into adjacent slots.
2. **Screen-Space Radial Multi-Ray Fallback (`pickPointerTargetAt`, `index.html:6707-6795`)**:
   - Accept optional `{ touchRadiusPx = 0 }` (default `0` for mouse hover/click; pass `16` for `e.pointerType === 'touch'`).
   - Run exact center ray first (`clientX, clientY`). If center ray returns `kind === 'none'` (or hits background/occluder) and `touchRadiusPx > 0`, sample a compact radial ring (e.g., 6 points at `r = 8px` and 6 points at `r = 16px`, clamped within canvas bounds) and select the closest unoccluded `product` hit (keeping occlusion checks against `collidableFloor1` / `collidableFloor2` strict so products *behind* solid rack walls are never picked through shelves).

---

## 4. Objective Acceptance Criteria

- [ ] Moving or dragging with `pointerType === 'touch'` NEVER displays `#hoverProductCard` or `#checkoutHoverHint` (`style.display === 'none'`).
- [ ] Left-thumb joystick + right-thumb camera drag operate simultaneously with zero `pointerId` interference, and `.mobile-controls-toggle` (`>= 44×44px`) does not sit inside the right-thumb look zone in either `390×844` or `844×390`.
- [ ] A touch tap with `6–11px` natural finger jitter (`elapsed <= 450ms`) on a visible shelf product reliably opens `#touchInspectCard` instead of being discarded as a drag.
- [ ] Tapping `Add to Cart` (`>= 44×44px`) inside `#touchInspectCard` calls `addMetaToMiniCart(meta)`, increments the active cart count/total reflected in `#miniCartBtn`, `#miniCartItems`, `#miniCartTotal`, and `localStorage.getItem('sp_mini_cart_v1')` (and `window.storePilot.getMiniCartState()` if added), and updates the card's live stock badge.
- [ ] Tapping an out-of-stock (`stock === 0`) shelf product opens `#touchInspectCard` showing `Similar In-Stock Alternatives` from `findSimilarInStockProducts`, and tapping an alternative's `+ Cart` (`>= 44×44px`) adds that alternative to cart.
- [ ] Tapping `target.kind === 'checkout'` with `pointerType === 'touch'` opens the checkout confirmation card without finalizing checkout prematurely; tapping `Complete Checkout` (`>= 44×44px`) completes checkout.
- [ ] Thin/flat shelf products (`instSizeY < 0.060`) are reliably pickable via touch taps within a `16px` screen radius without picking products occluded behind solid rack walls.
- [ ] `0` `pageerror` and `0` `console.error` at `390×844` and `844×390`.

---

## 5. Mobile Viewport Test Plan

Test target: `http://127.0.0.1:8010/index.html`

1. **Portrait (`390×844`, `hasTouch: true`, `deviceScaleFactor: 3`)**:
   - Confirm virtual joystick `.mobile-controls-wrap` is visible, does not overlap `.loc-hud` or `.minimap-wrap`, and `.mobile-controls-toggle` is `>= 44×44px`.
   - Simulate simultaneous multi-touch: pointer 1 drags inside `.joystick-base` (`getMovementState()` x/z changes), pointer 2 drags right half of `renderer.domElement` (camera `yaw`/`pitch` updates); confirm `#hoverProductCard` and `#checkoutHoverHint` remain `display: none`.
   - Walk near a Floor 1 rack and tap a visible shelf product (including a `9px` jitter touch move between `pointerdown` and `pointerup`); verify `#touchInspectCard` opens at the bottom, verify `Add to Cart` and `+ List` buttons are `>= 44×44px`, tap `Add to Cart`, and confirm `#miniCartBtn`, `#miniCartTotal`, `#miniCartItems`, and `localStorage.getItem('sp_mini_cart_v1')` increment by 1 unit.
   - Set a shelf product's stock to `0` (via `localStorage` / `window.storePilot` helper), tap it on shelf, and assert `#touchInspectCard` renders `Similar In-Stock Alternatives`; tap an alternative's `+ Cart` button and assert cart updates.
   - Move near checkout counter (`target.kind === 'checkout'`) and tap it with `pointerType: 'touch'`; assert cart is **not** immediately cleared and the checkout confirm card appears with `>= 44×44px` `Complete Checkout` and `Cancel` buttons; tap `Complete Checkout` and verify checkout succeeds.
   - Tap a thin/flat shelf SKU slightly off-center (`10–14px` offset) and verify `pickPointerTargetAt(..., { touchRadiusPx: 16 })` resolves the product cleanly.
2. **Landscape (`844×390`, `hasTouch: true`, `deviceScaleFactor: 3`)**:
   - Verify `.mobile-controls-toggle` is positioned clear of the right-thumb look zone and `.mobile-controls-wrap` does not overlap `.hud-top` or `.hud-bottom`.
   - Tap a shelf product; verify `#touchInspectCard` fits cleanly inside `390px` height (`rect.top >= hudTop.bottom`, `rect.bottom <= 390`) with `>= 44×44px` buttons and zero horizontal overflow.
