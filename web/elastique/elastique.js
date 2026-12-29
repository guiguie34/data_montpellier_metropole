import { DAY_END, DAY_START, clockText, serviceHour } from '../clock.js';
import { askedStop, breathe, pageShown, recall, remember, setStop, whenVisible } from '../nav.js';
import { Drawing, unfold } from './draw.js';
import { Journeys } from './journeys.js';
import { REACH, SHEET, Sheet } from './sheet.js';
import { Track, supports, trackTime } from './tracks.js';

// Dix minutes par teinte, du départ (clair) à plus de 70 minutes (sombre).
const RAMP = ['#f7f3a8', '#d3e48f', '#a3cf83', '#6fb57d', '#3f9678', '#20756e', '#12545c', '#0f3f4b'];
const INK = '#0b2a33';
const PLAY_S = 30;
const GOAL_MIN = 30;
const STIFFNESS = 70; // la feuille revient comme un ressort, avec un léger dépassement
const DAMPING = 11.5;

const $ = (id) => document.getElementById(id);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const colors = { ramp: RAMP.map(rgb), ink: rgb(INK), beyond: rgb(INK) };
const white = [1, 1, 1];

const asked = new URLSearchParams(location.search);
const kept = recall();
const state = {
  origin: null, // { x, y, name, station }
  hour: Number(asked.get('h')) || kept.hour || null,
  live: !asked.get('h') && !kept.hour,
  tramOnly: asked.has('trams') || Boolean(kept.tramOnly),
  wait: asked.has('attente') || Boolean(kept.wait), // compter l'attente moyenne au départ, ou partir juste à temps
  pull: asked.has('vraie') || kept.pull === 0 ? 0 : 1,
  round: 0, // part d'anneaux ronds, qui suit l'étirement en douceur
  minutes: null,
  playing: false,
  street: [], // points de rue du trajet en bus
  route: null, // rangs des points du trajet mis en avant
  hover: null, // arrêts sous le pointeur, puis choisi d'un clic
  chosen: null,
  view: { x: 0, y: 0, scale: 0.05, width: 1, height: 1, ratio: 1 },
};
let stations, lines, journeys, sheet, drawing, strokes;
let tracks; // voies de tram ; `offset` : rang de leur premier point dans les tableaux ci-dessous
let stops; // rang du premier arrêt
let streets; // rang de la réserve où le trajet en bus pose ses points
const STREETS = 1500;
const busTracks = new Map(); // tracés des lignes de bus, préparés à la demande
let local; // [longitude, latitude] en mètres
// Positions affichées et visées, et vitesses : la feuille, puis les voies, puis les arrêts.
let shown, target, speed;
let moving = false;
let dirty = true;

// ---------- Calcul ----------

function compute() {
  state.minutes = journeys.minutes(state.origin.x, state.origin.y, state.hour, state.tramOnly, state.wait);
  sheet.stretch(state.origin, state.minutes);
  aim();
  const within = state.minutes.filter((m, i) => m < GOAL_MIN && counted(i)).length;
  $('count').replaceChildren(
    Object.assign(document.createElement('b'), { textContent: `${within} arrêts` }),
    ` sur ${stations.filter((_, i) => counted(i)).length} à moins de ${GOAL_MIN} minutes, ${state.wait ? 'attente au départ comprise' : 'en partant juste à temps pour le tram ou le bus'}.`,
  );
  if (document.activeElement !== $('clock')) $('clock').value = clockText(state.hour);
  state.shownClock = clockText(state.hour);
  $('time').value = Math.round(state.hour * 60);
  $('time').setAttribute('aria-valuetext', clockText(state.hour));
  $('needle').style.left = `${(100 * (state.hour - DAY_START)) / (DAY_END - DAY_START)}%`;
  $('now').hidden = state.live;
  showNote();
}

const served = (id) => new Set(journeys.patterns.filter((p) => p.line === id).flatMap((p) => p.stops));
const counted = (i) => !state.tramOnly || stations[i].tram;

