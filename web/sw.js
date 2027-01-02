// Sert le site depuis le cache pour éviter l'attente entre les vues ; le direct reste toujours sur le réseau.
const CACHE = 'mtp-__VERSION__';
const NETWORK_CACHE = 'mtp-network';
const NETWORK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Documents calculés pour un jour de service : jamais resservis le lendemain.
const DAILY = new Set(['/api/timetable', '/api/relief']);
const DAY_CHANGES_H = 5;
const SHELL = [
  './', 'relief/', 'elastique/', 'ponctualite/', 'correspondance/', 'maquette/',
  'style.css', 'sheets.css', 'views.css',
  'relief/relief.css', 'elastique/elastique.css', 'ponctualite/ponctualite.css', 'correspondance/correspondance.css', 'maquette/maquette.css',
  'nav.js',
  'vendor/archivo/archivo.woff2', 'manifest.webmanifest', 'icons/icon-192.png',
  'icons/onglet.svg', 'icons/symbole-jour.svg', 'icons/symbole-nuit.svg',
  'app.js', 'panel.js', 'search.js', 'thread.js', 'corridors.js', 'theme.js', 'basemap.js', 'layers.js',
  'sheets.js', 'drawings.js', 'bus.js', 'motion.js', 'clock.js',
  'relief/relief.js', 'relief/ridges.js',
  'elastique/elastique.js', 'elastique/draw.js', 'elastique/journeys.js',
  'elastique/sheet.js', 'elastique/tracks.js',
  'ponctualite/ponctualite.js', 'ponctualite/format.js', 'ponctualite/canvas.js',
  'ponctualite/dom.js', 'ponctualite/attente.js', 'ponctualite/arrets.js',
  'correspondance/correspondance.js', 'correspondance/calcul.js',
  'vendor/maplibre/maplibre-gl.mjs', 'vendor/maplibre/maplibre-gl-worker.mjs',
  'vendor/maplibre/maplibre-gl.css',
];

function cacheable(response) {
  if (response.status !== 200 || response.type === 'opaque' || response.type === 'error') return false;
  if (response.url && new URL(response.url, location.href).origin !== location.origin) return false;
  return true;
}

// Contourne le cache HTTP pour ne jamais mêler un ancien fichier à un nouveau cache.
async function precache() {
  const cache = await caches.open(CACHE);
  await Promise.all(SHELL.map(async (path) => {
    const url = new URL(path, location.href).href;
    const response = await fetch(new Request(url, { cache: 'reload' }));
    if (!cacheable(response)) throw new Error(`${path} : ${response.status}`);
    await cache.put(url, response);
  }));
}

// Ni skipWaiting ici, ni clients.claim : une page en cours de chargement ne doit pas recevoir les
// modules d'une version plus récente. C'est nav.js qui donne le signal, une fois la page chargée.
self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE && k !== NETWORK_CACHE).map((k) => caches.delete(k)),
      )),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname === '/sw.js') return;
  // 1,5 Go de tuiles : le cache du navigateur s'en charge, et fait le ménage lui-même.
  if (url.pathname.startsWith('/maquette/tiles/')) return;
  if (url.pathname === '/api/network' || DAILY.has(url.pathname)) {
    event.respondWith(networkCache(event, DAILY.has(url.pathname)));
    return;
  }
  if (url.pathname.startsWith('/api/')) return;
  // Pages écrites par le serveur avec les horaires du jour : gardées, elles seraient fausses dès le lendemain.
  if (/^\/(arret|ligne)\/|^\/sitemap\.xml$/.test(url.pathname)) return;
  event.respondWith(cacheFirst(event, url));
});

async function cacheFirst(event, url) {
  const { request } = event;
  const isNav = request.mode === 'navigate' || request.destination === 'document';
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, isNav ? { ignoreSearch: true } : undefined);
  if (cached) return cached;

  // Une requête de navigation ne peut pas recevoir cache:'reload' sans erreur dans certains navigateurs.
  const response = isNav ? await fetch(request) : await fetch(request, { cache: 'reload' });
  if (!response.redirected && cacheable(response)) {
    const key = isNav ? url.origin + url.pathname : request;
    event.waitUntil(cache.put(key, response.clone()));
  }
  return response;
}

/** Jour de service à Montpellier : la nuit appartient encore à la veille. */
function serviceDay(now) {
  const part = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Paris', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, Number(p.value)]));
  const day = new Date(Date.UTC(part.year, part.month - 1, part.day - (part.hour < DAY_CHANGES_H ? 1 : 0)));
  return day.toISOString().slice(0, 10);
}

async function stamp(response, daily) {
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.delete('Content-Length');
  headers.delete('Vary');
  headers.set('X-Cached-At', String(Date.now()));
  const body = await response.text();
  if (daily) headers.set('X-Service-Day', String(JSON.parse(body).date));
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function networkCache(event, daily) {
  const cache = await caches.open(NETWORK_CACHE);
  const key = event.request.url;
  const cached = await cache.match(key);
  const savedAt = Number(cached?.headers.get('X-Cached-At') || 0);
  const fresh = Boolean(cached && savedAt > 0 && Date.now() - savedAt < NETWORK_MAX_AGE_MS)
    && (!daily || cached.headers.get('X-Service-Day') === serviceDay(Date.now()));

  // La réponse part sans attendre son enregistrement, qui peut échouer sans gêner la page.
  const load = async () => {
    const response = await fetch(event.request, { cache: 'no-cache' });
    const saved = cacheable(response)
      ? stamp(response.clone(), daily).then((copy) => cache.put(key, copy)).catch(() => {})
      : null;
    return { response, saved };
  };

  if (fresh) {
    event.waitUntil(load().then(({ saved }) => saved).catch(() => {}));
    return cached;
  }
  try {
    const { response, saved } = await load();
    if (saved) event.waitUntil(saved);
    return response;
  } catch (error) {
    if (cached && !daily) return cached;
    throw error;
  }
}
