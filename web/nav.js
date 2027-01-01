// Navigation partagée entre les cinq vues : service worker, arrêt choisi et visibilité.

export const PARAM_BY_VIEW = {
  '/': 'arret',
  '/relief/': 'arret',
  '/elastique/': 'de',
  '/ponctualite/': 'arret',
  '/maquette/': 'vue',
};

export function viewPath(url, base = 'https://tramontpel.fr/') {
  const path = new URL(url, base).pathname.replace(/\/index\.html$/, '/');
  return path.endsWith('/') ? path : `${path}/`;
}

export function readStop(search, pathname) {
  const param = PARAM_BY_VIEW[viewPath(pathname)];
  const value = param ? new URLSearchParams(search).get(param)?.trim() : '';
  return value || null;
}

export function tabHref(baseHref, stop, origin = 'https://tramontpel.fr/') {
  const clean = baseHref.split('?')[0];
  const param = PARAM_BY_VIEW[viewPath(clean, origin)];
  if (!param || !stop) return clean;
  return `${clean}?${new URLSearchParams([[param, stop]])}`;
}

/** Nom d'un arrêt dans l'adresse de sa page : « Place de l'Europe » donne « place-de-l-europe » (voir backend/pages.py). */
export const stopSlug = (name) => name.replaceAll(/œ/gi, 'oe').normalize('NFKD').replaceAll(/\p{M}/gu, '')
  .toLowerCase().replaceAll(/[^a-z0-9]+/g, '-').replaceAll(/^-|-$/g, '');

let chosenStop = null;

export function setStop(
  stop,
  links = typeof document !== 'undefined' ? document.querySelectorAll('.views a') : [],
  origin = typeof location !== 'undefined' ? location.href : 'https://tramontpel.fr/',
) {
  const value = typeof stop === 'string' ? stop.trim() : '';
  chosenStop = value || null;
  for (const link of links) {
    if (link.hasAttribute('aria-current')) continue;
    const base = link.dataset.baseHref ??= (link.getAttribute('href') ?? '').split('?')[0];
    link.setAttribute('href', tabHref(base, value || null, origin));
  }
}

export const pageShown = () => typeof document !== 'undefined' && !document.hidden && !document.prerendering;

/** Exécute une fonction une seule fois, dès que la page est réellement affichée (hors prérendu). */
export function whenVisible(fn) {
  if (pageShown()) {
    fn();
    return;
  }
  const onShow = () => {
    if (!pageShown()) return;
    document.removeEventListener('visibilitychange', onShow);
    document.removeEventListener('prerenderingchange', onShow);
    fn();
  };
  document.addEventListener('visibilitychange', onShow);
  document.addEventListener('prerenderingchange', onShow);
}

/** Relance une tâche à intervalle régulier uniquement quand la page est affichée. */
export function everyVisible(ms, task) {
  let timer;
  let pending = false;
  const run = async () => {
    clearTimeout(timer);
    if (!pageShown() || pending) return;
    pending = true;
    try {
      await task();
    } finally {
      pending = false;
    }
    if (pageShown()) timer = setTimeout(run, ms);
  };
  document.addEventListener('visibilitychange', run);
  document.addEventListener('prerenderingchange', run, { once: true });
  return run();
}

/** Rend la main au navigateur entre deux gros calculs, pour que la page ne se fige pas. */
export const breathe = () => new Promise((resolve) => { setTimeout(resolve, 0); });

// Réglages de chaque vue, le temps de la visite : l'onglet les oublie en se fermant.
const KEEP_MS = 60 * 60 * 1000;
const drawer = (pathname) => `vue:${viewPath(pathname)}`;

/** Note les réglages rendus par `read` à chaque départ de la page. */
export function remember(read) {
  addEventListener('pagehide', () => {
    if (document.prerendering) return;
    try {
      const kept = { ...read(), stop: chosenStop, at: Date.now() };
      sessionStorage.setItem(drawer(location.pathname), JSON.stringify(kept));
    } catch {
      // Stockage indisponible : la vue s'ouvrira avec ses réglages habituels.
    }
  });
}

/**
 * Réglages laissés dans cette vue il y a moins d'une heure, ou un objet vide. `moved` : un autre arrêt a été
 * choisi depuis, dans une autre vue ; c'est alors lui qu'il faut montrer.
 */
export function recall(pathname = location.pathname, stop = askedStop, now = Date.now()) {
  try {
    const kept = JSON.parse(sessionStorage.getItem(drawer(pathname)));
    if (!kept || !(now - kept.at < KEEP_MS)) return {};
    return { ...kept, moved: Boolean(stop && stop !== kept.stop) };
  } catch {
    return {};
  }
}

export const askedStop = typeof location !== 'undefined'
  ? readStop(location.search, location.pathname)
  : null;

if (typeof document !== 'undefined' && typeof location !== 'undefined') {
  setStop(askedStop);
}
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  // Une nouvelle version attend que la page ait fini de charger ses modules avant de prendre la main :
  // la vue suivante l'utilise, sans que celle-ci mélange deux versions.
  const handOver = (worker) => setTimeout(() => worker.postMessage('activate'), 15_000);
  navigator.serviceWorker.register('/sw.js').then((registration) => {
    if (registration.waiting) handOver(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker?.addEventListener('statechange', () => { if (worker.state === 'installed') handOver(worker); });
    });
  }).catch((error) => console.warn(error));
}
