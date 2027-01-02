import * as maplibregl from './vendor/maplibre/maplibre-gl.mjs';
import { loadStyle, paintBasemap } from './basemap.js';
import { buildCorridors } from './corridors.js';
import {
  addLayers, drawVehicles, filterLayers, hit, paintLayers, selectStop, stripeWidth,
} from './layers.js';
import { follow } from './motion.js';
import { askedStop, breathe, everyVisible, pageShown, recall, remember, setStop, whenVisible } from './nav.js';
import {
  dot, mountPanel, renderAlertsSheet, renderOverview, renderStopSheet, renderVehicleSheet,
} from './panel.js';
import { find, normalize, split } from './search.js';
import { clock, crowdingGauge, el, isBus, summary, today, whyBlock } from './sheets.js';
import { lineColors, theme } from './theme.js';

const REFRESH_MS = 10_000;
const MOVE_MS = 1_500;
// Une position a souvent 90 s juste avant le relevé suivant : n'estomper que les véhicules vraiment perdus.
const LOST_S = 150;
const LOST_OPACITY = 0.45;
const FADE_PER_S = 0.5;
const FRAME_FAST_MS = 50;
const FRAME_SLOW_MS = 100;
const MONTPELLIER = [3.8767, 43.6109];
const EARTH_M = 6_378_137;
const DEG = Math.PI / 180;
const METERS_PER_PX_Z0 = (2 * Math.PI * EARTH_M) / 512;

const $ = (id) => document.getElementById(id);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isDesktop = () => matchMedia('(min-width: 720px)').matches;

const kept = recall();

const state = {
  official: new Map(), // couleurs et tracés officiels, conservés à part pour lineColors et layers
  lines: new Map(), // couleurs calculées pour l'ambiance en cours
  stops: new Map(),
  spots: new Map(), // points de la carte : un par arrêt, ou par endroit si ses lignes sont réparties
  vehicles: new Map(),
  modes: new Set(kept.modes ?? ['tram']), // bus masqués au départ
  line: null, // ligne isolée
  selection: null, // { type: 'vehicle' | 'stop' | 'alerts', id }
  alerts: [],
  hover: null,
};

let map = null;
let corridors = null;
let lastSheet = null; // dernier contenu chargé pour repeindre la fiche sans attendre le réseau

// ---------- Utilitaires ----------

async function api(path) {
  const response = await fetch(`/api/${path}`);
  if (!response.ok) throw Object.assign(new Error(path), { status: response.status });
  return response.json();
}

function mapPadding() {
  const rect = map.getContainer().getBoundingClientRect();
  if (isDesktop()) {
    const left = Math.min(384, Math.round(rect.width * 0.4));
    return { top: 40, bottom: 40, left, right: 80 };
  }
  const panelHeight = $('panel').getBoundingClientRect().height;
  const bottom = Math.min(Math.round(rect.height * 0.42), Math.round(panelHeight + 28));
  return { top: 130, bottom, left: 20, right: 20 };
}

function flyOffset() {
  const rect = map.getContainer().getBoundingClientRect();
  if (isDesktop()) return [168, 0];
  return [0, -Math.round(rect.height * 0.22)];
}

/** Déplace un point [lon, lat] selon le faisceau et le zoom, vers la droite du cap. */
function offsetTram(lineId, shown, bearing, zoom) {
  const { slot, snap } = corridors.locate(lineId, shown, bearing ?? 0);
  const cosLat = Math.cos(shown[1] * DEG);
  const offsetM = slot * stripeWidth(zoom) * ((METERS_PER_PX_Z0 * cosLat) / 2 ** zoom);
  const rad = (bearing ?? 0) * DEG;
  const east = snap[0] + offsetM * Math.cos(rad);
  const north = snap[1] - offsetM * Math.sin(rad);
  return [
    shown[0] + east / (EARTH_M * cosLat * DEG),
    shown[1] + north / (EARTH_M * DEG),
  ];
}

