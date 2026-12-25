// Gare Saint-Roch : bâtiment de 1844, dalle au-dessus des voies et nef de 2014.
// Plan et altitudes mesurés sur le LiDAR HD et la photo aérienne de l'IGN ; façades d'après photos.
// Repère : u le long des voies, vers le nord-est ; v vers la place ; h altitude ; tout en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#ebe2cc';
const STONE_DARK = '#d8ccb2';
const CONCRETE = '#dcd5c6';
const PAVING = '#c9c2b4';
const WHITE = '#eceeec';
const METAL = '#a9adb0';
const DARK = '#4b4d50';
const WOOD = '#b2967c';
const CLADDING = '#77716c';
const SEDUM = '#a48f80';
const GLASS = '#83979a';
const DOOR = '#6f8083';
const ETFE = '#a7bbd0';
const GREEN = '#7d9a58';
const PLANTERS = ['#d2588c', '#4fa9a0', '#d98a3d'];

const FOOT = 25; // pied des murs, sous le terrain
const MODULE = 3.33; // entraxe des colonnes et des arcades

// Bâtiment de 1844 : nus de façade.
const LONG = 44.6; // demi-longueur
const PORCH = { half: 12.5, v: -0.9, column: -1.32 };
const WING = { from: 14.5, v: -0.85, top: 30.05 };
const WALL = -4.2;
const TERRACE = 33.3;
const STOREY = { v: -8.15, back: -16.3, top: 37.2 };

// Moulures : [saillie, altitude], de bas en haut.
const ENTABLATURE = [[0, 32.4], [0, 32.82], [0.07, 32.82], [0.07, 32.9], [0, 32.9], [0, 33.42], [0.1, 33.42], [0.1, 33.56], [0.48, 33.62], [0.48, 33.78],
  [0.6, 33.92], [-0.3, 34.02], [-0.3, 34.58], [-0.22, 34.6], [-0.22, 34.76], [-0.95, 34.76], [-0.95, TERRACE]];
const WING_TOP = [[0, WING.top], [0, 30.5], [0.06, 30.5], [0.06, 30.6], [0, 30.6], [0, 31], [0.1, 31.02], [0.34, 31.14], [0.34, 31.26], [0.44, 31.36],
  [0.04, 31.42], [0.04, 31.74], [-0.35, 31.74], [-0.35, 31.5]];

// Dalle des voyageurs, puits de lumière ouverts sur les voies, et nef.
const DECK = 33.4;
const DECK_EDGE = [[-166, -9], [-157, -9], [-157, -15.3], [-79.3, -15.3], [-79.3, -8.7], [-LONG, -8.7], [-LONG, -15.5], [61.5, -15.5], [61.5, -46.7], [51, -46.7], [51, -61.7], [-161.6, -61.7]];
const NORTH_WELLS = [[-130.8, -122.2], [-81.7, -73.5], [-23.7, -15.5], [15.5, 23.5]];
const SOUTH_WELLS = [[-130.8, -122], [-81.7, -73.3], [-19.2, -12.2], [12.2, 19.2]];
const NORTH_ROOFS = [[-151, -118.2], [-112.4, -53.2], [-47.4, 44.3]];
const SOUTH_ROOFS = [[-151, -118.2], [-112.3, -72.6], [-70, -66], [-63.6, -53], [-41, -37], [-34.4, 44.3]];
const NORTH_SEDUM = [[-150.4, -131.6], [-111.8, -82.6], [-72.6, -53.8], [-44, -24.6], [-14.6, -5], [4.6, 14.6], [24.4, 43.6]];
const SOUTH_SEDUM = [[-150.4, -131.6], [-111.6, -82.6], [-63, -53.6], [-33.8, -20], [-11.4, 11.4], [20, 43.6]];
const NAVE = { from: -151.1, to: 44.2, v: -39.55, bays: 60 };
// Demi-coupe de la nef : [écart à l'axe, altitude].
const OGIVE = [[6.95, DECK], [6.72, 35.2], [6.4, 37.3], [6.05, 38.95], [5.6, 40.1], [5.05, 41.05], [4.3, 42.1], [3.5, 43], [2.5, 43.95], [1.35, 44.85], [0, 45.65]];

// Voies [u, v] et quais, relevés sur la photo aérienne ; droits sous la dalle.
const TRACKS = [
  [[-140, -22.8], [62, -22.8], [100, -22.3], [118, -21.9], [134, -21.2]],
  [[-140, -26.5], [62, -26.5], [100, -26.1], [118, -25.7], [134, -25]],
  [[-140, -37], [62, -37], [95, -36], [115, -34.4], [136, -32.2]],
  [[-140, -40.4], [62, -40.4], [90, -39.4], [110, -37.8], [136, -34.9]],
  [[-140, -50.6], [55, -50.2], [70, -48.8], [85, -47], [100, -45.2], [118, -42.2], [136, -38.6]],
];
const PLATFORMS = [
  { north: [[-140, -15.6], [125, -15.6]], south: [[-140, -21.1], [62, -21.1], [100, -20.6], [125, -19.8]] },
  { north: [[-140, -28.9], [62, -28.9], [110, -28.4], [132, -27.4]], south: [[-140, -35.2], [62, -35.2], [108, -33], [132, -30.4]] },
  { north: [[-140, -42.8], [62, -42.8], [94, -41.7]], south: [[-140, -48.1], [62, -47.9], [94, -44.7]] },
];
// Passerelle vers la rue Jules-Ferry : [u, bord nord, bord sud, altitude].
const FOOTBRIDGE = [[61.5, -15.6, -20.3, 33.4], [100, -15.6, -20.4, 33.2], [110, -15.5, -20.2, 33.1], [118, -16.2, -19.7, 32.8], [126, -15.4, -18.9, 32.6], [134, -14.6, -18.2, 32.4], [139.5, -14, -17.5, 32.2]];

const at = ([u, v], h) => [u, h, -v];
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const range = (n) => Array.from({ length: n }, (_, i) => i);
const pairs = (list) => list.slice(1).map((b, i) => [list[i], b]);

// Les facettes sont orientées vers l'extérieur : le rendu décale les ombres selon la normale.
const [UP, DOWN, STREET] = [[0, 1, 0], [0, -1, 0], [0, 0, -1]];

/** Facette dont la normale regarde vers `toward`. */
function face(shape, [a, b, c, d], toward, color, pattern) {
  const [p, q] = [a.map((x, i) => c[i] - x), b.map((x, i) => d[i] - x)];
  const normal = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const outward = normal.reduce((sum, x, i) => sum + x * toward[i], 0) >= 0;
  shape.quad(...(outward ? [a, b, c, d] : [b, a, d, c]), color, pattern);
}

/** Triangle, compté comme un quadrilatère aplati. */
function triangle(shape, corners, toward, color) {
  const [a, b, c] = corners.map((p) => new THREE.Vector3(...p));
  const outward = b.sub(a).cross(c.sub(a)).dot(new THREE.Vector3(...toward)) >= 0;
  const [p, q, r] = outward ? corners : [...corners].reverse();
  shape.quad(p, q, r, r, color);
}

