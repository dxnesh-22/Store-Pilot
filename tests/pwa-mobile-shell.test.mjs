import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';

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

// ---------------------------------------------------------------------------
// PNG IHDR & Alpha Channel Inspector (pure Node)
// ---------------------------------------------------------------------------

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function inspectPng(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.length >= 33 && buf.subarray(0, 8).equals(sig), `${filePath} is not a valid PNG`);

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let hasTrns = false;
  let trnsChunk = null;
  const idatChunks = [];

  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    assert.ok(dataEnd + 4 <= buf.length, `${filePath}: truncated PNG chunk ${type}`);
    const data = buf.subarray(dataStart, dataEnd);

    if (type === 'IHDR') {
      assert.ok(len >= 13, `${filePath}: invalid IHDR length`);
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data.readUInt8(8);
      colorType = data.readUInt8(9);
    } else if (type === 'tRNS') {
      hasTrns = true;
      trnsChunk = data;
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  let minAlpha = 255;
  if (colorType === 2 && !hasTrns) {
    // Truecolor RGB without tRNS is strictly opaque
    minAlpha = 255;
  } else if ((colorType === 6 || colorType === 4) && bitDepth === 8) {
    const bpp = colorType === 6 ? 4 : 2;
    const raw = zlib.inflateSync(Buffer.concat(idatChunks));
    const rowBytes = width * bpp;
    const stride = rowBytes + 1;
    assert.equal(raw.length, height * stride, `${filePath}: unexpected inflated PNG size`);

    let prev = new Uint8Array(rowBytes);
    for (let y = 0; y < height; y++) {
      const rowOffset = y * stride;
      const filter = raw[rowOffset];
      const curr = new Uint8Array(rowBytes);
      for (let x = 0; x < rowBytes; x++) {
        const val = raw[rowOffset + 1 + x];
        const a = x >= bpp ? curr[x - bpp] : 0;
        const b = prev[x];
        const c = x >= bpp ? prev[x - bpp] : 0;
        let recon = val;
        if (filter === 1) recon = (val + a) & 0xff;
        else if (filter === 2) recon = (val + b) & 0xff;
        else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
        else if (filter === 4) recon = (val + paethPredictor(a, b, c)) & 0xff;
        else if (filter !== 0) throw new Error(`${filePath}: unsupported PNG filter ${filter}`);
        curr[x] = recon;
      }
      for (let px = 0; px < width; px++) {
        const alpha = curr[px * bpp + (bpp - 1)];
        if (alpha < minAlpha) minAlpha = alpha;
      }
      prev = curr;
    }
  } else if (hasTrns && trnsChunk) {
    for (let i = 0; i < trnsChunk.length; i++) {
      if (trnsChunk[i] < minAlpha) minAlpha = trnsChunk[i];
    }
  }

  return { width, height, bitDepth, colorType, hasTrns, minAlpha };
}

// ---------------------------------------------------------------------------
// Local HTTP Server on 127.0.0.1:8010 (with .webmanifest MIME + Range/206)
// ---------------------------------------------------------------------------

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
    server.listen(TARGET_PORT, TARGET_HOST, () => {
      resolve(server);
    });
  });
}

// ---------------------------------------------------------------------------
// Headless Chrome CDP Helpers (matching tests/browser-positioning.test.mjs)
// ---------------------------------------------------------------------------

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

