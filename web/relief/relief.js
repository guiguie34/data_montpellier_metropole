import * as maplibregl from '../vendor/maplibre/maplibre-gl.mjs';
import { DAY_END, DAY_START, clockText, serviceHour } from '../clock.js';
import { follow } from '../motion.js';
import { breathe, everyVisible, pageShown, recall, remember, whenVisible } from '../nav.js';
import { Ridges } from './ridges.js';

const REFRESH_MS = 10_000;
const CENTRE = [3.8795, 43.6086];
const PLAY_S = 26; // durée d'une journée déroulée
const TRAMS_SHOWN_H = 0.1; // écart à l'heure réelle au-delà duquel les trams s'effacent

// Une teinte, du plus calme au plus chargé : vers le sombre le jour, vers le clair la nuit.
const SUN = {
  up: {
    ramp: ['#e9cdb9', '#ee9a6c', '#dc4f22', '#a82314', '#5c0f10'],
    ground: '#dfe4e3', water: '#bccbce', green: '#d2dbd2', road: '#eef1f0', building: '#f7f8f6', label: '#17211f',
  },
  down: {
    ramp: ['#4c2f27', '#8a3520', '#d8451f', '#f98d4b', '#ffe0ae'],
    ground: '#1a2221', water: '#0e1716', green: '#1d2926', road: '#2b3634', building: '#36423f', label: '#f1eee6',
  },
};

const $ = (id) => document.getElementById(id);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const narrow = () => innerWidth <= 760;

const state = {
  relief: null, // réponse de /api/relief
  lines: new Map(),
  vehicles: new Map(),
  line: null, // ligne isolée
  mode: 'relief',
  live: true,
  wanted: DAY_START, // heure demandée, et heure affichée qui la rejoint
  hour: null,
  playing: false,
  sun: null,
  values: [], // indice affiché de chaque tronçon, 0 à 100
  hover: null, // { section }, { stop } ou { vehicle } sous le pointeur
  pinned: null, // le même, choisi d'un clic ou dans le classement
  peaks: [],
  flatness: 0,
  rise: reducedMotion ? 1 : 0, // le relief sort du sol à l'ouverture
};
let clockOffset = 0;
const serverTime = () => Date.now() / 1000 + clockOffset;

async function api(path) {
  const response = await fetch(`/api/${path}`);
  if (!response.ok) throw new Error(`${path} : ${response.status}`);
  return response.json();
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c));
  return node;
}

// ---------- Temps ----------

const currentHour = () => serviceHour(serverTime() * 1000);

/** Lever et coucher du soleil à Montpellier, en heure locale (précision : quelques minutes). */
function daylight(date) {
  const noon = new Date(`${date}T12:00:00Z`);
  const day = (noon - Date.UTC(noon.getUTCFullYear(), 0, 0)) / 86_400_000;
  const turn = (2 * Math.PI * (day - 81)) / 365;
  const tilt = 0.4093 * Math.sin(turn);
  const equation = 9.87 * Math.sin(2 * turn) - 7.53 * Math.cos(turn) - 1.5 * Math.sin(turn);
  const latitude = (CENTRE[1] * Math.PI) / 180;
  const cosine = (Math.sin(-0.0145) - Math.sin(latitude) * Math.sin(tilt))
    / (Math.cos(latitude) * Math.cos(tilt));
  const half = (Math.acos(cosine) * 12) / Math.PI;
  const zone = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(noon)) - 12;
  const middle = 12 + zone - CENTRE[0] / 15 - equation / 60;
  return [middle - half, middle + half];
}

const sunAt = (hour) => (hour >= state.daylight[0] && hour < state.daylight[1] ? 'up' : 'down');

