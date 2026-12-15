/**
 * StorePilot Telemetry, Alerts, Heatmaps & Reporting Engine
 * Pure, DOM-free, Three.js-free ES module usable in both Browser and Node.js.
 */

import {
  NAV_CELL_COUNT,
  getDefaultStockForMeta,
  computeZoneStats,
  buildNavWalkableMask,
} from './store-catalog-meta.js';

export const PRODUCT_STOCK_KEY = 'sp_product_stock_v1';
export const MINI_CART_KEY = 'sp_mini_cart_v1';
export const CHECKLIST_KEY = 'sp_checklist_v1';
export const SKU_TELEMETRY_V1_KEY = 'sp_sku_telemetry_v1';
export const SKU_TELEMETRY_V2_KEY = 'sp_sku_telemetry_v2';
export const TELEMETRY_EVENTS_KEY = 'sp_telemetry_events_v1';
export const HEATMAP_V1_KEY = 'sp_aisle_heatmap_v1';
export const HEATMAP_V2_KEY = 'sp_aisle_heatmap_v2';
export const HEATMAP_DAILY_KEY = 'sp_heatmap_daily_v1';
export const RESTOCK_ALERTS_V1_KEY = 'sp_restock_alerts_v1';
export const RESTOCK_ALERTS_V2_KEY = 'sp_restock_alerts_v2';
export const SYNC_CHANNEL_NAME = 'storepilot_stock_sync_v1';

export const VALID_TELEMETRY_EVENT_TYPES = Object.freeze([
  'ROUTE_ADD',
  'ROUTE_REMOVE',
  'PICK_ROUTED',
  'PICK_DIRECT',
  'CART_REMOVE',
  'CHECKOUT',
  'STOCKOUT_HIT_RAW',
  'STOCKOUT_HIT_DEDUPED',
  'SUBSTITUTE_PICK',
  'STOCK_RESTOCK',
  'STOCK_SET_ZERO',
]);

export const TELEMETRY_RETENTION_DAYS = 35;
export const TELEMETRY_ARCHIVE_MONTHS = 12;
export const EVENTS_MAX_COUNT = 500;
export const EVENTS_TTL_MS = 72 * 3600_000;
export const HEATMAP_HALF_LIFE_MS = 60_000;
export const HEATMAP_STALE_MS = 10_000;
export const HEATMAP_DAILY_SPARSE_DAYS = 7;
export const HEATMAP_DAILY_RETENTION_DAYS = 35;
export const ALERTS_HISTORY_CAP = 250;
export const ALERTS_SLA_RETENTION_DAYS = 35;

// ---------------------------------------------------------------------------
// Safe Storage & Number Helpers
// ---------------------------------------------------------------------------

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
    return storage;
  }
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch (_e) {
    // Ignore environments without localStorage
  }
  return null;
}

function safeStorageGet(storage, key) {
  const st = resolveStorage(storage);
  if (!st) return null;
  try {
    return st.getItem(key);
  } catch (_e) {
    return null;
  }
}

function safeStorageSet(storage, key, valStr) {
  const st = resolveStorage(storage);
  if (!st) return false;
  try {
    st.setItem(key, valStr);
    return true;
  } catch (_e) {
    return false;
  }
}

function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed !== undefined && parsed !== null ? parsed : fallback;
  } catch (_e) {
    return fallback;
  }
}

function nonNegInt(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function nonNegNum(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

// ---------------------------------------------------------------------------
// Local-Calendar Date, Week & Month Helpers
// ---------------------------------------------------------------------------

export function toLocalDateKey(tsOrDate = Date.now()) {
  if (typeof tsOrDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tsOrDate.trim())) {
    return tsOrDate.trim();
  }
  const d = tsOrDate instanceof Date ? tsOrDate : new Date(Number(tsOrDate) || Date.now());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseLocalDateKey(dateKey) {
  const m = String(dateKey || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return new Date(NaN);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
}

export function shiftDateKey(dateKey, deltaDays) {
  const d = parseLocalDateKey(dateKey);
  if (Number.isNaN(d.getTime())) return toLocalDateKey();
  const shifted = new Date(d.getFullYear(), d.getMonth(), d.getDate() + Math.trunc(Number(deltaDays) || 0), 12, 0, 0, 0);
  return toLocalDateKey(shifted);
}

export function isWeekendDateKey(dateKey) {
  const d = parseLocalDateKey(dateKey);
  if (Number.isNaN(d.getTime())) return false;
  const dow = d.getDay();
  return dow === 0 || dow === 6;
}

export function getRollingDateKeys(endDateKey, count) {
  const n = Math.max(1, Math.floor(Number(count) || 1));
  const end = toLocalDateKey(endDateKey);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    out.push(shiftDateKey(end, -i));
  }
  return out;
}

export function getIsoWeekKey(dateKeyOrTs = Date.now()) {
  let d;
  if (typeof dateKeyOrTs === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateKeyOrTs.trim())) {
    const parsed = parseLocalDateKey(dateKeyOrTs.trim());
    d = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 12, 0, 0, 0);
  } else if (typeof dateKeyOrTs === 'string' && /^\d{4}-W\d{2}$/.test(dateKeyOrTs.trim())) {
    return dateKeyOrTs.trim();
  } else {
    const raw = dateKeyOrTs instanceof Date ? dateKeyOrTs : new Date(Number(dateKeyOrTs) || Date.now());
    d = new Date(raw.getFullYear(), raw.getMonth(), raw.getDate(), 12, 0, 0, 0);
  }
  const dayNum = d.getDay() || 7;
  d.setDate(d.getDate() + 4 - dayNum);
  const isoYear = d.getFullYear();
  const yearStart = new Date(isoYear, 0, 1, 12, 0, 0, 0);
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}

export function getIsoWeekDateKeys(weekKey) {
  const m = String(weekKey || '').trim().match(/^(\d{4})-W(\d{2})$/);
  if (!m) {
    return getIsoWeekDateKeys(getIsoWeekKey(Date.now()));
  }
  const isoYear = Number(m[1]);
  const weekNo = Number(m[2]);
  const jan4 = new Date(isoYear, 0, 4, 12, 0, 0, 0);
  const jan4Day = jan4.getDay() || 7;
  const week1Monday = new Date(isoYear, 0, 4 - (jan4Day - 1), 12, 0, 0, 0);
  const targetMonday = new Date(
    week1Monday.getFullYear(),
    week1Monday.getMonth(),
    week1Monday.getDate() + (weekNo - 1) * 7,
    12,
    0,
    0,
    0
  );
  const out = [];
  for (let i = 0; i < 7; i++) {
    const day = new Date(targetMonday.getFullYear(), targetMonday.getMonth(), targetMonday.getDate() + i, 12, 0, 0, 0);
    out.push(toLocalDateKey(day));
  }
  return out;
}

export function shiftIsoWeekKey(weekKey, deltaWeeks) {
  const keys = getIsoWeekDateKeys(weekKey);
  const shiftedMonday = shiftDateKey(keys[0], Math.trunc(Number(deltaWeeks) || 0) * 7);
  return getIsoWeekKey(shiftedMonday);
}

export function toLocalMonthKey(tsOrDate = Date.now()) {
  if (typeof tsOrDate === 'string' && /^\d{4}-\d{2}$/.test(tsOrDate.trim())) {
    return tsOrDate.trim();
  }
  return toLocalDateKey(tsOrDate).slice(0, 7);
}

export function getMonthDateKeys(monthKey) {
  const m = String(monthKey || '').trim().match(/^(\d{4})-(\d{2})$/);
  if (!m) return getMonthDateKeys(toLocalMonthKey());
  const y = Number(m[1]);
  const mon = Number(m[2]);
  const daysInMonth = new Date(y, mon, 0).getDate();
  const mm = String(mon).padStart(2, '0');
  const out = [];
  for (let d = 1; d <= daysInMonth; d++) {
    out.push(`${y}-${mm}-${String(d).padStart(2, '0')}`);
  }
  return out;
}

export function shiftMonthKey(monthKey, deltaMonths) {
  const m = String(monthKey || '').trim().match(/^(\d{4})-(\d{2})$/);
  const base = m ? new Date(Number(m[1]), Number(m[2]) - 1, 1, 12, 0, 0, 0) : new Date();
  const shifted = new Date(base.getFullYear(), base.getMonth() + Math.trunc(Number(deltaMonths) || 0), 1, 12, 0, 0, 0);
  return `${shifted.getFullYear()}-${String(shifted.getMonth() + 1).padStart(2, '0')}`;
}

export function splitIntervalByLocalMidnight(startMs, endMs) {
  const s = Number(startMs);
  const e = Number(endMs);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return [];
  const slices = [];
  let cur = s;
  while (cur < e) {
    const d = new Date(cur);
    const nextMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
    const sliceEnd = Math.min(e, nextMidnight);
    slices.push({
      dateKey: toLocalDateKey(d),
      startMs: cur,
      endMs: sliceEnd,
      dtMs: sliceEnd - cur,
    });
    cur = sliceEnd;
  }
  return slices;
}

// ---------------------------------------------------------------------------
// SKU Telemetry v2 Normalization, Sparse Encoding, Migration & CAS Batching
// ---------------------------------------------------------------------------

export function normalizeDailySkuEntry(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const originRaw = src.dataOrigin ?? src.org;
  const dataOrigin = originRaw === 'synthetic_demo' ? 'synthetic_demo' : 'live';
  const isoRaw = src.inStockObserved ?? src.iso;
  return {
    routedCount: nonNegInt(src.routedCount ?? src.r),
    routedPickedCount: nonNegInt(src.routedPickedCount ?? src.rp),
    directPickedCount: nonNegInt(src.directPickedCount ?? src.dp),
    cartRemovedCount: nonNegInt(src.cartRemovedCount ?? src.cr),
    checklistRemovedCount: nonNegInt(src.checklistRemovedCount ?? src.lr),
    checkedOutCount: nonNegInt(src.checkedOutCount ?? src.co),
    stockoutHitsRaw: nonNegInt(src.stockoutHitsRaw ?? src.shr),
    stockoutHitsDeduped: nonNegInt(src.stockoutHitsDeduped ?? src.shd),
    stockoutHitsSubstituted: nonNegInt(src.stockoutHitsSubstituted ?? src.shs),
    stockoutMs: nonNegInt(src.stockoutMs ?? src.som),
    inStockObserved: Number(isoRaw) === 1 ? 1 : 0,
    revenue: round2(nonNegNum(src.revenue ?? src.rev)),
    dataOrigin,
    lastEventAt: nonNegInt(src.lastEventAt ?? src.ts),
  };
}

export function encodeSparseDailySkuEntry(raw) {
  const e = normalizeDailySkuEntry(raw);
  const out = {};
  if (e.routedCount > 0) out.r = e.routedCount;
  if (e.routedPickedCount > 0) out.rp = e.routedPickedCount;
  if (e.directPickedCount > 0) out.dp = e.directPickedCount;
  if (e.cartRemovedCount > 0) out.cr = e.cartRemovedCount;
  if (e.checklistRemovedCount > 0) out.lr = e.checklistRemovedCount;
  if (e.checkedOutCount > 0) out.co = e.checkedOutCount;
  if (e.stockoutHitsRaw > 0) out.shr = e.stockoutHitsRaw;
  if (e.stockoutHitsDeduped > 0) out.shd = e.stockoutHitsDeduped;
  if (e.stockoutHitsSubstituted > 0) out.shs = e.stockoutHitsSubstituted;
  if (e.stockoutMs > 0) out.som = e.stockoutMs;
  if (e.inStockObserved === 1) out.iso = 1;
  if (e.revenue > 0) out.rev = round2(e.revenue);
  if (e.dataOrigin === 'synthetic_demo') out.org = 'synthetic_demo';
  else if (Object.keys(out).length > 0 && e.lastEventAt > 0) out.org = 'live';
  if (e.lastEventAt > 0) out.ts = e.lastEventAt;
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeArchiveSkuEntry(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const base = normalizeDailySkuEntry(src);
  return {
    ...base,
    inStockDays: nonNegInt(src.inStockDays ?? src.isd),
  };
}

function encodeSparseArchiveSkuEntry(raw) {
  const e = normalizeArchiveSkuEntry(raw);
  const out = encodeSparseDailySkuEntry(e) || {};
  if (e.inStockDays > 0) out.isd = e.inStockDays;
  return Object.keys(out).length > 0 ? out : null;
}

export function createEmptyTelemetryV2Store(nowMs = Date.now()) {
  return {
    version: 2,
    rev: 0,
    updatedAt: nonNegInt(nowMs),
    migratedFromV1At: null,
    legacyBaseline: { skus: {} },
    monthlyArchive: {},
    daily: {},
  };
}

function normalizeDayBucket(dateKey, rawDay) {
  const src = (rawDay && typeof rawDay === 'object' && !Array.isArray(rawDay)) ? rawDay : {};
  const skus = {};
  if (src.skus && typeof src.skus === 'object' && !Array.isArray(src.skus)) {
    for (const [k, v] of Object.entries(src.skus)) {
      if (k && v && typeof v === 'object') {
        skus[k] = normalizeDailySkuEntry(v);
      }
    }
  }
  const metaSrc = (src.meta && typeof src.meta === 'object') ? src.meta : {};
  return {
    dateKey: String(src.dateKey || dateKey),
    updatedAt: nonNegInt(src.updatedAt),
    observedActiveMs: nonNegInt(src.observedActiveMs),
    skus,
    meta: {
      checkouts: nonNegInt(metaSrc.checkouts),
      tripsCompleted: nonNegInt(metaSrc.tripsCompleted),
    },
  };
}

function normalizeArchiveBucket(monthKey, rawArch) {
  const src = (rawArch && typeof rawArch === 'object' && !Array.isArray(rawArch)) ? rawArch : {};
  const skus = {};
  if (src.skus && typeof src.skus === 'object' && !Array.isArray(src.skus)) {
    for (const [k, v] of Object.entries(src.skus)) {
      if (k && v && typeof v === 'object') {
        skus[k] = normalizeArchiveSkuEntry(v);
      }
    }
  }
  return {
    monthKey: String(src.monthKey || monthKey),
    observedActiveMs: nonNegInt(src.observedActiveMs),
    observedDays: nonNegInt(src.observedDays),
    skus,
  };
}

function normalizeTelemetryV2Store(parsed, nowMs = Date.now()) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return createEmptyTelemetryV2Store(nowMs);
  }
  const daily = {};
  if (parsed.daily && typeof parsed.daily === 'object' && !Array.isArray(parsed.daily)) {
    for (const [dk, rawDay] of Object.entries(parsed.daily)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dk) && rawDay && typeof rawDay === 'object') {
        daily[dk] = normalizeDayBucket(dk, rawDay);
      }
    }
  }
  const monthlyArchive = {};
  if (parsed.monthlyArchive && typeof parsed.monthlyArchive === 'object' && !Array.isArray(parsed.monthlyArchive)) {
    for (const [mk, rawArch] of Object.entries(parsed.monthlyArchive)) {
      if (/^\d{4}-\d{2}$/.test(mk) && rawArch && typeof rawArch === 'object') {
        monthlyArchive[mk] = normalizeArchiveBucket(mk, rawArch);
      }
    }
  }
  const legacySkus = {};
  const rawLegacy = parsed.legacyBaseline?.skus;
  if (rawLegacy && typeof rawLegacy === 'object' && !Array.isArray(rawLegacy)) {
    for (const [k, v] of Object.entries(rawLegacy)) {
      if (k && v && typeof v === 'object') {
        legacySkus[k] = { ...v };
      }
    }
  }
  return {
    version: 2,
    rev: nonNegInt(parsed.rev),
    updatedAt: nonNegInt(parsed.updatedAt),
    migratedFromV1At: parsed.migratedFromV1At ? nonNegInt(parsed.migratedFromV1At) : null,
    legacyBaseline: { skus: legacySkus },
    monthlyArchive,
    daily,
  };
}

