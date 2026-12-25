// RBC Design Center (Jean Nouvel, 2012) : des plateaux décalés autour d'un patio, entre deux grands murs de bardage.
// Plan et altitudes mesurés sur le LiDAR HD de l'IGN ; bandes, plateaux et panneaux relevés sur les élévations
// et la coupe publiées par l'agence ; mots et couleurs d'après photos.
// Repère : u le long des murs, vers l'est ; v vers le nord ; h hauteur au-dessus du parvis ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { breathe } from './air.js';
import { Facets, night, panel } from './monuments.js';

const SOIL = 13; // altitude du parvis
const FOOT = -1.5;
const METAL = '#c3c8cb';
const LINING = '#a4aaae';
const PANEL = '#8d9296';
const PANEL_DARK = '#777d82';
const SLAB = '#7f868b';
const DECK = '#b9b6b0';
const GRAVEL = '#d2c6b6';
const STEEL = '#a3abb0';
const GLASS = '#a8b4b3';
const GLASS_DEEP = '#8a9899';
const GLASS_LIT = '#d9d3c0'; // salles claires, visibles même de jour
const SKYLIGHT = '#6d90b4';
const LETTERS = '#f0efeb';

const LENGTH = 16.35; // demi-longueur des murs
const FACE = 12.7; // nu extérieur des murs
const INNER = 12.08; // nu intérieur
const CORE = 13.16; // pignons vitrés, en retrait des balcons
const EDGE = 16.2; // bord des balcons
const NORTH_BANDS = [[0.79, 2.82], [3.48, 6.66], [7.36, 9.3], [9.9, 14.92]];
const SOUTH_BANDS = [[2.8, 4.62], [5.33, 6.95], [7.75, 9.3], [9.9, 11.77], [12.39, 14.92]];
const TERRACE = 10.73;
const PARAPET = 14.92;
const HEART = [-3.33, 0.155]; // patio couvert, sur toute la longueur

// Plateaux et balcons des pignons : [v0, v1, dessous, dessus].
const LEVELS = [
  [0.155, 10.8, 1.28, 1.79], [10.2, 11.9, 2.31, 2.82], [0.155, 5.53, 4.86, 5.36], [0.155, 8.2, 8.43, 8.94], [7.6, 11.9, 9.89, TERRACE],
  [-10.8, -3.33, 3.07, 3.58], [-11.9, -10.2, 4.1, 4.62], [-8.72, -3.33, 6.68, 7.15], [-11.9, -3.33, 9.89, TERRACE],
];
// Panneaux pleins des pignons vitrés : [v0, v1, h0, h1, saillie, sombre].
const PANELS = [
  [8.6, 10.8, 1.79, 6.15, 0.35, 0], [7, 8.8, 3.9, 8.1, 0.05, 0], [4.9, 8.8, 8.1, 11.75, 0.5, 1], [4.9, 6.2, 3.9, 6.65, 0.2, 1],
  [0.155, 3.5, 5.36, 7.4, 0.1, 1], [0.155, 2.1, FOOT, 3.9, 0.1, 1], [-2.95, -0.2, FOOT, PARAPET, 0.12, 0],
  [-5.6, -4.2, 4.6, 9.4, 0.3, 1], [-4.7, -3.33, FOOT, 2.6, 0.2, 1], [-11.95, -7.1, 6.4, 9.25, 0.4, 0], [-10.8, -6.8, 3.58, 5.6, 0.15, 0],
];
// Résille de métal déployé devant les escaliers : [v0, v1, h0, h1].
const MESH = [
  [-11.9, 11.9, 9.89, 12.37], [-8.72, 8.2, 8.43, 9.89], [-8.72, 5.53, 5.35, 8.43], [-10.8, 11.9, 3.07, 5.35],
  [-6.3, 11.9, 2.31, 3.07], [-6.3, 10.8, 1.28, 2.31], [-6.3, 3.66, 0, 1.28],
];
// Volées extérieures : [v0, h0, v1, h1, couloir] ; deux couloirs côte à côte.
const FLIGHTS = [
  [0.155, 8.94, -3.33, TERRACE, 0], [0.155, 8.94, -3.33, 7.15, 1], [0.155, 5.36, -3.33, 7.15, 0], [0.155, 5.36, -3.33, 3.58, 1],
  [0.155, 1.79, -3.33, 3.58, 0], [0.155, 1.79, -3.33, 0, 1], [4.5, 8.94, 7.6, TERRACE, 0],
];
// Mots posés dans les fentes des murs : [texte, milieu, bas de la fente, haut].
const SOUTH_WORDS = [
  ['MOBILIER', -8.4, 4.62, 5.33], ['DEGUSTER', -1.4, 4.62, 5.33], ['LATTARA', 4.9, 4.62, 5.33], ['RBC', 11.4, 4.62, 5.33],
  ['HABITER', -10.4, 6.95, 7.75], ['VOIR', -4, 6.95, 7.75], ['RBC DESIGN CENTER', 6.6, 6.95, 7.75],
  ['GESTION', -10.6, 9.3, 9.9], ['ACTIFS', -2.4, 9.3, 9.9], ['IMMOBILIERS', 8.4, 9.3, 9.9],
];
const NORTH_WORDS = [
  ['RBC', 10.2, 0.02, 0.77], ['DESIGN CENTER', -7.6, 0.02, 0.77],
  ['MOBILIER CONTEMPORAIN', 6.7, 2.82, 3.48], ['LIRE', -5, 2.82, 3.48], ['REVELER', -11, 2.82, 3.48], ['MOBILIERS', -10.6, 6.66, 7.36],
];