/** Heure demandée dans l'adresse (?h=18), sinon rien : on suit le direct. */
const kept = recall();
const asked = Number(new URLSearchParams(location.search).get('h')) || kept.hour;
if (asked) {
  state.live = false;
  state.wanted = Math.max(DAY_START, Math.min(DAY_END, asked));
}
state.daylight = daylight(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(Date.now()));
const firstSun = sunAt(asked ? state.wanted : currentHour());
document.documentElement.dataset.sun = firstSun;

/** Valeur à une heure donnée : la courbe passe par le milieu de chaque tranche. */
function sample(series, hour) {
  const { knots } = state;
  let i = 0;
  while (i < knots.length - 2 && knots[i + 1] < hour) i += 1;
  const share = Math.max(0, Math.min(1, (hour - knots[i]) / (knots[i + 1] - knots[i])));
  const [from, to] = [series[i - 1] ?? 0, series[i] ?? 0];
  return from + (to - from) * share * share * (3 - 2 * share);
}

const chosen = (lines) =>
  state.line ? lines[state.line] ?? [] : Object.values(lines).reduce((a, b) => a.map((v, i) => v + b[i]));

// ---------- Carte ----------

const map = new maplibregl.Map({
  container: 'map',
  style: baseStyle(SUN[firstSun]),
  center: CENTRE,
  zoom: narrow() ? 11.3 + Math.min(0, Math.log2(innerWidth / 480)) : 12.45,
  pitch: 58,
  bearing: -28,
  minZoom: 10.5,
  maxZoom: 17,
  maxPitch: 72,
  maxBounds: [[3.62, 43.45], [4.14, 43.78]],
  attributionControl: false,
  hash: 'vue', // une vue se partage par son adresse
  canvasContextAttributes: { antialias: true },
});
map.addControl(new maplibregl.AttributionControl({
  compact: true, customAttribution: [
    'Données : TaM / Montpellier Méditerranée Métropole (ODbL)',
    '<a href="../a-propos/">À propos</a>',
    '<a href="../mentions-legales/">Mentions légales</a>',
  ],
}));

function baseStyle(paint) {
  const fade = { duration: 900 };
  const layer = (id, type, sourceLayer, more) => ({ id, type, source: 'city', 'source-layer': sourceLayer, ...more });
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    transition: fade,
    light: { anchor: 'map', position: [1.3, 215, 38], intensity: 0.32 },
    sources: { city: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'ground', type: 'background', paint: { 'background-color': paint.ground } },
      layer('green', 'fill', 'landcover', {
        filter: ['in', ['get', 'class'], ['literal', ['wood', 'grass']]],
        paint: { 'fill-color': paint.green },
      }),
      layer('water', 'fill', 'water', { paint: { 'fill-color': paint.water } }),
      layer('roads', 'line', 'transportation', {
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']]],
        paint: {
          'line-color': paint.road,
          'line-width': ['interpolate', ['exponential', 1.6], ['zoom'],
            11, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 1.4, 'minor', 0.2, 0.7],
            17, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 22, 'minor', 9, 14]],
        },
      }),
      layer('buildings', 'fill-extrusion', 'building', {
        minzoom: 13,
        paint: {
          'fill-extrusion-color': paint.building,
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, ['coalesce', ['get', 'render_height'], 6]],
          'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, ['coalesce', ['get', 'render_min_height'], 0]],
          'fill-extrusion-vertical-gradient': true,
        },
      }),
    ],
  };
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

