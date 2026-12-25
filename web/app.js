import * as maplibregl from './vendor/maplibre/maplibre-gl.mjs';
import { tramDrawing } from './drawings.js';
import { follow } from './motion.js';

const REFRESH_MS = 10_000;
const MOVE_MS = 1_500;
const LOST_S = 90; // au-delà, le serveur n'extrapole plus : le véhicule est figé et estompé
const MONTPELLIER = [3.8767, 43.6109];

const $ = (id) => document.getElementById(id);
const dark = matchMedia('(prefers-color-scheme: dark)').matches;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  lines: new Map(),
  stops: new Map(),
  vehicles: new Map(),
  modes: new Set(['tram', 'bus']),
  line: null, // ligne filtrée
  selection: null, // { type: 'vehicle' | 'stop' | 'alerts', id }
  alerts: [],
  events: [], // concerts et matchs du jour
  conditions: {}, // jour particulier et météo, en toutes lettres
  open: new Set(), // explications dépliées dans la fiche
  hover: null, // véhicule ou arrêt survolé, comme `selection`
};

// ---------- Utilitaires ----------

async function api(path) {
  const response = await fetch(`/api/${path}`);
  if (!response.ok) throw Object.assign(new Error(path), { status: response.status });
  return response.json();
}

/** Crée un élément ; les textes passent par des nœuds texte, jamais par du HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c));
  return node;
}

function badge(line, tag = 'span') {
  const node = el(tag, { className: 'badge' }, line.name);
  node.style.background = line.color;
  node.style.color = line.textColor;
  return node;
}

const clock = (seconds) =>
  new Date(seconds * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

function waiting(seconds) {
  const minutes = Math.floor((seconds * 1000 - Date.now()) / 60_000);
  if (minutes < 1) return 'proche';
  return minutes < 60 ? `${minutes} min` : clock(seconds);
}

function delayText(delay) {
  if (delay == null) return null;
  const minutes = Math.round(delay / 60);
  if (minutes >= 2) return el('small', { className: 'late' }, `${minutes} min de retard`);
  if (minutes <= -2) return el('small', { className: 'late' }, `${-minutes} min d’avance`);
  return el('small', { className: 'good' }, 'à l’heure');
}

const CROWDING = { low: ['faible', 1], medium: ['moyenne', 2], high: ['forte', 3] };

/** Jauge à trois barres ; le niveau est aussi écrit, pour ne pas dépendre de la couleur. */
function crowdingGauge(level, detail) {
  if (!level) return null;
  const [text, count] = CROWDING[level];
  const bars = [1, 2, 3].map((i) => el('i', { className: i <= count ? 'on' : '' }));
  return el('span', { className: `crowding ${level}` }, ...bars, detail ? `${text} · ${detail}` : text);
}

// ---------- Explication de l'affluence ----------

/** [libellé, points écrits] pour chaque cause ; leur somme est l'indice d'affluence. */
function causes(why, lineId) {
  const events = state.events.filter((e) => e.lines.includes(lineId)).map((e) => e.title);
  const names = {
    work: 'Travail',
    study: 'Études',
    shopping: 'Achats',
    other: 'Loisirs et autres',
    day: state.conditions.day ?? 'Jour particulier',
    trains: 'Horaires des trains',
    weather: state.conditions.weather ?? 'Météo',
    events: events.length ? events.join(', ') : 'Événement',
  };
  // Les motifs de trajet tiennent compte de la date ; les autres causes s'y ajoutent.
  const season = state.conditions.season ?? {};
  return Object.entries(why.causes).map(([key, count]) => {
    if (!(key in season)) return [names[key], signed(count)];
    const notable = Math.abs(season[key]) >= SEASON_SHOWN;
    return [names[key] + (notable ? ` (${signed(season[key])} % à cette date)` : ''), String(count)];
  });
}

const SEASON_SHOWN = 5; // en dessous, l'écart ne mérite pas d'être signalé

