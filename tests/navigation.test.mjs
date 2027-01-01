import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { readStop, recall, remember, setStop, stopSlug, tabHref } from '../web/nav.js';

const ORIGIN = 'https://tramontpel.fr';
const web = new URL('../web/', import.meta.url);
const read = (path) => readFileSync(new URL(path, web), 'utf8');

function createSwHarness({ version = 'abc123', now = () => 1_700_000_000_000, fetchImpl }) {
  const stores = new Map();
  const makeCache = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    const keyOf = (req) => new URL(typeof req === 'string' ? req : req.url, `${ORIGIN}/sw.js`).href;
    const stripSearch = (href) => {
      const u = new URL(href);
      u.search = '';
      return u.href;
    };
    return {
      async put(req, res) { map.set(keyOf(req), res); },
      async match(req, opts = {}) {
        const key = keyOf(req);
        if (map.has(key)) return map.get(key).clone();
        if (opts?.ignoreSearch) {
          const base = stripSearch(key);
          for (const [stored, res] of map) {
            if (stripSearch(stored) === base) return res.clone();
          }
        }
        return undefined;
      },
    };
  };

  const listeners = new Map();
  let skipWaitingCalled = false;
  let claimCalled = false;
  const self = {
    addEventListener(type, fn) { listeners.set(type, fn); },
    skipWaiting() { skipWaitingCalled = true; return Promise.resolve(); },
    clients: { claim() { claimCalled = true; return Promise.resolve(); } },
  };
  const caches = {
    async open(name) { return makeCache(name); },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
  };
  class FakeDate extends Date {
    static now() { return now(); }
  }

  const source = read('sw.js').replace('__VERSION__', version);
  const context = vm.createContext({
    self,
    caches,
    location: new URL(`${ORIGIN}/sw.js`),
    fetch: fetchImpl,
    Request,
    Response,
    Headers,
    URL,
    Date: FakeDate,
  });
  vm.runInContext(source, context);

  async function dispatch(type, props = {}) {
    const waits = [];
    let responded = false;
    let responsePromise;
    const event = {
      ...props,
      waitUntil(p) { waits.push(Promise.resolve(p)); },
      respondWith(p) { responded = true; responsePromise = Promise.resolve(p); },
    };
    listeners.get(type)(event);
    const response = responded ? await responsePromise : undefined;
    await Promise.all(waits);
    return { responded, response };
  }

  return {
    stores,
    dispatch,
    wasSkipWaitingCalled: () => skipWaitingCalled,
    wasClaimCalled: () => claimCalled,
  };
}