/** Nouvelle forme à atteindre pour chaque point de la feuille. */
function aim() {
  for (let n = 0; n < sheet.times.length; n += 1) {
    const [x, y, time] = sheet.place(sheet.true[2 * n], sheet.true[2 * n + 1], state.pull);
    target[4 * n] = x; target[4 * n + 1] = y; target[4 * n + 2] = time;
  }
  // Voies et arrêts ne passent pas par la feuille : direction réelle, distance égale au temps.
  const { origin, minutes, pull } = state;
  const put = (n, { x, y }, time) => {
    const reach = Math.hypot(x - origin.x, y - origin.y) || 1;
    const scale = 1 - pull + (pull * time * REACH) / reach;
    target[4 * n] = origin.x + (x - origin.x) * scale;
    target[4 * n + 1] = origin.y + (y - origin.y) * scale;
  };
  for (const { points, offset } of tracks) points.forEach((p, i) => put(offset + i, p, trackTime(p, origin, minutes)));
  stations.forEach((s, i) => put(stops + i, s, minutes[i]));
  state.street.forEach((p, i) => put(streets + i, p, trackTime(p, origin, minutes)));
  moving = true;
}

function relax(elapsed) {
  if (reducedMotion) { shown.set(target); moving = false; return; }
  const steps = Math.ceil(elapsed / 0.012);
  const dt = elapsed / steps;
  let energy = 0;
  for (let step = 0; step < steps; step += 1) {
    energy = 0;
    for (let i = 0; i < shown.length; i += 1) {
      const gap = target[i] - shown[i];
      speed[i] += (STIFFNESS * gap - DAMPING * speed[i]) * dt;
      shown[i] += speed[i] * dt;
      energy = Math.max(energy, Math.abs(gap), Math.abs(speed[i]) * 0.1);
    }
  }
  if (energy < 0.5) { shown.set(target); speed.fill(0); moving = false; }
}

const place = (n) => [shown[4 * n], shown[4 * n + 1]];

/** Traits entre des points déjà placés, donnés par leurs rangs. */
function joined(ranks) {
  const ends = new Float32Array(4 * Math.max(0, ranks.length - 1));
  for (let i = 1; i < ranks.length; i += 1) ends.set([...place(ranks[i - 1]), ...place(ranks[i])], 4 * (i - 1));
  return ends;
}

/** Envoie à la carte graphique tout ce qui vient de bouger. */
function send() {
  drawing.setWarp(shown.subarray(0, 4 * sheet.times.length));
  for (const track of tracks) drawing.fill(track.lines, joined(track.ranks));
  sendRoute();
  dirty = true;
}

function sendRoute() {
  const { origin, route } = state;
  if (!route) { drawing.fill(drawing.route, new Float32Array(0)); return; }
  const first = new Float32Array([origin.x, origin.y, ...place(route[0])]);
  const rest = joined(route);
  const ends = new Float32Array(4 + rest.length);
  ends.set(first);
  ends.set(rest, 4);
  drawing.fill(drawing.route, ends);
}

/** Plus court morceau de tracé entre deux arrêts ; null s'il ferait un détour invraisemblable. */
function shortest(candidates, from, to) {
  let best = null;
  for (const track of candidates) {
    const ranks = track.between(from, to);
    if (ranks && (!best || ranks.length < best.ranks.length)) best = { track, ranks };
  }
  if (!best) return null;
  const [a, b] = [stations[from], stations[to]];
  const drawn = best.ranks.reduce((sum, k, i) => {
    if (!i) return 0;
    const [p, q] = [best.track.points[best.ranks[i - 1]], best.track.points[k]];
    return sum + Math.hypot(p.x - q.x, p.y - q.y);
  }, 0);
  return drawn > 3 * Math.hypot(a.x - b.x, a.y - b.y) + 500 ? null : best;
}

function busTrack(id) {
  if (!busTracks.has(id)) {
    busTracks.set(id, lines.get(id).paths.map((path) => new Track(id, path.map(local), stations, served(id))));
  }
  return busTracks.get(id);
}

