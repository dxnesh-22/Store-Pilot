/**
 * Lightweight 2D Floor Plan Minimap for Store Pilot.
 * Dirty-checked so idle frames perform zero redundant 2D canvas redraws.
 */

const WORLD_MIN_X = -4.35;
const WORLD_MAX_X = 4.05;
const WORLD_MIN_Z = -3.75;
const WORLD_MAX_Z = 3.55;

const DEFAULT_RACKS = [
  { code: 'A', x: -2.55, zMin: -1.55, zMax: 1.55 },
  { code: 'B', x: -0.85, zMin: -1.55, zMax: 1.55 },
  { code: 'C', x: 0.85, zMin: -1.55, zMax: 1.55 },
  { code: 'D', x: 2.55, zMin: -1.55, zMax: 1.55 },
];

export function createMinimap({
  wrapEl,
  canvasEl,
  toggleBtn,
  titleEl = null,
} = {}) {
  if (!wrapEl || !canvasEl) {
    return {
      update: () => {},
      markDirty: () => {},
      setExpanded: () => {},
      isExpanded: () => false,
      destroy: () => {},
    };
  }

  const ctx = canvasEl.getContext('2d');
  let expanded = window.innerWidth > 768;
  let userToggled = false;
  let dirty = true;
  let lastFloor = -1;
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

  function applyExpanded(next) {
    expanded = Boolean(next);
    wrapEl.classList.toggle('is-collapsed', !expanded);
    if (toggleBtn) {
      toggleBtn.textContent = expanded ? 'Hide' : 'Map';
      toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    }
    dirty = true;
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

  function render({ floor, x, z, yaw, stairBounds, routeData, polylinePoints, baselinePolylinePoints, crowdRerouted, checklistItems, npcMarkers, gpsAccuracyMeters, locSource, gpsStatus }) {
    if (!ctx) return;
    const { cssW, cssH, dpr } = syncCanvasResolution();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pad = 10;
    const drawW = cssW - pad * 2;
    const drawH = cssH - pad * 2;

    // Background
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = '#071121';
    ctx.fillRect(0, 0, cssW, cssH);

    // Subtle store floor boundary
    const tl = worldToCanvas(-4.1, -3.5, pad, drawW, drawH);
    const br = worldToCanvas(3.8, 3.3, pad, drawW, drawH);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);

    // Entrance indicator at +Z bottom
    const ent = worldToCanvas(0.0, 3.25, pad, drawW, drawH);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.font = '600 8px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('ENTRANCE', ent.x, Math.min(cssH - 3, ent.y + 4));

    // West stairwell
    const sb = stairBounds || { minX: -3.9, maxX: -2.95, minZ: -1.7, maxZ: 1.7 };
    const stTL = worldToCanvas(sb.minX, sb.minZ, pad, drawW, drawH);
    const stBR = worldToCanvas(sb.maxX, sb.maxZ, pad, drawW, drawH);
    const stW = Math.max(8, stBR.x - stTL.x);
    const stH = Math.max(16, stBR.y - stTL.y);
    ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
    ctx.fillRect(stTL.x, stTL.y, stW, stH);
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 1;
    ctx.strokeRect(stTL.x, stTL.y, stW, stH);

    // Stair treads visual lines
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.38)';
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
    for (let i = 0; i < DEFAULT_RACKS.length; i++) {
      const r = DEFAULT_RACKS[i];
      const rTL = worldToCanvas(r.x - 0.32, r.zMin, pad, drawW, drawH);
      const rBR = worldToCanvas(r.x + 0.32, r.zMax, pad, drawW, drawH);
      const rw = Math.max(8, rBR.x - rTL.x);
      const rh = Math.max(18, rBR.y - rTL.y);
      const hasTarget = activeChecklistRacks.has(r.code);

      ctx.fillStyle = hasTarget
        ? 'rgba(56, 189, 248, 0.28)'
        : (floor === 2 ? 'rgba(56, 189, 248, 0.22)' : 'rgba(20, 184, 166, 0.22)');
      ctx.fillRect(rTL.x, rTL.y, rw, rh);
      ctx.strokeStyle = hasTarget
        ? '#38bdf8'
        : (floor === 2 ? 'rgba(125, 211, 252, 0.65)' : 'rgba(94, 234, 212, 0.65)');
      ctx.lineWidth = hasTarget ? 1.8 : 1;
      ctx.strokeRect(rTL.x, rTL.y, rw, rh);

      ctx.fillStyle = '#e2e8f0';
      ctx.font = '700 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(r.code, rTL.x + rw * 0.5, rTL.y + rh * 0.5);
    }

    // Single Checkout Station (active on both Floor 1 and Floor 2 at x=0.0, z=-2.92, w=2.10, d=0.68)
    // West Queue Zone (x in [-2.15, -1.30], z in [-3.05, -2.35]) & East Collection Zone (x in [+1.30, +2.15])
    {
      const qTL = worldToCanvas(-2.15, -3.05, pad, drawW, drawH);
      const qBR = worldToCanvas(-1.30, -2.35, pad, drawW, drawH);
      const qw = Math.max(6, qBR.x - qTL.x);
      const qh = Math.max(6, qBR.y - qTL.y);

      const pTL = worldToCanvas(1.30, -3.05, pad, drawW, drawH);
      const pBR = worldToCanvas(2.15, -2.35, pad, drawW, drawH);
      const pw = Math.max(6, pBR.x - pTL.x);
      const ph = Math.max(6, pBR.y - pTL.y);

      ctx.save();
      ctx.setLineDash([2, 2]);
      ctx.fillStyle = 'rgba(45, 212, 191, 0.10)';
      ctx.strokeStyle = 'rgba(94, 234, 212, 0.42)';
      ctx.lineWidth = 0.8;
      ctx.fillRect(qTL.x, qTL.y, qw, qh);
      ctx.strokeRect(qTL.x, qTL.y, qw, qh);

      ctx.fillStyle = 'rgba(56, 189, 248, 0.10)';
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.42)';
      ctx.fillRect(pTL.x, pTL.y, pw, ph);
      ctx.strokeRect(pTL.x, pTL.y, pw, ph);
      ctx.restore();

      ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
      ctx.font = '600 6px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Q', qTL.x + qw * 0.5, qTL.y + qh * 0.5);
      ctx.fillText('BAG', pTL.x + pw * 0.5, pTL.y + ph * 0.5);

      const cTL = worldToCanvas(-1.05, -3.26, pad, drawW, drawH);
      const cBR = worldToCanvas(1.05, -2.58, pad, drawW, drawH);
      const cw = Math.max(18, cBR.x - cTL.x);
      const ch = Math.max(10, cBR.y - cTL.y);
      ctx.fillStyle = floor === 2 ? 'rgba(180, 83, 9, 0.52)' : 'rgba(15, 118, 110, 0.55)';
      ctx.fillRect(cTL.x, cTL.y, cw, ch);
      ctx.strokeStyle = floor === 2 ? '#fbbf24' : '#2dd4bf';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(cTL.x, cTL.y, cw, ch);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '700 8px system-ui, sans-serif';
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
        ctx.setLineDash([4, 3]);
        if (onFloor) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
          ctx.lineWidth = 1.8;
        } else {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.30)';
          ctx.lineWidth = 1.2;
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Active route polyline (green when crowd-rerouted, blue otherwise)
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
          ctx.lineWidth = crowdRerouted ? 2.6 : 2.2;
        } else {
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = crowdRerouted ? 'rgba(34, 197, 94, 0.35)' : 'rgba(56, 189, 248, 0.32)';
          ctx.lineWidth = 1.4;
        }
        ctx.stroke();
        ctx.restore();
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
      ctx.arc(cp.x, cp.y, i === 0 ? 4.2 : 3.0, 0, Math.PI * 2);
      if (stFloor === floor) {
        ctx.fillStyle = i === 0 ? '#5eead4' : '#14b8a6';
        ctx.fill();
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(94, 234, 212, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }

    // Checkout marker (on Floor 1)
    if (routeData?.checkout?.position && Number.isFinite(routeData.checkout.position.x) && Number.isFinite(routeData.checkout.position.z)) {
      const cpos = routeData.checkout.position;
      const cFloor = Number(cpos.y) >= 2.8 ? 2 : 1;
      const cp = worldToCanvas(cpos.x, cpos.z, pad, drawW, drawH);
      ctx.beginPath();
      ctx.arc(cp.x, cp.y, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = cFloor === floor ? '#fbbf24' : 'rgba(251, 191, 36, 0.35)';
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.stroke();

      const waitSec = Math.max(0, Math.round(Number(routeData.checkout.estimated_wait_seconds) || 0));
      const waitFmt = waitSec >= 60 ? `${Math.floor(waitSec / 60)}m ${waitSec % 60}s` : `${waitSec}s`;
      const chkLabel = waitSec > 0 ? `CHK F${cFloor} Wait: ~${waitFmt}` : `CHK F${cFloor}: No wait`;
      ctx.save();
      ctx.font = '700 8.5px system-ui, sans-serif';
      const tw = ctx.measureText(chkLabel).width;
      const bw = Math.min(cssW - 12, tw + 12);
      const bx = (cssW - bw) * 0.5;
      const by = cssH - 18;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(bx, by, bw, 14, 4);
      } else {
        ctx.rect(bx, by, bw, 14);
      }
      ctx.fill();
      ctx.strokeStyle = waitSec > 0 ? 'rgba(251, 191, 36, 0.65)' : 'rgba(74, 222, 128, 0.65)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = waitSec > 0 ? '#fde68a' : '#86efac';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(chkLabel, cssW * 0.5, by + 7.2);
      ctx.restore();
    }

    // Shopping checklist item pins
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
          ctx.arc(cp.x, cp.y, 5.6, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(cp.x, cp.y, onFloor ? 3.8 : 2.6, 0, Math.PI * 2);
        ctx.fillStyle = onFloor ? '#38bdf8' : 'rgba(56, 189, 248, 0.38)';
        ctx.fill();
        ctx.strokeStyle = onFloor ? '#ffffff' : '#020617';
        ctx.lineWidth = onFloor ? 1.2 : 1;
        ctx.stroke();
      }
    }

    // Autonomous NPC shopper diamond markers
    if (Array.isArray(npcMarkers) && npcMarkers.length > 0) {
      const r = 3;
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
          ctx.fillStyle = '#f472b6';
          ctx.fill();
          ctx.strokeStyle = '#020617';
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(244, 114, 182, 0.50)';
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }
      }
    }

    // Live shopper position + GPS accuracy ring + heading arrow
    const sp = worldToCanvas(x, z, pad, drawW, drawH);

    if (Number.isFinite(gpsAccuracyMeters) && gpsAccuracyMeters > 0) {
      const pxPerMeter = drawW / (WORLD_MAX_X - WORLD_MIN_X);
      const maxRingRadius = Math.max(8, Math.min(drawW, drawH) * 0.45);
      const ringRadius = Math.max(4, Math.min(maxRingRadius, gpsAccuracyMeters * pxPerMeter));
      const isDegraded = gpsStatus === 'degraded' || gpsStatus === 'searching' || (gpsStatus !== 'locked' && gpsAccuracyMeters > 10);

      ctx.save();
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, ringRadius, 0, Math.PI * 2);
      ctx.fillStyle = isDegraded ? 'rgba(251, 191, 36, 0.14)' : 'rgba(45, 212, 191, 0.16)';
      ctx.fill();
      ctx.lineWidth = 1.25;
      if (isDegraded) {
        ctx.setLineDash([3, 2]);
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
      } else {
        ctx.strokeStyle = 'rgba(94, 234, 212, 0.76)';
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
    ctx.arc(0, 0, 14, -Math.PI * 0.5 - 0.38, -Math.PI * 0.5 + 0.38);
    ctx.closePath();
    ctx.fillStyle = 'rgba(94, 234, 212, 0.18)';
    ctx.fill();

    // Directional arrow
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fillStyle = '#5eead4';
    ctx.fill();
    ctx.strokeStyle = '#020617';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    if (titleEl) {
      const srcTag = formatLocSourceTag(locSource);
      titleEl.textContent = srcTag ? `MAP • F${floor} • ${srcTag}` : `MAP • F${floor}`;
    }
  }

  function onToggleClick(e) {
    e.stopPropagation();
    userToggled = true;
    applyExpanded(!expanded);
  }

  function onResize() {
    if (!userToggled) {
      applyExpanded(window.innerWidth > 768);
    } else {
      dirty = true;
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', onToggleClick);
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  applyExpanded(expanded);

  return {
    update({ floor = 1, x, z, yaw, stairBounds, routeActive, crowdRerouted = false, routeData, polylinePoints, baselinePolylinePoints = [], checklistItems, npcMarkers = [], gpsAccuracyMeters = null, locSource = '', gpsStatus = '' } = {}) {
      if (!expanded) return;
      const sfloor = Number(floor) === 2 ? 2 : 1;
      const sx = Number.isFinite(x) ? x : 0;
      const sz = Number.isFinite(z) ? z : 0;
      const syaw = Number.isFinite(yaw) ? yaw : 0;
      const qx = Math.round(sx * 64);
      const qz = Math.round(sz * 64);
      const qyaw = Math.round(syaw * 50);
      const parsedAcc = parseFiniteCoord(gpsAccuracyMeters);
      const accMeters = Number.isFinite(parsedAcc) && parsedAcc > 0 ? parsedAcc : null;
      const qAcc = accMeters !== null ? Math.round(accMeters * 4) : -1;
      const normLocSource = typeof locSource === 'string' ? locSource.trim() : '';
      const normGpsStatus = typeof gpsStatus === 'string' ? gpsStatus.trim() : '';
      const stopCount = routeData?.stops?.length || 0;
      const ptsLen = polylinePoints?.length || 0;
      const basePtsLen = baselinePolylinePoints?.length || 0;
      const clSig = Array.isArray(checklistItems) ? checklistItems.map((i) => `${i.key}:${i.worldX ?? ''}:${i.worldZ ?? ''}`).join(',') : '';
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
      const chkSig = routeData?.checkout ? `${routeData.checkout.floor}:${Math.round(Number(routeData.checkout.estimated_wait_seconds) || 0)}` : '';
      const routeSig = `${routeActive ? 1 : 0}:${crowdRerouted ? 1 : 0}:${stopCount}:${ptsLen}:${basePtsLen}:${routeData?.stops?.[0]?.sku || ''}|${chkSig}|${clSig}|${npcSig}`;

      if (
        !dirty &&
        sfloor === lastFloor &&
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

      lastFloor = sfloor;
      lastQx = qx;
      lastQz = qz;
      lastQyaw = qyaw;
      lastQAcc = qAcc;
      lastLocSource = normLocSource;
      lastGpsStatus = normGpsStatus;
      lastRouteSig = routeSig;

      render({ floor: sfloor, x: sx, z: sz, yaw: syaw, stairBounds, routeData, polylinePoints, baselinePolylinePoints, crowdRerouted, checklistItems, npcMarkers, gpsAccuracyMeters: accMeters, locSource: normLocSource, gpsStatus: normGpsStatus });
      dirty = false;
    },
    markDirty() {
      dirty = true;
    },
    setExpanded(next) {
      userToggled = true;
      applyExpanded(next);
    },
    isExpanded: () => expanded,
    destroy() {
      if (toggleBtn) toggleBtn.removeEventListener('click', onToggleClick);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    },
  };
}
