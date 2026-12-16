import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';

const WORKSPACE_ROOT = 'd:\\FInal Year Project';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        let relPath = decodeURIComponent(reqUrl.pathname);
        if (relPath === '/') relPath = '/index.html';

        const resolved = path.resolve(rootDir, `.${relPath}`);
        if (!resolved.startsWith(path.resolve(rootDir))) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }

        if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }

        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(resolved).pipe(res);
      } catch (err) {
        res.writeHead(500);
        res.end(String(err?.message || err));
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchChrome(userDataDir) {
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--window-size=1280,800',
    '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    'about:blank',
  ];

  const proc = spawn(CHROME_PATH, args, { stdio: ['ignore', 'ignore', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let stderrBuf = '';
    const timer = setTimeout(() => {
      const activePortFile = path.join(userDataDir, 'DevToolsActivePort');
      if (fs.existsSync(activePortFile)) {
        const lines = fs.readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
        if (lines.length >= 2) {
          resolve(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`);
          return;
        }
      }
      reject(new Error(`Timed out waiting for Chrome DevTools WS. stderr: ${stderrBuf}`));
    }, 15_000);

    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1].trim());
      }
    });

    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited prematurely with code ${code}. stderr: ${stderrBuf}`));
    });
  });

  return { proc, wsUrl };
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onErr = (ev) => {
        cleanup();
        reject(new Error(`CDP WebSocket error: ${ev?.message || 'connection failed'}`));
      };
      const cleanup = () => {
        this.ws.removeEventListener('open', onOpen);
        this.ws.removeEventListener('error', onErr);
      };
      this.ws.addEventListener('open', onOpen);
      this.ws.addEventListener('error', onErr);
    });

    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message}`));
        } else {
          entry.resolve(msg.result);
        }
      } else if (msg.method) {
        for (const fn of this.listeners) {
          fn(msg);
        }
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify(payload));
    });
  }

  onEvent(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close() {
    for (const entry of this.pending.values()) {
      entry.reject(new Error('CDP connection closed'));
    }
    this.pending.clear();
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function evalJs(cdp, sessionId, expression) {
  const res = await cdp.send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true },
    sessionId
  );
  if (res.exceptionDetails) {
    throw new Error(
      `Page evaluate exception: ${res.exceptionDetails.text || res.exceptionDetails.exception?.description || 'unknown'}`
    );
  }
  return res.result?.value;
}

async function waitFor(fn, timeoutMs = 20_000, intervalMs = 150, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  let lastVal = null;
  while (Date.now() < deadline) {
    lastVal = await fn();
    if (lastVal && (typeof lastVal !== 'object' || lastVal.ok !== false)) return lastVal;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label} (last=${JSON.stringify(lastVal)})`);
}

function offsetLatLonAlongBearing(originLat, originLon, distanceMeters, bearingDeg) {
  const R = 6378137;
  const rad = Math.PI / 180;
  const bRad = bearingDeg * rad;
  const dNorth = distanceMeters * Math.cos(bRad);
  const dEast = distanceMeters * Math.sin(bRad);
  return {
    lat: originLat + (dNorth / R) * (180 / Math.PI),
    lon: originLon + (dEast / (R * Math.cos(originLat * rad))) * (180 / Math.PI),
  };
}