const turning = (ring) => Math.sign(ring.reduce((sum, [x, y], i) => sum + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y, 0));

/** Mur dont l'extérieur est à gauche, en allant de a vers b. */
const wall = (shape, a, b, low, high, color, pattern) =>
  shape.quad(at(b, low), at(a, low), at(a, high), at(b, high), color, pattern);

/** Mur à lames horizontales, extérieur à gauche. */
const slats = (shape, a, b, low, high, color) =>
  shape.quad(at(a, low), at(a, high), at(b, high), at(b, low), color, ['ribs', 0.3]);

const rectangle = ([u0, u1], [v0, v1]) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];

function box(shape, [u0, u1], [v0, v1], [h0, h1], color, top = color) {
  const ring = rectangle([u0, u1], [v0, v1]);
  ring.forEach((p, i) => wall(shape, ring[(i + 1) % 4], p, h0, h1, color));
  face(shape, ring.map((p) => at(p, h0)), DOWN, color);
  face(shape, ring.map((p) => at(p, h1)), UP, top);
}

/** Dalle à contour quelconque, percée. */
function plate(shape, edge, holes, low, high, top, side = top) {
  const flat = (list) => list.map(([x, y]) => new THREE.Vector2(x, y));
  const all = [edge, ...holes].flat();
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat(edge), holes.map(flat))) {
    triangle(shape, [a, b, c].map((i) => at(all[i], high)), UP, top);
    triangle(shape, [a, b, c].map((i) => at(all[i], low)), DOWN, side);
  }
  for (const ring of [edge, ...holes]) {
    const ordered = (turning(ring) < 0) === (ring === edge) ? ring : [...ring].reverse();
    ordered.forEach((p, i) => wall(shape, p, ordered[(i + 1) % ring.length], low, high, side));
  }
}

/** Moulure le long d'un tracé dont l'extérieur est à gauche. */
function moulding(shape, path, profile, color) {
  const normal = ([a, b]) => [-(b[1] - a[1]) / far(a, b), (b[0] - a[0]) / far(a, b)];
  const sides = pairs(path).map(normal);
  const out = path.map((_, i) => {
    const [m, n] = [sides[Math.max(0, i - 1)], sides[Math.min(sides.length - 1, i)]];
    const k = 1 + m[0] * n[0] + m[1] * n[1];
    return [(m[0] + n[0]) / k, (m[1] + n[1]) / k];
  });
  const spot = (i, [d, h]) => at([path[i][0] + out[i][0] * d, path[i][1] + out[i][1] * d], h);
  for (let i = 0; i + 1 < path.length; i += 1) {
    for (const [low, high] of pairs(profile)) shape.quad(spot(i + 1, low), spot(i, low), spot(i, high), spot(i + 1, high), color);
  }
}

/** Volume de révolution : [rayon, altitude], de bas en haut. */
function lathe(shape, centre, rings, sides, color) {
  const spot = ([r, h], i) => at([centre[0] + r * Math.cos((2 * Math.PI * i) / sides), centre[1] + r * Math.sin((2 * Math.PI * i) / sides)], h);
  for (const [low, high] of pairs(rings)) {
    for (let i = 0; i < sides; i += 1) shape.quad(spot(low, i), spot(low, i + 1), spot(high, i + 1), spot(high, i), color);
  }
}

/** Silhouette [u, h] découpée face à la place. */
function relief(shape, outline, front, back, color) {
  const flat = outline.map(([x, y]) => new THREE.Vector2(x, y));
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) {
    triangle(shape, [a, b, c].map((i) => at([outline[i][0], front], outline[i][1])), STREET, color);
  }
  const way = turning(outline);
  outline.forEach(([u, h], i) => {
    const [x, y] = outline[(i + 1) % outline.length];
    face(shape, [at([u, front], h), at([x, front], y), at([x, back], y), at([u, back], h)], [way * (y - h), way * (u - x), 0], color);
  });
}

// Lettres en traits, dans un carré de côté 1.
const LETTERS = {
  A: [[[0, 0], [0.5, 1], [1, 0]], [[0.2, 0.36], [0.8, 0.36]]],
  C: [[[1, 0.8], [0.7, 1], [0.3, 1], [0, 0.72], [0, 0.28], [0.3, 0], [0.7, 0], [1, 0.2]]],
  D: [[[0, 0], [0, 1], [0.55, 1], [0.95, 0.7], [0.95, 0.3], [0.55, 0], [0, 0]]],
  E: [[[0.8, 0], [0, 0], [0, 1], [0.8, 1]], [[0, 0.5], [0.7, 0.5]]],
  F: [[[0, 0], [0, 1], [0.8, 1]], [[0, 0.5], [0.7, 0.5]]],
  G: [[[1, 0.8], [0.7, 1], [0.3, 1], [0, 0.72], [0, 0.28], [0.3, 0], [0.7, 0], [1, 0.2], [1, 0.45], [0.6, 0.45]]],
  H: [[[0, 0], [0, 1]], [[1, 0], [1, 1]], [[0, 0.5], [1, 0.5]]],
  I: [[[0.5, 0], [0.5, 1]]],
  L: [[[0, 1], [0, 0], [0.8, 0]]],
  M: [[[0, 0], [0, 1], [0.5, 0.3], [1, 1], [1, 0]]],
  N: [[[0, 0], [0, 1], [1, 0], [1, 1]]],
  O: [[[0.3, 0], [0, 0.28], [0, 0.72], [0.3, 1], [0.7, 1], [1, 0.72], [1, 0.28], [0.7, 0], [0.3, 0]]],
  P: [[[0, 0], [0, 1], [0.7, 1], [0.95, 0.8], [0.7, 0.5], [0, 0.5]]],
  R: [[[0, 0], [0, 1], [0.7, 1], [0.95, 0.8], [0.7, 0.5], [0, 0.5]], [[0.5, 0.5], [1, 0]]],
  S: [[[0.95, 0.85], [0.7, 1], [0.3, 1], [0.05, 0.78], [0.3, 0.55], [0.7, 0.47], [0.95, 0.22], [0.7, 0], [0.3, 0], [0.05, 0.15]]],
  T: [[[0, 1], [1, 1]], [[0.5, 0], [0.5, 1]]],
  '-': [[[0.2, 0.5], [0.8, 0.5]]],
};

/** Enseigne de `from` à `to`, points du plan vus de gauche à droite. */
function sign(shape, text, from, to, foot, tall, color) {
  const step = 1 / text.length;
  [...text].forEach((letter, i) => {
    for (const stroke of LETTERS[letter] ?? []) {
      const spots = stroke.map(([x, y]) => at(mix(from, to, (i + 0.14 + x * 0.68) * step), foot + y * tall));
      for (const [a, b] of pairs(spots)) shape.beam(a, b, tall * 0.13, tall * 0.13, color);
    }
  });
}