/** Le trajet, point par point : le long de la voie ou des rues, tout droit à pied. */
function traceRoute(legs, goal) {
  const ranks = [];
  state.street = [];
  for (const { line, stops: called } of legs) {
    ranks.push(stops + called[0]);
    const tram = line && lines.get(line).mode === 'tram';
    const candidates = !line ? [] : tram ? tracks.filter((track) => track.line === line) : busTrack(line);
    for (let i = 1; i < called.length; i += 1) {
      const found = shortest(candidates, called[i - 1], called[i]);
      if (found && tram) ranks.push(...found.ranks.map((k) => found.track.offset + k));
      else if (found && state.street.length + found.ranks.length < STREETS) {
        for (const k of found.ranks) {
          ranks.push(streets + state.street.length);
          state.street.push(found.track.points[k]);
        }
      }
      ranks.push(stops + called[i]);
    }
  }
  state.route = ranks.length ? ranks : [stops + goal];
  // Les points de rue rejoignent la ville là où elle en est de son mouvement.
  const wasMoving = moving;
  aim();
  moving = wasMoving;
  state.street.forEach(({ from, to, share }, i) => {
    for (let k = 0; k < 2; k += 1) {
      const n = 4 * (streets + i) + k;
      const [a, b] = [4 * (stops + from) + k, 4 * (stops + to) + k];
      const between = (values) => values[a] * (1 - share) + values[b] * share;
      shown[n] = target[n] + between(shown) - between(target);
      speed[n] = between(speed);
    }
  });
}

/** Position affichée d'un point réel, lue sur la feuille en mouvement. */
function warped(x, y) {
  const column = Math.max(0, Math.min(sheet.columns - 1.001, (x - SHEET.west) / SHEET.step));
  const row = Math.max(0, Math.min(sheet.rows - 1.001, (y - SHEET.north) / SHEET.step));
  const n = 4 * (Math.floor(row) * sheet.columns + Math.floor(column));
  const [u, v] = [column % 1, row % 1];
  const below = n + 4 * sheet.columns;
  return [0, 1].map((k) => (shown[n + k] * (1 - u) + shown[n + 4 + k] * u) * (1 - v)
    + (shown[below + k] * (1 - u) + shown[below + 4 + k] * u) * v);
}

const toScreen = ([x, y]) => {
  const { view } = state;
  return [(x - view.x) * view.scale + view.width / 2, (y - view.y) * view.scale + view.height / 2];
};
const toPlace = (px, py) => {
  const { view } = state;
  return [(px - view.width / 2) / view.scale + view.x, (py - view.height / 2) / view.scale + view.y];
};

// ---------- Départ et heure ----------

function setOrigin(x, y, station = null) {
  const inside = (v, low, high) => Math.max(low + 600, Math.min(high - 600, v));
  const place = { x: inside(x, SHEET.west, SHEET.east), y: inside(y, SHEET.north, SHEET.south) };
  const nearest = station ?? stations.reduce((best, s) => (
    Math.hypot(s.x - place.x, s.y - place.y) < Math.hypot(best.x - place.x, best.y - place.y) ? s : best));
  state.origin = { ...place, station, name: station ? station.name : `Près de ${nearest.name}` };
  if (document.activeElement !== $('origin')) $('origin').value = state.origin.name;
  compute();
}

function setHour(hour) {
  state.hour = Math.max(DAY_START, Math.min(DAY_END, hour));
  compute();
}

/** La journée vue de ce départ, calculée par petits bouts pour ne pas gêner l'animation. */
let profileRun = 0;
function drawProfile() {
  profileRun += 1;
  const run = profileRun;
  const { x, y } = state.origin;
  const heights = [];
  const count = 40;
  const total = stations.filter((_, i) => counted(i)).length;
  const next = () => {
    if (run !== profileRun) return;
    for (let k = 0; k < 4 && heights.length <= count; k += 1) {
      const hour = DAY_START + ((DAY_END - DAY_START) * heights.length) / count;
      const minutes = journeys.minutes(x, y, hour, state.tramOnly, state.wait);
      heights.push(minutes.filter((m, i) => m < GOAL_MIN && counted(i)).length / total);
    }
    if (heights.length <= count) { setTimeout(next, 0); return; }
    const peak = Math.max(...heights, 0.01);
    const path = heights.map((h, i) => `L${(1000 * i) / count},${(100 - (96 * h) / peak).toFixed(1)}`).join('');
    $('profile').firstElementChild.setAttribute('d', `M0,100${path}L1000,100Z`);
  };
  setTimeout(next, 60);
}

