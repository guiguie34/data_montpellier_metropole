// Couches MapLibre de l'application : lignes, lueurs « Brume », arrêts, noms et véhicules.

import { PALETTES, lineColors } from './theme.js';

const FADE_MS = 450;
const RATIO = 4; // suréchantillonnage canvas pour des icônes nettes sur tous les écrans
const BADGE_R = 10; // rayon logique de référence (px) des pastilles de véhicule
const STOP_REF_W = 5.5; // largeur de référence des barrettes d'arrêt (à zoom 16)
const MAX_STOP_COUNT = 6;

const MAJOR_STOPS = new Set([
  'Comédie',
  'Gare Saint-Roch',
  'Corum',
  'Mosson',
  'Odysseum',
  "Place de l'Europe",
  'Saint-Éloi',
  'Gare Sud de France',
]);

const VEHICLE_LAYERS = ['vehicle-selected', 'vehicles-tram', 'vehicles-bus'];
const STOP_LAYERS = ['tram-stops', 'bus-stops'];

const BUS_LINE_WIDTH = ['interpolate', ['linear'], ['zoom'], 11, 2.2, 16, 4.5];
const BUS_NETWORK_WIDTH = ['interpolate', ['linear'], ['zoom'], 11, 1.2, 16, 2.6];

export const stripeWidth = (zoom) => Math.max(3, Math.min(5.5, 3 + ((zoom - 11) / 5) * 2.5));

const fadeDuration = () =>
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : FADE_MS);

// État par instance de carte (permet plusieurs cartes ou réinitialisations propres).
const states = new WeakMap();

const EMPTY_FC = { type: 'FeatureCollection', features: [] };

// ---------- Couleurs et canvas ----------

function hexToRgb(hex) {
  const c = hex.replace('#', '');
  return [
    parseInt(c.slice(0, 2), 16),
    parseInt(c.slice(2, 4), 16),
    parseInt(c.slice(4, 6), 16),
  ];
}

function mixHex(a, b, t) {
  const u = hexToRgb(a);
  const v = hexToRgb(b);
  return `#${u.map((x, i) => Math.round(x + (v[i] - x) * t).toString(16).padStart(2, '0')).join('')}`;
}

// Ces images sont aussitôt relues : les dessiner hors de la carte graphique évite d'attendre à chacune.
const READ_BACK = { willReadFrequently: true };

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function putImage(map, id, imageData, pixelRatio = RATIO) {
  if (map.hasImage(id)) map.updateImage(id, imageData);
  else map.addImage(id, imageData, { pixelRatio });
}

/** Pastille circulaire avec numéro droit centré (normale ou rame noire cerclée). */
function badgeImage(label, color, textColor, black = false) {
  const logical = 28;
  const size = logical * RATIO;
  const c = makeCanvas(size, size);
  const g = c.getContext('2d', READ_BACK);
  const cx = size / 2;
  const cy = size / 2;
  const r = BADGE_R * RATIO;

  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = color;
  g.fill();

  if (black) {
    g.beginPath();
    g.arc(cx, cy, r - 2.6 * RATIO, 0, Math.PI * 2);
    g.fillStyle = '#141920';
    g.fill();
  }

  const text = String(label ?? '');
  const basePx = (black ? 1.15 : 1.3) * r;
  const family = 'Archivo, "Noto Sans", system-ui, sans-serif';
  let fontPx = text.length <= 1 ? basePx : text.length === 2 ? basePx * 0.84 : basePx * 0.68;
  g.font = `780 ${fontPx}px ${family}`;
  const maxWidth = (black ? 1.28 : 1.62) * r;
  const measured = g.measureText(text).width;
  if (measured > maxWidth && measured > 0) {
    fontPx *= maxWidth / measured;
    g.font = `780 ${fontPx}px ${family}`;
  }

  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = black ? '#ffffff' : textColor;
  g.fillText(text, cx, cy + fontPx * 0.055);
  return g.getImageData(0, 0, size, size);
}

/** Pointe de goutte orientée au nord (cap 0°), évidée au centre pour ne pas doubler l'opacité. */
function noseImage(color) {
  const logical = 40;
  const size = logical * RATIO;
  const c = makeCanvas(size, size);
  const g = c.getContext('2d', READ_BACK);
  const cx = size / 2;
  const cy = size / 2;
  const r = BADGE_R * RATIO;
  const tip = r * 1.5;
  const o = Math.acos(r / tip) * 0.82;
  const north = -Math.PI / 2;

  g.beginPath();
  g.arc(cx, cy, r, north + o, north - o);
  g.lineTo(cx, cy - tip);
  g.closePath();
  g.fillStyle = color;
  g.fill();

  // Évide l'intérieur en laissant un léger recouvrement (0,4 px logique) sous la pastille.
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.arc(cx, cy, r - 0.4 * RATIO, 0, Math.PI * 2);
  g.fill();
  return g.getImageData(0, 0, size, size);
}

