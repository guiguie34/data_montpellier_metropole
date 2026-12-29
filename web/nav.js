// Navigation partagée entre les quatre vues : service worker, arrêt choisi et visibilité.

export const PARAM_BY_VIEW = {
  '/': 'arret',
  '/relief/': 'arret',
  '/elastique/': 'de',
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

export function setStop(
  stop,
  links = typeof document !== 'undefined' ? document.querySelectorAll('.views a') : [],
  origin = typeof location !== 'undefined' ? location.href : 'https://tramontpel.fr/',
) {
  const value = typeof stop === 'string' ? stop.trim() : '';
  for (const link of links) {
    if (link.hasAttribute('aria-current')) continue;
    const base = link.dataset.baseHref ??= (link.getAttribute('href') ?? '').split('?')[0];
    link.setAttribute('href', tabHref(base, value || null, origin));
  }
}

export const isVisible = () => typeof document !== 'undefined' && !document.hidden && !document.prerendering;

/** Exécute une fonction une seule fois, dès que la page est réellement affichée (hors prérendu). */
export function whenVisible(fn) {
  if (isVisible()) {
    fn();
    return;
  }
  const onShow = () => {
    if (!isVisible()) return;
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
    if (!isVisible() || pending) return;
    pending = true;
    try {
      await task();
    } finally {
      pending = false;
    }
    if (isVisible()) timer = setTimeout(run, ms);
  };
  document.addEventListener('visibilitychange', run);
  document.addEventListener('prerenderingchange', run, { once: true });
  return run();
}

export const askedStop = typeof location !== 'undefined'
  ? readStop(location.search, location.pathname)
  : null;

if (typeof document !== 'undefined' && typeof location !== 'undefined') {
  setStop(askedStop);
}
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js');
}