const meters = (length) => `${length.toLocaleString('fr-FR')} m`;
const signed = (count) => (count < 0 ? `−${-count}` : `+${count}`);

/** Ce que les nombres ne disent pas : où l'on est monté, qui attend depuis longtemps. */
function remarks(why) {
  return [
    why.stops?.length && `Montés surtout à ${why.stops.map((s) => `${s.name} (${s.percent} %)`).join(', ')}`,
    why.refused && `Dont ${signed(why.refused)} à cause d’une rame précédente pleine`,
    why.changing && `Dont ${signed(why.changing)} descendus d’un tram qui ne va pas plus loin`,
    why.last && `Dernier tram ${since(why.last)}`,
    why.next && upcoming(why.next),
  ].filter(Boolean);
}

/** Un quai se remplit d'un coup quand un tram qui ne va pas plus loin y dépose ses voyageurs. */
function upcoming({ time, index, changing }) {
  const minutes = Math.max(0, Math.round((time - serverTime()) / 60));
  const dropped = changing ? `, dont ${changing} descendus d’un tram qui ne va pas plus loin` : '';
  return `Indice prévu au prochain tram (${minutes} min) : ${index}${dropped}`;
}

function since(time) {
  const minutes = Math.floor((serverTime() - time) / 60);
  return minutes < 1 ? 'à l’instant' : `il y a ${minutes} min`;
}

function whyBlock(why, lineId) {
  const tram = why.length ? `rame de ${meters(why.length)} pleine` : 'rame pleine';
  const scale = `100 = ${why.stops ? tram : 'quai très chargé'}`;
  const rows = causes(why, lineId).map(([name, points]) =>
    el('div', {}, el('dt', {}, name), el('dd', {}, points)));
  return el('div', { className: 'why' },
    rows.length > 0 && el('dl', {}, ...rows),
    el('div', { className: 'total' }, 'Indice d’affluence', el('span', {}, why.traces ? '< 1' : String(why.index))),
    el('small', {}, scale),
    ...remarks(why).map((text) => el('small', {}, text)));
}

/** Ligne d'affluence de la fiche, qui se déplie ; reste ouverte d'une mise à jour à l'autre. */
function explained(key, why, lineId, ...summary) {
  const details = el('details', { className: 'explained', open: state.open.has(key) },
    el('summary', {}, ...summary), whyBlock(why, lineId));
  details.dataset.key = key;
  details.ontoggle = () => state.open[details.open ? 'add' : 'delete'](key);
  return details;
}

const normalize = (text) =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[-']/g, ' ').toLowerCase();

const points = (items) => ({
  type: 'FeatureCollection',
  features: items.map(({ lon, lat, ...properties }) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, lat] },
    properties,
  })),
});

// ---------- Carte ----------

function createMap() {
  try {
    return new maplibregl.Map({
      container: 'map',
      style: `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'positron'}`,
      center: MONTPELLIER,
      zoom: 12.5,
      attributionControl: false,
    });
  } catch (error) {
    $('status').textContent = 'Votre navigateur ne peut pas afficher la carte (WebGL2 requis).';
    throw error;
  }
}

const map = createMap();
map.addControl(
  new maplibregl.AttributionControl({
    compact: true,
    customAttribution: 'Données : TaM / Montpellier Méditerranée Métropole (ODbL)',
  }),
);
map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), 'top-right');
map.addControl(
  new maplibregl.GeolocateControl({
    positionOptions: { enableHighAccuracy: true },
    trackUserLocation: true,
  }),
  'top-right',
);
map.touchZoomRotate.disableRotation();

/** Flèche de direction, teintée à la couleur de la ligne (image SDF). */
function arrowImage() {
  const size = 64;
  const context = el('canvas', { width: size, height: size }).getContext('2d');
  context.beginPath();
  context.moveTo(size / 2, 2);
  context.lineTo(size / 2 + 13, 20);
  context.lineTo(size / 2 - 13, 20);
  context.fill();
  return context.getImageData(0, 0, size, size);
}

