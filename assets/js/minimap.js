/**
 * Lightweight 2D Floor Plan Minimap for Store Pilot.
 * Dirty-checked so idle frames perform zero redundant 2D canvas redraws.
 * Supports desktop inline mode, compact mobile chip mode, and expanded modal overlay
 * with pinch-to-zoom, single-finger pan, and on-map floor switching.
 */

const WORLD_MIN_X = -4.35;
const WORLD_MAX_X = 4.05;
const WORLD_MIN_Z = -3.75;
const WORLD_MAX_Z = 3.55;

const MIN_ZOOM = 1.0;
const MAX_ZOOM = 3.0;
const ZOOM_STEP = 0.5;

const DEFAULT_RACKS = [
  { code: 'A', x: -2.55, zMin: -1.55, zMax: 1.55 },
  { code: 'B', x: -0.85, zMin: -1.55, zMax: 1.55 },
  { code: 'C', x: 0.85, zMin: -1.55, zMax: 1.55 },
  { code: 'D', x: 2.55, zMin: -1.55, zMax: 1.55 },
];

export function isCompactViewport() {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    window.innerWidth <= 900 ||
    window.innerHeight <= 520
  );
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

export function createMinimap({
  wrapEl,
  canvasEl,
  toggleBtn,
  titleEl = null,
  onFloorSelect = null,
  onExpandedChange = null,
} = {}) {
  if (!wrapEl || !canvasEl) {
    return {
      update: () => {},
      markDirty: () => {},
      setExpanded: () => {},
      isExpanded: () => false,
      destroy: () => {},
      getZoomState: () => ({
        zoom: MIN_ZOOM,
        panX: 0,
        panY: 0,
        displayFloor: 1,
        previewFloor: null,
        isModal: false,
      }),
      setZoom: () => {},
      resetView: () => {},
    };
  }

  const ctx = canvasEl.getContext('2d');
  const cardEl = wrapEl.querySelector('.minimap-card');
  const backdropEl = wrapEl.querySelector('#minimapModalBackdrop') || document.getElementById('minimapModalBackdrop');
  const closeBtn = wrapEl.querySelector('#minimapCloseBtn') || document.getElementById('minimapCloseBtn');
  const floor1Btn = wrapEl.querySelector('#minimapFloor1Btn') || document.getElementById('minimapFloor1Btn');
  const floor2Btn = wrapEl.querySelector('#minimapFloor2Btn') || document.getElementById('minimapFloor2Btn');
  const zoomInBtn = wrapEl.querySelector('#minimapZoomInBtn') || document.getElementById('minimapZoomInBtn');
  const zoomOutBtn = wrapEl.querySelector('#minimapZoomOutBtn') || document.getElementById('minimapZoomOutBtn');
  const zoomResetBtn = wrapEl.querySelector('#minimapZoomResetBtn') || document.getElementById('minimapZoomResetBtn');
  const zoomReadoutEl = wrapEl.querySelector('#minimapZoomReadout') || document.getElementById('minimapZoomReadout');

  let expanded = !isCompactViewport();
  let userToggled = false;
  let dirty = true;
  let lastFloor = -1;
  let lastExternalFloor = -1;
  let previewFloor = null;
  let lastQx = NaN;
  let lastQz = NaN;
  let lastQyaw = NaN;
  let lastQAcc = -1;
  let lastLocSource = '';
  let lastGpsStatus = '';
  let lastRouteSig = '';
  let lastCssW = 0;
  let lastCssH = 0;
  let lastDpr = 0;
  let lastRenderArgs = null;

  let zoom = MIN_ZOOM;
  let panX = 0;
  let panY = 0;
  const activePointers = new Map();
  let prevPinch = null;

  function getActiveExternalFloor() {
    return lastExternalFloor === 2 ? 2 : 1;
  }

  function getDisplayFloor() {
    return previewFloor ?? getActiveExternalFloor();
  }

  function getCanvasCssSize() {
    const rect = canvasEl.getBoundingClientRect();
    const w = Math.max(120, Math.round(rect.width || lastCssW || 156));
    const h = Math.max(120, Math.round(rect.height || lastCssH || 156));
    return { w, h };
  }

  function clampPan(cssW = null, cssH = null) {
    if (zoom <= 1.001) {
      zoom = MIN_ZOOM;
      panX = 0;
      panY = 0;
      return;
    }
    const size = (cssW && cssH) ? { w: cssW, h: cssH } : getCanvasCssSize();
    const maxPanX = Math.max(0, (size.w * (zoom - 1)) * 0.5);
    const maxPanY = Math.max(0, (size.h * (zoom - 1)) * 0.5);
    panX = clamp(panX, -maxPanX, maxPanX);
    panY = clamp(panY, -maxPanY, maxPanY);
  }

  function clearPointerState() {
    activePointers.clear();
    prevPinch = null;
  }

  function syncToggleButtonLabel(floor = getActiveExternalFloor()) {
    if (!toggleBtn) return;
    const fl = Number(floor) === 2 ? 2 : 1;
    let nextLabel;
    if (expanded) {
      nextLabel = 'Hide';
    } else if (isCompactViewport()) {
      nextLabel = `Map • F${fl}`;
    } else {
      nextLabel = 'Map';
    }
    if (toggleBtn.textContent !== nextLabel) {
      toggleBtn.textContent = nextLabel;
    }
    const nextAria = expanded ? 'true' : 'false';
    if (toggleBtn.getAttribute('aria-expanded') !== nextAria) {
      toggleBtn.setAttribute('aria-expanded', nextAria);
    }
  }

  function syncFloorButtons(activeFloor = getDisplayFloor()) {
    const fl = Number(activeFloor) === 2 ? 2 : 1;
    if (floor1Btn) {
      floor1Btn.classList.toggle('active', fl === 1);
      floor1Btn.setAttribute('aria-pressed', fl === 1 ? 'true' : 'false');
    }
    if (floor2Btn) {
      floor2Btn.classList.toggle('active', fl === 2);
      floor2Btn.setAttribute('aria-pressed', fl === 2 ? 'true' : 'false');
    }
  }

  function syncZoomUi() {
    if (zoomReadoutEl) {
      const nextReadout = `${zoom.toFixed(1)}×`;
      if (zoomReadoutEl.textContent !== nextReadout) {
        zoomReadoutEl.textContent = nextReadout;
      }
    }
    if (zoomInBtn) {
      zoomInBtn.disabled = zoom >= MAX_ZOOM - 1e-4;
    }
    if (zoomOutBtn) {
      zoomOutBtn.disabled = zoom <= MIN_ZOOM + 1e-4;
    }
    if (zoomResetBtn) {
      zoomResetBtn.disabled = zoom <= MIN_ZOOM + 1e-4 && Math.abs(panX) < 0.5 && Math.abs(panY) < 0.5;
    }
  }

  function renderLastArgs() {
    if (!lastRenderArgs || !expanded) return;
    const displayFloor = previewFloor ?? lastRenderArgs.floor;
    lastFloor = displayFloor;
    render({ ...lastRenderArgs, floor: displayFloor });
    dirty = false;
  }

  function applyExpanded(next, { emitCallback = true } = {}) {
    const prevExpanded = expanded;
    const wasModal = wrapEl.classList.contains('is-modal-expanded');
    expanded = Boolean(next);
    const isModal = Boolean(expanded && isCompactViewport());

    if (expanded !== prevExpanded || wasModal !== isModal) {
      zoom = MIN_ZOOM;
      panX = 0;
      panY = 0;
      clearPointerState();
      if (!expanded) {
        previewFloor = null;
      }
    }

    wrapEl.classList.toggle('is-collapsed', !expanded);
    wrapEl.classList.toggle('is-modal-expanded', isModal);
    if (cardEl) {
      cardEl.setAttribute('aria-modal', isModal ? 'true' : 'false');
    }

    syncToggleButtonLabel(getActiveExternalFloor());
    syncFloorButtons(getDisplayFloor());
    syncZoomUi();
    dirty = true;

    if (expanded && lastRenderArgs) {
      renderLastArgs();
    }

    if (emitCallback && expanded !== prevExpanded && typeof onExpandedChange === 'function') {
      onExpandedChange(expanded);
    }
  }

  function parseFiniteCoord(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed) return NaN;
      const n = Number(trimmed);
      return Number.isFinite(n) ? n : NaN;
    }
    return NaN;
  }

  function worldToCanvas(wx, wz, pad, drawW, drawH) {
    const nx = (wx - WORLD_MIN_X) / (WORLD_MAX_X - WORLD_MIN_X);
    const nz = (wz - WORLD_MIN_Z) / (WORLD_MAX_Z - WORLD_MIN_Z);
    return {
      x: pad + nx * drawW,
      y: pad + nz * drawH,
    };
  }

  function syncCanvasResolution() {
    const rect = canvasEl.getBoundingClientRect();
    const cssW = Math.max(120, Math.round(rect.width || 156));
    const cssH = Math.max(120, Math.round(rect.height || 156));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (cssW !== lastCssW || cssH !== lastCssH || dpr !== lastDpr) {
      lastCssW = cssW;
      lastCssH = cssH;
      lastDpr = dpr;
      canvasEl.width = Math.round(cssW * dpr);
      canvasEl.height = Math.round(cssH * dpr);
      dirty = true;
    }
    return { cssW, cssH, dpr };
  }

  function formatLocSourceTag(locSource) {
    const raw = typeof locSource === 'string' ? locSource.trim().toLowerCase() : '';
    if (!raw) return '';
    if (raw === 'gps+imu') return 'GPS+IMU';
    if (raw === 'gps') return 'GPS';
    if (raw === 'imu') return 'IMU';
    if (raw === 'qr') return 'QR';
    if (raw === 'visual') return 'VIS';
    if (raw === 'ocr') return 'OCR';
    if (raw === 'anchor_only') return 'ANCHOR';
    return raw.toUpperCase();
  }

  function render({
    floor,
    x,
    z,
    yaw,
    stairBounds,
    routeData,
    polylinePoints,
    baselinePolylinePoints,
    crowdRerouted,
    checklistItems,
    npcMarkers,
    gpsAccuracyMeters,
    locSource,
    gpsStatus,
  }) {
    if (!ctx) return;
    const { cssW, cssH, dpr } = syncCanvasResolution();
    clampPan(cssW, cssH);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const scaleFactor = Math.max(1, Math.min(cssW, cssH) / 180);
    const pad = Math.round(10 * scaleFactor);
    const hasCheckoutBadge = Boolean(
      routeData?.checkout?.position &&
      Number.isFinite(routeData.checkout.position.x) &&
      Number.isFinite(routeData.checkout.position.z)
    );
    const chkBadgeReserve = hasCheckoutBadge ? Math.round(16 * scaleFactor) : 0;
    const drawW = Math.max(40, cssW - pad * 2);
    const drawH = Math.max(40, cssH - pad * 2 - chkBadgeReserve);

    // Background
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#071121';
    ctx.fillRect(0, 0, cssW, cssH);

    // World-space map layers (inside zoom & pan transform)
    ctx.save();
    ctx.translate(cssW * 0.5 + panX, cssH * 0.5 + panY);
    ctx.scale(zoom, zoom);
    ctx.translate(-cssW * 0.5, -cssH * 0.5);

    // Subtle store floor boundary
    const tl = worldToCanvas(-4.1, -3.5, pad, drawW, drawH);
    const br = worldToCanvas(3.8, 3.3, pad, drawW, drawH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1 * scaleFactor;
    ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

    // Entrance indicator at +Z bottom (kept above reserved CHK Wait badge margin)
    const ent = worldToCanvas(0.0, 3.25, pad, drawW, drawH);
    const entFontPx = Math.max(8, Math.min(11, Math.round(6.5 * scaleFactor)));
    ctx.fillStyle = 'rgba(148, 163, 184, 0.60)';
    ctx.font = `600 ${entFontPx}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('ENTRANCE', ent.x, Math.min(cssH - chkBadgeReserve - 6, ent.y + 4 * scaleFactor));

    // West stairwell
    const sb = stairBounds || { minX: -3.9, maxX: -2.95, minZ: -1.7, maxZ: 1.7 };
    const stTL = worldToCanvas(sb.minX, sb.minZ, pad, drawW, drawH);
    const stBR = worldToCanvas(sb.maxX, sb.maxZ, pad, drawW, drawH);
    const stW = Math.max(8 * scaleFactor, stBR.x - stTL.x);
    const stH = Math.max(16 * scaleFactor, stBR.y - stTL.y);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
    ctx.fillRect(stTL.x, stTL.y, stW, stH);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 1 * scaleFactor;
    ctx.strokeRect(stTL.x, stTL.y, stW, stH);

    // Stair treads visual lines
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.38)';
    ctx.lineWidth = 1 * scaleFactor;
    ctx.beginPath();
    for (let s = 1; s < 6; s++) {
      const sy = stTL.y + (stH * s) / 6;
      ctx.moveTo(stTL.x + 1, sy);
      ctx.lineTo(stTL.x + stW - 1, sy);
    }
    ctx.stroke();

    // 4 Racks (A-D) for current floor
    const activeChecklistRacks = new Set();
    if (Array.isArray(checklistItems)) {
      for (const item of checklistItems) {
        if (Number(item.floor || 1) !== floor) continue;
        const m = String(item.rack || '').match(/([A-D])\s*$/i);
        if (m) activeChecklistRacks.add(m[1].toUpperCase());
      }
    }
    const rackFontPx = Math.max(9, Math.min(13, Math.round(7.5 * scaleFactor)));
    for (let i = 0; i < DEFAULT_RACKS.length; i++) {
      const r = DEFAULT_RACKS[i];
      const rTL = worldToCanvas(r.x - 0.32, r.zMin, pad, drawW, drawH);
      const rBR = worldToCanvas(r.x + 0.32, r.zMax, pad, drawW, drawH);
      const rw = Math.max(8 * scaleFactor, rBR.x - rTL.x);
      const rh = Math.max(18 * scaleFactor, rBR.y - rTL.y);
      const hasTarget = activeChecklistRacks.has(r.code);

      ctx.fillStyle = hasTarget
        ? 'rgba(56, 189, 248, 0.28)'
        : (floor === 2 ? 'rgba(56, 189, 248, 0.22)' : 'rgba(20, 184, 166, 0.22)');
      ctx.fillRect(rTL.x, rTL.y, rw, rh);
      ctx.strokeStyle = hasTarget
        ? '#38bdf8'
        : (floor === 2 ? 'rgba(125, 211, 252, 0.65)' : 'rgba(94, 234, 212, 0.65)');
      ctx.lineWidth = (hasTarget ? 1.8 : 1) * scaleFactor;
      ctx.strokeRect(rTL.x, rTL.y, rw, rh);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = `700 ${rackFontPx}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(r.code, rTL.x + rw * 0.5, Math.min(cssH - chkBadgeReserve - 6, rTL.y + rh * 0.5));
    }

    // Single Checkout Station (active on both Floor 1 and Floor 2 at x=0.0, z=-2.92)
    {
      const qTL = worldToCanvas(-2.15, -3.05, pad, drawW, drawH);
      const qBR = worldToCanvas(-1.30, -2.35, pad, drawW, drawH);
      const qw = Math.max(6 * scaleFactor, qBR.x - qTL.x);
      const qh = Math.max(6 * scaleFactor, qBR.y - qTL.y);

      const pTL = worldToCanvas(1.30, -3.05, pad, drawW, drawH);
      const pBR = worldToCanvas(2.15, -2.35, pad, drawW, drawH);
      const pw = Math.max(6 * scaleFactor, pBR.x - pTL.x);
      const ph = Math.max(6 * scaleFactor, pBR.y - pTL.y);

      ctx.save();
      ctx.setLineDash([2 * scaleFactor, 2 * scaleFactor]);
      ctx.fillStyle = 'rgba(45, 212, 191, 0.10)';
      ctx.strokeStyle = 'rgba(94, 234, 212, 0.42)';
      ctx.lineWidth = 0.8 * scaleFactor;
      ctx.fillRect(qTL.x, qTL.y, qw, qh);
      ctx.strokeRect(qTL.x, qTL.y, qw, qh);

      ctx.fillStyle = 'rgba(56, 189, 248, 0.10)';
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.42)';
      ctx.fillRect(pTL.x, pTL.y, pw, ph);
      ctx.strokeRect(pTL.x, pTL.y, pw, ph);
      ctx.restore();

      const zoneFontPx = Math.max(6, Math.min(9, Math.round(5.5 * scaleFactor)));
      ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
      ctx.font = `600 ${zoneFontPx}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Q', qTL.x + qw * 0.5, qTL.y + qh * 0.5);
      ctx.fillText('BAG', pTL.x + pw * 0.5, pTL.y + ph * 0.5);

      const cTL = worldToCanvas(-1.05, -3.26, pad, drawW, drawH);
      const cBR = worldToCanvas(1.05, -2.58, pad, drawW, drawH);
      const cw = Math.max(18 * scaleFactor, cBR.x - cTL.x);
      const ch = Math.max(10 * scaleFactor, cBR.y - cTL.y);
      ctx.fillStyle = floor === 2 ? 'rgba(180, 83, 9, 0.52)' : 'rgba(15, 118, 110, 0.55)';
      ctx.fillRect(cTL.x, cTL.y, cw, ch);
      ctx.strokeStyle = floor === 2 ? '#fbbf24' : '#2dd4bf';
      ctx.lineWidth = 1.2 * scaleFactor;
      ctx.strokeRect(cTL.x, cTL.y, cw, ch);

      const chkBoxFontPx = Math.max(8, Math.min(11, Math.round(7 * scaleFactor)));
      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 ${chkBoxFontPx}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('CHK', cTL.x + cw * 0.5, cTL.y + ch * 0.5);
    }

    // Baseline (uncrowded) route polyline when crowd-rerouted
    if (crowdRerouted && Array.isArray(baselinePolylinePoints) && baselinePolylinePoints.length >= 2) {
      for (let i = 0; i < baselinePolylinePoints.length - 1; i++) {
        const p0 = baselinePolylinePoints[i];
        const p1 = baselinePolylinePoints[i + 1];
        if (!Number.isFinite(p0?.x) || !Number.isFinite(p0?.z) || !Number.isFinite(p1?.x) || !Number.isFinite(p1?.z)) continue;
        const f0 = Number(p0.y) >= 2.8 ? 2 : 1;
        const f1 = Number(p1.y) >= 2.8 ? 2 : 1;
        const onFloor = f0 === floor || f1 === floor;
        const c0 = worldToCanvas(p0.x, p0.z, pad, drawW, drawH);
        const c1 = worldToCanvas(p1.x, p1.z, pad, drawW, drawH);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(c0.x, c0.y);
        ctx.lineTo(c1.x, c1.y);
        ctx.setLineDash([5 * scaleFactor, 3.5 * scaleFactor]);
        if (onFloor) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.90)';
          ctx.lineWidth = cssW >= 240 ? Math.max(2.2, 1.8 * scaleFactor) : 1.8 * scaleFactor;
        } else {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.30)';
          ctx.lineWidth = 1.2 * scaleFactor;
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Active route polyline (green #22c55e when crowd-rerouted, blue #38bdf8 otherwise)
    if (Array.isArray(polylinePoints) && polylinePoints.length >= 2) {
      for (let i = 0; i < polylinePoints.length - 1; i++) {
        const p0 = polylinePoints[i];
        const p1 = polylinePoints[i + 1];
        if (!Number.isFinite(p0?.x) || !Number.isFinite(p0?.z) || !Number.isFinite(p1?.x) || !Number.isFinite(p1?.z)) continue;
        const f0 = Number(p0.y) >= 2.8 ? 2 : 1;
        const f1 = Number(p1.y) >= 2.8 ? 2 : 1;
        const onFloor = f0 === floor || f1 === floor;
        const c0 = worldToCanvas(p0.x, p0.z, pad, drawW, drawH);
        const c1 = worldToCanvas(p1.x, p1.z, pad, drawW, drawH);

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(c0.x, c0.y);
        ctx.lineTo(c1.x, c1.y);
        if (onFloor) {
          ctx.strokeStyle = crowdRerouted ? '#22c55e' : '#38bdf8';
          ctx.lineWidth = crowdRerouted
            ? Math.max(3.2, 2.5 * scaleFactor)
            : Math.max(2.4, 2.1 * scaleFactor);
        } else {
          ctx.setLineDash([3 * scaleFactor, 3 * scaleFactor]);
          ctx.strokeStyle = crowdRerouted ? 'rgba(34, 197, 94, 0.35)' : 'rgba(56, 189, 248, 0.32)';
          ctx.lineWidth = 1.4 * scaleFactor;
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Autonomous NPC shopper diamond markers (drawn BEFORE route stop markers & checklist target pins)
    if (Array.isArray(npcMarkers) && npcMarkers.length > 0) {
      const r = 2.8 * scaleFactor;
      for (let i = 0; i < npcMarkers.length; i++) {
        const m = npcMarkers[i];
        const mx = parseFiniteCoord(m?.x);
        const mz = parseFiniteCoord(m?.z);
        if (!Number.isFinite(mx) || !Number.isFinite(mz)) continue;
        const cp = worldToCanvas(mx, mz, pad, drawW, drawH);
        const onFloor = Number(m.floor || 1) === floor;

        ctx.beginPath();
        ctx.moveTo(cp.x, cp.y - r);
        ctx.lineTo(cp.x + r, cp.y);
        ctx.lineTo(cp.x, cp.y + r);
        ctx.lineTo(cp.x - r, cp.y);
        ctx.closePath();

        if (onFloor) {
          ctx.fillStyle = 'rgba(244, 114, 182, 0.88)';
          ctx.fill();
          ctx.strokeStyle = '#020617';
          ctx.lineWidth = 1.15 * scaleFactor;
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(244, 114, 182, 0.45)';
          ctx.lineWidth = 1.0 * scaleFactor;
          ctx.stroke();
        }
      }
    }

    // Active route stop markers
    const stops = Array.isArray(routeData?.stops) ? routeData.stops : [];
    for (let i = 0; i < stops.length; i++) {
      const st = stops[i];
      const stFloor = Number(st.floor || (Number(st.position?.y) >= 2.8 ? 2 : 1));
      const pos = st.position;
      if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) continue;
      const cp = worldToCanvas(pos.x, pos.z, pad, drawW, drawH);
      ctx.beginPath();
      ctx.arc(cp.x, cp.y, (i === 0 ? 4.2 : 3.0) * scaleFactor, 0, Math.PI * 2);
      if (stFloor === floor) {
        ctx.fillStyle = i === 0 ? '#5eead4' : '#14b8a6';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.1 * scaleFactor;
        ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(94, 234, 212, 0.45)';
        ctx.lineWidth = 1.2 * scaleFactor;
        ctx.stroke();
      }
    }

    // Checkout destination marker (world-space pin)
    if (hasCheckoutBadge) {
      const cpos = routeData.checkout.position;
      const cFloor = Number(cpos.y) >= 2.8 ? 2 : 1;
      const cp = worldToCanvas(cpos.x, cpos.z, pad, drawW, drawH);
      ctx.beginPath();
      ctx.arc(cp.x, cp.y, 4.2 * scaleFactor, 0, Math.PI * 2);
      ctx.fillStyle = cFloor === floor ? '#fbbf24' : 'rgba(251, 191, 36, 0.35)';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.1 * scaleFactor;
      ctx.stroke();
    }

    // Shopping checklist item pins (drawn AFTER NPCs so target stops stay visually dominant)
    if (Array.isArray(checklistItems) && checklistItems.length > 0) {
      for (const item of checklistItems) {
        let px = Number(item.worldX);
        let pz = Number(item.worldZ);
        if (!Number.isFinite(px) || !Number.isFinite(pz)) {
          const m = String(item.rack || '').match(/([A-D])\s*$/i);
          const rackDef = m ? DEFAULT_RACKS.find((rk) => rk.code === m[1].toUpperCase()) : null;
          if (!rackDef) continue;
          const sideOffset = String(item.side || '').toLowerCase() === 'back' ? 0.155 : -0.155;
          px = rackDef.x + sideOffset;
          const slotIdx = Math.max(1, Math.min(8, Number(item.slot || 1))) - 1;
          const bayIdx = slotIdx < 4 ? slotIdx : slotIdx - 4;
          const bayStart = slotIdx < 4 ? -1.33 : 0.05;
          const bayEnd = slotIdx < 4 ? -0.05 : 1.33;
          pz = bayStart + ((bayIdx + 0.5) / 4) * (bayEnd - bayStart);
        }
        const cp = worldToCanvas(px, pz, pad, drawW, drawH);
        const onFloor = Number(item.floor || 1) === floor;
        if (onFloor) {
          ctx.beginPath();
          ctx.arc(cp.x, cp.y, 6.2 * scaleFactor, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.32)';
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(cp.x, cp.y, (onFloor ? 4.2 : 2.8) * scaleFactor, 0, Math.PI * 2);
        ctx.fillStyle = onFloor ? '#38bdf8' : 'rgba(56, 189, 248, 0.38)';
        ctx.fill();
        ctx.strokeStyle = onFloor ? '#ffffff' : '#020617';
        ctx.lineWidth = (onFloor ? 1.4 : 1.0) * scaleFactor;
        ctx.stroke();
      }
    }

    // Live shopper position + GPS accuracy ring + heading arrow
    const sp = worldToCanvas(x, z, pad, drawW, drawH);
    const hasFiniteAcc = Number.isFinite(gpsAccuracyMeters) && gpsAccuracyMeters > 0;
    const isDegraded = gpsStatus === 'degraded' || gpsStatus === 'searching' || (hasFiniteAcc && gpsStatus !== 'locked' && gpsAccuracyMeters > 10);

    if (hasFiniteAcc || gpsStatus === 'degraded' || gpsStatus === 'searching') {
      const pxPerMeter = drawW / (WORLD_MAX_X - WORLD_MIN_X);
      const maxRingRadius = Math.max(8 * scaleFactor, Math.min(drawW, drawH) * 0.45);
      const ringRadius = hasFiniteAcc
        ? Math.max(4 * scaleFactor, Math.min(maxRingRadius, gpsAccuracyMeters * pxPerMeter))
        : (12 * scaleFactor);

      ctx.save();
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, ringRadius, 0, Math.PI * 2);
      ctx.fillStyle = isDegraded ? 'rgba(251, 191, 36, 0.14)' : 'rgba(45, 212, 191, 0.16)';
      ctx.fill();
      ctx.lineWidth = 1.35 * scaleFactor;
      if (isDegraded) {
        ctx.setLineDash([4 * scaleFactor, 3 * scaleFactor]);
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.88)';
      } else {
        ctx.strokeStyle = 'rgba(94, 234, 212, 0.78)';
      }
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(sp.x, sp.y);
    ctx.rotate(-yaw);

    // View cone
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 14 * scaleFactor, -Math.PI * 0.5 - 0.38, -Math.PI * 0.5 + 0.38);
    ctx.closePath();
    ctx.fillStyle = 'rgba(94, 234, 212, 0.18)';
    ctx.fill();

    // Directional arrow
    ctx.beginPath();
    ctx.moveTo(0, -7 * scaleFactor);
    ctx.lineTo(5 * scaleFactor, 5 * scaleFactor);
    ctx.lineTo(0, 2.5 * scaleFactor);
    ctx.lineTo(-5 * scaleFactor, 5 * scaleFactor);
    ctx.closePath();
    ctx.fillStyle = '#5eead4';
    ctx.fill();
    ctx.strokeStyle = '#020617';
    ctx.lineWidth = 1.2 * scaleFactor;
    ctx.stroke();
    ctx.restore();

    // Exit world-space zoom & pan transform for crisp screen-space HUD badges
    ctx.restore();

    // Screen-space CHK Wait pill (bottom-center)
    if (hasCheckoutBadge) {
      const cpos = routeData.checkout.position;
      const cFloor = Number(cpos.y) >= 2.8 ? 2 : 1;
      const waitSec = Math.max(0, Math.round(Number(routeData.checkout.estimated_wait_seconds) || 0));
      const waitFmt = waitSec >= 60 ? `${Math.floor(waitSec / 60)}m ${waitSec % 60}s` : `${waitSec}s`;
      const chkLabel = waitSec > 0 ? `CHK F${cFloor} Wait: ~${waitFmt}` : `CHK F${cFloor} Wait: 0s`;
      const chkFontPx = cssW >= 240 ? Math.max(10.5, Math.min(12.5, Math.round(7.5 * scaleFactor))) : 8.5;

      ctx.save();
      ctx.font = `700 ${chkFontPx}px system-ui, sans-serif`;
      const tw = ctx.measureText(chkLabel).width;
      const badgeH = Math.max(14, Math.round(chkFontPx + 6));
      const bw = Math.min(cssW - 12, tw + Math.round(14 * scaleFactor));
      const bx = (cssW - bw) * 0.5;
      const by = cssH - badgeH - 4;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.90)';
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(bx, by, bw, badgeH, 5);
      } else {
        ctx.rect(bx, by, bw, badgeH);
      }
      ctx.fill();
      ctx.strokeStyle = waitSec > 0 ? 'rgba(251, 191, 36, 0.72)' : 'rgba(74, 222, 128, 0.72)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = waitSec > 0 ? '#fde68a' : '#86efac';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(chkLabel, cssW * 0.5, by + badgeH * 0.5, cssW - 16);
      ctx.restore();
    }

    // Screen-space GPS status/source tag (top-left on expanded/wide canvases)
    if (cssW >= 200) {
      const srcTag = formatLocSourceTag(locSource);
      const accTag = hasFiniteAcc ? `±${gpsAccuracyMeters.toFixed(1)}m` : '';
      const statusSuffix = gpsStatus === 'degraded'
        ? 'DEGRADED'
        : (gpsStatus === 'searching' ? 'SEARCH' : (gpsStatus === 'denied' ? 'DENIED' : ''));
      const parts = [srcTag || 'LOC', accTag, statusSuffix].filter(Boolean);
      if (parts.length > 0) {
        const gpsLabel = parts.join(' • ');
        const gpsFontPx = Math.max(9.5, Math.min(11, Math.round(6.5 * scaleFactor)));
        ctx.save();
        ctx.font = `700 ${gpsFontPx}px system-ui, sans-serif`;
        const tw = ctx.measureText(gpsLabel).width;
        const bh = Math.round(gpsFontPx + 6);
        const bw = Math.min(cssW - 12, tw + 12);
        const bx = 6;
        const by = 6;
        const isLocked = !isDegraded && gpsStatus === 'locked';
        ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(bx, by, bw, bh, 4);
        } else {
          ctx.rect(bx, by, bw, bh);
        }
        ctx.fill();
        ctx.strokeStyle = isDegraded
          ? 'rgba(251, 191, 36, 0.72)'
          : (isLocked ? 'rgba(45, 212, 191, 0.72)' : 'rgba(148, 163, 184, 0.45)');
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = isDegraded ? '#fde68a' : (isLocked ? '#5eead4' : '#cbd5e1');
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(gpsLabel, bx + 6, by + bh * 0.5, bw - 12);
        ctx.restore();
      }
    }

    if (titleEl) {
      const srcTag = formatLocSourceTag(locSource);
      const nextTitle = srcTag ? `MAP • F${floor} • ${srcTag}` : `MAP • F${floor}`;
      if (titleEl.textContent !== nextTitle) {
        titleEl.textContent = nextTitle;
      }
    }
  }

  function setExpanded(next) {
    userToggled = true;
    applyExpanded(next);
  }

  function setZoom(nextZoom) {
    const n = Number(nextZoom);
    if (!Number.isFinite(n)) return;
    const clamped = clamp(n, MIN_ZOOM, MAX_ZOOM);
    const prevZoom = zoom;
    if (clamped <= 1.001) {
      zoom = MIN_ZOOM;
      panX = 0;
      panY = 0;
    } else {
      const ratio = prevZoom > 0 ? (clamped / prevZoom) : 1;
      panX *= ratio;
      panY *= ratio;
      zoom = clamped;
      clampPan();
    }
    syncZoomUi();
    dirty = true;
    if (expanded) renderLastArgs();
  }

  function resetView() {
    zoom = MIN_ZOOM;
    panX = 0;
    panY = 0;
    clearPointerState();
    syncZoomUi();
    dirty = true;
    if (expanded) renderLastArgs();
  }

  function onToggleClick(e) {
    e.stopPropagation();
    userToggled = true;
    applyExpanded(!expanded);
  }

  function onBackdropPointerDown(e) {
    e.stopPropagation();
  }

  function onBackdropClick(e) {
    e.stopPropagation();
    if (expanded && isCompactViewport()) {
      setExpanded(false);
    }
  }

  function onClosePointerDown(e) {
    e.stopPropagation();
  }

  function onCloseClick(e) {
    e.stopPropagation();
    setExpanded(false);
  }

  function onCardPointerDown(e) {
    if (isCompactViewport()) {
      e.stopPropagation();
    }
  }

  function onCardClick(e) {
    if (isCompactViewport() && !expanded) {
      e.stopPropagation();
      setExpanded(true);
      return;
    }
    if (isCompactViewport() && expanded) {
      e.stopPropagation();
    }
  }

  function onCardModalStopPropagation(e) {
    if (expanded && isCompactViewport()) {
      e.stopPropagation();
    }
  }

  function onFloorBtnClick(fl, e) {
    e.stopPropagation();
    const targetFloor = fl === 2 ? 2 : 1;
    previewFloor = targetFloor;
    syncFloorButtons(targetFloor);
    dirty = true;
    if (expanded) renderLastArgs();
    if (typeof onFloorSelect === 'function') {
      onFloorSelect(targetFloor);
    }
  }

  function onFloor1Click(e) {
    onFloorBtnClick(1, e);
  }

  function onFloor2Click(e) {
    onFloorBtnClick(2, e);
  }

  function onZoomInClick(e) {
    e.stopPropagation();
    setZoom(zoom + ZOOM_STEP);
  }

  function onZoomOutClick(e) {
    e.stopPropagation();
    setZoom(zoom - ZOOM_STEP);
  }

  function onZoomResetClick(e) {
    e.stopPropagation();
    resetView();
  }

  function onCanvasPointerDown(e) {
    if (!(expanded && isCompactViewport())) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    const rect = canvasEl.getBoundingClientRect();
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    activePointers.set(e.pointerId, pt);
    try {
      if (typeof canvasEl.setPointerCapture === 'function') {
        canvasEl.setPointerCapture(e.pointerId);
      }
    } catch (_err) { }

    if (activePointers.size === 2) {
      const pts = Array.from(activePointers.values());
      prevPinch = {
        fx: (pts[0].x + pts[1].x) * 0.5,
        fy: (pts[0].y + pts[1].y) * 0.5,
        dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
      };
    } else {
      prevPinch = null;
    }
  }

  function onCanvasPointerMove(e) {
    if (!(expanded && isCompactViewport())) return;
    if (!activePointers.has(e.pointerId)) return;
    e.stopPropagation();
    const rect = canvasEl.getBoundingClientRect();
    const nextPt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const prevPt = activePointers.get(e.pointerId);
    activePointers.set(e.pointerId, nextPt);

    if (activePointers.size === 1) {
      if (zoom > 1.001) {
        const dx = nextPt.x - prevPt.x;
        const dy = nextPt.y - prevPt.y;
        if (dx !== 0 || dy !== 0) {
          panX += dx;
          panY += dy;
          clampPan();
          syncZoomUi();
          dirty = true;
          renderLastArgs();
        }
      }
      return;
    }

    if (activePointers.size >= 2) {
      const pts = Array.from(activePointers.values());
      const p0 = pts[0];
      const p1 = pts[1];
      const fx2 = (p0.x + p1.x) * 0.5;
      const fy2 = (p0.y + p1.y) * 0.5;
      const curDist = Math.hypot(p1.x - p0.x, p1.y - p0.y);

      if (!prevPinch) {
        prevPinch = { fx: fx2, fy: fy2, dist: curDist };
        return;
      }

      const { fx, fy, dist: prevDist } = prevPinch;
      if (prevDist >= 4 && curDist >= 4) {
        const { w: cssW, h: cssH } = getCanvasCssSize();
        const cx = cssW * 0.5;
        const cy = cssH * 0.5;
        const nextZoom = clamp(zoom * (curDist / prevDist), MIN_ZOOM, MAX_ZOOM);
        const scaleRatio = nextZoom / zoom;
        panX = (fx2 - cx) - (fx - cx - panX) * scaleRatio;
        panY = (fy2 - cy) - (fy - cy - panY) * scaleRatio;
        zoom = nextZoom;
        clampPan(cssW, cssH);
        syncZoomUi();
        dirty = true;
        renderLastArgs();
        prevPinch = { fx: fx2, fy: fy2, dist: curDist };
      } else if (curDist >= 4) {
        prevPinch = { fx: fx2, fy: fy2, dist: curDist };
      }
    }
  }

  function onCanvasPointerEnd(e) {
    if (activePointers.has(e.pointerId)) {
      activePointers.delete(e.pointerId);
    }
    try {
      if (typeof canvasEl.hasPointerCapture === 'function' && canvasEl.hasPointerCapture(e.pointerId)) {
        canvasEl.releasePointerCapture(e.pointerId);
      }
    } catch (_err) { }
    prevPinch = null;
    if (activePointers.size === 1) {
      const [[remId, remPt]] = activePointers.entries();
      activePointers.set(remId, { x: remPt.x, y: remPt.y });
    }
  }

  function onWindowKeyDown(e) {
    if (e.key === 'Escape' && expanded && isCompactViewport()) {
      setExpanded(false);
    }
  }

  function onWindowBlur() {
    clearPointerState();
  }

  function onResize() {
    if (!userToggled) {
      applyExpanded(!isCompactViewport());
      return;
    }
    const wasModal = Boolean(wrapEl?.classList?.contains('is-modal-expanded'));
    const compactNow = isCompactViewport();
    const isModal = Boolean(expanded && compactNow);
    wrapEl.classList.toggle('is-modal-expanded', isModal);
    if (cardEl) {
      cardEl.setAttribute('aria-modal', isModal ? 'true' : 'false');
    }
    syncToggleButtonLabel(getActiveExternalFloor());
    if (wasModal && !isModal) {
      zoom = MIN_ZOOM;
      panX = 0;
      panY = 0;
      clearPointerState();
      syncZoomUi();
      if (typeof onExpandedChange === 'function') {
        onExpandedChange(false);
      }
    } else if (!wasModal && isModal) {
      zoom = MIN_ZOOM;
      panX = 0;
      panY = 0;
      clearPointerState();
      syncZoomUi();
      syncFloorButtons(getDisplayFloor());
      if (typeof onExpandedChange === 'function') {
        onExpandedChange(true);
      }
    }
    dirty = true;
    if (expanded) renderLastArgs();
  }

  const coarseMediaQuery = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(pointer: coarse)')
    : null;

  if (toggleBtn) {
    toggleBtn.addEventListener('click', onToggleClick);
  }
  if (backdropEl) {
    backdropEl.addEventListener('pointerdown', onBackdropPointerDown);
    backdropEl.addEventListener('click', onBackdropClick);
  }
  if (closeBtn) {
    closeBtn.addEventListener('pointerdown', onClosePointerDown);
    closeBtn.addEventListener('click', onCloseClick);
  }
  if (cardEl) {
    cardEl.addEventListener('pointerdown', onCardPointerDown);
    cardEl.addEventListener('click', onCardClick);
    cardEl.addEventListener('pointermove', onCardModalStopPropagation);
    cardEl.addEventListener('pointerup', onCardModalStopPropagation);
    cardEl.addEventListener('touchstart', onCardModalStopPropagation, { passive: true });
    cardEl.addEventListener('touchmove', onCardModalStopPropagation, { passive: true });
    cardEl.addEventListener('touchend', onCardModalStopPropagation, { passive: true });
    cardEl.addEventListener('wheel', onCardModalStopPropagation, { passive: true });
  }
  if (floor1Btn) {
    floor1Btn.addEventListener('click', onFloor1Click);
  }
  if (floor2Btn) {
    floor2Btn.addEventListener('click', onFloor2Click);
  }
  if (zoomInBtn) {
    zoomInBtn.addEventListener('click', onZoomInClick);
  }
  if (zoomOutBtn) {
    zoomOutBtn.addEventListener('click', onZoomOutClick);
  }
  if (zoomResetBtn) {
    zoomResetBtn.addEventListener('click', onZoomResetClick);
  }
  canvasEl.addEventListener('pointerdown', onCanvasPointerDown);
  canvasEl.addEventListener('pointermove', onCanvasPointerMove);
  canvasEl.addEventListener('pointerup', onCanvasPointerEnd);
  canvasEl.addEventListener('pointercancel', onCanvasPointerEnd);
  canvasEl.addEventListener('lostpointercapture', onCanvasPointerEnd);
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  window.addEventListener('keydown', onWindowKeyDown);
  window.addEventListener('blur', onWindowBlur);
  if (coarseMediaQuery) {
    if (typeof coarseMediaQuery.addEventListener === 'function') {
      coarseMediaQuery.addEventListener('change', onResize);
    } else if (typeof coarseMediaQuery.addListener === 'function') {
      coarseMediaQuery.addListener(onResize);
    }
  }

  applyExpanded(expanded, { emitCallback: false });

  return {
    update({
      floor = 1,
      x,
      z,
      yaw,
      stairBounds,
      routeActive,
      crowdRerouted = false,
      routeData,
      polylinePoints,
      baselinePolylinePoints = [],
      checklistItems,
      npcMarkers = [],
      gpsAccuracyMeters = null,
      locSource = '',
      gpsStatus = '',
    } = {}) {
      const sfloor = Number(floor) === 2 ? 2 : 1;
      if (sfloor !== lastExternalFloor) {
        lastExternalFloor = sfloor;
        previewFloor = null;
        syncFloorButtons(sfloor);
      }
      syncToggleButtonLabel(sfloor);

      const sx = Number.isFinite(x) ? x : 0;
      const sz = Number.isFinite(z) ? z : 0;
      const syaw = Number.isFinite(yaw) ? yaw : 0;
      const parsedAcc = parseFiniteCoord(gpsAccuracyMeters);
      const accMeters = Number.isFinite(parsedAcc) && parsedAcc > 0 ? parsedAcc : null;
      const normLocSource = typeof locSource === 'string' ? locSource.trim() : '';
      const normGpsStatus = typeof gpsStatus === 'string' ? gpsStatus.trim() : '';

      lastRenderArgs = {
        floor: sfloor,
        x: sx,
        z: sz,
        yaw: syaw,
        stairBounds,
        routeActive,
        crowdRerouted,
        routeData,
        polylinePoints,
        baselinePolylinePoints,
        checklistItems,
        npcMarkers,
        gpsAccuracyMeters: accMeters,
        locSource: normLocSource,
        gpsStatus: normGpsStatus,
      };

      if (!expanded) return;

      const displayFloor = previewFloor ?? sfloor;
      const qx = Math.round(sx * 64);
      const qz = Math.round(sz * 64);
      const qyaw = Math.round(syaw * 50);
      const qAcc = accMeters !== null ? Math.round(accMeters * 4) : -1;
      const stopCount = routeData?.stops?.length || 0;
      const ptsLen = polylinePoints?.length || 0;
      const basePtsLen = baselinePolylinePoints?.length || 0;
      const clSig = Array.isArray(checklistItems)
        ? checklistItems.map((i) => `${i.key}:${i.worldX ?? ''}:${i.worldZ ?? ''}`).join(',')
        : '';
      let npcSig = '';
      if (Array.isArray(npcMarkers) && npcMarkers.length > 0) {
        const parts = [];
        for (let i = 0; i < npcMarkers.length; i++) {
          const m = npcMarkers[i];
          const nx = parseFiniteCoord(m?.x);
          const nz = parseFiniteCoord(m?.z);
          if (!Number.isFinite(nx) || !Number.isFinite(nz)) continue;
          const nf = Number(m.floor) === 2 ? 2 : 1;
          parts.push(`${m.id ?? i}:${nf}:${Math.round(nx * 16)}:${Math.round(nz * 16)}`);
        }
        npcSig = parts.join(',');
      }
      const chkSig = routeData?.checkout
        ? `${routeData.checkout.floor}:${Math.round(Number(routeData.checkout.estimated_wait_seconds) || 0)}`
        : '';
      const routeSig = `${routeActive ? 1 : 0}:${crowdRerouted ? 1 : 0}:${stopCount}:${ptsLen}:${basePtsLen}:${routeData?.stops?.[0]?.sku || ''}|${chkSig}|${clSig}|${npcSig}`;

      if (
        !dirty &&
        displayFloor === lastFloor &&
        qx === lastQx &&
        qz === lastQz &&
        qyaw === lastQyaw &&
        qAcc === lastQAcc &&
        normLocSource === lastLocSource &&
        normGpsStatus === lastGpsStatus &&
        routeSig === lastRouteSig
      ) {
        return;
      }

      lastFloor = displayFloor;
      lastQx = qx;
      lastQz = qz;
      lastQyaw = qyaw;
      lastQAcc = qAcc;
      lastLocSource = normLocSource;
      lastGpsStatus = normGpsStatus;
      lastRouteSig = routeSig;

      render({ ...lastRenderArgs, floor: displayFloor });
      dirty = false;
    },
    markDirty() {
      dirty = true;
    },
    setExpanded,
    isExpanded: () => expanded,
    getZoomState: () => ({
      zoom,
      panX,
      panY,
      displayFloor: getDisplayFloor(),
      previewFloor,
      isModal: Boolean(expanded && isCompactViewport()),
    }),
    setZoom,
    resetView,
    destroy() {
      clearPointerState();
      if (toggleBtn) toggleBtn.removeEventListener('click', onToggleClick);
      if (backdropEl) {
        backdropEl.removeEventListener('pointerdown', onBackdropPointerDown);
        backdropEl.removeEventListener('click', onBackdropClick);
      }
      if (closeBtn) {
        closeBtn.removeEventListener('pointerdown', onClosePointerDown);
        closeBtn.removeEventListener('click', onCloseClick);
      }
      if (cardEl) {
        cardEl.removeEventListener('pointerdown', onCardPointerDown);
        cardEl.removeEventListener('click', onCardClick);
        cardEl.removeEventListener('pointermove', onCardModalStopPropagation);
        cardEl.removeEventListener('pointerup', onCardModalStopPropagation);
        cardEl.removeEventListener('touchstart', onCardModalStopPropagation);
        cardEl.removeEventListener('touchmove', onCardModalStopPropagation);
        cardEl.removeEventListener('touchend', onCardModalStopPropagation);
        cardEl.removeEventListener('wheel', onCardModalStopPropagation);
      }
      if (floor1Btn) floor1Btn.removeEventListener('click', onFloor1Click);
      if (floor2Btn) floor2Btn.removeEventListener('click', onFloor2Click);
      if (zoomInBtn) zoomInBtn.removeEventListener('click', onZoomInClick);
      if (zoomOutBtn) zoomOutBtn.removeEventListener('click', onZoomOutClick);
      if (zoomResetBtn) zoomResetBtn.removeEventListener('click', onZoomResetClick);
      canvasEl.removeEventListener('pointerdown', onCanvasPointerDown);
      canvasEl.removeEventListener('pointermove', onCanvasPointerMove);
      canvasEl.removeEventListener('pointerup', onCanvasPointerEnd);
      canvasEl.removeEventListener('pointercancel', onCanvasPointerEnd);
      canvasEl.removeEventListener('lostpointercapture', onCanvasPointerEnd);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.removeEventListener('keydown', onWindowKeyDown);
      window.removeEventListener('blur', onWindowBlur);
      if (coarseMediaQuery) {
        if (typeof coarseMediaQuery.removeEventListener === 'function') {
          coarseMediaQuery.removeEventListener('change', onResize);
        } else if (typeof coarseMediaQuery.removeListener === 'function') {
          coarseMediaQuery.removeListener(onResize);
        }
      }
    },
  };
}
