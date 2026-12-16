# Ticket 05: Mobile GPS, IMU, Camera Re-anchor & List Scanner

- **Ticket ID**: `05`
- **Priority / Phase**: Phase 3 (depends on `01` and `02`)
- **Status**: Planned (Step 1 — Audit & Specification Only)
- **Web-Layer Capacitor Readiness**: Strictly web-layer (`getUserMedia` rear-camera constraints + lifecycle track cleanup on `visibilitychange`/`pagehide`, `navigator.geolocation` watch/retry UX, synchronous user-gesture `DeviceMotionEvent.requestPermission()` / `DeviceOrientationEvent.requestPermission()`, `AbsoluteOrientationSensor` fallback, HTTPS/WebView insecure-context guidance; **no** native Capacitor config or project setup).

---

## 1. Exact Target Files

When approved for implementation, **only** the following files will be modified:
- `index.html` — Mobile-first GPS/IMU permission & calibration UX, `visibilitychange`/`pagehide` camera stream cleanup alongside modal close (`stopListScanCamera`, `stopReanchorCamera`, `closeListScannerModal`, `closeReanchorModal`), rear-camera `{ ideal: 'environment' }` + fallback handling in `#listScannerModal` and `#reanchorModal`, and full-screen modal markup/camera-switch controls.
- `assets/js/pdr.js` — Permission/error metadata enrichment and sensor-diagnostics helpers for mobile Safari/Chrome/WebView while **strictly preserving pure ES module compatibility (zero DOM/browser-global assumptions) with `tests/pdr-fusion.test.mjs`**.
- `assets/css/storepilot.css` — `>= 44×44px` `.loc-hud` & `#geoAnchorPanel` mobile sheet styling (`16px` inputs, `100dvh` max-height, zero overlap with `.mobile-controls-wrap`), plus full-screen (`100vw × 100dvh`) portrait and landscape side-by-side camera UI styles for `#listScannerModal` and `#reanchorModal`.

*(Strictly NO edits to `tests/pdr-fusion.test.mjs`, native Capacitor files, or `shopkeeper.html`.)*

---

## 2. Audit Baseline & Current Gaps

### 2.1 GPS & IMU Controls & Permission UX (`index.html`, `assets/js/pdr.js`, `assets/css/storepilot.css`)
- **Undersized `.loc-hud` Action Buttons**: On `<= 768px`, `.loc-hud .btn` (`assets/css/storepilot.css:1509-1513`) shrinks `#btnImuToggle` and `#btnCalibrateEntrance` (`"Set Current GPS as Store Entrance"`, `index.html:308-309`) to `min-height: 32px; padding: 4px 8px; font-size: 10.5px`, failing the `>= 44×44px` touch floor. Furthermore, `"Set Current GPS as Store Entrance"` is a long 34-character label that wraps or crowds `.loc-hud` metrics on `375px`/`390px` screens.
- **`#geoAnchorPanel` Overlap & Mobile Sizing**:
  - `assets/css/storepilot.css:1525-1539` positions `#geoAnchorPanel` at `bottom: max(160px, calc(env(safe-area-inset-bottom) + 160px))` with `max-height: calc(100vh - 220px)` (`100vh` instead of `100dvh`), directly overlapping `.mobile-controls-wrap` (`bottom: 168px` at `1486`).
  - `#geoAnchorUseGpsBtn`, `#geoAnchorSaveBtn`, `#geoAnchorResetBtn` (`index.html:292-294`) are capped at `min-height: 36px` (`1537`), and `.sp-input` (`#geoOriginLatInput`, `#geoOriginLonInput`, `#geoBearingDegInput`, `index.html:280-288`) uses `12px` font (`storepilot.css:688`), triggering iOS Safari auto-zoom on focus.
- **Sensor & GPS Permission Fallback Gaps (`assets/js/pdr.js`, `index.html`)**:
  - `PdrTracker.prototype.requestSensorPermission` (`assets/js/pdr.js:944-1092`) properly initiates `DeviceMotionEvent.requestPermission()` and `DeviceOrientationEvent.requestPermission()` synchronously (`996-1010`), and `_attachListeners()` (`751-788`) attaches `devicemotion`, `deviceorientationabsolute`, `deviceorientation`, and `AbsoluteOrientationSensor` (`770-785`).
  - However, in `index.html:1100-1111` (`warnIfInsecureContext`) and `1259-1284` (`handleGpsWatchError`), denied permissions, iOS Safari Motion & Orientation settings blocks, Android insecure-HTTP contexts, or `GPS` timeouts only flash a transient toast (`showCartToast`) and silently stay in `anchor_only` / `denied` without an actionable mobile retry/guidance banner inside `.loc-hud` or `#geoAnchorPanel`.
  - `assets/js/pdr.js` is directly imported and unit-tested in Node.js by `tests/pdr-fusion.test.mjs:1-26` (using mock `window` and `storage` objects); any changes in `pdr.js` must remain 100% pure JS without top-level `window`/`document`/`navigator` dependencies.