// ---------- Ambiance nuit / jour ----------

function syncThemeButton(name) {
  const button = $('theme-toggle');
  const label = name === 'night' ? 'Passer en mode jour' : 'Passer en mode nuit';
  button.setAttribute('aria-label', label);
  button.title = label;
}

function updateLineColors(name) {
  for (const [id, official] of state.official) {
    Object.assign(state.lines.get(id), lineColors(official, name));
  }
}

const themeControl = {
  onAdd() {
    const node = $('theme-ctrl');
    node.hidden = false;
    return node;
  },
  onRemove() {},
};

// ---------- Carte ----------

function createMap(style) {
  try {
    return new maplibregl.Map({
      container: 'map',
      style,
      center: MONTPELLIER,
      zoom: 12.5,
      ...(kept.moved ? {} : kept.camera),
      attributionControl: false,
    });
  } catch (error) {
    $('opening')?.remove();
    const status = $('status');
    status.classList.add('error');
    status.textContent = 'Votre navigateur ne peut pas afficher la carte (WebGL2 requis).';
    throw error;
  }
}

function collapseMobileAttrib() {
  if (isDesktop()) return;
  document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
}

function setupMapControls() {
  map.addControl(
    new maplibregl.AttributionControl({
      compact: true,
      customAttribution: [
        'Données : TaM / Montpellier Méditerranée Métropole (ODbL)',
        '<a href="a-propos/">À propos</a>',
        '<a href="mentions-legales/">Mentions légales</a>',
      ],
    }),
  );
  map.addControl(new maplibregl.NavigationControl({ showCompass: false, visualizePitch: false }), 'top-right');
  map.addControl(
    new maplibregl.GeolocateControl({
      positionOptions: { enableHighAccuracy: true },
      trackUserLocation: true,
    }),
    'top-right',
  );
  map.addControl(themeControl, 'top-right');
  map.touchZoomRotate.disableRotation();
  map.once('load', collapseMobileAttrib);
  map.on('resize', collapseMobileAttrib);
}

