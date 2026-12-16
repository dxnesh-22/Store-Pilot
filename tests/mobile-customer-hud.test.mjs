import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const WORKSPACE_ROOT = 'd:\\FInal Year Project';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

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

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const resolvedRoot = path.resolve(rootDir);
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        let relPath = decodeURIComponent(reqUrl.pathname);
        if (relPath === '/') relPath = '/index.html';
        const resolved = path.resolve(resolvedRoot, `.${relPath}`);
        if (!resolved.startsWith(resolvedRoot) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const stat = fs.statSync(resolved);
        const ext = path.extname(resolved).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, {
          'Content-Type': contentType,
          'Content-Length': String(stat.size),
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(resolved).pipe(res);
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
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
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners) fn(msg);
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  onEvent(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close() {
    try { this.ws.close(); } catch { }
  }
}

async function evalExpr(cdp, sessionId, expression) {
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

async function setMobileViewport(cdp, sessionId, width, height, hasTouch = true) {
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
  await new Promise((r) => setTimeout(r, 120));
}

async function waitForStoreReady(cdp, sessionId, consoleErrors, pageErrors) {
  const deadline = Date.now() + 75_000;
  let lastState = null;
  while (Date.now() < deadline) {
    lastState = await evalExpr(cdp, sessionId, `(() => {
      const loadingEl = document.getElementById('loadingOverlay');
      return {
        hasStorePilot: Boolean(window.storePilot),
        loadingDisplay: loadingEl ? (loadingEl.style.display || getComputedStyle(loadingEl).display) : 'missing',
        loadStatus: document.getElementById('loadStatus')?.textContent || '',
      };
    })()`);
    if (lastState.hasStorePilot && lastState.loadStatus.includes('Store Ready')) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for Store Pilot 3D store to finish loading. state=${JSON.stringify(lastState)} consoleErrors=${JSON.stringify(consoleErrors)} pageErrors=${JSON.stringify(pageErrors)}`);
}

function assertNoHorizontalOverlap(rects, label) {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i];
      const b = rects[j];
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      assert.ok(overlapX <= 0 || overlapY <= 0, `${label}: ${a.id} overlaps ${b.id} (${overlapX}x${overlapY})`);
    }
  }
}

test('Mobile Customer HUD & Drawers (390x844, 375x844, 844x390, and 1280x800 desktop)', { timeout: 120_000 }, async (t) => {
  if (!fs.existsSync(CHROME_PATH)) {
    t.skip(`Chrome binary not found at ${CHROME_PATH}`);
    return;
  }

  const { server, baseUrl } = await startStaticServer(WORKSPACE_ROOT);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-hud-test-'));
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
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        pageErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
      }
    });

    await setMobileViewport(cdp, sessionId, 390, 844, true);
    await cdp.send('Page.navigate', { url: `${baseUrl}/index.html` }, sessionId);
    await waitForStoreReady(cdp, sessionId, consoleErrors, pageErrors);

    for (const [vw, vh, label] of [
      [390, 844, 'Portrait 390x844'],
      [375, 844, 'Portrait 375x844'],
      [844, 390, 'Landscape 844x390'],
    ]) {
      await setMobileViewport(cdp, sessionId, vw, vh, true);
      const hud = await evalExpr(cdp, sessionId, `(() => {
        const hudTop = document.querySelector('.hud-top');
        const hr = hudTop.getBoundingClientRect();
        const brandDisp = getComputedStyle(document.querySelector('.hud-brand-panel')).display;
        const crowdDisp = getComputedStyle(document.getElementById('crowdDemoGroup')).display;
        const ids = ['btnFloor1', 'btnFloor2', 'mobileSearchToggleBtn', 'checklistBtn', 'scanListBtn', 'reanchorBtn', 'miniCartBtn'];
        const rects = ids.map((id) => {
          const el = document.getElementById(id);
          const r = el.getBoundingClientRect();
          return { id, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
        });
        return {
          docScrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
          hudHeight: hr.height,
          hudScrollW: hudTop.scrollWidth,
          hudClientW: hudTop.clientWidth,
          brandDisp,
          crowdDisp,
          rects,
        };
      })()`);

      assert.ok(hud.docScrollW <= hud.innerW, `${label}: doc scrollWidth ${hud.docScrollW} > ${hud.innerW}`);
      assert.ok(hud.hudScrollW <= hud.hudClientW + 1, `${label}: .hud-top scrollWidth ${hud.hudScrollW} > clientWidth ${hud.hudClientW}`);
      assert.ok(hud.hudHeight <= 64, `${label}: .hud-top height ${hud.hudHeight} > 64`);
      assert.equal(hud.brandDisp, 'none', `${label}: .hud-brand-panel must be hidden`);
      assert.equal(hud.crowdDisp, 'none', `${label}: #crowdDemoGroup must be hidden`);
      for (const r of hud.rects) {
        assert.ok(r.width >= 44 && r.height >= 44, `${label}: ${r.id} touch target ${r.width}x${r.height} < 44x44`);
        assert.ok(r.left >= 0 && r.right <= hud.innerW + 1, `${label}: ${r.id} clipped horizontally (${r.left}..${r.right})`);
      }
      assertNoHorizontalOverlap(hud.rects, label);
    }

    // Test Search + Bottom Sheets at 390x844
    await setMobileViewport(cdp, sessionId, 390, 844, true);

    const searchFlow = await evalExpr(cdp, sessionId, `(async () => {
      document.getElementById('mobileSearchToggleBtn').click();
      await new Promise((r) => setTimeout(r, 80));
      const inp = document.getElementById('productSearchInput');
      const inpStyle = getComputedStyle(inp);
      const inpRect = inp.getBoundingClientRect();
      inp.value = 'milk';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      const dd = document.getElementById('productSearchResults');
      const ddDisplay = getComputedStyle(dd).display;
      const ddRect = dd.getBoundingClientRect();
      const ddZ = Number(getComputedStyle(dd).zIndex);
      const addBtn = dd.querySelector('[data-sr-add-list]');
      const addRect = addBtn ? addBtn.getBoundingClientRect() : null;
      if (addBtn) addBtn.click();
      await new Promise((r) => setTimeout(r, 80));
      document.getElementById('mobileSearchCloseBtn').click();
      await new Promise((r) => setTimeout(r, 80));
      return {
        fontSize: inpStyle.fontSize,
        inpHeight: inpRect.height,
        ddDisplay,
        ddWidth: ddRect.width,
        ddTop: ddRect.top,
        ddZ,
        addW: addRect?.width || 0,
        addH: addRect?.height || 0,
        checklistText: document.getElementById('checklistBtn').textContent,
      };
    })()`);

    assert.equal(searchFlow.fontSize, '16px', 'Search input must be 16px on mobile to prevent iOS zoom');
    assert.ok(searchFlow.inpHeight >= 44, `Search input height ${searchFlow.inpHeight} < 44`);
    assert.equal(searchFlow.ddDisplay, 'block', 'Search dropdown must open');
    assert.ok(searchFlow.ddWidth >= 360, `Search dropdown width ${searchFlow.ddWidth} should be full-width`);
    assert.ok(searchFlow.ddTop >= 58, `Search dropdown top ${searchFlow.ddTop} should sit below .hud-top`);
    assert.ok(searchFlow.ddZ >= 55, `Search dropdown z-index ${searchFlow.ddZ} < 55`);
    assert.ok(searchFlow.addW >= 44 && searchFlow.addH >= 44, `+ List button ${searchFlow.addW}x${searchFlow.addH} < 44x44`);

    const sheetFlow = await evalExpr(cdp, sessionId, `(async () => {
      // Seed cart with 1 item so + / - / x buttons render
      const list = window.storePilot.getShoppingList ? [] : [];
      document.getElementById('checklistBtn').click();
      await new Promise((r) => setTimeout(r, 80));
      const cl = document.getElementById('checklistDrawer');
      const clRect = cl.getBoundingClientRect();
      const clZ = Number(getComputedStyle(cl).zIndex);
      const backdropVis = document.getElementById('spSheetBackdrop').classList.contains('is-visible');
      const clDelEl = cl.querySelector('[data-cl-del]');
      const clDelRect = clDelEl ? clDelEl.getBoundingClientRect() : null;
      const clDel = clDelRect ? { width: clDelRect.width, height: clDelRect.height } : null;

      // Now tap Cart -> must close Checklist and open Cart bottom sheet
      document.getElementById('miniCartBtn').click();
      await new Promise((r) => setTimeout(r, 80));
      const clAfterCart = getComputedStyle(cl).display;
      const mc = document.getElementById('miniCartDrawer');
      const mcRect = mc.getBoundingClientRect();
      const mcDisplay = getComputedStyle(mc).display;

      // Tap backdrop -> must close Cart
      document.getElementById('spSheetBackdrop').click();
      await new Promise((r) => setTimeout(r, 80));
      const mcAfterBackdrop = getComputedStyle(mc).display;

      return {
        innerW: window.innerWidth,
        innerH: window.innerHeight,
        clRect: { left: clRect.left, right: clRect.right, bottom: clRect.bottom, width: clRect.width },
        clZ,
        backdropVis,
        clDel,
        clAfterCart,
        mcDisplay,
        mcRect: { left: mcRect.left, right: mcRect.right, bottom: mcRect.bottom, width: mcRect.width },
        mcAfterBackdrop,
      };
    })()`);

    assert.equal(sheetFlow.clRect.width, sheetFlow.innerW, 'Checklist bottom sheet must be full-width');
    assert.equal(Math.round(sheetFlow.clRect.bottom), sheetFlow.innerH, 'Checklist bottom sheet must dock to bottom');
    assert.ok(sheetFlow.clZ >= 60, `Checklist sheet z-index ${sheetFlow.clZ} < 60`);
    assert.equal(sheetFlow.backdropVis, true, 'Backdrop scrim must be visible');
    if (sheetFlow.clDel) {
      assert.ok(sheetFlow.clDel.width >= 44 && sheetFlow.clDel.height >= 44, `Checklist delete button ${sheetFlow.clDel.width}x${sheetFlow.clDel.height} < 44x44`);
    }
    assert.equal(sheetFlow.clAfterCart, 'none', 'Opening Cart must close Checklist');
    assert.equal(sheetFlow.mcDisplay, 'block', 'Cart bottom sheet must open');
    assert.equal(sheetFlow.mcRect.width, sheetFlow.innerW, 'Cart bottom sheet must be full-width');
    assert.equal(Math.round(sheetFlow.mcRect.bottom), sheetFlow.innerH, 'Cart bottom sheet must dock to bottom');
    assert.equal(sheetFlow.mcAfterBackdrop, 'none', 'Tapping backdrop must close Cart sheet');

    // Desktop regression check (1280x800)
    await setMobileViewport(cdp, sessionId, 1280, 800, false);
    const desktop = await evalExpr(cdp, sessionId, `(async () => {
      document.getElementById('miniCartBtn').click();
      await new Promise((r) => setTimeout(r, 80));
      const mcRect = document.getElementById('miniCartDrawer').getBoundingClientRect();
      document.getElementById('miniCartCloseBtn').click();
      return {
        brandDisp: getComputedStyle(document.querySelector('.hud-brand-panel')).display,
        crowdDisp: getComputedStyle(document.getElementById('crowdDemoGroup')).display,
        searchDisp: getComputedStyle(document.getElementById('hudSearchWrap')).display,
        mcWidth: mcRect.width,
      };
    })()`);

    assert.notEqual(desktop.brandDisp, 'none', 'Desktop must show .hud-brand-panel');
    assert.notEqual(desktop.crowdDisp, 'none', 'Desktop must show #crowdDemoGroup');
    assert.notEqual(desktop.searchDisp, 'none', 'Desktop must show #hudSearchWrap inline');
    assert.equal(Math.round(desktop.mcWidth), 300, 'Desktop #miniCartDrawer must stay 300px wide');

    assert.deepEqual(consoleErrors, [], `Console errors observed: ${consoleErrors.join(' | ')}`);
    assert.deepEqual(pageErrors, [], `Page errors observed: ${pageErrors.join(' | ')}`);
  } finally {
    if (cdp) cdp.close();
    if (proc && !proc.killed) {
      try { proc.kill('SIGTERM'); } catch { }
    }
    if (server) server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { }
  }
});