function setSun(sun) {
  if (state.sun === sun) return;
  const first = state.sun === null;
  state.sun = sun;
  const paint = SUN[sun];
  document.documentElement.dataset.sun = sun;
  map.setPaintProperty('ground', 'background-color', paint.ground);
  map.setPaintProperty('green', 'fill-color', paint.green);
  map.setPaintProperty('water', 'fill-color', paint.water);
  map.setPaintProperty('roads', 'line-color', paint.road);
  map.setPaintProperty('buildings', 'fill-extrusion-color', paint.building);
  map.setPaintProperty('stop-names', 'text-color', paint.label);
  map.setPaintProperty('stop-names', 'text-halo-color', paint.ground);
  map.setPaintProperty('heat', 'heatmap-color', [
    'interpolate', ['linear'], ['heatmap-density'],
    0, `${paint.ramp[0]}00`, 0.12, `${paint.ramp[0]}cc`, 0.32, paint.ramp[1], 0.56, paint.ramp[2], 0.8, paint.ramp[3], 1, paint.ramp[4],
  ]);
  $('scale-ramp').style.background = `linear-gradient(90deg, ${paint.ramp.join(',')})`;
  document.documentElement.style.setProperty('--hot', sun === 'up' ? '#d8431f' : '#ff7a3d');
  state.rampWanted = [...paint.ramp, paint.label].map(rgb); // la dernière : le tracé, à plat
  if (first) state.ramp = state.rampWanted.map((c) => [...c]);
}

let ridges;

function addLayers() {
  ridges = new Ridges(state.relief.sections, CENTRE);
  map.addSource('stops', { type: 'geojson', data: heatPoints() });
  map.addLayer({
    id: 'heat', type: 'heatmap', source: 'stops', layout: { visibility: 'none' },
    paint: {
      'heatmap-radius': ['interpolate', ['exponential', 2], ['zoom'], 10, 14, 12, 40, 14, 120, 16, 420],
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 10, 0.8, 13, 1.1],
      'heatmap-opacity': 0,
      'heatmap-opacity-transition': { duration: 700 },
    },
  }, 'buildings');
  map.addLayer(ridges);
  map.addLayer({
    id: 'stop-names', type: 'symbol', source: 'stops', minzoom: 13.6,
    layout: {
      'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12,
      'text-anchor': 'top', 'text-offset': [0, 0.6], 'symbol-sort-key': ['-', ['get', 'peak']],
    },
    paint: { 'text-halo-width': 1.6 },
  });
}

function heatPoints() {
  return {
    type: 'FeatureCollection',
    features: state.relief.stops.map((stop) => {
      const series = chosen(stop.lines);
      return {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [stop.lon, stop.lat] },
        properties: {
          name: stop.name, peak: Math.max(0, ...series),
          ...Object.fromEntries(series.map((v, i) => [`h${i}`, v / 100])),
        },
      };
    }),
  };
}

// ---------- Affichage d'une heure ----------

function showHour(hour) {
  state.hour = hour;
  state.values = state.series.map((series) => (series.length ? sample(series, hour) : 0));
  ridges.setValues(state.values.map((v) => Math.min(1, v / 100)));

  const { knots } = state;
  let i = 0;
  while (i < knots.length - 2 && knots[i + 1] < hour) i += 1;
  const share = Math.max(0, Math.min(1, (hour - knots[i]) / (knots[i + 1] - knots[i])));
  const weight = (k) => ['coalesce', ['get', `h${k}`], 0];
  if (state.mode === 'heat') {
    map.setPaintProperty('heat', 'heatmap-weight', ['+', ['*', 1 - share, weight(i - 1)], ['*', share, weight(i)]]);
  }

  $('clock').textContent = clockText(hour);
  $('time').value = Math.round(hour * 60);
  $('time').setAttribute('aria-valuetext', clockText(hour));
  const x = (hour - DAY_START) / (DAY_END - DAY_START);
  $('needle').style.left = `${100 * x}%`;
  document.querySelector('#elapsed rect').setAttribute('width', 1000 * x);
  setSun(sunAt(hour));
  state.notesStale = true;
}

function setLine(line) {
  state.line = line;
  state.series = state.relief.sections.map((s) => chosen(s.lines));
  map.getSource('stops').setData(heatPoints());
  $('lines').classList.toggle('chosen', Boolean(line));
  for (const button of $('lines').children) button.setAttribute('aria-pressed', button.dataset.line === line);
  drawProfile();
  if (state.hour !== null) showHour(state.hour);
}