const at = (u, v, h) => [u, SOIL + h, -v];

/** Boîte alignée sur le bâtiment, facettes vers l'extérieur. */
function box(shape, [u0, u1], [v0, v1], [h0, h1], color, top = color) {
  shape.quad(at(u0, v0, h0), at(u1, v0, h0), at(u1, v0, h1), at(u0, v0, h1), color);
  shape.quad(at(u1, v0, h0), at(u1, v1, h0), at(u1, v1, h1), at(u1, v0, h1), color);
  shape.quad(at(u1, v1, h0), at(u0, v1, h0), at(u0, v1, h1), at(u1, v1, h1), color);
  shape.quad(at(u0, v1, h0), at(u0, v0, h0), at(u0, v0, h1), at(u0, v1, h1), color);
  shape.quad(at(u0, v0, h1), at(u1, v0, h1), at(u1, v1, h1), at(u0, v1, h1), top);
  shape.quad(at(u0, v1, h0), at(u1, v1, h0), at(u1, v0, h0), at(u0, v0, h0), color);
}

/** Pan vertical face à l'est (way = 1) ou à l'ouest (way = -1). */
function gable(shape, way, out, [v0, v1], [h0, h1], color) {
  const [a, b] = way > 0 ? [v0, v1] : [v1, v0];
  shape.quad(at(way * out, a, h0), at(way * out, b, h0), at(way * out, b, h1), at(way * out, a, h1), color);
}

/** Pan vertical face au nord (way = 1) ou au sud (way = -1). */
function front(shape, way, out, [u0, u1], [h0, h1], color) {
  const [a, b] = way > 0 ? [u1, u0] : [u0, u1];
  shape.quad(at(a, way * out, h0), at(b, way * out, h0), at(b, way * out, h1), at(a, way * out, h1), color);
}

// ---------- Murs de bardage ----------