async function waitFor(fn, timeoutMs = 30_000, intervalMs = 150, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  let lastVal = null;
  while (Date.now() < deadline) {
    lastVal = await fn();
    if (lastVal && (typeof lastVal !== 'object' || lastVal.ok !== false)) return lastVal;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label} (last=${JSON.stringify(lastVal)})`);
}

async function setMobileViewport(cdp, sessionId, width, height) {
  await cdp.send(
    'Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: 3, mobile: true },
    sessionId
  );
  await cdp.send(
    'Emulation.setTouchEmulationEnabled',
    { enabled: true, maxTouchPoints: 5 },
    sessionId
  );
}

function assertRectWithinViewport(rect, width, height, label) {
  assert.ok(rect && rect.width > 0 && rect.height > 0, `${label}: expected visible bounding rect, got ${JSON.stringify(rect)}`);
  assert.ok(rect.left >= -0.5, `${label}: clipped on left (${rect.left})`);
  assert.ok(rect.top >= -0.5, `${label}: clipped on top (${rect.top})`);
  assert.ok(rect.right <= width + 0.5, `${label}: clipped on right (${rect.right} > ${width})`);
  assert.ok(rect.bottom <= height + 0.5, `${label}: clipped on bottom (${rect.bottom} > ${height})`);
}

function assertRectWithinSafeArea(rect, width, height, sa, label) {
  assert.ok(rect && rect.width > 0 && rect.height > 0, `${label}: expected visible bounding rect, got ${JSON.stringify(rect)}`);
  assert.ok(rect.left >= sa.left - 0.5, `${label}: intrudes left safe-area (${rect.left} < ${sa.left})`);
  assert.ok(rect.top >= sa.top - 0.5, `${label}: intrudes top safe-area (${rect.top} < ${sa.top})`);
  assert.ok(rect.right <= width - sa.right + 0.5, `${label}: intrudes right safe-area (${rect.right} > ${width - sa.right})`);
  assert.ok(rect.bottom <= height - sa.bottom + 0.5, `${label}: intrudes bottom safe-area (${rect.bottom} > ${height - sa.bottom})`);
}

async function verifySafeAreaDrawersAndCheckoutHint(cdp, sessionId, width, height, labelPrefix) {
  const res = await evalJs(
    cdp,
    sessionId,
    `(async () => {
      const root = document.documentElement;
      root.style.setProperty('--sp-sat', '47px');
      root.style.setProperty('--sp-sar', '44px');
      root.style.setProperty('--sp-sab', '34px');
      root.style.setProperty('--sp-sal', '44px');

      const toRect = (el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      };

      // 1. Open #miniCartDrawer via real button click
      const miniCartBtn = document.getElementById('miniCartBtn');
      const miniCartDrawer = document.getElementById('miniCartDrawer');
      const miniCartClose = document.getElementById('miniCartCloseBtn');
      miniCartBtn.click();
      await new Promise((r) => requestAnimationFrame(r));
      const miniCartRect = toRect(miniCartDrawer);
      const miniCartDisplay = getComputedStyle(miniCartDrawer).display;
      miniCartClose.click();

      // 2. Open #checklistDrawer via real button click
      const checklistBtn = document.getElementById('checklistBtn');
      const checklistDrawer = document.getElementById('checklistDrawer');
      const checklistClose = document.getElementById('checklistCloseBtn');
      checklistBtn.click();
      await new Promise((r) => requestAnimationFrame(r));
      const checklistRect = toRect(checklistDrawer);
      const checklistDisplay = getComputedStyle(checklistDrawer).display;
      checklistClose.click();

      // 3. Populate cart (3 items) & re-anchor facing Checkout 1, then dispatch real pointermove
      const catalog = window.storePilot.getRackCatalog() || [];
      let added = 0;
      for (const item of catalog) {
        if (added >= 3) break;
        if (window.storePilot.getProductStock(item.key) > 0) {
          window.storePilot.addMetaToMiniCart(item);
          added += 1;
        }
      }

      const stations = window.storePilot.getCheckoutStationsInfo() || [];
      const st1 = stations.find((s) => s.floor === 1) || stations[0];
      if (st1) {
        window.storePilot.reanchorToPose({
          floor: st1.floor || 1,
          x: st1.center.x,
          z: st1.bounds.maxZ + 0.95,
          yaw: 0,
          pitch: -0.45,
          skipWalkableSnap: true,
        });
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const canvas = document.querySelector('body > canvas');
      const hintEl = document.getElementById('checkoutHoverHint');
      const probePoints = [
        [window.innerWidth - 48, Math.round(window.innerHeight * 0.58)],
        [window.innerWidth - 70, Math.round(window.innerHeight * 0.62)],
        [Math.round(window.innerWidth * 0.65), Math.round(window.innerHeight * 0.60)],
        [Math.round(window.innerWidth * 0.50), Math.round(window.innerHeight * 0.60)],
        [Math.round(window.innerWidth * 0.50), Math.round(window.innerHeight * 0.70)],
        [Math.round(window.innerWidth * 0.50), Math.round(window.innerHeight * 0.50)],
      ];

      let hitPoint = null;
      for (const [px, py] of probePoints) {
        await new Promise((r) => setTimeout(r, 45));
        canvas.dispatchEvent(new PointerEvent('pointermove', {
          clientX: px,
          clientY: py,
          bubbles: true,
          cancelable: true,
          pointerType: 'mouse',
        }));
        if (getComputedStyle(hintEl).display !== 'none') {
          hitPoint = [px, py];
          break;
        }
      }

      const hintDisplay = getComputedStyle(hintEl).display;
      const hintWhiteSpace = getComputedStyle(hintEl).whiteSpace;
      const hintText = hintEl.textContent || '';
      const hintRect = toRect(hintEl);

      // Clean up hover hint & cart items
      canvas.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
      document.getElementById('miniCartClearBtn')?.click();
      root.style.removeProperty('--sp-sat');
      root.style.removeProperty('--sp-sar');
      root.style.removeProperty('--sp-sab');
      root.style.removeProperty('--sp-sal');

      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        miniCartDisplay,
        miniCartRect,
        checklistDisplay,
        checklistRect,
        hitPoint,
        hintDisplay,
        hintWhiteSpace,
        hintText,
        hintRect,
      };
    })()`
  );

  const sa = { top: 47, right: 44, bottom: 34, left: 44 };
  assert.equal(res.innerWidth, width);
  assert.equal(res.innerHeight, height);
  assert.equal(res.miniCartDisplay, 'block', `${labelPrefix}: #miniCartDrawer must open`);
  assertRectWithinSafeArea(res.miniCartRect, width, height, sa, `${labelPrefix} #miniCartDrawer`);
  assert.equal(res.checklistDisplay, 'block', `${labelPrefix}: #checklistDrawer must open`);
  assertRectWithinSafeArea(res.checklistRect, width, height, sa, `${labelPrefix} #checklistDrawer`);

  assert.equal(res.hintDisplay, 'block', `${labelPrefix}: #checkoutHoverHint must show on real checkout raycast (hitPoint=${JSON.stringify(res.hitPoint)})`);
  assert.equal(res.hintWhiteSpace, 'normal', `${labelPrefix}: #checkoutHoverHint must wrap (white-space: normal)`);
  assert.ok(res.hintText.includes('Checkout'), `${labelPrefix}: unexpected #checkoutHoverHint text: ${res.hintText}`);
  assertRectWithinSafeArea(res.hintRect, width, height, sa, `${labelPrefix} #checkoutHoverHint`);
}

