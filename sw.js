const CACHE_VERSION = 'jyalan-jyalan-v22';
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
  './assets/fonts/plus-jakarta-sans.woff2',
  './assets/illustrations/hero.svg',
  './assets/illustrations/story-bali.svg',
  './assets/illustrations/story-kyoto.svg',
  './assets/illustrations/story-europe.svg',
  './assets/illustrations/tile-recap.svg',
  './assets/illustrations/tile-privacy.svg',
  './src/app.js',
  './src/analytics.js',
  './src/data/sampleTrips.js',
  './src/data/worldCoastlines.js',
  './src/parsers/vehicleClassifier.js',
  './src/parsers/googleLocationParser.js',
  './src/parsers/parserWorker.js',
  './src/parsers/parseAsync.js',
  './src/map/geoMath.js',
  './src/map/vehicleIcons.js',
  './src/map/mapCanvas.js',
  './src/map/basemap.js',
  './src/map/placeNames.js',
  './src/state/tripStore.js',
  './src/ui/timelinePanel.js',
  './src/ui/playbackHud.js',
  './src/ui/importAndStats.js',
  './src/ui/exportModal.js',
  './src/ui/inAppBrowser.js',
  './src/ui/storyPickerModal.js',
  './src/export/videoExporter.js',
  './src/export/journey.js',
  './src/export/license.js',
  './src/export/soundtrack.js',
  './assets/fonts/bricolage-grotesque-800.woff2',
  './assets/fonts/karla.woff2',
  './src/vendor/qrcode.mjs',
];

function isMapRequest(url) {
  return url.hostname === 'tiles.openfreemap.org';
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

// Network first, so a deploy shows up on the next load. The cache only serves offline use.
async function handleLocalAsset(request) {
  const cache = await caches.open(APP_SHELL_CACHE);
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && networkResponse.ok) {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch (_err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) {
      return cached;
    }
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

async function handleMapRequest(request) {
  const tileCache = await caches.open(TILE_CACHE);
  try {
    const networkResponse = await fetch(request);
    if (networkResponse && (networkResponse.ok || networkResponse.type === 'opaque')) {
      await tileCache.put(request, networkResponse.clone()).catch(() => {});
    }
    return networkResponse;
  } catch (_err) {
    return (await tileCache.match(request)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Payment status must always come from the server.
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) {
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(handleLocalAsset(request));
    return;
  }

  if (isMapRequest(url)) {
    event.respondWith(handleMapRequest(request));
  }
});