/** Bande de bardage nervuré : caisson plein, ondes horizontales, joues lisses aux extrémités. */
function band(shape, way, [low, high]) {
  const span = [-LENGTH, LENGTH];
  const back = way * (FACE - 0.1);
  box(shape, span, [Math.min(way * INNER, back), Math.max(way * INNER, back)], [low, high], LINING, METAL);
  const ribs = Math.round((high - low) / 0.23);
  const step = (high - low) / ribs;
  const strip = (h0, h1, out0, out1, color) => {
    const [a, b] = way > 0 ? [LENGTH, -LENGTH] : [-LENGTH, LENGTH];
    shape.quad(at(a, way * out0, h0), at(b, way * out0, h0), at(b, way * out1, h1), at(a, way * out1, h1), color);
  };
  for (let i = 0; i < ribs; i += 1) {
    const h = low + i * step;
    strip(h, h + step * 0.18, FACE - 0.1, FACE, LINING);
    strip(h + step * 0.18, h + step * 0.72, FACE, FACE, METAL);
    strip(h + step * 0.72, h + step * 0.9, FACE, FACE - 0.1, METAL);
    strip(h + step * 0.9, h + step, FACE - 0.1, FACE - 0.1, PANEL_DARK);
  }
}

/** Mur long : bandes, vitrage continu derrière les fentes, poteaux de part et d'autre. */
function longWall(frame, glass, way, bands) {
  bands.forEach((one) => band(frame, way, one));
  const out = INNER - 0.12;
  bands.forEach(([low], i) => {
    const under = i ? bands[i - 1][1] : 0;
    // La dernière fente du sud éclaire la terrasse : elle reste ouverte.
    if (under >= TERRACE) return;
    front(glass, way, out, [-CORE, CORE], [i ? under : FOOT, low], i % 2 ? GLASS : GLASS_DEEP);
    for (let u = -CORE; u <= CORE + 0.01; u += CORE / 6) box(frame, [u - 0.04, u + 0.04], [way * out - 0.06, way * out + 0.06], [i ? under : FOOT, low], STEEL);
  });
  for (const u of [-14.6, -11.2, 11.2, 14.6]) box(frame, [u - 0.1, u + 0.1], [way * INNER - 0.1, way * INNER + 0.1], [FOOT, 14.6], STEEL);
}

// ---------- Pignons ----------

/** Pignon : verre et panneaux en retrait, balcons, volées d'escalier croisées. */
function crossGable(frame, glass, way) {
  // Travées de verre, coupées aux dalles ; les panneaux pleins viennent devant.
  const joints = [-11.96, -9.7, -7.4, -5.2, HEART[0], HEART[1], 2.5, 4.9, 7, 9.4, 11.96];
  for (let i = 1; i < joints.length; i += 1) {
    [FOOT, 1.79, 4.2, 7.15, TERRACE].forEach((low, k, all) => {
      const high = all[k + 1];
      if (high) gable(glass, way, CORE, [joints[i - 1], joints[i]], [low, high], [GLASS, GLASS_LIT, GLASS_DEEP][(i * 2 + k) % 3]);
    });
    box(frame, sorted(way * CORE, way * (CORE + 0.1)), [joints[i] - 0.05, joints[i] + 0.05], [0, TERRACE], STEEL);
  }
  for (const h of [2.6, 4.2, 7.15, 8.7]) box(frame, sorted(way * CORE, way * (CORE + 0.08)), [-11.96, 11.96], [h - 0.04, h + 0.04], STEEL);
  for (const [v0, v1, h0, h1, out, dark] of PANELS) {
    box(frame, sorted(way * (CORE - 0.2), way * (CORE + out)), [v0, v1], [h0, h1], dark ? PANEL_DARK : PANEL);
    for (let h = Math.max(h0, 0) + 1.2; h < h1 - 0.3; h += 1.2) box(frame, sorted(way * (CORE + out), way * (CORE + out + 0.01)), [v0, v1], [h - 0.02, h + 0.02], SLAB);
  }
  // Rez-de-chaussée avancé jusqu'à la rue, aux deux angles.
  for (const [v0, v1, top] of [[3.66, 11.9, 1.28], [-11.9, -6.3, 3.07]]) {
    gable(glass, way, EDGE - 0.1, [v0, v1], [FOOT, top], GLASS_DEEP);
    front(glass, v0 > 0 ? -1 : 1, v0 > 0 ? -v0 : v1, sorted(way * CORE, way * (EDGE - 0.1)), [FOOT, top], GLASS);
    front(glass, v0 > 0 ? 1 : -1, 11.9, sorted(way * CORE, way * (EDGE - 0.1)), [FOOT, top], GLASS);
    for (let v = v0; v <= v1 + 0.01; v += (v1 - v0) / 3) box(frame, sorted(way * (EDGE - 0.12), way * (EDGE - 0.02)), [v - 0.04, v + 0.04], [FOOT, top], STEEL);
  }
  for (const [v0, v1, low, high] of LEVELS) box(frame, sorted(way * CORE, way * EDGE), [v0, v1], [low, high], SLAB, DECK);
  for (const [v0, h0, v1, h1, lane] of FLIGHTS) {
    const [a, b] = lane ? [CORE + 0.15, CORE + 1.45] : [CORE + 1.6, EDGE - 0.1];
    const steps = 7;
    for (let i = 0; i < steps; i += 1) {
      const [t0, t1] = [i / steps, (i + 1) / steps];
      const low = Math.min(h0 + (h1 - h0) * t0, h0 + (h1 - h0) * t1);
      box(frame, sorted(way * a, way * b), sorted(v0 + (v1 - v0) * t0, v0 + (v1 - v0) * t1), [low + 0.12, low + 0.18], DECK);
    }
    for (const u of [a, b]) {
      frame.beam(at(way * u, v0, h0 - 0.05), at(way * u, v1, h1 - 0.05), 0.07, 0.3, SLAB);
      frame.beam(at(way * u, v0, h0 + 1), at(way * u, v1, h1 + 1), 0.05, 0.05, STEEL);
    }
  }
}

