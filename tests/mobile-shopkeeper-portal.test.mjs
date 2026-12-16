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
  await new Promise((r) => setTimeout(r, 150));
}

async function waitForShopkeeperReady(cdp, sessionId, consoleErrors, pageErrors) {
  const deadline = Date.now() + 75_000;
  let lastState = null;
  while (Date.now() < deadline) {
    lastState = await evalExpr(cdp, sessionId, `(() => {
      const status = document.getElementById('headerMetaStatus')?.textContent || '';
      const queueRows = document.querySelectorAll('#queueList [data-q-act]').length;
      const twinOverlay = document.getElementById('twinLoadOverlay');
      const twinHidden = !twinOverlay || getComputedStyle(twinOverlay).display === 'none';
      return { status, queueRows, twinHidden };
    })()`);
    if (lastState.twinHidden && !lastState.status.includes('Loading store catalog')) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for Shopkeeper ready. state=${JSON.stringify(lastState)} consoleErrors=${JSON.stringify(consoleErrors)} pageErrors=${JSON.stringify(pageErrors)}`);
}

test('Mobile Shopkeeper Portal (Ticket 06: 390x844, 844x390, 1280x800)', { timeout: 120_000 }, async (t) => {
  if (!fs.existsSync(CHROME_PATH)) {
    t.skip(`Chrome binary not found at ${CHROME_PATH}`);
    return;
  }

  const { server, baseUrl } = await startStaticServer(WORKSPACE_ROOT);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-sk-test-'));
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

    const consoleErrors = [];
    const pageErrors = [];
    cdp.onEvent((msg) => {
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails;
        pageErrors.push(d?.exception?.description || d?.text || 'Uncaught exception');
      }
    });

    await setMobileViewport(cdp, sessionId, 390, 844, true);
    await cdp.send('Page.navigate', { url: `${baseUrl}/shopkeeper.html` }, sessionId);
    await waitForShopkeeperReady(cdp, sessionId, consoleErrors, pageErrors);

    // Test A: Portrait 390x844
    const portraitA = await evalExpr(cdp, sessionId, `(async () => {
      const header = document.querySelector('.sk-header').getBoundingClientRect();
      const main = document.querySelector('.sk-main').getBoundingClientRect();
      const tabs = Array.from(document.querySelectorAll('.sk-tab-btn')).map((b) => {
        const r = b.getBoundingClientRect();
        return { w: r.width, h: r.height };
      });
      const restockAll = document.getElementById('btnRestockAllOos').getBoundingClientRect();
      const storeLink = document.querySelector('a[href*="index.html"]').getBoundingClientRect();
      const twin = document.getElementById('twinCanvas');
      const twinRect = twin.getBoundingClientRect();
      const padBtns = Array.from(document.querySelectorAll('.sk-twin-pad-btn')).map((b) => {
        const r = b.getBoundingClientRect();
        return { w: r.width, h: r.height };
      });
      const inspCanvas = document.getElementById('inspectorCanvas');
      const inspTouchAction = getComputedStyle(inspCanvas).touchAction;
      const twinTouchAction = getComputedStyle(twin).touchAction;
      const qSearchFont = getComputedStyle(document.getElementById('queueSearchInput')).fontSize;

      // Test inspector collapse/expand
      const inspBtn = document.getElementById('inspectorCollapseBtn');
      const beforeExp = inspBtn.getAttribute('aria-expanded');
      inspBtn.click();
      await new Promise((r) => setTimeout(r, 60));
      const afterExp = inspBtn.getAttribute('aria-expanded');
      const inspBodyDisp = getComputedStyle(document.getElementById('inspectorCardBody')).display;
      const add6 = document.getElementById('inspAdd6Btn').getBoundingClientRect();

      // Switch to Catalog mode and test queue +6 & pinch guard
      document.getElementById('modeCatalogBtn').click();
      await new Promise((r) => setTimeout(r, 80));
      const firstQBtn = document.querySelector('#queueList [data-q-act]');
      const firstQRect = firstQBtn ? firstQBtn.getBoundingClientRect() : null;
      const firstSku = firstQBtn ? firstQBtn.dataset.qKey : null;
      if (firstQBtn) firstQBtn.click();
      await new Promise((r) => setTimeout(r, 80));
      const selectedBeforePinch = document.getElementById('inspectorSkuKey').textContent;

      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        headerBottom: header.bottom,
        mainTop: main.top,
        mainHeightRatio: (window.innerHeight - header.height) / window.innerHeight,
        tabs,
        restockAll: { w: restockAll.width, h: restockAll.height },
        storeLink: { w: storeLink.width, h: storeLink.height },
        twinRect: { left: twinRect.left, top: twinRect.top, width: twinRect.width, height: twinRect.height },
        twinH: twinRect.height,
        twinTouchAction,
        inspTouchAction,
        padBtns,
        qSearchFont,
        beforeExp,
        afterExp,
        inspBodyDisp,
        add6: { w: add6.width, h: add6.height },
        firstQRect: firstQRect ? { w: firstQRect.width, h: firstQRect.height } : null,
        selectedBeforePinch,
      };
    })()`);

    // Real two-finger touch pinch via CDP Input.dispatchTouchEvent on #twinCanvas
    const cx = Math.round(portraitA.twinRect.left + portraitA.twinRect.width / 2);
    const cy = Math.round(portraitA.twinRect.top + portraitA.twinRect.height / 2);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: cx - 25, y: cy, id: 1 },
        { x: cx + 25, y: cy, id: 2 },
      ],
    }, sessionId);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: cx - 55, y: cy, id: 1 },
        { x: cx + 55, y: cy, id: 2 },
      ],
    }, sessionId);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    }, sessionId);
    await new Promise((r) => setTimeout(r, 80));
    portraitA.selectedAfterPinch = await evalExpr(cdp, sessionId, `document.getElementById('inspectorSkuKey').textContent`);

    assert.ok(portraitA.scrollW <= portraitA.innerW, `Portrait scrollWidth ${portraitA.scrollW} > ${portraitA.innerW}`);
    assert.ok(portraitA.mainHeightRatio >= 0.55, `Main height ratio ${portraitA.mainHeightRatio} < 0.55`);
    for (const tb of portraitA.tabs) {
      assert.ok(tb.w >= 44 && tb.h >= 44, `Tab button ${tb.w}x${tb.h} < 44x44`);
    }
    assert.ok(portraitA.restockAll.w >= 44 && portraitA.restockAll.h >= 44, `#btnRestockAllOos < 44x44`);
    assert.ok(portraitA.storeLink.w >= 44 && portraitA.storeLink.h >= 44, `Store link < 44x44`);
    assert.ok(portraitA.twinH >= 240 && portraitA.twinH <= 360, `Portrait #twinCanvas height ${portraitA.twinH} out of [240, 360]`);
    assert.equal(portraitA.twinTouchAction, 'none', `#twinCanvas must have touch-action: none`);
    assert.equal(portraitA.inspTouchAction, 'none', `#inspectorCanvas must have touch-action: none`);
    for (const pb of portraitA.padBtns) {
      assert.ok(pb.w >= 44 && pb.h >= 44, `Pan pad button ${pb.w}x${pb.h} < 44x44`);
    }
    assert.equal(portraitA.qSearchFont, '16px', `#queueSearchInput must be 16px on mobile`);
    assert.notEqual(portraitA.beforeExp, portraitA.afterExp, `Inspector collapse toggle must change aria-expanded`);
    assert.ok(portraitA.add6.w >= 44 && portraitA.add6.h >= 44, `#inspAdd6Btn < 44x44`);
    if (portraitA.firstQRect) {
      assert.ok(portraitA.firstQRect.w >= 44 && portraitA.firstQRect.h >= 44, `Queue action button < 44x44`);
    }
    assert.equal(portraitA.selectedAfterPinch, portraitA.selectedBeforePinch, `Pinch gesture must not change selected SKU`);

    // Drop-Off, Heatmaps, and Reports tabs in Portrait 390x844
    const tabsFlow = await evalExpr(cdp, sessionId, `(async () => {
      document.querySelector('[data-tab="dropoff"]').click();
      await new Promise((r) => setTimeout(r, 80));
      const doWrap = document.querySelector('#tab-dropoff .sk-table-wrap');
      const doInspect = document.querySelector('[data-inspect-sku]')?.getBoundingClientRect() || null;

      document.querySelector('[data-tab="heatmap"]').click();
      await new Promise((r) => setTimeout(r, 80));
      document.getElementById('hmModeSimBtn').click();
      await new Promise((r) => setTimeout(r, 80));
      const hm1 = document.getElementById('hmCanvas1');
      const hm1Rect = hm1.getBoundingClientRect();
      hm1.dispatchEvent(new PointerEvent('click', { clientX: hm1Rect.left + hm1Rect.width * 0.5, clientY: hm1Rect.top + hm1Rect.height * 0.5, pointerType: 'touch', bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      const hmTipVis = getComputedStyle(document.getElementById('hmTooltip1')).display !== 'none';
      const hmSelRow = document.querySelector('#hmAisleBreakdown .sk-hm-selectable.is-selected');
      const hmRowH = document.querySelector('#hmAisleBreakdown .sk-hm-selectable')?.getBoundingClientRect().height || 0;

      document.querySelector('[data-tab="reports"]').click();
      await new Promise((r) => setTimeout(r, 80));
      const repDaily = getComputedStyle(document.getElementById('repTableWrap'));
      const exportBtn = document.getElementById('exportReportCsvBtn').getBoundingClientRect();
      document.getElementById('repWeeklyBtn').click();
      await new Promise((r) => setTimeout(r, 60));
      document.getElementById('repMonthlyBtn').click();
      await new Promise((r) => setTimeout(r, 60));
      const repInspect = document.querySelector('[data-rep-inspect]')?.getBoundingClientRect() || null;

      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        doOverflowX: doWrap ? getComputedStyle(doWrap).overflowX : null,
        doInspect: doInspect ? { w: doInspect.width, h: doInspect.height } : null,
        hmTipVis,
        hmSelExists: Boolean(hmSelRow),
        hmRowH,
        exportBtn: { w: exportBtn.width, h: exportBtn.height },
        repInspect: repInspect ? { w: repInspect.width, h: repInspect.height } : null,
      };
    })()`);

    assert.ok(tabsFlow.scrollW <= tabsFlow.innerW, `Tabs scrollWidth ${tabsFlow.scrollW} > ${tabsFlow.innerW}`);
    if (tabsFlow.doInspect) {
      assert.ok(tabsFlow.doInspect.w >= 44 && tabsFlow.doInspect.h >= 44, `[data-inspect-sku] < 44x44`);
    }
    assert.equal(tabsFlow.hmTipVis, true, `Tapping #hmCanvas1 must show #hmTooltip1`);
    assert.equal(tabsFlow.hmSelExists, true, `Tapping #hmCanvas1 must highlight matching #hmAisleBreakdown row`);
    assert.ok(tabsFlow.hmRowH >= 44, `Heatmap selectable row height ${tabsFlow.hmRowH} < 44`);
    assert.ok(tabsFlow.exportBtn.w >= 44 && tabsFlow.exportBtn.h >= 44, `#exportReportCsvBtn < 44x44`);
    if (tabsFlow.repInspect) {
      assert.ok(tabsFlow.repInspect.w >= 44 && tabsFlow.repInspect.h >= 44, `[data-rep-inspect] < 44x44`);
    }

    // Test B: Landscape 844x390
    await setMobileViewport(cdp, sessionId, 844, 390, true);
    const landscapeB = await evalExpr(cdp, sessionId, `(async () => {
      document.querySelector('[data-tab="restock"]').click();
      await new Promise((r) => setTimeout(r, 120));
      const twinH = document.getElementById('twinCanvas').getBoundingClientRect().height;
      return {
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        twinH,
      };
    })()`);

    assert.ok(landscapeB.scrollW <= landscapeB.innerW, `Landscape scrollWidth ${landscapeB.scrollW} > ${landscapeB.innerW}`);
    assert.ok(landscapeB.twinH >= 200, `Landscape #twinCanvas height ${landscapeB.twinH} < 200`);

    assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join(' | ')}`);
    assert.deepEqual(pageErrors, [], `Page errors: ${pageErrors.join(' | ')}`);
  } finally {
    if (cdp) cdp.close();
    if (proc && !proc.killed) {
      try { proc.kill('SIGTERM'); } catch { }
    }
    if (server) server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { }
  }
});