export function serializeTelemetryV2Store(store) {
  const s = store || createEmptyTelemetryV2Store();
  const dailyOut = {};
  for (const [dk, day] of Object.entries(s.daily || {})) {
    const skusOut = {};
    for (const [k, rawSku] of Object.entries(day.skus || {})) {
      const sparse = encodeSparseDailySkuEntry(rawSku);
      if (sparse) skusOut[k] = sparse;
    }
    if (
      Object.keys(skusOut).length > 0 ||
      (day.observedActiveMs || 0) > 0 ||
      (day.meta?.checkouts || 0) > 0 ||
      (day.meta?.tripsCompleted || 0) > 0
    ) {
      const dayObj = {
        dateKey: dk,
        updatedAt: nonNegInt(day.updatedAt),
        observedActiveMs: nonNegInt(day.observedActiveMs),
        skus: skusOut,
      };
      if ((day.meta?.checkouts || 0) > 0 || (day.meta?.tripsCompleted || 0) > 0) {
        dayObj.meta = {
          checkouts: nonNegInt(day.meta?.checkouts),
          tripsCompleted: nonNegInt(day.meta?.tripsCompleted),
        };
      }
      dailyOut[dk] = dayObj;
    }
  }

  const archiveOut = {};
  for (const [mk, arch] of Object.entries(s.monthlyArchive || {})) {
    const skusOut = {};
    for (const [k, rawSku] of Object.entries(arch.skus || {})) {
      const sparse = encodeSparseArchiveSkuEntry(rawSku);
      if (sparse) skusOut[k] = sparse;
    }
    if (Object.keys(skusOut).length > 0 || (arch.observedActiveMs || 0) > 0 || (arch.observedDays || 0) > 0) {
      archiveOut[mk] = {
        monthKey: mk,
        observedActiveMs: nonNegInt(arch.observedActiveMs),
        observedDays: nonNegInt(arch.observedDays),
        skus: skusOut,
      };
    }
  }

  return {
    version: 2,
    rev: nonNegInt(s.rev),
    updatedAt: nonNegInt(s.updatedAt),
    migratedFromV1At: s.migratedFromV1At ? nonNegInt(s.migratedFromV1At) : null,
    legacyBaseline: s.legacyBaseline && typeof s.legacyBaseline === 'object' ? s.legacyBaseline : { skus: {} },
    monthlyArchive: archiveOut,
    daily: dailyOut,
  };
}

export function pruneAndArchiveTelemetryStore(store, nowMs = Date.now()) {
  if (!store || typeof store !== 'object') return store;
  const todayKey = toLocalDateKey(nowMs);
  const cutoffDateKey = shiftDateKey(todayKey, -(TELEMETRY_RETENTION_DAYS - 1));

  const dateKeys = Object.keys(store.daily || {}).sort();
  for (const dk of dateKeys) {
    if (dk >= cutoffDateKey) continue;
    const day = store.daily[dk];
    if (!day) continue;
    const monthKey = dk.slice(0, 7);
    if (!store.monthlyArchive[monthKey]) {
      store.monthlyArchive[monthKey] = normalizeArchiveBucket(monthKey, { monthKey });
    }
    const arch = store.monthlyArchive[monthKey];
    const dayActiveMs = nonNegInt(day.observedActiveMs);
    arch.observedActiveMs += dayActiveMs;
    const hasActivity = dayActiveMs > 0 || Object.keys(day.skus || {}).length > 0;
    if (hasActivity) arch.observedDays += 1;

    for (const [k, rawSku] of Object.entries(day.skus || {})) {
      const sku = normalizeDailySkuEntry(rawSku);
      if (!arch.skus[k]) {
        arch.skus[k] = normalizeArchiveSkuEntry({});
      }
      const dst = arch.skus[k];
      dst.routedCount += sku.routedCount;
      dst.routedPickedCount += sku.routedPickedCount;
      dst.directPickedCount += sku.directPickedCount;
      dst.cartRemovedCount += sku.cartRemovedCount;
      dst.checklistRemovedCount += sku.checklistRemovedCount;
      dst.checkedOutCount += sku.checkedOutCount;
      dst.stockoutHitsRaw += sku.stockoutHitsRaw;
      dst.stockoutHitsDeduped += sku.stockoutHitsDeduped;
      dst.stockoutHitsSubstituted += sku.stockoutHitsSubstituted;
      dst.stockoutMs += sku.stockoutMs;
      dst.revenue = round2(dst.revenue + sku.revenue);
      dst.lastEventAt = Math.max(dst.lastEventAt, sku.lastEventAt);
      const isInStockDay = sku.inStockObserved === 1 || (dayActiveMs > 0 && sku.stockoutMs < dayActiveMs * 0.9);
      if (isInStockDay) {
        dst.inStockDays += 1;
      }
    }
    delete store.daily[dk];
  }

  const archKeys = Object.keys(store.monthlyArchive || {}).sort();
  if (archKeys.length > TELEMETRY_ARCHIVE_MONTHS) {
    const excess = archKeys.length - TELEMETRY_ARCHIVE_MONTHS;
    for (let i = 0; i < excess; i++) {
      delete store.monthlyArchive[archKeys[i]];
    }
  }
  return store;
}

export function migrateTelemetryV1ToV2(storage, opts = {}) {
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const existingV2Raw = safeStorageGet(storage, SKU_TELEMETRY_V2_KEY);
  if (existingV2Raw) {
    const parsedV2 = safeJsonParse(existingV2Raw, null);
    if (parsedV2 && typeof parsedV2 === 'object' && parsedV2.version === 2) {
      return normalizeTelemetryV2Store(parsedV2, nowMs);
    }
  }

  const v1Raw = safeStorageGet(storage, SKU_TELEMETRY_V1_KEY);
  const v1Parsed = safeJsonParse(v1Raw, null);
  if (!v1Parsed || typeof v1Parsed !== 'object' || Array.isArray(v1Parsed)) {
    return createEmptyTelemetryV2Store(nowMs);
  }

  const store = createEmptyTelemetryV2Store(nowMs);
  store.migratedFromV1At = nowMs;
  store.updatedAt = nowMs;
  store.rev = 1;

  const todayKey = toLocalDateKey(nowMs);
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const startOfTodayMs = parseLocalDateKey(todayKey).getTime();
  const v1Skus = (v1Parsed.skus && typeof v1Parsed.skus === 'object' && !Array.isArray(v1Parsed.skus))
    ? v1Parsed.skus
    : {};

  for (const [key, raw] of Object.entries(v1Skus)) {
    if (!key || !raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const routed = nonNegInt(raw.routedCount);
    const picked = nonNegInt(raw.pickedCount);
    const checkedOut = nonNegInt(raw.checkedOutCount);
    const stockouts = nonNegInt(raw.stockoutHits);
    const rev = round2(nonNegNum(raw.revenue));
    const ts = nonNegInt(raw.lastEventAt);

    store.legacyBaseline.skus[key] = {
      routedCount: routed,
      pickedCount: picked,
      checkedOutCount: checkedOut,
      stockoutHits: stockouts,
      revenue: rev,
      lastEventAt: ts,
    };

    if (routed === 0 && picked === 0 && checkedOut === 0 && stockouts === 0 && rev === 0 && ts === 0) {
      continue;
    }

    const targetDateKey = ts >= startOfTodayMs ? todayKey : yesterdayKey;
    if (!store.daily[targetDateKey]) {
      store.daily[targetDateKey] = normalizeDayBucket(targetDateKey, { dateKey: targetDateKey, updatedAt: nowMs });
    }
    const day = store.daily[targetDateKey];
    const existingEntry = day.skus[key] ? normalizeDailySkuEntry(day.skus[key]) : normalizeDailySkuEntry({});
    existingEntry.routedCount += routed;
    existingEntry.directPickedCount += picked;
    existingEntry.checkedOutCount += checkedOut;
    existingEntry.stockoutHitsRaw += stockouts;
    existingEntry.stockoutHitsDeduped += stockouts;
    existingEntry.revenue = round2(existingEntry.revenue + rev);
    existingEntry.dataOrigin = 'live';
    existingEntry.lastEventAt = Math.max(existingEntry.lastEventAt, ts);
    day.skus[key] = existingEntry;
  }

  safeStorageSet(storage, SKU_TELEMETRY_V2_KEY, JSON.stringify(serializeTelemetryV2Store(store)));
  return store;
}

export function readTelemetryV2Store(storage, opts = {}) {
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const rawV2 = safeStorageGet(storage, SKU_TELEMETRY_V2_KEY);
  if (rawV2) {
    const parsed = safeJsonParse(rawV2, null);
    if (parsed && typeof parsed === 'object' && parsed.version === 2) {
      return normalizeTelemetryV2Store(parsed, nowMs);
    }
  }
  return migrateTelemetryV1ToV2(storage, { nowMs });
}

export function projectTelemetryV1FromV2(v2Store) {
  const s = v2Store || createEmptyTelemetryV2Store();
  const skus = {};

  const accumulate = (key, rawSku) => {
    if (!key) return;
    const e = normalizeDailySkuEntry(rawSku);
    if (!skus[key]) {
      skus[key] = {
        routedCount: 0,
        pickedCount: 0,
        checkedOutCount: 0,
        stockoutHits: 0,
        revenue: 0,
        lastEventAt: 0,
      };
    }
    const dst = skus[key];
    dst.routedCount += e.routedCount;
    dst.pickedCount += e.routedPickedCount + e.directPickedCount;
    dst.checkedOutCount += e.checkedOutCount;
    dst.stockoutHits += e.stockoutHitsDeduped > 0 ? e.stockoutHitsDeduped : e.stockoutHitsRaw;
    dst.revenue = round2(dst.revenue + e.revenue);
    dst.lastEventAt = Math.max(dst.lastEventAt, e.lastEventAt);
  };

  for (const arch of Object.values(s.monthlyArchive || {})) {
    for (const [key, sku] of Object.entries(arch?.skus || {})) {
      accumulate(key, sku);
    }
  }
  for (const day of Object.values(s.daily || {})) {
    for (const [key, sku] of Object.entries(day?.skus || {})) {
      accumulate(key, sku);
    }
  }

  return {
    version: 1,
    updatedAt: nonNegInt(s.updatedAt),
    skus,
  };
}

export function readTelemetryEvents(storage, nowMs = Date.now()) {
  const raw = safeStorageGet(storage, TELEMETRY_EVENTS_KEY);
  const parsed = safeJsonParse(raw, null);
  const cutoff = Number(nowMs) - EVENTS_TTL_MS;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { version: 1, maxEvents: EVENTS_MAX_COUNT, seq: 0, events: [] };
  }
  const events = Array.isArray(parsed.events)
    ? parsed.events
        .filter((ev) => ev && typeof ev === 'object' && Number(ev.ts) >= cutoff)
        .slice(-EVENTS_MAX_COUNT)
    : [];
  return {
    version: 1,
    maxEvents: EVENTS_MAX_COUNT,
    seq: nonNegInt(parsed.seq),
    events,
  };
}

