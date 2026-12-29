import * as THREE from '../vendor/three/three.module.min.js';
import { MapControls } from '../vendor/three/MapControls.js';
import { tramDrawing } from '../drawings.js';
import { follow } from '../motion.js';
import { askedStop, everyVisible, pageShown, recall, remember, setStop } from '../nav.js';
import { badge, clock, crowdingGauge, el, eventNote, explained, note, refill, stopBlocks, today } from '../sheets.js';
import { EffectComposer } from '../vendor/three/postprocessing/EffectComposer.js';
import { OutputPass } from '../vendor/three/postprocessing/OutputPass.js';
import { RenderPass } from '../vendor/three/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/three/postprocessing/UnrealBloomPass.js';
import { air } from './air.js';
import { instant, localTime, mood, sunPosition } from './sun.js';
import { monuments, night } from './monuments.js';
import { City } from './tiles.js';
import { Tram, lightTrams } from './trams.js';
import { setSeason } from './trees.js';

const REFRESH_MS = 10_000;
const STOP_REACH = 1300; // m ; distance à laquelle le nom d'un arrêt s'affiche
const STOP_TOUCH = 20; // m ; un clic à cette distance d'un arrêt proche ouvre sa fiche
const FOLLOW_LEAN = 0.62; // rad depuis la verticale, au plus, pour suivre une rame
const DAY_SPEED = 1.2; // heures par seconde en déroulant la journée
const PLACES = {
  // [longitude, latitude, distance, direction du regard, inclinaison depuis le zénith]
  Comédie: [3.8797, 43.6087, 560, 325, 70],
  Opéra: [3.87897, 43.60825, 97, 231, 83],
  Écusson: [3.8767, 43.6110, 620, 15, 64],
  Peyrou: [3.8718, 43.6113, 560, 285, 73],
  Corum: [3.8818, 43.6137, 560, 205, 70],
  Gare: [3.8803, 43.6050, 540, 330, 70],
  Antigone: [3.8890, 43.6080, 760, 285, 73],
};

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const small = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
const kept = recall();
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const state = {
  day: kept.day ?? null, // jour et heure du soleil ; null : maintenant
  hour: kept.hour ?? null,
  playing: false,
  lines: new Map(),
  trams: new Map(), // id -> { vehicle, follower, model, label }
  stops: [],
  spots: new Map(), // nom simplifié -> vue, pour la recherche
  followed: null, // rame suivie
  visited: null, // arrêt dont la fiche est ouverte ; jamais en même temps qu'une rame
  flight: null,
  offset: 0, // écart entre l'horloge du serveur et celle du navigateur, en secondes
};

// ---------- Scène ----------

const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog('#ffffff', 900, 7000);
const camera = new THREE.PerspectiveCamera(38, 1, 4, 16_000);
const controls = new MapControls(camera, $('view'));
Object.assign(controls, {
  enableDamping: !calm, dampingFactor: 0.09, minDistance: 24, maxDistance: 3200,
  maxPolarAngle: 1.47, zoomToCursor: true, screenSpacePanning: false,
});

const sun = new THREE.DirectionalLight('#fff', 1);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(small ? 2048 : 4096);
const ambient = new THREE.HemisphereLight();
scene.add(sun, sun.target, ambient);