function addLayers() {
  const halo = dark ? '#1b1e24' : '#ffffff';
  const ink = dark ? '#eef0f4' : '#1b1e24';

  map.addImage('vehicle-arrow', arrowImage(), { sdf: true });
  map.addSource('lines', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: [...state.lines.values()].map((line) => ({
        type: 'Feature',
        geometry: { type: 'MultiLineString', coordinates: line.paths },
        properties: { line: line.id, mode: line.mode, color: line.color },
      })),
    },
  });
  map.addSource('stops', {
    type: 'geojson',
    data: points(
      [...state.stops.values()].map((s) => ({
        ...s,
        tram: s.lines.some((id) => state.lines.get(id).mode === 'tram'),
      })),
    ),
  });
  map.addSource('vehicles', { type: 'geojson', data: points([]) });

  map.addLayer({
    id: 'lines',
    type: 'line',
    source: 'lines',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: {
      'line-color': ['get', 'color'],
      'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 16, 5],
      'line-opacity': 0.7,
    },
  });
  map.addLayer({
    id: 'stops',
    type: 'circle',
    source: 'stops',
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 16, 6],
      'circle-color': halo,
      'circle-stroke-color': ink,
      'circle-stroke-width': 1.5,
    },
  });
  map.addLayer({
    id: 'stop-names',
    type: 'symbol',
    source: 'stops',
    minzoom: 14.5,
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Regular'],
      'text-size': 12,
      'text-anchor': 'top',
      'text-offset': [0, 0.8],
      'text-optional': true,
    },
    paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.5 },
  });
  map.addLayer({
    id: 'vehicle-arrows',
    type: 'symbol',
    source: 'vehicles',
    filter: ['has', 'bearing'],
    layout: {
      'icon-image': 'vehicle-arrow',
      'icon-rotate': ['get', 'bearing'],
      'icon-rotation-alignment': 'map',
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
    },
    paint: {
      'icon-color': ['get', 'color'],
      'icon-halo-color': '#ffffff',
      'icon-halo-width': 1,
      'icon-opacity': ['get', 'opacity'],
    },
  });
  // Rame noire : pastille noire cerclée de la couleur de la ligne, sur un liseré clair.
  map.addLayer({
    id: 'black-rims',
    type: 'circle',
    source: 'vehicles',
    filter: ['get', 'black'],
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 21, 16.5],
      'circle-color': ['case', ['get', 'selected'], ink, '#ffffff'],
      'circle-opacity': ['get', 'opacity'],
    },
  });
  map.addLayer({
    id: 'vehicles',
    type: 'circle',
    source: 'vehicles',
    paint: {
      'circle-radius': ['case', ['get', 'black'], ['case', ['get', 'selected'], 14, 11], ['get', 'selected'], 17, 13],
      'circle-color': ['case', ['get', 'black'], '#17191d', ['get', 'color']],
      'circle-opacity': ['get', 'opacity'],
      'circle-stroke-opacity': ['get', 'opacity'],
      'circle-stroke-color': [
        'case', ['get', 'black'], ['get', 'color'], ['get', 'selected'], ink, '#ffffff',
      ],
      'circle-stroke-width': ['case', ['get', 'black'], 4, ['get', 'selected'], 3, 2],
    },
  });
  map.addLayer({
    id: 'vehicle-names',
    type: 'symbol',
    source: 'vehicles',
    layout: {
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Bold'],
      'text-size': 13,
      'text-allow-overlap': true,
      'text-ignore-placement': true,
    },
    paint: { 'text-color': ['get', 'textColor'] },
  });

  map.on('click', (event) => {
    const around = 8;
    const { x, y } = event.point;
    const hits = map.queryRenderedFeatures(
      [[x - around, y - around], [x + around, y + around]],
      { layers: ['vehicles', 'stops'] },
    );
    const hit = hits.find((f) => f.layer.id === 'vehicles') ?? hits[0];
    if (!hit) return select(null);
    select({ type: hit.layer.id === 'vehicles' ? 'vehicle' : 'stop', id: hit.properties.id });
  });
  // Au doigt, le navigateur simule une souris : pas d'info-bulle, la fiche suffit.
  if (!matchMedia('(hover: hover)').matches) return;
  map.on('mousemove', (event) => {
    const hits = map.queryRenderedFeatures(event.point, { layers: ['vehicles', 'stops'] });
    const hit = hits.find((f) => f.layer.id === 'vehicles') ?? hits[0];
    map.getCanvas().style.cursor = hit ? 'pointer' : '';
    hover(hit && { type: hit.layer.id === 'vehicles' ? 'vehicle' : 'stop', id: hit.properties.id });
  });
  map.on('mouseout', () => hover(null));
}