export function commitTelemetryBatch(events, opts = {}) {
  const storage = resolveStorage(opts.storage);
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const maxAttempts = Math.max(1, Math.floor(Number(opts.maxAttempts) || 4));
  const validEvents = Array.isArray(events)
    ? events.filter((ev) => {
        if (!ev || typeof ev !== 'object') return false;
        if (!VALID_TELEMETRY_EVENT_TYPES.includes(ev.type)) return false;
        const k = String(ev.key || '').trim();
        return k.length > 0 || ev.meta?.sessionOnly === true;
      })
    : [];

  if (validEvents.length === 0) {
    return { committed: false, rev: null, dateKey: toLocalDateKey(nowMs), touchedKeys: [] };
  }

  let finalStore = null;
  let finalRev = 0;
  let primaryDateKey = toLocalDateKey(nowMs);
  const finalTouchedKeys = new Set();

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const rawBefore = safeStorageGet(storage, SKU_TELEMETRY_V2_KEY);
    let store;
    let expectedRev;
    if (rawBefore) {
      const parsed = safeJsonParse(rawBefore, null);
      if (parsed && typeof parsed === 'object' && parsed.version === 2) {
        store = normalizeTelemetryV2Store(parsed, nowMs);
        expectedRev = nonNegInt(parsed.rev);
      } else {
        store = migrateTelemetryV1ToV2(storage, { nowMs });
        expectedRev = store.rev;
      }
    } else {
      store = migrateTelemetryV1ToV2(storage, { nowMs });
      expectedRev = store.rev;
    }

    const batchTouchedKeys = new Set();
    let batchHasCheckout = false;
    let checkoutDateKey = null;

    for (const ev of validEvents) {
      const evTs = Number.isFinite(Number(ev.ts)) ? Number(ev.ts) : nowMs;
      const dateKey = (typeof ev.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.dateKey))
        ? ev.dateKey
        : toLocalDateKey(evTs);
      primaryDateKey = dateKey;

      if (!store.daily[dateKey]) {
        store.daily[dateKey] = normalizeDayBucket(dateKey, { dateKey, updatedAt: evTs });
      }
      const day = store.daily[dateKey];
      day.updatedAt = Math.max(day.updatedAt, evTs);

      const key = String(ev.key || '').trim();
      if (!key) continue;

      const rawQty = ev.qty === undefined || ev.qty === null ? 1 : Number(ev.qty);
      const qty = Number.isFinite(rawQty) ? Math.max(0, Math.round(rawQty)) : 1;
      const sku = day.skus[key] ? normalizeDailySkuEntry(day.skus[key]) : normalizeDailySkuEntry({});

      switch (ev.type) {
        case 'ROUTE_ADD':
          sku.routedCount += qty;
          break;
        case 'ROUTE_REMOVE':
          sku.checklistRemovedCount += qty;
          break;
        case 'PICK_ROUTED':
          sku.routedPickedCount += qty;
          break;
        case 'PICK_DIRECT':
          sku.directPickedCount += qty;
          break;
        case 'CART_REMOVE':
          sku.cartRemovedCount += qty;
          break;
        case 'CHECKOUT': {
          sku.checkedOutCount += qty;
          const revDelta = Number.isFinite(Number(ev.revenue))
            ? Number(ev.revenue)
            : qty * nonNegNum(ev.price);
          sku.revenue = round2(sku.revenue + nonNegNum(revDelta));
          batchHasCheckout = true;
          checkoutDateKey = dateKey;
          break;
        }
        case 'STOCKOUT_HIT_RAW':
          sku.stockoutHitsRaw += qty;
          break;
        case 'STOCKOUT_HIT_DEDUPED':
          sku.stockoutHitsDeduped += qty;
          break;
        case 'SUBSTITUTE_PICK':
          sku.stockoutHitsSubstituted += qty;
          break;
        case 'STOCK_RESTOCK':
        case 'STOCK_SET_ZERO':
          if (ev.inStockObserved === 1) sku.inStockObserved = 1;
          break;
        default:
          break;
      }

      const origin = ev.origin || ev.meta?.origin || opts.origin;
      if (origin === 'synthetic_demo' || origin === 'live') {
        sku.dataOrigin = origin;
      }
      sku.lastEventAt = Math.max(sku.lastEventAt, evTs);
      day.skus[key] = sku;
      batchTouchedKeys.add(key);
    }

    if (batchHasCheckout && checkoutDateKey && store.daily[checkoutDateKey]) {
      store.daily[checkoutDateKey].meta.checkouts += 1;
      store.daily[checkoutDateKey].meta.tripsCompleted += 1;
    }

    pruneAndArchiveTelemetryStore(store, nowMs);

    // Optimistic CAS check before writing
    const latestRaw = safeStorageGet(storage, SKU_TELEMETRY_V2_KEY);
    if (latestRaw !== null) {
      const latestParsed = safeJsonParse(latestRaw, null);
      const latestRev = nonNegInt(latestParsed?.rev);
      if (rawBefore === null && expectedRev === 0) {
        // Another writer created v2 concurrently while we started from empty
        continue;
      }
      if (latestRev !== expectedRev) {
        continue;
      }
    }

    store.rev = expectedRev + 1;
    store.updatedAt = nowMs;
    const serialized = serializeTelemetryV2Store(store);
    safeStorageSet(storage, SKU_TELEMETRY_V2_KEY, JSON.stringify(serialized));

    finalStore = store;
    finalRev = store.rev;
    for (const k of batchTouchedKeys) finalTouchedKeys.add(k);
    break;
  }

  if (!finalStore) {
    // Fallback force-merge on final contention exhaustion
    const store = readTelemetryV2Store(storage, { nowMs });
    store.rev += 1;
    store.updatedAt = nowMs;
    safeStorageSet(storage, SKU_TELEMETRY_V2_KEY, JSON.stringify(serializeTelemetryV2Store(store)));
    finalStore = store;
    finalRev = store.rev;
  }

  // Append to 500-event / 72h TTL ring buffer
  const evtStore = readTelemetryEvents(storage, nowMs);
  let seq = evtStore.seq;
  for (const ev of validEvents) {
    const evTs = Number.isFinite(Number(ev.ts)) ? Number(ev.ts) : nowMs;
    const dateKey = (typeof ev.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ev.dateKey))
      ? ev.dateKey
      : toLocalDateKey(evTs);
    const qty = ev.qty === undefined || ev.qty === null ? 1 : Math.max(0, Math.round(Number(ev.qty) || 0));
    const price = round2(nonNegNum(ev.price));
    const revenue = ev.type === 'CHECKOUT'
      ? round2(Number.isFinite(Number(ev.revenue)) ? nonNegNum(ev.revenue) : qty * price)
      : round2(nonNegNum(ev.revenue));
    seq += 1;
    evtStore.events.push({
      id: `evt_${seq}`,
      ts: evTs,
      dateKey,
      type: ev.type,
      key: String(ev.key || '').trim(),
      qty,
      price,
      revenue,
      floor: Number(ev.floor) === 2 ? 2 : 1,
      source: String(ev.source || opts.source || 'storepilot'),
      meta: {
        sessionId: ev.meta?.sessionId || opts.sessionId || null,
        origin: ev.origin || ev.meta?.origin || opts.origin || 'live',
        ...(ev.meta && typeof ev.meta === 'object' ? ev.meta : {}),
      },
    });
  }
  if (evtStore.events.length > EVENTS_MAX_COUNT) {
    evtStore.events = evtStore.events.slice(-EVENTS_MAX_COUNT);
  }
  evtStore.seq = seq;
  safeStorageSet(storage, TELEMETRY_EVENTS_KEY, JSON.stringify(evtStore));

  const touchedKeys = Array.from(finalTouchedKeys);
  const result = {
    committed: true,
    rev: finalRev,
    dateKey: primaryDateKey,
    touchedKeys,
    store: finalStore,
  };

  if (typeof opts.onCommitted === 'function') {
    opts.onCommitted({
      rev: finalRev,
      dateKey: primaryDateKey,
      touchedKeys,
      store: finalStore,
    });
  }

  return result;
}

export function createExposureAccumulator() {
  return {
    byDate: new Map(),
    observedInStockByDate: new Map(),
  };
}

function getStockFromMapOrObj(stockMap, key, meta = null) {
  if (stockMap instanceof Map) {
    if (stockMap.has(key)) return nonNegInt(stockMap.get(key));
  } else if (stockMap && typeof stockMap === 'object' && Object.prototype.hasOwnProperty.call(stockMap, key)) {
    return nonNegInt(stockMap[key]);
  }
  return meta ? getDefaultStockForMeta(meta) : 0;
}

export function flushExposureAccumulator(accumulator, opts = {}) {
  if (!accumulator || !(accumulator.byDate instanceof Map) || accumulator.byDate.size === 0) {
    return { flushed: false, rev: null };
  }
  const storage = resolveStorage(opts.storage);
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const maxAttempts = Math.max(1, Math.floor(Number(opts.maxAttempts) || 4));
  let writtenStore = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const rawBefore = safeStorageGet(storage, SKU_TELEMETRY_V2_KEY);
    const store = readTelemetryV2Store(storage, { nowMs });
    const expectedRev = rawBefore ? nonNegInt(safeJsonParse(rawBefore, {})?.rev) : store.rev;

    for (const [dateKey, bucket] of accumulator.byDate.entries()) {
      if (!store.daily[dateKey]) {
        store.daily[dateKey] = normalizeDayBucket(dateKey, { dateKey, updatedAt: nowMs });
      }
      const day = store.daily[dateKey];
      day.observedActiveMs += nonNegInt(bucket.observedActiveMs);
      day.updatedAt = Math.max(day.updatedAt, nowMs);

      for (const [key, somDelta] of bucket.somBySku.entries()) {
        if (somDelta <= 0) continue;
        const sku = day.skus[key] ? normalizeDailySkuEntry(day.skus[key]) : normalizeDailySkuEntry({});
        sku.stockoutMs += nonNegInt(somDelta);
        day.skus[key] = sku;
      }

      for (const key of bucket.isoKeys) {
        const sku = day.skus[key] ? normalizeDailySkuEntry(day.skus[key]) : normalizeDailySkuEntry({});
        if (sku.inStockObserved !== 1) {
          sku.inStockObserved = 1;
          day.skus[key] = sku;
        }
      }
    }

    pruneAndArchiveTelemetryStore(store, nowMs);

    const latestRaw = safeStorageGet(storage, SKU_TELEMETRY_V2_KEY);
    if (latestRaw !== null) {
      const latestRev = nonNegInt(safeJsonParse(latestRaw, {})?.rev);
      if (rawBefore === null && expectedRev === 0) continue;
      if (latestRev !== expectedRev) continue;
    }

    store.rev = expectedRev + 1;
    store.updatedAt = nowMs;
    safeStorageSet(storage, SKU_TELEMETRY_V2_KEY, JSON.stringify(serializeTelemetryV2Store(store)));
    writtenStore = store;
    break;
  }

  accumulator.byDate.clear();
  return {
    flushed: Boolean(writtenStore),
    rev: writtenStore ? writtenStore.rev : null,
    store: writtenStore,
  };
}

export function recordExposureTick(dtMs, nowMs, stockMap, catalog = [], opts = {}) {
  const dt = Number(dtMs);
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  if (!(dt > 0 && dt <= 60_000)) {
    return { accrued: false, reason: 'dt_out_of_range' };
  }

  const slices = splitIntervalByLocalMidnight(now - dt, now);
  if (slices.length === 0) {
    return { accrued: false, reason: 'empty_interval' };
  }

  const acc = opts.accumulator || createExposureAccumulator();
  const observedMap = opts.observedInStockToday instanceof Map
    ? opts.observedInStockToday
    : acc.observedInStockByDate;

  // Prune stale dates from observedInStockToday set (keep only active slice dates)
  const activeDates = new Set(slices.map((s) => s.dateKey));
  for (const oldDk of observedMap.keys()) {
    if (!activeDates.has(oldDk)) observedMap.delete(oldDk);
  }

  const items = Array.isArray(catalog) && catalog.length > 0
    ? catalog
    : (stockMap instanceof Map
        ? Array.from(stockMap.keys()).map((key) => ({ key }))
        : Object.keys(stockMap || {}).map((key) => ({ key })));

  for (const slice of slices) {
    const dk = slice.dateKey;
    const sliceDt = Math.round(slice.dtMs);
    if (sliceDt <= 0) continue;

    if (!acc.byDate.has(dk)) {
      acc.byDate.set(dk, { observedActiveMs: 0, somBySku: new Map(), isoKeys: new Set() });
    }
    const dayAcc = acc.byDate.get(dk);
    dayAcc.observedActiveMs += sliceDt;

    if (!observedMap.has(dk)) {
      observedMap.set(dk, new Set());
    }
    const isoSet = observedMap.get(dk);

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const key = typeof item === 'string' ? item : item?.key;
      if (!key) continue;
      const st = getStockFromMapOrObj(stockMap, key, typeof item === 'object' ? item : null);
      if (st === 0) {
        dayAcc.somBySku.set(key, (dayAcc.somBySku.get(key) || 0) + sliceDt);
      } else if (!isoSet.has(key)) {
        isoSet.add(key);
        dayAcc.isoKeys.add(key);
      }
    }
  }

  if (opts.flush === false) {
    return { accrued: true, flushed: false, slices };
  }

  const flushRes = flushExposureAccumulator(acc, {
    storage: opts.storage,
    nowMs: now,
    maxAttempts: opts.maxAttempts,
  });
  return { accrued: true, ...flushRes, slices };
}

// ---------------------------------------------------------------------------
// Heatmap v2 (Wall-Clock EMA Decay) & Historical Daily Rollup
// ---------------------------------------------------------------------------

function makeZeroGrid() {
  return new Array(NAV_CELL_COUNT).fill(0);
}

function sanitizeGridArray(arr) {
  if (!Array.isArray(arr) && !ArrayBuffer.isView(arr)) return makeZeroGrid();
  if (arr.length !== NAV_CELL_COUNT) return makeZeroGrid();
  const out = new Array(NAV_CELL_COUNT);
  for (let i = 0; i < NAV_CELL_COUNT; i++) {
    const v = Number(arr[i]);
    out[i] = Number.isFinite(v) && v >= 0 ? v : 0;
  }
  return out;
}

export function createEmptyHeatmapV2Store(nowMs = 0) {
  return {
    version: 2,
    updatedAt: nonNegInt(nowMs),
    cols: 39,
    rows: 31,
    bounds: { minX: -3.95, maxX: 3.70, minZ: -3.35, maxZ: 2.75, res: 0.20 },
    halfLifeMs: HEATMAP_HALF_LIFE_MS,
    sampleCount: 0,
    activeShopperCount: 0,
    shopperFloor: 1,
    floors: { '1': makeZeroGrid(), '2': makeZeroGrid() },
    instantFloors: { '1': makeZeroGrid(), '2': makeZeroGrid() },
  };
}

export function applyWallClockHeatmapDecay(prevGrid, instGrid = null, dtMs = 0, halfLifeMs = HEATMAP_HALF_LIFE_MS) {
  const dt = Math.max(0, Number(dtMs) || 0);
  const hl = Math.max(1, Number(halfLifeMs) || HEATMAP_HALF_LIFE_MS);
  const alpha = Math.exp((-Math.LN2 * dt) / hl);
  const out = new Array(NAV_CELL_COUNT);
  for (let i = 0; i < NAV_CELL_COUNT; i++) {
    const prevVal = Number(prevGrid?.[i]) || 0;
    const instVal = instGrid ? (Number(instGrid[i]) || 0) : 0;
    const val = prevVal * alpha + (1 - alpha) * instVal;
    out[i] = val >= 0.0005 ? Math.round(val * 10000) / 10000 : 0;
  }
  return out;
}

export function readHeatmapV2Store(storage, nowMs = Date.now()) {
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const rawV2 = safeStorageGet(storage, HEATMAP_V2_KEY);
  let base = null;

  if (rawV2) {
    const parsed = safeJsonParse(rawV2, null);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      base = {
        version: 2,
        updatedAt: nonNegInt(parsed.updatedAt),
        cols: 39,
        rows: 31,
        bounds: { minX: -3.95, maxX: 3.70, minZ: -3.35, maxZ: 2.75, res: 0.20 },
        halfLifeMs: Math.max(1, nonNegInt(parsed.halfLifeMs) || HEATMAP_HALF_LIFE_MS),
        sampleCount: nonNegInt(parsed.sampleCount),
        activeShopperCount: nonNegInt(parsed.activeShopperCount),
        shopperFloor: Number(parsed.shopperFloor) === 2 ? 2 : 1,
        floors: {
          '1': sanitizeGridArray(parsed.floors?.['1']),
          '2': sanitizeGridArray(parsed.floors?.['2']),
        },
        instantFloors: {
          '1': sanitizeGridArray(parsed.instantFloors?.['1']),
          '2': sanitizeGridArray(parsed.instantFloors?.['2']),
        },
      };
    }
  }

  if (!base) {
    const rawV1 = safeStorageGet(storage, HEATMAP_V1_KEY);
    const parsedV1 = safeJsonParse(rawV1, null);
    if (parsedV1 && typeof parsedV1 === 'object' && !Array.isArray(parsedV1)) {
      const updatedAt = nonNegInt(parsedV1.updatedAt);
      base = {
        version: 2,
        updatedAt,
        cols: 39,
        rows: 31,
        bounds: { minX: -3.95, maxX: 3.70, minZ: -3.35, maxZ: 2.75, res: 0.20 },
        halfLifeMs: HEATMAP_HALF_LIFE_MS,
        sampleCount: nonNegInt(parsedV1.sampleCount),
        activeShopperCount: updatedAt > 0 ? nonNegInt(parsedV1.npcCount) + 1 : 0,
        shopperFloor: Number(parsedV1.shopperFloor) === 2 ? 2 : 1,
        floors: {
          '1': sanitizeGridArray(parsedV1.floors?.['1']),
          '2': sanitizeGridArray(parsedV1.floors?.['2']),
        },
        instantFloors: {
          '1': sanitizeGridArray(parsedV1.instantFloors?.['1']),
          '2': sanitizeGridArray(parsedV1.instantFloors?.['2']),
        },
      };
    }
  }

  if (!base) {
    return createEmptyHeatmapV2Store(0);
  }

  const dtMs = base.updatedAt > 0 ? Math.max(0, now - base.updatedAt) : 0;
  if (base.updatedAt > 0 && dtMs > 0) {
    base.floors['1'] = applyWallClockHeatmapDecay(base.floors['1'], null, dtMs, base.halfLifeMs);
    base.floors['2'] = applyWallClockHeatmapDecay(base.floors['2'], null, dtMs, base.halfLifeMs);
  }

  if (base.updatedAt <= 0 || dtMs >= HEATMAP_STALE_MS) {
    base.instantFloors = { '1': makeZeroGrid(), '2': makeZeroGrid() };
    base.activeShopperCount = 0;
  }

  return base;
}