/** Point ou barrette horizontale d'arrêt de tram (perpendiculaire à l'axe pour cap 0°). */
function stopPillImage(count, themeName) {
  const P = PALETTES[themeName];
  const n = Math.max(1, Math.min(MAX_STOP_COUNT, count));
  const halfSpan = ((n - 1) * STOP_REF_W) / 2;
  const innerR = (n > 1 ? STOP_REF_W * 0.5 + 1.1 : STOP_REF_W * 0.5 + 0.55) * 0.85;
  const outerR = innerR + 1.6;
  const logicalW = Math.ceil((halfSpan + outerR + 3) * 2);
  const logicalH = Math.ceil((outerR + 3) * 2);
  const c = makeCanvas(logicalW * RATIO, logicalH * RATIO);
  const g = c.getContext('2d', READ_BACK);
  const cx = (logicalW * RATIO) / 2;
  const cy = (logicalH * RATIO) / 2;
  const h = halfSpan * RATIO;

  g.lineCap = 'round';
  for (const [color, rad] of [[P.stopStroke, outerR], [P.stopFill, innerR]]) {
    g.strokeStyle = color;
    g.lineWidth = rad * 2 * RATIO;
    g.beginPath();
    g.moveTo(cx - h, cy);
    g.lineTo(cx + h + 0.01, cy);
    g.stroke();
  }
  return g.getImageData(0, 0, c.width, c.height);
}

function registerStopImages(map, themeName) {
  for (let count = 1; count <= MAX_STOP_COUNT; count++) {
    putImage(map, `stop-${count}`, stopPillImage(count, themeName));
  }
}

function registerLineImages(map, line, themeName, registered) {
  const { color, textColor } = lineColors(line, themeName);
  const label = line.name ?? line.id;
  if (line.mode === 'tram') {
    putImage(map, `tram-${line.id}`, badgeImage(label, color, textColor, false));
    putImage(map, `tram-black-${line.id}`, badgeImage(label, color, '#ffffff', true));
    putImage(map, `tram-nose-${line.id}`, noseImage(color));
  } else {
    putImage(map, `bus-${line.id}`, badgeImage(label, color, textColor, false));
    putImage(map, `bus-nose-${line.id}`, noseImage(color));
  }
  registered.add(line.id);
}

function registerAllImages(map, lines, themeName, registered) {
  registerStopImages(map, themeName);
  for (const line of lines.values()) {
    registerLineImages(map, line, themeName, registered);
  }
}

// ---------- Expressions MapLibre ----------

function lineColorMatch(lines, themeName, mixLand = 0) {
  const P = PALETTES[themeName];
  const expr = ['match', ['get', 'line']];
  let count = 0;
  for (const line of lines.values()) {
    const { color } = lineColors(line, themeName);
    expr.push(line.id, mixLand > 0 ? mixHex(P.land, color, mixLand) : color);
    count++;
  }
  expr.push(P.bus);
  return count > 0 ? expr : P.bus;
}

function glowColorMatch(lines, themeName) {
  const expr = ['match', ['get', 'line']];
  let count = 0;
  for (const line of lines.values()) {
    const { color } = lineColors(line, themeName);
    expr.push(line.id, color);
    count++;
  }
  expr.push(['coalesce', ['get', 'color'], PALETTES[themeName].bus]);
  return count > 0 ? expr : ['coalesce', ['get', 'color'], PALETTES[themeName].bus];
}

function glowOpacityExpr(themeName) {
  const dark = themeName === 'night';
  return ['*', ['get', 'opacity'], ['+', dark ? 0.24 : 0.22, ['*', dark ? 0.56 : 0.48, ['get', 'e']]]];
}

const TRAM_OFFSET_EXPR = [
  'interpolate', ['linear'], ['zoom'],
  11, ['*', ['get', 'slot'], 3],
  16, ['*', ['get', 'slot'], 5.5],
];