/** Le profil de la journée : moyenne des tronçons, à l'échelle de sa propre pointe. */
function drawProfile() {
  const steps = 160;
  const heights = Array.from({ length: steps + 1 }, (_, i) => {
    const hour = DAY_START + ((DAY_END - DAY_START) * i) / steps;
    return state.series.reduce((sum, series) => sum + (series.length ? sample(series, hour) : 0), 0);
  });
  const peak = Math.max(...heights) || 1;
  const line = heights.map((h, i) => `L${(1000 * i) / steps},${(100 - (97 * h) / peak).toFixed(1)}`).join('');
  $('profile').setAttribute('viewBox', '0 0 1000 100');
  for (const path of $('profile').querySelectorAll('path')) path.setAttribute('d', `M0,100${line}L1000,100Z`);
}

function setMode(mode) {
  state.mode = mode;
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', button.dataset.mode === mode);
  }
  const heat = mode === 'heat';
  map.setLayoutProperty('heat', 'visibility', 'visible');
  map.setPaintProperty('heat', 'heatmap-opacity', heat ? 0.92 : 0);
  map.setLayoutProperty('buildings', 'visibility', heat ? 'none' : 'visible');
  $('scale-text').textContent = heat ? '100 = l’arrêt le plus actif du jour' : '100 = le tronçon le plus chargé du jour';
  state.hover = null;
  state.pinned = null;
  if (state.hour !== null) showHour(state.hour);
  const camera = heat ? { pitch: 0, bearing: 0 } : { pitch: 58, bearing: -28 };
  if (reducedMotion) map.jumpTo(camera);
  else map.easeTo({ ...camera, duration: 1400 });
  if (!$('ranking').hidden) drawRanking();
}

// ---------- Annotations ----------

const between = ({ from, to }) => `Entre ${from}\net ${to}`;

/** Une annotation tient-elle ici sans passer sous l'heure, le profil ou le bord ? */
function hasRoom([x, y], top, { width, height }) {
  const right = width - (narrow() || $('ranking').hidden ? 120 : 560);
  const ceiling = narrow() ? 130 : x < width * 0.45 ? 210 : 62;
  return x >= 0 && x < right && y < height - (narrow() ? 300 : 150) && top > ceiling;
}

/** Les tronçons visibles les plus chargés, assez éloignés les uns des autres pour être lisibles. */
function peaks(size) {
  const kept = [];
  const order = state.values.map((v, i) => i).sort((a, b) => state.values[b] - state.values[a]);
  for (const i of order) {
    if (state.values[i] < 8 || kept.length === (narrow() ? 2 : 4)) break;
    const place = state.middles[i];
    const at = ridges.screen(...place, Math.min(1, state.values[i] / 100), size);
    if (!at || !hasRoom(at, at[1] - 92, size)) continue;
    if (kept.every((k) => Math.hypot(k.at[0] - at[0], k.at[1] - at[1]) > (narrow() ? 130 : 190))) {
      kept.push({ place, at, value: state.values[i], title: between(state.relief.sections[i]) });
    }
  }
  return kept;
}

const busiestHour = (series) => {
  let best = DAY_START;
  for (let h = DAY_START; h < DAY_END; h += 0.25) if (sample(series, h) > sample(series, best)) best = h;
  return clockText(best);
};

const served = (lines) => {
  const names = Object.keys(lines)
    .sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }))
    .map((id) => state.lines.get(id).name);
  return `${names.length > 1 ? 'Lignes' : 'Ligne'} ${names.join(', ')}`;
};