export function writeHeatmapV2Store(storage, snapshot) {
  const safe = {
    version: 2,
    updatedAt: nonNegInt(snapshot?.updatedAt || Date.now()),
    cols: 39,
    rows: 31,
    bounds: { minX: -3.95, maxX: 3.70, minZ: -3.35, maxZ: 2.75, res: 0.20 },
    halfLifeMs: Math.max(1, nonNegInt(snapshot?.halfLifeMs) || HEATMAP_HALF_LIFE_MS),
    sampleCount: nonNegInt(snapshot?.sampleCount),
    activeShopperCount: nonNegInt(snapshot?.activeShopperCount),
    shopperFloor: Number(snapshot?.shopperFloor) === 2 ? 2 : 1,
    floors: {
      '1': sanitizeGridArray(snapshot?.floors?.['1']),
      '2': sanitizeGridArray(snapshot?.floors?.['2']),
    },
    instantFloors: {
      '1': sanitizeGridArray(snapshot?.instantFloors?.['1']),
      '2': sanitizeGridArray(snapshot?.instantFloors?.['2']),
    },
  };
  safeStorageSet(storage, HEATMAP_V2_KEY, JSON.stringify(safe));
  return safe;
}

function decodeSparsePairsToFloatGrid(pairs) {
  const arr = new Float64Array(NAV_CELL_COUNT);
  if (!Array.isArray(pairs)) return arr;
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const idx = Math.trunc(Number(pair[0]));
    const q = Number(pair[1]);
    if (idx >= 0 && idx < NAV_CELL_COUNT && Number.isFinite(q) && q > 0) {
      arr[idx] += q / 10;
    }
  }
  return arr;
}

function encodeFloatGridToSparsePairs(floatArr) {
  const pairs = [];
  for (let i = 0; i < NAV_CELL_COUNT; i++) {
    const q = Math.round((Number(floatArr[i]) || 0) * 10);
    if (q > 0) {
      pairs.push([i, Math.min(32767, q)]);
    }
  }
  return pairs;
}

export function readHeatmapDailyStore(storage) {
  const raw = safeStorageGet(storage, HEATMAP_DAILY_KEY);
  const parsed = safeJsonParse(raw, null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { version: 1, updatedAt: 0, daily: {} };
  }
  const daily = {};
  if (parsed.daily && typeof parsed.daily === 'object' && !Array.isArray(parsed.daily)) {
    for (const [dk, day] of Object.entries(parsed.daily)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dk) || !day || typeof day !== 'object') continue;
      daily[dk] = {
        dateKey: dk,
        observedActiveSec: round2(nonNegNum(day.observedActiveSec)),
        zones: (day.zones && typeof day.zones === 'object' && !Array.isArray(day.zones)) ? { ...day.zones } : {},
        floorsSparse: day.floorsSparse && typeof day.floorsSparse === 'object'
          ? {
              '1': Array.isArray(day.floorsSparse['1']) ? day.floorsSparse['1'] : [],
              '2': Array.isArray(day.floorsSparse['2']) ? day.floorsSparse['2'] : [],
            }
          : undefined,
      };
    }
  }
  return {
    version: 1,
    updatedAt: nonNegInt(parsed.updatedAt),
    daily,
  };
}

export function updateHeatmapDailyStore(storage, dateKey, dtSec, instantFloors, zoneStatsByFloor = null, opts = {}) {
  const dk = toLocalDateKey(dateKey || Date.now());
  const dt = Math.min(10, Math.max(0, Number(dtSec) || 0));
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const store = readHeatmapDailyStore(storage);

  if (!store.daily[dk]) {
    store.daily[dk] = {
      dateKey: dk,
      observedActiveSec: 0,
      zones: {},
      floorsSparse: { '1': [], '2': [] },
    };
  }

  const day = store.daily[dk];
  if (!day.floorsSparse) day.floorsSparse = { '1': [], '2': [] };

  if (dt > 0) {
    day.observedActiveSec = round2(day.observedActiveSec + dt);
    const meanGrids = {};
    const denom = Math.max(2, day.observedActiveSec);

    for (const fl of ['1', '2']) {
      const acc = decodeSparsePairsToFloatGrid(day.floorsSparse[fl]);
      const inst = instantFloors?.[fl];
      if (inst && inst.length === NAV_CELL_COUNT) {
        for (let i = 0; i < NAV_CELL_COUNT; i++) {
          const v = Number(inst[i]) || 0;
          if (v > 0) acc[i] += dt * v;
        }
      }
      day.floorsSparse[fl] = encodeFloatGridToSparsePairs(acc);
      const meanGrid = new Array(NAV_CELL_COUNT);
      for (let i = 0; i < NAV_CELL_COUNT; i++) {
        meanGrid[i] = acc[i] / denom;
      }
      meanGrids[fl] = meanGrid;
    }

    if (zoneStatsByFloor && typeof zoneStatsByFloor === 'object') {
      for (const fl of ['1', '2']) {
        const list = zoneStatsByFloor[fl] || zoneStatsByFloor[Number(fl)];
        if (!Array.isArray(list)) continue;
        for (const z of list) {
          if (!z || !z.id) continue;
          day.zones[z.id] = {
            mean: round2(z.mean),
            peak: round2(z.peak),
            walkableCells: nonNegInt(z.walkableCells),
          };
        }
      }
    } else {
      const masks = buildNavWalkableMask();
      for (const fl of [1, 2]) {
        const stats = computeZoneStats(fl, meanGrids[String(fl)], { walkableMask: masks[fl] });
        for (const z of stats) {
          day.zones[z.id] = {
            mean: round2(z.mean),
            peak: round2(z.peak),
            walkableCells: nonNegInt(z.walkableCells),
          };
        }
      }
    }
  }

  // Retention: 7d sparse grids, 35d zone summaries
  const sparseCutoff = shiftDateKey(dk, -(HEATMAP_DAILY_SPARSE_DAYS - 1));
  const retentionCutoff = shiftDateKey(dk, -(HEATMAP_DAILY_RETENTION_DAYS - 1));
  for (const key of Object.keys(store.daily)) {
    if (key < retentionCutoff) {
      delete store.daily[key];
    } else if (key < sparseCutoff && store.daily[key].floorsSparse) {
      delete store.daily[key].floorsSparse;
    }
  }

  store.updatedAt = nowMs;
  safeStorageSet(storage, HEATMAP_DAILY_KEY, JSON.stringify(store));
  return store;
}

export function queryHistoricalHeatmapGrid(storage, dateKeys) {
  const keys = Array.isArray(dateKeys) ? dateKeys : (dateKeys ? [String(dateKeys)] : []);
  const store = readHeatmapDailyStore(storage);
  const acc1 = new Float64Array(NAV_CELL_COUNT);
  const acc2 = new Float64Array(NAV_CELL_COUNT);
  let sumObservedActiveSec = 0;
  let matchedDays = 0;
  let hasSparseData = false;
  const zoneAccum = {};

  for (const dk of keys) {
    const day = store.daily[dk];
    if (!day) continue;
    matchedDays += 1;
    const obsSec = nonNegNum(day.observedActiveSec);
    sumObservedActiveSec += obsSec;

    if (day.floorsSparse) {
      hasSparseData = true;
      const g1 = decodeSparsePairsToFloatGrid(day.floorsSparse['1']);
      const g2 = decodeSparsePairsToFloatGrid(day.floorsSparse['2']);
      for (let i = 0; i < NAV_CELL_COUNT; i++) {
        acc1[i] += g1[i];
        acc2[i] += g2[i];
      }
    }

    for (const [zid, zVal] of Object.entries(day.zones || {})) {
      if (!zVal || typeof zVal !== 'object') continue;
      if (!zoneAccum[zid]) {
        zoneAccum[zid] = { weightedSum: 0, weightSec: 0, peak: 0, walkableCells: nonNegInt(zVal.walkableCells) };
      }
      const w = obsSec > 0 ? obsSec : 1;
      zoneAccum[zid].weightedSum += nonNegNum(zVal.mean) * w;
      zoneAccum[zid].weightSec += w;
      zoneAccum[zid].peak = Math.max(zoneAccum[zid].peak, nonNegNum(zVal.peak));
    }
  }

  const denom = Math.max(2, sumObservedActiveSec);
  const floor1 = new Array(NAV_CELL_COUNT);
  const floor2 = new Array(NAV_CELL_COUNT);
  for (let i = 0; i < NAV_CELL_COUNT; i++) {
    floor1[i] = acc1[i] > 0 ? Math.round((acc1[i] / denom) * 1000) / 1000 : 0;
    floor2[i] = acc2[i] > 0 ? Math.round((acc2[i] / denom) * 1000) / 1000 : 0;
  }

  const zoneSummaries = {};
  for (const [zid, za] of Object.entries(zoneAccum)) {
    zoneSummaries[zid] = {
      mean: za.weightSec > 0 ? round2(za.weightedSum / za.weightSec) : 0,
      peak: round2(za.peak),
      walkableCells: za.walkableCells,
    };
  }

  return {
    floors: { '1': floor1, '2': floor2 },
    observedActiveSec: round2(sumObservedActiveSec),
    matchedDays,
    hasSparseData,
    zoneSummaries,
  };
}

// ---------------------------------------------------------------------------
// Restock Alerts v2, SLA Tracking & Unified Reconciler
// ---------------------------------------------------------------------------

function createEmptySlaBucket() {
  return {
    alertsCreated: 0,
    lowResolvedCount: 0,
    oosResolvedCount: 0,
    totalStockoutResponseSec: 0,
    totalLowToResolveSec: 0,
    slaWithin5mCount: 0,
    maxStockoutResponseSec: 0,
  };
}

function normalizeSlaBucket(raw) {
  const s = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  return {
    alertsCreated: nonNegInt(s.alertsCreated),
    lowResolvedCount: nonNegInt(s.lowResolvedCount),
    oosResolvedCount: nonNegInt(s.oosResolvedCount),
    totalStockoutResponseSec: nonNegInt(s.totalStockoutResponseSec),
    totalLowToResolveSec: nonNegInt(s.totalLowToResolveSec),
    slaWithin5mCount: nonNegInt(s.slaWithin5mCount),
    maxStockoutResponseSec: nonNegInt(s.maxStockoutResponseSec),
  };
}

function createEmptyAlertsV2Store(nowMs = Date.now()) {
  return {
    version: 2,
    updatedAt: nonNegInt(nowMs),
    alerts: {},
    resolvedHistory: [],
    dailySla: {},
  };
}

export function buildAlertRecord(key, meta, nStock, existing = null, reason = '', nowMs = Date.now()) {
  const stock = nonNegInt(nStock);
  const now = nonNegInt(nowMs) || Date.now();
  const severity = stock === 0 ? 'out_of_stock' : 'low_stock';
  const alertReason = reason ? String(reason) : (stock === 0 ? 'stockout' : 'low_stock');
  const createdAt = nonNegInt(existing?.createdAt) || now;
  const lowStockAt = nonNegInt(existing?.lowStockAt) || createdAt;
  const existingOosAt = existing?.stockoutAt !== null && existing?.stockoutAt !== undefined
    ? nonNegInt(existing.stockoutAt)
    : 0;
  const stockoutAt = stock === 0 ? (existingOosAt > 0 ? existingOosAt : now) : null;

  return {
    key: String(key || existing?.key || ''),
    name: String(meta?.name || existing?.name || key),
    category: String(meta?.category || existing?.category || ''),
    floor: Number(meta?.floor || existing?.floor) === 2 ? 2 : 1,
    rack: String(meta?.rack || existing?.rack || ''),
    rackPrefix: String(meta?.rackPrefix || existing?.rackPrefix || ''),
    side: String(meta?.side || existing?.side || 'Front'),
    shelf: nonNegInt(meta?.shelf || existing?.shelf || 1) || 1,
    slot: nonNegInt(meta?.slot || existing?.slot || 1) || 1,
    worldX: Number(meta?.worldX ?? existing?.worldX ?? 0),
    worldY: Number(meta?.worldY ?? existing?.worldY ?? 0),
    worldZ: Number(meta?.worldZ ?? existing?.worldZ ?? 0),
    stock,
    severity,
    reason: alertReason,
    status: 'active',
    lowStockAt,
    stockoutAt,
    createdAt,
    updatedAt: now,
  };
}