const TRAM_WIDTH_EXPR = ['interpolate', ['linear'], ['zoom'], 11, 2.3, 16, 4.8];
const STOP_SIZE_EXPR = ['interpolate', ['linear'], ['zoom'], 11, 3 / STOP_REF_W, 16, 1];
const TRAM_SIZE_EXPR = ['interpolate', ['linear'], ['zoom'], 11, 0.9, 16, 1.3];
const BUS_SIZE_EXPR = ['interpolate', ['linear'], ['zoom'], 11, 0.66, 16, 0.98];
const SELECTED_SIZE_EXPR = [
  'interpolate', ['linear'], ['zoom'],
  11, ['case', ['==', ['get', 'mode'], 'tram'], 1.02, 0.78],
  16, ['case', ['==', ['get', 'mode'], 'tram'], 1.46, 1.12],
];
const SELECTED_RING_EXPR = [
  'interpolate', ['linear'], ['zoom'],
  11, ['case', ['==', ['get', 'mode'], 'tram'], 19, 14.5],
  16, ['case', ['==', ['get', 'mode'], 'tram'], 26, 20],
];
const GLOW_RADIUS_EXPR = [
  'interpolate', ['linear'], ['zoom'],
  11, ['*', 8.6, ['+', 1.4, ['*', 3.4, ['get', 'e']]]],
  16, ['*', 12.6, ['+', 1.4, ['*', 3.4, ['get', 'e']]]],
];

// ---------- Construction des sources ----------

const TRACED_MAX_STEP_M = 300; // écart moyen entre deux points ; un vrai tracé en a un tous les 40 m au plus

/** Faux si la ligne n'est connue que d'arrêt en arrêt : ses traits droits couperaient à travers la ville. */
export function isTraced(paths) {
  let length = 0;
  let steps = 0;
  for (const path of paths) {
    for (let i = 1; i < path.length; i += 1) {
      const [lon, lat] = path[i];
      const [fromLon, fromLat] = path[i - 1];
      length += Math.hypot((lon - fromLon) * Math.cos((lat * Math.PI) / 180), lat - fromLat) * 111_195;
      steps += 1;
    }
  }
  return steps > 0 && length / steps < TRACED_MAX_STEP_M;
}

function buildSources(lines, stops, corridors) {
  const busLineFeatures = [];
  for (const line of lines.values()) {
    if (line.mode !== 'bus') continue;
    busLineFeatures.push({
      type: 'Feature',
      geometry: { type: 'MultiLineString', coordinates: line.paths },
      properties: { line: line.id, traced: isTraced(line.paths) },
    });
  }

  const tramLineFeatures = corridors?.features ?? [];
  const marks = corridors?.marks ? corridors.marks([...stops.values()]) : [];

  const markByStop = new Map();
  const tramStopFeatures = marks.map((m) => {
    if (!markByStop.has(m.id)) markByStop.set(m.id, [m.lon, m.lat]);
    const count = Math.max(1, Math.min(MAX_STOP_COUNT, m.count ?? 1));
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [m.lon, m.lat] },
      properties: {
        id: m.id,
        name: m.name,
        lines: m.lines,
        count,
        bearing: m.bearing ?? 0,
        icon: `stop-${count}`,
      },
    };
  });

  const busStopFeatures = [];
  const stopNameFeatures = [];
  const stopCoords = new Map();

  for (const stop of stops.values()) {
    const hasTram = stop.lines.some((id) => lines.get(id)?.mode === 'tram');
    const hasBus = stop.lines.some((id) => lines.get(id)?.mode === 'bus');
    const coords = markByStop.get(stop.id) ?? [stop.lon, stop.lat];
    stopCoords.set(stop.id, coords);

    if (hasBus) {
      busStopFeatures.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [stop.lon, stop.lat] },
        properties: {
          id: stop.id,
          name: stop.name,
          lines: stop.lines,
          hasTram,
          hasBus,
        },
      });
    }

    stopNameFeatures.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: coords },
      properties: {
        id: stop.id,
        name: stop.name,
        lines: stop.lines,
        hasTram,
        hasBus,
        major: hasTram && MAJOR_STOPS.has(stop.name),
      },
    });
  }

  return {
    busLines: { type: 'FeatureCollection', features: busLineFeatures },
    tramLines: { type: 'FeatureCollection', features: tramLineFeatures },
    tramStops: { type: 'FeatureCollection', features: tramStopFeatures },
    busStops: { type: 'FeatureCollection', features: busStopFeatures },
    stopNames: { type: 'FeatureCollection', features: stopNameFeatures },
    stopCoords,
  };
}

// ---------- API publique ----------

