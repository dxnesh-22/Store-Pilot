/**
 * StorePilot Canonical Store Catalog, Grid Geometry & Spatial Helpers
 * Pure, DOM-free, Three.js-free ES module usable in both Browser and Node.js.
 */

export const NAV_COLS = 39;
export const NAV_ROWS = 31;
export const NAV_CELL_COUNT = NAV_COLS * NAV_ROWS; // 1209
export const NAV_MIN_X = -3.95;
export const NAV_MAX_X = 3.70;
export const NAV_MIN_Z = -3.35;
export const NAV_MAX_Z = 2.75;
export const NAV_GRID_RES = 0.20;

export const RACK_CENTERS_X = Object.freeze([-2.55, -0.85, 0.85, 2.55]);
export const FLOOR_SURFACE_Y = Object.freeze({ 1: 0.0, 2: 3.28 });
export const F2_FLOOR_LIFT = 0.08;
export const FALLBACK_SHELF_OFFSETS = Object.freeze([0.0287, 0.2319, 0.4268, 0.6221, 0.8171, 1.0124]);

export const DEFAULT_STAIR_BOUNDS = Object.freeze({
  minX: -3.96,
  maxX: -2.84,
  minZ: -1.36,
  maxZ: 1.36,
});

export const MAX_SHELF_OVERFILL = 12;

export const RACK_DEFS = Object.freeze([
  Object.freeze({
    rackPrefix: 'Floor1_RackA',
    layoutUrl: './data/rack_a_layout.json',
    floor: 1,
    rack: 'Rack A',
    rackCenterX: -2.55,
    floorBaseY: 0.0,
    category: 'Fresh Produce',
  }),
  Object.freeze({
    rackPrefix: 'Floor1_RackB',
    layoutUrl: './data/rack_b_layout.json',
    floor: 1,
    rack: 'Rack B',
    rackCenterX: -0.85,
    floorBaseY: 0.0,
    category: 'Bakery & Dairy',
  }),
  Object.freeze({
    rackPrefix: 'Floor1_RackC',
    layoutUrl: './data/rack_c_layout.json',
    floor: 1,
    rack: 'Rack C',
    rackCenterX: 0.85,
    floorBaseY: 0.0,
    category: 'Beverages',
  }),
  Object.freeze({
    rackPrefix: 'Floor1_RackD',
    layoutUrl: './data/rack_d_layout.json',
    floor: 1,
    rack: 'Rack D',
    rackCenterX: 2.55,
    floorBaseY: 0.0,
    category: 'Snacks & Confectionery',
  }),
  Object.freeze({
    rackPrefix: 'Floor2_RackA',
    layoutUrl: './data/rack2_a_layout.json',
    floor: 2,
    rack: 'Rack A',
    rackCenterX: -2.55,
    floorBaseY: 3.28,
    category: 'Dry Groceries & Staples',
  }),
  Object.freeze({
    rackPrefix: 'Floor2_RackB',
    layoutUrl: './data/rack2_b_layout.json',
    floor: 2,
    rack: 'Rack B',
    rackCenterX: -0.85,
    floorBaseY: 3.28,
    category: 'Packaged Goods',
  }),
  Object.freeze({
    rackPrefix: 'Floor2_RackC',
    layoutUrl: './data/rack2_c_layout.json',
    floor: 2,
    rack: 'Rack C',
    rackCenterX: 0.85,
    floorBaseY: 3.28,
    category: 'Cookware & Kitchen',
  }),
  Object.freeze({
    rackPrefix: 'Floor2_RackD',
    layoutUrl: './data/rack2_d_layout.json',
    floor: 2,
    rack: 'Rack D',
    rackCenterX: 2.55,
    floorBaseY: 3.28,
    category: 'Household, Care & Lifestyle',
  }),
]);

export const RACK_CENTER_COORDS = Object.freeze(
  RACK_DEFS.map((def) => {
    const y = def.floor === 2 ? 3.8 : 0.6;
    return Object.freeze({
      id: def.rackPrefix,
      rackPrefix: def.rackPrefix,
      floor: def.floor,
      rack: def.rack,
      rackCenterX: def.rackCenterX,
      label: def.category,
      category: def.category,
      x: def.rackCenterX,
      y,
      z: 0,
      pos: Object.freeze({ x: def.rackCenterX, y, z: 0 }),
    });
  })
);