function focusNote() {
  const focus = state.hover ?? state.pinned;
  if (!focus) return null;
  if (focus.vehicle) {
    const vehicle = state.vehicles.get(focus.vehicle);
    if (!vehicle?.place) return null;
    const line = state.lines.get(vehicle.line);
    const index = vehicle.why?.index;
    const full = line.vehicle === 'bustram' ? 'bus plein' : 'rame pleine';
    return {
      place: vehicle.place, height: vehicle.z ?? 0, value: index ?? null, focus: true,
      title: `Ligne ${line.name} vers ${vehicle.headsign ?? '…'}`,
      detail: [vehicle.model?.name, index != null && `à bord, 100 = ${full}`].filter(Boolean).join(', '),
    };
  }
  if (focus.stop !== undefined) {
    const stop = state.relief.stops[focus.stop];
    const series = chosen(stop.lines) ?? [];
    if (!series.length) return null;
    return {
      place: state.stopPlaces[focus.stop], height: 0, value: sample(series, state.hour), focus: true,
      title: stop.name, detail: `${served(stop.lines)}. Au plus fort vers ${busiestHour(series)}`,
    };
  }
  const { section } = focus;
  const series = state.series[section];
  if (!series.length) return null;
  return {
    place: state.middles[section], value: state.values[section], focus: true,
    title: between(state.relief.sections[section]),
    detail: `${served(state.relief.sections[section].lines)}. Au plus fort vers ${busiestHour(series)}`,
  };
}

const noteNodes = [];

function drawNotes() {
  const size = { width: map.getContainer().clientWidth, height: map.getContainer().clientHeight };
  if (state.notesStale) {
    state.peaks = peaks(size);
    state.notesStale = false;
  }
  const taken = [];
  const focus = focusNote();
  const notes = focus ? [focus] : state.flatness < 0.5 ? state.peaks : [];
  while (noteNodes.length < notes.length) {
    const node = el('div', { className: 'note' }, el('b'), el('span'), el('small'));
    noteNodes.push(node);
    $('notes').append(node);
  }
  noteNodes.forEach((node, i) => {
    const note = notes[i];
    const height = note && (note.height ?? Math.min(1, note.value / 100)) * (1 - state.flatness);
    const at = note && ridges.screen(...note.place, height, size);
    node.hidden = !at;
    if (!at) return;
    const [value, title, detail] = node.children;
    value.textContent = note.value === null ? '' : Math.round(note.value);
    title.textContent = note.title;
    detail.textContent = note.detail ?? '';
    detail.hidden = !note.detail;
    node.classList.toggle('focus', Boolean(note.focus));
    node.style.height = ''; // hauteur naturelle, sans le trait
    const width = node.offsetWidth;
    const rows = node.offsetHeight;
    let top = at[1] - rows - 34;
    const hits = (box) => at[0] < box.right && at[0] + width > box.left && top < box.bottom && top + rows > box.top;
    for (let pass = 0; pass < 6; pass += 1) {
      const other = taken.find(hits);
      if (!other) break;
      top = other.top - rows - 8;
    }
    // Hors de la zone utile (sous l'heure ou le profil), l'annotation s'efface.
    if (note.focus ? at[0] > size.width : !hasRoom(at, top, size)) { node.hidden = true; return; }
    top = Math.max(top, 12);
    const left = Math.min(at[0], size.width - width - 12);
    taken.push({ left, right: left + width, top, bottom: top + rows });
    node.style.transform = `translate(${left}px, ${top}px)`;
    node.style.height = `${Math.max(rows, at[1] - top)}px`;
  });
}