const sorted = (a, b) => (a < b ? [a, b] : [b, a]);

/** Montants et lisses de la résille ; la toile elle-même est un maillage translucide. */
function lattice(frame, web, way) {
  const out = way * (EDGE + 0.08);
  for (const [v0, v1, h0, h1] of MESH) {
    gable(web, way, EDGE + 0.08, [v0, v1], [h0, h1], STEEL);
    for (let v = -11.9; v <= 11.91; v += 1.4875) {
      if (v >= v0 - 0.01 && v <= v1 + 0.01) box(frame, [out - 0.04, out + 0.04], [v - 0.03, v + 0.03], [h0, h1], STEEL);
    }
  }
  // Bords libres du découpage en escalier.
  const edge = (a, b) => frame.beam(at(out, ...a), at(out, ...b), 0.09, 0.09, METAL);
  const outline = [[11.9, 12.37], [-11.9, 12.37], [-11.9, 9.89], [-8.72, 9.89], [-8.72, 5.35], [-10.8, 5.35], [-10.8, 3.07], [-6.3, 3.07], [-6.3, 0],
    [3.66, 0], [3.66, 1.28], [10.8, 1.28], [10.8, 2.31], [11.9, 2.31], [11.9, 5.35], [5.53, 5.35], [5.53, 8.43], [8.2, 8.43], [8.2, 9.89], [11.9, 9.89]];
  outline.forEach((a, i) => edge(a, outline[(i + 1) % outline.length]));
}

// ---------- Dernier niveau et toiture ----------