// ---------- Info-bulle au survol ----------

const HOVER_DELAY_MS = 150; // évite d'interroger le serveur pour chaque arrêt traversé
const tip = new maplibregl.Popup({
  className: 'tip', closeButton: false, closeOnClick: false, focusAfterOpen: false,
  offset: 20, maxWidth: '300px',
});

function hover(target) {
  if (target?.type === state.hover?.type && target?.id === state.hover?.id) return;
  state.hover = target ?? null;
  tip.remove();
  if (target) renderTip();
}

async function renderTip() {
  const target = state.hover;
  const place = target.type === 'vehicle' ? state.vehicles.get(target.id)?.shown : null;
  if (target.type === 'vehicle' && !place) return hover(null);
  const content = target.type === 'vehicle' ? vehicleTip(target.id) : await stopTip(target);
  if (state.hover !== target || !content) return; // la souris est partie entre-temps
  const { lon, lat } = state.stops.get(target.id) ?? {};
  tip.setLngLat(place ?? [lon, lat]).setDOMContent(content);
  if (!tip.isOpen()) tip.addTo(map);
}

function vehicleTip(id) {
  const { line: lineId, headsign, crowding, why } = state.vehicles.get(id);
  const line = state.lines.get(lineId);
  return el('div', {},
    el('p', { className: 'tip-title' }, badge(line), headsign ?? line.longName),
    ...(why
      ? [el('p', { className: 'estimate' }, 'Affluence estimée', crowdingGauge(crowding)),
        whyBlock(why, lineId)]
      : [el('small', {}, line.mode === 'tram'
        ? 'Affluence non estimée pour cette course'
        : 'Affluence estimée pour les trams seulement')]));
}

async function stopTip(target) {
  if (!tip.isOpen()) await new Promise((resolve) => setTimeout(resolve, HOVER_DELAY_MS));
  if (state.hover !== target) return null;
  const stop = state.stops.get(target.id);
  const title = el('p', { className: 'tip-title' }, stop.name);
  // Le nom d'abord : l'estimation peut demander une seconde.
  if (!tip.isOpen()) tip.setLngLat([stop.lon, stop.lat]).setDOMContent(el('div', {}, title)).addTo(map);
  if (!stop.lines.some((id) => state.lines.get(id).mode === 'tram')) {
    return el('div', {}, title, el('small', {}, 'Affluence estimée pour les trams seulement'));
  }
  try {
    const { platforms } = await api(`stops/${encodeURIComponent(target.id)}/departures`);
    return el('div', {}, title,
      ...platforms.map((p) => el('div', { className: 'tip-platform' },
        el('div', { className: 'platform' }, badge(state.lines.get(p.line)),
          el('span', { className: 'label' }, p.headsign), crowdingGauge(p.crowding)),
        el('small', {}, summary(p.why, p.line)))),
      !platforms.length && el('small', {}, 'Aucun tram annoncé'));
  } catch {
    return el('div', {}, title, el('small', {}, 'Affluence indisponible pour le moment'));
  }
}