/** Tronçon (ou arrêt, en mode chaleur) ou tram sous le pointeur : toute la hauteur du mur compte. */
function pick([x, y], reach) {
  const size = { width: map.getContainer().clientWidth, height: map.getContainer().clientHeight };
  const lift = 1 - state.flatness;
  if (state.tramsShown) {
    for (const [id, { place, z }] of state.vehicles) {
      const at = place && ridges.screen(...place, (z ?? 0) * lift, size);
      if (at && Math.hypot(at[0] - x, at[1] - y) < reach) return { vehicle: id };
    }
  }
  if (state.mode === 'heat') {
    let stop = null;
    let gap = reach * 1.6;
    state.stopPlaces.forEach((place, i) => {
      const at = ridges.screen(...place, 0, size);
      const distance = at ? Math.hypot(at[0] - x, at[1] - y) : Infinity;
      if (distance < gap && chosen(state.relief.stops[i].lines)?.length) { gap = distance; stop = i; }
    });
    return stop === null ? null : { stop };
  }
  let best = reach;
  let section = null;
  for (const p of ridges.points) {
    if (!p.height) continue;
    const foot = ridges.screen(p.x, p.y, 0, size);
    const top = ridges.screen(p.x, p.y, p.height * lift, size);
    if (!foot || !top) continue;
    const gap = Math.hypot(foot[0] - x, Math.max(0, top[1] - y, y - foot[1]));
    if (gap < best) { best = gap; section = p.section; }
  }
  return section === null ? null : { section };
}

// ---------- Classement ----------

function drawRanking() {
  const { sections, stops } = state.relief;
  const heat = state.mode === 'heat';
  const rows = heat
    ? stops.map((stop, i) => {
      const series = chosen(stop.lines);
      return series?.length && {
        value: sample(series, state.hour), title: stop.name, center: [stop.lon, stop.lat], focus: { stop: i },
      };
    })
    : sections.map((section, i) => state.series[i]?.length && {
      value: state.values[i], title: between(section),
      center: section.path[Math.floor(section.path.length / 2)], focus: { section: i },
    });
  const order = rows.filter(Boolean).sort((a, b) => b.value - a.value);
  state.ranked = clockText(state.hour);
  $('ranking-title').textContent = `${heat ? 'Arrêts les plus actifs' : 'Tronçons les plus chargés'} à ${clockText(state.hour)}`;
  $('ranking-list').replaceChildren(...order.map(({ value, title, center, focus }) => {
    const button = el('button', { type: 'button' }, el('b', {}, String(Math.round(value))), el('span', {}, title));
    button.addEventListener('click', () => {
      state.pinned = focus;
      if (reducedMotion) map.jumpTo({ center, zoom: 14 });
      else map.easeTo({ center, zoom: 14, duration: 1200 });
      if (narrow()) toggleRanking(false);
    });
    return el('li', {}, button);
  }));
}

function toggleRanking(open) {
  $('ranking').hidden = !open;
  $('ranking-button').setAttribute('aria-expanded', open);
  state.notesStale = true;
  if (open) drawRanking();
}

// ---------- Trams en direct ----------

async function refresh() {
  try {
    const payload = await api('vehicles');
    clockOffset = payload.now - Date.now() / 1000;
    const now = serverTime();
    const next = new Map();
    for (const v of payload.vehicles) {
      if (state.lines.get(v.line)?.mode !== 'tram') continue;
      const previous = state.vehicles.get(v.id);
      v.follower = v.motion && follow(state.lines.get(v.line), v.motion, previous?.follower, reducedMotion, now);
      v.color = rgb(state.lines.get(v.line).color);
      next.set(v.id, v);
    }
    state.vehicles = next;
    say(null);
  } catch (error) {
    console.error(error);
    say('Positions en direct indisponibles. Le relief, lui, reste valable.');
  }
}

function moveTrams(elapsed) {
  const now = serverTime();
  ridges.trams = [];
  for (const v of state.vehicles.values()) {
    let point = [v.lon, v.lat];
    let { bearing } = v;
    if (v.follower) {
      v.follower.advance(now, elapsed);
      ({ point, bearing } = v.follower.place());
    }
    v.place = ridges.local(point);
    v.z = ridges.heightAt(...v.place);
    if (state.line && v.line !== state.line) { v.place = null; continue; }
    const [x, y] = v.place;
    const line = state.lines.get(v.line);
    ridges.trams.push({
      x, y, z: v.z, color: v.color, length: v.model?.length ?? (line?.vehicle === 'bustram' ? 12.2 : 38),
      angle: (((bearing ?? 0) - 90) * Math.PI) / 180,
    });
  }
}