// ---------- Repères ----------

const pen = $('marks').getContext('2d');

function halo(text, x, y, color = INK, around = 'rgba(247,243,190,0.9)') {
  pen.lineJoin = 'round';
  pen.strokeStyle = around;
  pen.lineWidth = 4;
  pen.strokeText(text, x, y);
  pen.fillStyle = color;
  pen.fillText(text, x, y);
}

function drawMarks() {
  const { view, origin } = state;
  pen.setTransform(view.ratio, 0, 0, view.ratio, 0, 0);
  pen.clearRect(0, 0, view.width, view.height);
  const taken = [];
  const free = (box) => {
    if (box[0] < 4 || box[1] < 4 || box[2] > view.width - 4 || box[3] > view.height - 4) return false;
    if (taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1])) return false;
    taken.push(box);
    return true;
  };

  const at = toScreen([origin.x, origin.y]);
  taken.push([at[0] - 16, at[1] - 16, at[0] + 16, at[1] + 16]);

  // Une cote par anneau de dix minutes, comme les profondeurs d'une carte marine.
  pen.textBaseline = 'middle';
  pen.textAlign = 'center';
  pen.font = '640 15px Archivo';
  for (const turn of [-Math.PI / 2, 0, Math.PI / 2, Math.PI]) {
    for (let time = 10; time <= 70; time += 10) {
      const flat = warped(...sheet.atTime(turn, time));
      const ring = [origin.x + Math.cos(turn) * time * REACH, origin.y + Math.sin(turn) * time * REACH];
      const [x, y] = toScreen(flat.map((v, k) => v + (ring[k] - v) * state.round));
      const label = `${time} min`;
      const half = pen.measureText(label).width / 2 + 5;
      if (free([x - half, y - 11, x + half, y + 11])) {
        const dark = time >= 40;
        halo(label, x, y, dark ? '#f6f4c4' : INK, dark ? 'rgba(11,42,51,0.85)' : 'rgba(247,243,190,0.9)');
      }
    }
  }

  const zoomed = view.scale > 0.11;
  stations.forEach((s, i) => {
    s.at = toScreen(place(stops + i));
    const [x, y] = s.at;
    s.visible = counted(i) && x > -20 && y > -20 && x < view.width + 20 && y < view.height + 20;
    if (!s.visible) return;
    pen.beginPath();
    pen.arc(x, y, s.tram ? 3.2 : zoomed ? 2.4 : 1.4, 0, 7);
    pen.fillStyle = s.tram ? '#fff' : INK;
    pen.fill();
    if (s.tram) { pen.strokeStyle = INK; pen.lineWidth = 1.4; pen.stroke(); }
  });

  pen.textAlign = 'left';
  pen.font = '560 13px Archivo';
  for (const s of byImportance) {
    if (!s.visible || (!s.tram && !zoomed) || s === origin.station) continue;
    const [x, y] = s.at;
    const width = s.width ??= pen.measureText(s.name).width;
    if (free([x - 5, y - 9, x + 10 + width, y + 9])) {
      const dark = state.minutes[s.index] >= 45;
      halo(s.name, x + 8, y, dark ? '#f6f4c4' : INK, dark ? 'rgba(11,42,51,0.8)' : 'rgba(247,243,190,0.85)');
    }
  }

  // Le départ : la poignée que l'on attrape.
  pen.beginPath(); pen.arc(...at, 13, 0, 7); pen.fillStyle = INK; pen.fill();
  pen.strokeStyle = '#fff'; pen.lineWidth = 2.5; pen.stroke();
  pen.beginPath(); pen.arc(...at, 4, 0, 7); pen.fillStyle = '#fff'; pen.fill();
  placeNote();
}

let byImportance = [];

// ---------- Trajet vers un arrêt ----------

const focus = () => state.hover ?? state.chosen;