function bindMapEvents() {
  map.on('click', (event) => {
    const target = hit(map, event.point, 8);
    if (!target) return select(null);
    select(target.type === 'stop' ? { type: 'stop', id: state.spots.get(target.id).stop, spot: target.id } : target);
  });
  map.on('zoom', () => {
    const now = performance.now();
    const elapsed = lastFrame ? Math.min(0.2, Math.max(0, (now - lastFrame) / 1000)) : 0;
    lastFrame = now;
    renderVehicles(now, reducedMotion ? 0 : elapsed);
  });

  // Au doigt, le navigateur simule une souris : pas d'info-bulle, la fiche suffit.
  if (!matchMedia('(hover: hover)').matches) return;
  map.on('mousemove', (event) => {
    const target = hit(map, event.point);
    map.getCanvas().style.cursor = target ? 'pointer' : '';
    hover(target);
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
  const vehicle = target.type === 'vehicle' ? state.vehicles.get(target.id) : null;
  const place = vehicle ? (vehicle.display ?? vehicle.shown) : null;
  if (target.type === 'vehicle' && !place) return hover(null);
  const content = target.type === 'vehicle' ? vehicleTip(target.id) : await stopTip(target);
  if (state.hover !== target || !content) return; // la souris est partie entre-temps
  const { lon, lat } = state.spots.get(target.id) ?? {};
  tip.setLngLat(place ?? [lon, lat]).setDOMContent(content);
  if (!tip.isOpen()) tip.addTo(map);
}

function vehicleTip(id) {
  const { line: lineId, headsign, crowding, why } = state.vehicles.get(id);
  const line = state.lines.get(lineId);
  return el('div', {},
    el('p', { className: 'tip-title' }, dot(line), headsign ?? line.longName),
    ...(why
      ? [el('p', { className: 'estimate' }, 'Affluence estimée', crowdingGauge(crowding)),
        whyBlock(why, line.id, isBus(line))]
      : [el('small', {}, line.mode === 'tram'
        ? 'Affluence non estimée pour cette course'
        : 'Affluence estimée pour les trams et le bustram')]));
}

async function stopTip(target) {
  if (!tip.isOpen()) await new Promise((resolve) => setTimeout(resolve, HOVER_DELAY_MS));
  if (state.hover !== target) return null;
  const stop = state.spots.get(target.id);
  const title = el('p', { className: 'tip-title' }, stop.name);
  // Le nom d'abord : l'estimation peut demander une seconde.
  if (!tip.isOpen()) tip.setLngLat([stop.lon, stop.lat]).setDOMContent(el('div', {}, title)).addTo(map);
  const tracked = stop.lines.map((id) => state.official.get(id)).filter((l) => l?.mode === 'tram');
  if (!tracked.length) {
    return el('div', {}, title, el('small', {}, 'Affluence estimée pour les trams et le bustram'));
  }
  const noneText = tracked.every(isBus)
    ? 'Aucun bus annoncé'
    : tracked.some(isBus)
      ? 'Aucun départ annoncé'
      : 'Aucun tram annoncé';
  try {
    const data = await api(`stops/${encodeURIComponent(stop.stop)}/departures`);
    const platforms = data.platforms.filter((p) => !stop.quays || stop.quays.includes(p.stop));
    return el('div', {}, title,
      ...platforms.map((p) => {
        const line = state.lines.get(p.line);
        return el('div', { className: 'tip-platform' },
          el('div', { className: 'platform' }, dot(line),
            el('span', { className: 'label' }, p.headsign), crowdingGauge(p.crowding)),
          el('small', {}, summary(p.why, p.line, isBus(line))));
      }),
      !platforms.length && el('small', {}, noneText));
  } catch {
    return el('div', {}, title, el('small', {}, 'Affluence indisponible pour le moment'));
  }
}

// ---------- Filtres et dessin des véhicules ----------

const isVisible = (vehicle) =>
  state.line
    ? vehicle.line === state.line
    : state.modes.has(state.official.get(vehicle.line)?.mode);

function applyFilter() {
  filterLayers(map, { line: state.line, modes: state.modes, lines: state.official });
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(!state.line && state.modes.has(button.dataset.mode)));
  }
  if (state.selection?.type === 'vehicle') {
    const current = state.vehicles.get(state.selection.id);
    if (!current || !isVisible(current)) {
      state.selection = null;
      lastSheet = null;
    }
  }
  scheduleVehicles();
  showStatus();
  renderPanel({ quiet: true });
}

let animation;
let lastFrame = 0;
let lastRaf = 0;
let slowTab = false;
let glowMoving = false;

/** Fait avancer les véhicules et glisser la lueur, tant que la page est visible. */
function scheduleVehicles() {
  cancelAnimationFrame(animation);
  const frame = (now) => {
    if (!pageShown()) return;
    const rafGap = lastRaf ? now - lastRaf : 16;
    lastRaf = now;
    const lowZoomIdle = map.getZoom() < 13 && !map.isMoving() && !glowMoving;
    const interval = (slowTab || lowZoomIdle) ? FRAME_SLOW_MS : FRAME_FAST_MS;
    if (now - lastFrame >= interval) {
      const elapsed = lastFrame ? (now - lastFrame) / 1000 : 0;
      lastFrame = now;
      const start = performance.now();
      renderVehicles(now, elapsed);
      slowTab = (performance.now() - start) > 18 || rafGap > 45;
    }
    animation = requestAnimationFrame(frame);
  };
  const now = performance.now();
  lastFrame = now;
  lastRaf = 0;
  renderVehicles(now, 0);
  // Sans animation, les positions changent seulement à chaque relevé ou zoom.
  if (!reducedMotion && pageShown()) animation = requestAnimationFrame(frame);
}

