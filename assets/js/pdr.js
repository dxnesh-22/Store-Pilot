/**
 * Pure ES module Smartphone GPS + IMU Pedestrian Dead Reckoning (PDR) & Geo-Anchor module.
 * Zero external runtime dependencies; compatible with modern browsers and Node.js (v24+).
 */

export const GEO_ANCHOR_STORAGE_KEY = 'sp_geo_anchor_v1';
export const DEFAULT_ENTRANCE_ANCHOR = Object.freeze({ x: 0.0, z: 2.65 });
export const EARTH_RADIUS_METERS = 6378137;
export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

const DEFAULT_BOUNDS = Object.freeze({
  minX: -3.95,
  maxX: 3.7,
  minZ: -3.35,
  maxZ: 2.75,
});

const VALID_GPS_STATUSES = new Set([
  'idle',
  'searching',
  'locked',
  'degraded',
  'denied',
  'unavailable',
]);

const VALID_HEADING_SOURCES = new Set([
  'manual',
  'abs_sensor',
  'compass',
  'gyro',
  'gps',
  'qr',
  'visual',
]);

function cleanZero(val) {
  return Object.is(val, -0) ? 0 : val;
}

function finiteOrDefault(value, fallback) {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return cleanZero(value);
}

function parseFiniteNumber(value) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    typeof value === 'boolean'
  ) {
    return NaN;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : NaN;
}

function resolveStorage(storage) {
  if (
    storage &&
    typeof storage.getItem === 'function' &&
    typeof storage.setItem === 'function'
  ) {
    return storage;
  }
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore environments without accessible localStorage
  }
  return null;
}

export function normalizeAngle(rad) {
  if (!Number.isFinite(rad)) {
    return 0;
  }
  let normalized = Math.atan2(Math.sin(rad), Math.cos(rad));
  if (normalized <= -Math.PI) {
    normalized = Math.PI;
  }
  return cleanZero(normalized);
}

export function shortestAngleDiff(fromRad, toRad) {
  if (!Number.isFinite(fromRad) || !Number.isFinite(toRad)) {
    return 0;
  }
  return normalizeAngle(toRad - fromRad);
}

export function wrapDeg360(deg) {
  if (!Number.isFinite(deg)) {
    return 0;
  }
  let wrapped = ((deg % 360) + 360) % 360;
  if (wrapped >= 360 || Object.is(wrapped, -0)) {
    wrapped = 0;
  }
  return wrapped;
}

export function compassDegToStoreYaw(compassDeg, storeBearingDeg = 0) {
  if (!Number.isFinite(compassDeg)) {
    return 0;
  }
  const bearing = Number.isFinite(storeBearingDeg) ? storeBearingDeg : 0;
  return normalizeAngle(-((compassDeg - bearing) * DEG_TO_RAD));
}

export function storeYawToCompassDeg(yawRad, storeBearingDeg = 0) {
  const bearing = Number.isFinite(storeBearingDeg) ? storeBearingDeg : 0;
  const yaw = Number.isFinite(yawRad) ? yawRad : 0;
  return wrapDeg360(bearing - yaw * RAD_TO_DEG);
}

export function normalizeGeoAnchor(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const originLat = parseFiniteNumber(raw.originLat);
  const originLon = parseFiniteNumber(raw.originLon);
  if (
    !Number.isFinite(originLat) ||
    originLat < -90 ||
    originLat > 90 ||
    !Number.isFinite(originLon) ||
    originLon < -180 ||
    originLon > 180
  ) {
    return null;
  }

  const rawBearing = parseFiniteNumber(raw.storeBearingDeg);
  const storeBearingDeg = Number.isFinite(rawBearing)
    ? wrapDeg360(rawBearing)
    : 0;

  const rawAnchorX = parseFiniteNumber(raw.anchorX);
  const anchorX = Number.isFinite(rawAnchorX)
    ? cleanZero(rawAnchorX)
    : DEFAULT_ENTRANCE_ANCHOR.x;

  const rawAnchorZ = parseFiniteNumber(raw.anchorZ);
  const anchorZ = Number.isFinite(rawAnchorZ)
    ? cleanZero(rawAnchorZ)
    : DEFAULT_ENTRANCE_ANCHOR.z;

  const floor = Number(raw.floor) === 2 ? 2 : 1;

  const rawCalibratedAt = parseFiniteNumber(raw.calibratedAt);
  const calibratedAt = Number.isFinite(rawCalibratedAt)
    ? cleanZero(rawCalibratedAt)
    : null;

  return {
    originLat: cleanZero(originLat),
    originLon: cleanZero(originLon),
    storeBearingDeg,
    anchorX,
    anchorZ,
    floor,
    calibratedAt,
  };
}

