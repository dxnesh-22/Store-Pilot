import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GEO_ANCHOR_STORAGE_KEY,
  DEFAULT_ENTRANCE_ANCHOR,
  EARTH_RADIUS_METERS,
  DEG_TO_RAD,
  RAD_TO_DEG,
  normalizeAngle,
  shortestAngleDiff,
  wrapDeg360,
  compassDegToStoreYaw,
  storeYawToCompassDeg,
  normalizeGeoAnchor,
  readGeoAnchor,
  writeGeoAnchor,
  clearGeoAnchor,
  projectGpsToStore,
  projectStoreToGps,
  calibrateEntranceGeoAnchor,
  extractCompassHeadingFromDeviceOrientation,
  extractCompassHeadingFromQuaternion,
  computeGpsTrustWeight,
  PdrTracker,
} from '../assets/js/pdr.js';

// ---------------------------------------------------------------------------
// Test Helpers & Mocks
// ---------------------------------------------------------------------------

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  return {
    getItem(k) {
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
    rawMap: map,
  };
}

function createMockWindow() {
  const listeners = new Map();
  return {
    isSecureContext: true,
    listeners,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
  };
}

function assertClose(actual, expected, tol = 1e-6, message = '') {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tol,
    `${message ? `${message}: ` : ''}expected ${expected} ± ${tol}, got ${actual}`
  );
}

function offsetLatLon(originLat, originLon, dNorthMeters, dEastMeters) {
  const lat = originLat + (dNorthMeters / EARTH_RADIUS_METERS) * RAD_TO_DEG;
  const cosLat = Math.cos(originLat * DEG_TO_RAD);
  const lon = originLon + (dEastMeters / (EARTH_RADIUS_METERS * cosLat)) * RAD_TO_DEG;
  return { lat, lon };
}

// ---------------------------------------------------------------------------
// 1. Geo-Anchor Normalization & localStorage Persistence
// ---------------------------------------------------------------------------

test('GeoAnchor normalization & localStorage persistence: valid, invalid, and clear round-trips', () => {
  assert.equal(GEO_ANCHOR_STORAGE_KEY, 'sp_geo_anchor_v1');
  assert.deepEqual(DEFAULT_ENTRANCE_ANCHOR, { x: 0.0, z: 2.65 });

  // Valid normalization & defaults
  const norm = normalizeGeoAnchor({
    originLat: 12.9716,
    originLon: 77.5946,
    storeBearingDeg: -90,
  });
  assert.deepEqual(norm, {
    originLat: 12.9716,
    originLon: 77.5946,
    storeBearingDeg: 270,
    anchorX: 0.0,
    anchorZ: 2.65,
    floor: 1,
    calibratedAt: null,
  });

  // Boundary lat/lon accepted; out-of-range or non-finite rejected
  assert.ok(normalizeGeoAnchor({ originLat: -90, originLon: 180 }));
  assert.ok(normalizeGeoAnchor({ originLat: 90, originLon: -180 }));
  for (const bad of [
    null,
    undefined,
    {},
    { originLat: NaN, originLon: 77.5 },
    { originLat: 12.9, originLon: Infinity },
    { originLat: 90.001, originLon: 0 },
    { originLat: -90.001, originLon: 0 },
    { originLat: 0, originLon: 180.001 },
    { originLat: 0, originLon: -180.001 },
  ]) {
    assert.equal(normalizeGeoAnchor(bad), null);
  }

  // Persistence round-trip with mock localStorage
  const storage = createMockStorage();
  assert.equal(readGeoAnchor(storage), null);

  assert.equal(writeGeoAnchor({ originLat: 999, originLon: 0 }, storage), null);
  assert.equal(storage.getItem(GEO_ANCHOR_STORAGE_KEY), null);

  const saved = writeGeoAnchor(
    {
      originLat: 12.9716,
      originLon: 77.5946,
      storeBearingDeg: 405,
      anchorX: 0.0,
      anchorZ: 2.65,
      floor: 2,
      calibratedAt: 1765878729000,
    },
    storage
  );
  assert.equal(saved.storeBearingDeg, 45);
  assert.equal(saved.floor, 2);
  assert.deepEqual(readGeoAnchor(storage), saved);

  // Corrupted JSON or invalid stored payload returns null gracefully
  storage.setItem(GEO_ANCHOR_STORAGE_KEY, '{bad-json');
  assert.equal(readGeoAnchor(storage), null);
  storage.setItem(GEO_ANCHOR_STORAGE_KEY, JSON.stringify({ originLat: 200, originLon: 10 }));
  assert.equal(readGeoAnchor(storage), null);

  writeGeoAnchor({ originLat: 12.9716, originLon: 77.5946, storeBearingDeg: 90 }, storage);
  clearGeoAnchor(storage);
  assert.equal(readGeoAnchor(storage), null);
});