export const RACK_SIGN_META = Object.freeze({
  floor1_racka: Object.freeze(['FRESH PRODUCE', 'Floor 1 • Rack A']),
  floor1_rackb: Object.freeze(['BAKERY & DAIRY', 'Floor 1 • Rack B']),
  floor1_rackc: Object.freeze(['BEVERAGES', 'Floor 1 • Rack C']),
  floor1_rackd: Object.freeze(['SNACKS & CONFECTIONERY', 'Floor 1 • Rack D']),
  floor2_racka: Object.freeze(['DRY GROCERIES & STAPLES', 'Floor 2 • Rack A']),
  floor2_rackb: Object.freeze(['PACKAGED GOODS', 'Floor 2 • Rack B']),
  floor2_rackc: Object.freeze(['COOKWARE & KITCHEN', 'Floor 2 • Rack C']),
  floor2_rackd: Object.freeze(['HOUSEHOLD, CARE & LIFESTYLE', 'Floor 2 • Rack D']),
});

export const RACK_PREFIX_META = Object.freeze(
  Object.fromEntries(RACK_DEFS.map((def) => [def.rackPrefix, def]))
);

export function getRackMetaByPrefix(rackPrefix) {
  return RACK_PREFIX_META[String(rackPrefix || '').trim()] || null;
}

export function getDefaultStockForMeta(meta) {
  const isBack =
    String(meta?.side || '').toLowerCase() === 'back' ||
    String(meta?.key || '').includes('_back_');
  return isBack ? 4 : 6;
}

export function computeCartReturnPlan(meta, currentShelfStock, restoreQty) {
  const defaultCap = getDefaultStockForMeta(meta);
  const cur = Math.max(0, Math.floor(Number(currentShelfStock) || 0));
  const qty = Math.max(0, Math.floor(Number(restoreQty) || 0));
  const effectiveCap = Math.min(MAX_SHELF_OVERFILL, Math.max(defaultCap, cur));
  const maxAllowedAfterReturn = Math.max(cur, effectiveCap);
  const nextShelfStock = Math.min(maxAllowedAfterReturn, cur + qty);
  const restoredToShelf = Math.max(0, nextShelfStock - cur);
  const backroomOverflow = Math.max(0, qty - restoredToShelf);
  return {
    defaultCap,
    effectiveCap,
    maxAllowedAfterReturn,
    nextShelfStock,
    restoredToShelf,
    backroomOverflow,
  };
}

export function cellX(c) {
  return NAV_MIN_X + c * NAV_GRID_RES;
}

export function cellZ(r) {
  return NAV_MIN_Z + r * NAV_GRID_RES;
}

export function worldToCell(x, z) {
  const c = Math.max(0, Math.min(NAV_COLS - 1, Math.round((Number(x) - NAV_MIN_X) / NAV_GRID_RES)));
  const r = Math.max(0, Math.min(NAV_ROWS - 1, Math.round((Number(z) - NAV_MIN_Z) / NAV_GRID_RES)));
  return { c, r };
}

export function isPointWalkable(floor, wx, wz, stairBoundsOverride = null) {
  const fl = Number(floor) === 2 ? 2 : 1;
  const x = Number(wx);
  const z = Number(wz);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  if (x < NAV_MIN_X || x > NAV_MAX_X || z < NAV_MIN_Z || z > NAV_MAX_Z) return false;
  if (z >= -1.68 && z <= 1.68) {
    for (let i = 0; i < RACK_CENTERS_X.length; i++) {
      if (Math.abs(x - RACK_CENTERS_X[i]) < 0.52) return false;
    }
  }
  if ((fl === 1 || fl === 2) && x >= -1.25 && x <= 1.25 && z >= -3.77 && z <= -2.38) {
    return false;
  }
  const sb = (stairBoundsOverride && Number.isFinite(Number(stairBoundsOverride.minX)))
    ? stairBoundsOverride
    : DEFAULT_STAIR_BOUNDS;
  if (fl === 1) {
    if (x >= sb.minX - 0.12 && x <= sb.maxX + 0.12 && z >= sb.minZ - 0.10 && z <= sb.maxZ + 0.10) {
      return false;
    }
  } else {
    if (x >= sb.minX - 0.16 && x <= sb.maxX + 0.14 && z >= sb.minZ - 0.05 && z <= sb.maxZ + 0.28) {
      return false;
    }
  }
  return true;
}

let cachedDefaultWalkableMask = null;