function showNote() {
  const i = focus();
  const note = $('note');
  note.hidden = i === null;
  dirty = true;
  if (i === null) { state.route = null; state.street = []; sendRoute(); return; }
  const legs = journeys.path(state.origin.x, state.origin.y, state.hour, state.tramOnly, state.wait, i, state.minutes[i]);
  const rides = legs.filter((leg) => leg.line).map(({ line }) => {
    const { mode, vehicle, name } = lines.get(line);
    return mode === 'tram' && vehicle !== 'bustram' ? `tram ${name}` : `bus ${name}`;
  }).filter((ride, k, all) => ride !== all[k - 1]);
  const [value, name, detail] = note.children;
  value.textContent = `${Math.round(state.minutes[i])} min`;
  name.textContent = stations[i].name;
  detail.textContent = rides.length ? `${state.wait ? 'Attente comprise' : 'Sans attente au départ'} : ${rides.join(', puis ')}` : 'À pied';
  note.classList.toggle('fixed', state.hover === null);
  traceRoute(legs, i);
  sendRoute();
}

function placeNote() {
  const i = focus();
  if (i === null) return;
  const { at } = stations[i];
  const note = $('note');
  const { width, height } = state.view;
  const x = at[0] + 16 + note.offsetWidth > width - 8 ? at[0] - 16 - note.offsetWidth : at[0] + 16;
  const y = Math.max(8, Math.min(height - note.offsetHeight - 8, at[1] - note.offsetHeight / 2));
  note.style.transform = `translate(${Math.max(8, x)}px, ${y}px)`;
}

function stationNear(x, y, reach) {
  let best = null;
  stations.forEach((s, i) => {
    if (!s.visible) return;
    const gap = Math.hypot(s.at[0] - x, s.at[1] - y) - (s.tram ? 3 : 0);
    if (gap < reach) { reach = gap; best = i; }
  });
  return best;
}

// ---------- Gestes ----------

function bindStage() {
  const stage = $('stage');
  const pointers = new Map();
  let gesture = null; // 'origin', 'pan' ou 'pinch'
  let travelled = 0;
  const local = (event) => {
    const box = stage.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const onPin = ([x, y], reach) => {
    const at = toScreen([state.origin.x, state.origin.y]);
    return Math.hypot(at[0] - x, at[1] - y) < reach;
  };
  const zoom = (x, y, factor) => {
    const [px, py] = toPlace(x, y);
    const { view } = state;
    view.scale = Math.max(0.012, Math.min(0.6, view.scale * factor));
    view.x = px - (x - view.width / 2) / view.scale;
    view.y = py - (y - view.height / 2) / view.scale;
    dirty = true;
  };

  stage.addEventListener('pointerdown', (event) => {
    if (event.target.closest('#note, a')) return;
    const at = local(event);
    pointers.set(event.pointerId, at);
    stage.setPointerCapture(event.pointerId);
    if (pointers.size === 2) gesture = 'pinch';
    else {
      gesture = onPin(at, event.pointerType === 'mouse' ? 20 : 34) ? 'origin' : 'pan';
      travelled = 0;
    }
  });
  stage.addEventListener('pointermove', (event) => {
    const at = local(event);
    const before = pointers.get(event.pointerId);
    if (!before) {
      if (event.pointerType !== 'mouse' || event.target.closest('#note, a')) return;
      const pin = onPin(at, 20);
      stage.style.cursor = pin ? 'grab' : 'default';
      const found = pin ? null : stationNear(...at, 14);
      if (found !== state.hover) { state.hover = found; showNote(); }
      return;
    }
    travelled += Math.hypot(at[0] - before[0], at[1] - before[1]);
    if (gesture === 'pinch' && pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== event.pointerId)[1];
      const gap = (p) => Math.hypot(p[0] - other[0], p[1] - other[1]);
      zoom(...other, gap(at) / Math.max(1, gap(before)));
    } else if (gesture === 'origin' && travelled > 4) {
      stage.style.cursor = 'grabbing';
      state.hover = null; state.chosen = null;
      state.pending = toPlace(...at);
    } else if (gesture === 'pan') {
      state.view.x -= (at[0] - before[0]) / state.view.scale;
      state.view.y -= (at[1] - before[1]) / state.view.scale;
      dirty = true;
    }
    pointers.set(event.pointerId, at);
  });
  const end = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    if (gesture === 'origin') { flushOrigin(); drawProfile(); stage.style.cursor = ''; }
    if (gesture === 'pan' && travelled < 6 && event.type === 'pointerup') {
      state.hover = null;
      state.chosen = stationNear(...local(event), event.pointerType === 'mouse' ? 14 : 26);
      showNote();
    }
    gesture = pointers.size ? 'pan' : null;
    travelled = 99;
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('pointerleave', () => { if (state.hover !== null) { state.hover = null; showNote(); } });
  stage.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoom(...local(event), Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)));
  }, { passive: false });
}

