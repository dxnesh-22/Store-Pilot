import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NAV_COLS,
  NAV_ROWS,
  NAV_CELL_COUNT,
  MAX_SHELF_OVERFILL,
  RACK_DEFS,
  RACK_CENTER_COORDS,
  RACK_SIGN_META,
  cellX,
  cellZ,
  worldToCell,
  getDefaultStockForMeta,
  computeCartReturnPlan,
  buildNavWalkableMask,
  getFloorZoneDefs,
  resolveZoneForCell,
  getSampleCoordsForItem,
  getAisleTrafficAt,
} from '../assets/js/store-catalog-meta.js';

import {
  SKU_TELEMETRY_V1_KEY,
  SKU_TELEMETRY_V2_KEY,
  TELEMETRY_EVENTS_KEY,
  HEATMAP_V1_KEY,
  HEATMAP_V2_KEY,
  HEATMAP_DAILY_KEY,
  RESTOCK_ALERTS_V1_KEY,
  RESTOCK_ALERTS_V2_KEY,
  VALID_TELEMETRY_EVENT_TYPES,
  ALERTS_HISTORY_CAP,
  EVENTS_MAX_COUNT,
  toLocalDateKey,
  shiftDateKey,
  getIsoWeekKey,
  getIsoWeekDateKeys,
  toLocalMonthKey,
  normalizeDailySkuEntry,
  encodeSparseDailySkuEntry,
  createEmptyTelemetryV2Store,
  serializeTelemetryV2Store,
  pruneAndArchiveTelemetryStore,
  migrateTelemetryV1ToV2,
  readTelemetryV2Store,
  projectTelemetryV1FromV2,
  readTelemetryEvents,
  commitTelemetryBatch,
  createExposureAccumulator,
  recordExposureTick,
  applyWallClockHeatmapDecay,
  readHeatmapV2Store,
  writeHeatmapV2Store,
  readHeatmapDailyStore,
  updateHeatmapDailyStore,
  queryHistoricalHeatmapGrid,
  readRestockAlertsV2,
  syncAlertForStock,
  reconcileAllAlerts,
  classifyPeriodRow,
  classifyPeriodRows,
  buildPeriodReport,
  escapeCsvCell,
  buildDailyCsv,
  buildWeeklyCsv,
  buildMonthlyCsv,
  buildReportJson,
} from '../assets/js/telemetry-store.js';

// ---------------------------------------------------------------------------
// Test Helpers & Mock Storage
// ---------------------------------------------------------------------------

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  let onGet = null;
  return {
    getItem(k) {
      if (typeof onGet === 'function') {
        onGet(k, map);
      }
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    },
    setOnGetHook(fn) {
      onGet = fn;
    },
    rawMap: map,
  };
}

function makeSkuItem({
  key = 'Floor1_RackA_front_S3_P1',
  name = 'Organic Apples',
  category = 'Fresh Produce',
  floor = 1,
  rack = 'Rack A',
  rackPrefix = 'Floor1_RackA',
  side = 'Front',
  shelf = 3,
  slot = 1,
  price = 100,
  worldX = -2.55,
  worldY = 0.43,
  worldZ = -0.8,
} = {}) {
  return { key, name, category, floor, rack, rackPrefix, side, shelf, slot, price, worldX, worldY, worldZ };
}

function localTimestamp(y, month1Based, day, hour = 12, min = 0, sec = 0, ms = 0) {
  return new Date(y, month1Based - 1, day, hour, min, sec, ms).getTime();
}

// ---------------------------------------------------------------------------
// 1. R1 Unified Shopper Parity
// ---------------------------------------------------------------------------