test('sw.js précharge des fichiers existants en contournant le cache HTTP et nettoie les anciens caches', async () => {
  const fetched = [];
  const sw = createSwHarness({
    version: 'v42',
    fetchImpl: async (input) => {
      const req = input instanceof Request ? input : new Request(input);
      fetched.push({ url: req.url, cache: req.cache });
      const rel = new URL(req.url).pathname.replace(/^\//, '');
      const diskPath = rel === '' || rel.endsWith('/') ? `${rel}index.html` : rel;
      assert.ok(existsSync(new URL(diskPath, web)), `fichier SHELL absent : ${diskPath}`);
      return new Response(`contenu:${rel}`, { status: 200 });
    },
  });

  // Simule un ancien cache d'une version précédente.
  sw.stores.set('mtp-ancien', new Map());
  sw.stores.set('mtp-network', new Map());

  await sw.dispatch('install');
  assert.ok(fetched.length > 10);
  assert.ok(fetched.every((f) => f.cache === 'reload'));
  assert.equal(sw.wasSkipWaitingCalled(), false);
  await sw.dispatch('message', { data: 'activate' });
  assert.equal(sw.wasSkipWaitingCalled(), true);

  await sw.dispatch('activate');
  assert.equal(sw.wasClaimCalled(), false);
  assert.equal(sw.stores.has('mtp-ancien'), false);
  assert.equal(sw.stores.has('mtp-v42'), true);
  assert.equal(sw.stores.has('mtp-network'), true);
});

test('sw.js sert les modules et les pages avec paramètres depuis le cache, sans jamais cacher le direct', async () => {
  let networkCalls = [];
  const sw = createSwHarness({
    version: 'v1',
    fetchImpl: async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      networkCalls.push({ url, cache: init?.cache ?? (input instanceof Request ? input.cache : undefined) });
      return new Response(`reseau:${new URL(url).pathname}${new URL(url).search}`, { status: 200 });
    },
  });

  await sw.dispatch('install');
  networkCalls = [];

  // Module déjà préchargé : servi depuis le cache sans appel réseau.
  const mod = await sw.dispatch('fetch', {
    request: { url: `${ORIGIN}/app.js`, method: 'GET', mode: 'cors', destination: 'script' },
  });
  assert.equal(mod.responded, true);
  assert.equal(await mod.response.text(), 'reseau:/app.js');
  assert.equal(networkCalls.length, 0);

  // Page avec paramètres : trouve la page en cache grâce à ignoreSearch sur les navigations.
  const page = await sw.dispatch('fetch', {
    request: { url: `${ORIGIN}/elastique/?de=Corum`, method: 'GET', mode: 'navigate', destination: 'document' },
  });
  assert.equal(page.responded, true);
  assert.equal(await page.response.text(), 'reseau:/elastique/');
  assert.equal(networkCalls.length, 0);

  // Ressource non préchargée : mise en cache au premier usage, puis servie depuis le cache ; ?v= distinct.
  const first = await sw.dispatch('fetch', {
    request: { url: `${ORIGIN}/maquette/corum.js?v=1`, method: 'GET', mode: 'cors', destination: 'script' },
  });
  assert.equal(await first.response.text(), 'reseau:/maquette/corum.js?v=1');
  assert.equal(networkCalls.length, 1);

  const second = await sw.dispatch('fetch', {
    request: { url: `${ORIGIN}/maquette/corum.js?v=1`, method: 'GET', mode: 'cors', destination: 'script' },
  });
  assert.equal(await second.response.text(), 'reseau:/maquette/corum.js?v=1');
  assert.equal(networkCalls.length, 1);

  const otherVersion = await sw.dispatch('fetch', {
    request: { url: `${ORIGIN}/maquette/corum.js?v=2`, method: 'GET', mode: 'cors', destination: 'script' },
  });
  assert.equal(await otherVersion.response.text(), 'reseau:/maquette/corum.js?v=2');
  assert.equal(networkCalls.length, 2);

  // Une réponse non 200 (206 partielle ou 500) n'est jamais mise en cache.
  const partialSw = createSwHarness({
    version: 'v1',
    fetchImpl: async () => new Response('morceau', { status: 206 }),
  });
  await partialSw.dispatch('fetch', {
    request: { url: `${ORIGIN}/partiel.bin`, method: 'GET', mode: 'cors', destination: '' },
  });
  assert.equal(partialSw.stores.get('mtp-v1')?.size ?? 0, 0);

  // API temps réel, ponctualité, tuiles 3D et sw.js : jamais interceptés.
  for (const path of [
    '/api/vehicles',
    '/api/alerts',
    '/api/stops/1/departures',
    '/api/punctuality/123',
    '/maquette/tiles/0.glb',
    '/sw.js',
  ]) {
    const res = await sw.dispatch('fetch', {
      request: { url: `${ORIGIN}${path}`, method: 'GET', mode: 'cors', destination: '' },
    });
    assert.equal(res.responded, false, path);
  }
});

