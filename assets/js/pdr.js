/**
 * Pure ES module Smartphone IMU Pedestrian Dead Reckoning (PDR) tracker.
 * Zero external runtime dependencies; compatible with modern browsers and Node.js (v24+).
 */

function normalizeAngle(rad) {
  if (!Number.isFinite(rad)) {
    return 0;
  }
  const normalized = Math.atan2(Math.sin(rad), Math.cos(rad));
  return Object.is(normalized, -0) ? 0 : normalized;
}

function finiteOrDefault(value, fallback) {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Object.is(value, -0) ? 0 : value;
}

export class PdrTracker {
  /**
   * @param {Object} [options]
   * @param {{ x?: number, y?: number, z?: number, heading?: number }} [options.anchor]
   * @param {number} [options.strideMeters=0.72]
   * @param {number} [options.stepThresholdG=1.15]
   * @param {number} [options.cooldownMs=320]
   * @param {number} [options.gravity=9.80665]
   * @param {((state: Object) => void) | null} [options.onStep=null]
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

    this.onStep = typeof opts.onStep === 'function' ? opts.onStep : null;
    this.onStateChange =
      typeof opts.onStateChange === 'function' ? opts.onStateChange : null;

    this.x = finiteOrDefault(anchor.x, 0);
    this.y = finiteOrDefault(anchor.y, 0);
    this.z = finiteOrDefault(anchor.z, 0);
    this.heading = normalizeAngle(finiteOrDefault(anchor.heading, 0));
    this.stepCount = 0;
    this.source = 'imu';
    this.driftMeters = 0;
    this.mode = 'imu';
    this.active = false;

    this._lastStepTs = null;
    this._lastAlphaDeg = null;
    this._listenersAttached = false;

    this._handleDeviceMotion = (e) => {
      if (!e || e.accelerationIncludingGravity == null) {
        return;
      }
      const { x: ax, y: ay, z: az } = e.accelerationIncludingGravity;
      const ts =
        typeof e.timeStamp === 'number' &&
        Number.isFinite(e.timeStamp) &&
        e.timeStamp > 0
          ? e.timeStamp
          : Date.now();
      this.processAccelerometerSample(ax, ay, az, ts);
    };

    this._handleDeviceOrientation = (e) => {
      if (!e || e.alpha == null) {
        return;
      }
      this.processGyroscopeSample(e.alpha);
    };
  }

  getState() {
    return {
      x: this.x,
      y: this.y,
      z: this.z,
      heading: this.heading,
      stepCount: this.stepCount,
      source: this.source,
      driftMeters: this.driftMeters,
    };
  }

  _attachListeners() {
    if (
      this._listenersAttached ||
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function'
    ) {
      return;
    }
    window.addEventListener('devicemotion', this._handleDeviceMotion);
    window.addEventListener('deviceorientation', this._handleDeviceOrientation);
    this._listenersAttached = true;
  }

  _detachListeners() {
    if (
      !this._listenersAttached ||
      typeof window === 'undefined' ||
      typeof window.removeEventListener !== 'function'
    ) {
      return;
    }
    window.removeEventListener('devicemotion', this._handleDeviceMotion);
    window.removeEventListener(
      'deviceorientation',
      this._handleDeviceOrientation
    );
    this._listenersAttached = false;
  }

  start() {
    this.active = true;
    if (typeof window !== 'undefined' && this.mode !== 'anchor_only') {
      this._attachListeners();
    }
    return this.getState();
  }

  pause() {
    this.active = false;
    this._detachListeners();
    return this.getState();
  }

  reset(anchor = {}) {
    const nextAnchor = anchor ?? {};
    this.x = finiteOrDefault(nextAnchor.x, 0);
    this.y = finiteOrDefault(nextAnchor.y, 0);
    this.z = finiteOrDefault(nextAnchor.z, 0);
    this.heading = normalizeAngle(finiteOrDefault(nextAnchor.heading, 0));
    this.stepCount = 0;
    this.driftMeters = 0;
    this._lastStepTs = null;
    this._lastAlphaDeg = null;

    const state = this.getState();
    this.onStateChange?.(state);
    return state;
  }

  async requestSensorPermission(sensorEnv = globalThis) {
    if (
      typeof sensorEnv?.window === 'undefined' ||
      typeof sensorEnv?.DeviceMotionEvent === 'undefined'
    ) {
      this.mode = 'anchor_only';
      this._detachListeners();
      return {
        granted: false,
        mode: 'anchor_only',
        reason: 'sensors_unavailable',
      };
    }

    const motionEvent = sensorEnv.DeviceMotionEvent;
    const orientationEvent = sensorEnv.DeviceOrientationEvent;

    if (typeof motionEvent.requestPermission === 'function') {
      try {
        const motionPermission = await motionEvent.requestPermission();
        if (motionPermission !== 'granted') {
          this.mode = 'anchor_only';
          this._detachListeners();
          return {
            granted: false,
            mode: 'anchor_only',
            reason: 'permission_denied',
          };
        }

        if (typeof orientationEvent?.requestPermission === 'function') {
          const orientationPermission =
            await orientationEvent.requestPermission();
          if (orientationPermission !== 'granted') {
            this.mode = 'anchor_only';
            this._detachListeners();
            return {
              granted: false,
              mode: 'anchor_only',
              reason: 'permission_denied',
            };
          }
        }

        this.mode = 'imu';
        if (this.active) {
          this._attachListeners();
        }
        return {
          granted: true,
          mode: 'imu',
          reason: 'granted',
        };
      } catch {
        this.mode = 'anchor_only';
        this._detachListeners();
        return {
          granted: false,
          mode: 'anchor_only',
          reason: 'permission_denied',
        };
      }
    }

    this.mode = 'imu';
    if (this.active) {
      this._attachListeners();
    }
    return {
      granted: true,
      mode: 'imu',
      reason: 'implicit',
    };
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
      (this._lastStepTs === null ||
        timestampMs - this._lastStepTs >= this.cooldownMs)
    ) {
      this._lastStepTs = timestampMs;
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
    this.updateHeading((deltaDeg * Math.PI) / 180);
    return this.heading;
  }

  updateHeading(deltaRad) {
    if (Number.isFinite(deltaRad)) {
      this.heading = normalizeAngle(this.heading + deltaRad);
      this.onStateChange?.(this.getState());
    }
    return this.heading;
  }

  stepForward() {
    this.x += -Math.sin(this.heading) * this.strideMeters;
    this.z += -Math.cos(this.heading) * this.strideMeters;
    if (Object.is(this.x, -0)) this.x = 0;
    if (Object.is(this.z, -0)) this.z = 0;

    this.stepCount += 1;
    this.driftMeters = Number((this.driftMeters + this.strideMeters).toFixed(6));

    const state = this.getState();
    this.onStep?.(state);
    this.onStateChange?.(state);
    return state;
  }
}

export default PdrTracker;