test('R1 Unified Shopper Parity: no NPC-vs-Human separation in schemas, grids, or CSV headers', () => {
  assert.ok(!VALID_TELEMETRY_EVENT_TYPES.includes('NPC_PICK'));
  assert.ok(!VALID_TELEMETRY_EVENT_TYPES.includes('NPC_CHECKOUT'));
  assert.deepEqual(VALID_TELEMETRY_EVENT_TYPES, [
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

  const normalized = normalizeDailySkuEntry({
    r: 2, rp: 1, dp: 3, cr: 1, lr: 1, co: 4,
    np: 99, nco: 99, npcPicked: 99, npcCheckedOut: 99,
  });
  assert.equal('npcPicked' in normalized, false);
  assert.equal('npcCheckedOut' in normalized, false);
  assert.equal('np' in normalized, false);
  assert.equal('nco' in normalized, false);

  const hm = readHeatmapV2Store(createMockStorage(), localTimestamp(2026, 12, 14));
  assert.ok(Array.isArray(hm.floors['1']));
  assert.ok(Array.isArray(hm.instantFloors['1']));
  assert.equal('npcFloors' in hm, false);
  assert.equal('activeShopperCount' in hm, true);

  const catalog = [makeSkuItem()];
  const v2 = createEmptyTelemetryV2Store(localTimestamp(2026, 12, 14));
  for (const builder of [buildDailyCsv, buildWeeklyCsv, buildMonthlyCsv]) {
    const periodType = builder === buildDailyCsv ? 'daily' : (builder === buildWeeklyCsv ? 'weekly' : 'monthly');
    const report = buildPeriodReport(v2, catalog, null, { periodType, nowMs: localTimestamp(2026, 12, 14) });
    const headerLine = builder(report).split(/\r?\n/)[0];
    assert.ok(!headerLine.includes('npc_picked'));
    assert.ok(!headerLine.includes('npc_checked_out'));
    assert.ok(!headerLine.includes('human_drain'));
  }
});

// ---------------------------------------------------------------------------
// 2. Canonical Rack Metadata & Spatial Geometry
// ---------------------------------------------------------------------------

test('Canonical Rack Metadata: RACK_DEFS (8 racks), RACK_CENTER_COORDS, and RACK_SIGN_META parity', () => {
  assert.equal(RACK_DEFS.length, 8);
  assert.equal(RACK_CENTER_COORDS.length, 8);

  for (const def of RACK_DEFS) {
    const coord = RACK_CENTER_COORDS.find((c) => c.rackPrefix === def.rackPrefix);
    assert.ok(coord, `Missing RACK_CENTER_COORDS for ${def.rackPrefix}`);
    assert.equal(coord.floor, def.floor);
    assert.equal(coord.rack, def.rack);
    assert.equal(coord.x, def.rackCenterX);
    assert.equal(coord.category, def.category);

    const signKey = def.rackPrefix.toLowerCase();
    const sign = RACK_SIGN_META[signKey];
    assert.ok(Array.isArray(sign) && sign.length === 2, `Missing RACK_SIGN_META for ${signKey}`);
    assert.equal(sign[0], def.category.toUpperCase());
    assert.equal(sign[1], `Floor ${def.floor} • ${def.rack}`);
  }
});

test('Spatial Geometry: 7-zone getFloorZoneDefs has 0 overlaps and 100% coverage of walkable cells on Floors 1 & 2', () => {
  const masks = buildNavWalkableMask();
  assert.equal(masks[1].length, NAV_CELL_COUNT);
  assert.equal(masks[2].length, NAV_CELL_COUNT);

  for (const floor of [1, 2]) {
    const zones = getFloorZoneDefs(floor);
    assert.equal(zones.length, 7);

    const mask = masks[floor];
    let walkableTotal = 0;
    let coveredWalkable = 0;

    for (let r = 0; r < NAV_ROWS; r++) {
      const wz = cellZ(r);
      for (let c = 0; c < NAV_COLS; c++) {
        const wx = cellX(c);
        const matchingZones = zones.filter((z) => wx >= z.minX && wx <= z.maxX && wz >= z.minZ && wz <= z.maxZ);
        assert.ok(
          matchingZones.length <= 1,
          `Floor ${floor} cell (${c},${r}) [${wx.toFixed(2)}, ${wz.toFixed(2)}] matched multiple zones: ${matchingZones.map((z) => z.id).join(', ')}`
        );

        const idx = r * NAV_COLS + c;
        if (mask[idx] === 1) {
          walkableTotal += 1;
          const resolved = resolveZoneForCell(floor, wx, wz);
          assert.ok(resolved, `Walkable cell (${c},${r}) [${wx.toFixed(2)}, ${wz.toFixed(2)}] on Floor ${floor} fell into a zone gap`);
          coveredWalkable += 1;
        }
      }
    }

    assert.ok(walkableTotal > 400, `Expected substantial walkable cells on Floor ${floor}`);
    assert.equal(coveredWalkable, walkableTotal, `Expected 100% walkable cell coverage on Floor ${floor}`);
  }
});

test('Side-aware getAisleTrafficAt: Front vs Back isolation on Rack B and Rack A Front N/S approaches', () => {
  const grid = new Array(NAV_CELL_COUNT).fill(0);

  // Paint Rack B Back aisle (x = -0.85 + 0.55 = -0.30, z = 0.0) ONLY
  const backCoords = getSampleCoordsForItem({ rack: 'Rack B', side: 'Back', worldZ: 0.0 });
  assert.equal(backCoords.mode, 'aisle_back_strip');
  assert.ok(Math.abs(backCoords.sampleX - (-0.30)) < 1e-6);
  const backCenterCell = worldToCell(backCoords.sampleX, backCoords.sampleZ);
  for (const dr of [-1, 0, 1]) {
    grid[(backCenterCell.r + dr) * NAV_COLS + backCenterCell.c] = 3.0;
  }

  const rackBBackTraffic = getAisleTrafficAt(1, { rack: 'Rack B', side: 'Back', worldZ: 0.0 }, grid);
  const rackBFrontTraffic = getAisleTrafficAt(1, { rack: 'Rack B', side: 'Front', worldZ: 0.0 }, grid);
  assert.equal(rackBBackTraffic, 3.0);
  assert.equal(rackBFrontTraffic, 0, 'Traffic on Rack B Back must not bleed to Rack B Front');

  // Rack A Front: north (z < 0) -> (-2.55, -1.81) and south (z >= 0) -> (-2.55, 1.81), away from stairwell
  const rackAFNorth = getSampleCoordsForItem({ rack: 'Rack A', side: 'Front', worldZ: -0.9 });
  const rackAFSouth = getSampleCoordsForItem({ rack: 'Rack A', side: 'Front', worldZ: 0.9 });
  assert.equal(rackAFNorth.mode, 'rack_a_front_approach');
  assert.equal(rackAFSouth.mode, 'rack_a_front_approach');
  assert.deepEqual([rackAFNorth.sampleX, rackAFNorth.sampleZ], [-2.55, -1.81]);
  assert.deepEqual([rackAFSouth.sampleX, rackAFSouth.sampleZ], [-2.55, 1.81]);

  const northGrid = new Array(NAV_CELL_COUNT).fill(0);
  const nCell = worldToCell(-2.55, -1.81);
  for (const dc of [-1, 0, 1]) {
    northGrid[nCell.r * NAV_COLS + (nCell.c + dc)] = 2.4;
  }
  // Put noise inside the stairwell to ensure Rack A Front does not sample stairwell
  const stairCell = worldToCell(-3.10, -0.9);
  northGrid[stairCell.r * NAV_COLS + stairCell.c] = 99;

  assert.ok(Math.abs(getAisleTrafficAt(1, { rack: 'Rack A', side: 'Front', worldZ: -0.9 }, northGrid) - 2.4) < 1e-6);
  assert.equal(getAisleTrafficAt(1, { rack: 'Rack A', side: 'Front', worldZ: 0.9 }, northGrid), 0);
});

test('computeCartReturnPlan: enforces Front cap=6, Back cap=4, MAX_SHELF_OVERFILL=12, and backroomOverflow', () => {
  assert.equal(MAX_SHELF_OVERFILL, 12);
  const frontMeta = makeSkuItem({ side: 'Front', key: 'Floor1_RackA_front_S1_P1' });
  const backMeta = makeSkuItem({ side: 'Back', key: 'Floor1_RackA_back_S1_P1' });
  assert.equal(getDefaultStockForMeta(frontMeta), 6);
  assert.equal(getDefaultStockForMeta(backMeta), 4);

  // Normal Front return within cap=6
  const p1 = computeCartReturnPlan(frontMeta, 4, 2);
  assert.deepEqual(p1, {
    defaultCap: 6,
    effectiveCap: 6,
    maxAllowedAfterReturn: 6,
    nextShelfStock: 6,
    restoredToShelf: 2,
    backroomOverflow: 0,
  });

  // Back item with shelf=2, returning 5 -> clamps at Back cap=4, 2 restored, 3 backroomOverflow
  const p2 = computeCartReturnPlan(backMeta, 2, 5);
  assert.equal(p2.defaultCap, 4);
  assert.equal(p2.nextShelfStock, 4);
  assert.equal(p2.restoredToShelf, 2);
  assert.equal(p2.backroomOverflow, 3);

  // Admin restocked shelf above defaultCap (e.g., 10 <= MAX_SHELF_OVERFILL=12), returning 4 -> preserves 10 without adding more
  const p3 = computeCartReturnPlan(frontMeta, 10, 4);
  assert.equal(p3.effectiveCap, 10);
  assert.equal(p3.nextShelfStock, 10);
  assert.equal(p3.restoredToShelf, 0);
  assert.equal(p3.backroomOverflow, 4);

  // Admin overfilled shelf beyond 12 (e.g., 15) -> effectiveCap=12, never reduces shelf (15), full qty to backroomOverflow
  const p4 = computeCartReturnPlan(frontMeta, 15, 3);
  assert.equal(p4.effectiveCap, 12);
  assert.equal(p4.nextShelfStock, 15);
  assert.equal(p4.restoredToShelf, 0);
  assert.equal(p4.backroomOverflow, 3);
});

// ---------------------------------------------------------------------------
// 3. Bucketed Telemetry, v1->v2 Migration, CAS & Heartbeat
// ---------------------------------------------------------------------------

test('migrateTelemetryV1ToV2: idempotent, preserves legacyBaseline, routes by lastEventAt, keeps v1 intact', () => {
  const nowMs = localTimestamp(2026, 12, 14, 15, 0, 0);
  const todayKey = toLocalDateKey(nowMs);
  const yesterdayKey = shiftDateKey(todayKey, -1);
  const todayTs = localTimestamp(2026, 12, 14, 9, 30, 0);
  const olderTs = localTimestamp(2026, 12, 13, 18, 0, 0);

  const v1Payload = {
    version: 1,
    updatedAt: todayTs,
    skus: {
      SKU_TODAY: { routedCount: 5, pickedCount: 3, checkedOutCount: 2, stockoutHits: 1, revenue: 200, lastEventAt: todayTs },
      SKU_OLD: { routedCount: 2, pickedCount: 4, checkedOutCount: 4, stockoutHits: 0, revenue: 400, lastEventAt: olderTs },
      SKU_ZERO_TS: { routedCount: 1, pickedCount: 1, checkedOutCount: 1, stockoutHits: 2, revenue: 50, lastEventAt: 0 },
    },
  };

  const storage = createMockStorage({ [SKU_TELEMETRY_V1_KEY]: JSON.stringify(v1Payload) });
  const migrated = migrateTelemetryV1ToV2(storage, { nowMs });

  assert.equal(migrated.version, 2);
  assert.equal(migrated.migratedFromV1At, nowMs);
  assert.ok(storage.getItem(SKU_TELEMETRY_V1_KEY), 'v1 key must never be deleted');
  assert.deepEqual(migrated.legacyBaseline.skus.SKU_TODAY, v1Payload.skus.SKU_TODAY);
  assert.deepEqual(migrated.legacyBaseline.skus.SKU_OLD, v1Payload.skus.SKU_OLD);

  // Routing check
  assert.equal(migrated.daily[todayKey].skus.SKU_TODAY.directPickedCount, 3);
  assert.equal(migrated.daily[todayKey].skus.SKU_TODAY.stockoutHitsRaw, 1);
  assert.equal(migrated.daily[todayKey].skus.SKU_TODAY.stockoutHitsDeduped, 1);
  assert.equal(migrated.daily[yesterdayKey].skus.SKU_OLD.directPickedCount, 4);
  assert.equal(migrated.daily[yesterdayKey].skus.SKU_ZERO_TS.checkedOutCount, 1);

  // Idempotency: re-running migrateTelemetryV1ToV2 does not double-count or overwrite v2
  const second = migrateTelemetryV1ToV2(storage, { nowMs: nowMs + 5000 });
  assert.equal(second.rev, migrated.rev);
  assert.equal(second.daily[todayKey].skus.SKU_TODAY.directPickedCount, 3);

  // Backward-compatible projection
  const projected = projectTelemetryV1FromV2(second);
  assert.equal(projected.skus.SKU_TODAY.pickedCount, 3);
  assert.equal(projected.skus.SKU_OLD.revenue, 400);
});

test('commitTelemetryBatch: CAS rev retry under concurrent write, sparse encoding, and 500-event / 72h TTL ring buffer', () => {
  const nowMs = localTimestamp(2026, 12, 14, 14, 0, 0);
  const storage = createMockStorage();

  // Seed initial v2 rev=1
  const seed = commitTelemetryBatch(
    [{ type: 'PICK_DIRECT', key: 'SKU_CONCURRENT', qty: 1 }],
    { storage, nowMs }
  );
  assert.equal(seed.committed, true);
  assert.equal(seed.rev, 1);

  // Simulate another tab writing rev=2 right when commitTelemetryBatch performs its pre-write CAS check
  let getCountForV2 = 0;
  let injectedConcurrent = false;
  storage.setOnGetHook((k, map) => {
    if (k === SKU_TELEMETRY_V2_KEY) {
      getCountForV2 += 1;
      if (!injectedConcurrent && getCountForV2 === 2) {
        injectedConcurrent = true;
        const cur = JSON.parse(map.get(SKU_TELEMETRY_V2_KEY));
        cur.rev = 2;
        cur.daily[toLocalDateKey(nowMs)].skus.SKU_OTHER = { dp: 5, org: 'live', ts: nowMs };
        map.set(SKU_TELEMETRY_V2_KEY, JSON.stringify(cur));
      }
    }
  });

  let callbackCount = 0;
  const casRes = commitTelemetryBatch(
    [{ type: 'CHECKOUT', key: 'SKU_CONCURRENT', qty: 2, revenue: 350 }],
    { storage, nowMs: nowMs + 1000, onCommitted: () => { callbackCount += 1; } }
  );
  storage.setOnGetHook(null);

  assert.equal(injectedConcurrent, true);
  assert.equal(casRes.committed, true);
  assert.equal(casRes.rev, 3, 'Should retry after rev=2 contention and commit rev=3');
  assert.equal(callbackCount, 1);

  const after = readTelemetryV2Store(storage, { nowMs });
  const dk = toLocalDateKey(nowMs);
  assert.equal(after.daily[dk].skus.SKU_OTHER.directPickedCount, 5, 'Concurrent tab write must be preserved');
  assert.equal(after.daily[dk].skus.SKU_CONCURRENT.directPickedCount, 1);
  assert.equal(after.daily[dk].skus.SKU_CONCURRENT.checkedOutCount, 2);
  assert.equal(after.daily[dk].skus.SKU_CONCURRENT.revenue, 350);

  // Sparse encoding check: disk JSON omits zero fields
  const rawDisk = JSON.parse(storage.getItem(SKU_TELEMETRY_V2_KEY));
  const diskSku = rawDisk.daily[dk].skus.SKU_CONCURRENT;
  assert.equal(diskSku.dp, 1);
  assert.equal(diskSku.co, 2);
  assert.equal(diskSku.rev, 350);
  assert.equal('r' in diskSku, false);
  assert.equal('rp' in diskSku, false);
  assert.equal('som' in diskSku, false);

  // Ring buffer: seed an expired event (>72h) and push 510 events -> capped at 500 & expired dropped
  const oldEvtStore = {
    version: 1,
    maxEvents: EVENTS_MAX_COUNT,
    seq: 1,
    events: [{ id: 'evt_1', ts: nowMs - 73 * 3600_000, dateKey: '2026-12-10', type: 'PICK_DIRECT', key: 'OLD', qty: 1 }],
  };
  storage.setItem(TELEMETRY_EVENTS_KEY, JSON.stringify(oldEvtStore));

  const batch510 = Array.from({ length: 510 }, (_, idx) => ({
    type: 'PICK_DIRECT',
    key: `SKU_${idx}`,
    qty: 1,
    ts: nowMs + 2000 + idx,
  }));
  commitTelemetryBatch(batch510, { storage, nowMs: nowMs + 3000 });
  const evtStore = readTelemetryEvents(storage, nowMs + 3000);
  assert.equal(evtStore.events.length, EVENTS_MAX_COUNT);
  assert.ok(!evtStore.events.some((e) => e.key === 'OLD'), 'Expired >72h event must be evicted');
  assert.equal(evtStore.events[0].key, 'SKU_10');
  assert.equal(evtStore.events[evtStore.events.length - 1].key, 'SKU_509');
});

test('recordExposureTick: dt <= 60_000 clamp, local-midnight split, som on stock===0, and once-per-day iso', () => {
  const storage = createMockStorage();
  const acc = createExposureAccumulator();
  const catalog = [
    makeSkuItem({ key: 'SKU_OOS' }),
    makeSkuItem({ key: 'SKU_IN' }),
  ];
  const stockMap = new Map([['SKU_OOS', 0], ['SKU_IN', 5]]);

  // Idle gap > 60_000 ms must be skipped
  const idleRes = recordExposureTick(65_000, localTimestamp(2026, 12, 14, 12, 0, 0), stockMap, catalog, {
    storage,
    accumulator: acc,
  });
  assert.equal(idleRes.accrued, false);

  // Tick crossing local midnight: 2026-12-14 23:59:55 -> 2026-12-15 00:00:05 (10_000 ms -> 5_000 + 5_000)
  const crossEndMs = localTimestamp(2026, 12, 15, 0, 0, 5, 0);
  const res1 = recordExposureTick(10_000, crossEndMs, stockMap, catalog, {
    storage,
    accumulator: acc,
  });
  assert.equal(res1.accrued, true);
  assert.equal(res1.flushed, true);
  assert.equal(res1.slices.length, 2);

  const day14 = '2026-12-14';
  const day15 = '2026-12-15';
  const store1 = readTelemetryV2Store(storage, { nowMs: crossEndMs });
  assert.equal(store1.daily[day14].observedActiveMs, 5000);
  assert.equal(store1.daily[day15].observedActiveMs, 5000);
  assert.equal(store1.daily[day14].skus.SKU_OOS.stockoutMs, 5000);
  assert.equal(store1.daily[day15].skus.SKU_OOS.stockoutMs, 5000);
  assert.equal(store1.daily[day14].skus.SKU_IN.inStockObserved, 1);
  assert.equal(store1.daily[day15].skus.SKU_IN.inStockObserved, 1);
  assert.equal(store1.daily[day14].skus.SKU_OOS.inStockObserved, 0);

  // Subsequent tick on day15 should not re-add SKU_IN to isoKeys (in-memory deduplication)
  const res2 = recordExposureTick(2000, crossEndMs + 2000, stockMap, catalog, {
    storage,
    accumulator: acc,
    flush: false,
  });
  assert.equal(res2.accrued, true);
  assert.equal(acc.byDate.get(day15).isoKeys.size, 0, 'iso should only be marked once per SKU per day');
  assert.equal(acc.byDate.get(day15).somBySku.get('SKU_OOS'), 2000);
});

test('pruneAndArchiveTelemetryStore: 35-day rolling retention + 12-month monthlyArchive preserving isd', () => {
  const nowMs = localTimestamp(2026, 12, 14, 12, 0, 0);
  const store = createEmptyTelemetryV2Store(nowMs);

  // Day 40 days ago -> should be archived into monthlyArchive (2026-11)
  const oldKey = shiftDateKey('2026-12-14', -40); // 2026-11-04
  const oldMonth = oldKey.slice(0, 7);
  // Day 10 days ago -> should stay in daily
  const recentKey = shiftDateKey('2026-12-14', -10); // 2026-12-04

  store.daily[oldKey] = {
    dateKey: oldKey,
    updatedAt: nowMs,
    observedActiveMs: 3600_000,
    skus: {
      SKU_A: normalizeDailySkuEntry({ co: 5, rev: 500, iso: 1 }),
      SKU_B: normalizeDailySkuEntry({ som: 3500_000, iso: 0 }), // 97% OOS, not in-stock day
    },
    meta: { checkouts: 1, tripsCompleted: 1 },
  };
  store.daily[recentKey] = {
    dateKey: recentKey,
    updatedAt: nowMs,
    observedActiveMs: 1800_000,
    skus: {
      SKU_A: normalizeDailySkuEntry({ co: 2, rev: 200, iso: 1 }),
    },
    meta: { checkouts: 1, tripsCompleted: 1 },
  };

  // Also add 13 old archive months to test 12-month cap
  for (let m = 1; m <= 13; m++) {
    const mk = `2025-${String(m).padStart(2, '0')}`;
    if (m <= 12) {
      store.monthlyArchive[mk] = {
        monthKey: mk,
        observedActiveMs: 1000,
        observedDays: 1,
        skus: { SKU_A: { co: 1, isd: 1 } },
      };
    }
  }

  pruneAndArchiveTelemetryStore(store, nowMs);

  assert.equal(store.daily[oldKey], undefined, 'Day older than 35d must be pruned from daily');
  assert.ok(store.daily[recentKey], 'Recent day within 35d must remain in daily');
  assert.ok(store.monthlyArchive[oldMonth], 'Pruned day must roll into monthlyArchive');
  assert.equal(store.monthlyArchive[oldMonth].observedDays, 1);
  assert.equal(store.monthlyArchive[oldMonth].skus.SKU_A.checkedOutCount, 5);
  assert.equal(store.monthlyArchive[oldMonth].skus.SKU_A.inStockDays, 1);
  assert.equal(store.monthlyArchive[oldMonth].skus.SKU_B.inStockDays, 0);
  assert.equal(Object.keys(store.monthlyArchive).length, 12, 'Archive capped at 12 most recent months');
  assert.equal(store.monthlyArchive['2025-01'], undefined, 'Oldest archive month evicted');
});

// ---------------------------------------------------------------------------
// 4. Heatmap Wall-Clock Decay & Daily Rollups
// ---------------------------------------------------------------------------

test('Heatmap: applyWallClockHeatmapDecay 2*halfLifeMs -> 25% ± 1%, stale read zeros instant & migrates v1->v2', () => {
  const prevGrid = new Array(NAV_CELL_COUNT).fill(0);
  prevGrid[100] = 4.0;
  const decayed = applyWallClockHeatmapDecay(prevGrid, null, 120_000, 60_000);
  assert.ok(Math.abs(decayed[100] - 1.0) <= 0.04, `Expected 25% of 4.0 (=1.0 ± 0.04), got ${decayed[100]}`);

  // Stale read (>= 10_000 ms) zeros instantFloors & activeShopperCount
  const storage = createMockStorage();
  const t0 = localTimestamp(2026, 12, 14, 10, 0, 0);
  const inst = new Array(NAV_CELL_COUNT).fill(0);
  inst[50] = 1.4;
  writeHeatmapV2Store(storage, {
    updatedAt: t0,
    activeShopperCount: 7,
    floors: { '1': prevGrid, '2': new Array(NAV_CELL_COUNT).fill(0) },
    instantFloors: { '1': inst, '2': new Array(NAV_CELL_COUNT).fill(0) },
  });

  const fresh = readHeatmapV2Store(storage, t0 + 2000);
  assert.equal(fresh.activeShopperCount, 7);
  assert.equal(fresh.instantFloors['1'][50], 1.4);

  const stale = readHeatmapV2Store(storage, t0 + 60_000);
  assert.equal(stale.activeShopperCount, 0);
  assert.equal(stale.instantFloors['1'][50], 0);
  assert.ok(Math.abs(stale.floors['1'][100] - 2.0) <= 0.02, '60s half-life decays 4.0 -> 2.0');

  // v1 -> v2 migration fallback
  const v1Storage = createMockStorage({
    [HEATMAP_V1_KEY]: JSON.stringify({
      updatedAt: t0,
      npcCount: 4,
      shopperFloor: 2,
      floors: { '1': prevGrid, '2': new Array(NAV_CELL_COUNT).fill(0) },
      instantFloors: { '1': inst, '2': new Array(NAV_CELL_COUNT).fill(0) },
    }),
  });
  const migratedHm = readHeatmapV2Store(v1Storage, t0 + 5000);
  assert.equal(migratedHm.version, 2);
  assert.equal(migratedHm.activeShopperCount, 5); // npcCount + 1
  assert.equal(migratedHm.shopperFloor, 2);
});

test('Heatmap Daily Rollups: sparse Int16 (x10) encoding & Mean Concurrent Shopper recovery', () => {
  const storage = createMockStorage();
  const dk = '2026-12-14';
  const inst1 = new Array(NAV_CELL_COUNT).fill(0);
  const inst2 = new Array(NAV_CELL_COUNT).fill(0);
  // Walkable cell in Floor 1 Aisle AB: c=11, r=15 -> idx = 15 * 39 + 11 = 596
  const cellIdx = 15 * NAV_COLS + 11;
  inst1[cellIdx] = 2.5;

  // Two 10s updates -> observedActiveSec = 20, personSeconds = 50 -> quantized Int16 = 500
  updateHeatmapDailyStore(storage, dk, 10, { '1': inst1, '2': inst2 });
  updateHeatmapDailyStore(storage, dk, 10, { '1': inst1, '2': inst2 });

  const dailyStore = readHeatmapDailyStore(storage);
  assert.equal(dailyStore.daily[dk].observedActiveSec, 20);
  assert.deepEqual(dailyStore.daily[dk].floorsSparse['1'], [[cellIdx, 500]]);

  const queried = queryHistoricalHeatmapGrid(storage, [dk]);
  assert.equal(queried.matchedDays, 1);
  assert.equal(queried.observedActiveSec, 20);
  assert.equal(queried.floors['1'][cellIdx], 2.5);
  assert.equal(queried.hasSparseData, true);
});

// ---------------------------------------------------------------------------
// 5. Alert SLA v2 (sp_restock_alerts_v2)
// ---------------------------------------------------------------------------

test('Alert SLA v2: lowStockAt vs stockoutAt, 90s/30s resolution SLA, alertsCreated, v1 migration, and 250-cap bulk restocks', () => {
  const storage = createMockStorage();
  const t0 = localTimestamp(2026, 12, 14, 11, 0, 0);
  const item = makeSkuItem({ key: 'SKU_SLA' });
  const dk = toLocalDateKey(t0);

  // t=0: stock drops to 2 (low_stock)
  const aLow = syncAlertForStock(storage, item.key, 2, { meta: item, nowMs: t0 });
  assert.equal(aLow.severity, 'low_stock');
  assert.equal(aLow.lowStockAt, t0);
  assert.equal(aLow.stockoutAt, null);

  // t=60s: stock drops to 0 (out_of_stock) -> must preserve lowStockAt=t0 and set stockoutAt=t0+60s, NOT increment alertsCreated again
  const aOos = syncAlertForStock(storage, item.key, 0, { meta: item, nowMs: t0 + 60_000 });
  assert.equal(aOos.severity, 'out_of_stock');
  assert.equal(aOos.lowStockAt, t0);
  assert.equal(aOos.stockoutAt, t0 + 60_000);

  // t=90s: restocked to 6 -> lowToResolveSeconds=90, stockoutResponseSeconds=30
  syncAlertForStock(storage, item.key, 6, { meta: item, nowMs: t0 + 90_000 });
  const storeAfter = readRestockAlertsV2(storage, { nowMs: t0 + 90_000 });
  assert.equal(storeAfter.alerts[item.key], undefined);
  assert.equal(storeAfter.resolvedHistory.length, 1);
  assert.equal(storeAfter.resolvedHistory[0].lowToResolveSeconds, 90);
  assert.equal(storeAfter.resolvedHistory[0].stockoutResponseSeconds, 30);
  assert.equal(storeAfter.resolvedHistory[0].wasOutOfStock, true);
  assert.equal(storeAfter.dailySla[dk].alertsCreated, 1);
  assert.equal(storeAfter.dailySla[dk].lowResolvedCount, 1);
  assert.equal(storeAfter.dailySla[dk].oosResolvedCount, 1);
  assert.equal(storeAfter.dailySla[dk].totalLowToResolveSec, 90);
  assert.equal(storeAfter.dailySla[dk].totalStockoutResponseSec, 30);
  assert.equal(storeAfter.dailySla[dk].slaWithin5mCount, 1);

  // v1 -> v2 backfill migration
  const v1AlertsStorage = createMockStorage({
    [RESTOCK_ALERTS_V1_KEY]: JSON.stringify({
      version: 1,
      alerts: {
        LEGACY_OOS: { key: 'LEGACY_OOS', stock: 0, createdAt: t0 },
        LEGACY_LOW: { key: 'LEGACY_LOW', stock: 1, createdAt: t0 },
      },
      resolvedHistory: [],
    }),
  });
  const migratedAlerts = readRestockAlertsV2(v1AlertsStorage, { nowMs: t0 + 1000 });
  assert.equal(migratedAlerts.alerts.LEGACY_OOS.lowStockAt, t0);
  assert.equal(migratedAlerts.alerts.LEGACY_OOS.stockoutAt, t0);
  assert.equal(migratedAlerts.alerts.LEGACY_LOW.lowStockAt, t0);
  assert.equal(migratedAlerts.alerts.LEGACY_LOW.stockoutAt, null);

  // Bulk 265 alerts -> reconcileAllAlerts logs resolvedHistory (capped at 250) and accurate dailySla for all 265
  const bulkStorage = createMockStorage();
  const bulkCatalog = Array.from({ length: 265 }, (_, i) => makeSkuItem({ key: `BULK_${i}` }));
  const lowStockMap = new Map(bulkCatalog.map((it) => [it.key, 0]));
  reconcileAllAlerts(bulkStorage, lowStockMap, t0, { catalog: bulkCatalog });

  const fullStockMap = new Map(bulkCatalog.map((it) => [it.key, 6]));
  const reconciled = reconcileAllAlerts(bulkStorage, fullStockMap, t0 + 120_000, { catalog: bulkCatalog });

  assert.equal(Object.keys(reconciled.alerts).length, 0);
  assert.equal(reconciled.resolvedHistory.length, ALERTS_HISTORY_CAP);
  assert.equal(reconciled.dailySla[dk].alertsCreated, 265);
  assert.equal(reconciled.dailySla[dk].oosResolvedCount, 265);
  assert.equal(reconciled.dailySla[dk].totalStockoutResponseSec, 265 * 120);
});

// ---------------------------------------------------------------------------
// 6. Reporting, Data Mode, Classifications & CSV/JSON Exports
// ---------------------------------------------------------------------------

test('Reporting Data Mode: live default (actual revenue, 0 synthetic) vs demo (no Floor-1 1.2 skew, un-clamped live, data_origin)', () => {
  const nowMs = localTimestamp(2026, 12, 14, 12, 0, 0);
  const dk = toLocalDateKey(nowMs);
  const skuF1 = makeSkuItem({ key: 'Floor1_RackA_front_S3_P1', floor: 1, price: 100 });
  const skuF2 = makeSkuItem({ key: 'Floor2_RackA_front_S3_P1', floor: 2, rackPrefix: 'Floor2_RackA', price: 100 });
  const catalog = [skuF1, skuF2];

  const storage = createMockStorage();
  // Commit CHECKOUT with discounted actual revenue 150 (not 2 * 100 = 200)
  commitTelemetryBatch(
    [{ type: 'CHECKOUT', key: skuF1.key, qty: 2, revenue: 150, ts: nowMs }],
    { storage, nowMs }
  );
  const v2 = readTelemetryV2Store(storage, { nowMs });

  // Live mode (default)
  const liveReport = buildPeriodReport(v2, catalog, null, { nowMs });
  assert.equal(liveReport.dataMode, 'live');
  const row1 = liveReport.rows.find((r) => r.key === skuF1.key);
  const row2 = liveReport.rows.find((r) => r.key === skuF2.key);
  assert.equal(row1.revenue, 150, 'Live mode must read actual telemetry revenue instead of qty*price');
  assert.equal(row1.dataOrigin, 'live');
  assert.equal(row2.checkedOutCount, 0);
  assert.equal(row2.revenue, 0);
  assert.equal(row2.dataOrigin, 'live');

  // Demo mode: blended vs synthetic_demo tagging & un-clamped live counters
  const demoReport = buildPeriodReport(v2, catalog, null, { nowMs, dataMode: 'demo' });
  const demoRow1 = demoReport.rows.find((r) => r.key === skuF1.key);
  const demoRow2 = demoReport.rows.find((r) => r.key === skuF2.key);
  assert.equal(demoRow1.dataOrigin, 'blended');
  assert.ok(demoRow1.checkedOutCount >= 2, 'Live counters must not be clamped downward in demo mode');
  assert.ok(['synthetic_demo', 'live'].includes(demoRow2.dataOrigin));

  // Verify no Floor-1 1.2 skew in demo baseline: identical key suffix behavior is only determined by FNV hash, not floor multiplier
  const demoReport2 = buildPeriodReport(createEmptyTelemetryV2Store(nowMs), [
    makeSkuItem({ key: 'SAME_KEY_TEST', floor: 1, price: 100 }),
  ], null, { periodType: 'daily', dateKey: dk, dataMode: 'demo', nowMs });
  const demoReport2Floor2 = buildPeriodReport(createEmptyTelemetryV2Store(nowMs), [
    makeSkuItem({ key: 'SAME_KEY_TEST', floor: 2, price: 100 }),
  ], null, { periodType: 'daily', dateKey: dk, dataMode: 'demo', nowMs });
  assert.equal(demoReport2.rows[0].checkedOutCount, demoReport2Floor2.rows[0].checkedOutCount);
});

test('Reporting Funnel & Lost Revenue: StoreRoutedDropOff% ignores direct picks; conversion-adjusted EstLostRevenue & NetLostRevenue', () => {
  const nowMs = localTimestamp(2026, 12, 14, 12, 0, 0);
  const storage = createMockStorage();
  const skuRouted = makeSkuItem({ key: 'SKU_ROUTED', category: 'Beverages', price: 100 });
  const skuDirect = makeSkuItem({ key: 'SKU_DIRECT', category: 'Beverages', price: 50 });
  const catalog = [skuRouted, skuDirect];

  // Category Beverages: 10 picks total, 8 checkouts -> c_cat = 0.80
  // skuRouted: routed=4, routedPicked=2 -> 50% routed drop-off
  // skuDirect: routed=0, directPicked=8 (must NOT pollute StoreRoutedDropOff%)
  // skuRouted: stockoutDeduped=3, substituted=1 -> EstLost=3*0.8*100=240, NetLost=(3-1)*0.8*100=160
  commitTelemetryBatch([
    { type: 'ROUTE_ADD', key: skuRouted.key, qty: 4 },
    { type: 'PICK_ROUTED', key: skuRouted.key, qty: 2 },
    { type: 'PICK_DIRECT', key: skuDirect.key, qty: 8 },
    { type: 'CHECKOUT', key: skuDirect.key, qty: 8, revenue: 400 },
    { type: 'STOCKOUT_HIT_DEDUPED', key: skuRouted.key, qty: 3 },
    { type: 'SUBSTITUTE_PICK', key: skuRouted.key, qty: 1 },
  ], { storage, nowMs });

  const v2 = readTelemetryV2Store(storage, { nowMs });
  const report = buildPeriodReport(v2, catalog, null, { nowMs });
  const rRouted = report.rows.find((r) => r.key === skuRouted.key);
  const rDirect = report.rows.find((r) => r.key === skuDirect.key);

  assert.equal(rRouted.routedDropOffPct, 50);
  assert.equal(rDirect.routedDropOffPct, null);
  assert.equal(report.executiveSummary.storeRoutedDropOffPct, 50, 'Direct picks must not pollute StoreRoutedDropOff%');
  assert.equal(rRouted.conversionRateCat, 0.8);
  assert.equal(rRouted.estLostRevenue, 240);
  assert.equal(rRouted.netLostRevenue, 160);
});

test('Reporting Cadences: Disjoint Daily/Weekly/Monthly windows, WoW%, WeekendLift, ShelfTierIndex, MoM%, RecoveryOpportunity, ABC & dead_stock_flag', () => {
  // 2026-12-14 is Monday; prior ISO week 2026-W50 is 2026-12-07..2026-12-13 (Sat 12-12, Sun 12-13)
  const mon14 = localTimestamp(2026, 12, 14, 12, 0, 0);
  const storage = createMockStorage();

  const skuA = makeSkuItem({ key: 'SKU_A', shelf: 3, side: 'Front', price: 200 }); // cap=6
  const skuB = makeSkuItem({ key: 'SKU_B', shelf: 1, side: 'Back', price: 200 }); // cap=4
  const skuC = makeSkuItem({ key: 'SKU_C', shelf: 2, side: 'Front', price: 100 }); // cap=6
  const skuDead = makeSkuItem({ key: 'SKU_DEAD', shelf: 6, side: 'Front', price: 50 }); // cap=6
  const catalog = [skuA, skuB, skuC, skuDead];

  // Week 2026-W50 (Dec 7..13) events:
  // Weekday (Mon Dec 7): 2 skuA (400) + 3 skuC (300) = 5 weekday checkouts (wkdyRate = 5/5 = 1.0 >= 0.5)
  // Weekend (Sat Dec 12): 10 skuA (2000) + 4 skuB (800) = 14 weekend checkouts (wkndRate = 14/2 = 7.0 -> WeekendLift = 7.0)
  const w50Mon = localTimestamp(2026, 12, 7, 12, 0, 0);
  const w50Sat = localTimestamp(2026, 12, 12, 12, 0, 0);
  // Week 2026-W51 (Dec 14) events: 6 skuA (1200) + 1 skuC (100)
  commitTelemetryBatch([
    { type: 'PICK_DIRECT', key: skuA.key, qty: 2, ts: w50Mon },
    { type: 'CHECKOUT', key: skuA.key, qty: 2, revenue: 400, ts: w50Mon },
    { type: 'PICK_DIRECT', key: skuC.key, qty: 3, ts: w50Mon },
    { type: 'CHECKOUT', key: skuC.key, qty: 3, revenue: 300, ts: w50Mon },
    { type: 'PICK_DIRECT', key: skuA.key, qty: 10, ts: w50Sat },
    { type: 'CHECKOUT', key: skuA.key, qty: 10, revenue: 2000, ts: w50Sat },
    { type: 'PICK_DIRECT', key: skuB.key, qty: 4, ts: w50Sat },
    { type: 'CHECKOUT', key: skuB.key, qty: 4, revenue: 800, ts: w50Sat },
    // Current week W51 on Dec 14
    { type: 'PICK_DIRECT', key: skuA.key, qty: 6, ts: mon14 },
    { type: 'CHECKOUT', key: skuA.key, qty: 6, revenue: 1200, ts: mon14 },
    { type: 'PICK_DIRECT', key: skuC.key, qty: 1, ts: mon14 },
    { type: 'CHECKOUT', key: skuC.key, qty: 1, revenue: 100, ts: mon14 },
  ], { storage, nowMs: mon14 });

  // Prior month 2026-11 archive + 22 in-stock days in 2026-12 for Monthly checks
  const v2 = readTelemetryV2Store(storage, { nowMs: mon14 });
  v2.monthlyArchive['2026-11'] = {
    monthKey: '2026-11',
    observedActiveMs: 10 * 3600_000,
    observedDays: 2,
    skus: {
      [skuA.key]: normalizeDailySkuEntry({ co: 3, rev: 600, isd: 2 }),
    },
  };
  // Populate 22 December days with skuDead observed in stock (iso=1) and skuA in stock for 10 days (Dec 1..9 + Dec 12)
  for (let d = 1; d <= 22; d++) {
    const dk = `2026-12-${String(d).padStart(2, '0')}`;
    if (!v2.daily[dk]) {
      v2.daily[dk] = { dateKey: dk, updatedAt: mon14, observedActiveMs: 8 * 3600_000, skus: {}, meta: { checkouts: 0, tripsCompleted: 0 } };
    } else {
      v2.daily[dk].observedActiveMs = 8 * 3600_000;
    }
    v2.daily[dk].skus[skuDead.key] = normalizeDailySkuEntry({ iso: 1 });
    if (d <= 9) {
      v2.daily[dk].skus[skuA.key] = v2.daily[dk].skus[skuA.key] || normalizeDailySkuEntry({ iso: 1 });
      v2.daily[dk].skus[skuA.key].inStockObserved = 1;
    }
  }
  // Add 16h of stockoutMs for skuA on Dec 14 (Dec 14 has iso=0 and som=16h >= 0.9*8h, so Dec 14 is NOT an in-stock day)
  v2.daily['2026-12-14'].skus[skuA.key].stockoutMs = 16 * 3600_000;

  // Daily check (Dec 14 only: 6 skuA + 1 skuC = 7 checkouts)
  const dailyRep = buildPeriodReport(v2, catalog, null, { periodType: 'daily', dateKey: '2026-12-14', nowMs: mon14 });
  assert.equal(dailyRep.executiveSummary.totalCheckedOut, 7);

  // ISO Weekly check for 2026-W50 (Dec 7..13)
  const weekW50 = buildPeriodReport(v2, catalog, null, {
    periodType: 'weekly',
    weekMode: 'iso_week',
    weekKey: '2026-W50',
    nowMs: mon14,
  });
  assert.deepEqual(weekW50.dateKeys, getIsoWeekDateKeys('2026-W50'));
  assert.equal(weekW50.executiveSummary.totalCheckedOut, 19); // 12 skuA + 4 skuB + 3 skuC
  assert.equal(weekW50.executiveSummary.weekdayCheckedOut, 5);
  assert.equal(weekW50.executiveSummary.weekendCheckedOut, 14);
  assert.equal(weekW50.executiveSummary.weekendLift, 7); // (14/2) / (5/5) = 7.0

  const rSkuB = weekW50.rows.find((r) => r.key === skuB.key);
  assert.equal(rSkuB.normalizedTurnover, 1.0, 'Back skuB 4 / cap 4 = 1.0');
  const shelf3 = weekW50.shelfTierBreakdown.find((s) => s.shelf === 3);
  assert.ok(shelf3.shelfTierIndex > 1.0, 'Shelf 3 had 12 of 19 checkouts across 4 SKUs -> index > 1');

  // ISO Weekly 2026-W51 vs W50 WoW %: skuA had 6 vs 12 -> -50%
  const weekW51 = buildPeriodReport(v2, catalog, null, {
    periodType: 'weekly',
    weekMode: 'iso_week',
    weekKey: '2026-W51',
    nowMs: mon14,
  });
  const rSkuAW51 = weekW51.rows.find((r) => r.key === skuA.key);
  assert.equal(rSkuAW51.wowCheckedOutPct, -50);

  // Monthly 2026-12 vs 2026-11
  const monthDec = buildPeriodReport(v2, catalog, null, {
    periodType: 'monthly',
    monthMode: 'calendar_month',
    monthKey: '2026-12',
    nowMs: mon14,
  });
  const rSkuADec = monthDec.rows.find((r) => r.key === skuA.key);
  const rSkuBDec = monthDec.rows.find((r) => r.key === skuB.key);
  const rSkuCDec = monthDec.rows.find((r) => r.key === skuC.key);
  const rDeadDec = monthDec.rows.find((r) => r.key === skuDead.key);

  // Revenue Dec skuA = 3600 vs Nov skuA = 600 -> MoM = +500%
  assert.equal(rSkuADec.momRevenuePct, 500);
  // inStockDays = 10, checkedOut = 18 -> dailyVelocityInStock = 1.80
  assert.equal(rSkuADec.inStockDays, 10);
  assert.equal(rSkuADec.dailyVelocityInStock, 1.8);
  // H_bar = 8h, stockoutHours = 16h -> durationImpliedUnits = 1.8 * (16/8) = 3.6 -> 3.6 * 200 = 720
  assert.equal(rSkuADec.recoveryOpportunity, 720);
  // Total rev = 3600 + 800 + 400 = 4800 -> skuA=75% (A), skuB=91.67% (B), skuC=100% (C), skuDead=0 (C)
  assert.equal(rSkuADec.abcTier, 'A');
  assert.equal(rSkuBDec.abcTier, 'B');
  assert.equal(rSkuCDec.abcTier, 'C');
  assert.equal(rDeadDec.abcTier, 'C');
  assert.equal(rDeadDec.deadStockFlag, true);
  assert.equal(monthDec.deadStockCandidates.length, 1);
  assert.equal(getIsoWeekKey('2026-12-14'), '2026-W51');
  assert.equal(toLocalMonthKey('2026-12-14'), '2026-12');
});

test('Historical Classification: strict priority order 1..7, zero-demand Set 0, Back cap=4 slow_moving, and top-25 best_selling', () => {
  // 1. inactive beats slow_moving
  assert.equal(
    classifyPeriodRow({
      routedCount: 0, routedPickedCount: 0, directPickedCount: 0, checkedOutCount: 0,
      stockoutHitsDeduped: 0, stockoutMs: 0, currentStock: 6, defaultCap: 6,
    }, 'daily'),
    'inactive'
  );

  // Zero-demand Set 0 (currentStock=0, routed=0, direct=0, stockoutDeduped=1, stockoutMs=0) is NOT stockout_starved
  assert.notEqual(
    classifyPeriodRow({
      routedCount: 0, routedPickedCount: 0, directPickedCount: 0, checkedOutCount: 0,
      stockoutHitsDeduped: 1, stockoutMs: 0, currentStock: 0, defaultCap: 6,
    }, 'daily', true),
    'stockout_starved'
  );

  // 2. stockout_starved beats findability_friction & cart_abandoned
  assert.equal(
    classifyPeriodRow({
      routedCount: 5, routedPickedCount: 2, directPickedCount: 0, checkedOutCount: 1,
      cartRemovedCount: 2, stockoutHitsDeduped: 2, stockoutMs: 0, currentStock: 0, defaultCap: 6,
    }, 'daily', true),
    'stockout_starved'
  );

  // 3. findability_friction beats cart_abandoned
  assert.equal(
    classifyPeriodRow({
      routedCount: 5, routedPickedCount: 2, directPickedCount: 0, checkedOutCount: 0,
      cartRemovedCount: 2, stockoutHitsDeduped: 0, stockoutMs: 0, currentStock: 4, defaultCap: 6,
    }, 'daily'),
    'findability_friction'
  );

  // 4. cart_abandoned
  assert.equal(
    classifyPeriodRow({
      routedCount: 2, routedPickedCount: 2, directPickedCount: 0, checkedOutCount: 0,
      cartRemovedCount: 1, stockoutHitsDeduped: 0, stockoutMs: 0, currentStock: 4, defaultCap: 6,
    }, 'daily'),
    'cart_abandoned'
  );

  // 6. slow_moving: Back item with currentStock=1, defaultCap=4, checkedOut=1, routed=1 -> slow_moving
  assert.equal(
    classifyPeriodRow({
      routedCount: 1, routedPickedCount: 1, directPickedCount: 0, checkedOutCount: 1,
      cartRemovedCount: 0, stockoutHitsDeduped: 0, stockoutMs: 0, currentStock: 1, defaultCap: 4,
    }, 'daily'),
    'slow_moving'
  );

  // Weekly slow_moving stockout guard: stockoutMs > 0 disqualifies slow_moving -> steady
  assert.equal(
    classifyPeriodRow({
      inStockDays: 6, routedCount: 1, routedPickedCount: 1, directPickedCount: 0, checkedOutCount: 1,
      stockoutHitsDeduped: 0, stockoutMs: 60_000, currentStock: 4, defaultCap: 6,
    }, 'weekly'),
    'steady'
  );

  // 5. best_selling top-25 cap
  const rows30 = Array.from({ length: 30 }, (_, idx) => ({
    key: `SKU_${String(idx).padStart(2, '0')}`,
    routedCount: 2,
    routedPickedCount: 2,
    directPickedCount: 2,
    checkedOutCount: 30 - idx,
    cartRemovedCount: 0,
    stockoutHitsDeduped: 0,
    stockoutMs: 0,
    currentStock: 4,
    defaultCap: 6,
    revenue: (30 - idx) * 10,
    routedDropOffPct: 0,
    cartAbandonmentPct: 0,
  }));
  classifyPeriodRows(rows30, 'daily', true);
  const bestCount = rows30.filter((r) => r.classification === 'best_selling').length;
  assert.equal(bestCount, 25);
  assert.equal(rows30[25].classification, 'steady');
});

test('CSV & JSON Exports: RFC-4180 escaping, exact column headers for Daily/Weekly/Monthly, and JSON export structure', () => {
  assert.equal(escapeCsvCell('Apples, "Fresh"\nRed'), '"Apples, ""Fresh""\nRed"');

  const nowMs = localTimestamp(2026, 12, 14, 12, 0, 0);
  const storage = createMockStorage();
  const item = makeSkuItem({ name: 'Tea, "Assam" Blend', price: 120 });
  commitTelemetryBatch([{ type: 'CHECKOUT', key: item.key, qty: 2, revenue: 240, ts: nowMs }], { storage, nowMs });
  syncAlertForStock(storage, item.key, 0, { meta: item, nowMs });
  syncAlertForStock(storage, item.key, 6, { meta: item, nowMs: nowMs + 30_000 });

  const v2 = readTelemetryV2Store(storage, { nowMs });
  const alertsStore = readRestockAlertsV2(storage, { nowMs: nowMs + 30_000 });

  const dailyRep = buildPeriodReport(v2, [item], null, { periodType: 'daily', nowMs });
  const weeklyRep = buildPeriodReport(v2, [item], null, { periodType: 'weekly', weekMode: 'iso_week', weekKey: '2026-W51', nowMs });
  const monthlyRep = buildPeriodReport(v2, [item], null, { periodType: 'monthly', monthMode: 'calendar_month', monthKey: '2026-12', nowMs });

  const dailyLines = buildDailyCsv(dailyRep).split('\r\n');
  assert.equal(
    dailyLines[0],
    'period_type,period_key,data_origin,sku_key,name,category,floor,rack,side,shelf,slot,price_inr,current_stock,in_cart_hold,routed_count,routed_picked,direct_picked,checklist_removed,cart_removed,checked_out,routed_drop_off_pct,cart_abandonment_pct,stockout_hits_raw,stockout_hits_deduped,stockout_hits_substituted,stockout_minutes,revenue_inr,est_lost_revenue_inr,net_lost_revenue_inr,classification'
  );
  assert.ok(dailyLines[1].includes('"Tea, ""Assam"" Blend"'));

  const weeklyHeader = buildWeeklyCsv(weeklyRep).split('\r\n')[0];
  assert.equal(
    weeklyHeader,
    'period_type,period_key,data_origin,sku_key,name,category,floor,rack,side,shelf,slot,default_cap,price_inr,current_stock,in_cart_hold,routed_count,routed_picked,direct_picked,checklist_removed,cart_removed,checked_out,routed_drop_off_pct,wow_checked_out_pct,weekday_checked_out,weekend_checked_out,stockout_hits_deduped,stockout_hours,normalized_turnover,shelf_tier_index,revenue_inr,est_lost_revenue_inr,net_lost_revenue_inr,classification'
  );

  const monthlyHeader = buildMonthlyCsv(monthlyRep).split('\r\n')[0];
  assert.equal(
    monthlyHeader,
    `${weeklyHeader},observed_days,mom_revenue_pct,in_stock_days,daily_velocity_in_stock,recovery_opportunity_inr,abc_tier,dead_stock_flag,dropoff_stockout_share_pct,dropoff_friction_share_pct`
  );

  const jsonExport = buildReportJson(dailyRep, { alertsStore, nowMs: nowMs + 30_000 });
  assert.deepEqual(Object.keys(jsonExport), [
    'metadata',
    'executiveSummary',
    'floorRackBreakdown',
    'shelfTierBreakdown',
    'slaSummary',
    'topRecoveryOpportunities',
    'deadStockCandidates',
    'skus',
  ]);
  assert.equal(jsonExport.metadata.periodType, 'daily');
  assert.equal(jsonExport.metadata.dataMode, 'live');
  assert.equal(jsonExport.slaSummary.oosResolvedCount, 1);
  assert.equal(jsonExport.slaSummary.avgStockoutResponseSec, 30);
  assert.equal(jsonExport.skus[0].item, undefined, 'Exported SKUs should omit raw nested item reference');
});
