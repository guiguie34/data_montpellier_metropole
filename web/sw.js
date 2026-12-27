// Permet l'installation et l'ouverture hors ligne. Les données temps réel ne sont jamais mises en cache.
const CACHE = 'mtp-v18';
const SHELL = [
  './', 'style.css', 'sheets.css', 'views.css', 'vendor/archivo/archivo.woff2',
  'app.js', 'panel.js', 'corridors.js', 'theme.js', 'basemap.js', 'layers.js',
  'sheets.js', 'drawings.js', 'bus.js', 'motion.js', 'manifest.webmanifest', 'icons/icon-192.png',
  'vendor/maplibre/maplibre-gl.mjs', 'vendor/maplibre/maplibre-gl-worker.mjs',
  'vendor/maplibre/maplibre-gl.css',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') && url.pathname !== '/api/network') return;
  // 1,5 Go de tuiles : le cache du navigateur s'en charge, et fait le ménage lui-même.
  if (url.pathname.startsWith('/maquette/tiles/')) return;
  event.respondWith(networkFirst(event));
});

async function networkFirst(event) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(event.request, { cache: 'no-cache' });
    if (response.ok) event.waitUntil(cache.put(event.request, response.clone()));
    return response;
  } catch (error) {
    const cached = await cache.match(event.request);
    if (cached) return cached;
    throw error;
  }
}