function say(text) {
  $('message').hidden = !text;
  $('message').textContent = text ?? '';
}

// ---------- Animation ----------

let last = performance.now();
let animation = 0;
const toward = (from, to, rate, elapsed) => (reducedMotion ? to : from + (to - from) * (1 - Math.exp(-rate * elapsed)));

function startLoop() {
  if (!pageShown() || animation) return;
  last = performance.now();
  animation = requestAnimationFrame(frame);
}

function frame(time) {
  animation = 0;
  if (!pageShown()) return;
  const elapsed = Math.min(1, (time - last) / 1000);
  last = time;
  if (state.playing) {
    state.wanted += ((DAY_END - DAY_START) * elapsed) / PLAY_S;
    if (state.wanted >= DAY_END) { state.wanted = DAY_END; play(false); }
  }
  const now = currentHour();
  if (state.live) state.wanted = now;
  $('now').style.left = `${(100 * (now - DAY_START)) / (DAY_END - DAY_START)}%`;
  const hour = state.playing ? state.wanted : toward(state.hour ?? state.wanted, state.wanted, 9, elapsed);
  const settled = Math.abs(hour - state.wanted) < 0.004 ? state.wanted : hour;
  if (state.hour === null || Math.abs(settled - state.hour) > 1e-4 || clockText(settled) !== $('clock').textContent) showHour(settled);

  // Le classement suit l'heure dès qu'elle se pose, sauf si quelqu'un est en train de le parcourir.
  if (!$('ranking').hidden && settled === state.wanted && !state.playing
    && state.ranked !== clockText(settled) && !$('ranking').matches(':hover, :focus-within')) drawRanking();

  state.rise = toward(state.rise, 1, 2.2, elapsed);
  state.flatness = toward(state.flatness, state.mode === 'heat' ? 1 : 0, 4, elapsed);
  state.ramp = state.ramp.map((c, i) => c.map((v, k) => toward(v, state.rampWanted[i][k], 5, elapsed)));
  state.tramsShown = Math.abs(state.hour - now) < TRAMS_SHOWN_H;
  $('live').hidden = state.live;

  const perPixel = (40_075_016 * Math.cos((CENTRE[1] * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
  const tall = Math.min(230, innerHeight * (narrow() ? 0.2 : 0.27)) * perPixel * state.rise;
  const { view } = ridges;
  Object.assign(view, {
    flatness: state.flatness,
    tall: Math.max(0.5, tall * (1 - state.flatness)),
    width: Math.max(7 - 4 * state.flatness, (4.2 - 3.5 * state.flatness) * perPixel),
    tramWidth: Math.max(7, 4.2 * perPixel),
    ramp: state.ramp,
    tramScale: Math.max(1.3, (17 * perPixel) / 40),
    tramOpacity: toward(view.tramOpacity, state.tramsShown ? 1 : 0, 6, elapsed),
  });
  moveTrams(elapsed);
  map.triggerRepaint();
  animation = requestAnimationFrame(frame);
}

function play(on) {
  state.playing = on;
  if (on) toggleRanking(false);
  $('play').textContent = on ? 'Mettre en pause' : 'Dérouler la journée';
  if (!on) return;
  state.live = false;
  state.pinned = null;
  if (state.wanted > DAY_END - 0.5) state.wanted = DAY_START;
}

// ---------- Démarrage ----------

function bindControls() {
  $('time').addEventListener('input', (event) => {
    play(false);
    state.live = false;
    state.wanted = Number(event.target.value) / 60;
  });
  $('live').addEventListener('click', () => { play(false); state.live = true; });
  $('play').addEventListener('click', () => play(!state.playing));
  $('ranking-button').addEventListener('click', () => toggleRanking($('ranking').hidden));
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { state.pinned = null; toggleRanking(false); }
  });
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  }
  const trams = [...state.lines.values()]
    .filter((l) => l.mode === 'tram')
    .sort((a, b) => a.id.localeCompare(b.id, 'fr', { numeric: true }));
  for (const line of trams) {
    const button = el('button', { type: 'button', title: line.longName }, line.name);
    button.dataset.line = line.id;
    button.setAttribute('aria-label', `Isoler la ligne ${line.name}`);
    button.style.setProperty('--line', line.color);
    button.addEventListener('click', () => {
      setLine(state.line === line.id ? null : line.id);
      if (!$('ranking').hidden) drawRanking();
    });
    $('lines').append(button);
  }
  for (const hour of [6, 9, 12, 15, 18, 21, 24]) {
    const tick = el('span', {}, `${hour === 24 ? 0 : hour} h`);
    tick.style.left = `${(100 * (hour - DAY_START)) / (DAY_END - DAY_START)}%`;
    $('ticks').append(tick);
  }
  if (matchMedia('(hover: hover)').matches) {
    map.on('mousemove', ({ point }) => {
      state.hover = pick([point.x, point.y], 16);
      map.getCanvas().style.cursor = state.hover ? 'pointer' : '';
    });
    map.on('mouseout', () => { state.hover = null; });
  }
  map.on('click', ({ point }) => { state.pinned = pick([point.x, point.y], 26); });
  map.on('move', () => { state.notesStale = true; });
  map.on('render', drawNotes);
}