// ---------------------------------------------------------------------------
// 2. GPS <-> Store Coordinate Projection & Entrance Calibration
// ---------------------------------------------------------------------------

test('projectGpsToStore & exact inverse projectStoreToGps across 0, 90, 180, 270 deg store bearings', () => {
  const originLat = 12.9716;
  const originLon = 77.5946;

  const bearingCases = [
    { bearing: 0, dNorth: 3.0, dEast: 1.5, expX: 1.5, expZ: 2.65 - 3.0, compassDeg: 0, expYaw: 0 },
    { bearing: 90, dNorth: 1.5, dEast: 3.0, expX: -1.5, expZ: 2.65 - 3.0, compassDeg: 0, expYaw: Math.PI / 2 },
    { bearing: 180, dNorth: -3.0, dEast: -1.5, expX: 1.5, expZ: 2.65 - 3.0, compassDeg: 90, expYaw: Math.PI / 2 },
    { bearing: 270, dNorth: -1.5, dEast: -3.0, expX: -1.5, expZ: 2.65 - 3.0, compassDeg: 0, expYaw: -Math.PI / 2 },
  ];

  for (const tc of bearingCases) {
    const anchor = normalizeGeoAnchor({
      originLat,
      originLon,
      storeBearingDeg: tc.bearing,
    });

    // Origin maps directly to entrance (0.0, 2.65)
    const atOrigin = projectGpsToStore(originLat, originLon, tc.bearing, anchor);
    assertClose(atOrigin.x, 0.0, 1e-6, `bearing=${tc.bearing} origin x`);
    assertClose(atOrigin.z, 2.65, 1e-6, `bearing=${tc.bearing} origin z`);
    assertClose(atOrigin.heading, 0, 1e-6, `bearing=${tc.bearing} origin heading`);
    assertClose(atOrigin.distanceFromEntranceMeters, 0, 1e-6);

    // Offset GPS projects accurately and round-trips via projectStoreToGps
    const { lat, lon } = offsetLatLon(originLat, originLon, tc.dNorth, tc.dEast);
    const proj = projectGpsToStore(lat, lon, tc.compassDeg, anchor);
    assertClose(proj.x, tc.expX, 1e-4, `bearing=${tc.bearing} proj.x`);
    assertClose(proj.z, tc.expZ, 1e-4, `bearing=${tc.bearing} proj.z`);
    assertClose(
      Math.abs(shortestAngleDiff(proj.heading, tc.expYaw)),
      0,
      1e-6,
      `bearing=${tc.bearing} proj.heading`
    );

    const inv = projectStoreToGps(proj.x, proj.z, proj.heading, anchor);
    assertClose(inv.lat, lat, 1e-8, `bearing=${tc.bearing} inv.lat`);
    assertClose(inv.lon, lon, 1e-8, `bearing=${tc.bearing} inv.lon`);
    assertClose(inv.headingDeg, tc.compassDeg, 1e-5, `bearing=${tc.bearing} inv.headingDeg`);
  }

  // Invalid coordinate/anchor inputs return null
  const validAnchor = normalizeGeoAnchor({ originLat, originLon, storeBearingDeg: 0 });
  assert.equal(projectGpsToStore(NaN, originLon, 0, validAnchor), null);
  assert.equal(projectGpsToStore(95, originLon, 0, validAnchor), null);
  assert.equal(projectGpsToStore(originLat, -185, 0, validAnchor), null);
  assert.equal(projectGpsToStore(originLat, originLon, 0, null), null);
});

test('calibrateEntranceGeoAnchor maps current GPS + heading to entrance (0.0, 2.65)', () => {
  const lat = 37.7749;
  const lon = -122.4194;

  // Facing directly into store (currentStoreYaw = 0) with compass = 123° -> storeBearingDeg = 123°
  const cal0 = calibrateEntranceGeoAnchor({
    lat,
    lon,
    compassHeadingDeg: 123,
    currentStoreYaw: 0,
    nowMs: 1000,
  });
  assert.equal(cal0.storeBearingDeg, 123);
  assert.equal(cal0.anchorX, 0.0);
  assert.equal(cal0.anchorZ, 2.65);
  const p0 = projectGpsToStore(lat, lon, 123, cal0);
  assertClose(p0.x, 0.0, 1e-6);
  assertClose(p0.z, 2.65, 1e-6);
  assertClose(p0.heading, 0, 1e-6);

  // Facing store West (+pi/2) while compass reads 45° -> storeBearingDeg = 135°
  const calWest = calibrateEntranceGeoAnchor({
    lat,
    lon,
    compassHeadingDeg: 45,
    currentStoreYaw: Math.PI / 2,
    nowMs: 2000,
  });
  assertClose(calWest.storeBearingDeg, 135, 1e-6);
  const pWest = projectGpsToStore(lat, lon, 45, calWest);
  assertClose(pWest.x, 0.0, 1e-6);
  assertClose(pWest.z, 2.65, 1e-6);
  assertClose(pWest.heading, Math.PI / 2, 1e-6);

  // Null compass heading falls back cleanly
  const calNull = calibrateEntranceGeoAnchor({ lat, lon, compassHeadingDeg: null, nowMs: 3000 });
  assert.equal(calNull.storeBearingDeg, 0);
});