const sky = new THREE.Mesh(
  new THREE.SphereGeometry(14_000, 32, 20),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() },
      glow: { value: new THREE.Color() }, toward: { value: new THREE.Vector3() },
    },
    vertexShader: `varying vec3 vWay; void main() { vWay = normalize(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 zenith, horizon, glow, toward; varying vec3 vWay;
      void main() {
        vec3 way = normalize(vWay);
        vec3 color = mix(horizon, zenith, pow(clamp(way.y * 1.7, 0.0, 1.0), 0.6));
        float near = max(dot(way, toward), 0.0);
        color += glow * (pow(near, 14.0) * 0.18 + pow(near, 1400.0) * 1.6);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }),
);
sky.frustumCulled = false;
scene.add(sky);

// Halo des lumières la nuit. De jour, l'image est dessinée directement, sans surcoût.
const halo = small ? null : new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2 }));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.55, 0.5);
if (halo) for (const pass of [new RenderPass(scene, camera), bloom, new OutputPass()]) halo.addPass(pass);

function draw() {
  if (halo && city.shared.night.value > 0.15) {
    bloom.strength = 0.42 * city.shared.night.value;
    halo.render();
  } else renderer.render(scene, camera);
}

const city = new City({ small });
scene.add(city.group);
// Pendant un chargement, les ombres ne sont redessinées que de temps en temps.
city.onChange = () => {
  if (performance.now() - (shadow.asked ?? 0) < 700) return;
  shadow.asked = performance.now();
  shadow.stale = true;
};

function resize() {
  const { clientWidth: width, clientHeight: height } = $('view');
  renderer.setSize(width, height, false);
  halo?.setPixelRatio(renderer.getPixelRatio());
  halo?.setSize(width, height);
  camera.aspect = width / height;
  // Sur un écran en hauteur, on ouvre le champ pour garder la même largeur de ville.
  camera.fov = width < height ? 52 : 38;
  camera.updateProjectionMatrix();
  city.lampMaterial.uniforms.size.value = (renderer.getPixelRatio() * height) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / 2;
}
addEventListener('resize', resize);

// ---------- Soleil ----------

const shadow = { x: Infinity, z: 0, half: 1, sun: new THREE.Vector3() };
const toward = new THREE.Vector3(0, 1, 0);

/** Moment du soleil choisi, ou maintenant. */
function moment() {
  const now = localTime(Date.now());
  return { year: now.year, day: state.day ?? now.day, hour: state.hour ?? now.hour };
}

/** Part des fenêtres allumées selon l'heure : forte en soirée, presque nulle la nuit. */
function awake(hour) {
  const curve = [[0, 0.16], [2, 0.05], [5, 0.04], [7, 0.3], [9, 0.22], [17, 0.35], [19.5, 0.52], [22, 0.42], [24, 0.16]];
  const next = curve.findIndex(([h]) => h > hour);
  const [[h1, a], [h2, b]] = [curve[next - 1], curve[next]];
  return a + ((b - a) * (hour - h1)) / (h2 - h1);
}

function light() {
  const { year, day, hour } = moment();
  const { height, azimuth } = sunPosition(instant(year, day, hour));
  const tones = mood(height);
  // La nuit, une lune conventionnelle donne un peu de modelé.
  const isNight = height < -2;
  const [h, a] = [isNight ? 48 : Math.max(height, 1.2), isNight ? 150 : azimuth].map(THREE.MathUtils.degToRad);
  toward.set(Math.sin(a) * Math.cos(h), Math.sin(h), -Math.cos(a) * Math.cos(h));
  sun.color.copy(tones.sun);
  sun.intensity = tones.sunForce;
  ambient.color.copy(tones.sky);
  ambient.groundColor.copy(tones.floor);
  ambient.intensity = tones.skyForce;
  renderer.toneMappingExposure = THREE.MathUtils.lerp(1.04, 1.1, tones.night);
  scene.fog.color.copy(tones.horizon);
  const { zenith, horizon, glow, toward: way } = sky.material.uniforms;
  zenith.value.copy(tones.zenith);
  horizon.value.copy(tones.horizon);
  glow.value.copy(tones.sun).multiplyScalar(isNight ? 0 : Math.min(1, tones.sunForce));
  way.value.copy(toward);
  const { shared } = city;
  shared.sunWay.value.copy(toward);
  shared.sunTint.value.copy(glow.value);
  shared.zenith.value.copy(tones.zenith);
  shared.horizon.value.copy(tones.horizon);
  air.sunHaze.value.copy(glow.value);
  // Vitrines éclairées jusqu'à la fermeture.
  shared.open.value = THREE.MathUtils.smoothstep(hour, 7.5, 9) * (1 - THREE.MathUtils.smoothstep(hour, 19.8, 21.5));
  if (shadow.season !== day) {
    shadow.season = day;
    shadow.stale = true;
    setSeason(day);
  }
  city.shared.night.value = tones.night;
  night.value = tones.night;
  city.shared.awake.value = awake(hour);
  city.lampMaterial.visible = tones.night > 0.02;
  lightTrams(tones.night);
}

/** Cadre les ombres sur ce qu'on regarde ; elles ne sont redessinées que si besoin. */
function aimShadow() {
  const far = camera.position.distanceTo(controls.target);
  const half = Math.min(1900, Math.max(260, far * 1.15));
  const moved = Math.hypot(controls.target.x - shadow.x, controls.target.z - shadow.z);
  const fits = moved < shadow.half * 0.2 && half < shadow.half * 1.15 && half > shadow.half * 0.6;
  if (fits && shadow.sun.distanceToSquared(toward) < 1e-7 && !shadow.stale) return;
  Object.assign(shadow, { x: controls.target.x, z: controls.target.z, half: half * 1.1, stale: false });
  shadow.sun.copy(toward);
  sun.target.position.set(shadow.x, 45, shadow.z);
  sun.position.copy(sun.target.position).addScaledVector(toward, 3000);
  sun.target.updateMatrixWorld();
  const view = sun.shadow.camera;
  Object.assign(view, { left: -shadow.half, right: shadow.half, top: shadow.half, bottom: -shadow.half, near: 500, far: 5500 });
  view.updateProjectionMatrix();
  sun.shadow.normalBias = (shadow.half * 2 / sun.shadow.mapSize.x) * 1.6;
  sun.shadow.bias = -0.0002;
  renderer.shadowMap.needsUpdate = true;
}

// ---------- Déplacements ----------

function viewOf([lon, lat, distance, heading, tilt]) {
  const [x, z] = city.place(lon, lat);
  const target = new THREE.Vector3(x, city.height(x, z) + 4, z);
  const [turn, lean] = [heading, tilt].map(THREE.MathUtils.degToRad);
  const reach = distance * (innerWidth < innerHeight ? 1.25 : 1);
  const eye = new THREE.Vector3(-Math.sin(turn) * Math.sin(lean), Math.cos(lean), Math.cos(turn) * Math.sin(lean));
  return { target, eye: eye.multiplyScalar(reach).add(target) };
}

function flyTo(view, opts) {
  release(opts);
  if (calm) {
    controls.target.copy(view.target);
    camera.position.copy(view.eye);
    return;
  }
  state.flight = { ...view, fromTarget: controls.target.clone(), fromEye: camera.position.clone(), start: performance.now() };
}

function advanceFlight(now) {
  const { target, eye, fromTarget, fromEye, start } = state.flight;
  const length = 900 + Math.min(1600, fromTarget.distanceTo(target));
  const t = Math.min(1, (now - start) / length);
  const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
  controls.target.lerpVectors(fromTarget, target, eased);
  camera.position.lerpVectors(fromEye, eye, eased);
  camera.position.y += Math.sin(Math.PI * eased) * fromTarget.distanceTo(target) * 0.18;
  if (t === 1) state.flight = null;
}

/** Garde la caméra au-dessus de la maquette et le point visé posé au sol. */
function hold() {
  const { bounds } = city;
  const target = controls.target;
  const before = target.clone();
  target.x = THREE.MathUtils.clamp(target.x, bounds.west, bounds.east);
  target.z = THREE.MathUtils.clamp(target.z, bounds.north, bounds.south);
  if (!state.flight) target.y += (city.height(target.x, target.z) + 4 - target.y) * 0.12;
  camera.position.add(target.clone().sub(before));
  camera.position.y = Math.max(camera.position.y, city.height(camera.position.x, camera.position.z) + 12);
}

// ---------- Trams et arrêts ----------

async function api(name) {
  const response = await fetch(`/api/${name}`);
  if (!response.ok) throw new Error(name);
  return response.json();
}

const serverTime = () => Date.now() / 1000 + state.offset;
today.now = serverTime;

function label(tag, className, text) {
  const node = Object.assign(document.createElement(tag), { className: `label ${className}`, textContent: text, hidden: true });
  $('labels').append(node);
  return node;
}

async function refreshTrams() {
  const { now, vehicles, events, conditions } = await api('vehicles');
  Object.assign(today, { events, conditions });
  state.offset = now - Date.now() / 1000;
  const seen = new Set();
  for (const vehicle of vehicles) {
    const line = state.lines.get(vehicle.line);
    if (line?.mode !== 'tram' || !vehicle.motion) continue;
    seen.add(vehicle.id);
    const known = state.trams.get(vehicle.id);
    const sameLine = known?.vehicle.line === vehicle.line;
    if (known && !sameLine) remove(vehicle.id);
    let tram = sameLine ? known : null;
    if (!tram) {
      const model = new Tram(vehicle, line);
      const plate = label('button', 'tram', line.name);
      plate.type = 'button';
      plate.style.setProperty('--line', line.color);
      plate.style.setProperty('--on-line', line.textColor);
      plate.addEventListener('click', () => pursue(vehicle.id));
      scene.add(model.group);
      tram = { model, label: plate };
      state.trams.set(vehicle.id, tram);
    }
    tram.follower = follow(line, vehicle.motion, tram.follower, calm, serverTime());
    tram.vehicle = vehicle;
    const kind = line.vehicle === 'bustram' ? 'Bus' : 'Tram';
    tram.label.setAttribute('aria-label', `${kind} ${line.name} vers ${vehicle.headsign}`);
  }
  for (const id of [...state.trams.keys()]) if (!seen.has(id)) remove(id);
  lightTrams(city.shared.night.value);
  if (state.followed) renderCard();
  else if (state.visited) await renderStop();
}

function remove(id) {
  const tram = state.trams.get(id);
  scene.remove(tram.model.group);
  tram.label.remove();
  state.trams.delete(id);
  if (state.followed === id) release();
}

const spot = new THREE.Vector3();

/** Place une étiquette à l'écran ; renvoie sa position ou null si elle est hors champ. */
function pin(node, x, y, z, reach) {
  spot.set(x, y, z);
  const far = spot.distanceTo(camera.position);
  spot.project(camera);
  const shown = far < reach && spot.z < 1 && Math.abs(spot.x) < 1.02 && Math.abs(spot.y) < 1.02;
  if (!shown) return null;
  const { clientWidth: width, clientHeight: height } = $('view');
  return { node, far, x: ((spot.x + 1) / 2) * width, y: ((1 - spot.y) / 2) * height };
}

const show = ({ node, x, y }, anchor = '') => {
  node.hidden = false;
  node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) ${anchor}`;
};