function renderVehicles(now, elapsed) {
  if (!map || !corridors) return;
  const time = serverTime();
  const zoom = map.getZoom();
  const items = [];
  let settling = false;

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

    if (v.why?.index != null) {
      if (reducedMotion || v.loadShown == null) {
        v.loadShown = v.why.index;
      } else if (elapsed > 0) {
        const diff = v.why.index - v.loadShown;
        if (Math.abs(diff) < 0.1) v.loadShown = v.why.index;
        else {
          v.loadShown += diff * (1 - Math.exp(-elapsed * 3));
          settling = true;
        }
      }
    }

    const opacity = time - v.time > LOST_S ? LOST_OPACITY : 1;
    if (reducedMotion || v.opacity == null) v.opacity = opacity;
    else {
      const step = FADE_PER_S * elapsed;
      v.opacity += Math.max(-step, Math.min(step, opacity - v.opacity));
    }

    if (!isVisible(v)) continue;
    const line = state.lines.get(v.line);
    const point = line.mode === 'tram'
      ? offsetTram(v.line, v.shown, v.bearing, zoom)
      : v.shown;
    v.display = point;

    items.push({
      id: v.id,
      line: v.line,
      mode: line.mode,
      lon: point[0],
      lat: point[1],
      name: line.name,
      color: line.color,
      textColor: v.model?.black ? '#ffffff' : line.textColor,
      black: v.model?.black ?? false,
      opacity: v.opacity,
      selected: state.selection?.type === 'vehicle' && state.selection.id === v.id,
      ...(v.bearing != null && { bearing: v.bearing }),
      ...(v.loadShown != null && { load: v.loadShown }),
    });
  }
  glowMoving = settling;
  drawVehicles(map, items);

  if (state.hover?.type === 'vehicle' && tip.isOpen()) {
    const hovered = state.vehicles.get(state.hover.id);
    if (hovered && isVisible(hovered)) tip.setLngLat(hovered.display ?? hovered.shown);
    else hover(null);
  }
}

// ---------- Rafraîchissement ----------

let lastUpdate = null;
let failing = false;
let clockOffset = 0; // l'horloge de l'appareil peut être décalée de celle du serveur

const serverTime = () => Date.now() / 1000 + clockOffset;
today.now = serverTime;

async function refresh() {
  try {
    const { time, now, vehicles, events, conditions } = await api('vehicles');
    today.events = events;
    today.conditions = conditions;
    clockOffset = now - Date.now() / 1000;
    const next = new Map();
    for (const v of vehicles) {
      if (!state.official.has(v.line)) continue;
      const previous = state.vehicles.get(v.id);
      const shown = previous?.shown;
      v.follower = v.motion
        && follow(state.official.get(v.line), v.motion, previous?.follower, reducedMotion, now);
      // Un grand saut est un changement de course ou un trou de données : pas d'animation.
      const animate =
        shown && !reducedMotion && Math.hypot(shown[0] - v.lon, shown[1] - v.lat) < 0.01;
      v.from = animate ? shown : [v.lon, v.lat];
      v.shown = v.from;
      v.movedAt = animate ? performance.now() : -Infinity;
      v.opacity = previous?.opacity;
      const targetLoad = v.why?.index;
      v.loadShown = targetLoad == null
        ? undefined
        : (reducedMotion || previous?.loadShown == null ? targetLoad : previous.loadShown);
      next.set(v.id, v);
    }
    state.vehicles = next;
    lastUpdate = time;
    failing = false;
    scheduleVehicles();
  } catch (error) {
    console.error(error);
    failing = true;
  }
  showStatus();
  if (state.selection?.type !== 'alerts') renderPanel({ quiet: true });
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
  if (!state.selection || state.selection.type === 'alerts') {
    renderPanel({ quiet: true });
  }
}

// ---------- Panneau et sélection ----------