### 2.2 Scan List (`#listScannerModal`) Mobile Camera UI (`index.html`, `assets/css/storepilot.css`)
- **Non-Fullscreen Modal & Cramped Viewfinder**: `#listScannerModal` (`index.html:133-180`) uses `.sp-modal-card.sp-modal-ocr` (`width: 460px; max-width: 95vw; max-height: 88vh`), capping `#listScanVideo` at `max-height: 180px` (`150`), `#listScanPreview` at `140px` (`153`), and `#listScanMatches` at `200px` (`171`). On `844×390` landscape, the vertical stack forces scrolling just to reach `Capture Photo` and `Add Matched to List`.
- **Rigid Rear Camera Constraint & Undersized Controls**:
  - `index.html:4875` calls `navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })` without `{ ideal: 'environment' }` or fallback to `{ video: true }`, which can fail on single-camera / desktop-emulated / WebView devices.
  - `#listScanRematchBtn` (`163`, `padding: 3px 9px`), `#listScanCloseBtn` (`137`), `#listScanMatches` checkbox rows (`4670`, `15×15px` checkbox, `padding: 6px 4px`), and `#listScanRawText` (`165`, `12px` `.sp-input` font) fail touch target (`>= 44×44px`) and `16px` input font rules.
- **Background/Lifecycle Camera Leak Risk**: `stopListScanCamera()` (`4807-4817`) runs on `closeListScannerModal()` (`4833-4838`), file upload, and capture/error, **but not** on `visibilitychange` (`document.hidden === true`) or `pagehide`. On iOS Safari and Capacitor WebView, backgrounding an app with an active `MediaStream` leaves the hardware camera locked or black-screened on resume.

### 2.3 Visual/QR Re-anchor (`#reanchorModal`) Mobile Camera UI (`index.html`, `assets/css/storepilot.css`)
- **Non-Fullscreen Modal & Cramped Layout**: `#reanchorModal` (`index.html:182-239`, `storepilot.css:767-1123`) uses `.sp-modal-reanchor` (`width: 470px; max-width: 95vw; max-height: 88vh`), capping `#reanchorVideo` at `max-height: 190px` (`815`) and `#reanchorPreview` at `150px` (`829`). On `390×844` portrait and `844×390` landscape, live QR viewfinder + quick QR chips + text cues + candidates compete for vertical space.
- **Undersized Controls**: `.reanchor-qr-chip` (`storepilot.css:1541-1545`) is `min-height: 32px`, `.reanchor-match-btn` (`960-963`) is `padding: 3px 9px`, and `#reanchorRawText` (`226`) inherits `12px` font from `.sp-input`.
- **Missing Lifecycle Stream Cleanup**: `stopReanchorCamera()` (`index.html:6134-6145`) runs on `closeReanchorModal()` (`6167-6178`), file upload, and capture, **but lacks** `visibilitychange` and `pagehide` track cleanup for iOS Safari / Capacitor WebView backgrounding.

---

## 3. Detailed Requirements

### 3.1 GPS, IMU Permissions & `pdr.js` Compatibility (`index.html`, `assets/js/pdr.js`, `assets/css/storepilot.css`)
1. **Optimize Mobile Geolocation & IMU Permission Flow**:
   - Preserve synchronous invocation of `pdr.requestSensorPermission(window)` inside the direct `click` handler of `#btnImuToggle` (`index.html:1487-1510`) and `#btnCalibrateEntrance` (`1514-1562`) before any `await`, as required by iOS Safari (`13+`) and iOS WKWebView/Capacitor.
   - Support Android Chrome `AbsoluteOrientationSensor` (`frequency: 30`, `referenceFrame: 'device'`) and `deviceorientationabsolute` (`pdr.js:760-785`), plus clean user-facing permission state messaging when `reason` is `'permission_denied'`, `'insecure_context'`, or `'sensors_unavailable'` (`pdr.js:957-1072`).
   - Add a clear mobile permission/retry banner inside `#geoAnchorPanel` (and compact status pill/action in `.loc-hud`) explaining next steps when GPS or Motion/Orientation is denied (e.g., iOS Settings > Safari / App Permissions, HTTPS requirement, or 1-tap `Re-anchor via QR/Camera` fallback).
   - **Pure ES Module Guardrail (`assets/js/pdr.js`)**: Any enhancements to `assets/js/pdr.js` (such as richer permission diagnostic reasons or retry-safe sensor re-attachment) MUST remain pure, DOM-free ES module code with optional environment injection (`sensorEnv = globalThis`), passing `node --test tests/pdr-fusion.test.mjs` with 100% existing contract compatibility.
