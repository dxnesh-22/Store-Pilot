import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const WORKSPACE_ROOT = 'd:\\FInal Year Project';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const TARGET_HOST = '127.0.0.1';
const TARGET_PORT = 8010;
const BASE_URL = `http://${TARGET_HOST}:${TARGET_PORT}`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
  '.ico': 'image/x-icon',
};

async function isPortServing(url) {
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(1200) });
    return res.status >= 200 && res.status < 500;
  } catch {
    return false;
  }
}

function startStaticServerOn8010(rootDir) {
  return new Promise((resolve, reject) => {
    const resolvedRoot = path.resolve(rootDir);
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', BASE_URL);
        let relPath = decodeURIComponent(reqUrl.pathname);
        if (relPath === '/') relPath = '/index.html';
        const resolved = path.resolve(resolvedRoot, `.${relPath}`);
        if (!resolved.startsWith(resolvedRoot)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const stat = fs.statSync(resolved);
        const ext = path.extname(resolved).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const rangeHeader = req.headers.range;

        if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
          const match = rangeHeader.trim().match(/^bytes=(\d*)-(\d*)$/i);
          const start = match[1] ? Number(match[1]) : 0;
          const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
          if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
            res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
            res.end();
            return;
          }
          res.writeHead(206, {
            'Content-Type': contentType,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Content-Length': String(end - start + 1),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
          });
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          fs.createReadStream(resolved, { start, end }).pipe(res);
          return;
        }

        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': String(stat.size),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(resolved).pipe(res);
      } catch (err) {
        res.writeHead(500);
        res.end(String(err?.message || err));
      }
    });
    server.on('error', reject);
    server.listen(TARGET_PORT, TARGET_HOST, () => resolve(server));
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
    '--window-size=390,844',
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
        this.ws.removeEventListener('open', onOpen);
        this.ws.removeEventListener('error', onErr);
        resolve();
      };
      const onErr = (ev) => {
        this.ws.removeEventListener('open', onOpen);
        this.ws.removeEventListener('error', onErr);
        reject(new Error(`CDP WebSocket error: ${ev?.message || 'connection failed'}`));
      };
      this.ws.addEventListener('open', onOpen);
      this.ws.addEventListener('error', onErr);
    });

    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString('utf8'));
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(new Error(`CDP ${entry.method} failed (${msg.error.code}): ${msg.error.message}`));
        } else {
          entry.resolve(msg.result);
        }
      } else if (msg.method) {
        for (const fn of this.listeners) fn(msg);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP ${method} timed out after 30s`));
        }
      }, 30_000);
      this.pending.set(id, {
        method,
        resolve: (res) => { clearTimeout(timer); resolve(res); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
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
    try { this.ws.close(); } catch { }
  }
}

async function evalJs(cdp, sessionId, expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  }, sessionId);
  if (res.exceptionDetails) {
    throw new Error(`Runtime.evaluate exception: ${JSON.stringify(res.exceptionDetails)}`);
  }
  return res.result?.value;
}

async function setViewport(cdp, sessionId, width, height, hasTouch = true) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: hasTouch ? 3 : 1,
    mobile: hasTouch,
    screenWidth: width,
    screenHeight: height,
  }, sessionId);
  await cdp.send('Emulation.setTouchEmulationEnabled', hasTouch
    ? { enabled: true, maxTouchPoints: 5 }
    : { enabled: false }, sessionId);
  await new Promise((r) => setTimeout(r, 140));
}

async function waitForStoreReady(cdp, sessionId, consoleErrors, pageErrors) {
  const deadline = Date.now() + 75_000;
  let lastState = null;
  while (Date.now() < deadline) {
    lastState = await evalJs(cdp, sessionId, `(() => {
      return {
        hasStorePilot: Boolean(window.storePilot),
        loadStatus: document.getElementById('loadStatus')?.textContent || '',
        catalogLen: window.storePilot?.getRackCatalog?.()?.length || 0,
      };
    })()`);
    if (lastState.hasStorePilot && lastState.loadStatus.includes('Store Ready') && lastState.catalogLen > 0) {
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    `Timed out waiting for Store Ready. state=${JSON.stringify(lastState)} consoleErrors=${JSON.stringify(consoleErrors)} pageErrors=${JSON.stringify(pageErrors)}`
  );
}

async function waitFrames(cdp, sessionId, count = 3) {
  await evalJs(cdp, sessionId, `new Promise((resolve) => {
    let n = ${count};
    const tick = () => { if (--n <= 0) resolve(true); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  })`);
}

async function dispatchTouchTap(cdp, sessionId, x, y, { jitterX = 0, jitterY = 0, holdMs = 55 } = {}) {
  const rx = Math.round(x);
  const ry = Math.round(y);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: rx, y: ry, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
  }, sessionId);
  if (jitterX !== 0 || jitterY !== 0) {
    await new Promise((r) => setTimeout(r, Math.max(15, Math.floor(holdMs * 0.5))));
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: Math.round(x + jitterX), y: Math.round(y + jitterY), id: 1, radiusX: 4, radiusY: 4, force: 1 }],
    }, sessionId);
  }
  await new Promise((r) => setTimeout(r, holdMs));
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  }, sessionId);
  await new Promise((r) => setTimeout(r, 60));
}

function rectsOverlap(a, b, tol = 0) {
  const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return ox > tol && oy > tol;
}

function assertNoOverlap(a, b, label) {
  const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  assert.ok(!(ox > 0.5 && oy > 0.5), `${label}: ${a.id} overlaps ${b.id} (${ox.toFixed(1)}x${oy.toFixed(1)}px)`);
}

test('Ticket 03 Gate 1: Mobile Touch Controls, Hover Suppression, Tap-to-Inspect, Safe Checkout & Raycast Picking', { timeout: 240_000 }, async (t) => {
  if (!fs.existsSync(CHROME_PATH)) {
    t.skip(`Chrome binary not found at ${CHROME_PATH}`);
    return;
  }

  const alreadyServing = await isPortServing(`${BASE_URL}/index.html`);
  const ownedServer = alreadyServing ? null : await startStaticServerOn8010(WORKSPACE_ROOT);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-t03-cdp-'));
  let proc = null;
  let cdp = null;

  try {
    const launched = await launchChrome(userDataDir);
    proc = launched.proc;
    cdp = new CdpClient(launched.wsUrl);
    await cdp.connect();

    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Log.enable', {}, sessionId);

    const consoleErrors = [];
    const pageErrors = [];
    cdp.onEvent((msg) => {
      if (msg.sessionId && msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? a.type).join(' ');
        consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const ex = msg.params?.exceptionDetails;
        pageErrors.push(ex?.exception?.description || ex?.text || 'Uncaught exception');
      }
    });

    await setViewport(cdp, sessionId, 390, 844, true);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/index.html` }, sessionId);
    await waitForStoreReady(cdp, sessionId, consoleErrors, pageErrors);
    await waitFrames(cdp, sessionId, 4);

    // -------------------------------------------------------------------------
    // 1. Portrait (390x844, 375x844) & Landscape (844x390, 667x375) Layout
    // -------------------------------------------------------------------------
    await t.test('Portrait (390x844, 375x844) & Landscape (844x390, 667x375) touch control layout & clearances', async () => {
      const viewports = [
        { vw: 390, vh: 844, mode: 'portrait', label: 'Portrait 390x844' },
        { vw: 375, vh: 844, mode: 'portrait', label: 'Portrait 375x844' },
        { vw: 844, vh: 390, mode: 'landscape', label: 'Landscape 844x390' },
        { vw: 667, vh: 375, mode: 'landscape', label: 'Landscape 667x375' },
      ];

      for (const vp of viewports) {
        await setViewport(cdp, sessionId, vp.vw, vp.vh, true);
        await waitFrames(cdp, sessionId, 2);

        const layout = await evalJs(cdp, sessionId, `(() => {
          const rectOf = (id, sel) => {
            const el = document.querySelector(sel);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return {
              id,
              display: cs.display,
              visible: cs.display !== 'none' && r.width > 0 && r.height > 0,
              left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height,
            };
          };
          const wrap = document.getElementById('mobileControlsWrap');
          return {
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            scrollWidth: document.documentElement.scrollWidth,
            wrapHasVisibleClass: wrap?.classList.contains('is-visible') || false,
            wrap: rectOf('mobile-controls-wrap', '.mobile-controls-wrap'),
            toggle: rectOf('mobile-controls-toggle', '.mobile-controls-toggle'),
            locHud: rectOf('loc-hud', '.loc-hud'),
            controlsBar: rectOf('controls-bar', '.controls-bar'),
            minimap: rectOf('minimap-wrap', '.minimap-wrap'),
            hudTop: rectOf('hud-top', '.hud-top'),
            hudBottom: rectOf('hud-bottom', '.hud-bottom'),
          };
        })()`);

        assert.ok(layout.scrollWidth <= layout.innerWidth, `${vp.label}: horizontal overflow ${layout.scrollWidth} > ${layout.innerWidth}`);
        assert.equal(layout.wrapHasVisibleClass, true, `${vp.label}: .mobile-controls-wrap must have .is-visible`);
        assert.equal(layout.wrap?.visible, true, `${vp.label}: .mobile-controls-wrap must be visible`);
        assert.equal(layout.toggle?.visible, true, `${vp.label}: .mobile-controls-toggle must be visible`);

        // Toggle >= 44x44 and outside right-thumb look zone (left <= 50% width)
        assert.ok(layout.toggle.width >= 44 && layout.toggle.height >= 44, `${vp.label}: toggle ${layout.toggle.width}x${layout.toggle.height} < 44x44`);
        assert.ok(layout.toggle.right <= layout.innerWidth * 0.5, `${vp.label}: toggle right (${layout.toggle.right}) intrudes into right-thumb look zone`);

        // Zero overlap between .mobile-controls-wrap and HUD/minimap/toggle elements
        for (const obstacle of [layout.locHud, layout.controlsBar, layout.minimap, layout.hudTop, layout.hudBottom, layout.toggle]) {
          assert.ok(obstacle, `${vp.label}: missing obstacle element`);
          assertNoOverlap(layout.wrap, obstacle, vp.label);
        }

        if (vp.mode === 'portrait') {
          assert.ok(layout.wrap.bottom <= layout.hudBottom.top, `${vp.label}: wrap bottom (${layout.wrap.bottom}) should sit above hud-bottom (${layout.hudBottom.top})`);
        } else {
          // Landscape: bottom-left thumb zone & .hud-bottom shifted right cleanly
          assert.ok(layout.wrap.left < 40, `${vp.label}: wrap.left=${layout.wrap.left} not in bottom-left thumb zone`);
          assert.ok(layout.wrap.bottom >= vp.vh - 30, `${vp.label}: wrap.bottom=${layout.wrap.bottom} not docked to bottom-left`);
          assert.ok(layout.wrap.right <= vp.vw * 0.5, `${vp.label}: wrap.right=${layout.wrap.right} exceeds left half`);
          assert.ok(layout.hudBottom.left >= layout.wrap.right + 4, `${vp.label}: .hud-bottom (${layout.hudBottom.left}) not shifted right of wrap (${layout.wrap.right})`);
          for (const obstacle of [layout.hudTop, layout.minimap, layout.toggle]) {
            assertNoOverlap(layout.hudBottom, obstacle, `${vp.label} hud-bottom`);
          }
        }
      }
    });

    // -------------------------------------------------------------------------
    // 2. Multi-Touch Isolation, recenterOnDown & Touch Hover Suppression
    // -------------------------------------------------------------------------
    await t.test('Multi-touch isolation (joystick + camera drag), recenterOnDown, and touch hover suppression', async () => {
      for (const [vw, vh, label] of [[390, 844, 'Portrait 390x844'], [844, 390, 'Landscape 844x390']]) {
        await setViewport(cdp, sessionId, vw, vh, true);
        await evalJs(cdp, sessionId, `(() => {
          window.storePilot.reanchorToPose({ floor: 1, x: 0.0, z: 1.75, yaw: 0.0, pitch: 0.0, skipWalkableSnap: true });
        })()`);
        await waitFrames(cdp, sessionId, 3);

        // 2a. Verify recenterOnDown zero initial snap when touching off-center inside .joystick-base or outer wrap padding
        const joyInfo = await evalJs(cdp, sessionId, `(() => {
          const wrap = document.getElementById('mobileControlsWrap');
          const base = wrap.querySelector('.joystick-base');
          const wr = wrap.getBoundingClientRect();
          const br = base.getBoundingClientRect();
          return {
            wrapLeft: wr.left, wrapTop: wr.top, wrapWidth: wr.width, wrapHeight: wr.height,
            baseCx: br.left + br.width * 0.5, baseCy: br.top + br.height * 0.5,
            baseLeft: br.left, baseTop: br.top, baseWidth: br.width, baseHeight: br.height,
            moveBefore: window.storePilot.getMovementState(),
          };
        })()`);

        // Touch off-center inside .joystick-base (18px right, 16px down from geometric center) without moving:
        // recenterOnDown=true must NOT produce an immediate position jump on initial landing
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: Math.round(joyInfo.baseCx + 18), y: Math.round(joyInfo.baseCy + 16), id: 1, radiusX: 4, radiusY: 4, force: 1 }],
        }, sessionId);
        await waitFrames(cdp, sessionId, 3);
        const afterInitialTouch = await evalJs(cdp, sessionId, `window.storePilot.getMovementState()`);
        const snapDist = Math.hypot(afterInitialTouch.x - joyInfo.moveBefore.x, afterInitialTouch.z - joyInfo.moveBefore.z);
        assert.ok(snapDist < 0.005, `${label}: recenterOnDown snapped unexpectedly by ${snapDist.toFixed(4)}m on initial touchStart`);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
        await waitFrames(cdp, sessionId, 2);

        // 2b. Simultaneous Multi-Touch: Pointer 1 drags outer wrapEl/joystick, Pointer 2 drags right-half camera look
        const startState = await evalJs(cdp, sessionId, `(() => ({
          move: window.storePilot.getMovementState(),
          loc: window.storePilot.getLocalizationState(),
          proj: window.storePilot.projectWorldToClient(0, 1.32, -2.5),
        }))()`);

        // Start pointer 1 on outer wrap padding (left+3, top+3) -> verifies wrapEl outer touch capture!
        const p1StartX = Math.round(joyInfo.wrapLeft + 3);
        const p1StartY = Math.round(joyInfo.wrapTop + 3);
        const p2StartX = Math.round(vw * 0.72);
        const p2StartY = Math.round(vh * 0.48);

        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x: p1StartX, y: p1StartY, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
        }, sessionId);
        await new Promise((r) => setTimeout(r, 20));
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [
            { x: p1StartX, y: p1StartY, id: 1, radiusX: 4, radiusY: 4, force: 1 },
            { x: p2StartX, y: p2StartY, id: 2, radiusX: 4, radiusY: 4, force: 1 },
          ],
        }, sessionId);

        for (let step = 1; step <= 6; step++) {
          const p1x = Math.round(p1StartX + step * 3);
          const p1y = Math.round(p1StartY - step * 6); // drag forward (-Y)
          const p2x = Math.round(p2StartX + step * 10); // look right (+X)
          const p2y = Math.round(p2StartY - step * 6);  // look up (-Y)
          await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [
              { x: p1x, y: p1y, id: 1, radiusX: 4, radiusY: 4, force: 1 },
              { x: p2x, y: p2y, id: 2, radiusX: 4, radiusY: 4, force: 1 },
            ],
          }, sessionId);
          await new Promise((r) => setTimeout(r, 24));
        }
        await waitFrames(cdp, sessionId, 4);

        const midUi = await evalJs(cdp, sessionId, `(() => ({
          hoverDisp: document.getElementById('hoverProductCard').style.display,
          chkHintDisp: document.getElementById('checkoutHoverHint').style.display,
        }))()`);
        assert.equal(midUi.hoverDisp, 'none', `${label}: #hoverProductCard must stay display:none during touch`);
        assert.equal(midUi.chkHintDisp, 'none', `${label}: #checkoutHoverHint must stay display:none during touch`);

        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, sessionId);
        await waitFrames(cdp, sessionId, 3);

        const endState = await evalJs(cdp, sessionId, `(() => ({
          move: window.storePilot.getMovementState(),
          loc: window.storePilot.getLocalizationState(),
          proj: window.storePilot.projectWorldToClient(0, 1.32, -2.5),
          hoverDisp: document.getElementById('hoverProductCard').style.display,
          chkHintDisp: document.getElementById('checkoutHoverHint').style.display,
        }))()`);

        const movedDist = Math.hypot(endState.move.x - startState.move.x, endState.move.z - startState.move.z);
        const yawDelta = Math.abs(endState.loc.heading - startState.loc.heading);
        const pitchScreenDelta = Math.abs(endState.proj.y - startState.proj.y);

        assert.ok(movedDist > 0.03, `${label}: simultaneous touch joystick walk moved only ${movedDist.toFixed(4)}m`);
        assert.ok(yawDelta > 0.05, `${label}: simultaneous right-thumb look yaw delta too small (${yawDelta.toFixed(4)} rad)`);
        assert.ok(pitchScreenDelta > 5, `${label}: simultaneous right-thumb look pitch delta too small (${pitchScreenDelta.toFixed(1)}px)`);
        assert.equal(endState.hoverDisp, 'none', `${label}: #hoverProductCard must stay hidden after touch`);
        assert.equal(endState.chkHintDisp, 'none', `${label}: #checkoutHoverHint must stay hidden after touch`);

        // 2c. Direct PointerEvent(pointerType='touch') over product must never reveal hover cards
        const hoverGuard = await evalJs(cdp, sessionId, `(() => {
          const cat = window.storePilot.getRackCatalog();
          const prod = cat.find((p) => p.floor === 1 && window.storePilot.getProductStock(p.key) > 0);
          window.storePilot.reanchorToProductMeta(prod);
          return prod;
        })()`);
        await waitFrames(cdp, sessionId, 3);
        const touchHoverRes = await evalJs(cdp, sessionId, `(() => {
          const canvas = document.querySelector('body > canvas');
          const p = window.storePilot.projectWorldToClient(${hoverGuard.worldX}, ${hoverGuard.worldY}, ${hoverGuard.worldZ});
          canvas.dispatchEvent(new PointerEvent('pointermove', {
            clientX: p.x, clientY: p.y, pointerType: 'touch', bubbles: true, cancelable: true,
          }));
          return {
            hoverDisp: document.getElementById('hoverProductCard').style.display,
            chkHintDisp: document.getElementById('checkoutHoverHint').style.display,
          };
        })()`);
        assert.equal(touchHoverRes.hoverDisp, 'none', `${label}: touch pointermove must suppress #hoverProductCard`);
        assert.equal(touchHoverRes.chkHintDisp, 'none', `${label}: touch pointermove must suppress #checkoutHoverHint`);
      }
    });

    // -------------------------------------------------------------------------
    // 3. Tap-vs-Drag Jitter (9px), Tap-to-Inspect Product Card & Add to Cart
    // -------------------------------------------------------------------------
    let inspectedProduct = null;
    let inspectedScreenPt = null;

    await t.test('Touch tap with 9px jitter opens #touchInspectCard, Add to Cart & + List work with >=44x44px targets', async () => {
      await setViewport(cdp, sessionId, 390, 844, true);

      const setup = await evalJs(cdp, sessionId, `(() => {
        localStorage.removeItem('sp_mini_cart_v1');
        document.getElementById('miniCartClearBtn')?.click();
        window.storePilot.resetAllProductStock();
        const cat = window.storePilot.getRackCatalog();
        const canvas = document.querySelector('body > canvas');
        // Pick an eye-level Floor 1 product (shelf >= 5) with stock >= 3 so projection sits on unobstructed canvas
        for (const item of cat) {
          if (item.floor !== 1 || item.shelf < 5) continue;
          if (window.storePilot.getProductStock(item.key) < 3) continue;
          window.storePilot.reanchorToProductMeta(item);
          const proj = window.storePilot.projectWorldToClient(item.worldX, item.worldY, item.worldZ);
          if (proj.visible && document.elementFromPoint(proj.x, proj.y) === canvas) {
            return item;
          }
        }
        return null;
      })()`);
      assert.ok(setup, 'Expected an unobstructed eye-level Floor 1 product with stock >= 3');
      await waitFrames(cdp, sessionId, 3);

      const targetPt = await evalJs(cdp, sessionId, `(() => {
        const meta = ${JSON.stringify(setup)};
        const canvas = document.querySelector('body > canvas');
        const proj = window.storePilot.projectWorldToClient(meta.worldX, meta.worldY, meta.worldZ);
        for (let dy = -12; dy <= 12; dy += 4) {
          for (let dx = -12; dx <= 12; dx += 4) {
            const tx = proj.x + dx;
            const ty = proj.y + dy;
            if (document.elementFromPoint(tx, ty) !== canvas) continue;
            const hit = window.storePilot.pickPointerTargetAt(tx, ty, { touchRadiusPx: 16 });
            if (hit.kind === 'product' && hit.meta?.key === meta.key) {
              return { x: tx, y: ty, onCanvas: true, stockBefore: window.storePilot.getProductStock(meta.key) };
            }
          }
        }
        const hitCenter = window.storePilot.pickPointerTargetAt(proj.x, proj.y, { touchRadiusPx: 16 });
        return { x: proj.x, y: proj.y, onCanvas: document.elementFromPoint(proj.x, proj.y) === canvas, hitKind: hitCenter.kind, hitKey: hitCenter.meta?.key || null, stockBefore: window.storePilot.getProductStock(meta.key) };
      })()`);
      assert.ok(targetPt.onCanvas && Number.isFinite(targetPt.x) && Number.isFinite(targetPt.y), `Expected unobstructed canvas product point, got ${JSON.stringify(targetPt)}`);
      inspectedProduct = setup;
      inspectedScreenPt = targetPt;

      // Tap with ~9.2px finger jitter (dx=7, dy=6 => hypot = 9.22px, within 6-11px) within <= 450ms
      await dispatchTouchTap(cdp, sessionId, targetPt.x, targetPt.y, { jitterX: 7, jitterY: 6, holdMs: 65 });
      await waitFrames(cdp, sessionId, 2);

      const cardState = await evalJs(cdp, sessionId, `(() => {
        const card = document.getElementById('touchInspectCard');
        const btnAdd = document.getElementById('ticAddCartBtn');
        const btnList = document.getElementById('ticAddListBtn');
        const btnClose = document.getElementById('ticCloseBtn');
        const rAdd = btnAdd.getBoundingClientRect();
        const rList = btnList.getBoundingClientRect();
        const rClose = btnClose.getBoundingClientRect();
        return {
          inspectState: window.storePilot.getTouchInspectState(),
          display: card.style.display,
          datasetMode: card.dataset.inspectMode,
          hoverDisplay: document.getElementById('hoverProductCard').style.display,
          name: document.getElementById('ticName').textContent,
          price: document.getElementById('ticPrice').textContent,
          category: document.getElementById('ticCategory').textContent,
          location: document.getElementById('ticLocation').textContent,
          stockBadge: document.getElementById('ticStockBadge').textContent,
          addRect: { width: rAdd.width, height: rAdd.height, cx: rAdd.left + rAdd.width / 2, cy: rAdd.top + rAdd.height / 2 },
          listRect: { width: rList.width, height: rList.height, cx: rList.left + rList.width / 2, cy: rList.top + rList.height / 2 },
          closeRect: { width: rClose.width, height: rClose.height },
        };
      })()`);

      assert.equal(cardState.inspectState.open, true, 'Touch tap with 9px jitter must open #touchInspectCard');
      assert.equal(cardState.inspectState.mode, 'product', '#touchInspectCard must be in product mode');
      assert.equal(cardState.datasetMode, 'product');
      assert.equal(cardState.display, 'block');
      assert.equal(cardState.hoverDisplay, 'none', '#hoverProductCard must stay hidden');
      assert.ok(cardState.name.length > 0, 'Product name must be populated');
      assert.ok(cardState.price.startsWith('₹'), `Price must be formatted: ${cardState.price}`);
      assert.ok(cardState.location.includes('Floor 1'), `Location must show Floor 1: ${cardState.location}`);
      assert.ok(cardState.addRect.width >= 44 && cardState.addRect.height >= 44, `Add to Cart ${cardState.addRect.width}x${cardState.addRect.height} < 44x44`);
      assert.ok(cardState.listRect.width >= 44 && cardState.listRect.height >= 44, `+ List ${cardState.listRect.width}x${cardState.listRect.height} < 44x44`);
      assert.ok(cardState.closeRect.width >= 44 && cardState.closeRect.height >= 44, `Close ${cardState.closeRect.width}x${cardState.closeRect.height} < 44x44`);

      // Tap Add to Cart via real CDP touch tap
      await dispatchTouchTap(cdp, sessionId, cardState.addRect.cx, cardState.addRect.cy, { holdMs: 40 });
      await waitFrames(cdp, sessionId, 2);

      const afterAdd = await evalJs(cdp, sessionId, `(() => {
        const rawLs = localStorage.getItem('sp_mini_cart_v1');
        const parsedLs = rawLs ? JSON.parse(rawLs) : [];
        return {
          miniCartState: window.storePilot.getMiniCartState(),
          miniCartBtnText: document.getElementById('miniCartBtn').textContent,
          miniCartItemsText: document.getElementById('miniCartItems').textContent,
          miniCartTotalText: document.getElementById('miniCartTotal').textContent,
          lsItems: parsedLs,
          stockBadgeAfter: document.getElementById('ticStockBadge').textContent,
          stockAfter: window.storePilot.getProductStock(${JSON.stringify(cardState.inspectState.key)}),
        };
      })()`);

      assert.equal(afterAdd.miniCartState.count, 1, 'Mini cart count must increment to 1');
      assert.ok(afterAdd.miniCartState.total > 0, 'Mini cart total must be > 0');
      assert.ok(afterAdd.miniCartBtnText.includes('1'), `#miniCartBtn must show count 1, got: ${afterAdd.miniCartBtnText}`);
      assert.ok(!afterAdd.miniCartItemsText.includes('Cart is empty'), '#miniCartItems must render added item');
      assert.equal(afterAdd.miniCartTotalText, `₹${afterAdd.miniCartState.total.toFixed(0)}`, '#miniCartTotal must match cart total');
      assert.equal(afterAdd.lsItems.length, 1, 'localStorage sp_mini_cart_v1 must persist 1 item');
      assert.equal(afterAdd.lsItems[0].key, cardState.inspectState.key);
      assert.equal(afterAdd.lsItems[0].qty, 1);
      assert.notEqual(afterAdd.stockBadgeAfter, cardState.stockBadge, 'Live stock badge on #touchInspectCard must update after Add to Cart');
      assert.ok(afterAdd.stockBadgeAfter.includes(String(afterAdd.stockAfter)), `Stock badge (${afterAdd.stockBadgeAfter}) must show ${afterAdd.stockAfter}`);

      // Also test + List button
      await dispatchTouchTap(cdp, sessionId, cardState.listRect.cx, cardState.listRect.cy, { holdMs: 40 });
      await waitFrames(cdp, sessionId, 2);
      const listBtnText = await evalJs(cdp, sessionId, `document.getElementById('checklistBtn').textContent`);
      assert.ok(listBtnText.includes('1'), `+ List must increment checklist count, got: ${listBtnText}`);
    });

    // -------------------------------------------------------------------------
    // 4. Out-of-Stock (stock === 0) Touch Tap & Similar In-Stock Alternatives
    // -------------------------------------------------------------------------
    await t.test('OOS (stock === 0) touch tap renders Similar In-Stock Alternatives and + Cart adds alternative', async () => {
      await setViewport(cdp, sessionId, 390, 844, true);

      const oosSetup = await evalJs(cdp, sessionId, `(() => {
        const key = window.storePilot.getTouchInspectState().key || ${JSON.stringify(inspectedProduct.key)};
        const meta = window.storePilot.getRackCatalog().find((x) => x.key === key);
        window.storePilot.setProductStock(key, 0, { persist: true, refresh: true });
        document.getElementById('ticCloseBtn')?.click();
        return {
          meta,
          expectedAlts: window.storePilot.findSimilarInStockProducts(meta, 4).map((a) => a.key),
        };
      })()`);
      assert.ok(oosSetup.expectedAlts.length > 0, 'Expected at least 1 similar in-stock alternative');
      await waitFrames(cdp, sessionId, 2);

      // Re-open via real touch tap on the OOS product
      await dispatchTouchTap(cdp, sessionId, inspectedScreenPt.x, inspectedScreenPt.y, { holdMs: 50 });
      await waitFrames(cdp, sessionId, 2);

      const oosCard = await evalJs(cdp, sessionId, `(() => {
        const wrap = document.getElementById('ticAlternativesWrap');
        const altBtns = Array.from(wrap.querySelectorAll('.tic-alt-add-btn')).map((b) => {
          const r = b.getBoundingClientRect();
          return { key: b.dataset.ticAltAdd, width: r.width, height: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
        });
        return {
          inspectState: window.storePilot.getTouchInspectState(),
          stockState: document.getElementById('ticStockBadge').dataset.stockState,
          addDisabled: document.getElementById('ticAddCartBtn').disabled,
          addListDisp: document.getElementById('ticAddListBtn').style.display,
          altsDisplay: wrap.style.display,
          altsText: wrap.textContent || '',
          altKeys: Array.from(wrap.querySelectorAll('.tic-alt-item')).map((el) => el.dataset.ticAltKey),
          altBtns,
          cartBefore: window.storePilot.getMiniCartState().count,
        };
      })()`);

      assert.equal(oosCard.inspectState.open, true);
      assert.equal(oosCard.stockState, 'out');
      assert.equal(oosCard.addDisabled, true);
      assert.equal(oosCard.addListDisp, 'none');
      assert.equal(oosCard.altsDisplay, 'block');
      assert.ok(oosCard.altsText.includes('Similar In-Stock Alternatives'));
      assert.deepEqual(oosCard.altKeys, oosSetup.expectedAlts, 'Rendered alternatives must match findSimilarInStockProducts');
      for (const b of oosCard.altBtns) {
        assert.ok(b.width >= 44 && b.height >= 44, `Alt + Cart button ${b.width}x${b.height} < 44x44`);
      }

      const firstAlt = oosCard.altBtns[0];
      await dispatchTouchTap(cdp, sessionId, firstAlt.cx, firstAlt.cy, { holdMs: 40 });
      await waitFrames(cdp, sessionId, 2);

      const afterAltAdd = await evalJs(cdp, sessionId, `window.storePilot.getMiniCartState()`);
      assert.equal(afterAltAdd.count, oosCard.cartBefore + 1, 'Tapping alternative + Cart must increment cart');
      assert.ok(afterAltAdd.items.some((x) => x.key === firstAlt.key), 'Cart must contain the added alternative SKU');
    });

    // -------------------------------------------------------------------------
    // 5. Safe Touch Checkout Confirmation (Empty Cart & Populated Cart)
    // -------------------------------------------------------------------------
    await t.test('Touch tap on checkout opens confirmation without clearing cart; empty cart disables Complete Checkout; populated completes checkout', async () => {
      await setViewport(cdp, sessionId, 390, 844, true);

      const chkPt = await evalJs(cdp, sessionId, `(() => {
        document.getElementById('ticCloseBtn')?.click();
        document.getElementById('miniCartClearBtn')?.click();
        const stations = window.storePilot.getCheckoutStationsInfo() || [];
        const st1 = stations.find((s) => s.floor === 1) || stations[0];
        window.storePilot.reanchorToPose({
          floor: 1,
          x: st1.center.x,
          z: st1.bounds.maxZ + 0.95,
          yaw: 0,
          pitch: -0.45,
          skipWalkableSnap: true,
        });
        return st1;
      })()`);
      assert.ok(chkPt, 'Floor 1 checkout station must exist');
      await waitFrames(cdp, sessionId, 3);

      const hitPt = await evalJs(cdp, sessionId, `(() => {
        const probes = [
          [window.innerWidth * 0.50, window.innerHeight * 0.60],
          [window.innerWidth * 0.50, window.innerHeight * 0.65],
          [window.innerWidth * 0.50, window.innerHeight * 0.55],
          [window.innerWidth * 0.40, window.innerHeight * 0.62],
          [window.innerWidth * 0.60, window.innerHeight * 0.62],
        ];
        for (const [px, py] of probes) {
          const hit = window.storePilot.pickPointerTargetAt(px, py, { touchRadiusPx: 16 });
          if (hit.kind === 'checkout') return { x: px, y: py, hit };
        }
        return null;
      })()`);
      assert.ok(hitPt, 'Must locate screen coordinate targeting Floor 1 checkout counter');

      // 5a. Empty cart checkout tap
      await dispatchTouchTap(cdp, sessionId, hitPt.x, hitPt.y, { holdMs: 50 });
      await waitFrames(cdp, sessionId, 2);

      const emptyChk = await evalJs(cdp, sessionId, `(() => {
        const confirmBtn = document.getElementById('ticCheckoutConfirmBtn');
        const cancelBtn = document.getElementById('ticCheckoutCancelBtn');
        const rConf = confirmBtn.getBoundingClientRect();
        const rCanc = cancelBtn.getBoundingClientRect();
        return {
          inspectState: window.storePilot.getTouchInspectState(),
          summaryText: document.getElementById('ticCheckoutSummary').textContent || '',
          confirmDisabled: confirmBtn.disabled,
          confirmRect: { width: rConf.width, height: rConf.height },
          cancelRect: { width: rCanc.width, height: rCanc.height, cx: rCanc.left + rCanc.width / 2, cy: rCanc.top + rCanc.height / 2 },
        };
      })()`);

      assert.equal(emptyChk.inspectState.open, true);
      assert.equal(emptyChk.inspectState.mode, 'checkout');
      assert.ok(emptyChk.summaryText.includes('Add items to cart before checking out'), `Unexpected empty checkout summary: ${emptyChk.summaryText}`);
      assert.equal(emptyChk.confirmDisabled, true, 'Complete Checkout must be disabled when cart is empty');
      assert.ok(emptyChk.confirmRect.width >= 44 && emptyChk.confirmRect.height >= 44, 'Complete Checkout button < 44x44');
      assert.ok(emptyChk.cancelRect.width >= 44 && emptyChk.cancelRect.height >= 44, 'Cancel button < 44x44');

      // Cancel closes prompt
      await dispatchTouchTap(cdp, sessionId, emptyChk.cancelRect.cx, emptyChk.cancelRect.cy, { holdMs: 40 });
      await waitFrames(cdp, sessionId, 2);
      const afterCancelOpen = await evalJs(cdp, sessionId, `window.storePilot.getTouchInspectState().open`);
      assert.equal(afterCancelOpen, false, 'Cancel must close checkout confirmation card');

      // 5b. Populated cart checkout tap -> opens confirmation WITHOUT clearing cart, then Complete Checkout finalizes
      await evalJs(cdp, sessionId, `(() => {
        const item = window.storePilot.getRackCatalog().find((x) => x.floor === 1 && window.storePilot.getProductStock(x.key) > 0);
        window.storePilot.addMetaToMiniCart(item);
      })()`);
      await waitFrames(cdp, sessionId, 2);

      await dispatchTouchTap(cdp, sessionId, hitPt.x, hitPt.y, { holdMs: 50 });
      await waitFrames(cdp, sessionId, 2);

      const popChk = await evalJs(cdp, sessionId, `(() => {
        const confirmBtn = document.getElementById('ticCheckoutConfirmBtn');
        const rConf = confirmBtn.getBoundingClientRect();
        return {
          inspectState: window.storePilot.getTouchInspectState(),
          cartCountBeforeConfirm: window.storePilot.getMiniCartState().count,
          confirmDisabled: confirmBtn.disabled,
          confirmCx: rConf.left + rConf.width / 2,
          confirmCy: rConf.top + rConf.height / 2,
        };
      })()`);

      assert.equal(popChk.inspectState.open, true);
      assert.equal(popChk.inspectState.mode, 'checkout');
      assert.equal(popChk.cartCountBeforeConfirm, 1, 'Tapping checkout must NOT prematurely clear cart');
      assert.equal(popChk.confirmDisabled, false, 'Complete Checkout must be enabled when cart has items');

      await dispatchTouchTap(cdp, sessionId, popChk.confirmCx, popChk.confirmCy, { holdMs: 40 });
      await waitFrames(cdp, sessionId, 2);

      const afterConfirm = await evalJs(cdp, sessionId, `(() => ({
        open: window.storePilot.getTouchInspectState().open,
        cartCount: window.storePilot.getMiniCartState().count,
        toastText: document.getElementById('cartToast')?.textContent || '',
      }))()`);

      assert.equal(afterConfirm.open, false, 'Complete Checkout must close card');
      assert.equal(afterConfirm.cartCount, 0, 'Complete Checkout must finalize and clear cart');
      assert.ok(afterConfirm.toastText.includes('Checked out'), `Expected checkout toast, got: ${afterConfirm.toastText}`);
    });

    // -------------------------------------------------------------------------
    // 6. Thin/Flat SKU Off-Center 10-14px Touch Pick & Strict Wall Occlusion
    // -------------------------------------------------------------------------
    await t.test('Thin/flat SKU off-center (10-14px) resolves via touchRadiusPx:16 while occluded products remain strict', async () => {
      await setViewport(cdp, sessionId, 390, 844, true);

      // Find a thin/flat Floor 1 SKU (e.g. chocolate/bar/biscuit/wafer/slice on shelf 3-5) and an off-center 10-14px offset
      const thinCandidates = await evalJs(cdp, sessionId, `(() => {
        const cat = window.storePilot.getRackCatalog().filter((x) => x.floor === 1 && x.shelf >= 3 && x.shelf <= 5);
        const flatKeywords = /bar|chocolate|biscuit|wafer|butter|cheese|soap|pack|chip|noodle|cookie|slice/i;
        const preferred = cat.filter((x) => flatKeywords.test(x.name || '') || flatKeywords.test(x.model_path || ''));
        return [...preferred.slice(0, 15), ...cat.slice(0, 15)];
      })()`);

      let offCenterMatch = null;
      for (const cand of thinCandidates) {
        await evalJs(cdp, sessionId, `window.storePilot.reanchorToProductMeta(${JSON.stringify(cand)})`);
        await waitFrames(cdp, sessionId, 3);
        const found = await evalJs(cdp, sessionId, `(() => {
          const m = ${JSON.stringify(cand)};
          const canvas = document.querySelector('body > canvas');
          const proj = window.storePilot.projectWorldToClient(m.worldX, m.worldY, m.worldZ);
          if (!proj.visible) return null;
          // Search 10-14px ring offsets on unobstructed canvas where center ray misses (kind==='none') but touchRadiusPx=16 hits product
          for (const dist of [11, 12, 13, 14, 10]) {
            for (let deg = 0; deg < 360; deg += 30) {
              const rad = (deg * Math.PI) / 180;
              const px = proj.x + Math.cos(rad) * dist;
              const py = proj.y + Math.sin(rad) * dist;
              if (document.elementFromPoint(px, py) !== canvas) continue;
              const miss = window.storePilot.pickPointerTargetAt(px, py, { touchRadiusPx: 0 });
              if (miss.kind !== 'none') continue;
              const hit = window.storePilot.pickPointerTargetAt(px, py, { touchRadiusPx: 16 });
              if (hit.kind === 'product' && hit.meta) {
                return { px, py, dist, expectedKey: hit.meta.key, candKey: m.key };
              }
            }
          }
          return null;
        })()`);
        if (found) {
          offCenterMatch = { cand, ...found };
          break;
        }
      }
      assert.ok(offCenterMatch, 'Must find a Floor 1 thin/flat product where 10-14px offset misses center ray and hits via touchRadiusPx:16');

      await dispatchTouchTap(cdp, sessionId, offCenterMatch.px, offCenterMatch.py, { holdMs: 50 });
      await waitFrames(cdp, sessionId, 2);

      const offTapRes = await evalJs(cdp, sessionId, `window.storePilot.getTouchInspectState()`);
      assert.equal(offTapRes.open, true, 'Off-center 10-14px touch tap on thin SKU must open #touchInspectCard');
      assert.equal(offTapRes.mode, 'product');

      // Strict occlusion test: place camera on Back side of Rack B facing eye-level Front-side product through Rack B wall
      const occProbe = await evalJs(cdp, sessionId, `(() => {
        document.getElementById('ticCloseBtn')?.click();
        const frontB = window.storePilot.getRackCatalog().find((x) => x.floor === 1 && x.rack === 'Rack B' && x.side === 'Front' && x.shelf >= 3 && x.shelf <= 5);
        if (!frontB) return null;
        // Opposite side of Rack B (rackCenterX = -0.85, Back side aisle x = -0.13) looking -X toward frontB
        const camX = -0.13;
        const camZ = frontB.worldZ;
        const yaw = Math.PI * 0.5; // -sin(pi/2) = -1 -> looking in -X direction through Rack B wall
        const pitch = Math.max(-0.55, Math.min(0.45, Math.atan2((frontB.worldY || 0.7) - 1.32, Math.abs(frontB.worldX - camX))));
        window.storePilot.reanchorToPose({ floor: 1, x: camX, z: camZ, yaw, pitch, skipWalkableSnap: true });
        return frontB;
      })()`);
      assert.ok(occProbe, 'Expected Rack B Front product for occlusion test');
      await waitFrames(cdp, sessionId, 3);

      const occRes = await evalJs(cdp, sessionId, `(() => {
        const m = ${JSON.stringify(occProbe)};
        const proj = window.storePilot.projectWorldToClient(m.worldX, m.worldY, m.worldZ);
        const pick = window.storePilot.pickPointerTargetAt(proj.x, proj.y, { touchRadiusPx: 16 });
        return { proj, pick };
      })()`);
      assert.equal(occRes.proj.visible, true, 'Occluded product coordinate should project within camera frustum');
      assert.equal(occRes.pick.kind, 'none', `Occluded product must NOT be picked through wall (got ${JSON.stringify(occRes.pick)})`);
      assert.equal(occRes.pick.occluded, true, 'Occluded pick must report occluded: true');

      await dispatchTouchTap(cdp, sessionId, occRes.proj.x, occRes.proj.y, { holdMs: 50 });
      await waitFrames(cdp, sessionId, 2);
      const occOpen = await evalJs(cdp, sessionId, `window.storePilot.getTouchInspectState().open`);
      assert.equal(occOpen, false, 'Touch tapping occluded product behind rack wall must NOT open #touchInspectCard');
    });

    // -------------------------------------------------------------------------
    // 7. Landscape 844x390 #touchInspectCard Fit (OOS Product & Checkout Mode)
    // -------------------------------------------------------------------------
    await t.test('Landscape 844x390 #touchInspectCard fits cleanly in both OOS product mode and checkout mode', async () => {
      await setViewport(cdp, sessionId, 844, 390, true);

      // 7a. OOS Product mode with alternatives expanded
      const oosLand = await evalJs(cdp, sessionId, `(() => {
        const prod = window.storePilot.getRackCatalog().find((x) => x.floor === 1 && x.shelf >= 3 && x.shelf <= 5);
        window.storePilot.setProductStock(prod.key, 0, { persist: true, refresh: true });
        window.storePilot.reanchorToProductMeta(prod);
        return prod;
      })()`);
      await waitFrames(cdp, sessionId, 3);
      const oosPt = await evalJs(cdp, sessionId, `(() => {
        const m = ${JSON.stringify(oosLand)};
        const canvas = document.querySelector('body > canvas');
        const p = window.storePilot.projectWorldToClient(m.worldX, m.worldY, m.worldZ);
        if (document.elementFromPoint(p.x, p.y) === canvas && window.storePilot.pickPointerTargetAt(p.x, p.y, { touchRadiusPx: 16 }).kind === 'product') {
          return p;
        }
        for (let dy = -12; dy <= 12; dy += 4) {
          for (let dx = -12; dx <= 12; dx += 4) {
            if (document.elementFromPoint(p.x + dx, p.y + dy) === canvas && window.storePilot.pickPointerTargetAt(p.x + dx, p.y + dy, { touchRadiusPx: 16 }).kind === 'product') {
              return { x: p.x + dx, y: p.y + dy };
            }
          }
        }
        return p;
      })()`);
      await dispatchTouchTap(cdp, sessionId, oosPt.x, oosPt.y, { holdMs: 50 });
      await waitFrames(cdp, sessionId, 2);

      const prodFit = await evalJs(cdp, sessionId, `(() => {
        const card = document.getElementById('touchInspectCard');
        const hudTop = document.querySelector('.hud-top');
        const r = card.getBoundingClientRect();
        const hr = hudTop.getBoundingClientRect();
        return {
          open: window.storePilot.getTouchInspectState().open,
          mode: window.storePilot.getTouchInspectState().mode,
          card: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
          hudTopBottom: hr.bottom,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        };
      })()`);
      assert.equal(prodFit.open, true);
      assert.equal(prodFit.mode, 'product');
      assert.ok(prodFit.card.top >= prodFit.hudTopBottom - 0.5, `Landscape OOS card top (${prodFit.card.top}) overlaps hud-top bottom (${prodFit.hudTopBottom})`);
      assert.ok(prodFit.card.bottom <= 390 + 0.5, `Landscape OOS card bottom (${prodFit.card.bottom}) exceeds 390`);
      assert.ok(prodFit.card.width <= 461, `Landscape card width (${prodFit.card.width}) > 460px`);
      assert.ok(prodFit.scrollWidth <= prodFit.innerWidth, `Landscape OOS horizontal overflow ${prodFit.scrollWidth} > ${prodFit.innerWidth}`);

      // 7b. Checkout mode in 844x390 landscape
      await evalJs(cdp, sessionId, `(() => {
        document.getElementById('ticCloseBtn')?.click();
        const st1 = (window.storePilot.getCheckoutStationsInfo() || []).find((s) => s.floor === 1);
        window.storePilot.reanchorToPose({ floor: 1, x: st1.center.x, z: st1.bounds.maxZ + 0.95, yaw: 0, pitch: -0.45, skipWalkableSnap: true });
      })()`);
      await waitFrames(cdp, sessionId, 3);
      const chkLandPt = await evalJs(cdp, sessionId, `(() => {
        for (const py of [0.60, 0.65, 0.55, 0.70]) {
          const hit = window.storePilot.pickPointerTargetAt(window.innerWidth * 0.5, window.innerHeight * py, { touchRadiusPx: 16 });
          if (hit.kind === 'checkout') return { x: window.innerWidth * 0.5, y: window.innerHeight * py };
        }
        return null;
      })()`);
      assert.ok(chkLandPt, 'Expected Floor 1 checkout point in landscape');
      await dispatchTouchTap(cdp, sessionId, chkLandPt.x, chkLandPt.y, { holdMs: 50 });
      await waitFrames(cdp, sessionId, 2);

      const chkFit = await evalJs(cdp, sessionId, `(() => {
        const card = document.getElementById('touchInspectCard');
        const hudTop = document.querySelector('.hud-top');
        const r = card.getBoundingClientRect();
        const hr = hudTop.getBoundingClientRect();
        return {
          open: window.storePilot.getTouchInspectState().open,
          mode: window.storePilot.getTouchInspectState().mode,
          card: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
          hudTopBottom: hr.bottom,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      })()`);
      assert.equal(chkFit.open, true);
      assert.equal(chkFit.mode, 'checkout');
      assert.ok(chkFit.card.top >= chkFit.hudTopBottom - 0.5, `Landscape checkout card top (${chkFit.card.top}) overlaps hud-top bottom (${chkFit.hudTopBottom})`);
      assert.ok(chkFit.card.bottom <= 390 + 0.5, `Landscape checkout card bottom (${chkFit.card.bottom}) exceeds 390`);
      assert.ok(chkFit.scrollWidth <= chkFit.innerWidth, `Landscape checkout horizontal overflow ${chkFit.scrollWidth} > ${chkFit.innerWidth}`);
    });

    // -------------------------------------------------------------------------
    // 8. Desktop 1280x800 Sanity Check (Mouse Hover & Click-to-Add)
    // -------------------------------------------------------------------------
    await t.test('Desktop 1280x800 sanity: mouse hover displays #hoverProductCard and click adds to cart without #touchInspectCard', async () => {
      await setViewport(cdp, sessionId, 1280, 800, false);

      const deskSetup = await evalJs(cdp, sessionId, `(() => {
        document.getElementById('ticCloseBtn')?.click();
        document.getElementById('miniCartClearBtn')?.click();
        window.storePilot.resetAllProductStock();
        const canvas = document.querySelector('body > canvas');
        const candidates = window.storePilot.getRackCatalog().filter((x) => x.floor === 1 && x.shelf >= 5 && window.storePilot.getProductStock(x.key) >= 2);
        for (const item of candidates) {
          window.storePilot.reanchorToProductMeta(item);
          const proj = window.storePilot.projectWorldToClient(item.worldX, item.worldY, item.worldZ);
          if (proj.visible && document.elementFromPoint(proj.x, proj.y) === canvas) {
            return item;
          }
        }
        return null;
      })()`);
      assert.ok(deskSetup, 'Expected an unobstructed Floor 1 product for desktop test');
      await waitFrames(cdp, sessionId, 3);

      const deskPt = await evalJs(cdp, sessionId, `(() => {
        const m = ${JSON.stringify(deskSetup)};
        const canvas = document.querySelector('body > canvas');
        const proj = window.storePilot.projectWorldToClient(m.worldX, m.worldY, m.worldZ);
        for (let dy = -8; dy <= 8; dy += 4) {
          for (let dx = -8; dx <= 8; dx += 4) {
            const tx = proj.x + dx;
            const ty = proj.y + dy;
            if (document.elementFromPoint(tx, ty) !== canvas) continue;
            const hit = window.storePilot.pickPointerTargetAt(tx, ty);
            if (hit.kind === 'product' && hit.meta) {
              return { x: tx, y: ty, key: hit.meta.key };
            }
          }
        }
        return null;
      })()`);
      assert.ok(deskPt, 'Desktop raycast must hit Floor 1 product');

      // Real mouse move via CDP + pointermove verification
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: Math.round(deskPt.x),
        y: Math.round(deskPt.y),
      }, sessionId);
      await new Promise((r) => setTimeout(r, 80));

      const afterHover = await evalJs(cdp, sessionId, `(() => ({
        hoverDisplay: document.getElementById('hoverProductCard').style.display,
        hoverName: document.getElementById('hpcName').textContent,
        touchInspectOpen: window.storePilot.getTouchInspectState().open,
      }))()`);
      assert.equal(afterHover.hoverDisplay, 'block', 'Desktop mouse hover must show #hoverProductCard');
      assert.ok(afterHover.hoverName.length > 0);
      assert.equal(afterHover.touchInspectOpen, false, 'Desktop mouse hover must not open #touchInspectCard');

      // Real mouse click via CDP
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: Math.round(deskPt.x),
        y: Math.round(deskPt.y),
        button: 'left',
        clickCount: 1,
      }, sessionId);
      await new Promise((r) => setTimeout(r, 40));
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: Math.round(deskPt.x),
        y: Math.round(deskPt.y),
        button: 'left',
        clickCount: 1,
      }, sessionId);
      await waitFrames(cdp, sessionId, 2);

      const afterClick = await evalJs(cdp, sessionId, `(() => ({
        cartCount: window.storePilot.getMiniCartState().count,
        touchInspectOpen: window.storePilot.getTouchInspectState().open,
      }))()`);
      assert.equal(afterClick.cartCount, 1, 'Desktop mouse click must add product directly to cart');
      assert.equal(afterClick.touchInspectOpen, false, 'Desktop mouse click must NOT open #touchInspectCard');
    });

    // -------------------------------------------------------------------------
    // 9. Pointer-Cleanup Regressions (Release over Card / Wrap Padding / Blur)
    // -------------------------------------------------------------------------
    await t.test('Pointer cleanup regressions: drag released on #touchInspectCard, .mobile-controls-wrap padding, and window blur mid-drag', async () => {
      await setViewport(cdp, sessionId, 390, 844, true);

      // Prepare an unobstructed Floor 1 product & open #touchInspectCard for Scenario 1
      const prodMeta = await evalJs(cdp, sessionId, `(() => {
        document.getElementById('ticCloseBtn')?.click();
        const canvas = document.querySelector('body > canvas');
        const cat = window.storePilot.getRackCatalog().filter((x) => x.floor === 1 && x.shelf >= 5);
        for (const item of cat) {
          window.storePilot.reanchorToProductMeta(item);
          const proj = window.storePilot.projectWorldToClient(item.worldX, item.worldY, item.worldZ);
          if (proj.visible && document.elementFromPoint(proj.x, proj.y) === canvas) {
            return { item, proj };
          }
        }
        return null;
      })()`);
      assert.ok(prodMeta, 'Expected unobstructed Floor 1 product for pointer-cleanup test');
      await waitFrames(cdp, sessionId, 3);
      await dispatchTouchTap(cdp, sessionId, prodMeta.proj.x, prodMeta.proj.y, { holdMs: 45 });
      await waitFrames(cdp, sessionId, 2);

      const prepTargets = await evalJs(cdp, sessionId, `(() => {
        const card = document.getElementById('touchInspectCard');
        const wrap = document.getElementById('mobileControlsWrap');
        const cr = card.getBoundingClientRect();
        const wr = wrap.getBoundingClientRect();
        return {
          cardOpen: window.storePilot.getTouchInspectState().open,
          cardPt: { x: Math.round(cr.left + cr.width * 0.5), y: Math.round(cr.top + cr.height * 0.5) },
          wrapPadPt: { x: Math.round(wr.left + 3), y: Math.round(wr.top + 3) },
        };
      })()`);
      assert.equal(prepTargets.cardOpen, true, '#touchInspectCard must be open for release-over-card scenario');

      const assertCleanAfterRelease = async (label, nextPointerId) => {
        const stateAfter = await evalJs(cdp, sessionId, `({
          cursor: document.querySelector('body > canvas').style.cursor,
          heading: window.storePilot.getLocalizationState().heading,
        })`);
        assert.notEqual(stateAfter.cursor, 'grabbing', `${label}: canvas cursor must not stay 'grabbing'`);

        // Unpressed mouseMoved (buttons: 0) must NOT spin camera
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 110, y: 180, buttons: 0 }, sessionId);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 260, y: 185, buttons: 0 }, sessionId);
        await waitFrames(cdp, sessionId, 3);

        const afterUnpressed = await evalJs(cdp, sessionId, `window.storePilot.getLocalizationState().heading`);
        assert.ok(
          Math.abs(afterUnpressed - stateAfter.heading) < 1e-4,
          `${label}: unpressed mouseMoved spun camera (${stateAfter.heading} -> ${afterUnpressed})`
        );

        // Subsequent PointerEvent drag on <canvas> must still work
        const dragDelta = await evalJs(cdp, sessionId, `(() => {
          const canvas = document.querySelector('body > canvas');
          const before = window.storePilot.getLocalizationState().heading;
          canvas.dispatchEvent(new PointerEvent('pointerdown', {
            bubbles: true, cancelable: true, pointerId: ${nextPointerId}, pointerType: 'mouse', clientX: 160, clientY: 180, buttons: 1,
          }));
          canvas.dispatchEvent(new PointerEvent('pointermove', {
            bubbles: true, cancelable: true, pointerId: ${nextPointerId}, pointerType: 'mouse', clientX: 215, clientY: 185, buttons: 1,
          }));
          canvas.dispatchEvent(new PointerEvent('pointerup', {
            bubbles: true, cancelable: true, pointerId: ${nextPointerId}, pointerType: 'mouse', clientX: 215, clientY: 185, buttons: 0,
          }));
          return { before };
        })()`);
        await waitFrames(cdp, sessionId, 3);
        const afterDrag = await evalJs(cdp, sessionId, `window.storePilot.getLocalizationState().heading`);
        assert.ok(
          Math.abs(afterDrag - dragDelta.before) > 0.05,
          `${label}: subsequent PointerEvent drag did not rotate camera (${dragDelta.before} -> ${afterDrag})`
        );
      };

      // Scenario 1: Drag started on <canvas> and released over #touchInspectCard
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 195, y: 180, button: 'left', clickCount: 1, buttons: 1 }, sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 230, y: 185, button: 'left', buttons: 1 }, sessionId);
      await waitFrames(cdp, sessionId, 2);
      const cur1 = await evalJs(cdp, sessionId, `document.querySelector('body > canvas').style.cursor`);
      assert.equal(cur1, 'grabbing', 'Scenario 1: expected cursor=grabbing mid-drag');
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: prepTargets.cardPt.x,
        y: prepTargets.cardPt.y,
        button: 'left',
        clickCount: 1,
        buttons: 0,
      }, sessionId);
      await waitFrames(cdp, sessionId, 2);
      await assertCleanAfterRelease('Release over #touchInspectCard', 501);

      // Scenario 2: Drag started on <canvas> and released over .mobile-controls-wrap outer padding
      await evalJs(cdp, sessionId, `document.getElementById('ticCloseBtn')?.click()`);
      await waitFrames(cdp, sessionId, 2);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 195, y: 180, button: 'left', clickCount: 1, buttons: 1 }, sessionId);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 230, y: 185, button: 'left', buttons: 1 }, sessionId);
      await waitFrames(cdp, sessionId, 2);
      const cur2 = await evalJs(cdp, sessionId, `document.querySelector('body > canvas').style.cursor`);
      assert.equal(cur2, 'grabbing', 'Scenario 2: expected cursor=grabbing mid-drag');
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: prepTargets.wrapPadPt.x,
        y: prepTargets.wrapPadPt.y,
        button: 'left',
        clickCount: 1,
        buttons: 0,
      }, sessionId);
      await waitFrames(cdp, sessionId, 2);
      await assertCleanAfterRelease('Release over .mobile-controls-wrap padding', 502);

      // Scenario 3: window blur mid-drag on <canvas>
      const midBlur = await evalJs(cdp, sessionId, `(() => {
        const canvas = document.querySelector('body > canvas');
        canvas.dispatchEvent(new PointerEvent('pointerdown', {
          bubbles: true, cancelable: true, pointerId: 503, pointerType: 'mouse', clientX: 195, clientY: 180, buttons: 1,
        }));
        canvas.dispatchEvent(new PointerEvent('pointermove', {
          bubbles: true, cancelable: true, pointerId: 503, pointerType: 'mouse', clientX: 235, clientY: 185, buttons: 1,
        }));
        const cursorDuring = canvas.style.cursor;
        window.dispatchEvent(new Event('blur'));
        return { cursorDuring, cursorAfterBlur: canvas.style.cursor };
      })()`);
      assert.equal(midBlur.cursorDuring, 'grabbing', 'Scenario 3: expected cursor=grabbing mid-drag');
      assert.notEqual(midBlur.cursorAfterBlur, 'grabbing', 'Scenario 3: blur must clear cursor=grabbing');
      await waitFrames(cdp, sessionId, 2);
      await assertCleanAfterRelease('Window blur mid-drag', 504);
    });

    // -------------------------------------------------------------------------
    // 10. Zero pageerror & console.error across all viewports and interactions
    // -------------------------------------------------------------------------
    assert.deepEqual(pageErrors, [], `Page errors observed: ${pageErrors.join(' | ')}`);
    assert.deepEqual(consoleErrors, [], `Console errors observed: ${consoleErrors.join(' | ')}`);
  } finally {
    if (cdp) cdp.close();
    if (proc && !proc.killed) {
      try { proc.kill('SIGTERM'); } catch { }
    }
    if (ownedServer) {
      try { ownedServer.close(); } catch { }
    }
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { }
  }
});