/** Zones de l'écran occupées par l'interface, où aucun nom d'arrêt ne se pose. */
function reserved() {
  const { top } = $('view').getBoundingClientRect(); // la barre des vues est au-dessus de l'image
  return ['header', '#places', '#search', 'footer', '#card'].map((name) => document.querySelector(name).getBoundingClientRect())
    .filter((box) => box.width).map((box) => [box.left - 8, box.top - top - 8, box.right + 8, box.bottom - top + 8]);
}

function drawLabels() {
  const busy = reserved();
  const taken = [...busy];
  const covered = (box, zones) => zones.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
  for (const [id, { model, label: node }] of state.trams) {
    const { x, y, z } = model.position;
    const place = model.group.visible && pin(node, x, y + 5, z, 5000);
    const box = place && [place.x - 18, place.y - 38, place.x + 18, place.y];
    node.hidden = !place || covered(box, busy);
    if (node.hidden) continue;
    node.setAttribute('aria-pressed', String(id === state.followed));
    node.style.zIndex = String(9999 - Math.round(place.far));
    show(place);
    taken.push(box);
  }
  // L'arrêt choisi passe avant les autres, puis les plus proches.
  const rank = ({ stop, far }) => (stop === state.visited ? -1 : far ?? Infinity);
  const stops = state.stops
    .map((stop) => ({ stop, node: stop.node, ...pin(stop.node, stop.x, city.height(stop.x, stop.z) + 3, stop.z, STOP_REACH) }))
    .sort((a, b) => rank(a) - rank(b));
  for (const place of stops) {
    const box = place.far && [place.x - 4, place.y - 42, place.x + 12 + place.node.textContent.length * 8, place.y];
    const free = box && box[1] > 0 && box[2] < innerWidth && !covered(box, taken);
    place.node.hidden = !free;
    Object.assign(place.stop, { box: free ? box : null, near: Boolean(box) });
    place.node.setAttribute('aria-pressed', String(place.stop === state.visited));
    if (!free) continue;
    taken.push(box);
    show(place, 'translateY(-100%)');
  }
}