// ---------------------------------------------------------------------------
// 3. Accuracy-Weighted GPS + IMU/PDR Fusion
// ---------------------------------------------------------------------------

test('computeGpsTrustWeight: high-accuracy trust, smooth taper across 8..25m, and zero weight >= 25m', () => {
  assert.equal(computeGpsTrustWeight(NaN), 0);
  assert.equal(computeGpsTrustWeight(0), 0);
  assert.equal(computeGpsTrustWeight(-3), 0);
  assert.equal(computeGpsTrustWeight(25), 0);
  assert.equal(computeGpsTrustWeight(40), 0);

  const w3 = computeGpsTrustWeight(3, 0);
  const w5 = computeGpsTrustWeight(5, 0);
  const w12 = computeGpsTrustWeight(12, 0);
  const w19 = computeGpsTrustWeight(19, 0);
  const w22 = computeGpsTrustWeight(22, 0);

  assertClose(w3, 0.8, 0.03, 'acc=3m');
  assertClose(w5, 0.59, 0.03, 'acc=5m');
  assertClose(w12, 0.2, 0.03, 'acc=12m');
  assert.ok(w22 > 0 && w22 < 0.04, `acc=22m should taper below 0.04, got ${w22}`);
  assert.ok(w3 > w5 && w5 > w12 && w12 > w19 && w19 > w22 && w22 > 0);

  // Higher PDR drift increases trust in GPS for the same accuracy
  assert.ok(computeGpsTrustWeight(10, 6) > computeGpsTrustWeight(10, 0));
});

test('PdrTracker.processGpsUpdate: uncalibrated guard, outdoor-to-indoor transition, and degraded fallback', () => {
  const originLat = 12.9716;
  const originLon = 77.5946;
  const anchor = normalizeGeoAnchor({ originLat, originLon, storeBearingDeg: 0 });

  // Uncalibrated tracker returns no_geo_anchor without throwing
  const uncalibrated = new PdrTracker({ anchor: { x: 0, z: 2.65 } });
  const uncalRes = uncalibrated.processGpsUpdate({ lat: originLat, lon: originLon, accuracy: 4 });
  assert.equal(uncalRes.applied, false);
  assert.equal(uncalRes.reason, 'no_geo_anchor');
  assert.equal(uncalRes.state.gpsStatus, 'locked');
  assert.equal(uncalRes.state.accuracyMeters, 4);

  // Calibrated tracker starting near entrance, accumulating IMU drift
  const tracker = new PdrTracker({
    anchor: { x: 0, z: 2.65, heading: 0 },
    geoAnchor: anchor,
    strideMeters: 0.72,
  });
  tracker.start();
  tracker.stepForward(); // x=0, z=1.93, drift=0.72

  // 1) Outdoor-to-indoor transition with high-accuracy GPS (acc = 3m, weight >= 0.7)
  const target1 = offsetLatLon(originLat, originLon, 2.0, 1.0); // store (1.0, 0.65)
  const resHigh = tracker.processGpsUpdate({
    lat: target1.lat,
    lon: target1.lon,
    accuracy: 3,
    heading: 90,
    speed: 1.2,
    timestamp: 1000,
  });
  assert.equal(resHigh.applied, true);
  assert.ok(resHigh.weight >= 0.7);
  assert.equal(resHigh.state.source, 'gps');
  assert.equal(resHigh.state.gpsStatus, 'locked');
  assert.ok(resHigh.state.driftMeters < 0.72, 'GPS fix should reduce driftMeters');
  assert.ok(resHigh.state.x > 0.7 && resHigh.state.x <= 1.0);
  assert.ok(resHigh.state.z < 1.93 && resHigh.state.z >= 0.65);

  // 2) Moderate accuracy inside doorway (acc = 12m -> gps+imu blend)
  const target2 = offsetLatLon(originLat, originLon, 4.0, -1.0);
  const resMid = tracker.processGpsUpdate({
    lat: target2.lat,
    lon: target2.lon,
    accuracy: 12,
    timestamp: 2000,
  });
  assert.equal(resMid.applied, true);
  assert.ok(resMid.weight > 0 && resMid.weight < 0.7);
  assert.equal(resMid.state.source, 'gps+imu');
  assert.equal(resMid.state.gpsStatus, 'locked');

  // 3) Deep indoor GPS degradation (acc = 30m >= 25m -> weight = 0, falls back to IMU PDR)
  const prevX = resMid.state.x;
  const prevZ = resMid.state.z;
  const resDegraded = tracker.processGpsUpdate({
    lat: target2.lat,
    lon: target2.lon,
    accuracy: 30,
    timestamp: 3000,
  });
  assert.equal(resDegraded.applied, false);
  assert.equal(resDegraded.reason, 'low_accuracy');
  assert.equal(resDegraded.weight, 0);
  assert.equal(resDegraded.state.gpsStatus, 'degraded');
  assert.equal(resDegraded.state.source, 'imu');
  assert.equal(resDegraded.state.x, prevX);
  assert.equal(resDegraded.state.z, prevZ);
});