/** Un seul calcul par image, même si le pointeur envoie dix positions. */
function flushOrigin() {
  if (!state.pending) return;
  const [x, y] = state.pending;
  state.pending = null;
  setOrigin(x, y);
  setStop(null);
}

function leaveFrom(station) {
  state.hover = null;
  state.chosen = null;
  setOrigin(station.x, station.y, station);
  setStop(station.name);
  centre();
  drawProfile();
}

function press(attribute, value) {
  for (const button of document.querySelectorAll(`[${attribute}]`)) {
    button.setAttribute('aria-pressed', button.getAttribute(attribute) === value);
  }
}

function bindControls() {
  const names = [...new Set(stations.map((s) => s.name))].sort((a, b) => a.localeCompare(b, 'fr'));
  $('stations').append(...names.map((value) => Object.assign(document.createElement('option'), { value })));
  const input = $('origin');
  const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const apply = () => {
    const wanted = plain(input.value);
    const found = wanted && (stations.find((s) => plain(s.name) === wanted) ?? stations.find((s) => plain(s.name).startsWith(wanted)));
    if (found) { input.blur(); leaveFrom(found); }
    input.value = state.origin.name;
  };
  input.addEventListener('focus', () => { input.value = ''; });
  input.addEventListener('blur', () => { input.value = state.origin.name; });
  input.addEventListener('input', () => { if (names.includes(input.value)) apply(); });
  input.addEventListener('keydown', (event) => { if (event.key === 'Enter') apply(); });

  for (const button of document.querySelectorAll('[data-pull]')) {
    button.addEventListener('click', () => { state.pull = Number(button.dataset.pull); press('data-pull', button.dataset.pull); aim(); });
  }
  for (const button of document.querySelectorAll('[data-tram]')) {
    button.addEventListener('click', () => {
      state.tramOnly = Boolean(button.dataset.tram);
      state.hover = null;
      state.chosen = null;
      press('data-tram', button.dataset.tram);
      compute();
      drawProfile();
    });
  }
  for (const button of document.querySelectorAll('[data-wait]')) {
    button.addEventListener('click', () => {
      state.wait = Boolean(button.dataset.wait);
      press('data-wait', button.dataset.wait);
      compute();
      drawProfile();
    });
  }
  $('time').addEventListener('input', (event) => { play(false); state.live = false; setHour(event.target.value / 60); });
  const chooseHour = (hour) => { play(false); state.live = false; setHour(hour); };
  for (const button of document.querySelectorAll('[data-step]')) {
    button.addEventListener('click', () => {
      const step = Number(button.dataset.step) / 60;
      // Au quart d'heure suivant ou précédent, plutôt que 17:47 puis 18:02.
      chooseHour(step > 0 ? Math.floor(state.hour * 4 + 1.001) / 4 : Math.ceil(state.hour * 4 - 1.001) / 4);
    });
  }
  const clock = $('clock');
  clock.addEventListener('focus', () => clock.select());
  clock.addEventListener('blur', () => { clock.value = clockText(state.hour); });
  clock.addEventListener('input', () => { if (/^\d{1,2}\s*[:h]\s*\d{2}$|^\d{4}$/i.test(clock.value.trim())) chooseHour(readHour(clock.value)); });
  clock.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const hour = readHour(clock.value);
    if (hour !== null) chooseHour(hour);
    clock.blur();
  });
  $('play').addEventListener('click', () => play(!state.playing));
  $('now').addEventListener('click', () => { play(false); state.live = true; setHour(serviceHour(Date.now())); });
  $('note').querySelector('button').addEventListener('click', () => leaveFrom(stations[state.chosen]));
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.chosen !== null) { state.chosen = null; showNote(); }
  });
  for (const hour of [6, 9, 12, 15, 18, 21, 24]) {
    const tick = Object.assign(document.createElement('span'), { textContent: `${hour % 24} h` });
    tick.style.left = `${(100 * (hour - DAY_START)) / (DAY_END - DAY_START)}%`;
    $('ticks').append(tick);
  }
  press('data-pull', String(state.pull));
  press('data-tram', state.tramOnly ? '1' : '');
  press('data-wait', state.wait ? '1' : '');
}