/** L'explication d'un quai sur une ligne, réduite à l'essentiel : un arrêt peut en avoir huit. */
function summary(why, lineId) {
  const main = Object.entries(why.causes)
    .sort(([, a], [, b]) => Math.abs(b) - Math.abs(a)).slice(0, 3);
  const parts = causes({ causes: Object.fromEntries(main) }, lineId).map(([name, points]) => `${name.toLowerCase()} ${points}`);
  return [`Indice ${why.index} sur 100`, parts.length > 1 && `surtout ${parts.join(', ')}`,
    ...remarks(why)].filter(Boolean).join(' · ');
}

const isVisible = (vehicle) =>
  state.line
    ? vehicle.line === state.line
    : state.modes.has(state.lines.get(vehicle.line).mode);

/** Applique le filtre courant aux lignes, aux arrêts et aux véhicules. */
function applyFilter() {
  map.setFilter(
    'lines',
    state.line
      ? ['==', ['get', 'line'], state.line]
      : ['all', ['==', ['get', 'mode'], 'tram'], state.modes.has('tram')],
  );
  // Sans ligne choisie : arrêts de tram d'abord, arrêts de bus en zoomant.
  const stops = state.line
    ? ['in', state.line, ['get', 'lines']]
    : ['step', ['zoom'], ['all', ['get', 'tram'], state.modes.has('tram')], 14, true];
  map.setFilter('stops', stops);
  map.setFilter('stop-names', stops);

  for (const chip of document.querySelectorAll('[data-mode]')) {
    chip.setAttribute('aria-pressed', String(!state.line && state.modes.has(chip.dataset.mode)));
  }
  const chip = $('line-chip');
  chip.hidden = !state.line;
  if (state.line) {
    const line = state.lines.get(state.line);
    chip.replaceChildren('Ligne', badge(line), '×');
    chip.setAttribute('aria-label', `Ne plus filtrer sur la ligne ${line.name}`);
  }
  drawVehicles();
  showStatus();
}

const FRAME_MS = 100;
let animation;
let lastFrame = 0;

/** Fait avancer les véhicules puis les dessine, tant que la page est visible. */
function drawVehicles() {
  cancelAnimationFrame(animation);
  const frame = (now) => {
    if (now - lastFrame >= FRAME_MS) {
      const elapsed = (now - lastFrame) / 1000;
      lastFrame = now;
      renderVehicles(now, elapsed);
    }
    animation = requestAnimationFrame(frame);
  };
  const now = performance.now();
  renderVehicles(now, 0);
  // Sans animation, les positions changent seulement à chaque mise à jour.
  if (!reducedMotion) animation = requestAnimationFrame(frame);
}

function renderVehicles(now, elapsed) {
  const time = serverTime();
  const items = [];
  for (const v of state.vehicles.values()) {
    if (v.follower) {
      v.follower.advance(time, elapsed);
      ({ point: v.shown, bearing: v.bearing } = v.follower.place());
    } else {
      const progress = Math.min(1, (now - v.movedAt) / MOVE_MS);
      v.shown = [
        v.from[0] + (v.lon - v.from[0]) * progress,
        v.from[1] + (v.lat - v.from[1]) * progress,
      ];
    }
    if (!isVisible(v)) continue;
    const { name, color, textColor } = state.lines.get(v.line);
    items.push({
      lon: v.shown[0],
      lat: v.shown[1],
      id: v.id,
      name,
      color,
      textColor: v.model?.black ? '#ffffff' : textColor,
      black: v.model?.black ?? false,
      opacity: time - v.time > LOST_S ? 0.45 : 1,
      selected: state.selection?.type === 'vehicle' && state.selection.id === v.id,
      ...(v.bearing != null && { bearing: v.bearing }),
    });
  }
  map.getSource('vehicles').setData(points(items));
  if (state.hover?.type === 'vehicle' && tip.isOpen()) {
    const hovered = state.vehicles.get(state.hover.id);
    if (hovered && isVisible(hovered)) tip.setLngLat(hovered.shown);
    else hover(null);
  }
}

// ---------- Rafraîchissement ----------