export function readGeoAnchor(storage = undefined) {
  const st = resolveStorage(storage);
  if (!st) {
    return null;
  }
  try {
    const raw = st.getItem(GEO_ANCHOR_STORAGE_KEY);
    if (typeof raw !== 'string' || !raw) {
      return null;
    }
    return normalizeGeoAnchor(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeGeoAnchor(anchor, storage = undefined) {
  const normalized = normalizeGeoAnchor(anchor);
  if (!normalized) {
    return null;
  }
  const st = resolveStorage(storage);
  if (st) {
    try {
      st.setItem(GEO_ANCHOR_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage write errors (quota/private mode)
    }
  }
  return normalized;
}

export function clearGeoAnchor(storage = undefined) {
  const st = resolveStorage(storage);
  if (!st || typeof st.removeItem !== 'function') {
    return;
  }
  try {
    st.removeItem(GEO_ANCHOR_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function projectGpsToStore(lat, lon, compassHeadingDeg, geoAnchor) {
  const latNum = parseFiniteNumber(lat);
  const lonNum = parseFiniteNumber(lon);
  if (
    !Number.isFinite(latNum) ||
    latNum < -90 ||
    latNum > 90 ||
    !Number.isFinite(lonNum) ||
    lonNum < -180 ||
    lonNum > 180
  ) {
    return null;
  }

  const anchor = normalizeGeoAnchor(geoAnchor);
  if (!anchor) {
    return null;
  }

  const dNorth = (latNum - anchor.originLat) * DEG_TO_RAD * EARTH_RADIUS_METERS;
  const cosLat = Math.cos(anchor.originLat * DEG_TO_RAD);
  let dLon = ((((lonNum - anchor.originLon + 180) % 360) + 360) % 360) - 180;
  if (dLon <= -180) {
    dLon = 180;
  }
  dLon = cleanZero(dLon);
  const dEast = dLon * DEG_TO_RAD * EARTH_RADIUS_METERS * cosLat;

  const theta = anchor.storeBearingDeg * DEG_TO_RAD;
  const sinTheta = Math.sin(theta);
  const cosTheta = Math.cos(theta);

  const forwardMeters = dEast * sinTheta + dNorth * cosTheta;
  const rightMeters = dEast * cosTheta - dNorth * sinTheta;

  const rawX = cleanZero(anchor.anchorX + rightMeters);
  const rawZ = cleanZero(anchor.anchorZ - forwardMeters);
  const heading = Number.isFinite(compassHeadingDeg)
    ? compassDegToStoreYaw(compassHeadingDeg, anchor.storeBearingDeg)
    : null;

  return {
    x: rawX,
    z: rawZ,
    heading,
    eastMeters: cleanZero(dEast),
    northMeters: cleanZero(dNorth),
    distanceFromEntranceMeters: Math.hypot(rightMeters, forwardMeters),
  };
}

export function projectStoreToGps(x, z, yawRad, geoAnchor) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    return null;
  }
  const anchor = normalizeGeoAnchor(geoAnchor);
  if (!anchor) {
    return null;
  }

  const theta = anchor.storeBearingDeg * DEG_TO_RAD;
  const sinTheta = Math.sin(theta);
  const cosTheta = Math.cos(theta);

  const rightMeters = x - anchor.anchorX;
  const forwardMeters = anchor.anchorZ - z;

  const dEast = forwardMeters * sinTheta + rightMeters * cosTheta;
  const dNorth = forwardMeters * cosTheta - rightMeters * sinTheta;

  const lat = anchor.originLat + (dNorth / EARTH_RADIUS_METERS) * RAD_TO_DEG;
  const cosLat = Math.max(1e-6, Math.cos(anchor.originLat * DEG_TO_RAD));
  const rawLon =
    anchor.originLon + (dEast / (EARTH_RADIUS_METERS * cosLat)) * RAD_TO_DEG;
  let lon = ((((rawLon + 180) % 360) + 360) % 360) - 180;
  if (lon < -180) {
    lon += 360;
  }
  const headingDeg = Number.isFinite(yawRad)
    ? storeYawToCompassDeg(yawRad, anchor.storeBearingDeg)
    : null;

  return {
    lat: cleanZero(lat),
    lon: cleanZero(lon),
    headingDeg,
  };
}

export function calibrateEntranceGeoAnchor({
  lat,
  lon,
  compassHeadingDeg = null,
  currentStoreYaw = 0,
  storeBearingDeg = 0,
  anchorX = DEFAULT_ENTRANCE_ANCHOR.x,
  anchorZ = DEFAULT_ENTRANCE_ANCHOR.z,
  floor = 1,
  nowMs = Date.now(),
} = {}) {
  const yaw = Number.isFinite(currentStoreYaw) ? currentStoreYaw : 0;
  const computedBearing = Number.isFinite(compassHeadingDeg)
    ? wrapDeg360(compassHeadingDeg + yaw * RAD_TO_DEG)
    : Number.isFinite(storeBearingDeg)
      ? wrapDeg360(storeBearingDeg)
      : 0;

  return normalizeGeoAnchor({
    originLat: lat,
    originLon: lon,
    storeBearingDeg: computedBearing,
    anchorX,
    anchorZ,
    floor,
    calibratedAt: nowMs,
  });
}

function projectDeviceVectorZxy(alphaDeg, betaDeg, gammaDeg, vx0, vy0, vz0) {
  const a = alphaDeg * DEG_TO_RAD;
  const b = betaDeg * DEG_TO_RAD;
  const g = gammaDeg * DEG_TO_RAD;

  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const cb = Math.cos(b);
  const sb = Math.sin(b);
  const cg = Math.cos(g);
  const sg = Math.sin(g);

  const r00 = ca * cg - sa * sb * sg;
  const r01 = -sa * cb;
  const r02 = ca * sg + sa * sb * cg;

  const r10 = sa * cg + ca * sb * sg;
  const r11 = ca * cb;
  const r12 = sa * sg - ca * sb * cg;

  return {
    vx: r00 * vx0 + r01 * vy0 + r02 * vz0,
    vy: r10 * vx0 + r11 * vy0 + r12 * vz0,
  };
}

export function extractCompassHeadingFromDeviceOrientation(event) {
  if (!event || typeof event !== 'object') {
    return null;
  }

  if (
    Number.isFinite(event.webkitCompassHeading) &&
    event.webkitCompassHeading >= 0
  ) {
    return {
      compassDeg: wrapDeg360(event.webkitCompassHeading),
      absolute: true,
      source: 'compass_webkit',
      accuracyDeg: Number.isFinite(event.webkitCompassAccuracy)
        ? event.webkitCompassAccuracy
        : null,
    };
  }

  if (event.absolute === true && Number.isFinite(event.alpha)) {
    let compassDeg;
    if (Number.isFinite(event.beta) && Number.isFinite(event.gamma)) {
      let proj = projectDeviceVectorZxy(
        event.alpha,
        event.beta,
        event.gamma,
        0,
        1,
        -1
      );
      if (Math.hypot(proj.vx, proj.vy) < 1e-4) {
        proj = projectDeviceVectorZxy(
          event.alpha,
          event.beta,
          event.gamma,
          0,
          1,
          0
        );
      }
      if (Math.hypot(proj.vx, proj.vy) < 1e-4) {
        proj = projectDeviceVectorZxy(
          event.alpha,
          event.beta,
          event.gamma,
          0,
          0,
          -1
        );
      }
      compassDeg =
        Math.hypot(proj.vx, proj.vy) >= 1e-4
          ? wrapDeg360(Math.atan2(proj.vx, proj.vy) * RAD_TO_DEG)
          : wrapDeg360(360 - event.alpha);
    } else {
      compassDeg = wrapDeg360(360 - event.alpha);
    }

    return {
      compassDeg,
      absolute: true,
      source: 'compass_absolute',
      accuracyDeg: null,
    };
  }

  if (Number.isFinite(event.alpha)) {
    return {
      compassDeg: null,
      alphaDeg: event.alpha,
      absolute: false,
      source: 'gyro_relative',
      accuracyDeg: null,
    };
  }

  return null;
}

function rotateVectorByUnitQuaternion(x, y, z, w, vx0, vy0, vz0) {
  const tx = 2 * (y * vz0 - z * vy0);
  const ty = 2 * (z * vx0 - x * vz0);
  const tz = 2 * (x * vy0 - y * vx0);

  return {
    vx: vx0 + w * tx + (y * tz - z * ty),
    vy: vy0 + w * ty + (z * tx - x * tz),
  };
}

export function extractCompassHeadingFromQuaternion(quat) {
  if (!quat || typeof quat !== 'object') {
    return null;
  }
  const qx = Number(quat[0] ?? quat.x);
  const qy = Number(quat[1] ?? quat.y);
  const qz = Number(quat[2] ?? quat.z);
  const qw = Number(quat[3] ?? quat.w);

  if (
    !Number.isFinite(qx) ||
    !Number.isFinite(qy) ||
    !Number.isFinite(qz) ||
    !Number.isFinite(qw)
  ) {
    return null;
  }

  const len = Math.hypot(qx, qy, qz, qw);
  if (!(len > 1e-8)) {
    return null;
  }

  const x = qx / len;
  const y = qy / len;
  const z = qz / len;
  const w = qw / len;

  let proj = rotateVectorByUnitQuaternion(x, y, z, w, 0, 1, -1);
  if (Math.hypot(proj.vx, proj.vy) < 1e-4) {
    proj = rotateVectorByUnitQuaternion(x, y, z, w, 0, 1, 0);
  }
  if (Math.hypot(proj.vx, proj.vy) < 1e-4) {
    proj = rotateVectorByUnitQuaternion(x, y, z, w, 0, 0, -1);
  }
  if (Math.hypot(proj.vx, proj.vy) < 1e-4) {
    return null;
  }

  return {
    compassDeg: wrapDeg360(Math.atan2(proj.vx, proj.vy) * RAD_TO_DEG),
    absolute: true,
    source: 'absolute_orientation_sensor',
  };
}

export function computeGpsTrustWeight(
  accuracyMeters,
  driftMeters = 0,
  opts = {}
) {
  const maxUsableAccuracyM =
    Number.isFinite(opts?.maxUsableAccuracyM) && opts.maxUsableAccuracyM > 0
      ? opts.maxUsableAccuracyM
      : 25;
  const basePdrSigmaM =
    Number.isFinite(opts?.basePdrSigmaM) && opts.basePdrSigmaM > 0
      ? opts.basePdrSigmaM
      : 6.0;
  const driftGrowthRate =
    Number.isFinite(opts?.driftGrowthRate) && opts.driftGrowthRate >= 0
      ? opts.driftGrowthRate
      : 0.5;

  if (
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters <= 0 ||
    accuracyMeters > maxUsableAccuracyM
  ) {
    return 0;
  }

  const safeDrift = Number.isFinite(driftMeters) ? Math.max(0, driftMeters) : 0;
  const pdrSigma = basePdrSigmaM + safeDrift * driftGrowthRate;
  const pdrVar = pdrSigma * pdrSigma;
  const gpsVar = accuracyMeters * accuracyMeters;
  let weight = pdrVar / (pdrVar + gpsVar);

  const taperStart = maxUsableAccuracyM * 0.75;
  if (accuracyMeters > taperStart) {
    const t = Math.min(
      1,
      Math.max(
        0,
        (accuracyMeters - taperStart) / (maxUsableAccuracyM - taperStart)
      )
    );
    const taper = 0.5 * (1 + Math.cos(Math.PI * t));
    weight *= taper;
  }

  return Math.max(0, Math.min(1, weight));
}

function normalizeBounds(rawBounds) {
  const b = rawBounds && typeof rawBounds === 'object' ? rawBounds : {};
  const minX = Number.isFinite(b.minX) ? b.minX : DEFAULT_BOUNDS.minX;
  const maxX = Number.isFinite(b.maxX) ? b.maxX : DEFAULT_BOUNDS.maxX;
  const minZ = Number.isFinite(b.minZ) ? b.minZ : DEFAULT_BOUNDS.minZ;
  const maxZ = Number.isFinite(b.maxZ) ? b.maxZ : DEFAULT_BOUNDS.maxZ;
  return {
    minX: Math.min(minX, maxX),
    maxX: Math.max(minX, maxX),
    minZ: Math.min(minZ, maxZ),
    maxZ: Math.max(minZ, maxZ),
  };
}

export class PdrTracker {
  /**
   * @param {Object} [options]
   * @param {{ x?: number, y?: number, z?: number, heading?: number, floor?: number }} [options.anchor]
   * @param {number} [options.strideMeters=0.72]
   * @param {number} [options.stepThresholdG=1.15]
   * @param {number} [options.cooldownMs=320]
   * @param {number} [options.gravity=9.80665]
   * @param {Object|null} [options.geoAnchor=null]
   * @param {Function|null} [options.walkableClampFn=null]
   * @param {{ minX?: number, maxX?: number, minZ?: number, maxZ?: number }} [options.bounds]
   * @param {number} [options.maxUsableGpsAccuracyMeters=25]
   * @param {number} [options.linearStepThresholdMs2=1.8]
   * @param {((state: Object) => void) | null} [options.onStep=null]
   * @param {((state: Object) => void) | null} [options.onHeadingChange=null]
   * @param {((state: Object) => void) | null} [options.onStateChange=null]
   */
  constructor(options = {}) {
    const opts = options ?? {};
    const anchor = opts.anchor ?? {};

    this.strideMeters =
      Number.isFinite(opts.strideMeters) && opts.strideMeters > 0
        ? opts.strideMeters
        : 0.72;
    this.stepThresholdG =
      Number.isFinite(opts.stepThresholdG) && opts.stepThresholdG > 0
        ? opts.stepThresholdG
        : 1.15;
    this.cooldownMs =
      Number.isFinite(opts.cooldownMs) && opts.cooldownMs >= 0
        ? opts.cooldownMs
        : 320;
    this.gravity =
      Number.isFinite(opts.gravity) && opts.gravity > 0
        ? opts.gravity
        : 9.80665;
    this.maxUsableGpsAccuracyMeters =
      Number.isFinite(opts.maxUsableGpsAccuracyMeters) &&
      opts.maxUsableGpsAccuracyMeters > 0
        ? opts.maxUsableGpsAccuracyMeters
        : 25;
    this.linearStepThresholdMs2 =
      Number.isFinite(opts.linearStepThresholdMs2) &&
      opts.linearStepThresholdMs2 > 0
        ? opts.linearStepThresholdMs2
        : 1.8;

    this.geoAnchor = normalizeGeoAnchor(opts.geoAnchor);
    this.walkableClampFn =
      typeof opts.walkableClampFn === 'function' ? opts.walkableClampFn : null;
    this.bounds = normalizeBounds(opts.bounds);

    this.onStep = typeof opts.onStep === 'function' ? opts.onStep : null;
    this.onHeadingChange =
      typeof opts.onHeadingChange === 'function' ? opts.onHeadingChange : null;
    this.onStateChange =
      typeof opts.onStateChange === 'function' ? opts.onStateChange : null;

    const initFloor = opts.floor ?? anchor.floor;
    this.floor = Number(initFloor) === 2 ? 2 : 1;
    this.x = finiteOrDefault(anchor.x, 0);
    this.y = finiteOrDefault(anchor.y, 0);
    this.z = finiteOrDefault(anchor.z, 0);
    this.heading = normalizeAngle(finiteOrDefault(anchor.heading, 0));
    this.stepCount = 0;
    this.source = 'imu';
    this.driftMeters = 0;
    this.mode = 'imu';
    this.active = false;

    this.accuracyMeters = null;
    this.gpsStatus = 'idle';
    this.headingSource = 'manual';
    this.lastGpsAt = null;
    this.lastGpsWeight = 0;
    this.permissionState = {
      motion: 'unknown',
      orientation: 'unknown',
      geolocation: 'unknown',
    };

    this._sensorEnv = opts.sensorEnv ?? globalThis;
    this._attachedWindow = null;
    this._lastPermissionReason = null;
    this._insecureContext = false;
    this._lastAbsSensorError = null;
    this._lastStepTs = null;
    this._stepClockDomain = null;
    this._lastStepWallMs = 0;
    this._lastAlphaDeg = null;
    this._lastAbsSensorAt = null;
    this._lastAbsCompassAt = null;
    this._hasAbsoluteHeading = false;
    this._listenersAttached = false;
    this._absOrientationListenerAttached = false;
    this._absSensor = null;

    this._handleDeviceMotion = (e) => {
      if (!e) {
        return;
      }
      const ts =
        typeof e.timeStamp === 'number' &&
        Number.isFinite(e.timeStamp) &&
        e.timeStamp > 0
          ? e.timeStamp
          : Date.now();

      let stepped = null;
      if (e.accelerationIncludingGravity != null) {
        const { x: ax, y: ay, z: az } = e.accelerationIncludingGravity;
        stepped = this.processAccelerometerSample(ax, ay, az, ts);
      }
      if (!stepped && e.acceleration != null) {
        const { x: lx, y: ly, z: lz } = e.acceleration;
        this.processLinearAccelerationSample(lx, ly, lz, ts);
      }
    };

    this._handleDeviceOrientationAbsolute = (e) => {
      this.processOrientationEvent(e);
    };

    this._handleDeviceOrientation = (e) => {
      this.processOrientationEvent(e);
    };

    this._handleAbsSensorReading = () => {
      if (this._absSensor?.quaternion) {
        this.processAbsoluteOrientationQuaternion(this._absSensor.quaternion);
      }
    };

    this._handleAbsSensorError = (err) => {
      this._lastAbsSensorError =
        err?.error?.name || err?.name || err?.message || 'sensor_error';
      this._stopAbsSensor();
    };
  }

  getState() {
    return {
      x: this.x,
      y: this.y,
      z: this.z,
      floor: this.floor,
      heading: this.heading,
      stepCount: this.stepCount,
      source: this.source,
      driftMeters: this.driftMeters,
      accuracyMeters: this.accuracyMeters,
      gpsStatus: this.gpsStatus,
      headingSource: this.headingSource,
      lastGpsAt: this.lastGpsAt,
      lastGpsWeight: this.lastGpsWeight,
      permissionState: { ...this.permissionState },
    };
  }

  getDiagnostics() {
    return {
      active: this.active,
      mode: this.mode,
      gpsStatus: this.gpsStatus,
      accuracyMeters: this.accuracyMeters,
      headingSource: this.headingSource,
      permissionState: { ...this.permissionState },
      lastPermissionReason: this._lastPermissionReason,
      insecureContext: Boolean(this._insecureContext),
      listenersAttached: this._listenersAttached,
      absOrientationListenerAttached: this._absOrientationListenerAttached,
      absSensorActive: Boolean(this._absSensor),
      lastAbsSensorError: this._lastAbsSensorError,
    };
  }

  _clampPosition(floor, x, z) {
    if (this.walkableClampFn) {
      const clamped = this.walkableClampFn({ floor, x, z });
      if (
        clamped &&
        Number.isFinite(clamped.x) &&
        Number.isFinite(clamped.z)
      ) {
        return { x: cleanZero(clamped.x), z: cleanZero(clamped.z) };
      }
    }
    const cx = Math.max(this.bounds.minX, Math.min(this.bounds.maxX, x));
    const cz = Math.max(this.bounds.minZ, Math.min(this.bounds.maxZ, z));
    return { x: cleanZero(cx), z: cleanZero(cz) };
  }

  _stopAbsSensor() {
    if (this._absSensor) {
      try {
        if (typeof this._absSensor.removeEventListener === 'function') {
          this._absSensor.removeEventListener(
            'reading',
            this._handleAbsSensorReading
          );
          this._absSensor.removeEventListener(
            'error',
            this._handleAbsSensorError
          );
        }
        if (typeof this._absSensor.stop === 'function') {
          this._absSensor.stop();
        }
      } catch {
        // Ignore sensor stop errors
      }
      this._absSensor = null;
    }
  }

  _attachListeners(sensorEnv = this._sensorEnv) {
    const env = sensorEnv ?? this._sensorEnv ?? globalThis;
    const win =
      env?.window ??
      (typeof globalThis.window !== 'undefined' ? globalThis.window : undefined);

    if (!win || typeof win.addEventListener !== 'function') {
      return;
    }

    if (
      this._listenersAttached &&
      this._attachedWindow &&
      this._attachedWindow !== win
    ) {
      this._detachListeners();
    }

    if (!this._listenersAttached) {
      win.addEventListener('devicemotion', this._handleDeviceMotion);
      if ('ondeviceorientationabsolute' in win) {
        win.addEventListener(
          'deviceorientationabsolute',
          this._handleDeviceOrientationAbsolute
        );
        this._absOrientationListenerAttached = true;
      }
      win.addEventListener('deviceorientation', this._handleDeviceOrientation);
      this._attachedWindow = win;
      this._listenersAttached = true;
    }

    const AbsSensorCtor =
      env?.AbsoluteOrientationSensor ??
      win?.AbsoluteOrientationSensor ??
      globalThis.AbsoluteOrientationSensor;
    if (typeof AbsSensorCtor === 'function' && !this._absSensor) {
      try {
        const sensor = new AbsSensorCtor({
          frequency: 30,
          referenceFrame: 'device',
        });
        sensor.addEventListener('reading', this._handleAbsSensorReading);
        sensor.addEventListener('error', this._handleAbsSensorError);
        sensor.start();
        this._absSensor = sensor;
        this._lastAbsSensorError = null;
      } catch (err) {
        this._lastAbsSensorError =
          err?.error?.name || err?.name || err?.message || 'sensor_error';
        this._absSensor = null;
      }
    }
  }

  _detachListeners() {
    this._stopAbsSensor();
    const win =
      this._attachedWindow ??
      (typeof globalThis.window !== 'undefined' ? globalThis.window : undefined);
    if (
      this._listenersAttached &&
      win &&
      typeof win.removeEventListener === 'function'
    ) {
      win.removeEventListener('devicemotion', this._handleDeviceMotion);
      if (this._absOrientationListenerAttached) {
        win.removeEventListener(
          'deviceorientationabsolute',
          this._handleDeviceOrientationAbsolute
        );
      }
      win.removeEventListener(
        'deviceorientation',
        this._handleDeviceOrientation
      );
    }
    this._attachedWindow = null;
    this._listenersAttached = false;
    this._absOrientationListenerAttached = false;
  }

  start() {
    this.active = true;
    if (this.mode !== 'anchor_only') {
      this._attachListeners(this._sensorEnv);
    }
    return this.getState();
  }

  pause() {
    this.active = false;
    this._detachListeners();
    return this.getState();
  }

  destroy() {
    return this.pause();
  }

  reset(anchor = {}) {
    const nextAnchor = anchor ?? {};
    if (nextAnchor.floor === 1 || nextAnchor.floor === 2) {
      this.floor = nextAnchor.floor;
    }
    this.x = finiteOrDefault(nextAnchor.x, 0);
    this.y = finiteOrDefault(nextAnchor.y, 0);
    this.z = finiteOrDefault(nextAnchor.z, 0);
    this.heading = normalizeAngle(finiteOrDefault(nextAnchor.heading, 0));
    this.stepCount = 0;
    this.driftMeters = 0;
    this._lastStepTs = null;
    this._stepClockDomain = null;
    this._lastStepWallMs = 0;
    this._lastAlphaDeg = null;
    this._hasAbsoluteHeading = false;

    const state = this.getState();
    this.onStateChange?.(state);
    return state;
  }

  setGeoAnchor(anchor) {
    this.geoAnchor = anchor === null ? null : normalizeGeoAnchor(anchor);
    this.onStateChange?.(this.getState());
    return this.geoAnchor;
  }

  getGeoAnchor() {
    return this.geoAnchor ? { ...this.geoAnchor } : null;
  }

  setWalkableClampFn(fn) {
    this.walkableClampFn = typeof fn === 'function' ? fn : null;
  }

  setFloor(floor) {
    this.floor = Number(floor) === 2 ? 2 : 1;
    this.onStateChange?.(this.getState());
    return this.floor;
  }

  setGpsStatus(status, accuracyMeters = null) {
    if (VALID_GPS_STATUSES.has(status)) {
      this.gpsStatus = status;
      if (status === 'denied') {
        this.permissionState = {
          ...this.permissionState,
          geolocation: 'denied',
        };
      } else if (status === 'unavailable') {
        this.permissionState = {
          ...this.permissionState,
          geolocation: 'unavailable',
        };
      } else if (status === 'locked') {
        this.permissionState = {
          ...this.permissionState,
          geolocation: 'granted',
        };
      }
    }
    if (accuracyMeters === null) {
      this.accuracyMeters = null;
    } else if (Number.isFinite(accuracyMeters) && accuracyMeters >= 0) {
      this.accuracyMeters = accuracyMeters;
    }
    const state = this.getState();
    this.onStateChange?.(state);
    return state;
  }

  syncPose({
    floor,
    x,
    y,
    z,
    heading,
    source,
    headingSource,
    resetDrift = false,
  } = {}) {
    if (floor === 1 || floor === 2) {
      this.floor = floor;
    }
    if (Number.isFinite(x)) {
      this.x = cleanZero(x);
    }
    if (Number.isFinite(y)) {
      this.y = cleanZero(y);
    }
    if (Number.isFinite(z)) {
      this.z = cleanZero(z);
    }
    if (Number.isFinite(heading)) {
      this.heading = normalizeAngle(heading);
    }
    if (typeof source === 'string' && source) {
      this.source = source;
      if (VALID_HEADING_SOURCES.has(source)) {
        this.headingSource = source;
      }
    }
    if (typeof headingSource === 'string' && VALID_HEADING_SOURCES.has(headingSource)) {
      this.headingSource = headingSource;
    }
    if (resetDrift === true) {
      this.driftMeters = 0;
    }
    return this.getState();
  }

  async requestSensorPermission(sensorEnv = globalThis) {
    const env = sensorEnv ?? globalThis;
    this._sensorEnv = env;
    const isInsecure = Boolean(
      env?.isSecureContext === false || env?.window?.isSecureContext === false
    );
    this._insecureContext = isInsecure;

    if (isInsecure) {
      this.mode = 'anchor_only';
      this._lastPermissionReason = 'insecure_context';
      this._detachListeners();
      this.permissionState = {
        ...this.permissionState,
        motion: 'denied',
        orientation: 'denied',
      };
      this.onStateChange?.(this.getState());
      return {
        granted: false,
        mode: 'anchor_only',
        reason: 'insecure_context',
      };
    }

    const motionEvent = env?.DeviceMotionEvent;
    const orientationEvent = env?.DeviceOrientationEvent;

    if (
      typeof env?.window === 'undefined' ||
      typeof motionEvent === 'undefined'
    ) {
      this.mode = 'anchor_only';
      this._lastPermissionReason = 'sensors_unavailable';
      this._detachListeners();
      this.permissionState = {
        ...this.permissionState,
        motion: 'unavailable',
        orientation:
          typeof orientationEvent === 'undefined'
            ? 'unavailable'
            : this.permissionState.orientation,
      };
      this.onStateChange?.(this.getState());
      return {
        granted: false,
        mode: 'anchor_only',
        reason: 'sensors_unavailable',
      };
    }

    const hasMotionReq = typeof motionEvent.requestPermission === 'function';
    const hasOrientationReq =
      typeof orientationEvent?.requestPermission === 'function';

    if (hasMotionReq || hasOrientationReq) {
      try {
        // Initiate all available iOS permission requests synchronously within the click gesture.
        const motionPromise = hasMotionReq
          ? Promise.resolve(motionEvent.requestPermission())
          : Promise.resolve('implicit');
        const orientationPromise = hasOrientationReq
          ? Promise.resolve(orientationEvent.requestPermission())
          : Promise.resolve(
              typeof orientationEvent === 'undefined'
                ? 'unavailable'
                : 'implicit'
            );

        const [motionRes, orientationRes] = await Promise.all([
          motionPromise,
          orientationPromise,
        ]);

        const motionState =
          motionRes === 'granted'
            ? 'granted'
            : motionRes === 'implicit'
              ? 'implicit'
              : 'denied';
        const orientationState =
          orientationRes === 'granted'
            ? 'granted'
            : orientationRes === 'implicit' || orientationRes === 'unavailable'
              ? orientationRes
              : 'denied';

        this.permissionState = {
          ...this.permissionState,
          motion: motionState,
          orientation: orientationState,
        };

        const motionGranted =
          motionState === 'granted' || motionState === 'implicit';
        const orientationGranted =
          !hasOrientationReq || orientationState === 'granted';

        if (!motionGranted || !orientationGranted) {
          this.mode = 'anchor_only';
          this._lastPermissionReason = 'permission_denied';
          this._detachListeners();
          this.onStateChange?.(this.getState());
          return {
            granted: false,
            mode: 'anchor_only',
            reason: 'permission_denied',
          };
        }

        this.mode = 'imu';
        this._lastPermissionReason = 'granted';
        if (this.active) {
          this._attachListeners(env);
        }
        this.onStateChange?.(this.getState());
        return {
          granted: true,
          mode: 'imu',
          reason: 'granted',
        };
      } catch {
        this.mode = 'anchor_only';
        this._lastPermissionReason = 'permission_denied';
        this._detachListeners();
        this.permissionState = {
          ...this.permissionState,
          motion: hasMotionReq ? 'denied' : this.permissionState.motion,
          orientation: hasOrientationReq
            ? 'denied'
            : this.permissionState.orientation,
        };
        this.onStateChange?.(this.getState());
        return {
          granted: false,
          mode: 'anchor_only',
          reason: 'permission_denied',
        };
      }
    }

    this.mode = 'imu';
    this._lastPermissionReason = 'implicit';
    this.permissionState = {
      ...this.permissionState,
      motion: 'implicit',
      orientation:
        typeof orientationEvent === 'undefined' ? 'unavailable' : 'implicit',
    };
    if (this.active) {
      this._attachListeners(env);
    }
    this.onStateChange?.(this.getState());
    return {
      granted: true,
      mode: 'imu',
      reason: 'implicit',
    };
  }

  _tryConsumeStepCooldown(timestampMs) {
    const domain = timestampMs < 1e11 ? 'rel' : 'epoch';
    const wallNow = Date.now();

    if (this._lastStepTs === null) {
      this._lastStepTs = timestampMs;
      this._stepClockDomain = domain;
      this._lastStepWallMs = wallNow;
      return true;
    }

    if (domain === this._stepClockDomain && timestampMs >= this._lastStepTs) {
      if (timestampMs - this._lastStepTs < this.cooldownMs) {
        return false;
      }
      this._lastStepTs = timestampMs;
      this._stepClockDomain = domain;
      this._lastStepWallMs = wallNow;
      return true;
    }

    if (wallNow - this._lastStepWallMs < this.cooldownMs) {
      return false;
    }

    this._lastStepTs = timestampMs;
    this._stepClockDomain = domain;
    this._lastStepWallMs = wallNow;
    return true;
  }

  processAccelerometerSample(ax, ay, az, timestampMs = Date.now()) {
    if (
      !this.active ||
      this.mode === 'anchor_only' ||
      !Number.isFinite(ax) ||
      !Number.isFinite(ay) ||
      !Number.isFinite(az) ||
      !Number.isFinite(timestampMs)
    ) {
      return null;
    }

    const magG = Math.hypot(ax, ay, az) / this.gravity;
    if (
      magG >= this.stepThresholdG &&
      this._tryConsumeStepCooldown(timestampMs)
    ) {
      return this.stepForward();
    }

    return null;
  }

  processLinearAccelerationSample(ax, ay, az, timestampMs = Date.now()) {
    if (
      !this.active ||
      this.mode === 'anchor_only' ||
      !Number.isFinite(ax) ||
      !Number.isFinite(ay) ||
      !Number.isFinite(az) ||
      !Number.isFinite(timestampMs)
    ) {
      return null;
    }

    const linMag = Math.hypot(ax, ay, az);
    if (
      linMag >= this.linearStepThresholdMs2 &&
      this._tryConsumeStepCooldown(timestampMs)
    ) {
      return this.stepForward();
    }

    return null;
  }

  processGyroscopeSample(alphaDeg) {
    if (
      !this.active ||
      this.mode === 'anchor_only' ||
      !Number.isFinite(alphaDeg)
    ) {
      return this.heading;
    }

    if (this._lastAlphaDeg === null) {
      this._lastAlphaDeg = alphaDeg;
      return this.heading;
    }

    const deltaDeg =
      ((((alphaDeg - this._lastAlphaDeg + 540) % 360) + 360) % 360) - 180;
    this._lastAlphaDeg = alphaDeg;
    this.headingSource = 'gyro';
    this.updateHeading(deltaDeg * DEG_TO_RAD);
    return this.heading;
  }

  processOrientationEvent(event, nowMs = Date.now()) {
    if (!this.active || this.mode === 'anchor_only' || !event) {
      return this.heading;
    }

    if (
      this._lastAbsSensorAt !== null &&
      nowMs >= this._lastAbsSensorAt &&
      nowMs - this._lastAbsSensorAt < 1000
    ) {
      return this.heading;
    }

    const info = extractCompassHeadingFromDeviceOrientation(event);
    if (!info) {
      return this.heading;
    }

    if (info.absolute === true && Number.isFinite(info.compassDeg)) {
      const bearing = this.geoAnchor?.storeBearingDeg ?? 0;
      const targetYaw = compassDegToStoreYaw(info.compassDeg, bearing);
      if (!this._hasAbsoluteHeading) {
        this.heading = targetYaw;
        this._hasAbsoluteHeading = true;
      } else {
        this.heading = normalizeAngle(
          this.heading + 0.35 * shortestAngleDiff(this.heading, targetYaw)
        );
      }
      this._lastAbsCompassAt = nowMs;
      this.headingSource = 'compass';
      const state = this.getState();
      this.onHeadingChange?.(state);
      this.onStateChange?.(state);
      return this.heading;
    }

    if (
      this._lastAbsCompassAt !== null &&
      nowMs >= this._lastAbsCompassAt &&
      nowMs - this._lastAbsCompassAt < 1000
    ) {
      return this.heading;
    }

    if (Number.isFinite(info.alphaDeg)) {
      return this.processGyroscopeSample(info.alphaDeg);
    }

    return this.heading;
  }

  processAbsoluteOrientationQuaternion(quat, nowMs = Date.now()) {
    if (!this.active || this.mode === 'anchor_only') {
      return this.heading;
    }

    const info = extractCompassHeadingFromQuaternion(quat);
    if (!info || !Number.isFinite(info.compassDeg)) {
      return this.heading;
    }

    const bearing = this.geoAnchor?.storeBearingDeg ?? 0;
    const targetYaw = compassDegToStoreYaw(info.compassDeg, bearing);

    this._lastAbsSensorAt = nowMs;
    if (!this._hasAbsoluteHeading) {
      this.heading = targetYaw;
      this._hasAbsoluteHeading = true;
    } else {
      this.heading = normalizeAngle(
        this.heading + 0.35 * shortestAngleDiff(this.heading, targetYaw)
      );
    }
    this.headingSource = 'abs_sensor';

    const state = this.getState();
    this.onHeadingChange?.(state);
    this.onStateChange?.(state);
    return this.heading;
  }

  updateHeading(deltaRad) {
    if (Number.isFinite(deltaRad)) {
      this.heading = normalizeAngle(this.heading + deltaRad);
      const state = this.getState();
      this.onHeadingChange?.(state);
      this.onStateChange?.(state);
    }
    return this.heading;
  }

  stepForward() {
    const prevX = this.x;
    const prevZ = this.z;
    const rawX = prevX + -Math.sin(this.heading) * this.strideMeters;
    const rawZ = prevZ + -Math.cos(this.heading) * this.strideMeters;

    const clamped = this._clampPosition(this.floor, rawX, rawZ);
    this.x = clamped.x;
    this.z = clamped.z;

    this.stepCount += 1;
    const actualDisplacement = Math.hypot(this.x - prevX, this.z - prevZ);
    this.driftMeters = Number(
      (this.driftMeters + actualDisplacement).toFixed(6)
    );
    if (this.mode === 'imu' && this.source !== 'gps+imu') {
      this.source = 'imu';
    }

    const state = this.getState();
    this.onStep?.(state);
    this.onStateChange?.(state);
    return state;
  }

  processGpsUpdate({
    lat,
    lon,
    accuracy,
    heading = null,
    speed = null,
    timestamp = Date.now(),
  } = {}) {
    const validTs = Number.isFinite(timestamp) ? timestamp : Date.now();
    const validAcc =
      Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null;

    if (!this.geoAnchor) {
      this.accuracyMeters = validAcc;
      this.gpsStatus =
        validAcc !== null &&
        validAcc > 0 &&
        validAcc <= this.maxUsableGpsAccuracyMeters
          ? 'locked'
          : 'degraded';
      this.lastGpsAt = validTs;
      this.lastGpsWeight = 0;
      this.permissionState = {
        ...this.permissionState,
        geolocation: 'granted',
      };
      const state = this.getState();
      this.onStateChange?.(state);
      return {
        applied: false,
        reason: 'no_geo_anchor',
        state,
      };
    }

    const proj = projectGpsToStore(lat, lon, heading, this.geoAnchor);
    if (!proj) {
      return {
        applied: false,
        reason: 'invalid_coordinates',
        state: this.getState(),
      };
    }

    const w = computeGpsTrustWeight(accuracy, this.driftMeters, {
      maxUsableAccuracyM: this.maxUsableGpsAccuracyMeters,
    });

    this.accuracyMeters = validAcc;
    this.lastGpsAt = validTs;
    this.lastGpsWeight = w;
    this.permissionState = {
      ...this.permissionState,
      geolocation: 'granted',
    };

    if (w <= 0) {
      this.gpsStatus = 'degraded';
      this.source = this.mode === 'imu' ? 'imu' : 'anchor_only';
      const state = this.getState();
      this.onStateChange?.(state);
      return {
        applied: false,
        reason: 'low_accuracy',
        weight: 0,
        state,
      };
    }

    const nx = this.x + w * (proj.x - this.x);
    const nz = this.z + w * (proj.z - this.z);
    const clamped = this._clampPosition(this.floor, nx, nz);
    this.x = clamped.x;
    this.z = clamped.z;
    this.driftMeters = Number((this.driftMeters * (1 - w)).toFixed(4));

    let headingUpdated = false;
    const speedOk = Number.isFinite(speed) ? speed >= 0.5 : true;
    if (
      proj.heading !== null &&
      speedOk &&
      (this.headingSource === 'manual' || this.headingSource === 'gps')
    ) {
      const wHeading = Math.min(0.65, w);
      this.heading = normalizeAngle(
        this.heading + wHeading * shortestAngleDiff(this.heading, proj.heading)
      );
      this.headingSource = 'gps';
      headingUpdated = true;
    }

    this.source = w >= 0.7 ? 'gps' : 'gps+imu';
    this.gpsStatus = 'locked';

    const state = this.getState();
    if (headingUpdated) {
      this.onHeadingChange?.(state);
    }
    this.onStateChange?.(state);
    return {
      applied: true,
      weight: w,
      projected: proj,
      state,
    };
  }

  reanchor({
    floor,
    x,
    y,
    z,
    heading,
    source = 'visual',
    headingSource = null,
  } = {}) {
    if (floor === 1 || floor === 2) {
      this.floor = floor;
    }
    const nextX = finiteOrDefault(x, this.x);
    const nextZ = finiteOrDefault(z, this.z);
    const clamped = this._clampPosition(this.floor, nextX, nextZ);
    this.x = clamped.x;
    this.z = clamped.z;
    if (Number.isFinite(y)) {
      this.y = cleanZero(y);
    }
    if (Number.isFinite(heading)) {
      this.heading = normalizeAngle(heading);
    }
    this.driftMeters = 0;
    this.stepCount = 0;
    this._lastStepTs = null;
    this._stepClockDomain = null;
    this._lastStepWallMs = 0;
    this._lastAlphaDeg = null;

    const nextSource = typeof source === 'string' && source ? source : 'visual';
    this.source = nextSource;
    if (
      typeof headingSource === 'string' &&
      VALID_HEADING_SOURCES.has(headingSource)
    ) {
      this.headingSource = headingSource;
    } else if (nextSource === 'gps') {
      this.headingSource = 'gps';
    } else if (nextSource === 'qr') {
      this.headingSource = 'qr';
    } else if (nextSource === 'manual') {
      this.headingSource = 'manual';
    } else if (nextSource === 'imu') {
      this.headingSource = 'gyro';
    } else {
      this.headingSource = 'visual';
    }

    const state = this.getState();
    this.onHeadingChange?.(state);
    this.onStateChange?.(state);
    return state;
  }
}

export function getSensorPermissionGuidance(diagnosticsOrReason, opts = {}) {
  const diag =
    diagnosticsOrReason && typeof diagnosticsOrReason === 'object'
      ? diagnosticsOrReason
      : null;
  const rawReason =
    typeof diagnosticsOrReason === 'string'
      ? diagnosticsOrReason
      : (diag?.lastPermissionReason ?? null);
  const gpsStatus =
    typeof opts?.gpsStatus === 'string'
      ? opts.gpsStatus
      : (diag?.gpsStatus ?? 'idle');
  const isSecureContext =
    typeof opts?.isSecureContext === 'boolean'
      ? opts.isSecureContext
      : diag?.insecureContext === true
        ? false
        : true;

  const effectiveReason =
    isSecureContext === false ? 'insecure_context' : rawReason;

  if (effectiveReason === 'insecure_context') {
    const nextSteps = [
      'Open StorePilot over HTTPS (or localhost) to unlock mobile GPS, IMU sensors, and Camera.',
    ];
    if (gpsStatus === 'denied') {
      nextSteps.push(
        'Enter Entrance Lat/Lon manually below or switch to HTTPS to allow GPS and QR/Camera re-anchor.'
      );
    } else {
      nextSteps.push(
        'Enter Entrance Lat/Lon manually below or use Re-anchor via QR/Camera once on HTTPS.'
      );
    }
    return {
      severity: 'error',
      code: 'insecure_context',
      title: 'HTTPS Required for Mobile Sensors',
      message:
        'Mobile motion sensors, GPS, and camera require a secure HTTPS (or localhost) connection. Running in anchor_only mode.',
      nextSteps,
      canRetrySensors: false,
      showQrFallback: true,
    };
  }

  if (effectiveReason === 'permission_denied') {
    const nextSteps = [
      'On iOS Safari / App: open Settings > Safari (or App Permissions) and allow Motion & Orientation Access, then tap Retry Sensors & GPS.',
    ];
    let message =
      'Motion & Orientation permission was denied, so step and compass tracking are paused in anchor_only mode.';
    let title = 'Motion & Orientation Access Denied';
    let code = 'permission_denied';

    if (gpsStatus === 'denied') {
      code = 'imu_and_gps_denied';
      title = 'Motion & GPS Permissions Denied';
      message =
        'Both Motion & Orientation and GPS Location access were denied. Enter Entrance coordinates manually or re-anchor indoors.';
      nextSteps.push(
        'Allow Location access for your browser/app in device Settings, or enter Entrance Lat/Lon manually below.'
      );
    } else if (gpsStatus === 'unavailable' || gpsStatus === 'degraded') {
      message += ' Indoor GPS is also weak or unavailable.';
    }
    nextSteps.push('Or tap Re-anchor via QR/Camera to snap your store position.');

    return {
      severity: 'warn',
      code,
      title,
      message,
      nextSteps,
      canRetrySensors: true,
      showQrFallback: true,
    };
  }

  if (effectiveReason === 'sensors_unavailable') {
    const nextSteps = [];
    let code = 'sensors_unavailable';
    let title = 'Motion Sensors Unavailable';
    let message =
      'This device or browser does not expose motion sensors. StorePilot is running in anchor_only mode.';

    if (gpsStatus === 'denied') {
      code = 'sensors_unavailable_gps_denied';
      title = 'Sensors Unavailable & GPS Denied';
      message =
        'Motion sensors are unavailable and GPS permission is blocked in browser/app Settings.';
      nextSteps.push(
        'Allow Location permission in browser/device Settings or enter Entrance Lat/Lon manually below.'
      );
    } else if (gpsStatus === 'unavailable' || gpsStatus === 'degraded') {
      message += ' Indoor GPS is currently weak or unavailable.';
    }
    nextSteps.push(
      'Tap Re-anchor via QR/Camera anytime to set your indoor position.'
    );

    return {
      severity: 'warn',
      code,
      title,
      message,
      nextSteps,
      canRetrySensors: false,
      showQrFallback: true,
    };
  }

  if (gpsStatus === 'denied') {
    return {
      severity: 'warn',
      code: 'gps_denied',
      title: 'Location (GPS) Permission Denied',
      message:
        'GPS permission is blocked in browser or app Settings. Enter Entrance coordinates manually or re-anchor with QR/Camera.',
      nextSteps: [
        'Enable Location Services for your browser/app in device Settings and tap Retry Sensors & GPS.',
        'Or enter Entrance Lat/Lon manually below, or tap Re-anchor via QR/Camera.',
      ],
      canRetrySensors: true,
      showQrFallback: true,
    };
  }

  if (gpsStatus === 'unavailable' || gpsStatus === 'degraded') {
    return {
      severity: 'warn',
      code: gpsStatus === 'unavailable' ? 'gps_unavailable' : 'gps_degraded',
      title:
        gpsStatus === 'unavailable'
          ? 'GPS Signal Unavailable'
          : 'Weak Indoor GPS Signal',
      message:
        'Indoor GPS signal is weak or unavailable. IMU tracking continues if active, or you can re-anchor via QR/Camera.',
      nextSteps: [
        'Step near an entrance/window and tap Retry Sensors & GPS, or tap Re-anchor via QR/Camera.',
      ],
      canRetrySensors: true,
      showQrFallback: true,
    };
  }

  if (effectiveReason === 'granted' || effectiveReason === 'implicit') {
    return {
      severity: 'ok',
      code: effectiveReason,
      title: 'Sensors Active',
      message: 'Motion and orientation sensors are enabled.',
      nextSteps: [],
      canRetrySensors: false,
      showQrFallback: false,
    };
  }

  return {
    severity: 'info',
    code: 'idle',
    title: 'Sensors Ready',
    message:
      'Enable Sensors or Set GPS Entrance to calibrate live indoor positioning.',
    nextSteps: [
      'Tap Retry Sensors & GPS to request permissions, or use Re-anchor via QR/Camera.',
    ],
    canRetrySensors: true,
    showQrFallback: true,
  };
}

export default PdrTracker;