export function readRestockAlertsV2(storage, opts = {}) {
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const rawV2 = safeStorageGet(storage, RESTOCK_ALERTS_V2_KEY);
  let parsed = rawV2 ? safeJsonParse(rawV2, null) : null;
  let migratedFromV1 = false;

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const rawV1 = safeStorageGet(storage, RESTOCK_ALERTS_V1_KEY);
    const parsedV1 = rawV1 ? safeJsonParse(rawV1, null) : null;
    if (parsedV1 && typeof parsedV1 === 'object' && !Array.isArray(parsedV1)) {
      parsed = parsedV1;
      migratedFromV1 = true;
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return createEmptyAlertsV2Store(nowMs);
  }

  const alerts = {};
  if (parsed.alerts && typeof parsed.alerts === 'object' && !Array.isArray(parsed.alerts)) {
    for (const [k, v] of Object.entries(parsed.alerts)) {
      if (!k || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const stock = nonNegInt(v.stock);
      const createdAt = nonNegInt(v.createdAt) || nowMs;
      const lowStockAt = nonNegInt(v.lowStockAt) || createdAt;
      const stockoutAt = v.stockoutAt !== undefined
        ? (v.stockoutAt === null ? null : nonNegInt(v.stockoutAt) || createdAt)
        : (stock === 0 ? createdAt : null);
      alerts[k] = {
        ...v,
        key: String(v.key || k),
        stock,
        severity: stock === 0 ? 'out_of_stock' : 'low_stock',
        status: 'active',
        lowStockAt,
        stockoutAt,
        createdAt,
        updatedAt: nonNegInt(v.updatedAt) || createdAt,
      };
    }
  }

  const resolvedHistory = Array.isArray(parsed.resolvedHistory)
    ? parsed.resolvedHistory
        .filter((x) => x && typeof x === 'object' && !Array.isArray(x))
        .slice(0, ALERTS_HISTORY_CAP)
    : [];

  const dailySla = {};
  if (parsed.dailySla && typeof parsed.dailySla === 'object' && !Array.isArray(parsed.dailySla)) {
    for (const [dk, rawSla] of Object.entries(parsed.dailySla)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dk)) {
        dailySla[dk] = normalizeSlaBucket(rawSla);
      }
    }
  }

  const store = {
    version: 2,
    updatedAt: nonNegInt(parsed.updatedAt) || nowMs,
    alerts,
    resolvedHistory,
    dailySla,
  };

  if (migratedFromV1) {
    writeRestockAlertsV2(storage, store, nowMs);
  }
  return store;
}

export function writeRestockAlertsV2(storage, store, nowMs = Date.now()) {
  const now = nonNegInt(nowMs) || Date.now();
  const cutoff = shiftDateKey(toLocalDateKey(now), -(ALERTS_SLA_RETENTION_DAYS - 1));
  const dailySla = {};
  for (const [dk, bucket] of Object.entries(store?.dailySla || {})) {
    if (dk >= cutoff) {
      dailySla[dk] = normalizeSlaBucket(bucket);
    }
  }
  const safeStore = {
    version: 2,
    updatedAt: now,
    alerts: (store?.alerts && typeof store.alerts === 'object' && !Array.isArray(store.alerts)) ? store.alerts : {},
    resolvedHistory: Array.isArray(store?.resolvedHistory) ? store.resolvedHistory.slice(0, ALERTS_HISTORY_CAP) : [],
    dailySla,
  };
  safeStorageSet(storage, RESTOCK_ALERTS_V2_KEY, JSON.stringify(safeStore));
  return safeStore;
}

function ensureSlaDay(store, dateKey) {
  if (!store.dailySla) store.dailySla = {};
  if (!store.dailySla[dateKey]) {
    store.dailySla[dateKey] = createEmptySlaBucket();
  }
  return store.dailySla[dateKey];
}

function resolveAlertEntry(store, key, existing, meta, restockedTo, nowMs) {
  const lowStockAt = nonNegInt(existing?.lowStockAt || existing?.createdAt) || nowMs;
  const hasStockoutAt = existing?.stockoutAt !== null && existing?.stockoutAt !== undefined && Number(existing.stockoutAt) > 0;
  const stockoutAt = hasStockoutAt ? nonNegInt(existing.stockoutAt) : null;
  const lowToResolveSeconds = Math.max(0, Math.round((nowMs - lowStockAt) / 1000));
  const stockoutResponseSeconds = stockoutAt !== null ? Math.max(0, Math.round((nowMs - stockoutAt) / 1000)) : null;
  const responseSeconds = stockoutResponseSeconds !== null ? stockoutResponseSeconds : lowToResolveSeconds;

  store.resolvedHistory.unshift({
    key,
    name: String(existing?.name || meta?.name || key),
    floor: Number(existing?.floor || meta?.floor) === 2 ? 2 : 1,
    rack: String(existing?.rack || meta?.rack || ''),
    restockedTo: nonNegInt(restockedTo),
    resolvedAt: nowMs,
    lowToResolveSeconds,
    stockoutResponseSeconds,
    wasOutOfStock: stockoutAt !== null,
    responseSeconds,
  });
  if (store.resolvedHistory.length > ALERTS_HISTORY_CAP) {
    store.resolvedHistory.length = ALERTS_HISTORY_CAP;
  }

  const sla = ensureSlaDay(store, toLocalDateKey(nowMs));
  sla.lowResolvedCount += 1;
  sla.totalLowToResolveSec += lowToResolveSeconds;
  if (stockoutAt !== null) {
    sla.oosResolvedCount += 1;
    sla.totalStockoutResponseSec += stockoutResponseSeconds;
    if (stockoutResponseSeconds <= 300) {
      sla.slaWithin5mCount += 1;
    }
    sla.maxStockoutResponseSec = Math.max(sla.maxStockoutResponseSec, stockoutResponseSeconds);
  }
  delete store.alerts[key];
}

export function syncAlertForStock(storage, key, stock, opts = {}) {
  if (!key) return null;
  const nStock = nonNegInt(stock);
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const meta = opts.meta || null;
  const reason = opts.reason || '';
  const store = opts.store || readRestockAlertsV2(storage, { nowMs });
  const existing = store.alerts[key] || null;
  const todayKey = toLocalDateKey(nowMs);

  if (nStock <= 2) {
    if (!existing) {
      ensureSlaDay(store, todayKey).alertsCreated += 1;
    }
    const alertObj = buildAlertRecord(key, meta, nStock, existing, reason, nowMs);
    store.alerts[key] = alertObj;
    if (opts.persist !== false) {
      writeRestockAlertsV2(storage, store, nowMs);
    }
    return alertObj;
  }

  if (existing) {
    resolveAlertEntry(store, key, existing, meta, nStock, nowMs);
    if (opts.persist !== false) {
      writeRestockAlertsV2(storage, store, nowMs);
    }
  }
  return null;
}

export function reconcileAllAlerts(storage, stockMap, nowMs = Date.now(), opts = {}) {
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const store = opts.store || readRestockAlertsV2(storage, { nowMs: now });
  const catalog = Array.isArray(opts.catalog) ? opts.catalog : null;
  const catalogByKey = new Map();
  if (catalog) {
    for (const item of catalog) {
      if (item?.key) catalogByKey.set(item.key, item);
    }
  }

  let changed = false;
  const todayKey = toLocalDateKey(now);

  for (const key of Object.keys(store.alerts)) {
    const existing = store.alerts[key];
    if (catalog && !catalogByKey.has(key)) {
      delete store.alerts[key];
      changed = true;
      continue;
    }
    const meta = catalogByKey.get(key) || existing;
    const curStock = getStockFromMapOrObj(stockMap, key, meta);
    if (curStock > 2) {
      resolveAlertEntry(store, key, existing, meta, curStock, now);
      changed = true;
    }
  }

  const itemsToCheck = catalog
    ? catalog
    : (stockMap instanceof Map
        ? Array.from(stockMap.keys()).map((key) => ({ key }))
        : Object.keys(stockMap || {}).map((key) => ({ key })));

  for (let i = 0; i < itemsToCheck.length; i++) {
    const item = itemsToCheck[i];
    const key = item?.key;
    if (!key) continue;
    const curStock = getStockFromMapOrObj(stockMap, key, item);
    const existing = store.alerts[key] || null;
    if (curStock <= 2) {
      const expectedSev = curStock === 0 ? 'out_of_stock' : 'low_stock';
      if (!existing) {
        ensureSlaDay(store, todayKey).alertsCreated += 1;
        store.alerts[key] = buildAlertRecord(key, item, curStock, null, '', now);
        changed = true;
      } else if (existing.stock !== curStock || existing.severity !== expectedSev) {
        store.alerts[key] = buildAlertRecord(key, item, curStock, existing, existing.reason || '', now);
        changed = true;
      }
    }
  }

  if (opts.persist !== false && (changed || !safeStorageGet(storage, RESTOCK_ALERTS_V2_KEY))) {
    const saved = writeRestockAlertsV2(storage, store, now);
    saved.changed = changed;
    return saved;
  }
  store.changed = changed;
  return store;
}

// ---------------------------------------------------------------------------
// Reporting, Historical Classification & CSV/JSON Exports
// ---------------------------------------------------------------------------