/** Paroi vitrée et ses montants, en saillie du côté gauche du tracé. */
function glazing(glass, frame, a, b, low, high, step, color = GLASS) {
  wall(glass, a, b, low, high, color);
  const long = far(a, b);
  const n = Math.max(1, Math.round(long / step));
  const [du, dv] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
  const near = ([u, v]) => [u - dv * 0.05, v + du * 0.05];
  for (let i = 0; i <= n; i += 1) {
    const p = mix(a, b, i / n);
    const half = [du * 0.04, dv * 0.04];
    wall(frame, near([p[0] - half[0], p[1] - half[1]]), near([p[0] + half[0], p[1] + half[1]]), low, high, METAL);
  }
}

// ---------------------------------------------------------------- 1844

/** Triglyphes d'une frise, d'un point à l'autre ; `v` : nu du mur. */
function triglyphs(stone, from, to, v) {
  const n = Math.round((to - from) / (MODULE / 3));
  const step = (to - from) / n;
  for (let i = 0; i < n; i += 1) {
    const u = from + (i + 0.5) * step;
    const [a, b, front] = [u - 0.27, u + 0.27, v + 0.07];
    wall(stone, [a, front], [b, front], 32.94, 33.4, STONE, ['ribs', 0.18]);
    for (const x of [a, b]) wall(stone, ...(x === a ? [[x, v], [x, front]] : [[x, front], [x, v]]), 32.94, 33.4, STONE);
    wall(stone, [a, v + 0.06], [b, v + 0.06], 32.76, 32.82, STONE_DARK);
  }
  wall(stone, [from, v + 0.12], [to, v + 0.12], 33.43, 33.55, STONE, ['ribs', 0.2]); // denticules
}

function wing(stone, glass, side) {
  const [u0, u1] = side > 0 ? [WING.from, LONG] : [-LONG, -WING.from];
  const { v, top } = WING;
  const pier = 1.5;
  const bays = 9;
  const step = (u1 - u0 - pier) / bays;
  for (let i = 0; i <= bays; i += 1) {
    const u = u0 + pier / 2 + i * step;
    box(stone, [u - pier / 2, u + pier / 2], [v - 0.7, v], [FOOT, top], STONE);
    for (const [half, out, low, high] of [[0.52, 0.07, FOOT, top], [0.57, 0.12, FOOT, 27.25], [0.57, 0.12, 29.72, 29.95]]) {
      box(stone, [u - half, u + half], [v, v + out], [low, high], STONE);
    }
    if (i === bays) break;
    const [a, b] = [u + pier / 2, u + step - pier / 2];
    // Vers la rue Jules-Ferry, deux travées sont pleines.
    const blind = side > 0 && i > bays - 4 && i < bays - 1;
    wall(blind ? stone : glass, [a, v - 0.5], [b, v - 0.5], FOOT, top, blind ? '#8d7f74' : DOOR);
    if (blind) continue;
    for (const h of [27.7, 28.55, 29.4]) stone.beam(at([a, v - 0.46], h), at([b, v - 0.46], h), 0.05, 0.06, DARK);
    stone.beam(at([(a + b) / 2, v - 0.46], 26), at([(a + b) / 2, v - 0.46], top), 0.06, 0.06, DARK);
  }
  const path = [[u0, WALL], [u0, v], [u1, v], [u1, WALL]];
  wall(stone, path[0], path[1], FOOT, top, STONE);
  wall(stone, path[2], path[3], FOOT, top, STONE);
  moulding(stone, path, WING_TOP, STONE);
  stone.quad(at([u0, WALL], 31.5), at([u1, WALL], 31.5), at([u1, v], 31.5), at([u0, v], 31.5), '#a3948a');
}

/** Mur aux neuf arcades, au fond du portique. */
function arcade(stone, glass) {
  const [half, spring, top] = [0.88, 30.45, 32.4];
  const steps = 14;
  const arc = (centre, r, i) => [centre - r * Math.cos((Math.PI * i) / steps), spring + r * Math.sin((Math.PI * i) / steps)];
  for (const bay of range(9)) {
    const u = (bay - 4) * MODULE;
    const [left, right] = [Math.max(-WING.from, u - MODULE / 2), Math.min(WING.from, u + MODULE / 2)];
    for (const [a, b] of [[left, u - half], [u + half, right]]) wall(stone, [a, WALL], [b, WALL], FOOT, top, STONE);
    wall(stone, [u - half, WALL], [u - half, WALL - 0.45], FOOT, spring, STONE_DARK);
    wall(stone, [u + half, WALL - 0.45], [u + half, WALL], FOOT, spring, STONE_DARK);
    for (const i of range(steps)) {
      const [[a, ha], [b, hb]] = [arc(u, half, i), arc(u, half, i + 1)];
      face(stone, [at([a, WALL], ha), at([b, WALL], hb), at([b, WALL], top), at([a, WALL], top)], STREET, STONE);
      face(stone, [at([a, WALL], ha), at([b, WALL], hb), at([b, WALL - 0.45], hb), at([a, WALL - 0.45], ha)], DOWN, STONE_DARK);
      // Archivolte.
      const [[c, hc], [d, hd]] = [arc(u, half + 0.3, i), arc(u, half + 0.3, i + 1)];
      const front = WALL + 0.08;
      face(stone, [at([a, front], ha), at([b, front], hb), at([d, front], hd), at([c, front], hc)], STREET, STONE);
      face(stone, [at([c, front], hc), at([d, front], hd), at([d, WALL], hd), at([c, WALL], hc)], UP, STONE);
    }
    wall(glass, [u - half, WALL - 0.45], [u + half, WALL - 0.45], FOOT, spring + half, DOOR);
    for (const x of [-0.3, 0.3]) stone.beam(at([u + x, WALL - 0.4], 26), at([u + x, WALL - 0.4], spring), 0.06, 0.06, DARK);
    for (const h of [29.2, spring]) stone.beam(at([u - half, WALL - 0.4], h), at([u + half, WALL - 0.4], h), 0.06, 0.1, DARK);
    for (const s of [-1, 1]) box(stone, [u + s * 1.04 - 0.16, u + s * 1.04 + 0.16], [WALL, WALL + 0.11], [spring - 0.16, spring], STONE);
  }
  for (const i of range(8)) {
    const u = (i - 3.5) * MODULE;
    box(stone, [u - 0.31, u + 0.31], [WALL, WALL + 0.14], [FOOT, 32.1], STONE);
    box(stone, [u - 0.38, u + 0.38], [WALL, WALL + 0.2], [32.1, 32.4], STONE);
  }
}

