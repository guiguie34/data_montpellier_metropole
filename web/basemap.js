// Fond de carte calme à partir du style Positron d'OpenFreeMap, repeint en fondu.

import { PALETTES } from './theme.js';

const POSITRON_URL = 'https://tiles.openfreemap.org/styles/positron';
const FADE_MS = 450;

let rawStylePromise = null;
const layerRoles = new Map();

const fadeDuration = () =>
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : FADE_MS);

/** Extrait toutes les chaînes littérales d'un filtre MapLibre pour classer sans liste d'identifiants. */
function filterTokens(expr, out = new Set()) {
  if (typeof expr === 'string') {
    out.add(expr);
  } else if (Array.isArray(expr)) {
    for (let i = 0; i < expr.length; i++) filterTokens(expr[i], out);
  }
  return out;
}

const hasAny = (set, list) => list.some((k) => set.has(k));

/** Classe une couche Positron selon sa source-layer, son type, son filtre et ses propriétés. */
function classifyLayer(layer) {
  const { type } = layer;
  const sl = layer['source-layer'] ?? '';
  const tokens = filterTokens(layer.filter);
  const layout = layer.layout ?? {};
  const paint = layer.paint ?? {};

  if (type === 'background') return 'land';

  // Bruit retiré : frontières, POI, aéroports, boucliers de route.
  if (sl === 'boundary' || sl === 'poi' || sl === 'aerodrome_label') return 'drop';
  if (sl === 'transportation_name' && layout['icon-image']) return 'drop';

  if (sl === 'park') return type === 'fill' ? 'green' : 'drop';

  if (sl === 'landcover') {
    if (hasAny(tokens, ['wood', 'grass', 'forest', 'wetland'])) return 'green';
    return 'land-subtle';
  }

  if (sl === 'landuse') {
    if (hasAny(tokens, ['park', 'cemetery', 'grass', 'meadow', 'recreation'])) return 'green';
    return 'land-subtle';
  }

  if (sl === 'water') return 'water';
  if (sl === 'waterway') return type === 'symbol' ? 'water-label' : 'waterway';
  if (sl === 'water_name') return 'water-label';
  if (sl === 'building') return 'building';

  if (sl === 'aeroway') return type === 'fill' ? 'aeroway-fill' : 'aeroway-line';

  if (sl === 'transportation') {
    if (type === 'fill') return 'land-subtle';
    // Les voies de tramway OSM sont remplacées par nos propres tracés de corridors.
    if (tokens.has('transit')) return 'drop';
    if (tokens.has('rail')) return paint['line-dasharray'] ? 'drop' : 'rail';
    if (tokens.has('pier')) return 'road-path';
    if (tokens.has('path')) return 'road-path';
    if (hasAny(tokens, ['minor', 'service', 'track'])) return 'road-minor';
    // Les contours de chaussée (casing) ont un cap 'butt' ou un dasharray factice : on les retire pour un fond calme.
    if (layout['line-cap'] === 'butt' || layout['line-join'] === 'miter' || paint['line-dasharray']) {
      return 'drop';
    }
    if (tokens.has('motorway')) return 'road-major';
    if (hasAny(tokens, ['primary', 'secondary', 'tertiary', 'trunk'])) return 'road-medium';
    return 'road-minor';
  }

  if (sl === 'transportation_name') {
    if (hasAny(tokens, ['primary', 'secondary', 'tertiary', 'trunk', 'motorway'])) return 'road-label-major';
    return 'road-label-minor';
  }

  if (sl === 'place') {
    if (hasAny(tokens, ['continent', 'country', 'state'])) return 'place-macro';
    // Quartiers / lieux-dits : masqués pour ne pas concurrencer les noms d'arrêts.
    if (tokens.has('city') && Array.isArray(layer.filter) && layer.filter[0] === 'match') return 'drop';
    return 'place-local';
  }

  // Repli sûr pour toute couche future inconnue.
  if (type === 'symbol' && !layout['text-field']) return 'drop';
  return `unknown-${type}`;
}