// ---------------------------------------------------------------------------
// 4. Step Detection, Cooldown & Clock-Safe Timestamp Transitions
// ---------------------------------------------------------------------------

test('Step detection: accelerometer & linear acceleration, cooldown, and clock-safe epoch transition', () => {
  const realDateNow = Date.now;
  let fakeNow = 1_000_000;
  Date.now = () => fakeNow;

  try {
    const tracker = new PdrTracker({
      anchor: { x: 0, z: 2.65, heading: 0 },
      strideMeters: 0.7,
      stepThresholdG: 1.15,
      linearStepThresholdMs2: 1.8,
      cooldownMs: 320,
    });
    tracker.start();

    // Below threshold does not step
    assert.equal(tracker.processAccelerometerSample(0, 9.8, 0, 1000), null);
    assert.equal(tracker.getState().stepCount, 0);

    // Above threshold steps (e.timeStamp small ms = 1200)
    const s1 = tracker.processAccelerometerSample(0, 13.0, 0, 1200);
    assert.ok(s1);
    assert.equal(s1.stepCount, 1);
    assertClose(s1.z, 2.65 - 0.7, 1e-6);

    // Within cooldownMs (< 320ms) rejected for both accel and linear acceleration
    fakeNow += 200;
    assert.equal(tracker.processAccelerometerSample(0, 14.0, 0, 1400), null);
    fakeNow += 50;
    assert.equal(tracker.processLinearAccelerationSample(0, 3.0, 0, 1450), null);
    assert.equal(tracker.getState().stepCount, 1);

    // Linear acceleration triggers after cooldown
    fakeNow += 150;
    const s2 = tracker.processLinearAccelerationSample(0, 2.2, 0, 1600);
    assert.ok(s2);
    assert.equal(s2.stepCount, 2);

    // Clock-safe transition 1: e.timeStamp (1600 ms) -> Date.now() epoch ms after wall-clock cooldown (400ms)
    fakeNow += 400;
    const epochTs = 1765878729000;
    const s3 = tracker.processAccelerometerSample(0, 13.5, 0, epochTs);
    assert.ok(s3);
    assert.equal(s3.stepCount, 3);

    // Clock-safe transition 2: epoch ms -> smaller e.timeStamp (500 ms) after wall-clock cooldown (400ms) must NOT deadlock
    fakeNow += 400;
    const s4 = tracker.processAccelerometerSample(0, 13.5, 0, 500);
    assert.ok(s4, 'Timestamp moving backward across clocks after cooldownMs must recover cleanly');
    assert.equal(s4.stepCount, 4);

    // Cooldown still enforced in the new clock domain
    fakeNow += 150;
    assert.equal(tracker.processAccelerometerSample(0, 13.5, 0, 650), null);
    fakeNow += 250;
    const s5 = tracker.processLinearAccelerationSample(0, 2.5, 0, 900);
    assert.ok(s5);
    assert.equal(s5.stepCount, 5);
  } finally {
    Date.now = realDateNow;
  }
});

// ---------------------------------------------------------------------------
// 5. Angle Wrapping, Cross-Browser Heading Extraction & Sensor Precedence
// ---------------------------------------------------------------------------