function buildMaskSet(stairBoundsOverride = null) {
  const out = {};
  for (const fl of [1, 2]) {
    const mask = new Uint8Array(NAV_CELL_COUNT);
    for (let r = 0; r < NAV_ROWS; r++) {
      const wz = cellZ(r);
      const rowOff = r * NAV_COLS;
      for (let c = 0; c < NAV_COLS; c++) {
        mask[rowOff + c] = isPointWalkable(fl, cellX(c), wz, stairBoundsOverride) ? 1 : 0;
      }
    }
    out[fl] = mask;
  }
  return out;
}

export function buildNavWalkableMask(stairBoundsOverride = null) {
  if (!stairBoundsOverride) {
    if (!cachedDefaultWalkableMask) {
      cachedDefaultWalkableMask = buildMaskSet(null);
    }
    return cachedDefaultWalkableMask;
  }
  return buildMaskSet(stairBoundsOverride);
}

export function getFloorZoneDefs(floor) {
  const fl = Number(floor) === 2 ? 2 : 1;
  return [
    {
      id: `F${fl}_Checkout`,
      name: `Floor ${fl} • Checkout & Queue Zone`,
      minX: -3.95,
      maxX: 3.70,
      minZ: -3.35,
      maxZ: -1.70,
      isArchitectural: false,
    },
    {
      id: `F${fl}_Stairwell`,
      name: `Floor ${fl} • West Stairwell`,
      minX: -3.95,
      maxX: -2.04,
      minZ: -1.69,
      maxZ: 1.69,
      isArchitectural: true,
    },
    {
      id: `F${fl}_Aisle_AB`,
      name: `Floor ${fl} • Aisle A–B`,
      minX: -2.03,
      maxX: -1.37,
      minZ: -1.69,
      maxZ: 1.69,
      isArchitectural: false,
    },
    {
      id: `F${fl}_Aisle_BC`,
      name: `Floor ${fl} • Center Aisle (B–C)`,
      minX: -0.33,
      maxX: 0.33,
      minZ: -1.69,
      maxZ: 1.69,
      isArchitectural: false,
    },
    {
      id: `F${fl}_Aisle_CD`,
      name: `Floor ${fl} • Aisle C–D`,
      minX: 1.37,
      maxX: 2.03,
      minZ: -1.69,
      maxZ: 1.69,
      isArchitectural: false,
    },
    {
      id: `F${fl}_Aisle_EastOuter`,
      name: `Floor ${fl} • East Outer Aisle (Rack D)`,
      minX: 3.07,
      maxX: 3.70,
      minZ: -1.69,
      maxZ: 1.69,
      isArchitectural: false,
    },
    {
      id: `F${fl}_Entrance`,
      name: `Floor ${fl} • Entrance & South Walkway`,
      minX: -3.95,
      maxX: 3.70,
      minZ: 1.70,
      maxZ: 2.75,
      isArchitectural: false,
    },
  ];
}

export function resolveZoneForCell(floor, wx, wz) {
  const x = Number(wx);
  const z = Number(wz);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const defs = getFloorZoneDefs(floor);
  for (let i = 0; i < defs.length; i++) {
    const zone = defs[i];
    if (x >= zone.minX && x <= zone.maxX && z >= zone.minZ && z <= zone.maxZ) {
      return zone;
    }
  }
  return null;
}

export function getZoneStatusLabel(peak) {
  const p = Number(peak) || 0;
  if (p >= 3.0) return 'Congested';
  if (p >= 1.5) return 'Moderate';
  return 'Clear';
}

export function computeZoneStats(floor, grid, opts = {}) {
  const fl = Number(floor) === 2 ? 2 : 1;
  const zones = getFloorZoneDefs(fl);
  const masks = buildNavWalkableMask(opts?.stairBounds || null);
  const mask = opts?.walkableMask || masks[fl];

  return zones.map((z) => {
    let sum = 0;
    let peak = 0;
    let sampleCount = 0;
    let walkableCells = 0;
    let totalCells = 0;

    for (let r = 0; r < NAV_ROWS; r++) {
      const wz = cellZ(r);
      if (wz < z.minZ || wz > z.maxZ) continue;
      const rowOff = r * NAV_COLS;
      for (let c = 0; c < NAV_COLS; c++) {
        const wx = cellX(c);
        if (wx < z.minX || wx > z.maxX) continue;
        const idx = rowOff + c;
        totalCells += 1;
        const isWalkable = mask[idx] === 1;
        if (isWalkable) walkableCells += 1;
        if (!z.isArchitectural && !isWalkable) continue;

        const v = Number(grid?.[idx]) || 0;
        sum += v;
        if (v > peak) peak = v;
        sampleCount += 1;
      }
    }

    return {
      ...z,
      floor: fl,
      mean: sampleCount > 0 ? sum / sampleCount : 0,
      peak,
      walkableCells,
      totalCells,
      sampledCells: sampleCount,
      status: getZoneStatusLabel(peak),
    };
  });
}