function porch(stone, modern) {
  const { half, v, column } = PORCH;
  for (const i of range(8)) {
    const u = (i - 3.5) * MODULE;
    box(stone, [u - 0.5, u + 0.5], [column - 0.5, column + 0.5], [FOOT, 27.05], STONE);
    lathe(stone, [u, column], [[0.49, 27.05], [0.49, 27.17], [0.41, 27.24], [0.41, 28.7], [0.385, 30.2], [0.345, 31.78], [0.38, 31.8], [0.38, 31.86], [0.345, 31.88], [0.345, 32.04], [0.46, 32.2]], 20, STONE);
    box(stone, [u - 0.48, u + 0.48], [column - 0.48, column + 0.48], [32.2, 32.4], STONE);
    stone.beam(at([u, column], 32.3), at([u, WALL], 32.3), 0.45, 0.34, STONE);
  }
  const path = [[-half, WALL], [-half, v], [half, v], [half, WALL]];
  moulding(stone, path, ENTABLATURE.slice(0, -2), STONE);
  triglyphs(stone, -half, half, v);
  const cover = (h) => rectangle([-half, half], [WALL, v]).map((p) => at(p, h));
  face(stone, cover(32.42), DOWN, STONE);
  face(stone, cover(34.1), UP, '#b9ab98');
  crown(stone, modern, v - 0.3);
}

/** Attique central : horloge, blason, guirlandes et amortissements. */
function crown(stone, modern, v) {
  const mirrored = (right) => [...right, ...right.map(([u, h]) => [-u, h]).reverse()];
  box(stone, [-5.3, 5.3], [v - 0.5, v + 0.04], [34.7, 35.2], STONE);
  box(stone, [-5.4, 5.4], [v - 0.55, v + 0.1], [35.14, 35.26], STONE);
  for (const u of [-5.15, -3.1, 3.1, 5.15]) {
    const big = Math.abs(u) > 5;
    box(stone, [u - 0.27, u + 0.27], [v - 0.5, v + 0.14], [34.1, big ? 35.4 : 35.3], STONE);
    const [foot, r] = big ? [35.4, 0.36] : [35.3, 0.26];
    lathe(stone, [u, v - 0.18], [[r * 0.6, foot], [r, foot + r * 0.5], [r * 0.8, foot + r * 1.2], [0, foot + r * 1.7]], 8, STONE_DARK);
  }
  relief(stone, mirrored([[1.75, 34.7], [1.6, 35.05], [1.2, 35.4], [0.98, 35.85], [0.98, 36.5], [1.1, 36.62], [0.72, 36.7], [0.5, 36.86]]), v + 0.16, v - 0.4, STONE);
  for (const s of [-1, 1]) box(stone, [s * 1.02 - 0.14, s * 1.02 + 0.14], [v - 0.3, v + 0.26], [36.05, 36.6], STONE_DARK);
  // Blason de la ville, simplifié.
  relief(stone, mirrored([[0.12, 36.8], [0.42, 36.95], [0.5, 37.35], [0.38, 37.6], [0.14, 37.72]]), v + 0.2, v - 0.25, STONE_DARK);
  relief(stone, mirrored([[0.06, 36.95], [0.25, 37.1], [0.27, 37.45]]), v + 0.27, v + 0.2, STONE);
  const [clock, front] = [36.05, v + 0.24];
  const dial = (r, turn) => [r * Math.sin(turn), clock + r * Math.cos(turn)];
  const ring = (r) => range(24).map((i) => dial(r, (i * Math.PI) / 12));
  relief(stone, ring(0.72), front - 0.03, v, STONE_DARK);
  relief(modern, ring(0.61), front, v, '#ffffff');
  for (const i of range(12)) stone.beam(...[0.47, 0.56].map((r) => { const [u, h] = dial(r, (i * Math.PI) / 6); return at([u, front + 0.02], h); }), 0.05, 0.03, DARK);
  // Dix heures dix, lues de la place : la droite est du côté des u négatifs.
  for (const [r, turn] of [[0.32, 0.97], [0.48, -1.05]]) stone.beam(at([0, front + 0.03], clock), at([dial(r, turn)[0], front + 0.03], dial(r, turn)[1]), 0.06, 0.04, DARK);
  for (const s of [-1, 1]) {
    for (const [a, b, ha, hb, sag] of [[0.15, 1.7, 35.3, 35.2, 0.4], [1.7, 3.1, 35.2, 35.15, 0.35], [3.1, 4.6, 35.15, 34.85, 0.25]]) {
      const spot = (k) => at([s * (a + (b - a) * k), v + 0.24], ha + (hb - ha) * k - 4 * sag * k * (1 - k));
      for (const i of range(7)) stone.beam(spot(i / 7), spot((i + 1) / 7), 0.17, 0.17, STONE_DARK);
    }
  }
}

function historic(stone, modern, glass) {
  for (const side of [-1, 1]) {
    wing(stone, glass, side);
    triglyphs(stone, side > 0 ? PORCH.half : -LONG, side > 0 ? LONG : -PORCH.half, WALL);
    const flank = [[side * LONG, WALL], [side * LONG, STOREY.back]];
    wall(stone, ...(side > 0 ? flank : flank.reverse()), FOOT, TERRACE, STONE);
    const over = [[side * PORCH.half, WALL], [side * LONG, WALL]];
    wall(stone, ...(side > 0 ? over : over.reverse()), 31.4, 32.4, STONE);
  }
  moulding(stone, [[-LONG, STOREY.v], [-LONG, WALL], [LONG, WALL], [LONG, STOREY.v]], ENTABLATURE, STONE);
  arcade(stone, glass);
  porch(stone, modern);
}

// ---------------------------------------------------------------- 2014

/** Étage vitré en retrait sur le bâtiment de 1844, et l'auvent qui porte l'enseigne. */
function storey(modern, glass) {
  const { v, back, top } = STOREY;
  face(modern, rectangle([-LONG, LONG], [v, WALL]).map((p) => at(p, TERRACE)), UP, METAL);
  const ring = [[-LONG, back], [-LONG, v], [LONG, v], [LONG, back]];
  for (const [a, b] of pairs(ring)) glazing(glass, modern, a, b, TERRACE, top, 1.65);
  modern.beam(at([-LONG, v + 0.05], 36.2), at([LONG, v + 0.05], 36.2), 0.08, 0.08, METAL);
  box(modern, [-LONG - 0.1, LONG + 0.1], [back, v + 0.15], [top, top + 0.22], DARK, '#77797e');
  for (const u of [0, 12.3]) for (const d of [-9.6, -12.2]) box(modern, [u - 1.4, u + 1.4], [d - 0.9, d + 0.9], [top, top + 0.5], WHITE);
  for (const [a, b, c, d] of [[24, 40, -14.2, -13.4], [31, 34, -11.5, -10], [37.5, 40, -13.4, -10.4], [25, 27, -11, -9.6]]) box(modern, [a, b], [c, d], [top, top + 1.1], METAL);
  for (const u of [-43, -41.2, -39.4]) modern.beam(at([u, v - 0.3], top + 0.35), at([u, back], top + 0.35), 0.35, 0.3, METAL);

  const [front, rear] = [-16.5, -22.1];
  const roof = [[-44.8, front, 38.6], [44.5, front, 38.6], [44.5, rear, 38.1], [-44.8, rear, 38.1]];
  for (const low of [0, 0.3]) face(modern, roof.map(([u, w, h]) => at([u, w], h - low)), low ? DOWN : UP, low ? WHITE : '#d9d6cd');
  roof.forEach(([u, w, h], i) => {
    const [x, y, k] = roof[(i + 1) % 4];
    face(modern, [at([u, w], h - 0.3), at([x, y], k - 0.3), at([x, y], k), at([u, w], h)], [y - w, 0, x - u].map((d) => -d), WHITE);
  });
  for (let u = -44; u <= 44; u += 6.75) for (const w of [-16.6, -21.6]) modern.beam(at([u, w], DECK), at([u, w], 38), 0.18, 0.18, WHITE);
  sign(modern, 'GARE DE MONTPELLIER SAINT-ROCH', [14.5, front], [-13.5, front], 38.7, 0.85, WHITE);
  box(modern, [-17.8, -15], [front - 0.1, front + 0.1], [38.75, 39.75], '#a8274d');
  sign(modern, 'SNCF', [-15.3, front + 0.14], [-17.5, front + 0.14], 39, 0.5, WHITE);
}