test('Angle wrapping helpers: normalizeAngle, shortestAngleDiff, wrapDeg360, compass<->storeYaw', () => {
  assert.ok(Object.is(normalizeAngle(-0), 0));
  assert.equal(normalizeAngle(NaN), 0);
  assertClose(normalizeAngle(Math.PI / 2), Math.PI / 2, 1e-9);
  assertClose(normalizeAngle((3 * Math.PI) / 2), -Math.PI / 2, 1e-9);
  assertClose(normalizeAngle((-3 * Math.PI) / 2), Math.PI / 2, 1e-9);

  assertClose(shortestAngleDiff(Math.PI * 0.9, -Math.PI * 0.9), Math.PI * 0.2, 1e-9);
  assertClose(shortestAngleDiff(-Math.PI * 0.9, Math.PI * 0.9), -Math.PI * 0.2, 1e-9);

  assert.equal(wrapDeg360(-90), 270);
  assert.equal(wrapDeg360(360), 0);
  assert.equal(wrapDeg360(725), 5);
  assert.equal(wrapDeg360(NaN), 0);

  // Store bearing = 90° (Store -Z faces East): Compass 0° (North) = +pi/2 (left of East)
  assertClose(compassDegToStoreYaw(0, 90), Math.PI / 2, 1e-9);
  assertClose(storeYawToCompassDeg(Math.PI / 2, 90), 0, 1e-9);
});

test('extractCompassHeadingFromDeviceOrientation & extractCompassHeadingFromQuaternion', () => {
  // iOS Safari webkitCompassHeading
  const ios = extractCompassHeadingFromDeviceOrientation({
    webkitCompassHeading: 42.5,
    webkitCompassAccuracy: 8,
  });
  assert.equal(ios.absolute, true);
  assert.equal(ios.source, 'compass_webkit');
  assertClose(ios.compassDeg, 42.5, 1e-6);
  assert.equal(ios.accuracyDeg, 8);

  // Android Chrome absolute flat (beta=0, gamma=0) -> wrapDeg360(360 - alpha)
  const androidFlat = extractCompassHeadingFromDeviceOrientation({
    absolute: true,
    alpha: 90,
    beta: 0,
    gamma: 0,
  });
  assert.equal(androidFlat.absolute, true);
  assert.equal(androidFlat.source, 'compass_absolute');
  assertClose(androidFlat.compassDeg, 270, 1e-6);

  // Android Chrome upright portrait (beta=90, gamma=0) -> smooth valid heading
  const androidUpright = extractCompassHeadingFromDeviceOrientation({
    absolute: true,
    alpha: 90,
    beta: 90,
    gamma: 0,
  });
  assert.equal(androidUpright.absolute, true);
  assert.ok(Number.isFinite(androidUpright.compassDeg) && androidUpright.compassDeg >= 0 && androidUpright.compassDeg < 360);

  // Euler singularity near beta = -45° / 135° where v_dev=(0,1,-1) aligns vertically
  for (const beta of [-45, 135]) {
    const sing = extractCompassHeadingFromDeviceOrientation({
      absolute: true,
      alpha: 90,
      beta,
      gamma: 0,
    });
    assert.equal(sing.absolute, true);
    assert.ok(Number.isFinite(sing.compassDeg) && sing.compassDeg >= 0 && sing.compassDeg < 360);
  }

  // Relative orientation fallback
  const rel = extractCompassHeadingFromDeviceOrientation({ absolute: false, alpha: 120 });
  assert.equal(rel.absolute, false);
  assert.equal(rel.compassDeg, null);
  assert.equal(rel.alphaDeg, 120);
  assert.equal(rel.source, 'gyro_relative');

  // Quaternion extraction: identity -> 0° (North); 90° CW around +Z -> 90° (East)
  const qId = extractCompassHeadingFromQuaternion([0, 0, 0, 1]);
  assert.equal(qId.absolute, true);
  assert.equal(qId.source, 'absolute_orientation_sensor');
  assertClose(qId.compassDeg, 0, 1e-6);

  const qEast = extractCompassHeadingFromQuaternion([0, 0, -Math.SQRT1_2, Math.SQRT1_2]);
  assertClose(qEast.compassDeg, 90, 1e-5);

  // Singularity quaternion: +45° pitch around +X aligns v_dev=(0,1,-1) with vertical Z -> fallback still finite
  const s225 = Math.sin(Math.PI / 8);
  const c225 = Math.cos(Math.PI / 8);
  const qSing = extractCompassHeadingFromQuaternion([s225, 0, 0, c225]);
  assert.ok(Number.isFinite(qSing.compassDeg) && qSing.compassDeg >= 0 && qSing.compassDeg < 360);
});