2. **Mobile `.loc-hud` & `Set Current GPS as Store Entrance` Ergonomics**:
   - Upgrade `.loc-hud .btn` (`#btnImuToggle`, `#btnCalibrateEntrance`) to `min-height: 44px; min-width: 44px` on mobile (`<= 900px` / coarse pointer) with concise responsive labeling (e.g., full `"Set Current GPS as Store Entrance"` preserved for `aria-label` and desktop, optional compact mobile label or clean 2-column `.loc-hud` action row so neither button overflows `375px` width).
   - Convert `#geoAnchorPanel` on mobile (`<= 900px` / landscape `844×390`) into a **non-overlapping** bottom sheet / centered modal (`z-index >= 58`, `max-height: calc(100dvh - env(safe-area-inset-top) - env(safe-area-inset-bottom) - 24px)`, `overflow-y: auto`) so it never collides with `.mobile-controls-wrap`.
   - Set `#geoOriginLatInput`, `#geoOriginLonInput`, `#geoBearingDegInput` to `font-size: 16px` on mobile and `#geoAnchorUseGpsBtn`, `#geoAnchorSaveBtn`, `#geoAnchorResetBtn`, `#geoAnchorCloseBtn` to `min-height: 44px`.

### 3.2 Full-Screen Mobile Camera UIs (`#listScannerModal` & `#reanchorModal`) (`index.html`, `assets/css/storepilot.css`)
1. **Full-Screen Responsive Shell (Portrait & Landscape)**:
   - On mobile (`<= 900px` or coarse pointer / landscape `max-height: 520px`), style `.sp-modal-ocr` (`#listScannerModal`) and `.sp-modal-reanchor` (`#reanchorModal`) as full-screen `100vw × 100dvh` sheets (`padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); border-radius: 0; max-width: 100vw; max-height: 100dvh`).
   - **Portrait (`390×844`)**: Sticky header (`title` + `>= 44×44px` close button), generous live viewfinder (`min-height: 34dvh; max-height: 44dvh`, `object-fit: cover`), large `>= 44×44px` action bar (`Upload`, `Open/Start Camera`, `Capture Photo` primary CTA), scrollable results/candidates/chips, and sticky footer (`Cancel` + `Add Matched to List` / `Confirm Re-anchor`, `>= 44×44px`).
   - **Landscape (`844×390`)**: Two-column side-by-side grid inside the `100dvh` modal — left column hosts camera viewfinder + primary camera/capture controls (`>= 44×44px`); right column hosts scrollable OCR text (`16px` textarea), QR quick chips (`>= 44×44px` touch targets), and matched items/candidates + sticky confirm footer.
2. **Rear-Camera Default (`environment`) with Graceful Fallback**:
   - Update `#listScanCamStartBtn` (`index.html:4875`) from `{ video: { facingMode: 'environment' } }` to `{ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } }` with automatic fallback to `{ video: true }` if `OverconstrainedError` / rear-camera constraint fails (matching and hardening `#reanchorCamStartBtn` at `index.html:6619`).
   - Ensure `playsinline`, `muted`, `autoplay` remain set on `#listScanVideo` and `#reanchorVideo` for iOS Safari / WKWebView inline playback without fullscreen native video takeover.
3. **Mandatory Lifecycle Camera Track Cleanup (iOS Safari & Capacitor WebView)**:
   - Register `document.addEventListener('visibilitychange', ...)` and `window.addEventListener('pagehide', ...)` handlers in `index.html` that immediately call `stopListScanCamera()` and `stopReanchorCamera()` whenever `document.visibilityState === 'hidden'` or the page is backgrounded/hidden, updating `#listScanStatus` / `#reanchorStatus` with a clear `"Camera paused while backgrounded — tap Open/Start Camera to resume"` prompt if the modal remains open.
   - Keep guaranteed cleanup inside `closeListScannerModal()`, `closeReanchorModal()`, file upload switch, and `getUserMedia` race checks (`if (!listScanModalOpen)` / `if (!reanchorModalOpen)`).
4. **Touch Target & Input Compliance**:
   - Set `#listScanRawText` and `#reanchorRawText` to `font-size: 16px` on mobile.
   - Ensure all buttons and chips (`#listScanCloseBtn`, `#listScanCamStartBtn`, `#listScanCaptureBtn`, `#listScanRematchBtn`, `#listScanCancelBtn`, `#listScanApplyBtn`, `#listScanMatches` label rows, `#reanchorCloseBtn`, `#reanchorCamStartBtn`, `#reanchorCaptureBtn`, `.reanchor-qr-chip`, `#reanchorMatchBtn`, `.reanchor-candidate`, `#reanchorCancelBtn`, `#reanchorConfirmBtn`) meet `>= 44×44px` touch sizing.