export function addLayers(map, { lines, stops, corridors, theme: themeName = 'night' }) {
  const P = PALETTES[themeName];
  const registered = new Set();
  const sources = buildSources(lines, stops, corridors);
  const state = {
    theme: themeName,
    lines,
    registered,
    stopCoords: sources.stopCoords,
    filter: { line: null, modes: new Set(['tram']) },
  };
  states.set(map, state);

  registerAllImages(map, lines, themeName, registered);
  // Recharge les pastilles dès que la police Archivo est prête.
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    document.fonts.ready.then(() => {
      if (states.get(map) !== state || !map.getSource('vehicles')) return;
      registerAllImages(map, state.lines, state.theme, state.registered);
    });
  }

  map.addSource('bus-lines', { type: 'geojson', data: sources.busLines });
  map.addSource('tram-lines', { type: 'geojson', data: sources.tramLines });
  map.addSource('tram-stops', { type: 'geojson', data: sources.tramStops });
  map.addSource('bus-stops', { type: 'geojson', data: sources.busStops });
  map.addSource('stop-names', { type: 'geojson', data: sources.stopNames });
  map.addSource('stop-selected', { type: 'geojson', data: EMPTY_FC });
  map.addSource('vehicles', { type: 'geojson', data: EMPTY_FC });

  const tramTrackMix = themeName === 'night' ? 0.72 : 0.78;
  const zero = { duration: 0, delay: 0 };

  // 1. Lignes de bus : toutes, en filigrane, quand les bus sont affichés ; en plein quand une seule est choisie.
  map.addLayer({
    id: 'bus-lines',
    type: 'line',
    source: 'bus-lines',
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': lineColorMatch(lines, themeName, 0.8),
      'line-width': BUS_LINE_WIDTH,
      'line-opacity': 0.88,
    },
  });

  // 2. Lignes de tram en corridors côte à côte (+ couche dédiée au tracé de la ligne choisie).
  map.addLayer({
    id: 'tram-lines',
    type: 'line',
    source: 'tram-lines',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': lineColorMatch(lines, themeName, tramTrackMix),
      'line-width': TRAM_WIDTH_EXPR,
      'line-offset': TRAM_OFFSET_EXPR,
      'line-opacity': 1,
    },
  });
  map.addLayer({
    id: 'tram-lines-selected',
    type: 'line',
    source: 'tram-lines',
    layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': lineColorMatch(lines, themeName, themeName === 'night' ? 0.86 : 0.88),
      'line-width': TRAM_WIDTH_EXPR,
      'line-offset': TRAM_OFFSET_EXPR,
      'line-opacity': 1,
    },
  });

  // 3. Lueurs « Brume » (trams avec indice d'affluence).
  map.addLayer({
    id: 'vehicle-glow',
    type: 'circle',
    source: 'vehicles',
    filter: ['get', 'hasGlow'],
    paint: {
      'circle-color': glowColorMatch(lines, themeName),
      'circle-radius': GLOW_RADIUS_EXPR,
      'circle-blur': 1,
      'circle-opacity': glowOpacityExpr(themeName),
      'circle-pitch-alignment': 'viewport',
      'circle-radius-transition': zero,
      'circle-opacity-transition': zero,
    },
  });

  // 4. Arrêts (bus, trams, puis cercle de sélection d'arrêt).
  map.addLayer({
    id: 'bus-stops',
    type: 'circle',
    source: 'bus-stops',
    layout: { visibility: 'none' },
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, 2.6, 16, 4.4],
      'circle-color': P.bus,
      'circle-stroke-color': P.land,
      'circle-stroke-width': 1.2,
    },
  });
  map.addLayer({
    id: 'tram-stops',
    type: 'symbol',
    source: 'tram-stops',
    minzoom: 11.2,
    layout: {
      'icon-image': ['get', 'icon'],
      'icon-size': STOP_SIZE_EXPR,
      'icon-rotate': ['get', 'bearing'],
      'icon-rotation-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
  });
  map.addLayer({
    id: 'stop-selected',
    type: 'circle',
    source: 'stop-selected',
    paint: {
      'circle-radius': 13,
      'circle-color': 'rgba(0,0,0,0)',
      'circle-stroke-color': P.ring,
      'circle-stroke-width': 2.4,
    },
  });

  // 5. Noms d'arrêts : bus à 15, trams à 13,8, grands arrêts dès 12,5 (au-dessus pour gagner les collisions).
  map.addLayer({
    id: 'stop-names-bus',
    type: 'symbol',
    source: 'stop-names',
    minzoom: 15,
    filter: ['!', ['get', 'hasTram']],
    layout: {
      visibility: 'none',
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11.5,
      'text-anchor': 'left',
      'text-offset': [0.8, 0],
      'text-padding': 4,
      'text-optional': true,
    },
    paint: {
      'text-color': P.bus,
      'text-halo-color': P.land,
      'text-halo-width': 1.8,
      'text-halo-blur': 0.5,
    },
  });
  map.addLayer({
    id: 'stop-names-tram',
    type: 'symbol',
    source: 'stop-names',
    minzoom: 13.8,
    filter: ['all', ['get', 'hasTram'], ['!', ['get', 'major']]],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 13,
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
      'text-radial-offset': 1.15,
      'text-padding': 6,
      'text-optional': true,
    },
    paint: {
      'text-color': P.label,
      'text-halo-color': P.land,
      'text-halo-width': 2,
      'text-halo-blur': 0.5,
    },
  });
  map.addLayer({
    id: 'stop-names-major',
    type: 'symbol',
    source: 'stop-names',
    minzoom: 12.5,
    filter: ['get', 'major'],
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 14,
      'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
      'text-radial-offset': 1.25,
      'text-padding': 8,
      'text-optional': true,
    },
    paint: {
      'text-color': P.label,
      'text-halo-color': P.land,
      'text-halo-width': 2.2,
      'text-halo-blur': 0.5,
    },
  });

  // 6. Bus (pointe directionnelle puis pastille+numéro dans une seule image pour ne rien mélanger).
  map.addLayer({
    id: 'vehicles-bus-nose',
    type: 'symbol',
    source: 'vehicles',
    filter: ['all', ['==', ['get', 'mode'], 'bus'], ['get', 'hasBearing'], ['!', ['get', 'selected']]],
    layout: {
      'icon-image': ['get', 'nose'],
      'icon-size': BUS_SIZE_EXPR,
      'icon-rotate': ['get', 'bearing'],
      'icon-rotation-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'symbol-z-order': 'source',
      'symbol-sort-key': ['get', 'sortKey'],
    },
    paint: { 'icon-opacity': ['get', 'opacity'], 'icon-opacity-transition': zero },
  });
  map.addLayer({
    id: 'vehicles-bus',
    type: 'symbol',
    source: 'vehicles',
    filter: ['all', ['==', ['get', 'mode'], 'bus'], ['!', ['get', 'selected']]],
    layout: {
      'icon-image': ['get', 'badge'],
      'icon-size': BUS_SIZE_EXPR,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'symbol-z-order': 'source',
      'symbol-sort-key': ['get', 'sortKey'],
    },
    paint: { 'icon-opacity': ['get', 'opacity'], 'icon-opacity-transition': zero },
  });

  // 7. Trams (pointe puis pastille+numéro triés par symbol-sort-key ; le véhicule choisi au-dessus de tous).
  map.addLayer({
    id: 'vehicles-tram-nose',
    type: 'symbol',
    source: 'vehicles',
    filter: ['all', ['==', ['get', 'mode'], 'tram'], ['get', 'hasBearing'], ['!', ['get', 'selected']]],
    layout: {
      'icon-image': ['get', 'nose'],
      'icon-size': TRAM_SIZE_EXPR,
      'icon-rotate': ['get', 'bearing'],
      'icon-rotation-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'symbol-z-order': 'source',
      'symbol-sort-key': ['get', 'sortKey'],
    },
    paint: { 'icon-opacity': ['get', 'opacity'], 'icon-opacity-transition': zero },
  });
  map.addLayer({
    id: 'vehicles-tram',
    type: 'symbol',
    source: 'vehicles',
    filter: ['all', ['==', ['get', 'mode'], 'tram'], ['!', ['get', 'selected']]],
    layout: {
      'icon-image': ['get', 'badge'],
      'icon-size': TRAM_SIZE_EXPR,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'symbol-z-order': 'source',
      'symbol-sort-key': ['get', 'sortKey'],
    },
    paint: { 'icon-opacity': ['get', 'opacity'], 'icon-opacity-transition': zero },
  });

  // Véhicule choisi : toujours au-dessus des autres, entouré du cercle de sélection.
  map.addLayer({
    id: 'vehicle-selected-ring',
    type: 'circle',
    source: 'vehicles',
    filter: ['get', 'selected'],
    paint: {
      'circle-radius': SELECTED_RING_EXPR,
      'circle-color': 'rgba(0,0,0,0)',
      'circle-stroke-color': P.ring,
      'circle-stroke-width': 2.2,
      'circle-pitch-alignment': 'viewport',
      'circle-radius-transition': zero,
    },
  });
  map.addLayer({
    id: 'vehicle-selected-nose',
    type: 'symbol',
    source: 'vehicles',
    filter: ['all', ['get', 'selected'], ['get', 'hasBearing']],
    layout: {
      'icon-image': ['get', 'nose'],
      'icon-size': SELECTED_SIZE_EXPR,
      'icon-rotate': ['get', 'bearing'],
      'icon-rotation-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-opacity': ['get', 'opacity'], 'icon-opacity-transition': zero },
  });
  map.addLayer({
    id: 'vehicle-selected',
    type: 'symbol',
    source: 'vehicles',
    filter: ['get', 'selected'],
    layout: {
      'icon-image': ['get', 'badge'],
      'icon-size': SELECTED_SIZE_EXPR,
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: { 'icon-opacity': ['get', 'opacity'], 'icon-opacity-transition': zero },
  });
}