function crown(frame, glass) {
  const [south, north] = [-8.72, 8.2];
  const [low, high] = [-CORE, CORE];
  // Terrasses et volume habité, vitré vers elles.
  box(frame, [low, high], [north, INNER], [9.89, TERRACE], SLAB, DECK);
  box(frame, [low, high], [-INNER, south], [9.89, TERRACE], SLAB, DECK);
  for (const [way, v, roof] of [[1, north, 13.6], [-1, -south, 14]]) {
    front(glass, way, v, [low, high], [TERRACE, 13.1], GLASS_DEEP);
    for (let u = low; u <= high + 0.01; u += (high - low) / 12) box(frame, [u - 0.05, u + 0.05], sorted(way * v, way * (v + 0.08)), [TERRACE, 13.1], STEEL);
    // Bandeau et acrotère, toit de gravier en contrebas.
    box(frame, [low, high], sorted(way * (v - 0.25), way * (v + 0.1)), [13.1, PARAPET - (way > 0 ? 0.35 : 0.1)], PANEL);
    const inner = way > 0 ? HEART[1] + 2.1 : HEART[0] - 1.3;
    const [v0, v1] = sorted(way * v, inner);
    frame.quad(at(low, v0, roof), at(high, v0, roof), at(high, v1, roof), at(low, v1, roof), GRAVEL);
  }
  for (const way of [-1, 1]) {
    gable(frame, way, CORE, [south, north], [TERRACE, PARAPET], PANEL);
    gable(frame, -way, 0.25 - CORE, [south, north], [13.4, PARAPET], PANEL);
    box(frame, sorted(way * (CORE - 0.25), way * CORE), [south, north], [PARAPET - 0.02, PARAPET], METAL);
    for (const v of [-7.4, -5.2, 3, 5.5]) gable(glass, way, CORE + 0.02, [v, v + 1.7], [TERRACE + 0.1, 12.9], GLASS);
  }
  // Édicules sur les terrasses.
  box(frame, [-14.75, -12.4], [-10.7, -4.9], [TERRACE, 13.4], PANEL_DARK, METAL);
  box(frame, [-13.7, -12.1], [4.8, 8.8], [TERRACE, 14.9], PANEL_DARK, METAL);
  box(frame, [12.2, 14.8], [6.2, 10.2], [TERRACE, 12.9], PANEL_DARK, METAL);
  skylight(frame, glass);
  bridges(frame);
}

/** Verrière inclinée du patio, entre deux coffres. */
function skylight(frame, glass) {
  const [v0, v1] = HEART;
  const [low, high] = [-CORE + 0.3, CORE - 0.3];
  const slope = (v) => 15.05 + ((v1 - v) * 0.4) / (v1 - v0);
  box(frame, [low, high], [v1, v1 + 2], [13.4, 14.95], METAL);
  box(frame, [low, high], [v0 - 1.3, v0], [13.8, 15.5], METAL);
  glass.quad(at(low, v0, slope(v0)), at(high, v0, slope(v0)), at(high, v1, slope(v1)), at(low, v1, slope(v1)), SKYLIGHT);
  for (let i = 0; i <= 16; i += 1) {
    const u = low + ((high - low) * i) / 16;
    frame.beam(at(u, v0, slope(v0) + 0.05), at(u, v1, slope(v1) + 0.05), i % 5 ? 0.07 : 0.2, 0.1, STEEL);
  }
}

/** Poutres qui relient les deux murs par-dessus les terrasses, et leur contreventement. */
function bridges(frame) {
  const h = 14.2;
  for (const u of [-4.4, 4.4]) {
    box(frame, [u - 0.22, u + 0.22], [HEART[1] + 2, INNER], [13.45, 14.7], PANEL, METAL);
    box(frame, [u - 0.22, u + 0.22], [-INNER, HEART[0] - 1.3], [13.45, 14.7], PANEL, METAL);
  }
  for (const [v0, v1] of [[2.4, 7.1], [7.4, 12], [-12, -8.5], [-8.3, -4.8]]) {
    frame.beam(at(-4.2, v0, h), at(4.2, v1, h), 0.16, 0.16, METAL);
    frame.beam(at(-4.2, v1, h), at(4.2, v0, h), 0.16, 0.16, METAL);
  }
}

// ---------- Lettres ----------