function select(selection) {
  if (selection) clearSearch(); // toucher la carte referme les résultats, qui cachent la fiche
  const same = selection?.type === state.selection?.type && selection?.id === state.selection?.id
    && selection?.spot === state.selection?.spot;
  if (same) return;
  state.selection = selection;
  lastSheet = null;
  today.open.clear();
  today.line = null;
  setStop(selection?.type === 'stop' ? state.stops.get(selection.id)?.name ?? null : null);
  selectStop(map, selection?.type === 'stop' ? shownSpots(selection) : []);
  renderVehicles(performance.now(), 0);
  renderPanel({ quiet: false }).then(() => {
    if (selection && state.selection === selection) keepInView(selection);
  });
}

/** Points de la carte à entourer : celui touché, ou tous ceux de l'arrêt s'il vient de la recherche. */
const shownSpots = ({ id, spot }) =>
  (spot ? [spot] : [...state.spots].filter(([, s]) => s.stop === id).map(([key]) => key));

/** Sur téléphone, la fiche monte du bas : la carte glisse si elle cache ce qui vient d'être touché. */
function keepInView({ type, id, spot }) {
  if (isDesktop()) return;
  const vehicle = type === 'vehicle' ? state.vehicles.get(id) : null;
  const stop = type === 'stop' ? state.spots.get(spot) ?? state.stops.get(id) : null;
  const place = vehicle ? (vehicle.display ?? vehicle.shown) : stop && [stop.lon, stop.lat];
  if (!place) return;
  const top = $('panel').getBoundingClientRect().top - map.getContainer().getBoundingClientRect().top;
  const hidden = map.project(place).y - (top - 70);
  if (hidden > 0) map.panBy([0, hidden], { duration: reducedMotion ? 0 : 350 });
}

function selectLine(id) {
  state.line = id;
  state.selection = null;
  lastSheet = null;
  today.open.clear();
  today.line = null;
  setStop(null);
  selectStop(map, []);
  applyFilter();
  if (!id) return;
  const bounds = new maplibregl.LngLatBounds();
  state.official.get(id).paths.flat().forEach((point) => bounds.extend(point));
  if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: mapPadding() });
}

async function renderPanel({ quiet = false, useCache = false } = {}) {
  const panel = $('panel');
  const selection = state.selection;
  const onClose = () => select(null);

  if (!selection) {
    const content = renderOverview({
      lines: state.lines,
      official: state.official,
      stops: state.stops,
      vehicles: state.vehicles,
      alerts: state.alerts,
      selectedLine: state.line,
      onSelectLine: selectLine,
      onOpenAlerts: () => select({ type: 'alerts' }),
    });
    mountPanel(panel, content, { quiet, isSheet: false });
    return;
  }

  if (selection.type === 'alerts') {
    const content = renderAlertsSheet({ alerts: state.alerts, lines: state.lines, onClose });
    mountPanel(panel, content, { quiet, isSheet: true });
    return;
  }

  if (selection.type === 'vehicle') {
    const vehicle = state.vehicles.get(selection.id);
    const line = vehicle && state.lines.get(vehicle.line);
    const officialLine = vehicle && state.official.get(vehicle.line);
    let stops = null;
    let accuracy = null;
    let stopsError = null;
    if (vehicle) {
      if (useCache && lastSheet?.type === 'vehicle' && lastSheet.id === vehicle.trip) {
        ({ stops, accuracy, stopsError } = lastSheet);
      } else {
        try {
          const trip = await api(`trips/${encodeURIComponent(vehicle.trip)}`);
          stops = trip.stops;
          accuracy = trip.accuracy ?? [];
        } catch (error) {
          stopsError = error;
        }
        if (state.selection !== selection) return;
        lastSheet = { type: 'vehicle', id: vehicle.trip, stops, accuracy, stopsError };
      }
    }
    const content = renderVehicleSheet({
      vehicle, line, officialLine, stops, accuracy, stopsError, onClose,
    });
    mountPanel(panel, content, { quiet, isSheet: true });
    return;
  }

  if (selection.type === 'stop') {
    const stop = state.stops.get(selection.id);
    let data = null;
    let error = null;
    if (stop) {
      if (useCache && lastSheet?.type === 'stop' && lastSheet.id === stop.id) {
        ({ data, error } = lastSheet);
      } else {
        try {
          data = await api(`stops/${encodeURIComponent(stop.id)}/departures`);
        } catch (err) {
          error = err;
        }
        if (state.selection !== selection) return;
        lastSheet = { type: 'stop', id: stop.id, data, error };
      }
    }
    const content = renderStopSheet({
      stop, spot: state.spots.get(selection.spot), lines: state.lines, data, error, onSelectLine: selectLine, onClose,
    });
    mountPanel(panel, content, { quiet, isSheet: true });
  }
}