/** Propriétés de peinture pour un rôle et une ambiance donnés. */
function paintFor(role, name) {
  const P = PALETTES[name];
  const day = name === 'day';

  switch (role) {
    case 'land':
      return { 'background-color': P.land };
    case 'land-subtle':
      return { 'fill-color': P.land, 'fill-opacity': 0 };
    case 'green':
      return { 'fill-color': P.green, 'fill-opacity': 1 };
    case 'water':
      return { 'fill-color': P.water };
    case 'waterway':
      return { 'line-color': P.water, 'line-opacity': 0.85 };
    case 'building':
      return {
        'fill-color': P.roof,
        'fill-outline-color': P.wall,
        'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14.5, 1],
      };
    case 'aeroway-fill':
      return { 'fill-color': P.minor, 'fill-opacity': 0.5 };
    case 'aeroway-line':
      return { 'line-color': P.minor, 'line-opacity': 0.55 };
    case 'rail':
      return { 'line-color': P.rail, 'line-opacity': 0.45 };
    case 'road-path':
      return { 'line-color': P.minor, 'line-opacity': day ? 0.55 : 0.45 };
    case 'road-minor':
      return {
        'line-color': P.minor,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 11.5, day ? 0.35 : 0.4, 14, day ? 0.85 : 0.9],
      };
    case 'road-medium':
      return { 'line-color': P.medium, 'line-opacity': day ? 0.92 : 0.82 };
    case 'road-major':
      return { 'line-color': P.major, 'line-opacity': day ? 1 : 0.85 };
    case 'road-label-major':
    case 'road-label-minor':
      return {
        'text-color': P.roadLabel,
        'text-halo-color': P.land,
        'text-halo-width': 1.5,
        'text-opacity': 0.78,
      };
    case 'water-label':
      return {
        'text-color': P.waterLabel,
        'text-halo-color': P.land,
        'text-halo-width': 1.5,
        'text-opacity': 0.48,
      };
    case 'place-macro':
    case 'place-local':
      return {
        'text-color': P.placeLabel,
        'text-halo-color': P.land,
        'text-halo-width': 1.5,
        'text-opacity': ['interpolate', ['linear'], ['zoom'], 11.5, 0.7, 12.4, 0],
      };
    case 'unknown-fill':
      return { 'fill-color': P.land, 'fill-opacity': 0.25 };
    case 'unknown-line':
      return { 'line-color': P.minor, 'line-opacity': 0.4 };
    case 'unknown-symbol':
      return { 'text-color': P.roadLabel, 'text-halo-color': P.land, 'text-opacity': 0.6 };
    case 'unknown-circle':
      return { 'circle-color': P.minor, 'circle-opacity': 0.4 };
    case 'unknown-fill-extrusion':
      return { 'fill-extrusion-color': P.wall, 'fill-extrusion-opacity': 0.5 };
    case 'unknown-raster':
      return { 'raster-opacity': 0 };
    default:
      return {};
  }
}

const NO_TRANSITION = new Set(['fill-antialias', 'line-dasharray']);

function configureLayer(layer, role, name) {
  const next = {
    ...layer,
    metadata: { ...(layer.metadata ?? {}), basemapRole: role },
    paint: { ...(layer.paint ?? {}) },
    ...(layer.layout ? { layout: { ...layer.layout } } : {}),
  };

  // Ajuste les seuils de zoom pour garder le fond calme aux vues d'ensemble.
  if (role === 'building') {
    next.minzoom = 13;
  } else if (role === 'road-path') {
    next.minzoom = Math.max(next.minzoom ?? 0, 15);
  } else if (role === 'road-minor') {
    next.minzoom = Math.max(next.minzoom ?? 0, 11.5);
  } else if (role === 'road-label-major') {
    next.minzoom = 14.5;
  } else if (role === 'road-label-minor') {
    next.minzoom = 15.5;
  } else if (role === 'water-label') {
    next.minzoom = Math.max(next.minzoom ?? 0, 15);
    if (next.layout) next.layout['text-size'] = 11;
  } else if (role === 'place-local' || role === 'place-macro') {
    // Retire le petit point noir devant les noms de communes.
    if (next.layout?.['icon-image']) delete next.layout['icon-image'];
    next.maxzoom = 12.6;
  }

  // Adoucit la largeur des rues pour rester proche de la maquette.
  if (role === 'road-minor') {
    next.paint['line-width'] = ['interpolate', ['exponential', 1.4], ['zoom'], 11.5, 0.6, 14, 1.8, 18, 9];
  } else if (role === 'road-medium') {
    next.paint['line-width'] = ['interpolate', ['exponential', 1.4], ['zoom'], 10, 0.9, 13, 2, 16, 5.5, 18, 12];
  } else if (role === 'road-major') {
    next.paint['line-width'] = ['interpolate', ['exponential', 1.4], ['zoom'], 6, 0.8, 12, 2.4, 16, 7, 18, 15];
  }

  const paint = paintFor(role, name);
  const transition = { duration: fadeDuration(), delay: 0 };
  for (const [prop, value] of Object.entries(paint)) {
    next.paint[prop] = value;
    if (!NO_TRANSITION.has(prop)) next.paint[`${prop}-transition`] = transition;
  }
  return next;
}

async function fetchRawStyle() {
  if (!rawStylePromise) {
    rawStylePromise = fetch(POSITRON_URL).then((response) => {
      if (!response.ok) throw new Error(`Style Positron indisponible (${response.status})`);
      return response.json();
    });
    // Un échec ne reste pas en mémoire : l'appel suivant redemande le style.
    rawStylePromise.catch(() => { rawStylePromise = null; });
  }
  return structuredClone(await rawStylePromise);
}

export async function loadStyle(name = 'night') {
  const style = await fetchRawStyle();
  // Pas de transition globale par défaut : les propriétés de véhicules ne traînent jamais.
  style.transition = { duration: 0, delay: 0 };
  layerRoles.clear();

  const kept = [];
  for (const layer of style.layers) {
    const role = classifyLayer(layer);
    if (role === 'drop') continue;
    layerRoles.set(layer.id, role);
    kept.push(configureLayer(layer, role, name));
  }
  style.layers = kept;
  return style;
}

export function paintBasemap(map, name) {
  const transition = { duration: fadeDuration(), delay: 0 };
  for (const [id, role] of layerRoles) {
    if (!map.getLayer(id)) continue;
    const paint = paintFor(role, name);
    for (const [prop, value] of Object.entries(paint)) {
      if (!NO_TRANSITION.has(prop)) {
        map.setPaintProperty(id, `${prop}-transition`, transition);
      }
      map.setPaintProperty(id, prop, value);
    }
  }
}