test('PdrTracker heading updates work with geoAnchor === null and enforce <1000ms AbsoluteOrientationSensor precedence', () => {
  const realDateNow = Date.now;
  let fakeNow = 10_000;
  Date.now = () => fakeNow;

  try {
    let headingEvents = 0;
    const tracker = new PdrTracker({
      geoAnchor: null,
      onHeadingChange: () => {
        headingEvents += 1;
      },
    });
    tracker.start();

    // Even with geoAnchor === null, absolute compass events update heading (defaults storeBearingDeg = 0)
    tracker.processOrientationEvent({ webkitCompassHeading: 90 });
    let st = tracker.getState();
    assert.equal(st.headingSource, 'compass');
    assertClose(st.heading, -Math.PI / 2, 1e-6);
    assert.ok(headingEvents >= 1);

    // Subsequent compass sample blends smoothly (0.35 circular blend toward 0°)
    tracker.processOrientationEvent({ webkitCompassHeading: 0 });
    st = tracker.getState();
    assertClose(st.heading, -Math.PI / 2 * 0.65, 1e-4);

    // AbsoluteOrientationSensor sample takes precedence and sets headingSource = 'abs_sensor'
    fakeNow = 11_000;
    tracker.processAbsoluteOrientationQuaternion([0, 0, 0, 1]); // North -> yaw 0
    st = tracker.getState();
    assert.equal(st.headingSource, 'abs_sensor');

    // Within < 1000ms, deviceorientation events are suppressed
    fakeNow = 11_500;
    const headingBeforeSuppression = st.heading;
    tracker.processOrientationEvent({ webkitCompassHeading: 180 });
    st = tracker.getState();
    assert.equal(st.headingSource, 'abs_sensor');
    assertClose(st.heading, headingBeforeSuppression, 1e-9);

    // After >= 1000ms without AbsoluteOrientationSensor, deviceorientation resumes
    fakeNow = 12_100;
    tracker.processOrientationEvent({ webkitCompassHeading: 180 });
    st = tracker.getState();
    assert.equal(st.headingSource, 'compass');
  } finally {
    Date.now = realDateNow;
  }
});

// ---------------------------------------------------------------------------
// 6. Cross-Browser requestSensorPermission (Secure Context, iOS, Android, Desktop)
// ---------------------------------------------------------------------------

test('requestSensorPermission: insecure_context, synchronous iOS Promise.all granted/denied, Android implicit, unavailable', async () => {
  // 1) Insecure context guard
  const trackerInsecure = new PdrTracker();
  const resInsecure = await trackerInsecure.requestSensorPermission({
    isSecureContext: false,
    window: { isSecureContext: false },
    DeviceMotionEvent: {},
  });
  assert.deepEqual(resInsecure, {
    granted: false,
    mode: 'anchor_only',
    reason: 'insecure_context',
  });

  // 2) iOS Safari: both requestPermission() calls MUST be initiated synchronously before first await
  let motionCalls = 0;
  let orientationCalls = 0;
  let resolveMotion;
  let resolveOrientation;
  const iosEnv = {
    isSecureContext: true,
    window: createMockWindow(),
    DeviceMotionEvent: {
      requestPermission() {
        motionCalls += 1;
        return new Promise((r) => {
          resolveMotion = r;
        });
      },
    },
    DeviceOrientationEvent: {
      requestPermission() {
        orientationCalls += 1;
        return new Promise((r) => {
          resolveOrientation = r;
        });
      },
    },
  };
  const trackerIos = new PdrTracker();
  const pending = trackerIos.requestSensorPermission(iosEnv);
  assert.equal(motionCalls, 1, 'DeviceMotionEvent.requestPermission must be invoked synchronously');
  assert.equal(orientationCalls, 1, 'DeviceOrientationEvent.requestPermission must be invoked synchronously');
  resolveMotion('granted');
  resolveOrientation('granted');
  const resIosGranted = await pending;
  assert.deepEqual(resIosGranted, { granted: true, mode: 'imu', reason: 'granted' });
  assert.equal(trackerIos.getState().permissionState.motion, 'granted');
  assert.equal(trackerIos.getState().permissionState.orientation, 'granted');

  // 3) iOS Safari denied
  const trackerIosDenied = new PdrTracker();
  const resIosDenied = await trackerIosDenied.requestSensorPermission({
    isSecureContext: true,
    window: createMockWindow(),
    DeviceMotionEvent: { requestPermission: async () => 'granted' },
    DeviceOrientationEvent: { requestPermission: async () => 'denied' },
  });
  assert.deepEqual(resIosDenied, { granted: false, mode: 'anchor_only', reason: 'permission_denied' });
  assert.equal(trackerIosDenied.getState().permissionState.orientation, 'denied');

  // 4) Android / desktop implicit permission
  const trackerAndroid = new PdrTracker();
  const resAndroid = await trackerAndroid.requestSensorPermission({
    isSecureContext: true,
    window: createMockWindow(),
    DeviceMotionEvent: function MockDeviceMotionEvent() {},
    DeviceOrientationEvent: function MockDeviceOrientationEvent() {},
  });
  assert.deepEqual(resAndroid, { granted: true, mode: 'imu', reason: 'implicit' });
  assert.equal(trackerAndroid.getState().permissionState.motion, 'implicit');

  // 5) Sensors unavailable
  const trackerUnavailable = new PdrTracker();
  const resUnavailable = await trackerUnavailable.requestSensorPermission({
    isSecureContext: true,
    window: createMockWindow(),
  });
  assert.deepEqual(resUnavailable, {
    granted: false,
    mode: 'anchor_only',
    reason: 'sensors_unavailable',
  });
});