export function fnv1a32(str) {
  let h = 0x811c9dc5;
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function deriveUnitSeeds(key) {
  const h1 = fnv1a32(key);
  const h2 = fnv1a32(`${key}_2`);
  const h3 = fnv1a32(`${key}_3`);
  const h4 = fnv1a32(`${key}_4`);
  return {
    u1: (h1 % 10000) / 10000,
    u2: (h2 % 10000) / 10000,
    u3: (h3 % 10000) / 10000,
    u4: (h4 % 10000) / 10000,
  };
}

function generateSyntheticDemoDay(item, dateKey) {
  const skuSeed = deriveUnitSeeds(item.key);
  const daySeed = deriveUnitSeeds(`${item.key}|${dateKey}`);
  const wkndMult = isWeekendDateKey(dateKey) ? 1.22 : 0.94;
  // Note: floorFactor === 1.0 (zero Floor-1 1.2 skew per R4)

  let routedBase = 0;
  let routedPickedBase = 0;
  let directPickedBase = 0;
  let checkedOutBase = 0;
  let stockoutsBase = 0;
  let stockoutMsBase = 0;
  let checklistRemovedBase = 0;
  let cartRemovedBase = 0;
  let substitutedBase = 0;

  if (skuSeed.u1 < 0.08) {
    // Dead-stock / ultra-low velocity tier
    routedBase = daySeed.u1 > 0.94 ? 1 : 0;
    directPickedBase = daySeed.u2 > 0.95 ? 1 : 0;
    checkedOutBase = directPickedBase > 0 && daySeed.u3 > 0.5 ? 1 : 0;
  } else if (skuSeed.u1 < 0.25) {
    // Slow-moving tier
    routedBase = daySeed.u1 > 0.72 ? 1 : 0;
    routedPickedBase = routedBase > 0 && daySeed.u2 > 0.45 ? 1 : 0;
    directPickedBase = daySeed.u3 > 0.78 ? 1 : 0;
    checkedOutBase = (routedPickedBase + directPickedBase) > 0 && daySeed.u4 > 0.4 ? 1 : 0;
  } else if (skuSeed.u1 < 0.85) {
    // Steady tier
    routedBase = Math.max(0, Math.round((1 + skuSeed.u2 * 3 + daySeed.u1 * 3) * wkndMult));
    routedPickedBase = Math.min(routedBase, Math.round(routedBase * (0.50 + daySeed.u2 * 0.42)));
    directPickedBase = Math.max(0, Math.round((0.4 + daySeed.u3 * 2.2) * wkndMult));
    const totalP = routedPickedBase + directPickedBase;
    checkedOutBase = Math.min(totalP, Math.round(totalP * (0.70 + daySeed.u4 * 0.24)));
    cartRemovedBase = Math.max(0, Math.min(totalP - checkedOutBase, daySeed.u4 > 0.82 ? 1 : 0));
    checklistRemovedBase = Math.max(0, Math.min(routedBase - routedPickedBase, daySeed.u1 > 0.85 ? 1 : 0));
  } else {
    // High-velocity / best-selling candidate tier
    routedBase = Math.max(1, Math.round((3 + skuSeed.u2 * 5 + daySeed.u1 * 4) * wkndMult));
    routedPickedBase = Math.min(routedBase, Math.round(routedBase * (0.58 + daySeed.u2 * 0.36)));
    directPickedBase = Math.max(1, Math.round((1.5 + daySeed.u3 * 3.5) * wkndMult));
    const totalP = routedPickedBase + directPickedBase;
    checkedOutBase = Math.min(totalP, Math.round(totalP * (0.76 + daySeed.u4 * 0.20)));
    cartRemovedBase = Math.max(0, Math.min(totalP - checkedOutBase, daySeed.u3 > 0.75 ? 1 : 0));
    checklistRemovedBase = Math.max(0, Math.min(routedBase - routedPickedBase, daySeed.u2 > 0.82 ? 1 : 0));
  }

  if (skuSeed.u4 > 0.86 && daySeed.u4 > 0.55) {
    stockoutsBase = Math.round(1 + daySeed.u1 * 2);
    stockoutMsBase = Math.round((18 + daySeed.u3 * 45) * 60_000);
    substitutedBase = daySeed.u2 > 0.6 ? 1 : 0;
  }

  return {
    routedCount: routedBase,
    routedPickedCount: routedPickedBase,
    directPickedCount: directPickedBase,
    checklistRemovedCount: checklistRemovedBase,
    cartRemovedCount: cartRemovedBase,
    checkedOutCount: checkedOutBase,
    stockoutHitsRaw: stockoutsBase,
    stockoutHitsDeduped: stockoutsBase,
    stockoutHitsSubstituted: substitutedBase,
    stockoutMs: stockoutMsBase,
    revenue: round2(checkedOutBase * nonNegNum(item.price)),
    hadStockoutDay: stockoutsBase > 0,
  };
}

function aggregateWindowRaw(v2Store, catalog, opts = {}) {
  const dateKeys = Array.isArray(opts.dateKeys) ? opts.dateKeys : [toLocalDateKey()];
  const monthKey = opts.monthKey || null;
  const dataMode = opts.dataMode === 'demo' ? 'demo' : 'live';
  const dailyMap = v2Store?.daily || {};
  const archiveBucket = (monthKey && v2Store?.monthlyArchive?.[monthKey]) || null;

  let observedDays = 0;
  let observedActiveMs = 0;
  let sumHStoreDays = 0;

  if (archiveBucket) {
    observedDays += nonNegInt(archiveBucket.observedDays);
    const archMs = nonNegInt(archiveBucket.observedActiveMs);
    observedActiveMs += archMs;
    if (archiveBucket.observedDays > 0) {
      sumHStoreDays += Math.max(0.25 * archiveBucket.observedDays, archMs / 3600_000);
    }
  }

  const activeDayKeys = [];
  for (const dk of dateKeys) {
    const day = dailyMap[dk];
    if (!day) continue;
    const ms = nonNegInt(day.observedActiveMs);
    const hasActivity = ms > 0 || Object.keys(day.skus || {}).length > 0;
    if (hasActivity) {
      observedDays += 1;
      observedActiveMs += ms;
      sumHStoreDays += Math.max(0.25, ms / 3600_000);
      activeDayKeys.push(dk);
    }
  }

  const demoSparseFallback = dataMode === 'demo' && observedDays === 0;
  const effectiveObservedDays = demoSparseFallback ? dateKeys.length : observedDays;
  const effectiveActiveMs = demoSparseFallback ? dateKeys.length * 8 * 3600_000 : observedActiveMs;
  const H_obs = demoSparseFallback
    ? Math.max(0.25, dateKeys.length * 8)
    : Math.max(0.25, sumHStoreDays);
  const H_bar = H_obs / Math.max(1, effectiveObservedDays);

  const byKey = new Map();
  for (const item of catalog) {
    if (!item?.key) continue;
    const acc = {
      routedCount: 0,
      routedPickedCount: 0,
      directPickedCount: 0,
      checklistRemovedCount: 0,
      cartRemovedCount: 0,
      checkedOutCount: 0,
      stockoutHitsRaw: 0,
      stockoutHitsDeduped: 0,
      stockoutHitsSubstituted: 0,
      stockoutMs: 0,
      revenue: 0,
      inStockDays: 0,
      weekdayCheckedOut: 0,
      weekendCheckedOut: 0,
      hasLive: false,
      hasBaseline: false,
      syntheticStockoutDays: 0,
    };

    if (archiveBucket && archiveBucket.skus?.[item.key]) {
      const aSku = normalizeArchiveSkuEntry(archiveBucket.skus[item.key]);
      acc.routedCount += aSku.routedCount;
      acc.routedPickedCount += aSku.routedPickedCount;
      acc.directPickedCount += aSku.directPickedCount;
      acc.checklistRemovedCount += aSku.checklistRemovedCount;
      acc.cartRemovedCount += aSku.cartRemovedCount;
      acc.checkedOutCount += aSku.checkedOutCount;
      acc.stockoutHitsRaw += aSku.stockoutHitsRaw;
      acc.stockoutHitsDeduped += aSku.stockoutHitsDeduped;
      acc.stockoutHitsSubstituted += aSku.stockoutHitsSubstituted;
      acc.stockoutMs += aSku.stockoutMs;
      acc.revenue = round2(acc.revenue + aSku.revenue);
      acc.inStockDays += aSku.inStockDays;
      acc.hasLive = true;
    }

    for (const dk of dateKeys) {
      const day = dailyMap[dk];
      const isWknd = isWeekendDateKey(dk);
      if (day && day.skus?.[item.key]) {
        const dSku = normalizeDailySkuEntry(day.skus[item.key]);
        acc.routedCount += dSku.routedCount;
        acc.routedPickedCount += dSku.routedPickedCount;
        acc.directPickedCount += dSku.directPickedCount;
        acc.checklistRemovedCount += dSku.checklistRemovedCount;
        acc.cartRemovedCount += dSku.cartRemovedCount;
        acc.checkedOutCount += dSku.checkedOutCount;
        acc.stockoutHitsRaw += dSku.stockoutHitsRaw;
        acc.stockoutHitsDeduped += dSku.stockoutHitsDeduped;
        acc.stockoutHitsSubstituted += dSku.stockoutHitsSubstituted;
        acc.stockoutMs += dSku.stockoutMs;
        acc.revenue = round2(acc.revenue + dSku.revenue);
        if (isWknd) acc.weekendCheckedOut += dSku.checkedOutCount;
        else acc.weekdayCheckedOut += dSku.checkedOutCount;

        const dayObsMs = nonNegInt(day.observedActiveMs);
        if (dSku.inStockObserved === 1 || (dayObsMs > 0 && dSku.stockoutMs < dayObsMs * 0.9)) {
          acc.inStockDays += 1;
        }
        if (
          dSku.routedCount > 0 ||
          dSku.routedPickedCount > 0 ||
          dSku.directPickedCount > 0 ||
          dSku.checkedOutCount > 0 ||
          dSku.stockoutHitsRaw > 0 ||
          dSku.cartRemovedCount > 0 ||
          dSku.checklistRemovedCount > 0 ||
          dSku.stockoutMs > 0
        ) {
          acc.hasLive = true;
        }
      }

      if (dataMode === 'demo') {
        const demoDay = generateSyntheticDemoDay(item, dk);
        acc.routedCount += demoDay.routedCount;
        acc.routedPickedCount += demoDay.routedPickedCount;
        acc.directPickedCount += demoDay.directPickedCount;
        acc.checklistRemovedCount += demoDay.checklistRemovedCount;
        acc.cartRemovedCount += demoDay.cartRemovedCount;
        acc.checkedOutCount += demoDay.checkedOutCount;
        acc.stockoutHitsRaw += demoDay.stockoutHitsRaw;
        acc.stockoutHitsDeduped += demoDay.stockoutHitsDeduped;
        acc.stockoutHitsSubstituted += demoDay.stockoutHitsSubstituted;
        acc.stockoutMs += demoDay.stockoutMs;
        acc.revenue = round2(acc.revenue + demoDay.revenue);
        if (isWknd) acc.weekendCheckedOut += demoDay.checkedOutCount;
        else acc.weekdayCheckedOut += demoDay.checkedOutCount;
        if (demoDay.hadStockoutDay) acc.syntheticStockoutDays += 1;
        if (
          demoDay.routedCount > 0 ||
          demoDay.directPickedCount > 0 ||
          demoDay.checkedOutCount > 0 ||
          demoDay.stockoutHitsDeduped > 0
        ) {
          acc.hasBaseline = true;
        }
      }
    }

    if (dataMode === 'demo') {
      const demoInStockDays = Math.max(0, effectiveObservedDays - acc.syntheticStockoutDays);
      acc.inStockDays = Math.max(acc.inStockDays, demoInStockDays);
    }

    byKey.set(item.key, acc);
  }

  return {
    byKey,
    observedDays: effectiveObservedDays,
    observedActiveMs: effectiveActiveMs,
    H_obs,
    H_bar,
  };
}

export function classifyPeriodRow(row, periodType = 'daily', isCurrentWindow = true) {
  const routed = nonNegInt(row.routedCount);
  const routedPicked = nonNegInt(row.routedPickedCount);
  const directPicked = nonNegInt(row.directPickedCount);
  const checkedOut = nonNegInt(row.checkedOutCount);
  const stockoutDeduped = nonNegInt(row.stockoutHitsDeduped);
  const stockoutMs = nonNegInt(row.stockoutMs);
  const currentStock = nonNegInt(row.currentStock);
  const defaultCap = nonNegInt(row.defaultCap || 6);
  const totalPicked = routedPicked + directPicked;
  const routedDropOffPct = row.routedDropOffPct ?? (routed > 0 ? (Math.max(0, routed - routedPicked) / routed) * 100 : null);
  const cartAbandonmentPct = row.cartAbandonmentPct ?? (totalPicked > 0 ? (nonNegInt(row.cartRemovedCount) / totalPicked) * 100 : 0);
  const stockoutMinutes = stockoutMs / 60_000;
  const stockoutHours = stockoutMs / 3600_000;
  const inStockDays = nonNegInt(row.inStockDays);

  // 1. inactive
  if (
    routed === 0 &&
    routedPicked === 0 &&
    directPicked === 0 &&
    checkedOut === 0 &&
    stockoutDeduped === 0 &&
    stockoutMs === 0
  ) {
    return 'inactive';
  }

  // 2. stockout_starved
  if (periodType === 'daily') {
    if (stockoutDeduped >= 2 || stockoutMinutes >= 15 || (isCurrentWindow && currentStock === 0 && (routed >= 3 || directPicked >= 3))) {
      return 'stockout_starved';
    }
  } else if (periodType === 'weekly') {
    if (stockoutDeduped >= 5 || stockoutHours >= 1.5 || (isCurrentWindow && currentStock === 0 && (routed >= 6 || directPicked >= 6))) {
      return 'stockout_starved';
    }
  } else {
    if (stockoutDeduped >= 15 || stockoutHours >= 5.0 || (isCurrentWindow && currentStock === 0 && (routed >= 15 || directPicked >= 15))) {
      return 'stockout_starved';
    }
  }

  // 3. findability_friction
  if (periodType === 'daily') {
    if (routed >= 3 && routedDropOffPct !== null && routedDropOffPct >= 40) {
      return 'findability_friction';
    }
  } else if (periodType === 'weekly') {
    if (routed >= 5 && routedDropOffPct !== null && routedDropOffPct >= 40 && stockoutDeduped <= 1) {
      return 'findability_friction';
    }
  } else {
    if (routed >= 12 && routedDropOffPct !== null && routedDropOffPct >= 40 && stockoutDeduped <= 3) {
      return 'findability_friction';
    }
  }

  // 4. cart_abandoned
  const cartPickedMin = periodType === 'daily' ? 2 : (periodType === 'weekly' ? 5 : 12);
  if (totalPicked >= cartPickedMin && cartAbandonmentPct >= 40) {
    return 'cart_abandoned';
  }

  // 6. slow_moving (rule 5 best_selling is applied as top-25 batch in classifyPeriodRows)
  if (periodType === 'daily') {
    if (checkedOut <= 1 && stockoutDeduped === 0 && stockoutMs === 0 && routed <= 1 && (currentStock >= 2 || defaultCap >= 4)) {
      return 'slow_moving';
    }
  } else if (periodType === 'weekly') {
    if (inStockDays >= 5 && routed <= 2 && checkedOut <= 2 && totalPicked <= 3 && stockoutDeduped === 0 && stockoutMs === 0) {
      return 'slow_moving';
    }
  } else {
    if (checkedOut <= 10 && stockoutDeduped === 0 && stockoutMs === 0 && routed <= 8) {
      return 'slow_moving';
    }
  }

  return 'steady';
}

export function classifyPeriodRows(rows, periodType = 'daily', isCurrentWindow = true) {
  const bestMin = periodType === 'daily' ? 3 : (periodType === 'weekly' ? 8 : 20);
  const remainingForBest = [];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const routed = nonNegInt(r.routedCount);
    const routedPicked = nonNegInt(r.routedPickedCount);
    const directPicked = nonNegInt(r.directPickedCount);
    const checkedOut = nonNegInt(r.checkedOutCount);
    const stockoutDeduped = nonNegInt(r.stockoutHitsDeduped);
    const stockoutMs = nonNegInt(r.stockoutMs);
    const currentStock = nonNegInt(r.currentStock);
    const totalPicked = routedPicked + directPicked;
    const routedDropOffPct = r.routedDropOffPct;
    const cartAbandonmentPct = r.cartAbandonmentPct;
    const stockoutMinutes = stockoutMs / 60_000;
    const stockoutHours = stockoutMs / 3600_000;

    // 1. inactive
    if (routed === 0 && routedPicked === 0 && directPicked === 0 && checkedOut === 0 && stockoutDeduped === 0 && stockoutMs === 0) {
      r.classification = 'inactive';
      continue;
    }

    // 2. stockout_starved
    const isStarved = periodType === 'daily'
      ? (stockoutDeduped >= 2 || stockoutMinutes >= 15 || (isCurrentWindow && currentStock === 0 && (routed >= 3 || directPicked >= 3)))
      : (periodType === 'weekly'
          ? (stockoutDeduped >= 5 || stockoutHours >= 1.5 || (isCurrentWindow && currentStock === 0 && (routed >= 6 || directPicked >= 6)))
          : (stockoutDeduped >= 15 || stockoutHours >= 5.0 || (isCurrentWindow && currentStock === 0 && (routed >= 15 || directPicked >= 15))));
    if (isStarved) {
      r.classification = 'stockout_starved';
      continue;
    }

    // 3. findability_friction
    const isFriction = periodType === 'daily'
      ? (routed >= 3 && routedDropOffPct !== null && routedDropOffPct >= 40)
      : (periodType === 'weekly'
          ? (routed >= 5 && routedDropOffPct !== null && routedDropOffPct >= 40 && stockoutDeduped <= 1)
          : (routed >= 12 && routedDropOffPct !== null && routedDropOffPct >= 40 && stockoutDeduped <= 3));
    if (isFriction) {
      r.classification = 'findability_friction';
      continue;
    }

    // 4. cart_abandoned
    const cartMin = periodType === 'daily' ? 2 : (periodType === 'weekly' ? 5 : 12);
    if (totalPicked >= cartMin && cartAbandonmentPct >= 40) {
      r.classification = 'cart_abandoned';
      continue;
    }

    r.classification = null;
    if (checkedOut >= bestMin) {
      remainingForBest.push(r);
    }
  }

  // 5. best_selling (top 25 remaining SKUs)
  remainingForBest.sort((a, b) =>
    (b.checkedOutCount - a.checkedOutCount) ||
    (b.revenue - a.revenue) ||
    String(a.key).localeCompare(String(b.key))
  );
  for (let i = 0; i < Math.min(25, remainingForBest.length); i++) {
    remainingForBest[i].classification = 'best_selling';
  }

  // 6. slow_moving & 7. steady
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.classification) continue;
    const routed = nonNegInt(r.routedCount);
    const totalPicked = nonNegInt(r.routedPickedCount) + nonNegInt(r.directPickedCount);
    const checkedOut = nonNegInt(r.checkedOutCount);
    const stockoutDeduped = nonNegInt(r.stockoutHitsDeduped);
    const stockoutMs = nonNegInt(r.stockoutMs);
    const currentStock = nonNegInt(r.currentStock);
    const defaultCap = nonNegInt(r.defaultCap || 6);
    const inStockDays = nonNegInt(r.inStockDays);

    const isSlow = periodType === 'daily'
      ? (checkedOut <= 1 && stockoutDeduped === 0 && stockoutMs === 0 && routed <= 1 && (currentStock >= 2 || defaultCap >= 4))
      : (periodType === 'weekly'
          ? (inStockDays >= 5 && routed <= 2 && checkedOut <= 2 && totalPicked <= 3 && stockoutDeduped === 0 && stockoutMs === 0)
          : (checkedOut <= 10 && stockoutDeduped === 0 && stockoutMs === 0 && routed <= 8));

    r.classification = isSlow ? 'slow_moving' : 'steady';
  }

  return rows;
}

function computeDeltaPct(cur, prev) {
  if (prev > 0) return round2(((cur - prev) / prev) * 100);
  if (cur > 0) return 'New';
  return 0;
}