// ---------------------------------------------------------------------------
// 1. Static & Guardrail Assertions
// ---------------------------------------------------------------------------

test('Static & Guardrail Assertions: manifest, PNG icons, sw.js, relative paths, and zero Capacitor files', () => {
  // 1a. Validate manifest.webmanifest
  const manifestPath = path.join(WORKSPACE_ROOT, 'manifest.webmanifest');
  assert.ok(fs.existsSync(manifestPath), 'manifest.webmanifest must exist at repository root');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, './index.html');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.theme_color, '#0f172a');
  assert.equal(manifest.background_color, '#0f172a');
  assert.ok(manifest.start_url.startsWith('./'), 'start_url must be relative ./');
  assert.ok(manifest.scope.startsWith('./'), 'scope must be relative ./');

  assert.ok(Array.isArray(manifest.icons), 'manifest.icons must be an array');
  assert.equal(manifest.icons.length, 3, 'manifest.icons must contain exactly 3 icon entries');

  for (const icon of manifest.icons) {
    assert.ok(typeof icon.src === 'string' && icon.src.startsWith('./'), `Icon src must use relative ./ path: ${icon.src}`);
    assert.equal(icon.type, 'image/png');
    const resolvedIcon = path.resolve(WORKSPACE_ROOT, icon.src);
    assert.ok(fs.existsSync(resolvedIcon), `Manifest icon file must exist: ${resolvedIcon}`);
  }

  assert.ok(
    manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'any'),
    'Manifest must include 192x192 any icon'
  );
  assert.ok(
    manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'),
    'Manifest must include 512x512 any icon'
  );
  assert.ok(
    manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'),
    'Manifest must include 512x512 maskable icon'
  );

  // 1b. Validate all 4 PNG icons in assets/icons/ (IHDR dimensions & opaque channels/pixels)
  const expectedIcons = [
    { file: 'icon-192.png', width: 192, height: 192, mustBeOpaque: false },
    { file: 'icon-512.png', width: 512, height: 512, mustBeOpaque: false },
    { file: 'icon-maskable-512.png', width: 512, height: 512, mustBeOpaque: true },
    { file: 'apple-touch-icon-180.png', width: 180, height: 180, mustBeOpaque: true },
  ];

  for (const spec of expectedIcons) {
    const iconPath = path.join(WORKSPACE_ROOT, 'assets', 'icons', spec.file);
    assert.ok(fs.existsSync(iconPath), `Missing icon file: ${iconPath}`);
    const info = inspectPng(iconPath);
    assert.equal(info.width, spec.width, `${spec.file} width must be ${spec.width}`);
    assert.equal(info.height, spec.height, `${spec.file} height must be ${spec.height}`);
    if (spec.mustBeOpaque) {
      assert.equal(info.minAlpha, 255, `${spec.file} must be 100% opaque (minAlpha=255, got ${info.minAlpha})`);
    }
  }

  // 1c. Assert zero prohibited native Capacitor files exist
  const rootEntries = fs.readdirSync(WORKSPACE_ROOT);
  const capacitorConfigs = rootEntries.filter((name) => /^capacitor\.config\./i.test(name));
  assert.deepEqual(capacitorConfigs, [], `Prohibited capacitor.config.* files found: ${capacitorConfigs.join(', ')}`);
  assert.equal(fs.existsSync(path.join(WORKSPACE_ROOT, 'android')), false, 'Prohibited android/ directory exists');
  assert.equal(fs.existsSync(path.join(WORKSPACE_ROOT, 'ios')), false, 'Prohibited ios/ directory exists');
  assert.equal(fs.existsSync(path.join(WORKSPACE_ROOT, 'package.json')), false, 'Prohibited package.json exists');

  // 1d. Assert sw.js exists and does not reference .glb in PRECACHE_URLS
  const swPath = path.join(WORKSPACE_ROOT, 'sw.js');
  assert.ok(fs.existsSync(swPath), 'sw.js must exist at repository root');
  const swSource = fs.readFileSync(swPath, 'utf8');
  const precacheMatch = swSource.match(/PRECACHE_URLS\s*=\s*\[([\s\S]*?)\]/);
  assert.ok(precacheMatch, 'sw.js must define PRECACHE_URLS array');
  assert.equal(/\.glb\b/i.test(precacheMatch[1]), false, 'sw.js PRECACHE_URLS must never reference .glb files');

  // 1e. Assert index.html & shopkeeper.html use relative ./ manifest, icon, and sw paths
  for (const htmlFile of ['index.html', 'shopkeeper.html']) {
    const html = fs.readFileSync(path.join(WORKSPACE_ROOT, htmlFile), 'utf8');
    assert.match(
      html,
      /<link\s+[^>]*rel=["']manifest["'][^>]*href=["']\.\/manifest\.webmanifest["']/i,
      `${htmlFile}: manifest link must use relative ./manifest.webmanifest`
    );
    assert.match(
      html,
      /<link\s+[^>]*rel=["']icon["'][^>]*href=["']\.\/assets\/icons\/icon-192\.png["']/i,
      `${htmlFile}: icon link must use relative ./assets/icons/icon-192.png`
    );
    assert.match(
      html,
      /<link\s+[^>]*rel=["']apple-touch-icon["'][^>]*href=["']\.\/assets\/icons\/apple-touch-icon-180\.png["']/i,
      `${htmlFile}: apple-touch-icon link must use relative ./assets/icons/apple-touch-icon-180.png`
    );
    assert.match(
      html,
      /navigator\.serviceWorker\.register\(\s*['"]\.\/sw\.js['"]/,
      `${htmlFile}: serviceWorker.register must use relative ./sw.js`
    );
    assert.equal(
      /href=["']\/(?:manifest\.webmanifest|assets\/icons\/)/i.test(html),
      false,
      `${htmlFile}: must not use root-relative /manifest.webmanifest or /assets/icons/ paths`
    );
  }
});

// ---------------------------------------------------------------------------
// 2 & 3. Local Server (:8010) + Headless Chrome CDP Mobile Shell Verification
// ---------------------------------------------------------------------------

test('Live Chrome CDP Mobile PWA Shell: 390x844 Portrait & 844x390 Landscape on index.html and shopkeeper.html', { timeout: 300_000 }, async (t) => {
  if (!fs.existsSync(CHROME_PATH)) {
    t.skip(`Chrome binary not found at ${CHROME_PATH}`);
    return;
  }

  const alreadyServing = await isPortServing(`${BASE_URL}/index.html`);
  let ownedServer = null;
  if (!alreadyServing) {
    ownedServer = await startStaticServerOn8010(WORKSPACE_ROOT);
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-pwa-cdp-'));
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
    const clearErrors = () => {
      consoleErrors.length = 0;
      pageExceptions.length = 0;
    };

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

    // Measure SW install-to-ready duration cleanly on initial navigation
    await cdp.send(
      'Page.addScriptToEvaluateOnNewDocument',
      {
        source: `
          (() => {
            window.__spSwTiming = { loadTs: null, readyTs: null };
            window.addEventListener('load', () => {
              window.__spSwTiming.loadTs = performance.now();
            });
            if ('serviceWorker' in navigator) {
              navigator.serviceWorker.ready.then(() => {
                window.__spSwTiming.readyTs = performance.now();
              }).catch(() => {});
            }
          })();
        `,
      },
      sessionId
    );

    // =========================================================================
    // A. Portrait 390x844 on index.html (initial load + SW install + reload)
    // =========================================================================
    await t.test('Portrait 390x844 on index.html: metadata, SW install <3s, caches, touch CSS, reload & GLB 200-only', { timeout: 150_000 }, async () => {
      clearErrors();
      await setMobileViewport(cdp, sessionId, 390, 844);
      await cdp.send('Page.navigate', { url: `${BASE_URL}/index.html` }, sessionId);

      // Wait for window.storePilot, canvas, and navigator.serviceWorker.ready
      const initResult = await waitFor(
        () =>
          evalJs(
            cdp,
            sessionId,
            `(() => {
              const readyDone = Boolean(window.__spSwTiming && window.__spSwTiming.readyTs !== null);
              const canvas = document.querySelector('body > canvas');
              if (!window.storePilot || !canvas || !readyDone) return false;
              return true;
            })()`
          ),
        60_000,
        150,
        'index.html storePilot, WebGL canvas, and SW ready'
      );
      assert.equal(initResult, true);

      // Head metadata + fetch manifest & 4 icons -> HTTP 200 + SW cache & CSS assertions
      const portraitCheck = await evalJs(
        cdp,
        sessionId,
        `(async () => {
          const manifestLink = document.querySelector('link[rel="manifest"]')?.getAttribute('href') || '';
          const appleIconLink = document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href') || '';
          const themeColor = document.querySelector('meta[name="theme-color"]')?.getAttribute('content') || '';
          const viewport = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';

          const assetUrls = [
            './manifest.webmanifest',
            './assets/icons/icon-192.png',
            './assets/icons/icon-512.png',
            './assets/icons/icon-maskable-512.png',
            './assets/icons/apple-touch-icon-180.png',
          ];
          const fetches = await Promise.all(
            assetUrls.map(async (u) => {
              const r = await fetch(u);
              return { url: u, status: r.status, contentType: r.headers.get('content-type') || '' };
            })
          );

          await navigator.serviceWorker.ready;
          const loadTs = window.__spSwTiming?.loadTs ?? 0;
          const readyTs = window.__spSwTiming?.readyTs ?? performance.now();
          const swDurationMs = Math.max(0, readyTs - loadTs);

          const shellCache = await caches.open('storepilot-shell-v1');
          const shellKeys = (await shellCache.keys()).map((k) => k.url);
          const glbInShell = shellKeys.filter((u) => new URL(u).pathname.toLowerCase().endsWith('.glb'));
          const minimapMatch = await caches.match('./assets/js/minimap.js?v=20261213c', { ignoreSearch: true });
          const npcMatch = await caches.match('./assets/js/npc-shoppers.js?v=20261214a', { ignoreSearch: true });

          const htmlOverscroll = getComputedStyle(document.documentElement).overscrollBehavior;
          const minimapTouch = getComputedStyle(document.getElementById('minimapCanvas')).touchAction;
          const threeCanvas = document.querySelector('body > canvas');
          const threeTouch = threeCanvas ? getComputedStyle(threeCanvas).touchAction : '';
          const modalCardTouch = getComputedStyle(document.querySelector('.sp-modal-card')).touchAction;
          const checklistTouch = getComputedStyle(document.getElementById('checklistDrawer')).touchAction;
          const miniCartTouch = getComputedStyle(document.getElementById('miniCartDrawer')).touchAction;

          return {
            manifestLink,
            appleIconLink,
            themeColor,
            viewport,
            fetches,
            swDurationMs,
            shellKeyCount: shellKeys.length,
            shellKeys,
            glbInShell,
            minimapCached: Boolean(minimapMatch && minimapMatch.status === 200),
            npcCached: Boolean(npcMatch && npcMatch.status === 200),
            htmlOverscroll,
            minimapTouch,
            threeTouch,
            modalCardTouch,
            checklistTouch,
            miniCartTouch,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          };
        })()`
      );

      assert.equal(portraitCheck.manifestLink, './manifest.webmanifest');
      assert.equal(portraitCheck.appleIconLink, './assets/icons/apple-touch-icon-180.png');
      assert.equal(portraitCheck.themeColor, '#0f172a');
      assert.match(portraitCheck.viewport, /viewport-fit=cover/i);

      for (const f of portraitCheck.fetches) {
        assert.equal(f.status, 200, `Expected HTTP 200 for ${f.url}, got ${f.status}`);
      }
      assert.ok(
        portraitCheck.swDurationMs < 3000,
        `Expected SW install-to-ready < 3000ms, got ${portraitCheck.swDurationMs.toFixed(1)}ms`
      );
      assert.ok(portraitCheck.shellKeyCount >= 15, `Expected core shell cached, got ${portraitCheck.shellKeyCount} keys`);
      assert.deepEqual(portraitCheck.glbInShell, [], `storepilot-shell-v1 must contain zero .glb URLs`);
      assert.equal(portraitCheck.minimapCached, true, 'minimap.js?v=20261213c must resolve via ignoreSearch: true');
      assert.equal(portraitCheck.npcCached, true, 'npc-shoppers.js?v=20261214a must resolve via ignoreSearch: true');

      assert.equal(portraitCheck.htmlOverscroll, 'none');
      assert.equal(portraitCheck.minimapTouch, 'none');
      assert.equal(portraitCheck.threeTouch, 'none');
      assert.equal(portraitCheck.modalCardTouch, 'pan-y');
      assert.equal(portraitCheck.checklistTouch, 'pan-y');
      assert.equal(portraitCheck.miniCartTouch, 'pan-y');
      assert.ok(
        portraitCheck.scrollWidth <= portraitCheck.innerWidth,
        `Horizontal overflow detected on index.html (390x844): ${portraitCheck.scrollWidth} > ${portraitCheck.innerWidth}`
      );
      assert.deepEqual(consoleErrors, [], `Initial index.html console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Initial index.html page errors: ${JSON.stringify(pageExceptions)}`);

      // Reload index.html with active SW controller
      clearErrors();
      await cdp.send('Page.reload', { ignoreCache: false }, sessionId);

      await waitFor(
        () =>
          evalJs(
            cdp,
            sessionId,
            `Boolean(
              navigator.serviceWorker.controller &&
              window.storePilot &&
              document.getElementById('loadingOverlay')?.classList.contains('is-ready')
            )`
          ),
        60_000,
        200,
        'index.html reload with active SW controller and scene ready'
      );

      // Wait for storepilot-glb-v1 to contain at least 1 cached .glb entry
      await waitFor(
        () =>
          evalJs(
            cdp,
            sessionId,
            `(async () => {
              const glbCache = await caches.open('storepilot-glb-v1');
              const keys = await glbCache.keys();
              return keys.length > 0;
            })()`
          ),
        10_000,
        150,
        'storepilot-glb-v1 populated after scene load'
      );

      const reloadResult = await evalJs(
        cdp,
        sessionId,
        `(async () => {
          const hasController = Boolean(navigator.serviceWorker.controller);
          const minimapRes = await fetch('./assets/js/minimap.js?v=20261213c');
          const npcRes = await fetch('./assets/js/npc-shoppers.js?v=20261214a');

          const glbCache = await caches.open('storepilot-glb-v1');
          const glbEntriesBefore = await Promise.all(
            (await glbCache.keys()).map(async (req) => {
              const r = await glbCache.match(req);
              return { url: req.url, status: r?.status ?? 0 };
            })
          );

          const rangeRes = await fetch('./models/supermarket_labeled.glb', {
            headers: { Range: 'bytes=0-1023' },
          });
          await rangeRes.arrayBuffer();

          const glbEntriesAfter = await Promise.all(
            (await glbCache.keys()).map(async (req) => {
              const r = await glbCache.match(req);
              return { url: req.url, status: r?.status ?? 0 };
            })
          );

          return {
            hasController,
            minimapStatus: minimapRes.status,
            npcStatus: npcRes.status,
            glbEntriesBefore,
            rangeStatus: rangeRes.status,
            glbEntriesAfter,
          };
        })()`
      );

      assert.equal(reloadResult.hasController, true, 'navigator.serviceWorker.controller must be active on reload');
      assert.equal(reloadResult.minimapStatus, 200);
      assert.equal(reloadResult.npcStatus, 200);
      assert.ok(reloadResult.glbEntriesBefore.length > 0, 'storepilot-glb-v1 must have > 0 entries after scene load');
      for (const entry of reloadResult.glbEntriesBefore) {
        assert.equal(entry.status, 200, `Cached GLB ${entry.url} must have status 200, got ${entry.status}`);
      }
      assert.ok([200, 206].includes(reloadResult.rangeStatus), `Range request failed with ${reloadResult.rangeStatus}`);
      for (const entry of reloadResult.glbEntriesAfter) {
        assert.equal(entry.status, 200, `No 206 partial response allowed in storepilot-glb-v1 (${entry.url})`);
      }
      assert.deepEqual(consoleErrors, [], `Reload index.html console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Reload index.html page errors: ${JSON.stringify(pageExceptions)}`);

      // Regression: asymmetric safe-area insets on #miniCartDrawer, #checklistDrawer & #checkoutHoverHint in Portrait 390x844
      await verifySafeAreaDrawersAndCheckoutHint(cdp, sessionId, 390, 844, 'Portrait 390x844');
      assert.deepEqual(consoleErrors, [], `Portrait safe-area drawer/hint console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Portrait safe-area drawer/hint page errors: ${JSON.stringify(pageExceptions)}`);
    });

    // =========================================================================
    // B. Portrait 390x844 on shopkeeper.html
    // =========================================================================
    await t.test('Portrait 390x844 on shopkeeper.html: SW ready, 100dvh .sk-shell, touch CSS, reload', { timeout: 120_000 }, async () => {
      clearErrors();
      await setMobileViewport(cdp, sessionId, 390, 844);
      await cdp.send('Page.navigate', { url: `${BASE_URL}/shopkeeper.html` }, sessionId);

      await waitFor(
        () =>
          evalJs(
            cdp,
            sessionId,
            `(async () => {
              await navigator.serviceWorker.ready;
              return Boolean(
                window.shopkeeperPortal &&
                window.shopkeeperPortal.getCatalogCount() > 0 &&
                document.querySelector('.sk-shell')
              );
            })()`
          ),
        60_000,
        150,
        'shopkeeper.html ready with .sk-shell'
      );

      const skPortrait = await evalJs(
        cdp,
        sessionId,
        `(() => {
          const shellRect = document.querySelector('.sk-shell').getBoundingClientRect();
          return {
            overscroll: getComputedStyle(document.documentElement).overscrollBehavior,
            shellHeight: shellRect.height,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            twinTouch: getComputedStyle(document.getElementById('twinCanvas')).touchAction,
            inspectorTouch: getComputedStyle(document.getElementById('inspectorCanvas')).touchAction,
            hm1Touch: getComputedStyle(document.getElementById('hmCanvas1')).touchAction,
            hm2Touch: getComputedStyle(document.getElementById('hmCanvas2')).touchAction,
          };
        })()`
      );

      assert.equal(skPortrait.overscroll, 'none');
      assert.ok(
        Math.abs(skPortrait.shellHeight - 844) <= 1,
        `Expected .sk-shell height ~844px (100dvh), got ${skPortrait.shellHeight}`
      );
      assert.ok(
        skPortrait.scrollWidth <= skPortrait.innerWidth,
        `Horizontal overflow detected on shopkeeper.html (390x844): ${skPortrait.scrollWidth} > ${skPortrait.innerWidth}`
      );
      assert.equal(skPortrait.twinTouch, 'none');
      assert.equal(skPortrait.inspectorTouch, 'none');
      assert.equal(skPortrait.hm1Touch, 'none');
      assert.equal(skPortrait.hm2Touch, 'none');
      assert.deepEqual(consoleErrors, [], `Initial shopkeeper.html console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Initial shopkeeper.html page errors: ${JSON.stringify(pageExceptions)}`);

      // Reload shopkeeper.html
      clearErrors();
      await cdp.send('Page.reload', { ignoreCache: false }, sessionId);

      await waitFor(
        () =>
          evalJs(
            cdp,
            sessionId,
            `Boolean(
              navigator.serviceWorker.controller &&
              window.shopkeeperPortal &&
              window.shopkeeperPortal.getCatalogCount() > 0
            )`
          ),
        60_000,
        150,
        'shopkeeper.html reload with active SW controller'
      );

      assert.deepEqual(consoleErrors, [], `Reload shopkeeper.html console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Reload shopkeeper.html page errors: ${JSON.stringify(pageExceptions)}`);
    });

    // =========================================================================
    // C. Landscape 844x390 on index.html & shopkeeper.html with safe-area CSS vars
    // =========================================================================
    await t.test('Landscape 844x390 on index.html: safe-area bounds on modals & #cartToast, 0 overflow & 0 errors', { timeout: 150_000 }, async () => {
      clearErrors();
      await setMobileViewport(cdp, sessionId, 844, 390);
      await cdp.send('Page.navigate', { url: `${BASE_URL}/index.html` }, sessionId);

      await waitFor(
        () =>
          evalJs(
            cdp,
            sessionId,
            `Boolean(window.storePilot && document.getElementById('loadingOverlay')?.classList.contains('is-ready'))`
          ),
        60_000,
        150,
        'index.html landscape initial load'
      );

      const landscapeIdx = await evalJs(
        cdp,
        sessionId,
        `(() => {
          const root = document.documentElement;
          root.style.setProperty('--sp-sat', '20px');
          root.style.setProperty('--sp-sar', '44px');
          root.style.setProperty('--sp-sab', '21px');
          root.style.setProperty('--sp-sal', '44px');

          const toRect = (el) => {
            const r = el.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
          };

          // Open #reanchorModal
          window.storePilot.openReanchorModal();
          const reanchorModalRect = toRect(document.getElementById('reanchorModal'));
          const reanchorCardRect = toRect(document.querySelector('#reanchorModal .sp-modal-card'));
          window.storePilot.closeReanchorModal();

          // Open #listScannerModal
          window.storePilot.openListScannerModal();
          const scannerModalRect = toRect(document.getElementById('listScannerModal'));
          const scannerCardRect = toRect(document.querySelector('#listScannerModal .sp-modal-card'));
          window.storePilot.closeListScannerModal();

          // Trigger #cartToast
          const sample = window.storePilot.getRackCatalog()[0];
          window.storePilot.addMetaToChecklist(sample);
          const cartToastEl = document.getElementById('cartToast');
          const cartToastRect = toRect(cartToastEl);

          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            reanchorModalRect,
            reanchorCardRect,
            scannerModalRect,
            scannerCardRect,
            cartToastRect,
          };
        })()`
      );

      assert.ok(
        landscapeIdx.scrollWidth <= landscapeIdx.innerWidth,
        `Horizontal overflow on index.html (844x390): ${landscapeIdx.scrollWidth} > ${landscapeIdx.innerWidth}`
      );
      assertRectWithinViewport(landscapeIdx.reanchorModalRect, 844, 390, '#reanchorModal');
      assertRectWithinViewport(landscapeIdx.reanchorCardRect, 844, 390, '#reanchorModal .sp-modal-card');
      assertRectWithinViewport(landscapeIdx.scannerModalRect, 844, 390, '#listScannerModal');
      assertRectWithinViewport(landscapeIdx.scannerCardRect, 844, 390, '#listScannerModal .sp-modal-card');
      assertRectWithinViewport(landscapeIdx.cartToastRect, 844, 390, '#cartToast');
      assert.deepEqual(consoleErrors, [], `Landscape index.html console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Landscape index.html page errors: ${JSON.stringify(pageExceptions)}`);

      // Regression: asymmetric safe-area insets on #miniCartDrawer, #checklistDrawer & #checkoutHoverHint in Landscape 844x390
      await verifySafeAreaDrawersAndCheckoutHint(cdp, sessionId, 844, 390, 'Landscape 844x390');
      assert.deepEqual(consoleErrors, [], `Landscape safe-area drawer/hint console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Landscape safe-area drawer/hint page errors: ${JSON.stringify(pageExceptions)}`);

      // Reload index.html in landscape
      clearErrors();
      await cdp.send('Page.reload', { ignoreCache: false }, sessionId);
      await waitFor(
        () =>
          evalJs(
            cdp,
            sessionId,
            `Boolean(window.storePilot && document.getElementById('loadingOverlay')?.classList.contains('is-ready'))`
          ),
        60_000,
        150,
        'index.html landscape reload'
      );
      const reloadOverflow = await evalJs(
        cdp,
        sessionId,
        `({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })`
      );
      assert.ok(
        reloadOverflow.scrollWidth <= reloadOverflow.innerWidth,
        `Horizontal overflow on reloaded index.html (844x390): ${reloadOverflow.scrollWidth} > ${reloadOverflow.innerWidth}`
      );
      assert.deepEqual(consoleErrors, [], `Landscape reload index.html console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Landscape reload index.html page errors: ${JSON.stringify(pageExceptions)}`);
    });

    await t.test('Landscape 844x390 on shopkeeper.html: safe-area bounds on .sk-toast, 0 overflow & 0 errors', { timeout: 120_000 }, async () => {
      clearErrors();
      await setMobileViewport(cdp, sessionId, 844, 390);
      await cdp.send('Page.navigate', { url: `${BASE_URL}/shopkeeper.html` }, sessionId);

      await waitFor(
        () =>
          evalJs(
            cdp,
            sessionId,
            `Boolean(window.shopkeeperPortal && window.shopkeeperPortal.getCatalogCount() > 0)`
          ),
        60_000,
        150,
        'shopkeeper.html landscape initial load'
      );

      const landscapeSk = await evalJs(
        cdp,
        sessionId,
        `(() => {
          const root = document.documentElement;
          root.style.setProperty('--sp-sat', '20px');
          root.style.setProperty('--sp-sar', '44px');
          root.style.setProperty('--sp-sab', '21px');
          root.style.setProperty('--sp-sal', '44px');

          document.getElementById('btnRestockAllOos').click();
          const toastEl = document.querySelector('.sk-toast');
          const r = toastEl.getBoundingClientRect();
          const shellRect = document.querySelector('.sk-shell').getBoundingClientRect();
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            shellHeight: shellRect.height,
            toastRect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
          };
        })()`
      );

      assert.ok(
        landscapeSk.scrollWidth <= landscapeSk.innerWidth,
        `Horizontal overflow on shopkeeper.html (844x390): ${landscapeSk.scrollWidth} > ${landscapeSk.innerWidth}`
      );
      assert.ok(
        Math.abs(landscapeSk.shellHeight - 390) <= 1,
        `Expected .sk-shell height ~390px in landscape, got ${landscapeSk.shellHeight}`
      );
      assertRectWithinViewport(landscapeSk.toastRect, 844, 390, '.sk-toast');
      assert.deepEqual(consoleErrors, [], `Landscape shopkeeper.html console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Landscape shopkeeper.html page errors: ${JSON.stringify(pageExceptions)}`);

      // Reload shopkeeper.html in landscape
      clearErrors();
      await cdp.send('Page.reload', { ignoreCache: false }, sessionId);
      await waitFor(
        () =>
          evalJs(
            cdp,
            sessionId,
            `Boolean(window.shopkeeperPortal && window.shopkeeperPortal.getCatalogCount() > 0)`
          ),
        60_000,
        150,
        'shopkeeper.html landscape reload'
      );
      const reloadOverflow = await evalJs(
        cdp,
        sessionId,
        `({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })`
      );
      assert.ok(
        reloadOverflow.scrollWidth <= reloadOverflow.innerWidth,
        `Horizontal overflow on reloaded shopkeeper.html (844x390): ${reloadOverflow.scrollWidth} > ${reloadOverflow.innerWidth}`
      );
      assert.deepEqual(consoleErrors, [], `Landscape reload shopkeeper.html console errors: ${JSON.stringify(consoleErrors)}`);
      assert.deepEqual(pageExceptions, [], `Landscape reload shopkeeper.html page errors: ${JSON.stringify(pageExceptions)}`);
    });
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
    if (ownedServer) {
      await new Promise((resolve) => ownedServer.close(() => resolve()));
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // ignore Windows cleanup race
    }
  }
});