// ---------- Recherche ----------

const SEARCH_BADGES = 4; // au-delà, un arrêt annonce seulement combien de lignes il reste

function search() {
  const results = $('results');
  const found = find($('search').value, state.lines, state.stops);
  results.hidden = !found;
  $('search-clear').hidden = !$('search').value;
  if (!found) return;

  const name = (text) => {
    const [before, match, after] = split(text, found.query);
    return el('span', { className: 'label' }, before, match && el('b', {}, match), after);
  };
  const item = (action, ...content) =>
    el('li', {}, el('button', {
      type: 'button',
      onclick: () => {
        $('search').blur();
        clearSearch();
        action();
      },
    }, ...content));
  const group = (title, items) =>
    (items.length ? [el('li', { className: 'results-title' }, title), ...items] : []);

  const lines = group('Lignes', found.lines.map((l) => item(() => selectLine(l.id), dot(l), name(l.longName))));
  const stops = group('Arrêts', found.stops.map((stop) => {
    const served = stop.lines.map((id) => state.lines.get(id)).filter(Boolean);
    // Un numéro de trop prendrait la même place que « +1 ».
    const shown = served.length > SEARCH_BADGES + 1 ? served.slice(0, SEARCH_BADGES) : served;
    const badges = el('span', { className: 'results-lines' }, ...shown.map(dot),
      served.length > shown.length && el('small', {}, `+${served.length - shown.length}`));
    const button = item(() => openStop(stop), name(stop.name), badges);
    button.firstChild.setAttribute('aria-label', `${stop.name}, ${served.length > 1 ? 'lignes' : 'ligne'} ${served.map((l) => l.name).join(', ')}`);
    return button;
  }));
  results.replaceChildren(...(found.linesFirst ? [...lines, ...stops] : [...stops, ...lines]));
  if (!results.children.length) {
    results.append(el('li', { className: 'empty' }, 'Aucune ligne ni aucun arrêt trouvé'));
  }
  results.scrollTop = 0;
}

function clearSearch() {
  $('search').value = '';
  search();
}

function openStop(stop) {
  if (state.line && !stop.lines.includes(state.line)) state.line = null;
  if (stop.lines.every((id) => state.official.get(id)?.mode === 'bus')) state.modes.add('bus');
  applyFilter();
  map.flyTo({ center: [stop.lon, stop.lat], zoom: 15.5, offset: flyOffset() });
  select({ type: 'stop', id: stop.id });
}

// ---------- Démarrage ----------

function bindControls() {
  $('search').addEventListener('input', search);
  $('search-clear').onclick = () => {
    clearSearch();
    $('search').focus();
  };
  $('search').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') $('results').querySelector('button')?.click();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if ($('search').value) {
      clearSearch();
    } else if (state.selection) {
      select(null);
    }
  });

  $('theme-toggle').onclick = () => theme.toggle();
  syncThemeButton(theme.name);
  theme.onChange((name) => {
    syncThemeButton(name);
    updateLineColors(name);
    if (map) {
      paintBasemap(map, name);
      paintLayers(map, name, state.official);
      renderVehicles(performance.now(), 0);
    }
    renderPanel({ quiet: true, useCache: true });
    if (!$('results').hidden) search();
    if (state.hover) renderTip();
  });

  for (const button of document.querySelectorAll('[data-mode]')) {
    button.onclick = () => {
      const { mode } = button.dataset;
      if (state.line) {
        state.line = null;
        state.modes = new Set([mode]);
      } else if (!state.modes.delete(mode)) {
        state.modes.add(mode);
      }
      applyFilter();
    };
  }

  // Suit la hauteur du panneau bas sur téléphone pour placer l'état et l'attribution au-dessus.
  const panel = $('panel');
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => {
      document.documentElement.style.setProperty('--panel-h', `${Math.round(panel.getBoundingClientRect().height)}px`);
    }).observe(panel);
  }
}

