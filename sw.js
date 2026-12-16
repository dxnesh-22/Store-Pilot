const SHELL_CACHE = 'storepilot-shell-v1';
const RUNTIME_CACHE = 'storepilot-runtime-v1';
const GLB_CACHE = 'storepilot-glb-v1';
const MAX_GLB_ENTRIES = 150;
const NETWORK_TIMEOUT_MS = 4000;

const EXPECTED_CACHES = [SHELL_CACHE, RUNTIME_CACHE, GLB_CACHE];

const PRECACHE_URLS = [
  './',
  './index.html',
  './shopkeeper.html',
  './manifest.webmanifest',
  './assets/css/storepilot.css',
  './assets/js/pdr.js',
  './assets/js/mobile-controls.js',
  './assets/js/minimap.js',
  './assets/js/checkout-station.js',
  './assets/js/npc-shoppers.js',
  './assets/js/store-catalog-meta.js',
  './assets/js/telemetry-store.js',
  './assets/js/scene-optimizer.js',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon-180.png',
  './data/store.json',
  './data/product_models.json',
  './data/rack_a_layout.json',
  './data/rack_b_layout.json',
  './data/rack_c_layout.json',
  './data/rack_d_layout.json',
  './data/rack2_a_layout.json',
  './data/rack2_b_layout.json',
  './data/rack2_c_layout.json',
  './data/rack2_d_layout.json'
];

function normalizeCacheKey(url) {
  return url.origin + url.pathname;
}

const PRECACHE_KEY_SET = new Set(
  PRECACHE_URLS.map((relPath) => normalizeCacheKey(new URL(relPath, self.location.href)))
);

const INDEX_SHELL_KEY = normalizeCacheKey(new URL('./index.html', self.location.href));
const SCOPE_PATH = new URL('./', self.location.href).pathname;

function isBypassedRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (request.headers.has('range')) return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (url.origin !== self.location.origin) return true;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/ws') ||
    url.pathname.startsWith(SCOPE_PATH + 'api/') ||
    url.pathname.startsWith(SCOPE_PATH + 'ws')
  ) {
    return true;
  }
  return false;
}

function isGlbRequest(url) {
  return url.pathname.toLowerCase().endsWith('.glb');
}

function isHtmlOrDataJsonRequest(request, url) {
  const lowerPath = url.pathname.toLowerCase();
  if (request.mode === 'navigate') return true;
  if (lowerPath.endsWith('.html')) return true;
  if (url.pathname === '/' || url.pathname === SCOPE_PATH) return true;
  if (lowerPath.endsWith('.json') && lowerPath.includes('/data/')) return true;
  return false;
}

function isStaticAssetRequest(url) {
  const lowerPath = url.pathname.toLowerCase();
  return (
    lowerPath.includes('/assets/js/') ||
    lowerPath.includes('/assets/css/') ||
    lowerPath.includes('/assets/icons/') ||
    lowerPath.endsWith('/manifest.webmanifest')
  );
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excess = keys.slice(0, keys.length - maxEntries);
  await Promise.all(excess.map((key) => cache.delete(key)));
}

async function handleGlbRequest(request, normalizedKey) {
  const cache = await caches.open(GLB_CACHE);
  const cached =
    (await cache.match(normalizedKey, { ignoreSearch: true })) ||
    (await cache.match(request, { ignoreSearch: true }));
  if (cached) {
    return cached;
  }

  try {
    const response = await fetch(request);
    if (response && response.ok && response.status === 200 && response.type !== 'opaque') {
      await cache.put(normalizedKey, response.clone());
      await trimCache(cache, MAX_GLB_ENTRIES);
    }
    return response;
  } catch {
    return Response.error();
  }
}

async function matchHtmlOrDataFallback(request, url, normalizedKey) {
  const shellCache = await caches.open(SHELL_CACHE);
  let cached =
    (await shellCache.match(normalizedKey, { ignoreSearch: true })) ||
    (await shellCache.match(request, { ignoreSearch: true }));
  if (cached) return cached;

  if (request.mode === 'navigate' && url.pathname.endsWith('/')) {
    cached = await shellCache.match(INDEX_SHELL_KEY, { ignoreSearch: true });
    if (cached) return cached;
  }

  cached = await caches.match(normalizedKey, { ignoreSearch: true });
  if (cached) return cached;

  return null;
}

async function handleNetworkFirst(request, url, normalizedKey) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);

  try {
    const response = await fetch(request, { signal: controller.signal });
    if (response && response.ok && response.status === 200 && response.type !== 'opaque') {
      const cache = await caches.open(SHELL_CACHE);
      await cache.put(normalizedKey, response.clone()).catch(() => {});
      return response;
    }
    const fallback = await matchHtmlOrDataFallback(request, url, normalizedKey);
    if (fallback) return fallback;
    return response || Response.error();
  } catch {
    const fallback = await matchHtmlOrDataFallback(request, url, normalizedKey);
    return fallback || Response.error();
  } finally {
    clearTimeout(timeoutId);
  }
}

async function matchStaticAsset(request, normalizedKey) {
  const shellCache = await caches.open(SHELL_CACHE);
  let cached = await shellCache.match(normalizedKey, { ignoreSearch: true });
  if (cached) return cached;

  const runtimeCache = await caches.open(RUNTIME_CACHE);
  cached = await runtimeCache.match(normalizedKey, { ignoreSearch: true });
  if (cached) return cached;

  return (
    (await caches.match(normalizedKey, { ignoreSearch: true })) ||
    (await caches.match(request, { ignoreSearch: true }))
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('storepilot-') && !EXPECTED_CACHES.includes(name))
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (isBypassedRequest(request, url)) {
    return;
  }

  const normalizedKey = normalizeCacheKey(url);

  if (isGlbRequest(url)) {
    event.respondWith(handleGlbRequest(request, normalizedKey));
    return;
  }

  if (isHtmlOrDataJsonRequest(request, url)) {
    event.respondWith(handleNetworkFirst(request, url, normalizedKey));
    return;
  }

  if (isStaticAssetRequest(url)) {
    const targetCacheName = PRECACHE_KEY_SET.has(normalizedKey) ? SHELL_CACHE : RUNTIME_CACHE;
    const cachedPromise = matchStaticAsset(request, normalizedKey);
    const revalidatePromise = fetch(request).then(async (response) => {
      if (response && response.ok && response.status === 200 && response.type !== 'opaque') {
        const cache = await caches.open(targetCacheName);
        await cache.put(normalizedKey, response.clone());
      }
      return response;
    });

    event.waitUntil(revalidatePromise.catch(() => {}));
    event.respondWith(
      cachedPromise.then((cached) => {
        if (cached) return cached;
        return revalidatePromise.catch(() => Response.error());
      })
    );
  }
});
