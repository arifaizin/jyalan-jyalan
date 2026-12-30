const CACHE_VERSION = 'jyalan-jyalan-v15';
const APP_SHELL_CACHE = `${CACHE_VERSION}-shell`;
const TILE_CACHE = `${CACHE_VERSION}-tiles`;

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles/app.css',
  './assets/icon-192.svg',
  './assets/icon-512.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './src/app.js',
  './src/data/sampleTrips.js',
  './src/data/worldCoastlines.js',
  './src/parsers/vehicleClassifier.js',
  './src/parsers/googleLocationParser.js',
  './src/parsers/parserWorker.js',
  './src/parsers/parseAsync.js',
  './src/map/geoMath.js',
  './src/map/vehicleIcons.js',
  './src/map/mapCanvas.js',
  './src/state/tripStore.js',
  './src/ui/timelinePanel.js',
  './src/ui/playbackHud.js',
  './src/ui/importAndStats.js',
  './src/ui/exportModal.js',
  './src/ui/storyPickerModal.js',
  './src/export/videoExporter.js',
  './src/export/journey.js',
  './src/export/basemap.js',
  './src/export/soundtrack.js',
  './assets/fonts/bricolage-grotesque-800.woff2',
  './assets/fonts/karla.woff2',
  './src/vendor/qrcode.mjs',
];

// 1x1 transparent PNG fallback for offline external map tiles (prevents console errors / canvas taint)
const TRANSPARENT_TILE_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function createTransparentTileResponse() {
  const binary = atob(TRANSPARENT_TILE_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': 'no-store',
    },
  });
}

function isTileRequest(url) {
  return (
    url.hostname.includes('basemaps.cartocdn.com') ||
    url.hostname.includes('tile.openstreetmap.org') ||
    /\/tiles?\//i.test(url.pathname) ||
    /\/\d+\/\d+\/\d+(\.\w+)?$/i.test(url.pathname)
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(APP_SHELL_CACHE);
      await Promise.allSettled(
        APP_SHELL_ASSETS.map(async (assetUrl) => {
          try {
            const response = await fetch(assetUrl, { cache: 'reload' });
            if (response && response.ok) {
              await cache.put(assetUrl, response.clone());
            }
          } catch (_err) {
            // Resilient per-asset precaching: ignore individual fetch failures
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key !== APP_SHELL_CACHE && key !== TILE_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

async function handleLocalAsset(request) {
  const cache = await caches.open(APP_SHELL_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) {
    return cached;
  }

  try {
    const networkResponse = await fetch(request);
    if (networkResponse && networkResponse.ok) {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch (_err) {
    if (request.mode === 'navigate') {
      const fallback =
        (await cache.match('./index.html')) || (await cache.match('./'));
      if (fallback) {
        return fallback;
      }
    }
    return new Response('Offline', {
      status: 503,
      statusText: 'Service Unavailable',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function handleExternalTile(request) {
  const tileCache = await caches.open(TILE_CACHE);
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && (networkResponse.ok || networkResponse.type === 'opaque')) {
      await tileCache.put(request, networkResponse.clone()).catch(() => {});
    }
    return networkResponse;
  } catch (_err) {
    const cachedTile = await tileCache.match(request);
    if (cachedTile) {
      return cachedTile;
    }
    return createTransparentTileResponse();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    event.respondWith(handleLocalAsset(request));
    return;
  }

  if (isTileRequest(url)) {
    event.respondWith(handleExternalTile(request));
  }
});