function setPaintWithFade(map, layerId, prop, value, transition) {
  if (!map.getLayer(layerId)) return;
  map.setPaintProperty(layerId, `${prop}-transition`, transition);
  map.setPaintProperty(layerId, prop, value);
}

export function paintLayers(map, themeName, lines) {
  const state = states.get(map);
  if (state) {
    state.theme = themeName;
    if (lines) state.lines = lines;
  }
  const activeLines = lines ?? state?.lines ?? new Map();
  const P = PALETTES[themeName];
  const transition = { duration: fadeDuration(), delay: 0 };

  registerAllImages(map, activeLines, themeName, state?.registered ?? new Set());

  const tramTrackMix = themeName === 'night' ? 0.72 : 0.78;
  setPaintWithFade(map, 'bus-lines', 'line-color', lineColorMatch(activeLines, themeName, 0.8), transition);
  setPaintWithFade(map, 'tram-lines', 'line-color', lineColorMatch(activeLines, themeName, tramTrackMix), transition);
  setPaintWithFade(
    map, 'tram-lines-selected', 'line-color',
    lineColorMatch(activeLines, themeName, themeName === 'night' ? 0.86 : 0.88),
    transition,
  );

  setPaintWithFade(map, 'vehicle-glow', 'circle-color', glowColorMatch(activeLines, themeName), transition);
  if (map.getLayer('vehicle-glow')) {
    map.setPaintProperty('vehicle-glow', 'circle-opacity', glowOpacityExpr(themeName));
  }

  const busLineSelected = Boolean(state?.filter.line && activeLines.get(state.filter.line)?.mode === 'bus');
  setPaintWithFade(map, 'bus-stops', 'circle-color', busLineSelected ? P.stopFill : P.bus, transition);
  setPaintWithFade(map, 'bus-stops', 'circle-stroke-color', busLineSelected ? P.stopStroke : P.land, transition);
  setPaintWithFade(map, 'stop-selected', 'circle-stroke-color', P.ring, transition);
  setPaintWithFade(map, 'vehicle-selected-ring', 'circle-stroke-color', P.ring, transition);

  setPaintWithFade(map, 'stop-names-bus', 'text-color', P.bus, transition);
  setPaintWithFade(map, 'stop-names-bus', 'text-halo-color', P.land, transition);
  for (const id of ['stop-names-tram', 'stop-names-major']) {
    setPaintWithFade(map, id, 'text-color', P.label, transition);
    setPaintWithFade(map, id, 'text-halo-color', P.land, transition);
  }
}