let lastUpdate = null;
let failing = false;
let clockOffset = 0; // l'horloge de l'appareil peut être décalée de celle du serveur

const serverTime = () => Date.now() / 1000 + clockOffset;

async function refresh() {
  try {
    const { time, now, vehicles, events, conditions } = await api('vehicles');
    state.events = events;
    state.conditions = conditions;
    clockOffset = now - Date.now() / 1000;
    const next = new Map();
    for (const v of vehicles) {
      if (!state.lines.has(v.line)) continue;
      const previous = state.vehicles.get(v.id);
      const shown = previous?.shown;
      v.follower = v.motion
        && follow(state.lines.get(v.line), v.motion, previous?.follower, reducedMotion, now);
      // Un grand saut est un changement de course ou un trou de données : pas d'animation.
      const animate =
        shown && !reducedMotion && Math.hypot(shown[0] - v.lon, shown[1] - v.lat) < 0.01;
      v.from = animate ? shown : [v.lon, v.lat];
      v.shown = v.from;
      v.movedAt = animate ? performance.now() : -Infinity;
      next.set(v.id, v);
    }
    state.vehicles = next;
    lastUpdate = time;
    failing = false;
    drawVehicles();
  } catch (error) {
    console.error(error);
    failing = true;
  }
  showStatus();
  if (state.selection && state.selection.type !== 'alerts') renderSheet();
  if (state.hover) renderTip();
}

function showStatus() {
  const status = $('status');
  status.classList.toggle('error', failing);
  if (failing) {
    status.textContent = lastUpdate
      ? `Connexion perdue, positions de ${clock(lastUpdate)}`
      : 'Positions indisponibles, nouvel essai en cours…';
  } else if (lastUpdate) {
    const count = [...state.vehicles.values()].filter(isVisible).length;
    status.textContent = `${count} véhicule${count > 1 ? 's' : ''} en direct à ${clock(lastUpdate)}`;
  }
}

async function refreshAlerts() {
  try {
    state.alerts = (await api('alerts')).alerts;
  } catch (error) {
    console.error(error);
    return;
  }
  const button = $('alerts-button');
  button.hidden = state.alerts.length === 0;
  button.textContent = `Infos (${state.alerts.length})`;
  button.setAttribute('aria-label', `Infos trafic : ${state.alerts.length}`);
}

function every(ms, task) {
  let timer;
  const run = async () => {
    clearTimeout(timer);
    if (document.hidden) return;
    await task();
    clearTimeout(timer);
    timer = setTimeout(run, ms);
  };
  document.addEventListener('visibilitychange', run);
  return run();
}

// ---------- Fiche véhicule, arrêt, infos ----------

function select(selection) {
  state.selection = selection;
  state.open.clear();
  drawVehicles();
  $('sheet').scrollTop = 0;
  if (!selection) {
    $('sheet').hidden = true;
    return;
  }
  renderSheet();
}

function selectLine(id) {
  state.line = id;
  select(null);
  applyFilter();
  if (!id) return;
  const bounds = new maplibregl.LngLatBounds();
  state.lines.get(id).paths.flat().forEach((point) => bounds.extend(point));
  if (!bounds.isEmpty()) {
    map.fitBounds(bounds, { padding: { top: 140, bottom: 60, left: 40, right: 60 } });
  }
}

async function renderSheet() {
  const selection = state.selection;
  const render = { vehicle: vehicleSheet, stop: stopSheet, alerts: alertsSheet }[selection.type];
  const content = await render(selection.id);
  if (state.selection !== selection) return; // l'utilisateur a changé de sélection entre-temps
  const focused = document.activeElement?.closest('.explained')?.dataset.key;
  $('sheet-content').replaceChildren(...content);
  if (focused) {
    [...document.querySelectorAll('.explained')].find((d) => d.dataset.key === focused)
      ?.querySelector('summary').focus({ preventScroll: true });
  }
  $('sheet').hidden = false;
}

const note = (text) => el('p', { className: 'sub' }, text);