export function getSampleCoordsForItem(item) {
  const rackStr = String(item?.rack || '');
  const prefixMeta = item?.rackPrefix ? RACK_PREFIX_META[item.rackPrefix] : null;
  let rackCenterX = prefixMeta?.rackCenterX;

  if (!Number.isFinite(rackCenterX)) {
    const m = rackStr.match(/([A-D])\s*$/i);
    if (m) {
      const idx = m[1].toUpperCase().charCodeAt(0) - 65;
      rackCenterX = RACK_CENTERS_X[idx];
    }
  }
  if (!Number.isFinite(rackCenterX) && Number.isFinite(Number(item?.worldX))) {
    const wx = Number(item.worldX);
    let bestD = Infinity;
    for (let i = 0; i < RACK_CENTERS_X.length; i++) {
      const d = Math.abs(wx - RACK_CENTERS_X[i]);
      if (d < bestD) {
        bestD = d;
        rackCenterX = RACK_CENTERS_X[i];
      }
    }
  }
  if (!Number.isFinite(rackCenterX)) rackCenterX = RACK_CENTERS_X[0];

  const sideLower = String(item?.side || '').toLowerCase();
  const isFront = sideLower
    ? sideLower === 'front'
    : !String(item?.key || '').includes('_back_');
  const isRackA =
    prefixMeta?.rack === 'Rack A' ||
    /Rack\s*A/i.test(rackStr) ||
    Math.abs(rackCenterX - (-2.55)) < 0.1;
  const wz = Number(item?.worldZ ?? 0);

  if (isRackA && isFront) {
    return {
      sampleX: -2.55,
      sampleZ: wz < 0 ? -1.81 : 1.81,
      dcRange: [-1, 0, 1],
      drRange: [0],
      mode: 'rack_a_front_approach',
    };
  }

  return {
    sampleX: rackCenterX + (isFront ? -0.55 : 0.55),
    sampleZ: wz,
    dcRange: [0],
    drRange: [-1, 0, 1],
    mode: isFront ? 'aisle_front_strip' : 'aisle_back_strip',
  };
}

function resolveFloorGridArray(floor, gridOrStore) {
  if (!gridOrStore) return null;
  if (Array.isArray(gridOrStore) || ArrayBuffer.isView(gridOrStore)) {
    return gridOrStore.length === NAV_CELL_COUNT ? gridOrStore : null;
  }
  if (gridOrStore.floors && typeof gridOrStore.floors === 'object') {
    const fKey = Number(floor) === 2 ? '2' : '1';
    const arr = gridOrStore.floors[fKey];
    return (arr && arr.length === NAV_CELL_COUNT) ? arr : null;
  }
  return null;
}

export function getAisleTrafficAt(floor, itemOrX, worldZOrGrid = null, maybeGrid = null) {
  const fl = Number(floor) === 2 ? 2 : 1;
  let sampleX;
  let sampleZ;
  let dcRange;
  let drRange;
  let gridRef = maybeGrid;

  if (itemOrX && typeof itemOrX === 'object') {
    const coords = getSampleCoordsForItem(itemOrX);
    sampleX = coords.sampleX;
    sampleZ = coords.sampleZ;
    dcRange = coords.dcRange;
    drRange = coords.drRange;
    if (!gridRef && worldZOrGrid && typeof worldZOrGrid === 'object') {
      gridRef = worldZOrGrid;
    }
  } else {
    sampleX = Number(itemOrX);
    sampleZ = Number(worldZOrGrid);
    dcRange = [-1, 0, 1];
    drRange = [-1, 0, 1];
  }

  const gridArr = resolveFloorGridArray(fl, gridRef);
  if (!gridArr || !Number.isFinite(sampleX) || !Number.isFinite(sampleZ)) return 0;

  const { c, r } = worldToCell(sampleX, sampleZ);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < drRange.length; i++) {
    const rr = r + drRange[i];
    if (rr < 0 || rr >= NAV_ROWS) continue;
    for (let j = 0; j < dcRange.length; j++) {
      const cc = c + dcRange[j];
      if (cc < 0 || cc >= NAV_COLS) continue;
      sum += Number(gridArr[rr * NAV_COLS + cc]) || 0;
      count += 1;
    }
  }
  return count > 0 ? sum / count : 0;
}