// ---------- Fiche d'une rame ou d'un arrêt ----------

function pursue(id) {
  release();
  state.followed = id;
  state.flight = null;
  const { position } = state.trams.get(id).model;
  const eye = camera.position.clone().sub(controls.target);
  // On s'approche et on prend de la hauteur, pour voir la rame au fond des rues étroites.
  const lean = Math.min(controls.getPolarAngle(), FOLLOW_LEAN);
  const turn = Math.atan2(eye.x, eye.z);
  const reach = new THREE.Vector3(Math.sin(turn) * Math.sin(lean), Math.cos(lean), Math.cos(turn) * Math.sin(lean))
    .multiplyScalar(Math.min(eye.length(), 150));
  state.approach = { reach, last: position.clone() };
  renderCard();
  renderStops();
}

function release({ keepStop = false } = {}) {
  state.followed = state.visited = null;
  if (!keepStop) setStop(null);
  today.open.clear();
  $('card').hidden = true;
  $('card-body').scrollTop = 0;
  for (const part of ['drawing', 'facts', 'live', 'stops']) $(`card-${part}`).replaceChildren();
}

function accompany(elapsed) {
  const { position } = state.trams.get(state.followed).model;
  const step = position.clone().sub(state.approach.last);
  state.approach.last.copy(position);
  controls.target.add(step);
  camera.position.add(step);
  const ease = 1 - Math.exp(-elapsed * 2.6);
  const gap = position.clone().sub(controls.target).multiplyScalar(ease);
  controls.target.add(gap);
  camera.position.add(gap);
  if (!state.approach.reach) return;
  const eye = camera.position.clone().sub(controls.target);
  eye.lerp(state.approach.reach, ease);
  camera.position.copy(controls.target).add(eye);
  if (eye.distanceTo(state.approach.reach) < 2) state.approach.reach = null;
}