/** Modèle de la rame ou du bus, d'après son numéro de parc. */
function modelBlock({ id, model }, line) {
  const number = `${line.mode === 'tram' ? 'Rame' : 'Bus'} n° ${id}`;
  if (!model) return el('p', { className: 'model' }, number, el('small', {}, 'Modèle non répertorié'));
  const details = [
    number,
    model.energy,
    model.length && meters(model.length),
    { black: 'livrée noire', white: 'livrée blanche' }[model.livery],
    model.years && `série de ${model.years.replace('-', ' à ')}`,
  ];
  return el('div', { className: 'model' },
    tramDrawing(model.name, line, model.livery),
    `${model.maker} ${model.name}`,
    el('small', {}, details.filter(Boolean).join(' · ')));
}

async function vehicleSheet(id) {
  const vehicle = state.vehicles.get(id);
  if (!vehicle) return [el('h2', {}, 'Véhicule'), note('Ce véhicule n’est plus en circulation.')];
  const line = state.lines.get(vehicle.line);
  const header = [
    el('h2', {}, badge(line), vehicle.headsign ?? line.longName),
    el('p', { className: 'sub' }, delayText(vehicle.delay), vehicle.delay == null ? null : ' · ', vehicle.follower ? `Position estimée, signal de ${clock(vehicle.time)}` : `Position de ${clock(vehicle.time)}`),
    vehicle.why && explained('vehicle', vehicle.why, line.id,
      'Affluence estimée', crowdingGauge(vehicle.crowding)),
    ...state.events.filter((e) => e.active && e.lines.includes(line.id)).map(eventNote),
    modelBlock(vehicle, line),
  ].filter(Boolean);
  try {
    const { stops } = await api(`trips/${encodeURIComponent(vehicle.trip)}`);
    if (!stops.length) return [...header, note('Fin de parcours.')];
    return [...header, el('ul', { className: 'rows' }, ...stops.map((stop) =>
      el('li', {},
        el('span', { className: 'label' }, stop.name),
        el('span', { className: 'when' }, clock(stop.time)))))];
  } catch (error) {
    return [...header, note(error.status === 404
      ? 'Pas de prévision pour cette course.'
      : 'Prochains arrêts indisponibles pour le moment.')];
  }
}

/** Raison d'une affluence inhabituelle. */
function eventNote({ title, venue, start, lasting }) {
  return el('p', { className: 'event' }, title,
    el('small', {}, lasting
      ? 'Aujourd’hui : affluence répartie sur la journée'
      : `${venue}, ${clock(start)} : affluence possible avant et après`));
}

function platformBlock(platforms) {
  return el('div', { className: 'model' }, 'Affluence estimée sur les quais',
    ...platforms.map((p) => explained(`${p.line} ${p.stop}`, p.why, p.line,
      badge(state.lines.get(p.line)),
      el('span', { className: 'label' }, p.headsign),
      crowdingGauge(p.crowding))));
}

async function stopSheet(id) {
  const stop = state.stops.get(id);
  const badges = el('div', { className: 'badges' }, ...stop.lines.map((lineId) => {
    const line = state.lines.get(lineId);
    const button = badge(line, 'button');
    button.type = 'button';
    button.setAttribute('aria-label', `Afficher la ligne ${line.name}`);
    button.onclick = () => selectLine(lineId);
    return button;
  }));
  const header = [el('h2', {}, stop.name), badges];
  try {
    const { departures, platforms, events } = await api(`stops/${encodeURIComponent(id)}/departures`);
    header.push(...events.map(eventNote));
    if (platforms.length) header.push(platformBlock(platforms));
    if (!departures.length) return [...header, note('Aucun départ annoncé prochainement.')];
    return [...header, el('ul', { className: 'rows' }, ...departures.map((d) =>
      el('li', {},
        badge(state.lines.get(d.line)),
        el('span', { className: 'label' }, d.headsign ?? state.lines.get(d.line).longName,
          crowdingGauge(d.crowding, d.length && `rame de ${meters(d.length)}`)),
        el('span', { className: 'when' }, waiting(d.time), delayText(d.delay)))))];
  } catch {
    return [...header, note('Prochains départs indisponibles pour le moment.')];
  }
}