/** Une toiture végétalisée, ses puits et les parois vitrées au-dessous. */
function roofs(modern, glass, spans, wells, [outer, inner], outerWood) {
  const [low, high] = [36.65, 37.05];
  const [v0, v1] = [Math.min(outer, inner), Math.max(outer, inner)];
  const depth = v1 - v0 > 10 ? [v0 + 2.6, v1 - 0.4] : [v0 + 0.4, v1 - 0.7];
  for (const [a, b] of spans) {
    const holes = wells.filter(([c]) => c > a && c < b).map((well) => rectangle(well, depth));
    plate(modern, rectangle([a, b], [v0, v1]), holes, low, high, CONCRETE);
    const [p, q, near, away] = [a + 0.35, b - 0.35, inner, outer + (outer < inner ? 0.35 : -0.35)];
    // Parois de l'extrémité est et de la rue en bois ; ailleurs, du verre.
    if (outerWood) slats(modern, [q, away], [p, away], DECK, low, WOOD);
    else glazing(glass, modern, [p, away], [q, away], DECK, low, 1.6);
    const [south, north] = [Math.min(near, away), Math.max(near, away)];
    glazing(glass, modern, [p, south], [p, north], DECK, low, 1.6);
    if (q > 40) slats(modern, [q, north], [q, south], DECK, low, WOOD);
    else glazing(glass, modern, [q, north], [q, south], DECK, low, 1.6);
    for (const hole of holes) hole.forEach((c, i) => glazing(glass, modern, c, hole[(i + 1) % 4], DECK, low, 1.6));
  }
  return depth;
}

function sedum(modern, spans, [v0, v1]) {
  for (const [a, b] of spans) {
    box(modern, [a, b], [v0, v1], [37, 37.14], CONCRETE, SEDUM);
    const n = Math.max(1, Math.round((b - a) / 5.2));
    for (const i of range(n)) {
      for (const k of [0.3, 0.72]) {
        const [u, v] = [a + ((i + 0.5) * (b - a)) / n, v0 + (v1 - v0) * k];
        box(modern, [u - 0.35, u + 0.35], [v - 0.35, v + 0.35], [37.1, 37.35], WHITE);
      }
    }
  }
}

function deck(modern, glass) {
  const wells = [...NORTH_WELLS.map((w) => rectangle(w, [-29.8, -22.3])), ...SOUTH_WELLS.map((w) => rectangle(w, [-59, -49.6]))];
  plate(modern, DECK_EDGE, wells, DECK - 1, DECK, PAVING, CONCRETE);
  roofs(modern, glass, NORTH_ROOFS, NORTH_WELLS, [-21.6, -30.2], false);
  roofs(modern, glass, SOUTH_ROOFS, SOUTH_WELLS, [-61.6, -49.2], true);
  sedum(modern, NORTH_SEDUM, [-29.4, -22.4]);
  sedum(modern, SOUTH_SEDUM, [-60.6, -50]);
  for (const [a, b] of [[-33.4, -30.2], [-49.2, -45.7]]) box(modern, [NAVE.from, 44.3], [a, b], [36.85, 37.35], CONCRETE);
  // Le vitrage des pignons se prolonge jusqu'aux pavillons.
  for (const [a, b] of [[-32.6, -30.4], [-49, -46.5]]) {
    glazing(glass, modern, [NAVE.from + 0.35, a], [NAVE.from + 0.35, b], DECK, 36.85, 1.2);
    glazing(glass, modern, [NAVE.to - 0.35, b], [NAVE.to - 0.35, a], DECK, 36.85, 1.2);
  }

  // Poteaux de la dalle, sur les quais.
  for (let u = -138; u < 62; u += 9.75) for (const v of [-19.5, -32, -45.4]) modern.beam(at([u, v], FOOT), at([u, v], DECK - 1), 0.7, 0.7, CONCRETE);
  // Garde-corps à l'est, au-dessus des voies.
  for (const [a, b] of pairs([[61.4, -20.4], [61.4, -46.6], [51, -46.6], [51, -56.2]])) railing(modern, a, b, DECK, DECK, 1.1);
  for (const [i, [u, v]] of [[46.5, -24.5], [56, -27.5], [56, -38.5], [-155, -34], [-158, -46], [-155, -52]].entries()) planter(modern, [u, v], i);
}

function railing(modern, a, b, ha, hb, tall) {
  for (const k of [1, 0.5]) modern.beam(at(a, ha + tall * k), at(b, hb + tall * k), 0.06, 0.06, METAL);
  const n = Math.max(1, Math.round(far(a, b) / 1.6));
  for (let i = 0; i <= n; i += 1) {
    const h = ha + ((hb - ha) * i) / n;
    modern.beam(at(mix(a, b, i / n), h), at(mix(a, b, i / n), h + tall), 0.05, 0.05, METAL);
  }
}

function planter(modern, [u, v], i) {
  box(modern, [u - 0.55, u + 0.55], [v - 0.55, v + 0.55], [DECK, DECK + 0.9], PLANTERS[i % 3]);
  lathe(modern, [u, v], [[0.3, DECK + 0.9], [0.75, DECK + 1.5], [0.55, DECK + 2.2], [0, DECK + 2.6]], 7, GREEN);
}