// ---------------------------------------------------------------------------
// 7. Walkable Bounds Clamping, syncPose & reanchor()
// ---------------------------------------------------------------------------

test('Walkable bounds clamping in stepForward() & processGpsUpdate(), plus reanchor() reset', () => {
  const originLat = 12.9716;
  const originLon = 77.5946;
  const anchor = normalizeGeoAnchor({ originLat, originLon, storeBearingDeg: 0 });

  // Custom walkableClampFn clamping X to [-2.0, 2.0] and Z to [-1.5, 2.65]
  const tracker = new PdrTracker({
    anchor: { x: 1.8, z: 2.65, heading: -Math.PI / 2 }, // facing +X
    strideMeters: 1.0,
    geoAnchor: anchor,
    walkableClampFn: ({ x, z }) => ({
      x: Math.max(-2.0, Math.min(2.0, x)),
      z: Math.max(-1.5, Math.min(2.65, z)),
    }),
  });
  tracker.start();

  // stepForward() clamps at x = 2.0 and adds actual clamped displacement (0.2m) to driftMeters
  const stepped = tracker.stepForward();
  assertClose(stepped.x, 2.0, 1e-6);
  assertClose(stepped.driftMeters, 0.2, 1e-6);
  assert.equal(stepped.stepCount, 1);

  // processGpsUpdate() far outside store (50m North, 50m East) is clamped inside walkable bounds
  const farGps = offsetLatLon(originLat, originLon, 50, 50);
  const gpsRes = tracker.processGpsUpdate({
    lat: farGps.lat,
    lon: farGps.lon,
    accuracy: 2,
    timestamp: 5000,
  });
  assert.equal(gpsRes.applied, true);
  assert.ok(gpsRes.state.x <= 2.0 && gpsRes.state.x >= -2.0);
  assert.ok(gpsRes.state.z <= 2.65 && gpsRes.state.z >= -1.5);

  // Default bounds clamping when walkableClampFn is omitted
  const defaultBoundsTracker = new PdrTracker({
    anchor: { x: 0, z: -3.1, heading: 0 }, // facing -Z toward minZ = -3.35
    strideMeters: 1.0,
  });
  const clampedDefault = defaultBoundsTracker.stepForward();
  assertClose(clampedDefault.z, -3.35, 1e-6);

  // syncPose updates pose without clobbering stepCount
  tracker.syncPose({ floor: 2, x: -1.2, y: 3.28, z: 0.5, heading: Math.PI / 4 });
  const synced = tracker.getState();
  assert.equal(synced.floor, 2);
  assertClose(synced.x, -1.2, 1e-6);
  assertClose(synced.y, 3.28, 1e-6);
  assertClose(synced.z, 0.5, 1e-6);
  assert.equal(synced.stepCount, 1);

  // reanchor() resets driftMeters = 0, stepCount = 0, source, and headingSource
  const reanchoredQr = tracker.reanchor({
    floor: 1,
    x: 0.0,
    y: 0.0,
    z: 2.65,
    heading: 0.0,
    source: 'qr',
  });
  assert.equal(reanchoredQr.floor, 1);
  assertClose(reanchoredQr.x, 0.0, 1e-6);
  assertClose(reanchoredQr.z, 2.65, 1e-6);
  assert.equal(reanchoredQr.driftMeters, 0);
  assert.equal(reanchoredQr.stepCount, 0);
  assert.equal(reanchoredQr.source, 'qr');
  assert.equal(reanchoredQr.headingSource, 'qr');

  const reanchoredVisual = tracker.reanchor({
    floor: 2,
    x: -1.7,
    y: 3.28,
    z: 0.0,
    heading: Math.PI / 2,
    source: 'visual',
  });
  assert.equal(reanchoredVisual.source, 'visual');
  assert.equal(reanchoredVisual.headingSource, 'visual');
  assert.equal(reanchoredVisual.driftMeters, 0);
  assert.equal(reanchoredVisual.stepCount, 0);
});