/** Ouvre la fiche ; un arrêt n'a pas de pastille de ligne dans son titre. */
function title(text, line) {
  $('card').hidden = false;
  $('card-line').hidden = !line;
  if (line) {
    $('card-line').textContent = line.name;
    $('card-line').style.background = line.color;
    $('card-line').style.color = line.textColor;
  }
  // Réécrit seulement s'il change : les lecteurs d'écran l'annoncent.
  if ($('card-headsign').textContent !== text) $('card-headsign').textContent = text;
}

function visit(stop) {
  release({ keepStop: true });
  state.visited = stop;
  setStop(stop.name);
  title(stop.name);
  refill($('card-live'), note('Chargement des départs…'));
  renderStop();
}

async function renderStop() {
  const stop = state.visited;
  const blocks = await api(`stops/${encodeURIComponent(stop.id)}/departures`)
    .then((data) => stopBlocks(data, state.lines))
    .catch(() => [note('Prochains départs indisponibles pour le moment.')]);
  if (state.visited !== stop) return; // fermée ou remplacée entre-temps
  refill($('card-live'), el('div', { className: 'badges' }, ...stop.lines.map((id) => badge(state.lines.get(id)))), ...blocks);
}

/** Arrêt sous le curseur : son nom, ou ses quais, même quand un tram arrêté cache le nom. */
function stopAt(x, y, ray) {
  const named = state.stops.find(({ box }) => box && x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]);
  if (named) return named;
  const gap = (stop) => ray.distanceToPoint(spot.set(stop.x, city.height(stop.x, stop.z) + 1, stop.z));
  return state.stops.filter((stop) => stop.near).map((stop) => ({ stop, far: gap(stop) })).filter(({ far }) => far < STOP_TOUCH)
    .sort((a, b) => a.far - b.far)[0]?.stop;
}

function renderCard() {
  const { vehicle } = state.trams.get(state.followed);
  const line = state.lines.get(vehicle.line);
  title(vehicle.headsign, line);
  const { model } = vehicle;
  const drawing = model && tramDrawing(model.name, line, model.livery);
  $('card-drawing').replaceChildren(...(drawing ? [drawing] : []));
  const late = Math.round((vehicle.delay ?? 0) / 60);
  const kind = line.vehicle === 'bustram' ? 'Bus' : 'Rame';
  const facts = [
    [kind, model && `${model.maker} ${model.name}${model.length ? `, ${Math.round(model.length)} m` : ''}`],
    ['Horaire', vehicle.delay == null ? null : late > 0 ? `${late} min de retard` : late < 0 ? `${-late} min d’avance` : 'À l’heure'],
    ['Affluence', !vehicle.why && 'Non estimée'],
  ];
  $('card-facts').replaceChildren(...facts.filter(([, value]) => value).flatMap(([name, value]) => [
    Object.assign(document.createElement('dt'), { textContent: name }),
    Object.assign(document.createElement('dd'), { textContent: value }),
  ]));
  refill($('card-live'), ...[
    vehicle.why && explained('vehicle', vehicle.why, line.id, 'Affluence estimée', crowdingGauge(vehicle.crowding)),
    ...today.events.filter((e) => e.active && e.lines.includes(line.id)).map(eventNote),
  ].filter(Boolean));
}