function setVisibility(map, layerId, visible) {
  if (!map.getLayer(layerId)) return;
  map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
}

export function filterLayers(map, { line = null, modes = new Set(['tram']), lines }) {
  const state = states.get(map);
  const activeLines = lines ?? state?.lines ?? new Map();
  if (state) state.filter = { line, modes };

  const transition = { duration: fadeDuration(), delay: 0 };

  if (line) {
    const isTram = activeLines.get(line)?.mode === 'tram';
    setVisibility(map, 'bus-lines', !isTram);
    if (!isTram) {
      map.setFilter('bus-lines', ['==', ['get', 'line'], line]);
      map.setPaintProperty('bus-lines', 'line-width', BUS_LINE_WIDTH);
      setPaintWithFade(map, 'bus-lines', 'line-opacity', 0.88, transition);
    }

    // Les autres lignes de tram restent visibles mais très estompées.
    setVisibility(map, 'tram-lines', true);
    setPaintWithFade(
      map, 'tram-lines', 'line-opacity',
      isTram ? ['case', ['==', ['get', 'line'], line], 1, 0.16] : 0.16,
      transition,
    );
    setVisibility(map, 'tram-lines-selected', isTram);
    if (isTram) map.setFilter('tram-lines-selected', ['==', ['get', 'line'], line]);

    setVisibility(map, 'tram-stops', isTram);
    if (isTram) map.setFilter('tram-stops', ['in', line, ['get', 'lines']]);

    setVisibility(map, 'bus-stops', !isTram);
    if (!isTram) {
      const P = PALETTES[state?.theme ?? 'night'];
      map.setFilter('bus-stops', ['in', line, ['get', 'lines']]);
      setPaintWithFade(map, 'bus-stops', 'circle-color', P.stopFill, transition);
      setPaintWithFade(map, 'bus-stops', 'circle-stroke-color', P.stopStroke, transition);
      map.setPaintProperty('bus-stops', 'circle-stroke-width', 1.5);
    }

    setVisibility(map, 'stop-names-major', isTram);
    if (isTram) map.setFilter('stop-names-major', ['all', ['get', 'major'], ['in', line, ['get', 'lines']]]);
    setVisibility(map, 'stop-names-tram', isTram);
    if (isTram) {
      map.setFilter('stop-names-tram', ['all', ['get', 'hasTram'], ['!', ['get', 'major']], ['in', line, ['get', 'lines']]]);
    }
    setVisibility(map, 'stop-names-bus', !isTram);
    if (!isTram) map.setFilter('stop-names-bus', ['in', line, ['get', 'lines']]);

    // Filtre aussi les couches de véhicules pour rester cohérent même avant le prochain drawVehicles.
    setVisibility(map, 'vehicle-glow', isTram);
    map.setFilter('vehicle-glow', ['all', ['get', 'hasGlow'], ['==', ['get', 'line'], line]]);
    setVisibility(map, 'vehicles-tram-nose', isTram);
    setVisibility(map, 'vehicles-tram', isTram);
    map.setFilter('vehicles-tram-nose', ['all', ['==', ['get', 'mode'], 'tram'], ['get', 'hasBearing'], ['!', ['get', 'selected']], ['==', ['get', 'line'], line]]);
    map.setFilter('vehicles-tram', ['all', ['==', ['get', 'mode'], 'tram'], ['!', ['get', 'selected']], ['==', ['get', 'line'], line]]);
    setVisibility(map, 'vehicles-bus-nose', !isTram);
    setVisibility(map, 'vehicles-bus', !isTram);
    map.setFilter('vehicles-bus-nose', ['all', ['==', ['get', 'mode'], 'bus'], ['get', 'hasBearing'], ['!', ['get', 'selected']], ['==', ['get', 'line'], line]]);
    map.setFilter('vehicles-bus', ['all', ['==', ['get', 'mode'], 'bus'], ['!', ['get', 'selected']], ['==', ['get', 'line'], line]]);
    map.setFilter('vehicle-selected-ring', ['all', ['get', 'selected'], ['==', ['get', 'line'], line]]);
    map.setFilter('vehicle-selected-nose', ['all', ['get', 'selected'], ['get', 'hasBearing'], ['==', ['get', 'line'], line]]);
    map.setFilter('vehicle-selected', ['all', ['get', 'selected'], ['==', ['get', 'line'], line]]);
    return;
  }

  const showTram = modes.has('tram');
  const showBus = modes.has('bus');

  setVisibility(map, 'bus-lines', showBus);
  if (showBus) {
    map.setFilter('bus-lines', ['get', 'traced']);
    map.setPaintProperty('bus-lines', 'line-width', BUS_NETWORK_WIDTH);
    setPaintWithFade(map, 'bus-lines', 'line-opacity', 0.5, transition);
  }
  setVisibility(map, 'tram-lines', showTram);
  setPaintWithFade(map, 'tram-lines', 'line-opacity', 1, transition);
  setVisibility(map, 'tram-lines-selected', false);

  setVisibility(map, 'tram-stops', showTram);
  map.setFilter('tram-stops', null);

  setVisibility(map, 'bus-stops', showBus);
  if (showBus) {
    const P = PALETTES[state?.theme ?? 'night'];
    map.setFilter('bus-stops', ['step', ['zoom'], false, 14, showTram ? ['!', ['get', 'hasTram']] : true]);
    setPaintWithFade(map, 'bus-stops', 'circle-color', P.bus, transition);
    setPaintWithFade(map, 'bus-stops', 'circle-stroke-color', P.land, transition);
    map.setPaintProperty('bus-stops', 'circle-stroke-width', 1.2);
  }

  setVisibility(map, 'stop-names-major', showTram);
  map.setFilter('stop-names-major', ['get', 'major']);
  setVisibility(map, 'stop-names-tram', showTram);
  map.setFilter('stop-names-tram', ['all', ['get', 'hasTram'], ['!', ['get', 'major']]]);
  setVisibility(map, 'stop-names-bus', showBus);
  if (showBus) map.setFilter('stop-names-bus', showTram ? ['!', ['get', 'hasTram']] : ['get', 'hasBus']);

  setVisibility(map, 'vehicle-glow', showTram);
  map.setFilter('vehicle-glow', ['get', 'hasGlow']);
  setVisibility(map, 'vehicles-tram-nose', showTram);
  setVisibility(map, 'vehicles-tram', showTram);
  map.setFilter('vehicles-tram-nose', ['all', ['==', ['get', 'mode'], 'tram'], ['get', 'hasBearing'], ['!', ['get', 'selected']]]);
  map.setFilter('vehicles-tram', ['all', ['==', ['get', 'mode'], 'tram'], ['!', ['get', 'selected']]]);
  setVisibility(map, 'vehicles-bus-nose', showBus);
  setVisibility(map, 'vehicles-bus', showBus);
  map.setFilter('vehicles-bus-nose', ['all', ['==', ['get', 'mode'], 'bus'], ['get', 'hasBearing'], ['!', ['get', 'selected']]]);
  map.setFilter('vehicles-bus', ['all', ['==', ['get', 'mode'], 'bus'], ['!', ['get', 'selected']]]);

  const modeFilter = showTram && showBus
    ? true
    : showTram
      ? ['==', ['get', 'mode'], 'tram']
      : showBus
        ? ['==', ['get', 'mode'], 'bus']
        : false;
  map.setFilter('vehicle-selected-ring', ['all', ['get', 'selected'], modeFilter]);
  map.setFilter('vehicle-selected-nose', ['all', ['get', 'selected'], ['get', 'hasBearing'], modeFilter]);
  map.setFilter('vehicle-selected', ['all', ['get', 'selected'], modeFilter]);
}

