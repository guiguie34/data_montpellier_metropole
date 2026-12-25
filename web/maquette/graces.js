// Fontaine des Trois Grâces, place de la Comédie à Montpellier (Étienne Dantoine, 1790). Plan des gradins et du
// bassin mesuré sur l'orthophoto, sol sur le LiDAR HD de l'IGN ; hauteurs et sculptures d'après photos.
// Repère : u de l'opéra vers l'Esplanade (nord-est), v vers la gauche (nord-ouest), h altitude ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const FOOT = 34; // sous le pavage
const STEPS = [[6.65, 34.82], [6.3, 34.88], [6.2, 35.05], [5.35, 35.07], [5.25, 35.23]]; // [rayon aux angles, altitude]
const FLOOR = 35.23; // galets autour du bassin
const RIM = 36.3; // margelle
const BASIN = 3.45; // rayon du bassin
const ROCK = 38.95; // sommet du rocher
const PLINTH = 39.6; // pieds des Grâces
const SPURS = [60, 180, 300]; // ressauts du bassin, parallèles aux gradins

const STONE = '#e6d7b6';
const EDGE = '#dfcaa0'; // gradins patinés
const COBBLE = '#8f887c';
const BASIN_STONE = '#ddd3c2';
const WATER = '#7f9a9c';
const ROCKS = ['#a39d90', '#b2ab9c', '#948e82', '#bdb6a6', '#89887a'];
const BOULDER = '#c9c5bb';
const MARBLE = '#efe5cf';
const DRAPE = '#e6dac0';
const HAIR = '#cfc2a6';
const LEAVES = ['#8a9a68', '#7a8b5b', '#9aa878'];

const rad = THREE.MathUtils.degToRad;
/** Point en coordonnées polaires autour de l'axe. */
const polar = (angle, r, h) => [r * Math.cos(angle), h, -r * Math.sin(angle)];