function describeDay({ date, day }) {
  const text = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .format(new Date(`${date}T12:00:00Z`));
  $('day').textContent = day && !text.startsWith(day.toLowerCase()) ? `${text}, ${day.toLowerCase()}` : text;
}

async function start() {
  try {
    const loaded = new Promise((resolve) => { map.once('style.load', resolve); });
    const [network, relief] = await Promise.all([api('network'), api('relief'), loaded]);
    await breathe();
    state.relief = relief;
    for (const line of network.lines) state.lines.set(line.id, line);
    const { bands } = relief;
    state.knots = [bands[0], ...bands.slice(1).map((end, i) => (bands[i] + end) / 2), bands.at(-1)];
    state.daylight = daylight(relief.date);
    describeDay(relief);
    map.setPadding(narrow() ? { top: 70, bottom: 190 } : { top: 100, bottom: 110 });
    document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    document.querySelector('.maplibregl-ctrl-attrib')?.removeAttribute('open');
    addLayers();
    state.middles = relief.sections.map((_, i) => {
      const own = ridges.points.filter((p) => p.section === i);
      const { x, y } = own[Math.floor(own.length / 2)];
      return [x, y];
    });
    state.stopPlaces = relief.stops.map(({ lon, lat }) => ridges.local([lon, lat]));
    setSun(firstSun);
    setLine(state.lines.has(kept.line) ? kept.line : null);
    showHour(asked ? state.wanted : currentHour());
    bindControls();
    if (state.line) setLine(state.line); // les boutons viennent d'être créés
    const mode = new URLSearchParams(location.search).get('mode');
    setMode(mode === 'chaleur' || (!mode && kept.mode === 'heat') ? 'heat' : 'relief');
    if (kept.camera) map.jumpTo(kept.camera);
    remember(() => ({
      hour: state.live ? null : state.wanted,
      sun: state.sun,
      mode: state.mode,
      line: state.line,
      camera: { center: map.getCenter().toArray(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() },
    }));
    const onShow = () => {
      if (!pageShown()) return;
      map.resize();
      startLoop();
    };
    document.addEventListener('prerenderingchange', onShow, { once: true });
    document.addEventListener('visibilitychange', onShow);
    everyVisible(REFRESH_MS, refresh);
    whenVisible(onShow);
  } catch (error) {
    console.error(error);
    say('La maquette n’a pas pu se charger. Vérifiez la connexion, puis rechargez la page.');
  }
}

start();