export function drawVehicles(map, items) {
  const source = map.getSource('vehicles');
  if (!source) return;
  const state = states.get(map);
  const features = new Array(items.length);

  for (let i = 0; i < items.length; i++) {
    const v = items[i];
    if (state && !state.registered.has(v.line)) {
      registerLineImages(
        map,
        { id: v.line, name: v.name, mode: v.mode, color: v.color, textColor: v.textColor },
        state.theme,
        state.registered,
      );
    }
    const hasLoad = v.load != null;
    let e = 0;
    if (hasLoad) {
      // Croissance régulière : une affluence moyenne doit déjà dépasser nettement de la pastille.
      e = Math.max(0, Math.min(1, (v.load - 8) / 77));
    }
    const isTram = v.mode === 'tram';
    const badge = isTram
      ? `${v.black ? 'tram-black' : 'tram'}-${v.line}`
      : `bus-${v.line}`;
    features[i] = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [v.lon, v.lat] },
      properties: {
        id: v.id,
        line: v.line,
        mode: v.mode,
        name: v.name,
        color: v.color,
        textColor: v.textColor,
        black: Boolean(v.black),
        opacity: v.opacity ?? 1,
        selected: Boolean(v.selected),
        hasBearing: v.bearing != null,
        bearing: v.bearing ?? 0,
        hasGlow: isTram && hasLoad,
        e,
        badge,
        nose: `${isTram ? 'tram' : 'bus'}-nose-${v.line}`,
        sortKey: v.selected ? 10000 : i,
      },
    };
  }
  source.setData({ type: 'FeatureCollection', features });
}