/** Tirage toujours identique, entre 0 et 1. */
const grain = (a, b) => {
  const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/** Surface tendue sur des anneaux de points, chacun tourné dans le sens inverse des aiguilles d'une montre. */
function skin(shape, rings, color) {
  const tone = typeof color === 'function' ? color : () => color;
  for (let k = 1; k < rings.length; k += 1) {
    const [low, high] = [rings[k - 1], rings[k]];
    for (let i = 0; i < low.length; i += 1) {
      const j = (i + 1) % low.length;
      shape.quad(low[i], low[j], high[j], high[i], tone(i, k));
    }
  }
}

const disc = (shape, ring, h, color) => skin(shape, [ring, ring.map(() => [0, h, 0])], color);

/** Gradins hexagonaux où l'eau ruisselle. */
function steps(shape) {
  const ring = (r, h) => Array.from({ length: 6 }, (_, i) => polar(rad(30 + i * 60), r, h));
  const rings = [ring(STEPS[0][0], FOOT), ...STEPS.map(([r, h]) => ring(r, h))];
  rings.push(ring(4.6, FLOOR));
  skin(shape, rings, (_, k) => (k === 2 || k === 4 ? COBBLE : EDGE));
  disc(shape, ring(4.6, FLOOR), FLOOR, COBBLE);
}

/** Bassin mouluré : cercle interrompu par trois ressauts droits. */
function basin(shape, plain) {
  const outline = [];
  for (const middle of SPURS) {
    const half = 0.5 * 3.3;
    const front = BASIN + 0.22;
    // Le ressaut : départ sur le cercle, puis front droit, puis retour.
    const corners = [[Math.sqrt(BASIN ** 2 - half ** 2), -half], [front, -half], [front, half], [Math.sqrt(BASIN ** 2 - half ** 2), half]];
    for (const [x, y] of corners) outline.push([Math.atan2(y, x) + rad(middle), Math.hypot(x, y)]);
    const start = Math.atan2(half, corners[3][0]) + rad(middle);
    const end = rad(middle + 120) - Math.atan2(half, corners[3][0]);
    for (let i = 1; i < 10; i += 1) outline.push([start + ((end - start) * i) / 10, BASIN]);
  }
  const profile = [[0.1, FLOOR - 0.1], [0.1, FLOOR + 0.1], [-0.02, FLOOR + 0.18], [-0.12, FLOOR + 0.42], [-0.12, FLOOR + 0.5],
    [0, FLOOR + 0.6], [0, FLOOR + 0.86], [0.06, FLOOR + 0.9], [0.12, RIM - 0.14], [0.12, RIM - 0.04], [0.06, RIM], [-0.36, RIM], [-0.4, RIM - 0.35]];
  skin(shape, profile.map(([d, h]) => outline.map(([a, r]) => polar(a, r + d, h))), (_, k) => (k > 7 ? STONE : BASIN_STONE));
  disc(plain, outline.map(([a, r]) => polar(a, r - 0.36, RIM - 0.2)), RIM - 0.2, WATER);
}

/** Profil du rocher : rayon selon la hauteur (0 à 1), l'angle creusant des ravines. */
function crag(angle, t) {
  const body = 2.75 * (1 - t) ** 0.8 * (1 - 0.18 * Math.sin(Math.PI * t)) + 1.0 * t ** 0.6;
  const ridges = 0.2 * Math.sin(3 * angle + 0.8) + 0.13 * Math.sin(7 * angle + 4 * t) + 0.07 * Math.sin(13 * angle - 5 * t);
  return Math.min(2.95, Math.max(0.95, body * (1 + ridges * (1 - 0.75 * t)))); // le rocher tient dans le bassin
}

function rock(shape) {
  const [around, levels] = [36, 11];
  const [low, tall] = [RIM - 0.4, ROCK - RIM + 0.4];
  const rings = Array.from({ length: levels + 1 }, (_, k) => Array.from({ length: around }, (_, i) => {
    const angle = (2 * Math.PI * (i + 0.5 * (k % 2))) / around;
    const t = k / levels;
    return polar(angle, crag(angle, t) + 0.16 * (grain(i, k) - 0.5), low + tall * t + (k && k < levels ? 0.12 * (grain(k, i) - 0.5) : 0));
  }));
  skin(shape, rings, (i, k) => ROCKS[Math.floor(grain(i + 40, k) * ROCKS.length)]);
  disc(shape, rings[levels], ROCK, ROCKS[1]);
  // Blocs lisses pris dans le rocher.
  for (const [a, t, size] of [[200, 0.82, 0.42], [228, 0.88, 0.45], [212, 0.62, 0.3], [90, 0.2, 0.42], [330, 0.7, 0.35], [265, 0.12, 0.38], [30, 0.16, 0.36]]) {
    const angle = rad(a);
    ball(shape, polar(angle, crag(angle, t) - size * 0.25, low + tall * t), [size * 0.75, size * 1.15, size * 0.75], BOULDER, 8, 5);
  }
  // Arbustes accrochés à la roche.
  for (let i = 0; i < 24; i += 1) {
    const angle = rad(i < 17 ? 95 + 60 * grain(i, 1) : 285 + 50 * grain(i, 1));
    const t = 0.12 + 0.68 * grain(i, 2);
    const size = 0.16 + 0.2 * grain(i, 3);
    ball(shape, polar(angle, crag(angle, t) + 0.08, low + tall * t), [size, size * 0.85, size], LEAVES[i % 3], 6, 3);
  }
}

function ball(shape, [x, y, z], [rx, ry, rz], color, count = 12, levels = 8) {
  skin(shape, Array.from({ length: levels + 1 }, (_, k) => Array.from({ length: count }, (_, i) => {
    const [a, b] = [(2 * Math.PI * i) / count, Math.PI * (k / levels - 0.5)];
    return [x + rx * Math.cos(a) * Math.cos(b), y + ry * Math.sin(b), z - rz * Math.sin(a) * Math.cos(b)];
  })), color);
}

/** Socle rond ceint d'un tore de feuillage. */
function plinth(shape) {
  const profile = [[1.08, ROCK - 0.35], [1.08, ROCK + 0.18], [1.02, ROCK + 0.2], [1.12, ROCK + 0.25], [1.12, ROCK + 0.34], [1, ROCK + 0.4],
    [0.88, ROCK + 0.43], [0.86, PLINTH - 0.04], [0.8, PLINTH]];
  const rings = profile.map(([r, h]) => Array.from({ length: 28 }, (_, i) => polar((2 * Math.PI * i) / 28, r, h)));
  skin(shape, rings, (i, k) => (k === 3 || k === 4 ? [HAIR, STONE][i % 2] : STONE));
  disc(shape, rings[rings.length - 1], PLINTH, STONE);
}

// ---------- Figures ----------

/** Tube de section elliptique suivant une suite de [point, demi-largeur, demi-épaisseur] ; `folds` : plis, plus creux vers le début. */
function tube(shape, stops, side, color, count = 10, folds = 0) {
  const across = new THREE.Vector3(...side).normalize();
  const spine = stops.map(([p]) => new THREE.Vector3(...p));
  const rings = stops.map(([, wide, thick], i) => {
    const way = spine[Math.min(i + 1, spine.length - 1)].clone().sub(spine[Math.max(i - 1, 0)]).normalize();
    const x = across.clone().addScaledVector(way, -across.dot(way)).normalize();
    const y = way.clone().cross(x);
    return Array.from({ length: count }, (_, k) => {
      const a = (2 * Math.PI * k) / count;
      const pleat = 1 + folds * (1 - i / stops.length) * Math.cos(6 * a + i);
      return spine[i].clone().addScaledVector(x, pleat * wide * Math.cos(a)).addScaledVector(y, pleat * thick * Math.sin(a)).toArray();
    });
  });
  const cap = (p) => rings[0].map(() => p.toArray());
  skin(shape, [cap(spine[0]), ...rings, cap(spine[spine.length - 1])], color);
}

/**
 * Une Grâce, adossée aux deux autres et tournée vers `angle`. Repère du corps : x vers sa gauche, y haut, z devant.
 * Buste nu, drapé noué sur les hanches, jambe libre avancée ; `arms` : coudes et mains.
 */
function grace(shape, angle, { sway, turnHead, arms }) {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  // Le devant du corps regarde `angle` ; sa gauche en est à 90° dans le sens trigonométrique.
  const at = (x, y, z) => {
    const [u, v] = [c * (z + 0.24) - s * x, s * (z + 0.24) + c * x];
    return [u, PLINTH + y, -v];
  };
  const left = [-s, 0, -c];
  const w = sway;
  // Jambes et drapé.
  tube(shape, [[at(0.07 * w, 0, 0.02), 0.15, 0.12], [at(0.08 * w, 0.3, 0.02), 0.17, 0.15], [at(0.1 * w, 0.7, 0.02), 0.22, 0.18],
    [at(0.1 * w, 1.0, 0.0), 0.255, 0.21], [at(0.09 * w, 1.25, 0), 0.27, 0.205], [at(0.06 * w, 1.36, 0), 0.235, 0.175]], left, DRAPE, 20, 0.16);
  tube(shape, [[at(-0.17 * w, 0.02, 0.14), 0.065, 0.07], [at(-0.17 * w, 0.12, 0.08), 0.05, 0.055], [at(-0.19 * w, 0.4, 0.14), 0.085, 0.085],
    [at(-0.18 * w, 0.66, 0.22), 0.09, 0.09], [at(-0.1 * w, 0.95, 0.12), 0.13, 0.13], [at(-0.04 * w, 1.15, 0.06), 0.14, 0.13]], left, MARBLE, 9);
  tube(shape, [[at(-0.17 * w, 0.04, 0.08), 0.05, 0.045], [at(-0.18 * w, 0.03, 0.27), 0.055, 0.03]], left, MARBLE, 6);
  // Plis en biais, nœud et pan du drapé.
  for (const [h0, h1, fat] of [[1.32, 1.18, 0.05], [1.22, 1.02, 0.045], [1.1, 0.8, 0.04]]) {
    tube(shape, [[at(0.27 * w, h0, 0.02), fat, fat], [at(0.17 * w, h0 - 0.02, 0.17), fat, fat], [at(-0.05 * w, (h0 + h1) / 2, 0.2), fat, fat], [at(-0.21 * w, h1, 0.1), fat, fat]], [0, 1, 0], DRAPE, 6);
  }
  tube(shape, [[at(0.16 * w, 1.24, 0.18), 0.075, 0.06], [at(0.18 * w, 0.95, 0.2), 0.065, 0.04], [at(0.2 * w, 0.6, 0.18), 0.09, 0.04], [at(0.17 * w, 0.42, 0.15), 0.04, 0.02]], left, DRAPE, 7);
  // Buste, un peu hanché.
  tube(shape, [[at(0.07 * w, 1.28, 0), 0.215, 0.16], [at(0.04 * w, 1.42, 0), 0.19, 0.145], [at(0, 1.56, 0.01), 0.165, 0.125],
    [at(-0.02 * w, 1.72, 0.02), 0.185, 0.135], [at(-0.03 * w, 1.86, 0.02), 0.215, 0.135], [at(-0.03 * w, 1.96, 0), 0.2, 0.105], [at(-0.03 * w, 2.03, -0.01), 0.1, 0.08]], left, MARBLE, 14);
  for (const x of [-0.09, 0.09]) ball(shape, at(x - 0.02 * w, 1.775, 0.09), [0.078, 0.08, 0.075], MARBLE, 7, 5);
  // Tête, cheveux et chignon.
  const [hx, hz] = [-0.03 * w + 0.05 * turnHead, 0.05];
  tube(shape, [[at(-0.03 * w, 1.98, 0), 0.07, 0.07], [at(hx, 2.16, hz - 0.02), 0.06, 0.06]], left, MARBLE, 8);
  ball(shape, at(hx, 2.24, hz), [0.115, 0.15, 0.115], MARBLE, 9, 7);
  ball(shape, at(hx - 0.02 * turnHead, 2.285, hz - 0.045), [0.135, 0.13, 0.135], HAIR, 8, 6);
  ball(shape, at(hx - 0.05 * turnHead, 2.36, hz - 0.13), [0.07, 0.065, 0.07], HAIR, 6, 4);
  // Bras : épaule, coude, main.
  for (const { from, elbow, hand } of arms) {
    const mid = (p, q, t) => p.map((x, i) => x + (q[i] - x) * t);
    tube(shape, [[at(...from), 0.075, 0.075], [at(...mid(from, elbow, 0.5)), 0.068, 0.065], [at(...elbow), 0.055, 0.055],
      [at(...mid(elbow, hand, 0.4)), 0.055, 0.05], [at(...hand), 0.036, 0.034]], left, MARBLE, 6);
    ball(shape, at(...hand), [0.055, 0.06, 0.055], MARBLE, 5, 4);
  }
}

/** Les trois sœurs : deux lèvent une guirlande au-dessus de leurs têtes, la troisième la laisse pendre. */
function graces(shape) {
  const top = -0.24; // recul de l'axe du groupe, dans le repère d'un corps
  const raised = (x) => ({ from: [x, 1.93, 0], elbow: [x * 1.75, 2.25, 0.02], hand: [x * 0.4, 2.62, top + 0.1] });
  const behindHead = (x) => ({ from: [x, 1.93, 0], elbow: [x * 2.1, 2.2, 0], hand: [x * 0.6, 2.33, -0.06] });
  const hanging = (x) => ({ from: [x, 1.93, 0], elbow: [x * 1.45, 1.55, 0.02], hand: [x * 1.35, 1.18, 0.14] });
  grace(shape, rad(200), { sway: -1, turnHead: 1, arms: [raised(0.2), hanging(-0.2)] });
  grace(shape, rad(320), { sway: 1, turnHead: -1, arms: [raised(-0.2), behindHead(0.2)] });
  grace(shape, rad(80), { sway: -1, turnHead: -1, arms: [raised(0.2), hanging(-0.2)] });
  // Guirlande de fleurs au sommet, puis entre deux figures.
  for (let i = 0; i < 7; i += 1) ball(shape, [0.14 * Math.cos(i * 0.9), PLINTH + 2.62 + 0.04 * (i % 2), 0.14 * Math.sin(i * 0.9)], [0.07, 0.06, 0.07], HAIR, 6, 4);
}

/** Couple d'enfants assis sur le rocher. */
function children(shape, angle) {
  const a = rad(angle);
  const h = 37.55;
  const out = crag(a, (h - RIM + 0.4) / (ROCK - RIM + 0.4)) + 0.12;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const at = (x, y, z) => [c * (out + z) - s * x, h + y, -(s * (out + z) + c * x)];
  const left = [-s, 0, -c];
  ball(shape, at(0, -0.22, -0.08), [0.5, 0.25, 0.5], ROCKS[3], 8, 5);
  for (const way of [-1, 1]) {
    tube(shape, [[at(0.24 * way, 0, 0), 0.17, 0.16], [at(0.21 * way, 0.2, 0), 0.16, 0.14], [at(0.17 * way, 0.42, 0), 0.13, 0.1], [at(0.15 * way, 0.5, 0), 0.06, 0.06]], left, MARBLE, 8);
    ball(shape, at(0.13 * way, 0.64, 0.03), [0.15, 0.17, 0.15], MARBLE, 8, 5);
    ball(shape, at(0.14 * way, 0.71, -0.03), [0.165, 0.14, 0.165], HAIR, 7, 5);
    tube(shape, [[at(0.27 * way, 0, 0.06), 0.1, 0.1], [at(0.42 * way, 0.02, 0.24), 0.085, 0.085], [at(0.18 * way, -0.08, 0.36), 0.05, 0.05]], [0, 1, 0], MARBLE, 6);
    tube(shape, [[at(0.29 * way, 0.38, 0.02), 0.065, 0.065], [at(0.36 * way, 0.18, 0.12), 0.055, 0.055], [at(0.08 * way, 0.12, 0.18), 0.04, 0.04]], left, MARBLE, 5);
  }
}

/** Jets au pied du bassin, en petits arcs. */
function jets(shape) {
  for (let i = 0; i < 18; i += 1) {
    const angle = rad(i * 20 + 10);
    const points = [[3.72, 0.02], [3.82, 0.3], [4, 0.38], [4.2, 0.24], [4.3, 0]].map(([r, h]) => [polar(angle, r, FLOOR + h), 0.022, 0.022]);
    tube(shape, points, [-Math.sin(angle), 0, -Math.cos(angle)], '#e8f1f3', 3);
  }
}

/** Normales moyennées aux sommets confondus : les sculptures deviennent lisses. */
function smooth(mesh) {
  const { position, normal } = mesh.geometry.attributes;
  const sums = new Map();
  const key = (i) => [position.getX(i), position.getY(i), position.getZ(i)].map((x) => Math.round(x * 2000)).join();
  for (let i = 0; i < position.count; i += 1) {
    const sum = sums.get(key(i)) ?? sums.set(key(i), new THREE.Vector3()).get(key(i));
    sum.add(new THREE.Vector3().fromBufferAttribute(normal, i));
  }
  for (let i = 0; i < position.count; i += 1) {
    const { x, y, z } = sums.get(key(i)).clone().normalize();
    normal.setXYZ(i, x, y, z);
  }
  return mesh;
}

export function build() {
  const group = new THREE.Group();
  const stone = new Facets({ stone: true, glow: 0.3 });
  const nature = new Facets({ glow: 0.2 }); // rocher, verdure et eau
  const figures = new Facets({ glow: 0.4 });
  steps(stone);
  basin(stone, nature);
  rock(nature);
  jets(nature);
  plinth(stone);
  graces(figures);
  for (const angle of [15, 135, 255]) children(figures, angle);
  group.add(stone.mesh(), nature.mesh(), smooth(figures.mesh()));
  return group;
}