/** Treilles plantées, le long de l'esplanade et entre les pavillons. */
function pergolas(modern) {
  const zones = [[-151, -47.5, -21.4, -15.7], [-118.2, -112.4, -30, -21.6], [-53.2, -47.4, -30, -21.6], [-118.2, -112.3, -60, -49.4],
    [-72.6, -70, -60, -49.4], [-66, -63.6, -60, -49.4], [-53, -41, -60, -49.4], [-37, -34.4, -60, -49.4]];
  zones.forEach(([u0, u1, v0, v1], zone) => {
    const n = Math.max(1, Math.round((u1 - u0) / 3.25));
    for (let i = 0; i <= n; i += 1) {
      const u = u0 + ((u1 - u0) * i) / n;
      modern.beam(at([u, v0], 36.5), at([u, v1], 36.5), 0.1, 0.16, METAL);
      if (zone) continue;
      modern.beam(at([u, v1], DECK), at([u, v1], 36.5), 0.1, 0.1, METAL);
      if (i % 2) planter(modern, [u, -16.7], i);
      if (i % 3 === 1) box(modern, [u - 1.3, u + 1.1], [-18.6, -16.4], [36.5, 36.75], GREEN);
    }
    for (const k of [0, 0.33, 0.67, 1]) modern.beam(at([u0, v0 + (v1 - v0) * k], 36.4), at([u1, v0 + (v1 - v0) * k], 36.4), 0.07, 0.07, METAL);
  });
  box(modern, [-133.5, -112], [-19.3, -15.6], [36.55, 36.8], WHITE);
}

/** Nef : coussins translucides entre des arcs d'acier, pignons de verre. */
function nave(modern, glass) {
  const { from, to, v, bays } = NAVE;
  const curve = [...OGIVE.map(([d, h]) => [-d, h]), ...OGIVE.slice(0, -1).reverse()];
  const step = (to - from) / bays;
  const swell = ([d, h], out) => {
    const slope = Math.atan2(h - 36, Math.abs(d) + 1);
    return at([0, v + d + Math.sign(d) * out * Math.cos(slope)], h + out * Math.sin(slope));
  };
  const along = (u, p, out) => { const [, h, z] = swell(p, out); return [u, h, z]; };
  for (const i of range(bays)) {
    const u = from + i * step;
    for (const [p, q] of pairs(curve)) {
      if (Math.max(p[1], q[1]) < 37.4) continue;
      const out = [0, 1, -Math.sign(p[0] + q[0])];
      for (const [a, b, ga, gb] of [[0, 0.5, 0, 0.16], [0.5, 1, 0.16, 0]]) {
        face(glass, [along(u + a * step, p, ga), along(u + b * step, p, gb), along(u + b * step, q, gb), along(u + a * step, q, ga)], out, ETFE);
      }
      face(modern, [along(u - 0.07, p, 0.06), along(u + 0.07, p, 0.06), along(u + 0.07, q, 0.06), along(u - 0.07, q, 0.06)], out, WHITE);
    }
    // Lanterneau de désenfumage, un châssis sur deux travées.
    if (i % 2) box(modern, [u + 0.2, u + step - 0.2], [v - 0.55, v + 0.55], [45.4, 45.95], '#c4ced0');
  }
  for (const side of [-0.35, 0.35]) modern.beam(at([from, v + side], 46.1), at([to, v + side], 46.1), 0.06, 0.06, METAL);
  box(modern, [-58, -56.6], [v - 0.3, v + 0.3], [45.6, 47.1], METAL);
  for (const [u, way] of [[from, -1], [to, 1]]) gable(modern, glass, u, way, curve);
}

function gable(modern, glass, u, way, curve) {
  const { v } = NAVE;
  const out = u + way * 0.08;
  const height = (d) => {
    const i = OGIVE.findIndex(([x]) => x <= Math.abs(d));
    const [a, b] = [OGIVE[Math.max(0, i - 1)], OGIVE[i]];
    return a === b ? a[1] : a[1] + ((b[1] - a[1]) * (a[0] - Math.abs(d))) / (a[0] - b[0]);
  };
  for (const [p, q] of pairs(curve)) {
    face(glass, [at([u, v + p[0]], DECK), at([u, v + q[0]], DECK), at([u, v + q[0]], q[1]), at([u, v + p[0]], p[1])], [way, 0, 0], GLASS);
    modern.beam(at([out, v + p[0]], p[1]), at([out, v + q[0]], q[1]), 0.35, 0.3, WHITE);
  }
  for (let i = -6; i <= 6; i += 1) modern.beam(at([out, v + i * 1.12], DECK), at([out, v + i * 1.12], height(i * 1.12)), 0.09, 0.09, WHITE);
  for (const h of [37.9, 40.5, 43.1]) {
    const reach = Math.max(...range(70).map((i) => i / 10).filter((d) => height(d) >= h));
    modern.beam(at([out, v - reach], h), at([out, v + reach], h), 0.1, h < 38 ? 0.2 : 0.08, WHITE);
  }
  // Portes et enseigne ; on lit de la gauche vers la droite du visiteur.
  for (const s of [-1, 1]) for (const d of [1.12, 3.36]) modern.beam(at([out + way * 0.05, v + s * d], DECK), at([out + way * 0.05, v + s * d], 37.4), 0.12, 0.14, WHITE);
  for (const s of [-2.24, 2.24]) wall(modern, [out, v + s + way * 1.12], [out, v + s - way * 1.12], DECK, 36.4, DARK);
  sign(modern, 'GARE DE MONTPELLIER SAINT-ROCH', [out + way * 0.1, v - way * 4], [out + way * 0.1, v + way * 4], 38.05, 0.32, WHITE);
}

/** Mur de l'esplanade, percé de baies entre des piles. */
function baywall(modern, glass, [u0, u1], v) {
  const [pier, top] = [1.6, 30.2];
  const n = Math.round((u1 - u0 - pier) / MODULE);
  const step = (u1 - u0 - pier) / n;
  wall(modern, [u0, v], [u1, v], top, 34.25, CONCRETE);
  wall(glass, [u0, v - 0.7], [u1, v - 0.7], FOOT, top, DOOR);
  face(modern, rectangle([u0, u1], [v - 0.7, v]).map((p) => at(p, top)), DOWN, CONCRETE);
  for (let i = 0; i <= n; i += 1) box(modern, [u0 + i * step, u0 + i * step + pier], [v - 0.7, v], [FOOT, top], CONCRETE);
}

function flight(modern, [low, high], [v0, v1], [h0, h1]) {
  const n = 40;
  const spot = (i) => [low + ((high - low) * i) / n, h0 + ((h1 - h0) * i) / n];
  for (const i of range(n)) {
    const [[u, h], [w, k]] = [spot(i), spot(i + 1)];
    face(modern, [at([u, v0], h), at([u, v1], h), at([u, v1], k), at([u, v0], k)], [low - high, 0, 0], CONCRETE);
    face(modern, [at([u, v0], k), at([u, v1], k), at([w, v1], k), at([w, v0], k)], UP, PAVING);
  }
}

/** Limon plein sous un escalier, avec son garde-corps. */
function stringer(modern, [low, high], v, [h0, h1]) {
  for (const s of [-1, 1]) {
    const w = v + s * 0.15;
    face(modern, [at([low, w], FOOT), at([high, w], FOOT), at([high, w], h1 + 0.9), at([low, w], h0 + 0.9)], [0, 0, -s], CONCRETE);
  }
  modern.beam(at([low, v], h0 + 0.9), at([high, v], h1 + 0.9), 0.32, 0.1, CONCRETE);
}