/** Répète un chargement indispensable jusqu'à ce qu'il réussisse. */
async function persist(load, message) {
  for (;;) {
    try {
      return await load();
    } catch (error) {
      console.error(error);
      $('status').textContent = message;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

async function start() {
  const networkPromise = persist(() => api('network'), 'Serveur injoignable, nouvel essai en cours…');
  const style = await persist(() => loadStyle(theme.name), 'Fond de carte indisponible, nouvel essai en cours…');

  map = createMap(style);
  setupMapControls();
  const styleReady = new Promise((resolve) => {
    if (map.isStyleLoaded()) resolve();
    else map.once('style.load', resolve);
  });

  const [network] = await Promise.all([networkPromise, styleReady]);
  state.official = new Map(network.lines.map((l) => [l.id, l]));
  state.lines = new Map(network.lines.map((l) => [l.id, { ...l, ...lineColors(l, theme.name) }]));
  state.stops = new Map(network.stops.map((s) => [s.id, s]));
  state.spots = new Map(network.stops.flatMap(({ places, ...stop }) =>
    (places ?? [{}]).map((place, i) => {
      const id = places ? `${stop.id}/${i}` : stop.id;
      return [id, { ...stop, ...place, id, stop: stop.id }];
    })));

  const tramLines = [...state.official.values()].filter((l) => l.mode === 'tram');
  if (!kept.moved && state.official.has(kept.line)) state.line = kept.line;
  await breathe();
  const lanes = buildCorridors(tramLines);
  await breathe();
  corridors = lanes;
  addLayers(map, { lines: state.official, stops: state.spots, corridors, theme: theme.name });
  bindMapEvents();
  bindControls();
  await breathe();
  applyFilter();
  $('opening')?.remove();
  theme.sync();
  remember(() => {
    const { lng, lat } = map.getCenter();
    return {
      modes: [...state.modes],
      line: state.line,
      camera: { center: [lng, lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() },
    };
  });

  const askedLine = new URLSearchParams(location.search).get('ligne');
  const line = [...state.lines.values()].find((l) => askedLine && normalize(l.name) === normalize(askedLine));
  if (line) {
    if (line.mode === 'bus') state.modes.add('bus');
    whenVisible(() => { map.resize(); selectLine(line.id); });
  }

  if (askedStop) {
    const stops = [...state.stops.values()];
    const found = stops.find((s) => s.name === askedStop)
      ?? stops.find((s) => normalize(s.name) === normalize(askedStop));
    if (found) {
      if (found.lines.every((id) => state.official.get(id)?.mode === 'bus') && !state.modes.has('bus')) {
        state.modes.add('bus');
        applyFilter();
      }
      whenVisible(() => {
        map.resize();
        // Le même arrêt qu'en partant : la carte est déjà cadrée comme on l'avait laissée.
        if (!kept.camera || kept.moved) map.jumpTo({ center: [found.lon, found.lat], zoom: 15.5, offset: flyOffset() });
        select({ type: 'stop', id: found.id });
      });
    }
  }

  const onShow = () => {
    if (!pageShown()) return;
    theme.sync();
    map.resize();
    scheduleVehicles();
  };
  document.addEventListener('prerenderingchange', onShow, { once: true });
  document.addEventListener('visibilitychange', onShow);
  everyVisible(REFRESH_MS, refresh);
  everyVisible(60_000, refreshAlerts);
}

start();