test('Live Chrome E2E: GPS calibration, high-accuracy fusion, degraded IMU/PDR fallback, #reanchorModal QR, and denied fallback with 0 errors', async (t) => {
  if (!fs.existsSync(CHROME_PATH)) {
    t.skip(`Chrome binary not found at ${CHROME_PATH}`);
    return;
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-chrome-e2e-'));
  const { server, baseUrl } = await startStaticServer(WORKSPACE_ROOT);
  let chromeProc = null;
  let cdp = null;

  try {
    const launched = await launchChrome(tempDir);
    chromeProc = launched.proc;
    cdp = new CdpClient(launched.wsUrl);
    await cdp.connect();

    const { targetInfos } = await cdp.send('Target.getTargets');
    let pageTarget = targetInfos.find((ti) => ti.type === 'page');
    if (!pageTarget) {
      const created = await cdp.send('Target.createTarget', { url: 'about:blank' });
      pageTarget = { targetId: created.targetId };
    }
    const { sessionId } = await cdp.send('Target.attachToTarget', {
      targetId: pageTarget.targetId,
      flatten: true,
    });

    const consoleErrors = [];
    const pageExceptions = [];
    cdp.onEvent((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
        consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const ex = msg.params?.exceptionDetails;
        pageExceptions.push(ex?.exception?.description || ex?.text || 'Uncaught exception');
      }
    });

    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Log.enable', {}, sessionId);
    await cdp.send('DOM.enable', {}, sessionId);
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
      sessionId
    );

    // Grant geolocation & sensors permissions for local secure-context origin before loading
    await cdp.send('Browser.grantPermissions', {
      permissions: ['geolocation', 'sensors'],
      origin: baseUrl,
    });

    const originLat = 12.9716;
    const originLon = 77.5946;
    await cdp.send(
      'Emulation.setGeolocationOverride',
      { latitude: originLat, longitude: originLon, accuracy: 4 },
      sessionId
    );

    await cdp.send('Page.navigate', { url: `${baseUrl}/index.html` }, sessionId);

    // Wait for storePilot & HUD controls
    await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `Boolean(
            window.storePilot &&
            typeof window.storePilot.getLocalizationState === 'function' &&
            typeof window.storePilot.isPointWalkable === 'function' &&
            document.getElementById('btnCalibrateEntrance') &&
            document.getElementById('btnImuToggle') &&
            document.getElementById('gpsStatusBadge') &&
            document.getElementById('gpsAccuracy') &&
            document.getElementById('locHeading') &&
            document.getElementById('locSource') &&
            document.getElementById('locDrift') &&
            document.getElementById('locSteps') &&
            document.getElementById('minimapCanvas')
          )`
        ),
      25_000,
      200,
      'window.storePilot & HUD ready'
    );

    // 1. Start Sensors/GPS watch and Calibrate Store Entrance
    await evalJs(cdp, sessionId, `document.getElementById('btnImuToggle').click()`);

    await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `(() => {
            const st = window.storePilot.getLocalizationState();
            return Number.isFinite(st.accuracyMeters) && st.accuracyMeters <= 5;
          })()`
        ),
      10_000,
      150,
      'initial GPS fix received'
    );

    await evalJs(cdp, sessionId, `document.getElementById('btnCalibrateEntrance').click()`);

    const calResult = await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `(() => {
            const raw = localStorage.getItem('sp_geo_anchor_v1');
            if (!raw) return null;
            const anchor = JSON.parse(raw);
            return {
              anchor,
              badge: document.getElementById('gpsStatusBadge')?.textContent?.trim(),
              gpsState: document.getElementById('gpsStatusBadge')?.dataset?.gpsState || '',
              acc: document.getElementById('gpsAccuracy')?.textContent?.trim(),
              src: document.getElementById('locSource')?.textContent?.trim(),
              loc: window.storePilot.getLocalizationState(),
            };
          })()`
        ),
      8_000,
      150,
      'geoAnchor persisted after entrance calibration'
    );

    assert.ok(Math.abs(calResult.anchor.originLat - originLat) < 1e-6);
    assert.ok(Math.abs(calResult.anchor.originLon - originLon) < 1e-6);
    assert.equal(calResult.anchor.anchorX, 0);
    assert.equal(calResult.anchor.anchorZ, 2.65);
    assert.match(calResult.badge, /locked/i);
    assert.match(calResult.acc, /4/);
    assert.ok(calResult.src.length > 0);

    // Ensure minimap is expanded & rendered, then capture minimap canvas digest before movement
    const minimapBefore = await evalJs(
      cdp,
      sessionId,
      `(async () => {
        const wrap = document.getElementById('minimapWrap');
        const toggleBtn = document.getElementById('minimapToggleBtn');
        if (wrap?.classList.contains('is-collapsed') && toggleBtn) {
          toggleBtn.click();
        }
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return document.getElementById('minimapCanvas').toDataURL();
      })()`
    );

    // 2. High-accuracy GPS movement (accuracy = 3m) 2.5m forward along storeBearingDeg
    const movedGps = offsetLatLonAlongBearing(
      originLat,
      originLon,
      2.5,
      calResult.anchor.storeBearingDeg || 0
    );
    await cdp.send(
      'Emulation.setGeolocationOverride',
      { latitude: movedGps.lat, longitude: movedGps.lon, accuracy: 3 },
      sessionId
    );

    const movedState = await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `(() => {
            const st = window.storePilot.getLocalizationState();
            const acc = document.getElementById('gpsAccuracy')?.textContent?.trim() || '';
            const dist = Math.hypot(st.x - ${calResult.loc.x}, st.z - ${calResult.loc.z});
            if (dist < 0.3 || !acc.includes('3')) return null;
            return {
              st,
              acc,
              src: document.getElementById('locSource')?.textContent?.trim() || '',
              walkable: window.storePilot.isPointWalkable(st.floor || 1, st.x, st.z),
              minimap: document.getElementById('minimapCanvas').toDataURL(),
            };
          })()`
        ),
      10_000,
      150,
      'high-accuracy GPS position & minimap update'
    );

    assert.equal(movedState.walkable, true, 'Fused GPS position must remain inside walkable bounds');
    assert.match(movedState.acc, /3/);
    assert.ok(['gps', 'gps+imu'].includes(movedState.src), `Expected gps or gps+imu, got ${movedState.src}`);
    assert.notEqual(movedState.minimap, minimapBefore, 'Minimap canvas pixels must update on movement');

    // 3. Degraded indoor GPS (accuracy = 35m) + synthetic DeviceMotionEvent & DeviceOrientationEvent
    await cdp.send(
      'Emulation.setGeolocationOverride',
      { latitude: movedGps.lat + 0.0004, longitude: movedGps.lon + 0.0004, accuracy: 35 },
      sessionId
    );

    await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `(() => {
            const badge = document.getElementById('gpsStatusBadge')?.textContent?.trim() || '';
            const gpsState = document.getElementById('gpsStatusBadge')?.dataset?.gpsState || '';
            const acc = document.getElementById('gpsAccuracy')?.textContent?.trim() || '';
            return (gpsState === 'degraded' || /degraded/i.test(badge)) && acc.includes('35');
          })()`
        ),
      8_000,
      150,
      'degraded GPS status on accuracy=35m'
    );

    const beforeImu = await evalJs(
      cdp,
      sessionId,
      `({
        loc: window.storePilot.getLocalizationState(),
        headingTxt: document.getElementById('locHeading')?.textContent?.trim() || '',
      })`
    );

    // Dispatch synthetic DeviceOrientationEvent turn + 2 DeviceMotionEvent steps spaced >350ms
    await evalJs(
      cdp,
      sessionId,
      `(() => {
        const evtType = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
        window.dispatchEvent(new DeviceOrientationEvent(evtType, {
          alpha: 225,
          beta: 0,
          gamma: 0,
          absolute: true,
        }));
      })()`
    );

    await new Promise((r) => setTimeout(r, 60));
    await evalJs(
      cdp,
      sessionId,
      `window.dispatchEvent(new DeviceMotionEvent('devicemotion', {
        accelerationIncludingGravity: { x: 0, y: 14.5, z: 0 },
        acceleration: { x: 0, y: 4.5, z: 0 },
        interval: 16,
      }))`
    );

    await new Promise((r) => setTimeout(r, 380));
    await evalJs(
      cdp,
      sessionId,
      `window.dispatchEvent(new DeviceMotionEvent('devicemotion', {
        accelerationIncludingGravity: { x: 0, y: 14.5, z: 0 },
        acceleration: { x: 0, y: 4.5, z: 0 },
        interval: 16,
      }))`
    );

    const afterImu = await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `(() => {
            const st = window.storePilot.getLocalizationState();
            const ok = st.stepCount >= ${beforeImu.loc.stepCount} + 2;
            return {
              ok,
              st,
              pdrActive: window.storePilot.pdr?.active,
              pdrMode: window.storePilot.pdr?.mode,
              src: document.getElementById('locSource')?.textContent?.trim() || '',
              stepsTxt: document.getElementById('locSteps')?.textContent?.trim() || '',
              driftTxt: document.getElementById('locDrift')?.textContent?.trim() || '',
              headingTxt: document.getElementById('locHeading')?.textContent?.trim() || '',
              walkable: window.storePilot.isPointWalkable(st.floor || 1, st.x, st.z),
            };
          })()`
        ),
      8_000,
      150,
      'IMU steps & orientation reflected in HUD'
    );

    assert.ok(afterImu.st.stepCount >= beforeImu.loc.stepCount + 2);
    assert.ok(afterImu.st.driftMeters > beforeImu.loc.driftMeters);
    assert.equal(afterImu.src, 'imu');
    assert.equal(afterImu.stepsTxt, String(afterImu.st.stepCount));
    assert.equal(afterImu.walkable, true);
    assert.match(afterImu.headingTxt, /COMPASS|ABS|GYRO/i);

    // 4. Exercise #reanchorModal QR / text matching + Confirm Re-anchor
    await evalJs(cdp, sessionId, `document.getElementById('reanchorBtn').click()`);

    await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `getComputedStyle(document.getElementById('reanchorModal')).display === 'flex'`
        ),
      5_000,
      100,
      '#reanchorModal opened'
    );

    await evalJs(
      cdp,
      sessionId,
      `(() => {
        const input = document.getElementById('reanchorRawText');
        input.value = 'QR-ENTRANCE';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('reanchorMatchBtn').click();
      })()`
    );

    await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `(() => {
            const btn = document.getElementById('reanchorConfirmBtn');
            const cands = document.getElementById('reanchorCandidates')?.textContent || '';
            return Boolean(btn && !btn.disabled && cands.trim().length > 0);
          })()`
        ),
      8_000,
      150,
      '#reanchorCandidates rendered and Confirm enabled'
    );

    await evalJs(cdp, sessionId, `document.getElementById('reanchorConfirmBtn').click()`);

    const afterReanchor = await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `(() => {
            const modalDisplay = getComputedStyle(document.getElementById('reanchorModal')).display;
            const st = window.storePilot.getLocalizationState();
            if (modalDisplay !== 'none' || st.driftMeters !== 0 || st.stepCount !== 0) return null;
            return {
              st,
              src: document.getElementById('locSource')?.textContent?.trim() || '',
              driftTxt: document.getElementById('locDrift')?.textContent?.trim() || '',
              stepsTxt: document.getElementById('locSteps')?.textContent?.trim() || '',
            };
          })()`
        ),
      8_000,
      150,
      're-anchor resets driftMeters=0, stepCount=0, and closes modal'
    );

    assert.equal(afterReanchor.st.driftMeters, 0);
    assert.equal(afterReanchor.st.stepCount, 0);
    assert.equal(afterReanchor.driftTxt, '0.00m');
    assert.equal(afterReanchor.stepsTxt, '0');
    assert.ok(['qr', 'visual'].includes(afterReanchor.st.source));
    assert.ok(['qr', 'visual'].includes(afterReanchor.src));

    // 5. Geolocation-denied fallback via Browser.setPermission
    await cdp.send('Browser.setPermission', {
      permission: { name: 'geolocation' },
      setting: 'denied',
      origin: baseUrl,
    });

    // Restart sensor/GPS watch if needed so Chrome delivers PERMISSION_DENIED promptly
    const alreadyDenied = await evalJs(
      cdp,
      sessionId,
      `document.getElementById('gpsStatusBadge')?.dataset?.gpsState === 'denied'`
    );
    if (!alreadyDenied) {
      await evalJs(cdp, sessionId, `document.getElementById('btnImuToggle').click()`);
      await new Promise((r) => setTimeout(r, 80));
      await evalJs(cdp, sessionId, `document.getElementById('btnImuToggle').click()`);
    }

    const deniedState = await waitFor(
      () =>
        evalJs(
          cdp,
          sessionId,
          `(() => {
            const badge = document.getElementById('gpsStatusBadge')?.textContent?.trim() || '';
            const gpsState = document.getElementById('gpsStatusBadge')?.dataset?.gpsState || '';
            if (gpsState !== 'denied' && !/denied/i.test(badge)) return null;
            return { badge, gpsState };
          })()`
        ),
      8_000,
      150,
      'gpsStatusBadge reflects denied gracefully'
    );

    assert.match(deniedState.badge, /denied/i);

    assert.deepEqual(consoleErrors, [], `Expected 0 console errors, got: ${JSON.stringify(consoleErrors)}`);
    assert.deepEqual(pageExceptions, [], `Expected 0 uncaught page errors, got: ${JSON.stringify(pageExceptions)}`);
  } finally {
    if (cdp) {
      try {
        await cdp.send('Browser.close').catch(() => {});
      } catch {
        // ignore
      }
      cdp.close();
    }
    if (chromeProc && chromeProc.exitCode === null) {
      try {
        spawnSync('taskkill', ['/PID', String(chromeProc.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {
        try {
          chromeProc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }
    await new Promise((resolve) => server.close(() => resolve()));
    try {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // ignore Windows cleanup race
    }
  }
});