function esplanade(modern, glass) {
  const south = -15.3;
  baywall(modern, glass, [-79.3, -LONG], -8.7);
  baywall(modern, glass, [-111.6, -92.6], south);
  baywall(modern, glass, [-144.5, -121.7], south);
  for (const [a, b] of [[-92.6, -79.3], [-157, -144.5]]) wall(modern, [a, south], [b, south], FOOT, 34.25, CONCRETE);
  for (const [a, b] of [[[-157, south], [-79.3, south]], [[-79.3, -8.7], [-LONG, -8.7]], [[-165.6, -9], [-157, -9]]]) {
    modern.beam(at([a[0], a[1] - 0.15], 33.85), at([b[0], b[1] - 0.15], 33.85), 0.3, 0.8, CONCRETE);
  }
  wall(modern, [-166, -9], [-157, -9], FOOT, 34.25, CONCRETE);
  wall(modern, [-157, -9], [-157, south], FOOT, DECK, CONCRETE);
  wall(modern, [-79.3, south], [-79.3, -8.7], FOOT, DECK, CONCRETE);

  // Escalier et escalators vers le tram, escalier du pont de Sète.
  flight(modern, [-92.4, -79.3], [south, -11.8], [26.8, DECK]);
  stringer(modern, [-92.4, -79.3], -11.6, [26.8, DECK]);
  stringer(modern, [-92.4, -79.3], -8.85, [26.8, DECK]);
  for (const v of [-9.6, -10.8]) {
    face(modern, [[-92.4, v - 0.45, 26.9], [-79.3, v - 0.45, DECK], [-79.3, v + 0.45, DECK], [-92.4, v + 0.45, 26.9]].map(([u, w, h]) => at([u, w], h)), UP, '#8b8e92', ['ribs', 0.4]);
    for (const w of [v - 0.52, v + 0.52]) modern.beam(at([-92.4, w], 27.3), at([-79.3, w], DECK + 0.4), 0.08, 0.9, METAL);
  }
  flight(modern, [-144.8, -157], [south, -9.3], [26.7, DECK]);
  stringer(modern, [-144.8, -157], -9.15, [26.7, DECK]);

  // Tour de l'ascenseur.
  const [a, b] = [-121.7, -111.6];
  for (const [p, q] of [[a, a + 2.6], [b - 2.6, b]]) box(modern, [p, q], [south, -13], [FOOT, 34.3], CONCRETE);
  box(modern, [a, b], [south, -13], [31.4, 34.3], CONCRETE);
  wall(glass, [a, south + 0.4], [b, south + 0.4], FOOT, 31.4, DOOR);
  const cabin = rectangle([-118.6, -114.6], [-15.6, -13.3]);
  cabin.forEach((p, i) => glazing(glass, modern, cabin[(i + 1) % 4], p, 34.3, 36.6, 1.2));
  box(modern, [-118.9, -114.3], [-15.8, -13.1], [36.6, 36.8], WHITE);
}

/** Côté rue Colin : panneaux de béton au-dessus d'un bandeau vitré. */
function southSide(modern, glass) {
  const v = -61.7;
  const [u0, u1] = [-161.6, 51];
  wall(glass, [u1, v + 0.3], [u0, v + 0.3], FOOT, 30.4, DOOR);
  box(modern, [u0, u1], [v, v + 0.3], [30.4, 34.2], CONCRETE);
  for (let u = u0 + 1; u < u1; u += 2.4) modern.beam(at([u, v + 0.15], FOOT), at([u, v + 0.15], 30.4), 0.14, 0.2, METAL);
  for (let u = u0 + 7; u < u1; u += 7.2) wall(modern, [u + 0.03, v - 0.02], [u - 0.03, v - 0.02], 30.4, 34.2, DARK);
  // Accès de la rue : cage d'ascenseur vitrée et escalier.
  box(modern, [-37, -30.6], [-64.5, v], [FOOT, DECK], CONCRETE);
  for (const [a, b] of pairs([[-30.6, v], [-30.6, -64.4], [-37, -64.4], [-37, v]])) glazing(glass, modern, a, b, DECK, 36.7, 1.6);
  box(modern, [-37.2, -30.4], [-64.6, v], [36.7, 36.95], WHITE);
  flight(modern, [-42.5, -53.4], [-63.9, v], [28.6, DECK]);
  stringer(modern, [-42.5, -53.4], -64, [28.6, DECK]);

  // Rampe de service, à l'est.
  const ramp = [[51, 33.4], [58, 32.9], [98, 29.4]];
  for (const [[a, ha], [b, hb]] of pairs(ramp)) {
    for (const low of [0, 0.7]) face(modern, [at([a, -61.2], ha - low), at([b, -61.2], hb - low), at([b, -56.3], hb - low), at([a, -56.3], ha - low)], low ? DOWN : UP, low ? DARK : PAVING);
    for (const w of [-61.2, -56.3]) {
      face(modern, [at([a, w], ha - 0.7), at([b, w], hb - 0.7), at([b, w], hb), at([a, w], ha)], [0, 0, w < -60 ? 1 : -1], DARK);
      railing(modern, [a, w], [b, w], ha, hb, 1.1);
    }
  }
  for (let u = 56; u < 88; u += 6) for (const w of [-60.4, -57]) modern.beam(at([u, w], FOOT), at([u, w], 32.8 - (u - 58) * 0.0875 - 0.5), 0.35, 0.35, DARK);
}

// ---------------------------------------------------------------- Voies et ailes est

const interpolate = (line, u) => {
  const [a, b] = pairs(line).find(([, q]) => u <= q[0]) ?? pairs(line).at(-1);
  return a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]);
};
const bed = (u) => 26.4 - 0.004 * Math.max(0, u - 62); // la plate-forme descend un peu vers l'est

function railway(modern) {
  for (const line of TRACKS) {
    for (const [a, b] of pairs(line)) {
      const n = [-(b[1] - a[1]) / far(a, b), (b[0] - a[0]) / far(a, b)];
      const p = (q, s, h) => at([q[0] + n[0] * s, q[1] + n[1] * s], bed(q[0]) + h);
      modern.quad(p(a, -1.3, 0), p(b, -1.3, 0), p(b, 1.3, 0), p(a, 1.3, 0), '#a89d92', ['ribs', 0.6]);
      for (const s of [-0.75, 0.75]) modern.beam(p(a, s, 0.08), p(b, s, 0.08), 0.08, 0.16, '#8c8a88');
    }
  }
  for (const { north, south } of PLATFORMS) {
    const top = 27.02;
    plate(modern, [...north, ...[...south].reverse()], [], FOOT, top, '#aeaaa2');
    for (const [line, way] of [[north, -1], [south, 1]]) {
      for (const [a, b] of pairs(line)) face(modern, [[a, 0], [b, 0], [b, 0.45 * way], [a, 0.45 * way]].map(([q, d]) => at([q[0], q[1] + d], top + 0.03)), UP, WHITE);
    }
  }
  // Portiques de la caténaire.
  for (const [u, v0, v1] of [[78.5, -51.6, -46], [94.5, -44, -19.8], [119.5, -46.5, -19.6]]) {
    for (const v of [v0, v1]) modern.beam(at([u, v], 26), at([u, v], 34), 0.35, 0.35, DARK);
    for (const h of [32.4, 33.4]) modern.beam(at([u, v0], h), at([u, v1], h), 0.18, 0.14, DARK);
    const n = Math.round((v1 - v0) / 1.6);
    for (const i of range(n)) modern.beam(at([u, v0 + ((v1 - v0) * i) / n], i % 2 ? 32.4 : 33.4), at([u, v0 + ((v1 - v0) * (i + 1)) / n], i % 2 ? 33.4 : 32.4), 0.08, 0.08, DARK);
  }
  // Fils de contact et abords : un fil par voie, à 5,5 m du rail.
  for (const line of TRACKS) for (const [a, b] of pairs(line).filter(([, q]) => q[0] > 62)) modern.beam(at(a, 31.9), at(b, 31.9), 0.03, 0.03, DARK);
}