/** « 8:30 », « 8h30 », « 0830 » ou « 8 » ; null si ce n'est pas une heure. */
function readHour(text) {
  const found = text.trim().match(/^(\d{1,2})(?:\s*[:h]?\s*(\d{2}))?\s*h?$/i);
  if (!found || found[1] > 24 || (found[2] ?? 0) > 59) return null;
  const hour = Number(found[1]) + Number(found[2] ?? 0) / 60;
  return hour < 1 ? hour + 24 : hour; // minuit et demi appartient à la soirée
}

function play(on) {
  state.playing = on;
  $('play').textContent = on ? 'Mettre en pause' : 'Dérouler la journée';
  if (!on) return;
  state.live = false;
  if (state.hour > DAY_END - 0.5) state.hour = DAY_START;
}

// ---------- Affichage ----------

/** Cadre le départ pour voir un peu plus de 40 minutes autour. */
function centre() {
  const { view, origin } = state;
  view.scale = Math.min(view.width, view.height) / 2 / (REACH * 43);
  view.x = origin.x;
  view.y = origin.y;
  dirty = true;
}

/** Cadrage de l'ouverture : celui de la dernière visite, sauf si un autre arrêt a été choisi depuis. */
function open() {
  centre();
  if (kept.view && !kept.moved) Object.assign(state.view, kept.view);
}

function resize() {
  const { view } = state;
  const box = $('stage').getBoundingClientRect();
  Object.assign(view, { width: box.width, height: box.height, ratio: Math.min(2, devicePixelRatio || 1) });
  for (const canvas of [$('city'), $('marks')]) {
    canvas.width = Math.round(box.width * view.ratio);
    canvas.height = Math.round(box.height * view.ratio);
  }
  dirty = true;
}

function render() {
  const { view } = state;
  const zoom = Math.sqrt(view.scale / 0.06);
  const thick = Math.max(0.75, Math.min(2.6, zoom));
  drawing.render(view, [state.origin.x, state.origin.y, REACH, state.round], colors, [
    { lines: strokes.minor, width: 0.8 * thick, color: white, own: 0, strength: Math.min(1, view.scale / 0.07) },
    { lines: strokes.medium, width: 1.3 * thick, color: white, own: 0.15 },
    { lines: strokes.major, width: 2.1 * thick, color: white, own: 0.45 },
    ...tracks.map(({ lines: track }) => ({ lines: track, width: 4.4 + 2 * thick, color: white, placed: true })),
    ...tracks.map(({ lines: track, color }) => ({ lines: track, width: 2.2 + 1.6 * thick, color, placed: true })),
    { lines: drawing.route, width: 9 + thick, color: white, placed: true },
    { lines: drawing.route, width: 5 + thick, color: colors.ink, placed: true },
  ]);
  drawMarks();
}

let last = performance.now();
let played = 0;
let animation = 0;

function startLoop() {
  if (!pageShown() || animation) return;
  last = performance.now();
  animation = requestAnimationFrame(frame);
}

function frame(time) {
  animation = 0;
  if (!pageShown()) return;
  const elapsed = Math.min(0.05, (time - last) / 1000);
  last = time;
  flushOrigin();
  if (state.playing) {
    state.hour = Math.min(DAY_END, state.hour + ((DAY_END - DAY_START) * elapsed) / PLAY_S);
    played += elapsed;
    if (played > 0.07) { played = 0; compute(); }
    if (state.hour >= DAY_END) { play(false); compute(); }
  } else if (state.live && clockText(serviceHour(Date.now())) !== state.shownClock) setHour(serviceHour(Date.now()));
  if (moving) {
    state.round = reducedMotion ? state.pull : state.round + (state.pull - state.round) * (1 - Math.exp(-7 * elapsed));
    relax(Math.max(elapsed, 0.001));
    if (!moving) state.round = state.pull;
    send();
  }
  if (dirty) { dirty = false; render(); }
  animation = requestAnimationFrame(frame);
}