/** Mot découpé, debout dans une fente du mur. */
function word([text, u, low, high], way) {
  const tall = (high - low) * 1.06;
  const width = text.length * tall * 0.66 + 0.4;
  const mesh = panel([text], width, tall * 1.38, { ground: 'rgba(0, 0, 0, 0)', ink: LETTERS });
  const { material } = mesh;
  Object.assign(material, { transparent: true, alphaTest: 0.35, emissive: new THREE.Color('#fff'), emissiveMap: material.map });
  mesh.onBeforeRender = () => { material.emissiveIntensity = 0.7 * night.value; };
  mesh.position.set(...at(u, way * (FACE + 0.03), (low + high) / 2));
  if (way > 0) mesh.rotation.y = Math.PI;
  return mesh;
}

/** Les trois grandes capitales du parvis, en volume. */
function initials() {
  const tall = 2.75;
  const outline = (points) => new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const bowl = (shape, x, low, high, reach) => {
    const r = (high - low) / 2;
    shape.lineTo(x + reach - r, low);
    shape.absarc(x + reach - r, low + r, r, -Math.PI / 2, Math.PI / 2, false);
    shape.lineTo(x, high);
  };
  const hole = (low, high, reach) => {
    const path = new THREE.Path();
    path.moveTo(0.75, low);
    bowl(path, 0.75, low, high, reach);
    path.closePath();
    return path;
  };
  const r = new THREE.Shape();
  r.moveTo(0, 0);
  r.lineTo(0.75, 0);
  r.lineTo(0.75, 1.02);
  r.lineTo(1.35, 0);
  r.lineTo(2.2, 0);
  r.lineTo(1.5, 1.14);
  r.absarc(1.15, 1.92, 0.83, -1.12, Math.PI / 2, false);
  r.lineTo(0, tall);
  r.closePath();
  r.holes.push(hole(1.55, 2.25, 0.72));
  const b = new THREE.Shape();
  b.moveTo(0, 0);
  b.lineTo(1.2, 0);
  b.absarc(1.2, 0.82, 0.82, -Math.PI / 2, 0.86, false);
  b.absarc(1.1, 2.07, 0.68, -0.8, Math.PI / 2, false);
  b.lineTo(0, tall);
  b.closePath();
  b.holes.push(hole(0.5, 1.12, 0.72), hole(1.72, 2.25, 0.62));
  const arc = (radius, from, to) => Array.from({ length: 19 }, (_, i) => {
    const angle = from + ((to - from) * i) / 18;
    return [1.4 + radius * Math.cos(angle), tall / 2 + radius * Math.sin(angle)];
  });
  const c = outline([...arc(tall / 2, 0.85, 2 * Math.PI - 0.85), ...arc(0.7, 2 * Math.PI - 0.85, 0.85)]);
  const material = breathe(new THREE.MeshLambertMaterial({ color: LETTERS, emissive: '#fff1dc' }), 'capitales');
  const group = new THREE.Group();
  [[r, -13.9], [b, -11.45], [c, -9.35]].forEach(([shape, u]) => {
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.75, bevelEnabled: false, curveSegments: 10 }), material);
    mesh.position.set(...at(u, -FACE - 0.1, 0));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  group.children[0].onBeforeRender = () => { material.emissiveIntensity = 0.35 * night.value; };
  return group;
}

export function build() {
  const parts = { frame: new Facets({ glow: 0.1 }), glass: new Facets({ glow: 0.8 }), web: new Facets({ glow: 0.15 }) };
  longWall(parts.frame, parts.glass, 1, NORTH_BANDS);
  longWall(parts.frame, parts.glass, -1, SOUTH_BANDS);
  for (const way of [-1, 1]) {
    crossGable(parts.frame, parts.glass, way);
    lattice(parts.frame, parts.web, way);
  }
  crown(parts.frame, parts.glass);
  const web = parts.web.mesh();
  web.castShadow = false;
  Object.assign(web.material, { transparent: true, opacity: 0.42, depthWrite: false });
  const group = new THREE.Group();
  group.add(parts.frame.mesh(), parts.glass.mesh(), web, initials());
  group.add(...SOUTH_WORDS.map((one) => word(one, -1)), ...NORTH_WORDS.map((one) => word(one, 1)));
  return group;
}