async function renderStops() {
  const id = state.followed;
  const { trip } = state.trams.get(id).vehicle;
  const { stops } = await api(`trips/${encodeURIComponent(trip)}`).catch(() => ({ stops: [] }));
  if (state.followed !== id) return;
  $('card-stops').replaceChildren(...stops.slice(0, 5)
    .map((stop) => el('li', {}, el('span', {}, stop.name), el('span', {}, clock(stop.time)))));
}

// ---------- Commandes ----------

const dayName = new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long' });

function renderTime() {
  const { year, day, hour } = moment();
  const minutes = Math.floor(hour * 60 + 1e-6);
  $('clock').textContent = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const isNow = state.day === null && state.hour === null;
  const date = dayName.format(Date.UTC(year, 0, 1 + day));
  $('day').textContent = isNow ? `${date}, trams et Bustram en direct` : `Lumière du ${date}. Trams et Bustram restent en direct.`;
  $('live').hidden = isNow;
  $('needle').style.left = `${(hour / 24) * 100}%`;
  $('hour').value = minutes;
  $('hour').setAttribute('aria-valuetext', $('clock').textContent);
  $('date').value = day;
  $('date').setAttribute('aria-valuetext', date);
  drawSky(year, day);
  light();
}

let drawnDay = null;

/** Bande des heures, aux couleurs du ciel de ce jour-là. */
function drawSky(year, day) {
  if (drawnDay === day) return;
  drawnDay = day;
  const pen = $('sky-strip').getContext('2d');
  const { width } = pen.canvas;
  for (let i = 0; i < width; i += 1) {
    const { height } = sunPosition(instant(year, day, (i / width) * 24));
    const { zenith, horizon } = mood(height);
    pen.fillStyle = `#${horizon.lerp(zenith, 0.45).getHexString()}`;
    pen.fillRect(i, 0, 1, 1);
  }
}

function play(on) {
  state.playing = on;
  $('play').textContent = on ? 'Arrêter' : 'Dérouler la journée';
}

function bindControls() {
  $('places').append(...Object.entries(PLACES).map(([name, view]) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
    button.addEventListener('click', () => flyTo(viewOf(view)));
    return button;
  }));
  $('search').addEventListener('submit', (event) => {
    event.preventDefault();
    search($('where').value);
    $('where').blur();
  });
  $('where').addEventListener('input', () => {
    $('where').setCustomValidity('');
    if (state.spots.has(plain($('where').value))) search($('where').value); // choisi dans la liste
  });
  const tick = (text, share) => {
    const node = Object.assign(document.createElement('span'), { textContent: text });
    node.style.left = `${share * 100}%`;
    return node;
  };
  $('hours').append(...[3, 6, 9, 12, 15, 18, 21].map((h) => tick(`${h} h`, h / 24)));
  $('months').append(...['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
    .map((name, i) => tick(name, (i + 0.5) / 12)));
  $('hour').addEventListener('input', () => {
    play(false);
    state.hour = Number($('hour').value) / 60;
    renderTime();
  });
  $('date').addEventListener('input', () => {
    state.hour ??= moment().hour;
    state.day = Number($('date').value);
    renderTime();
  });
  $('live').addEventListener('click', () => {
    play(false);
    state.hour = state.day = null;
    renderTime();
  });
  $('play').addEventListener('click', () => play(!state.playing));
  $('close').addEventListener('click', release);
  controls.addEventListener('start', () => { state.flight = null; if (state.approach) state.approach.reach = null; });

  // Un clic sans glisser sur une rame la suit ; sur un arrêt, il ouvre sa fiche.
  let pressed = null;
  const ray = new THREE.Raycaster();
  const aimRay = (e) => {
    const { left, top, width, height } = $('view').getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - left) / width) * 2 - 1, 1 - ((e.clientY - top) / height) * 2), camera);
    return [e.clientX - left, e.clientY - top, ray.ray];
  };
  $('view').addEventListener('pointermove', (e) => {
    if (e.buttons || e.pointerType === 'touch') return;
    $('view').style.cursor = stopAt(...aimRay(e)) ? 'pointer' : '';
  });
  $('view').addEventListener('pointerdown', (e) => { pressed = [e.clientX, e.clientY]; });
  $('view').addEventListener('pointerup', (e) => {
    if (!pressed || Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 5) return;
    const aim = aimRay(e);
    const groups = [...state.trams.values()].filter((t) => t.model.group.visible).map((t) => t.model.group);
    const hit = ray.intersectObjects(groups).find((h) => h.object.userData.tram);
    const stop = !hit && stopAt(...aim);
    if (hit) pursue(hit.object.userData.tram.id);
    else if (stop) visit(stop);
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('card').hidden) release(); });
}