test('sw.js sert /api/network depuis le cache sous 24 h avec mise à jour, puis repasse au réseau au-delà', async () => {
  let clock = 1_000_000;
  let version = 1;
  let offline = false;
  const sw = createSwHarness({
    version: 'v1',
    now: () => clock,
    fetchImpl: async () => {
      if (offline) throw new Error('hors ligne');
      return new Response(JSON.stringify({ v: version }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });

  const req = { url: `${ORIGIN}/api/network`, method: 'GET', mode: 'cors', destination: '' };

  // Premier appel : réseau (v=1), mis en cache.
  const r1 = await sw.dispatch('fetch', { request: req });
  assert.deepEqual(await r1.response.json(), { v: 1 });

  // 1 heure plus tard : réponse immédiate du cache (v=1), et v=2 est enregistré en arrière-plan.
  clock += 3_600_000;
  version = 2;
  const r2 = await sw.dispatch('fetch', { request: req });
  assert.deepEqual(await r2.response.json(), { v: 1 });

  // Appel suivant : obtient v=2 immédiatement depuis le cache fraîchement mis à jour.
  const r3 = await sw.dispatch('fetch', { request: req });
  assert.deepEqual(await r3.response.json(), { v: 2 });

  // Plus de 24 h plus tard : périmé -> attend le réseau et renvoie directement v=3.
  clock += 25 * 3_600_000;
  version = 3;
  const r4 = await sw.dispatch('fetch', { request: req });
  assert.deepEqual(await r4.response.json(), { v: 3 });

  // Périmé mais hors ligne : retombe sur la copie en cache (v=3).
  clock += 25 * 3_600_000;
  offline = true;
  const r5 = await sw.dispatch('fetch', { request: req });
  assert.deepEqual(await r5.response.json(), { v: 3 });
});

test('les horaires et l’affluence viennent du cache, mais jamais ceux de la veille', async () => {
  let clock = Date.parse('2026-07-21T21:30:00Z'); // 23 h 30 à Montpellier
  let doc = { date: '2026-07-21', v: 1 };
  let offline = false;
  let status = 200;
  const sw = createSwHarness({
    now: () => clock,
    fetchImpl: async () => {
      if (offline) throw new Error('hors ligne');
      return new Response(JSON.stringify(doc), { status });
    },
  });
  for (const path of ['/api/timetable', '/api/relief']) {
    clock = Date.parse('2026-07-21T21:30:00Z');
    doc = { date: '2026-07-21', v: 1 };
    offline = false;
    const get = async () => (await sw.dispatch('fetch', {
      request: { url: `${ORIGIN}${path}`, method: 'GET', mode: 'cors', destination: '' },
    })).response;
    assert.equal((await (await get()).json()).v, 1);

    // À 1 h 30, c'est encore le même jour de service : réponse immédiate, mise à jour derrière.
    clock += 2 * 3_600_000;
    doc = { date: '2026-07-21', v: 2 };
    assert.equal((await (await get()).json()).v, 1);
    assert.equal((await (await get()).json()).v, 2);

    // À 5 h 30, un nouveau jour commence : on attend le réseau.
    clock += 4 * 3_600_000;
    doc = { date: '2026-07-22', v: 3 };
    assert.equal((await (await get()).json()).v, 3);

    // Une panne du serveur ne remplace pas la copie du jour.
    status = 503;
    assert.equal((await (await get()).json()).v, 3);
    status = 200;
    assert.equal((await (await get()).json()).v, 3);

    // Hors ligne le lendemain, mieux vaut un message d'erreur que des horaires faux.
    clock += 24 * 3_600_000;
    offline = true;
    await assert.rejects(get());
  }
});

test('chaque vue retrouve ses réglages pendant une heure, sauf l’arrêt changé ailleurs', () => {
  const store = new Map();
  const listeners = [];
  const saved = Object.fromEntries(['sessionStorage', 'location', 'document', 'addEventListener']
    .map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  define('sessionStorage', { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
  define('location', new URL(`${ORIGIN}/elastique/`));
  define('document', { prerendering: true, querySelectorAll: () => [] });
  define('addEventListener', (type, fn) => { if (type === 'pagehide') listeners.push(fn); });
  try {
    assert.deepEqual(recall('/elastique/', null), {});
    setStop('Corum', []);
    remember(() => ({ hour: 8.5 }));
    listeners[0]();
    assert.equal(store.size, 0, 'une page préparée mais jamais vue ne note rien');
    globalThis.document.prerendering = false;
    listeners[0]();

    const now = Date.now();
    assert.equal(recall('/elastique/index.html', 'Corum', now).hour, 8.5);
    assert.equal(recall('/elastique/', 'Corum', now).moved, false);
    assert.equal(recall('/elastique/', null, now).moved, false);
    assert.equal(recall('/elastique/', 'Odysseum', now).moved, true);
    assert.deepEqual(recall('/relief/', 'Corum', now), {});
    assert.deepEqual(recall('/elastique/', 'Corum', now + 2 * 3_600_000), {});
    store.set('vue:/elastique/', '{abîmé');
    assert.deepEqual(recall('/elastique/', null, now), {});
  } finally {
    setStop(null, []);
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});

test('nav.js lit et construit les liens des onglets avec encodage sûr', () => {
  assert.equal(readStop('?arret=Corum', '/'), 'Corum');
  assert.equal(readStop('?arret=Corum', '/relief/'), 'Corum');
  assert.equal(readStop('?de=Gare+Saint-Roch', '/elastique/'), 'Gare Saint-Roch');
  assert.equal(readStop('?arret=Corum', '/ponctualite/'), 'Corum');
  assert.equal(readStop('?vue=Place+de+l%27Europe', '/maquette/'), "Place de l'Europe");
  assert.equal(readStop('', '/'), null);

  assert.equal(tabHref('./', 'Corum', `${ORIGIN}/`), './?arret=Corum');
  assert.equal(tabHref('relief/', 'Corum', `${ORIGIN}/`), 'relief/?arret=Corum');
  assert.equal(tabHref('elastique/', 'Corum', `${ORIGIN}/`), 'elastique/?de=Corum');
  assert.equal(tabHref('ponctualite/', 'Corum', `${ORIGIN}/`), 'ponctualite/?arret=Corum');
  assert.equal(tabHref('maquette/', 'Corum', `${ORIGIN}/`), 'maquette/?vue=Corum');
  assert.equal(
    tabHref('../elastique/', 'Comédie & <script>', `${ORIGIN}/relief/`),
    '../elastique/?de=Com%C3%A9die+%26+%3Cscript%3E',
  );
  assert.equal(tabHref('../maquette/?vue=Corum', null, `${ORIGIN}/relief/`), '../maquette/');

  // Mise à jour d'un jeu de liens factices : l'onglet actif reste intact, la désélection retire le paramètre.
  const makeLink = (href, current = false) => {
    const attrs = new Map([['href', href]]);
    if (current) attrs.set('aria-current', 'page');
    return {
      dataset: {},
      hasAttribute: (k) => attrs.has(k),
      getAttribute: (k) => attrs.get(k),
      setAttribute: (k, v) => attrs.set(k, v),
    };
  };
  const links = [
    makeLink('./', true),
    makeLink('relief/'),
    makeLink('elastique/'),
    makeLink('ponctualite/'),
    makeLink('maquette/'),
  ];
  setStop('Odysseum', links, `${ORIGIN}/`);
  assert.deepEqual(links.map((l) => l.getAttribute('href')), [
    './',
    'relief/?arret=Odysseum',
    'elastique/?de=Odysseum',
    'ponctualite/?arret=Odysseum',
    'maquette/?vue=Odysseum',
  ]);
  setStop(null, links, `${ORIGIN}/`);
  assert.deepEqual(links.map((l) => l.getAttribute('href')), [
    './',
    'relief/',
    'elastique/',
    'ponctualite/',
    'maquette/',
  ]);
});

test('les cinq vues partagent la même barre et les mêmes règles de spéculation', () => {
  const views = [
    'index.html',
    'relief/index.html',
    'elastique/index.html',
    'ponctualite/index.html',
    'maquette/index.html',
  ];

  const specs = new Set();
  for (const path of views) {
    const html = read(path);
    const head = html.slice(0, html.indexOf('</head>'));

    // Barre commune : nom du site suivi des 5 onglets dans le même ordre.
    const nav = html.match(/<nav class="views"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
    assert.ok(nav, path);
    assert.ok(nav.includes('<span class="site-name">tramontpel</span>'), path);
    const tabs = [...nav.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]);
    assert.deepEqual(tabs, ['En direct', 'Relief', 'Élastique', 'Ponctualité', 'Maquette'], path);
    assert.ok(nav.indexOf('<span class="site-name">') < nav.indexOf('<a '), path);
    assert.equal(nav.match(/aria-current="page"/g)?.length, 1, path);

    // Règles de spéculation identiques dans les cinq vues.
    const specMatch = head.match(/<script type="speculationrules">([\s\S]*?)<\/script>/);
    assert.ok(specMatch, `speculationrules absent de ${path}`);
    const parsed = JSON.parse(specMatch[1]);
    assert.equal(parsed.prerender?.[0]?.eagerness, 'moderate', path);
    assert.equal(parsed.prefetch?.[0]?.eagerness, 'moderate', path);
    specs.add(specMatch[1]);
  }

  assert.equal(specs.size, 1, 'les règles de spéculation doivent être identiques dans les 5 vues');

  // Les pages hors des cinq vues ne préparent rien d'avance.
  for (const extra of ['a-propos/index.html', 'mentions-legales/index.html']) {
    const html = read(extra);
    assert.ok(!html.includes('speculationrules'), extra);
  }
});

test('le programme de chaque vue est lisible par le navigateur', () => {
  for (const path of [
    'app.js',
    'relief/relief.js',
    'elastique/elastique.js',
    'ponctualite/ponctualite.js',
    'ponctualite/format.js',
    'ponctualite/canvas.js',
    'maquette/maquette.js',
  ]) {
    const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: read(path), encoding: 'utf8' });
    assert.equal(check.status, 0, `${path} : ${check.stderr}`);
  }
});

test('le logo : chaque image citée existe, celles du menu restent disponibles hors ligne', () => {
  const pages = ['', 'relief/', 'elastique/', 'ponctualite/', 'maquette/', 'a-propos/', 'mentions-legales/'];
  for (const page of pages) {
    const html = read(`${page}index.html`);
    const icons = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="(?:\.\.\/)?(icons\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(icons.includes('icons/onglet.svg'), page);
    for (const icon of icons) assert.ok(read(icon).length > 0, icon);
  }
  const worker = read('sw.js');
  const menu = [...read('views.css').matchAll(/url\((icons\/[^)]+)\)/g)].map((m) => m[1]);
  assert.equal(menu.length, 2);
  for (const icon of [...menu, 'icons/onglet.svg']) assert.ok(worker.includes(`'${icon}'`), icon);
});

test('l’adresse d’un arrêt suit la même règle que le serveur (tests/test_pages.py)', () => {
  assert.equal(stopSlug("Place de l'Europe"), 'place-de-l-europe');
  assert.equal(stopSlug('Moularès (Hôtel de Ville)'), 'moulares-hotel-de-ville');
  assert.equal(stopSlug("L’Œuf - Château d'Ô"), 'l-oeuf-chateau-d-o');
});

test('les pages du jour ne sont jamais gardées par le service worker', async () => {
  const sw = createSwHarness({ fetchImpl: async () => new Response('page') });
  for (const path of ['/arret/corum/', '/ligne/1/', '/sitemap.xml']) {
    const request = { url: `${ORIGIN}${path}`, method: 'GET', mode: 'navigate', destination: 'document' };
    assert.equal((await sw.dispatch('fetch', { request })).responded, false, path);
  }
});