---

## 4. Objective Acceptance Criteria

- [ ] **Pure ES Module Preservation**: `node --test tests/pdr-fusion.test.mjs` passes 100% with zero modifications to the test file and zero DOM globals required by `assets/js/pdr.js`.
- [ ] **Non-Overlapping GPS/IMU Controls**: At `390×844` and `844×390`, `#btnImuToggle`, `#btnCalibrateEntrance`, `#geoAnchorUseGpsBtn`, `#geoAnchorSaveBtn`, `#geoAnchorResetBtn`, and `#geoAnchorCloseBtn` each measure `>= 44×44px`; `#geoAnchorPanel` opens without overlapping `.mobile-controls-wrap` and uses `16px` inputs (`font-size >= 16px`).
- [ ] **Synchronous iOS Gesture & Fallback UX**: Clicking `#btnImuToggle` or `#btnCalibrateEntrance` invokes `requestSensorPermission` synchronously before `await`; denied/unavailable GPS or IMU transitions cleanly to `anchor_only` / `denied` / `unavailable` and renders actionable retry/fallback instructions without uncaught promise rejections.
- [ ] **Full-Screen Camera Modals**: Opening `#listScannerModal` or `#reanchorModal` at `390×844` and `844×390` fills the viewport (`width === innerWidth`, `height <= innerHeight`, `0px` body scroll), presents a two-column viewfinder + list/candidates layout in `844×390` landscape, uses `16px` textareas, and gives every interactive button/chip/candidate `>= 44×44px` touch targets.
- [ ] **Rear Camera & Lifecycle Track Stop**: `getUserMedia` requests `{ facingMode: { ideal: 'environment' } }` with `{ video: true }` fallback; closing either modal OR dispatching `visibilitychange` (`hidden`) / `pagehide` stops `100%` of `MediaStreamTrack` instances (`readyState === 'ended'` / stream cleared to `null`).

---

## 5. Mobile Viewport Test Plan (`http://127.0.0.1:8010/index.html`)

### Test A — Portrait `390×844` (`hasTouch: true`, mocked `geolocation` & `MediaDevices`)
1. Navigate to `http://127.0.0.1:8010/index.html` at `390×844`. Verify zero console/page errors and `document.documentElement.scrollWidth === 390`.
2. Measure `#btnImuToggle` and `#btnCalibrateEntrance` bounding boxes (`>= 44×44px`) and confirm zero overlap with `.controls-bar` or `.mobile-controls-wrap`.
3. Tap `#btnCalibrateEntrance` (`Set Current GPS as Store Entrance`); verify `#geoAnchorPanel` opens as a non-overlapping sheet (`100dvh`-bounded), `#geoOriginLatInput` / `#geoOriginLonInput` / `#geoBearingDegInput` have computed `fontSize >= 16px`, and all panel buttons measure `>= 44×44px`. Close `#geoAnchorPanel`.
4. Tap `#scanListBtn` to open `#listScannerModal`:
   - Assert full-screen modal dimensions (`~390×844`), `>= 44×44px` on `#listScanCamStartBtn`, `#listScanCaptureBtn`, `#listScanRematchBtn`, `#listScanApplyBtn`, `#listScanCancelBtn`, `#listScanCloseBtn`, and `fontSize >= 16px` on `#listScanRawText`.
   - Start camera (mock `getUserMedia` verifying `facingMode.ideal === 'environment'`), trigger `visibilitychange` (`hidden`), and assert active track `.stop()` was called and `video.srcObject === null`.
   - Enter `"Fresh Milk\nBananas"` in `#listScanRawText`, tap `Re-Match`, verify matched rows have `>= 44px` tap height, tap `Add Matched to List`, and verify checklist count increments.
5. Tap `#reanchorBtn` to open `#reanchorModal`:
   - Assert full-screen sizing, `>= 44×44px` on all `.reanchor-qr-chip` buttons and modal actions, start camera, verify `pagehide` / close stops all tracks, tap `QR-F1-AISLE-A` and `Confirm Re-anchor`, and verify `window.storePilot.getLocalizationState().source` updates.

### Test B — Landscape `844×390` (`hasTouch: true`)
1. Resize/open `http://127.0.0.1:8010/index.html` at `844×390`.
2. Open `#geoAnchorPanel`; verify internal scrolling works cleanly inside `390px` viewport height with zero overlap over bottom action buttons.
3. Open `#listScannerModal` and `#reanchorModal` in `844×390` landscape; assert side-by-side viewfinder + results/candidates grid fits within `844×390` without pushing confirm/close buttons off-screen (`getBoundingClientRect().bottom <= 390`), and zero console/page errors occur.
4. Run `node --test tests/pdr-fusion.test.mjs` and confirm all assertions pass.