// ---------- Boucle ----------

// Finesse d'affichage réglée sur la vitesse réelle de la machine.
const IDLE_MS = 30; // vue immobile : trente images par seconde suffisent aux rames
const pace = { best: Math.min(devicePixelRatio, small ? 1.5 : 2), ratio: 0, frames: 0, spent: 0, slow: 0 };
pace.ratio = pace.best;

/** Allège l'image si l'appareil peine ; ne compte que le temps passé à bouger. */
function adapt(real) {
  if (real > 0.5) return; // onglet en pause ou accroc isolé
  pace.frames += 1;
  pace.spent += real;
  if (pace.spent < 1.5) return;
  const rate = pace.frames / pace.spent;
  Object.assign(pace, { frames: 0, spent: 0 });
  // Deux mesures lentes de suite : un accroc isolé ne compte pas.
  pace.slow = !$('message').hidden || rate > 45 ? 0 : pace.slow + 1;
  pace.rate = Math.round(rate);
  if (pace.slow < 2 || pace.settled) return;
  pace.slow = 0;
  if (city.thrift < 2) { // d'abord simplifier ce qui est loin ; la netteté ensuite
    city.thrift = Math.min(2, city.thrift * 1.42);
    return;
  }
  if (rate > 38) return;
  if (pace.tried && rate < pace.tried * 1.12) {
    // Moins de pixels n'a rien accéléré : autant garder une image nette.
    pace.ratio = pace.best;
    pace.settled = true;
  } else if (pace.ratio > 0.8) {
    pace.tried = rate;
    pace.ratio = Math.max(0.8, pace.ratio * 0.8);
  } else {
    pace.settled = true;
  }
  renderer.setPixelRatio(pace.ratio);
  resize();
}

let last = performance.now();
let focusedAt = 0;
let drawnAt = 0;
const seen = new THREE.Matrix4();

/** La vue a-t-elle changé depuis la dernière image ? */
function stirred() {
  const moved = camera.matrixWorld.elements.some((value, i) => Math.abs(value - seen.elements[i]) > (i < 12 ? 1e-5 : 0.004));
  if (moved) seen.copy(camera.matrixWorld);
  return moved || state.playing;
}

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.min(1, (now - last) / 1000);
  const real = (now - last) / 1000;
  last = now;
  if (state.playing) {
    state.hour = (moment().hour + elapsed * DAY_SPEED) % 24;
    renderTime();
  }
  for (const { follower, model } of state.trams.values()) {
    follower.advance(serverTime(), real);
    model.move(follower, city);
  }
  if (state.flight) advanceFlight(now);
  else if (state.followed && !state.trams.get(state.followed).model.known) release();
  else if (state.followed) accompany(elapsed);
  controls.update();
  hold();
  camera.lookAt(controls.target);
  sky.position.copy(camera.position);
  camera.updateMatrixWorld();
  air.sunView.value.copy(toward).transformDirection(camera.matrixWorldInverse);
  city.shared.time.value = calm ? 0 : now / 1000;
  aimShadow();
  if (now - focusedAt > 400) {
    focusedAt = now;
    // En vol, on prépare déjà l'arrivée.
    const aim = state.flight?.target ?? controls.target;
    city.stream(aim, (state.flight?.eye ?? camera.position).distanceTo(aim));
    city.focus(camera.position.clone().lerp(controls.target, 0.5), camera.position);
    renderProgress(aim);
  }
  const moving = stirred();
  if (!moving && now - drawnAt < IDLE_MS) return;
  drawnAt = now;
  draw();
  if (moving) adapt(real);
  drawLabels();
}

/** Annonce un chargement seulement si l'endroit regardé n'est pas encore là. */
function renderProgress(aim) {
  const waiting = city.exists(aim.x, aim.z) && city.loading === city.idAt(aim.x, aim.z) && !city.districts.get(city.loading)?.complete;
  $('message').hidden = !waiting;
  if (waiting) $('message').textContent = `Construction du quartier… ${Math.round((city.progress ?? 0) * 100)} %`;
}