export function buildPeriodReport(v2Store, catalog = [], stockMap = null, opts = {}) {
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const todayKey = toLocalDateKey(nowMs);
  const periodType = ['daily', 'weekly', 'monthly'].includes(opts.periodType) ? opts.periodType : 'daily';
  const dataMode = opts.dataMode === 'demo' ? 'demo' : 'live';

  let dateKeys = Array.isArray(opts.dateKeys) && opts.dateKeys.length > 0 ? opts.dateKeys : null;
  let monthKey = opts.monthKey || null;
  let periodKey = opts.periodKey || null;
  let priorDateKeys = Array.isArray(opts.priorDateKeys) ? opts.priorDateKeys : null;
  let priorMonthKey = opts.priorMonthKey || null;

  if (periodType === 'daily') {
    const dk = dateKeys ? dateKeys[0] : toLocalDateKey(opts.dateKey || todayKey);
    dateKeys = [dk];
    periodKey = periodKey || dk;
  } else if (periodType === 'weekly') {
    if (opts.weekMode === 'iso_week' || opts.weekKey) {
      const wk = opts.weekKey || getIsoWeekKey(todayKey);
      dateKeys = dateKeys || getIsoWeekDateKeys(wk);
      periodKey = periodKey || wk;
      priorDateKeys = priorDateKeys || getIsoWeekDateKeys(shiftIsoWeekKey(wk, -1));
    } else {
      const endDk = toLocalDateKey(opts.endDateKey || todayKey);
      dateKeys = dateKeys || getRollingDateKeys(endDk, 7);
      periodKey = periodKey || `7d_end_${dateKeys[dateKeys.length - 1]}`;
      priorDateKeys = priorDateKeys || dateKeys.map((d) => shiftDateKey(d, -7));
    }
  } else {
    if (opts.monthMode === 'rolling_30d') {
      const endDk = toLocalDateKey(opts.endDateKey || todayKey);
      dateKeys = dateKeys || getRollingDateKeys(endDk, 30);
      periodKey = periodKey || `30d_end_${dateKeys[dateKeys.length - 1]}`;
      priorDateKeys = priorDateKeys || dateKeys.map((d) => shiftDateKey(d, -30));
    } else {
      monthKey = monthKey || toLocalMonthKey(opts.dateKey || todayKey);
      dateKeys = dateKeys || getMonthDateKeys(monthKey);
      periodKey = periodKey || monthKey;
      priorMonthKey = priorMonthKey || shiftMonthKey(monthKey, -1);
      priorDateKeys = priorDateKeys || getMonthDateKeys(priorMonthKey);
    }
  }

  const isCurrentWindow = typeof opts.isCurrentWindow === 'boolean'
    ? opts.isCurrentWindow
    : dateKeys.includes(todayKey);

  const curAgg = aggregateWindowRaw(v2Store, catalog, { dateKeys, monthKey, dataMode });
  const priorAgg = priorDateKeys
    ? aggregateWindowRaw(v2Store, catalog, { dateKeys: priorDateKeys, monthKey: priorMonthKey, dataMode })
    : null;

  // Category conversion rates c_cat & shelf tier totals
  const catStats = {};
  const shelfStats = {};
  for (let s = 1; s <= 6; s++) shelfStats[s] = { checkedOut: 0, count: 0 };
  let storeTotalCheckedOut = 0;

  for (const item of catalog) {
    if (!item?.key) continue;
    const raw = curAgg.byKey.get(item.key);
    if (!raw) continue;
    const cat = String(item.category || 'General');
    if (!catStats[cat]) catStats[cat] = { checkedOut: 0, picked: 0 };
    catStats[cat].checkedOut += raw.checkedOutCount;
    catStats[cat].picked += raw.routedPickedCount + raw.directPickedCount;

    const shelf = clamp(nonNegInt(item.shelf) || 1, 1, 6);
    shelfStats[shelf].checkedOut += raw.checkedOutCount;
    shelfStats[shelf].count += 1;
    storeTotalCheckedOut += raw.checkedOutCount;
  }

  const catConvMap = {};
  for (const [cat, st] of Object.entries(catStats)) {
    catConvMap[cat] = st.picked >= 10
      ? clamp(st.checkedOut / st.picked, 0.35, 0.95)
      : 0.75;
  }

  const meanCheckedOutAll = catalog.length > 0 ? storeTotalCheckedOut / catalog.length : 0;
  const shelfTierIndexMap = {};
  const shelfTierBreakdown = [];
  for (let s = 1; s <= 6; s++) {
    const ss = shelfStats[s];
    const meanShelf = ss.count > 0 ? ss.checkedOut / ss.count : 0;
    const idx = (storeTotalCheckedOut >= 10 && meanCheckedOutAll > 0)
      ? round2(meanShelf / meanCheckedOutAll)
      : null;
    shelfTierIndexMap[s] = idx;
    shelfTierBreakdown.push({
      shelf: s,
      skuCount: ss.count,
      checkedOutCount: ss.checkedOut,
      meanCheckedOut: round2(meanShelf),
      shelfTierIndex: idx,
    });
  }

  const inCartMap = opts.miniCartMap || opts.inCartHoldMap || null;
  const rows = [];

  for (const item of catalog) {
    if (!item?.key) continue;
    const raw = curAgg.byKey.get(item.key);
    const prior = priorAgg ? priorAgg.byKey.get(item.key) : null;
    const defaultCap = getDefaultStockForMeta(item);
    const currentStock = getStockFromMapOrObj(stockMap, item.key, item);
    const inCartHold = inCartMap
      ? (inCartMap instanceof Map
          ? nonNegInt(inCartMap.get(item.key)?.qty ?? inCartMap.get(item.key))
          : nonNegInt(inCartMap[item.key]?.qty ?? inCartMap[item.key]))
      : 0;

    const dataOrigin = dataMode === 'live'
      ? 'live'
      : (raw.hasLive ? (raw.hasBaseline ? 'blended' : 'live') : 'synthetic_demo');

    const totalPickedCount = raw.routedPickedCount + raw.directPickedCount;
    const routedDropOffPct = raw.routedCount > 0
      ? round2((Math.max(0, raw.routedCount - raw.routedPickedCount) / raw.routedCount) * 100)
      : null;
    const cartAbandonmentPct = totalPickedCount > 0
      ? round2((raw.cartRemovedCount / totalPickedCount) * 100)
      : 0;

    const stockoutBlocked = raw.stockoutHitsDeduped;
    const checklistRemoved = raw.checklistRemovedCount;
    const cartAbandoned = raw.cartRemovedCount;
    const navigationFriction = Math.max(0, raw.routedCount - raw.routedPickedCount - checklistRemoved - stockoutBlocked);
    const causeTotal = stockoutBlocked + navigationFriction + checklistRemoved;
    const dropoffStockoutSharePct = causeTotal > 0 ? round2((stockoutBlocked / causeTotal) * 100) : 0;
    const dropoffFrictionSharePct = causeTotal > 0 ? round2((navigationFriction / causeTotal) * 100) : 0;

    const cCat = catConvMap[String(item.category || 'General')] ?? 0.75;
    const price = round2(nonNegNum(item.price));
    const estLostRevenue = round2(raw.stockoutHitsDeduped * cCat * price);
    const netLostRevenue = round2(Math.max(0, raw.stockoutHitsDeduped - raw.stockoutHitsSubstituted) * cCat * price);

    const stockoutMinutes = round2(raw.stockoutMs / 60_000);
    const stockoutHours = round2(raw.stockoutMs / 3600_000);
    const inStockAvailabilityPct = round2(Math.max(0, 100 - (stockoutHours / curAgg.H_obs) * 100));
    const normalizedTurnover = round2(raw.checkedOutCount / defaultCap);
    const shelf = clamp(nonNegInt(item.shelf) || 1, 1, 6);
    const shelfTierIndex = shelfTierIndexMap[shelf] ?? null;

    const wowCheckedOutPct = prior ? computeDeltaPct(raw.checkedOutCount, prior.checkedOutCount) : 0;
    const momRevenuePct = prior ? computeDeltaPct(raw.revenue, prior.revenue) : 0;

    const dailyVelocityInStock = raw.inStockDays >= 2
      ? round2(raw.checkedOutCount / raw.inStockDays)
      : 0;
    const durationImpliedUnits = dailyVelocityInStock * (stockoutHours / Math.max(0.25, curAgg.H_bar));
    const recoveryOpportunity = raw.inStockDays >= 2
      ? round2(Math.max(netLostRevenue, durationImpliedUnits * price))
      : netLostRevenue;
    const deadStockFlag = raw.inStockDays >= 20 && raw.checkedOutCount <= 2 && raw.routedCount <= 3;

    rows.push({
      periodType,
      periodKey,
      dataOrigin,
      item,
      key: item.key,
      name: String(item.name || item.key),
      category: String(item.category || ''),
      floor: Number(item.floor) === 2 ? 2 : 1,
      rack: String(item.rack || ''),
      side: String(item.side || 'Front'),
      shelf,
      slot: nonNegInt(item.slot) || 1,
      defaultCap,
      price,
      currentStock,
      inCartHold,
      routedCount: raw.routedCount,
      routedPickedCount: raw.routedPickedCount,
      directPickedCount: raw.directPickedCount,
      totalPickedCount,
      checklistRemovedCount: raw.checklistRemovedCount,
      cartRemovedCount: raw.cartRemovedCount,
      checkedOutCount: raw.checkedOutCount,
      routedDropOffPct,
      cartAbandonmentPct,
      stockoutHitsRaw: raw.stockoutHitsRaw,
      stockoutHitsDeduped: raw.stockoutHitsDeduped,
      stockoutHitsSubstituted: raw.stockoutHitsSubstituted,
      stockoutMs: raw.stockoutMs,
      stockoutMinutes,
      stockoutHours,
      inStockDays: raw.inStockDays,
      inStockAvailabilityPct,
      normalizedTurnover,
      shelfTierIndex,
      weekdayCheckedOut: raw.weekdayCheckedOut,
      weekendCheckedOut: raw.weekendCheckedOut,
      wowCheckedOutPct,
      momRevenuePct,
      dailyVelocityInStock,
      durationImpliedUnits: round2(durationImpliedUnits),
      recoveryOpportunity,
      abcTier: 'C',
      deadStockFlag,
      dropoffStockoutSharePct,
      dropoffFrictionSharePct,
      stockoutBlocked,
      checklistRemoved,
      cartAbandoned,
      navigationFriction,
      conversionRateCat: round2(cCat),
      revenue: round2(raw.revenue),
      estLostRevenue,
      netLostRevenue,
      classification: 'steady',
    });
  }

  // ABC Pareto classification (by revenue descending)
  const totalRevenue = round2(rows.reduce((s, r) => s + r.revenue, 0));
  if (totalRevenue > 0) {
    const sortedByRev = [...rows].sort((a, b) => (b.revenue - a.revenue) || a.key.localeCompare(b.key));
    let cumRev = 0;
    for (let i = 0; i < sortedByRev.length; i++) {
      const r = sortedByRev[i];
      if (r.revenue <= 0) {
        r.abcTier = 'C';
        continue;
      }
      cumRev += r.revenue;
      const share = cumRev / totalRevenue;
      if (share <= 0.80 || i === 0) r.abcTier = 'A';
      else if (share <= 0.95) r.abcTier = 'B';
      else r.abcTier = 'C';
    }
  }

  classifyPeriodRows(rows, periodType, isCurrentWindow);

  // Executive & Breakdown summaries
  let totalRouted = 0;
  let totalRoutedWithDemand = 0;
  let totalRoutedPicked = 0;
  let totalRoutedPickedForRouted = 0;
  let totalDirectPicked = 0;
  let totalCheckedOut = 0;
  let totalStockoutHitsDeduped = 0;
  let totalEstLostRevenue = 0;
  let totalNetLostRevenue = 0;
  let totalRecoveryOpportunity = 0;
  let totalChecklistRemoved = 0;
  let totalCartRemoved = 0;
  let totalStockoutBlocked = 0;
  let totalNavigationFriction = 0;
  let weekdayCheckedOutTotal = 0;
  let weekendCheckedOutTotal = 0;

  const floorRackMap = new Map();
  const catBreakdownMap = new Map();

  for (const r of rows) {
    totalRouted += r.routedCount;
    if (r.routedCount > 0) {
      totalRoutedWithDemand += r.routedCount;
      totalRoutedPickedForRouted += r.routedPickedCount;
    }
    totalRoutedPicked += r.routedPickedCount;
    totalDirectPicked += r.directPickedCount;
    totalCheckedOut += r.checkedOutCount;
    totalStockoutHitsDeduped += r.stockoutHitsDeduped;
    totalEstLostRevenue += r.estLostRevenue;
    totalNetLostRevenue += r.netLostRevenue;
    totalRecoveryOpportunity += r.recoveryOpportunity;
    totalChecklistRemoved += r.checklistRemovedCount;
    totalCartRemoved += r.cartRemovedCount;
    totalStockoutBlocked += r.stockoutBlocked;
    totalNavigationFriction += r.navigationFriction;
    weekdayCheckedOutTotal += r.weekdayCheckedOut;
    weekendCheckedOutTotal += r.weekendCheckedOut;

    const frKey = `F${r.floor}_${r.rack}`;
    if (!floorRackMap.has(frKey)) {
      floorRackMap.set(frKey, {
        floor: r.floor,
        rack: r.rack,
        category: r.category,
        skuCount: 0,
        checkedOutCount: 0,
        routedCount: 0,
        revenue: 0,
        netLostRevenue: 0,
      });
    }
    const fr = floorRackMap.get(frKey);
    fr.skuCount += 1;
    fr.checkedOutCount += r.checkedOutCount;
    fr.routedCount += r.routedCount;
    fr.revenue = round2(fr.revenue + r.revenue);
    fr.netLostRevenue = round2(fr.netLostRevenue + r.netLostRevenue);

    if (!catBreakdownMap.has(r.category)) {
      catBreakdownMap.set(r.category, {
        category: r.category,
        skuCount: 0,
        checkedOutCount: 0,
        revenue: 0,
        netLostRevenue: 0,
        recoveryOpportunity: 0,
        conversionRate: r.conversionRateCat,
      });
    }
    const cb = catBreakdownMap.get(r.category);
    cb.skuCount += 1;
    cb.checkedOutCount += r.checkedOutCount;
    cb.revenue = round2(cb.revenue + r.revenue);
    cb.netLostRevenue = round2(cb.netLostRevenue + r.netLostRevenue);
    cb.recoveryOpportunity = round2(cb.recoveryOpportunity + r.recoveryOpportunity);
  }

  const totalPicked = totalRoutedPicked + totalDirectPicked;
  const storeRoutedDropOffPct = totalRoutedWithDemand > 0
    ? round2((Math.max(0, totalRoutedWithDemand - totalRoutedPickedForRouted) / totalRoutedWithDemand) * 100)
    : 0;
  const directPickSharePct = totalPicked > 0
    ? round2((totalDirectPicked / Math.max(1, totalPicked)) * 100)
    : 0;

  let priorRevenue = 0;
  let priorCheckedOut = 0;
  let priorRouted = 0;
  let priorRoutedPicked = 0;
  let priorStockoutDeduped = 0;
  if (priorAgg) {
    for (const p of priorAgg.byKey.values()) {
      priorRevenue += p.revenue;
      priorCheckedOut += p.checkedOutCount;
      if (p.routedCount > 0) {
        priorRouted += p.routedCount;
        priorRoutedPicked += p.routedPickedCount;
      }
      priorStockoutDeduped += p.stockoutHitsDeduped;
    }
  }
  const priorDropOffPct = priorRouted > 0
    ? round2((Math.max(0, priorRouted - priorRoutedPicked) / priorRouted) * 100)
    : 0;

  // Weekend lift & revenue share
  let weekdayRevenue = 0;
  let weekendRevenue = 0;
  for (const dk of dateKeys) {
    const day = v2Store?.daily?.[dk];
    let dayRev = 0;
    if (day?.skus) {
      for (const s of Object.values(day.skus)) {
        dayRev += nonNegNum(s.rev ?? s.revenue);
      }
    }
    if (dataMode === 'demo') {
      for (const item of catalog) {
        dayRev += generateSyntheticDemoDay(item, dk).revenue;
      }
    }
    if (isWeekendDateKey(dk)) weekendRevenue += dayRev;
    else weekdayRevenue += dayRev;
  }
  const wkdyCount = dateKeys.filter((d) => !isWeekendDateKey(d)).length;
  const wkndCount = dateKeys.filter((d) => isWeekendDateKey(d)).length;
  const wkdyRate = wkdyCount > 0 ? weekdayCheckedOutTotal / wkdyCount : 0;
  const wkndRate = wkndCount > 0 ? weekendCheckedOutTotal / wkndCount : 0;
  const weekendLift = (wkdyCount > 0 && wkndCount > 0 && wkdyRate >= 0.5)
    ? round2(wkndRate / wkdyRate)
    : null;
  const weekendRevenueSharePct = (weekdayRevenue + weekendRevenue) > 0
    ? round2((weekendRevenue / (weekdayRevenue + weekendRevenue)) * 100)
    : 0;

  const classCounts = {
    best_selling: 0,
    stockout_starved: 0,
    findability_friction: 0,
    cart_abandoned: 0,
    slow_moving: 0,
    steady: 0,
    inactive: 0,
  };
  for (const r of rows) {
    classCounts[r.classification] = (classCounts[r.classification] || 0) + 1;
  }

  const abcSummary = { A: { count: 0, revenue: 0 }, B: { count: 0, revenue: 0 }, C: { count: 0, revenue: 0 } };
  for (const r of rows) {
    abcSummary[r.abcTier].count += 1;
    abcSummary[r.abcTier].revenue = round2(abcSummary[r.abcTier].revenue + r.revenue);
  }

  const topRecoveryOpportunities = [...rows]
    .filter((r) => r.recoveryOpportunity > 0)
    .sort((a, b) => b.recoveryOpportunity - a.recoveryOpportunity || b.netLostRevenue - a.netLostRevenue)
    .slice(0, 20);

  const deadStockCandidates = rows
    .filter((r) => r.deadStockFlag)
    .sort((a, b) => b.inStockDays - a.inStockDays || a.checkedOutCount - b.checkedOutCount);

  return {
    periodType,
    periodKey,
    dataMode,
    dateKeys,
    monthKey,
    isCurrentWindow,
    observedDays: curAgg.observedDays,
    observedActiveMs: curAgg.observedActiveMs,
    observedHours: round2(curAgg.H_obs),
    avgHoursPerDay: round2(curAgg.H_bar),
    executiveSummary: {
      totalSkus: rows.length,
      totalRevenue,
      totalEstLostRevenue: round2(totalEstLostRevenue),
      totalNetLostRevenue: round2(totalNetLostRevenue),
      totalRecoveryOpportunity: round2(totalRecoveryOpportunity),
      totalRouted,
      totalRoutedPicked,
      totalDirectPicked,
      totalPicked,
      totalCheckedOut,
      totalStockoutHitsDeduped,
      storeRoutedDropOffPct,
      directPickSharePct,
      wowRevenuePct: priorAgg ? computeDeltaPct(totalRevenue, priorRevenue) : 0,
      wowCheckedOutPct: priorAgg ? computeDeltaPct(totalCheckedOut, priorCheckedOut) : 0,
      wowDropOffDeltaPp: priorAgg ? round2(storeRoutedDropOffPct - priorDropOffPct) : 0,
      wowStockoutPct: priorAgg ? computeDeltaPct(totalStockoutHitsDeduped, priorStockoutDeduped) : 0,
      momRevenuePct: priorAgg ? computeDeltaPct(totalRevenue, priorRevenue) : 0,
      weekdayCheckedOut: weekdayCheckedOutTotal,
      weekendCheckedOut: weekendCheckedOutTotal,
      weekendRevenueSharePct,
      weekendLift,
      classCounts,
    },
    floorRackBreakdown: Array.from(floorRackMap.values()),
    shelfTierBreakdown,
    categoryBreakdown: Array.from(catBreakdownMap.values()),
    funnelWaterfall: {
      routed: totalRouted,
      routedPicked: totalRoutedPicked,
      directPicked: totalDirectPicked,
      totalPicked,
      checkedOut: totalCheckedOut,
      checklistRemoved: totalChecklistRemoved,
      cartAbandoned: totalCartRemoved,
      stockoutBlocked: totalStockoutBlocked,
      navigationFriction: totalNavigationFriction,
    },
    abcSummary,
    topRecoveryOpportunities,
    deadStockCandidates,
    rows,
  };
}