function alertsSheet() {
  const day = (s) => new Date(s * 1000).toLocaleString('fr-FR', {
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
  return [el('h2', {}, 'Infos trafic'), el('ul', { className: 'rows' }, ...state.alerts.map((a) =>
    el('li', {},
      ...a.lines.filter((id) => state.lines.has(id)).map((id) => badge(state.lines.get(id))),
      el('span', { className: 'label' }, a.text,
        a.start && a.end ? el('small', {}, `Du ${day(a.start)} au ${day(a.end)}`) : null))))];
}

// ---------- Recherche ----------

function search() {
  const query = normalize($('search').value.trim()).replace(/^ligne\s+/, '');
  const results = $('results');
  results.hidden = !query;
  if (!query) return;

  const lines = [...state.lines.values()]
    .filter((l) => normalize(l.name) === query || normalize(l.longName).includes(query))
    .sort((a, b) => (normalize(b.name) === query) - (normalize(a.name) === query));
  const stops = [...state.stops.values()]
    .filter((s) => normalize(s.name).includes(query))
    .sort((a, b) =>
      normalize(b.name).startsWith(query) - normalize(a.name).startsWith(query)
      || a.name.localeCompare(b.name, 'fr'));

  const item = (action, ...content) =>
    el('li', {}, el('button', {
      type: 'button',
      onclick: () => {
        $('search').value = '';
        $('search').blur();
        results.hidden = true;
        action();
      },
    }, ...content));

  results.replaceChildren(
    ...lines.slice(0, 6).map((l) => item(() => selectLine(l.id), badge(l), l.longName)),
    ...stops.slice(0, 12).map((s) => item(() => {
      if (state.line && !s.lines.includes(state.line)) selectLine(null);
      // Sur mobile, la fiche couvre la moitié basse : on place l'arrêt au-dessus.
      const offset = matchMedia('(min-width: 720px)').matches ? [0, 0] : [0, -innerHeight / 5];
      map.flyTo({ center: [s.lon, s.lat], zoom: 15.5, offset });
      select({ type: 'stop', id: s.id });
    }, s.name)),
  );
  if (!results.children.length) {
    results.append(el('li', { className: 'empty' }, 'Aucune ligne ni aucun arrêt trouvé'));
  }
}

// ---------- Démarrage ----------

function bindControls() {
  $('search').addEventListener('input', search);
  $('search').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') $('results').querySelector('button')?.click();
    if (event.key === 'Escape') {
      $('search').value = '';
      search();
    }
  });
  $('sheet-close').onclick = () => select(null);
  $('line-chip').onclick = () => selectLine(null);
  $('alerts-button').onclick = () => select({ type: 'alerts' });
  for (const chip of document.querySelectorAll('[data-mode]')) {
    chip.onclick = () => {
      const { mode } = chip.dataset;
      if (state.line) {
        state.line = null;
        state.modes = new Set([mode]);
      } else if (!state.modes.delete(mode)) {
        state.modes.add(mode);
      }
      applyFilter();
    };
  }
}

async function loadNetwork() {
  for (;;) {
    try {
      return await api('network');
    } catch (error) {
      console.error(error);
      $('status').textContent = 'Serveur injoignable, nouvel essai en cours…';
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

async function start() {
  const styleReady = new Promise((resolve) => map.once('style.load', resolve));
  const [network] = await Promise.all([loadNetwork(), styleReady]);
  state.lines = new Map(network.lines.map((l) => [l.id, l]));
  state.stops = new Map(network.stops.map((s) => [s.id, s]));
  addLayers();
  bindControls();
  applyFilter();
  every(REFRESH_MS, refresh);
  every(60_000, refreshAlerts);
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
start();