// ---------------------------------------------------------------------------
// 8. Gate 2 Regression Tests
// ---------------------------------------------------------------------------

test("Regression: reanchor({ source: 'gps' }) preserves headingSource='gps' for GPS heading fusion & supports explicit override", () => {
  const originLat = 12.9716;
  const originLon = 77.5946;
  const anchor = normalizeGeoAnchor({ originLat, originLon, storeBearingDeg: 0 });

  const tracker = new PdrTracker({
    anchor: { x: 0, z: 2.65, heading: 0 },
    geoAnchor: anchor,
  });

  // Re-anchor with source: 'gps' -> both source and headingSource must be 'gps'
  const reGps = tracker.reanchor({
    floor: 1,
    x: 0.0,
    y: 0.0,
    z: 2.65,
    heading: 0.0,
    source: 'gps',
  });
  assert.equal(reGps.source, 'gps');
  assert.equal(reGps.headingSource, 'gps');

  // Subsequent high-accuracy GPS update with heading=90° & speed>=0.5m/s must fuse heading
  const moved = offsetLatLon(originLat, originLon, 1.0, 0.5);
  const gpsRes = tracker.processGpsUpdate({
    lat: moved.lat,
    lon: moved.lon,
    accuracy: 3,
    heading: 90,
    speed: 1.2,
    timestamp: 1000,
  });
  assert.equal(gpsRes.applied, true);
  assert.equal(gpsRes.state.headingSource, 'gps');
  assert.ok(gpsRes.state.heading < -0.5, `Expected GPS heading to fuse toward -pi/2, got ${gpsRes.state.heading}`);

  // source: 'visual' -> headingSource='visual', and explicit headingSource override takes precedence
  const reVis = tracker.reanchor({ floor: 1, x: 0, y: 0, z: 2.65, heading: 0, source: 'visual' });
  assert.equal(reVis.source, 'visual');
  assert.equal(reVis.headingSource, 'visual');

  const reOverride = tracker.reanchor({
    floor: 1,
    x: 0,
    y: 0,
    z: 2.65,
    heading: 0,
    source: 'visual',
    headingSource: 'manual',
  });
  assert.equal(reOverride.source, 'visual');
  assert.equal(reOverride.headingSource, 'manual');
});

test('Regression: interleaved e.timeStamp <-> Date.now() clocks enforce cooldown without multi-stepping', () => {
  const tracker = new PdrTracker({
    anchor: { x: 0, z: 2.65, heading: 0 },
    strideMeters: 0.72,
    stepThresholdG: 1.15,
    cooldownMs: 320,
  });
  tracker.start();

  for (let i = 0; i < 10; i++) {
    const ts = i % 2 === 0 ? 5000 + i * 20 : 1765878729000 + i * 20;
    tracker.processAccelerometerSample(0, 14.0, 0, ts);
  }
  assert.equal(tracker.getState().stepCount, 1, 'Interleaved clock domains within 180ms must not bypass 320ms cooldown');

  // After cooldownMs elapses in either clock domain, next step succeeds
  const afterCooldown = tracker.processAccelerometerSample(0, 14.0, 0, 5000 + 400);
  assert.ok(afterCooldown);
  assert.equal(afterCooldown.stepCount, 2);
});

test('Regression: anti-meridian / dateline longitude wrapping in projectGpsToStore & projectStoreToGps', () => {
  const anchor = normalizeGeoAnchor({
    originLat: 0,
    originLon: 179.99999,
    storeBearingDeg: 0,
  });

  // -179.99999 is +0.00002 deg (+2.226m) East of +179.99999 across the ±180° dateline
  const proj = projectGpsToStore(0, -179.99999, 0, anchor);
  assert.ok(proj);
  assert.ok(
    Math.abs(proj.eastMeters - 2.226) < 0.1,
    `Expected ~+2.226m East across dateline, got ${proj.eastMeters}`
  );
  assertClose(proj.x, proj.eastMeters, 1e-6);

  // Moving +10m East from +179.99999 wraps longitude into [-180, 180] (negative western hemisphere)
  const inv = projectStoreToGps(10, 2.65, 0, anchor);
  assert.ok(inv.lon >= -180 && inv.lon <= 180, `Wrapped lon out of [-180,180]: ${inv.lon}`);
  assert.ok(inv.lon < 0, `Expected wrapped western-hemisphere lon < 0, got ${inv.lon}`);

  const roundTrip = projectGpsToStore(inv.lat, inv.lon, inv.headingDeg, anchor);
  assertClose(roundTrip.x, 10, 1e-5);
  assertClose(roundTrip.z, 2.65, 1e-5);
});