function footbridge(modern) {
  for (const [[a, na, sa, ha], [b, nb, sb, hb]] of pairs(FOOTBRIDGE)) {
    for (const low of [0, 0.35]) face(modern, [at([a, sa], ha - low), at([b, sb], hb - low), at([b, nb], hb - low), at([a, na], ha - low)], low ? DOWN : UP, low ? METAL : PAVING);
    for (const [va, vb, z] of [[na, nb, -1], [sa, sb, 1]]) face(modern, [at([a, va], ha - 0.35), at([b, vb], hb - 0.35), at([b, vb], hb), at([a, va], ha)], [0, 0, z], METAL);
    railing(modern, [a, na], [b, nb], ha, hb, 1.1);
    // Côté voies : bardage clair, puis grille.
    face(modern, [at([a, sa], ha), at([b, sb], hb), at([b, sb], hb + 0.9), at([a, sa], ha + 0.9)], [0, 0, 1], '#d8cdb8');
    wall(modern, [b, sb], [a, sa], Math.max(ha, hb) + 0.9, Math.min(ha, hb) + 2, METAL, ['ribs', 0.5]);
  }
  const edge = (k) => (u) => interpolate(FOOTBRIDGE.map((p) => [p[0], p[k]]), u);
  const [south, level] = [edge(2), edge(3)];
  for (let u = 64; u < 139; u += 4.6) {
    const [v, h] = [south(u), level(u)];
    modern.beam(at([u, v - 0.06], h - 0.4), at([u, v - 0.06], h + 3), 0.14, 0.14, METAL);
    modern.beam(at([u, v - 0.06], h + 3), at([u, v + 1.1], h + 3), 0.14, 0.14, METAL);
    modern.beam(at([u, v + 1.1], h + 3), at([u, v + 1.1], h + 2.6), 0.14, 0.14, WHITE);
  }
  for (let u = 66; u < 132; u += 9.2) {
    const [v, h] = [south(u) + 0.5, level(u) - 0.35];
    modern.beam(at([u, v], FOOT), at([u, v], h), 0.25, 0.25, METAL);
    modern.beam(at([u, v], h - 1.6), at([u, v + 1.8], h), 0.12, 0.12, METAL);
  }
}

/** Bâtiments de service, entre la gare et la rue Jules-Ferry. */
function annexes(modern, glass) {
  const back = -15.2;
  const windows = (from, to, v, n, [low, high]) => {
    for (const i of range(n)) {
      const u = from + ((i + 0.5) * (to - from)) / n;
      wall(glass, [u - 0.55, v + 0.04], [u + 0.55, v + 0.04], low, high, DOOR);
      for (const x of [u - 0.6, u, u + 0.6]) wall(modern, [x - 0.05, v + 0.07], [x + 0.05, v + 0.07], low, high, WHITE);
    }
  };
  box(modern, [LONG, 50.2], [back, -5.4], [FOOT, 34.3], STONE, METAL);
  box(modern, [50.2, 65], [back, -4.3], [FOOT, 34.45], STONE, METAL);
  windows(46, 49.4, -5.4, 1, [28.2, 30]);
  windows(50.6, 57.8, -4.3, 3, [28.2, 30]);
  windows(53, 56, -4.3, 1, [31.6, 33.2]);
  box(modern, [65, 72.6], [back, -4.9], [FOOT, 34.4], STONE, METAL);
  windows(65, 72.6, -4.9, 3, [31, 32.5]);
  const plant = [[65.4, -8.2], [72.3, -8.2], [72.3, back], [65.4, back]];
  plant.forEach((p, i) => slats(modern, p, plant[(i + 1) % 4], 34.4, 36.7, CLADDING));
  for (const [u, v] of [[67.2, -10], [70.2, -10], [68.6, -13]]) box(modern, [u - 1, u + 1], [v - 0.9, v + 0.9], [34.4, 36], METAL);

  // Aile à toit de tuiles.
  const [a, b, front, ridge] = [72.6, 96, -5, -10.4];
  box(modern, [a, b], [back, front], [FOOT, 32.9], STONE);
  box(modern, [a, b + 0.3], [back, front + 0.35], [32.9, 33.15], WHITE);
  for (const v of [front + 0.35, back]) face(modern, [at([a, v], 33.15), at([b + 0.3, v], 33.15), at([b, ridge], 34.65), at([a, ridge], 34.65)], UP, '#dfae90', ['ribs', 0.45]);
  for (const u of [a, b]) triangle(modern, [at([u, back], 33.1), at([u, front], 33.1), at([u, ridge], 34.65)], [u - 80, 0, 0], STONE);
  for (const row of [[28, 29.4], [30.7, 32.3]]) windows(a, b, front, 9, row);

  // Pavillon à lames sombres.
  box(modern, [96, 98.8], [back, -9], [FOOT, 30.3], STONE, METAL);
  const pavilion = [[98.8, -5.8], [111.5, -6], [112, -15.3], [98.8, back]];
  pavilion.forEach((p, i) => slats(modern, p, pavilion[(i + 1) % 4], FOOT, 33.9, CLADDING));
  face(modern, pavilion.map((p) => at(p, 33.75)), UP, SEDUM);
  wall(glass, [101, -5.76], [109.6, -5.9], 30.8, 32.4, GLASS);
}

export function build() {
  const stone = new Facets({ stone: true, glow: 0.3 });
  const modern = new Facets({ glow: 0.06 });
  const glass = new Facets({ glow: 0.8 });
  historic(stone, modern, glass);
  storey(modern, glass);
  deck(modern, glass);
  pergolas(modern);
  nave(modern, glass);
  esplanade(modern, glass);
  southSide(modern, glass);
  railway(modern);
  footbridge(modern);
  annexes(modern, glass);
  const group = new THREE.Group();
  group.add(stone.mesh(), modern.mesh(), glass.mesh());
  return group;
}