export function hit(map, point, around = 0) {
  const layers = [...VEHICLE_LAYERS, ...STOP_LAYERS].filter((id) => map.getLayer(id));
  if (!layers.length) return null;
  const x = Array.isArray(point) ? point[0] : point.x;
  const y = Array.isArray(point) ? point[1] : point.y;
  const target = around > 0 ? [[x - around, y - around], [x + around, y + around]] : [x, y];
  const hits = map.queryRenderedFeatures(target, { layers });
  if (!hits.length) return null;

  for (const layerId of VEHICLE_LAYERS) {
    const found = hits.find((f) => f.layer.id === layerId);
    if (found) return { type: 'vehicle', id: found.properties.id };
  }
  for (const layerId of STOP_LAYERS) {
    const found = hits.find((f) => f.layer.id === layerId);
    if (found) return { type: 'stop', id: found.properties.id };
  }
  return null;
}

/** Entoure un arrêt ; plusieurs points s'il est réparti en plusieurs endroits. */
export function selectStop(map, ids) {
  const source = map.getSource('stop-selected');
  if (!source) return;
  const known = states.get(map)?.stopCoords;
  source.setData({
    type: 'FeatureCollection',
    features: ids.filter((id) => known?.has(id)).map((id) => (
      { type: 'Feature', geometry: { type: 'Point', coordinates: known.get(id) }, properties: { id } })),
  });
}