async function loadNetwork() {
  const { lines, stops } = await api('network');
  for (const line of lines) state.lines.set(line.id, line);
  city.paint(new Map(lines.map((line) => [line.id, line.color])));
  city.clearRoads(lines.filter((line) => line.vehicle === 'bustram')
    .flatMap((line) => line.paths.map((path) => path.map(([lon, lat]) => city.place(lon, lat)))));
  const isTram = (id) => state.lines.get(id)?.mode === 'tram';
  for (const stop of stops.filter((s) => s.lines.some(isTram))) {
    const [x, z] = city.place(stop.lon, stop.lat);
    const node = label('button', 'stop', stop.name);
    node.type = 'button';
    const place = { id: stop.id, name: stop.name, lines: stop.lines, x, z, node, box: null, near: false };
    node.addEventListener('click', () => visit(place)); // au clavier
    state.stops.push(place);
    addSpot(stop.name, stop.lon, stop.lat, 420);
  }
  if (askedStop && !placeNamed(askedStop) && !(kept.eye && !kept.moved)) search(askedStop, { silent: true });
}

/** Réglages lus dans l'adresse : ?vue=Corum&h=17.5&jour=2026-07-21 */
function readAddress() {
  const hour = Number.parseFloat(query.get('h'));
  if (hour >= 0 && hour < 24) state.hour = hour;
  const date = /^(\d{4}-)?(\d\d)-(\d\d)$/.exec(query.get('jour') ?? '');
  if (date) {
    const { year } = localTime(Date.now());
    state.day = (Date.UTC(year, date[2] - 1, date[3]) - Date.UTC(year, 0, 1)) / 86_400_000;
    state.hour ??= 12;
  }
  return placeNamed(query.get('vue') ?? '') ?? PLACES.Comédie;
}

const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const placeNamed = (name) => Object.entries(PLACES).find(([known]) => plain(known) === plain(name))?.[1];

/** Ajoute un monument, un arrêt ou une commune à la recherche. */
function addSpot(name, lon, lat, distance, heading = 330, tilt = 66) {
  if (state.spots.has(plain(name))) return;
  state.spots.set(plain(name), [lon, lat, distance, heading, tilt]);
  $('spots').append(Object.assign(document.createElement('option'), { value: name }));
}

/** Va au lieu dont le nom est, ou commence par, le texte donné. */
function search(text, { silent = false } = {}) {
  const wanted = plain(text);
  const known = [...state.spots.keys()];
  const found = known.find((k) => k === wanted) ?? known.find((k) => k.startsWith(wanted)) ?? known.find((k) => k.includes(wanted));
  const view = wanted && (placeNamed(text) ?? state.spots.get(found));
  if (silent) {
    if (view) flyTo(viewOf(view), { keepStop: true });
    return;
  }
  $('where').setCustomValidity(view ? '' : 'Lieu introuvable : essayez un arrêt ou une commune.');
  if (view) {
    flyTo(viewOf(view));
    const stop = state.stops.find((s) => plain(s.name) === wanted)
      ?? state.stops.find((s) => plain(s.name) === found);
    if (stop) setStop(stop.name);
  } else $('where').reportValidity();
}

async function start() {
  bindControls();
  try {
    await city.open();
    for (const { name, view } of await monuments()) addSpot(name, ...view);
    for (const [name, lon, lat] of city.info.towns ?? []) addSpot(name, lon, lat, 900);
    resize();
    const first = viewOf(readAddress());
    controls.target.copy(first.target);
    camera.position.copy(first.eye);
    if (kept.eye && !kept.moved) {
      controls.target.fromArray(kept.target);
      camera.position.fromArray(kept.eye);
    }
    remember(() => ({
      day: state.day,
      hour: state.hour,
      target: controls.target.toArray(),
      eye: camera.position.toArray(),
    }));
    renderTime();
    requestAnimationFrame(frame);
    loadNetwork().then(() => everyVisible(REFRESH_MS, () => refreshTrams().catch((error) => console.warn(error)))).catch((error) => {
      console.warn(error);
      city.paint(new Map()); // stations sans couleur de ligne plutôt que pas de stations
      city.clearRoads([]);
      $('day').textContent = 'Trams et Bustram en direct indisponibles.';
    });
    setInterval(() => { if (state.hour === null && pageShown()) renderTime(); }, 20_000);
  } catch (error) {
    console.error(error);
    $('message').hidden = false;
    $('message').textContent = 'La maquette n’a pas pu être chargée en entier. Rechargez la page.';
  }
}

start();