async function start() {
  try {
    const load = async (path) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`${path} : ${response.status}`);
      return response.json();
    };
    const [network, times, city] = await Promise.all([
      load('/api/network'), load('/api/timetable'), load('city.json'), document.fonts.load('560 13px Archivo'),
    ]);
    const [lon, lat] = city.centre;
    const across = 111_320 * Math.cos((lat * Math.PI) / 180);
    local = ([a, b]) => [(a - lon) * across, (lat - b) * 111_320];
    lines = new Map(network.lines.map((line) => [line.id, line]));
    stations = times.stations.map((s, index) => {
      const [x, y] = local([s.lon, s.lat]);
      return { ...s, index, x, y, passages: 0 };
    });
    for (const [pattern] of times.trips) for (const stop of times.patterns[pattern].stops) stations[stop].passages += 1;
    byImportance = [...stations].sort((a, b) => b.passages - a.passages);
    await breathe();
    journeys = new Journeys(times, stations, (id) => lines.get(id).mode === 'tram');
    tracks = [];
    for (const line of network.lines.filter((l) => l.mode === 'tram')) {
      const color = rgb(line.color);
      for (const path of line.paths) {
        await breathe();
        tracks.push(Object.assign(new Track(line.id, path.map(local), stations, served(line.id)), { color }));
      }
    }
    await breathe();
    sheet = new Sheet(stations, supports(tracks));
    stops = sheet.times.length;
    for (const track of tracks) {
      track.offset = stops;
      track.ranks = track.points.map((_, i) => track.offset + i);
      stops += track.points.length;
    }
    streets = stops + stations.length;
    [shown, target, speed] = Array.from({ length: 3 }, () => new Float32Array(4 * (streets + STREETS)));
    await breathe();
    drawing = new Drawing($('city'), sheet, city);
    strokes = Object.fromEntries(['minor', 'medium', 'major'].map((kind) => [kind, drawing.lines(city[kind].map(unfold))]));
    for (const track of tracks) track.lines = drawing.lines();

    await breathe();
    bindControls();
    bindStage();
    new ResizeObserver(resize).observe($('stage'));
    resize();
    state.hour = Math.max(DAY_START, Math.min(DAY_END, state.hour ?? serviceHour(Date.now())));
    const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
    const matched = askedStop
      ? (stations.find((s) => s.name === askedStop)
        ?? stations.find((s) => plain(s.name) === plain(askedStop)))
      : null;
    // Le départ peut être un point quelconque de la ville, pas seulement un arrêt.
    const left = kept.origin && !kept.moved ? { ...kept.origin, station: stations.find((s) => s.name === kept.origin.stop) } : null;
    const first = matched ?? left ?? stations.find((s) => s.name === 'Comédie') ?? byImportance[0];
    if (matched) setStop(matched.name);
    // On ouvre sur la vraie carte, qui s'étire aussitôt à l'affichage (pas pendant un prérendu).
    const { pull } = state;
    state.pull = 0;
    setOrigin(first.x, first.y, first === left ? left.station : first);
    shown.set(target);
    send();
    open();
    render();
    dirty = false;
    state.pull = pull;
    $('message').hidden = true;
    remember(() => ({
      hour: state.live ? null : state.hour,
      tramOnly: state.tramOnly,
      wait: state.wait,
      pull: state.pull,
      origin: { x: state.origin.x, y: state.origin.y, stop: state.origin.station?.name },
      view: { x: state.view.x, y: state.view.y, scale: state.view.scale },
    }));
    document.addEventListener('visibilitychange', () => { if (pageShown()) startLoop(); });
    whenVisible(() => {
      resize();
      open();
      render();
      dirty = false;
      startLoop();
      setTimeout(() => { aim(); drawProfile(); }, reducedMotion ? 0 : 700);
    });
  } catch (error) {
    console.error(error);
    $('message').textContent = 'La carte n’a pas pu se charger. Vérifiez la connexion, puis rechargez la page.';
  }
}

start();