export function escapeCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildDailyCsv(report) {
  const header = [
    'period_type', 'period_key', 'data_origin', 'sku_key', 'name', 'category',
    'floor', 'rack', 'side', 'shelf', 'slot', 'price_inr', 'current_stock', 'in_cart_hold',
    'routed_count', 'routed_picked', 'direct_picked', 'checklist_removed', 'cart_removed',
    'checked_out', 'routed_drop_off_pct', 'cart_abandonment_pct',
    'stockout_hits_raw', 'stockout_hits_deduped', 'stockout_hits_substituted',
    'stockout_minutes', 'revenue_inr', 'est_lost_revenue_inr', 'net_lost_revenue_inr', 'classification',
  ];
  const lines = [header.join(',')];
  for (const r of report?.rows || []) {
    lines.push([
      r.periodType,
      r.periodKey,
      r.dataOrigin,
      r.key,
      r.name,
      r.category,
      r.floor,
      r.rack,
      r.side,
      r.shelf,
      r.slot,
      r.price.toFixed(2),
      r.currentStock,
      r.inCartHold,
      r.routedCount,
      r.routedPickedCount,
      r.directPickedCount,
      r.checklistRemovedCount,
      r.cartRemovedCount,
      r.checkedOutCount,
      r.routedDropOffPct !== null ? r.routedDropOffPct.toFixed(2) : 'N/A',
      r.cartAbandonmentPct.toFixed(2),
      r.stockoutHitsRaw,
      r.stockoutHitsDeduped,
      r.stockoutHitsSubstituted,
      r.stockoutMinutes.toFixed(2),
      r.revenue.toFixed(2),
      r.estLostRevenue.toFixed(2),
      r.netLostRevenue.toFixed(2),
      r.classification,
    ].map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

export function buildWeeklyCsv(report) {
  const header = [
    'period_type', 'period_key', 'data_origin', 'sku_key', 'name', 'category',
    'floor', 'rack', 'side', 'shelf', 'slot', 'default_cap', 'price_inr', 'current_stock', 'in_cart_hold',
    'routed_count', 'routed_picked', 'direct_picked', 'checklist_removed', 'cart_removed',
    'checked_out', 'routed_drop_off_pct', 'wow_checked_out_pct',
    'weekday_checked_out', 'weekend_checked_out', 'stockout_hits_deduped', 'stockout_hours',
    'normalized_turnover', 'shelf_tier_index', 'revenue_inr', 'est_lost_revenue_inr',
    'net_lost_revenue_inr', 'classification',
  ];
  const lines = [header.join(',')];
  for (const r of report?.rows || []) {
    lines.push([
      r.periodType,
      r.periodKey,
      r.dataOrigin,
      r.key,
      r.name,
      r.category,
      r.floor,
      r.rack,
      r.side,
      r.shelf,
      r.slot,
      r.defaultCap,
      r.price.toFixed(2),
      r.currentStock,
      r.inCartHold,
      r.routedCount,
      r.routedPickedCount,
      r.directPickedCount,
      r.checklistRemovedCount,
      r.cartRemovedCount,
      r.checkedOutCount,
      r.routedDropOffPct !== null ? r.routedDropOffPct.toFixed(2) : 'N/A',
      typeof r.wowCheckedOutPct === 'number' ? r.wowCheckedOutPct.toFixed(2) : String(r.wowCheckedOutPct ?? ''),
      r.weekdayCheckedOut,
      r.weekendCheckedOut,
      r.stockoutHitsDeduped,
      r.stockoutHours.toFixed(2),
      r.normalizedTurnover.toFixed(2),
      r.shelfTierIndex !== null ? r.shelfTierIndex.toFixed(2) : 'N/A',
      r.revenue.toFixed(2),
      r.estLostRevenue.toFixed(2),
      r.netLostRevenue.toFixed(2),
      r.classification,
    ].map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

export function buildMonthlyCsv(report) {
  const header = [
    'period_type', 'period_key', 'data_origin', 'sku_key', 'name', 'category',
    'floor', 'rack', 'side', 'shelf', 'slot', 'default_cap', 'price_inr', 'current_stock', 'in_cart_hold',
    'routed_count', 'routed_picked', 'direct_picked', 'checklist_removed', 'cart_removed',
    'checked_out', 'routed_drop_off_pct', 'wow_checked_out_pct',
    'weekday_checked_out', 'weekend_checked_out', 'stockout_hits_deduped', 'stockout_hours',
    'normalized_turnover', 'shelf_tier_index', 'revenue_inr', 'est_lost_revenue_inr',
    'net_lost_revenue_inr', 'classification',
    'observed_days', 'mom_revenue_pct', 'in_stock_days', 'daily_velocity_in_stock',
    'recovery_opportunity_inr', 'abc_tier', 'dead_stock_flag',
    'dropoff_stockout_share_pct', 'dropoff_friction_share_pct',
  ];
  const lines = [header.join(',')];
  const obsDays = nonNegInt(report?.observedDays);
  for (const r of report?.rows || []) {
    lines.push([
      r.periodType,
      r.periodKey,
      r.dataOrigin,
      r.key,
      r.name,
      r.category,
      r.floor,
      r.rack,
      r.side,
      r.shelf,
      r.slot,
      r.defaultCap,
      r.price.toFixed(2),
      r.currentStock,
      r.inCartHold,
      r.routedCount,
      r.routedPickedCount,
      r.directPickedCount,
      r.checklistRemovedCount,
      r.cartRemovedCount,
      r.checkedOutCount,
      r.routedDropOffPct !== null ? r.routedDropOffPct.toFixed(2) : 'N/A',
      typeof r.wowCheckedOutPct === 'number' ? r.wowCheckedOutPct.toFixed(2) : String(r.wowCheckedOutPct ?? ''),
      r.weekdayCheckedOut,
      r.weekendCheckedOut,
      r.stockoutHitsDeduped,
      r.stockoutHours.toFixed(2),
      r.normalizedTurnover.toFixed(2),
      r.shelfTierIndex !== null ? r.shelfTierIndex.toFixed(2) : 'N/A',
      r.revenue.toFixed(2),
      r.estLostRevenue.toFixed(2),
      r.netLostRevenue.toFixed(2),
      r.classification,
      obsDays,
      typeof r.momRevenuePct === 'number' ? r.momRevenuePct.toFixed(2) : String(r.momRevenuePct ?? ''),
      r.inStockDays,
      r.dailyVelocityInStock.toFixed(2),
      r.recoveryOpportunity.toFixed(2),
      r.abcTier,
      r.deadStockFlag ? 'true' : 'false',
      r.dropoffStockoutSharePct.toFixed(2),
      r.dropoffFrictionSharePct.toFixed(2),
    ].map(escapeCsvCell).join(','));
  }
  return lines.join('\r\n');
}

export function buildReportCsv(report) {
  if (report?.periodType === 'weekly') return buildWeeklyCsv(report);
  if (report?.periodType === 'monthly') return buildMonthlyCsv(report);
  return buildDailyCsv(report);
}

export function buildReportJson(report, opts = {}) {
  const alertsStore = opts.alertsStore || null;
  const dateKeys = report?.dateKeys || [];
  const slaAgg = {
    alertsCreated: 0,
    lowResolvedCount: 0,
    oosResolvedCount: 0,
    totalStockoutResponseSec: 0,
    totalLowToResolveSec: 0,
    slaWithin5mCount: 0,
    maxStockoutResponseSec: 0,
  };
  if (alertsStore?.dailySla) {
    for (const dk of dateKeys) {
      const s = alertsStore.dailySla[dk];
      if (!s) continue;
      slaAgg.alertsCreated += nonNegInt(s.alertsCreated);
      slaAgg.lowResolvedCount += nonNegInt(s.lowResolvedCount);
      slaAgg.oosResolvedCount += nonNegInt(s.oosResolvedCount);
      slaAgg.totalStockoutResponseSec += nonNegInt(s.totalStockoutResponseSec);
      slaAgg.totalLowToResolveSec += nonNegInt(s.totalLowToResolveSec);
      slaAgg.slaWithin5mCount += nonNegInt(s.slaWithin5mCount);
      slaAgg.maxStockoutResponseSec = Math.max(slaAgg.maxStockoutResponseSec, nonNegInt(s.maxStockoutResponseSec));
    }
  }
  const slaSummary = {
    activeAlertsCount: alertsStore?.alerts ? Object.keys(alertsStore.alerts).length : 0,
    ...slaAgg,
    avgStockoutResponseSec: slaAgg.oosResolvedCount > 0
      ? Math.round(slaAgg.totalStockoutResponseSec / slaAgg.oosResolvedCount)
      : 0,
    avgLowToResolveSec: slaAgg.lowResolvedCount > 0
      ? Math.round(slaAgg.totalLowToResolveSec / slaAgg.lowResolvedCount)
      : 0,
    slaWithin5mPct: slaAgg.oosResolvedCount > 0
      ? round2((slaAgg.slaWithin5mCount / slaAgg.oosResolvedCount) * 100)
      : 100,
  };

  return {
    metadata: {
      periodType: report?.periodType || 'daily',
      periodKey: report?.periodKey || '',
      dataMode: report?.dataMode || 'live',
      generatedAt: new Date(Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now()).toISOString(),
      observedDays: nonNegInt(report?.observedDays),
      totalSkus: Array.isArray(report?.rows) ? report.rows.length : 0,
    },
    executiveSummary: report?.executiveSummary || {},
    floorRackBreakdown: report?.floorRackBreakdown || [],
    shelfTierBreakdown: report?.shelfTierBreakdown || [],
    slaSummary,
    topRecoveryOpportunities: (report?.topRecoveryOpportunities || []).map((r) => ({
      key: r.key,
      name: r.name,
      floor: r.floor,
      rack: r.rack,
      recoveryOpportunityInr: r.recoveryOpportunity,
      netLostRevenueInr: r.netLostRevenue,
      stockoutHitsDeduped: r.stockoutHitsDeduped,
      stockoutHours: r.stockoutHours,
    })),
    deadStockCandidates: (report?.deadStockCandidates || []).map((r) => ({
      key: r.key,
      name: r.name,
      floor: r.floor,
      rack: r.rack,
      inStockDays: r.inStockDays,
      checkedOutCount: r.checkedOutCount,
      routedCount: r.routedCount,
      currentStock: r.currentStock,
    })),
    skus: (report?.rows || []).map(({ item: _omitItem, ...rest }) => rest),
  };
}
