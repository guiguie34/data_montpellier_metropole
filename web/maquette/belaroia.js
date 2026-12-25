// Belaroïa (Manuelle Gautrand, 2019) : deux hôtels pliés autour d'un grand vide, sous un pont d'appartements.
// Plan : plans publiés des niveaux 1, 4 et 8, calés sur le LiDAR HD de l'IGN (contours à 0,3 m près).
// Altitudes : LiDAR et coupes publiées. Percements des façades : relevés sur photos, étage par étage ;
// ceux du flanc nord du pont, en partie cachés, sont supposés.
// Repère : u le long de la rue Jules-Ferry, vers le nord-est, v vers la ville, origine à l'angle est ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const WHITE = '#fdfeff';
const JOINT = '#cfd2d3';
const SHADE = '#eceeef'; // fonds de loggias, dessous de dalles
const RAIL = '#eef0f0';
const DECK = '#d9d0c1';
const GRAVEL = '#dcdcd8';
const GRASS = '#98ab72';
const WOOD = '#a8714c';
const WATER = '#9fd6d4';
const HOLE = '#5c676c'; // trou devant une fenêtre
const PALE = '#a9b0b0'; // trou devant un mur
const FAINT = '#d3d3cf'; // trous de la sous-face
const GLASS = '#5d6d76';
const CURTAIN = '#c9ccc6';
const FRAME = '#343a3f';
const UMBRELLA = '#d98672';
const CHAIR = '#e98a5c';

// Altitudes.
const FOOT = 24.6;
const PODIUM = [29.1, 31]; // bandeau du socle
const TERRACE = 29.75; // terrasse du bar
const SKIRT = 32.2; // bas du bardage des hôtels
const HOTEL = [33.4, 36.3, 39.2, 42.1, 45, 48]; // planchers des cinq étages de chambres
const WING_TOP = 48.9;
const SOFFIT = 47;
const BRIDGE = [48, 51, 54, 57, 60.4]; // planchers du pont, et toit
const PATIO = 57.2;

// Aile et bloc est, dans le sens inverse des aiguilles d'une montre.
const [EAST, EAST_FOLD, NORTH, NORTH_FOLD] = [[0, 16.55], [-1.61, 24.16], [-4.63, 39.03], [-27.06, 32.34]];
const [WEST, SOUTH_TIP] = [[-56.8, 13.3], [-48.41, 0]];
const HOLLOW = [SOUTH_TIP, [-23.5, 15.99], [-18.88, 19.29], [-14.83, 20.24], [-13.71, 14.66], [-13.92, 0]]; // fond du vide
const LOBBY = [-21.1, 11.8]; // angle rentrant du vitrage, sur la terrasse
const FOOTPRINT = [[0, 0], EAST, EAST_FOLD, NORTH, NORTH_FOLD, WEST, SOUTH_TIP, LOBBY, HOLLOW[5]];
const STREET = [[-57, 0], [0, 0], EAST, EAST_FOLD, NORTH, NORTH_FOLD, [-51.7, 21.5], [-54.4, 19.6], [-56, 16.9], [-57.4, 10.9]];
const CANOPIES = [[[0, 0], [2.35, 0.7], [0, 6]], [[0, 8], [1.65, 8.8], [0, 15.9]],
  [[-9.9, 37.4], [-12, 39.2], [-16, 35.7]], [[-16.5, 35.5], [-17.4, 36.8], [-20.1, 34.5]]];
// Pont.
const [CORNER, BEND] = [[-46.37, 8.18], [-24, 0]];
const [BACK_WEST, BACK_BEND] = [[-40.68, 23.73], [-21, 16.55]];
const CROWN = [CORNER, BEND, [0, 0], EAST, BACK_BEND, BACK_WEST];
const FREE = 7.25; // distance de l'angle ouest au point où le pont quitte l'aile
const LANDING = [-39.56, 5.69];
// Patios du dernier niveau : contour et côtés ouverts vers la façade.
const PATIOS = [
  [[[-43, 10.4], [-36.8, 8.2], [-32.9, 11.8], [-36.2, 15.2], [-41, 15.9]], [0, 4]],
  [[[-35.4, 6.8], [-27.9, 4.3], [-27.3, 7.7], [-31, 9.9]], [0]],
  [[[-27, 13.7], [-22.6, 11.8], [-22.1, 14.3], [-25.7, 15.9]], []],
  [[[-22.5, 2.6], [-15.6, 2.6], [-15.6, 4.8], [-18.6, 5], [-18.6, 8.7], [-14.8, 9], [-14.7, 14.1], [-21, 14.1]], [0]],
];

// Façades, par étage de bas en haut ; cotes en mètres depuis la gauche, vue du dehors.
// g : grappe de trous ; c, l : colonne de trois ou cinq trous ; w : fenêtre ;
// o : loggia [début, fin, profondeur, écrans], x : loggia ouverte sur un patio ; écran : [milieu, largeur, trous].
const GABLE = [
  { g: [2.4, 7.1, 14.5], c: [8.9], l: [12.2] },
  { g: [4.7, 10.4, 14.5], c: [7.2], l: [8.9, 12.2] },
  { g: [2.4, 7.1, 10.4], c: [5, 12.7], l: [14.4] },
  { g: [4.7], c: [8.4, 10], l: [2.2, 12.2] },
  { g: [4.7, 7.1, 10.4, 14.5], c: [3.3], l: [7.9] },
];
const PAGEZY = [
  { g: [3.7, 8.2, 10, 16.4, 18.4, 21.6, 25, 28.8], w: [13.5] },
  { g: [2.6, 10.8, 12.6, 16.4, 18.4, 25, 28.8, 32.9], c: [3.8], w: [8, 21.6] },
  { g: [3.7, 8.2, 10, 16.4, 18.4, 21.6, 25, 28.8], c: [12.4, 33.2], w: [13.5] },
  { g: [2.6, 10.8, 12.6, 16.4, 18.4, 25, 28.8, 32.9], c: [7, 19.8, 23.4], w: [8, 21.6] },
  { g: [2.6, 8.2, 10, 16.4, 18.4, 21.6, 25, 28.8], w: [13.5] },
];
const LEVAT = [
  { g: [4, 11.2, 15.3, 18.4], w: [8.6, 21.8] },
  { g: [1.9, 7.6, 10, 17.5], l: [5.3, 11], w: [15.3, 21.8] },
  { g: [8.8, 11.2, 14.3, 18.4, 22.8], c: [2.1, 2.9], w: [4.9] },
  { g: [3, 7.6, 10, 17.5], c: [9.1, 18.7], w: [15.3, 21.8] },
  { g: [4, 11.2, 14.3, 18.4], c: [10.2], w: [7.5] },
];
const SQUARE = [
  { g: [3.6, 9.6, 13.4], l: [5.1, 8.7], w: [5.8] },
  { g: [2.8, 6.6, 8.8], l: [11.1, 14.1], w: [1, 12.6] },
  { g: [3.6, 9.6, 14.3], c: [6.8], l: [1.4], w: [5.8] },
  { g: [2.8, 6.6, 8.8], c: [9.8, 12.4], l: [10.8], w: [1, 13.4] },
  { g: [3.6, 9.6, 13.4], c: [8.6], l: [2], w: [5.8] },
];
const TURN = [{ g: [6.4], w: [3], c: [1] }, { g: [1.6, 4.8], l: [7.4] }, { g: [6.4], w: [3], c: [4.6] }, { g: [1.6, 4.8], c: [7.4] }, { g: [6.4], w: [3], l: [1] }];
const FERRY = [
  { g: [2.8, 11.7], c: [4.7], l: [1.4, 7] },
  { g: [11.7], c: [2.5, 9.6, 13], l: [1.4, 7] },
  { g: [2.8, 12.7], c: [5.2], l: [0.5, 10.2] },
  { g: [11.7], c: [2.5, 4.2], l: [1.4, 5.9, 9.1] },
  { g: [2.8, 12.7], c: [0.8, 6.3, 10.9], l: [4.2, 9.1] },
];
const SQUARE_BLOCK = [
  { g: [3.4, 10.6, 14.2], w: [6.6] },
  { g: [2.2, 7.5, 12.2], c: [0.6] },
  { g: [3.4, 10.6, 14.7], w: [6.6] },
  { g: [2.2, 7.5], l: [12.2], c: [0.6] },
  { g: [3.4, 10.6, 14.7], w: [6.6] },
  { g: [5.5, 9.6], c: [1.4], w: [13] },
  { g: [3.3, 14.8], l: [10.4], w: [8.5] },
  { g: [3.1, 5.3, 9.7], c: [0.7], w: [12.8] },
  { g: [7.5], c: [2.2, 4.5, 14.6], l: [10.6] },
];
const BRIDGE_EAST = [ // de la pliure à l'angle est
  { l: [0.5, 15.1], w: [3.6], g: [4.8], o: [[6.4, 13.1, 2.9, [[11.8, 1.2, 'g']]], [16.05, 23.85, 1.4, [[19.1, 1.2, 'g'], [23.3, 0.8, 'l']]]] },
  { c: [0.5, 15.1], l: [1.6, 4.5], w: [2.5], g: [3.6], o: [[7.1, 13.1, 2.9, [[7.5, 0.8, 'l'], [9, 0.8, 'l']]], [16.05, 23.85, 1.4, [[19.5, 0.8, 'l'], [22.7, 0.8, 'c']]]] },
  { c: [1.6], w: [3.6], o: [[5.3, 13.1, 2.9, [[7, 1.1, 'g'], [8.1, 1.1, 'g']]], [16.05, 23.85, 1.4, [[17.5, 0.9, 'l'], [21.5, 1, 'g']]]] },
  { w: [11.6], g: [12.7, 16.1], c: [17.4], x: [[0.25, 9.7, 2.7, [[1.1, 0.9, 'l'], [5.6, 0.9, 'l']], [3.3, 6.7, 9.2]]], o: [[18.5, 23.85, 1.4, [[20.9, 1, 'g'], [23, 0.8, 'c']]]] },
];
const BRIDGE_WEST = [ // de l'angle ouest à la pliure
  { c: [9.1], w: [11.4, 15.2], g: [12.5], l: [16], o: [[18, 22.7, 2.9, [[19.8, 1.1, 'c']]]] },
  { l: [7.9], w: [10.2, 16.4], c: [11.4, 15.3], g: [17.5], o: [[18, 22.7, 2.9, [[20.1, 1.1, 'g']]]] },
  { l: [7.9, 18.5], w: [11.4, 15.2], g: [12.4, 16.1], o: [[19, 23.6, 2.9, [[21.4, 1.1, 'g']]]] },
  { w: [22.5], g: [21.4], x: [[12.9, 19.5, 2.6, [[15.6, 0.9, 'l'], [16.7, 1, 'g']], [14.3, 17.7]]] },
];
const BRIDGE_END = [
  { l: [2.7] },
  { l: [2.7], w: [1.9] },
  { c: [1.5], g: [2.9], w: [4.2] },
  { w: [1.9] },
];
const BACK_BLOCK = [
  { o: [[14.2, 20.7, 1.6, [[17, 1.1, 'g']]]], l: [4, 11] },
  { c: [2.8, 6], l: [4, 10.6], g: [8.4], o: [[14.2, 20.7, 1.6, [[18.6, 0.8, 'l']]]] },
  { c: [0.6, 5.1, 10.2], l: [3.4, 7], g: [11.4], o: [[14.2, 20.7, 1.6, [[15.6, 1.1, 'g']]]] },
  { g: [1, 4.6, 14.5], l: [6.6], c: [10, 18] },
];
const BACK_BRIDGE = [
  { o: [[0.4, 7, 1.6, [[2.2, 0.8, 'l']]]], g: [10, 15.8], w: [12.8, 18.6] },
  { o: [[0.4, 7, 1.6, [[4.6, 1.1, 'g']]]], w: [10, 16.4], l: [13, 17.6] },
  { o: [[0.4, 7, 1.6, [[1.4, 1.1, 'g']]]], g: [9.6, 15.6, 19.4], w: [18.2], c: [12.6] },
  { g: [3.2, 13.8, 18], c: [8], l: [19.6], w: [16.6] },
];

const at = ([u, v], h) => [u, h, -v];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Plan vertical de a vers b, vu du dehors de gauche à droite ; `spot(s, h, deep)` recule de `deep` vers l'intérieur. */
function plane(a, b) {
  const long = far(a, b);
  const [du, dv] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
  return { long, spot: (s, h, deep = 0) => at([a[0] + du * s - dv * deep, a[1] + dv * s + du * deep], h) };
}

const rect = (shape, { spot }, s0, s1, h0, h1, color, deep = 0) =>
  shape.quad(spot(s0, h0, deep), spot(s1, h0, deep), spot(s1, h1, deep), spot(s0, h1, deep), color);

/** Surface horizontale, tournée vers le haut, ou vers le bas avec `down`. */
function flat(shape, outline, h, color, { holes = [], down = false } = {}) {
  const points = [outline, ...holes].map((ring) => ring.map(([u, v]) => new THREE.Vector2(u, v)));
  const all = points.flat();
  for (const triangle of THREE.ShapeUtils.triangulateShape(points[0], points.slice(1))) {
    const [a, b, c] = triangle.map((i) => at([all[i].x, all[i].y], h));
    const area = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
    const [p, q] = (area < 0) === down ? [c, b] : [b, c];
    shape.quad(a, p, q, q, color);
  }
}

/** Trou rond du bardage, en polygone de 4, 6 ou 8 côtés posé sur la tôle. */
function dot(shape, spot, s, h, r, color, sides, deep = -0.05) {
  const p = Array.from({ length: sides }, (_, i) => {
    const angle = ((i + 0.5) * 2 * Math.PI) / sides;
    return spot(s + r * Math.cos(angle), h + r * Math.sin(angle), deep);
  });
  for (let i = 0; i + 3 <= sides - 1; i += 2) shape.quad(p[0], p[i + 1], p[i + 2], p[i + 3], color);
}

/** Grappe : deux colonnes en quinconce ; les trous du haut donnent sur une fenêtre. */
function cluster({ shell, glass }, spot, s, low, deep, blind) {
  const side = Math.round(s * 7 + low) % 2 ? 1 : -1;
  for (let i = 0; i < 7; i += 1) {
    const window = !blind && i > 0 && i < 6;
    dot(window ? glass : shell, spot, s + side * (i % 2 ? 0.25 : -0.25), low + 0.72 + i * 0.285, 0.21, window ? HOLE : PALE, 8, deep);
  }
  dot(shell, spot, s - side * 0.25, low + 0.25, 0.13, PALE, 6, deep);
}

function column({ shell }, spot, s, low, count, deep) {
  for (let i = 0; i < count; i += 1) dot(shell, spot, s, low + 2.35 - i * 0.48, 0.13, PALE, 6, deep);
}

const pierce = (shapes, spot, kind, s, low, deep, blind) =>
  (kind === 'g' ? cluster(shapes, spot, s, low, deep, blind) : column(shapes, spot, s, low, kind === 'l' ? 5 : 3, deep));

/** Garde-corps à barreaux entre deux points. */
function railing(shape, a, b, low, tall = 1.05) {
  const face = plane(a, b);
  rect(shape, face, 0, face.long, low + tall - 0.06, low + tall, RAIL);
  rect(shape, face, 0, face.long, low + 0.06, low + 0.1, RAIL);
  const bars = Math.round(face.long / 0.34);
  for (let i = 0; i <= bars; i += 1) {
    const s = (i * (face.long - 0.05)) / bars;
    rect(shape, face, s, s + 0.05, low, low + tall, RAIL);
  }
}

/** Pièce ouverte derrière la façade : `closed` dit si elle a un fond et des murs à gauche et à droite. */
function loggia({ shell, glass }, face, [s0, s1, deep, screens = []], h0, h1, { back = [s0, s1], left = true, right = true, fenced = true } = {}) {
  const { spot } = face;
  shell.quad(spot(s0, h0), spot(s1, h0), spot(s1, h0, deep), spot(s0, h0, deep), DECK);
  shell.quad(spot(s0, h1, deep), spot(s1, h1, deep), spot(s1, h1), spot(s0, h1), SHADE);
  if (left) shell.quad(spot(s0, h0), spot(s0, h0, deep), spot(s0, h1, deep), spot(s0, h1), SHADE);
  if (right) shell.quad(spot(s1, h0, deep), spot(s1, h0), spot(s1, h1), spot(s1, h1, deep), SHADE);
  if (back) {
    rect(shell, face, ...back, h0, h1, SHADE, deep);
    const doors = Math.max(1, Math.round((back[1] - back[0]) / 3));
    for (let i = 0; i < doors; i += 1) {
      const middle = back[0] + ((i + 0.5) * (back[1] - back[0])) / doors;
      const half = i % 2 ? 0.5 : 0.85;
      rect(shell, face, middle - half - 0.08, middle + half + 0.08, h0, h0 + 2.28, FRAME, deep - 0.04);
      rect(glass, face, middle - half, middle + half, h0 + 0.05, h0 + 2.2, i % 3 === 1 ? CURTAIN : GLASS, deep - 0.08);
    }
  }
  for (const [middle, wide, kind] of screens) {
    rect(shell, face, middle - wide / 2, middle + wide / 2, h0, h1, WHITE, 0.06);
    pierce({ shell, glass }, spot, kind, middle, h0 - 0.1, 0.01, true);
  }
  if (!fenced) return;
  const flatSpot = (s) => { const [u, , z] = spot(s, 0, 0.12); return [u, -z]; };
  railing(shell, flatSpot(s0), flatSpot(s1), h0);
}

/** Étage de façade : mur percé, joints du bardage, trous, fenêtres et loggias. */
function storey(shapes, face, low, high, { g = [], c = [], l = [], w = [], o = [], x = [] }, { from = 0, to = face.long } = {}) {
  const { shell, glass } = shapes;
  const [sill, lintel] = [low + 0.35, low + 2.45];
  const windows = w.map((s) => ({ s0: s - 0.46, s1: s + 0.46, h0: sill, h1: lintel }));
  const roomTop = high - (x.length ? 0.45 : 0.4);
  const rooms = [...o, ...x].map(([s0, s1]) => ({ s0, s1, h0: low + 0.12, h1: roomTop }));
  let start = from;
  for (const { s0, s1, h0, h1 } of [...windows, ...rooms].sort((a, b) => a.s0 - b.s0)) {
    if (s0 > start) rect(shell, face, start, s0, low, high, WHITE);
    rect(shell, face, s0, s1, low, h0, WHITE);
    rect(shell, face, s0, s1, h1, high, WHITE);
    start = s1;
  }
  if (to > start) rect(shell, face, start, to, low, high, WHITE);
  rect(shell, face, from, to, low - 0.02, low + 0.02, JOINT, -0.02);
  for (const { s0, s1, h0, h1 } of windows) {
    const { spot } = face;
    const deep = 0.35;
    shell.quad(spot(s0, h0), spot(s1, h0), spot(s1, h0, deep), spot(s0, h0, deep), WHITE);
    shell.quad(spot(s0, h1, deep), spot(s1, h1, deep), spot(s1, h1), spot(s0, h1), SHADE);
    shell.quad(spot(s0, h0), spot(s0, h0, deep), spot(s0, h1, deep), spot(s0, h1), WHITE);
    shell.quad(spot(s1, h0, deep), spot(s1, h0), spot(s1, h1), spot(s1, h1, deep), WHITE);
    rect(shell, face, s0, s1, h0, h1, FRAME, deep);
    rect(glass, face, s0 + 0.08, s1 - 0.08, h0 + 0.08, h1 - 0.08, GLASS, deep - 0.04);
  }
  for (const [kind, list] of [['g', g], ['c', c], ['l', l]]) for (const s of list) pierce(shapes, face.spot, kind, s, low, -0.05);
  for (const room of o) loggia(shapes, face, room, low + 0.12, roomTop);
  for (const [s0, s1, deep, screens, posts] of x) {
    loggia(shapes, face, [s0, s1, deep, screens], low + 0.12, roomTop, { back: null });
    for (const s of posts) shell.beam(face.spot(s, low, 0.9), face.spot(s, roomTop, 0.9), 0.28, 0.28, WHITE);
  }
}

function facade(shapes, a, b, floors, levels, options) {
  const face = plane(a, b);
  floors.forEach((floor, i) => storey(shapes, face, levels[i], levels[i + 1], floor, options));
  return face;
}

/** Losanges de trous du grand vide : un motif tous les 6,7 m, décalé d'un demi-motif à chaque étage. */
const MOTIF = [
  ...[0.25].flatMap((s) => [0, 1, 2, 3, 4, 5].map((i) => [s, 0.24 + i * 0.48, 0.15, 6])),
  ...[0, 1, 2, 3].map((i) => [0.88, 0.59 + i * 0.575, 0.215, 8]), ...[0, 1, 2].map((i) => [1.36, 0.88 + i * 0.575, 0.215, 8]),
  [1.99, 1.17, 0.17, 6], [1.99, 1.73, 0.17, 6], [2.43, 1.45, 0.15, 6],
  ...[0.12, 2.78].map((h) => [0.88, h, 0.045, 4]), ...[0.2, 0.4, 2.5, 2.7].map((h) => [1.36, h, 0.045, 4]),
  ...[0.6, 0.8, 2.1, 2.3].map((h) => [1.99, h, 0.045, 4]), ...[1.1, 1.8].map((h) => [2.43, h, 0.045, 4]),
  ...[[0.3, 0.1], [0.78, 0.07], [2.1, 0.07], [2.6, 0.1]].map(([h, r]) => [3.1, h, r, 6]),
];
const PERIOD = 6.7;

/** Trous d'un pan du vide ; `offset` prolonge le motif d'un pan à l'autre, `keep` écarte les portes. */
function mosaic({ hollow, glass }, spot, long, levels, offset, keep, tint) {
  levels.forEach((low, row) => {
    const shift = (row % 2) * (PERIOD / 2) - offset;
    for (let i = Math.floor(-shift / PERIOD) - 1; i * PERIOD + shift < long + PERIOD; i += 1) {
      for (const [away, h, r, sides] of MOTIF) {
        for (const side of [-1, 1]) {
          const s = i * PERIOD + shift + side * away;
          if (s < r + 0.05 || s > long - r - 0.05 || !keep(s, low + h, r)) continue;
          // Une grappe sur deux donne sur la fenêtre d'une chambre.
          const window = !tint && r > 0.2 && (i + row) % 2 === 0 && h > 0.7;
          dot(window ? glass : hollow, spot, s, low + h, r, tint ?? (window ? HOLE : PALE), sides);
        }
      }
    }
  });
}

/** Le grand vide : murs percés, portes de la terrasse et sous-face du pont. */
function shell(shapes) {
  const { hollow, glass } = shapes;
  const floors = HOTEL.slice(0, 5);
  const doors = [[13.6, 20.5, 25.4], [2.6], [1.6], [], [4.6, 11.2]];
  let offset = 0;
  for (let i = 0; i + 1 < HOLLOW.length; i += 1) {
    const face = plane(HOLLOW[i], HOLLOW[i + 1]);
    const top = i < 3 ? WING_TOP : HOTEL[5];
    rect(hollow, face, 0, face.long, SKIRT, top, WHITE);
    for (const h of floors) rect(hollow, face, 0, face.long, h - 0.02, h + 0.02, JOINT, -0.02);
    mosaic(shapes, face.spot, face.long, floors, offset, (s, h) => h > HOTEL[1] || doors[i].every((d) => Math.abs(s - d) > 0.75));
    for (const d of doors[i]) {
      rect(hollow, face, d - 0.5, d + 0.5, HOTEL[0], HOTEL[0] + 2.2, FRAME, -0.05);
      rect(glass, face, d - 0.42, d + 0.42, HOTEL[0], HOTEL[0] + 2.12, GLASS, -0.08);
    }
    offset += face.long;
  }
  const bottom = [LANDING, BEND, HOLLOW[5], HOLLOW[4], [-14.1, 16.55], [-22.7, 16.55], HOLLOW[1]];
  flat(hollow, bottom, SOFFIT, WHITE, { down: true });
  // Même motif à plat, rangé le long de la rue.
  const inside = ([u, v]) => bottom.reduce((odd, a, i) => {
    const b = bottom[(i + 1) % bottom.length];
    return (a[1] > v) !== (b[1] > v) && u < ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]) + a[0] ? !odd : odd;
  }, false);
  const spot = (s, h) => at([s - 40, h - 1], SOFFIT - 0.05);
  const clear = (s, h, r) => r > 0.05 && [[-r, -r], [r, -r], [r, r], [-r, r]].every(([x, y]) => inside([s - 40 + x, h - 1 + y]));
  mosaic(shapes, spot, 27, [0, 2.9, 5.8, 8.7, 11.6, 14.5], 0, clear, FAINT);
}

/** Bandeau de vitrage : montants sombres, quelques rideaux ; `solid` : longueur de panneaux noirs au départ. */
function glazing({ shell: metal, glass }, a, b, low, high, { solid = 0, step = 1.25 } = {}) {
  const face = plane(a, b);
  rect(metal, face, 0, face.long, low, high, FRAME, 0.25);
  const panes = Math.max(1, Math.round((face.long - solid) / step));
  const wide = (face.long - solid) / panes;
  for (let i = 0; i < panes; i += 1) {
    const s = solid + i * wide;
    rect(glass, face, s + 0.06, s + wide - 0.06, low, high - 0.1, (i * 5) % 7 < 3 ? CURTAIN : GLASS, 0.2);
  }
}

/** Bandeau blanc avec sa sous-face, son couronnement et son revers. */
function band(shape, a, b, low, high, inner, thick = 0.3) {
  const face = plane(a, b);
  rect(shape, face, 0, face.long, low, high, WHITE);
  const strip = (h, first, last, color) =>
    shape.quad(face.spot(0, h, first), face.spot(face.long, h, first), face.spot(face.long, h, last), face.spot(0, h, last), color);
  strip(low, thick, 0, SHADE);
  strip(high, 0, thick, WHITE);
  if (inner < high) shape.quad(face.spot(face.long, inner, thick), face.spot(0, inner, thick), face.spot(0, high, thick), face.spot(face.long, high, thick), WHITE);
}

const ring = (points) => points.map((p, i) => [p, points[(i + 1) % points.length]]);

function base(shapes) {
  const { shell: metal } = shapes;
  ring(STREET).forEach(([a, b], i) => {
    // Côté pont de Sète, un mur plein contre la rampe.
    if (i === STREET.length - 1) rect(metal, plane(a, b), 0, far(a, b), FOOT, PODIUM[0], WHITE);
    else glazing(shapes, a, b, FOOT, PODIUM[0], { solid: i === 0 ? 33 : i > 4 ? far(a, b) - 1.3 : 0, step: 1.4 });
  });
  // Le muret monte devant la rampe du pont, plus haute que la terrasse.
  ring(STREET).forEach(([a, b], i) => band(metal, a, b, PODIUM[0], i > 6 ? 32 : PODIUM[1], TERRACE));
  flat(metal, STREET, TERRACE, DECK);
  for (const canopy of CANOPIES) {
    flat(metal, canopy, PODIUM[1], WHITE);
    flat(metal, canopy, PODIUM[0], SHADE, { down: true });
    for (const [a, b] of ring(canopy).slice(0, 2)) rect(metal, plane(a, b), 0, far(a, b), ...PODIUM, WHITE);
  }
  for (const [a, b] of ring(FOOTPRINT)) {
    glazing(shapes, a, b, TERRACE, SKIRT);
    const lobby = a === LOBBY || b === LOBBY;
    band(metal, a, b, SKIRT, lobby ? HOTEL[0] + 0.3 : HOTEL[0], HOTEL[0]);
    if (!lobby) continue;
    const face = plane(a, b);
    for (let s = 2; s < face.long - 1; s += 3.4) column(shapes, face.spot, s, SKIRT - 1.3, 2, -0.05);
  }
}

/** Terrasses : tables, garde-corps des chambres, parasols et lettres de l'enseigne. */
function terraces(shapes) {
  const { shell: metal, glass } = shapes;
  flat(metal, [...HOLLOW, LOBBY], HOTEL[0] + 0.02, DECK);
  const seat = (u, v, h) => {
    for (const s of [-0.75, 0.75]) metal.beam(at([u + s, v], h + 0.42), at([u + s, v + 0.5], h + 0.42), 0.5, 0.75, CHAIR);
  };
  const yard = (i, s0, s1, deep) => {
    const { spot } = plane(HOLLOW[i], HOLLOW[i + 1]);
    const p = (s, d) => { const [u, , z] = spot(s, 0, -d); return [u, -z]; };
    railing(metal, p(s0, 0), p(s0, deep), HOTEL[0]);
    railing(metal, p(s0, deep), p(s1, deep), HOTEL[0]);
    railing(metal, p(s1, deep), p(s1, 0), HOTEL[0]);
    seat(...p((s0 + s1) / 2, deep / 2), HOTEL[0]);
  };
  yard(0, 11.8, 15.4, 1.9);
  yard(0, 18.8, 22.4, 1.9);
  yard(0, 24, 27.4, 1.9);
  yard(4, 3, 6.4, 1.8);
  yard(4, 9.6, 13, 1.1);
  for (const [u, v] of [[-31.5, 3.1], [-28, 5.4], [-24.6, 4.4], [-22.4, 7.6], [-20.2, 4.2], [-34.8, 2.4]]) {
    metal.beam(at([u, v], TERRACE), at([u, v], TERRACE + 2.6), 0.08, 0.08, FRAME);
    const sides = 10;
    const rim = (i, r, h) => at([u + r * Math.cos((i * 2 * Math.PI) / sides), v + r * Math.sin((i * 2 * Math.PI) / sides)], TERRACE + h);
    for (let i = 0; i < sides; i += 1) {
      metal.quad(rim(i, 1.6, 2.1), rim(i + 1, 1.6, 2.1), rim(i + 1, 1.1, 2.65), rim(i, 1.1, 2.65), UMBRELLA);
      metal.quad(rim(i, 1.1, 2.65), rim(i + 1, 1.1, 2.65), rim(i + 1, 0, 2.95), rim(i, 0, 2.95), UMBRELLA);
    }
    seat(u + 0.3, v - 1.5, TERRACE);
  }
  // Traits de chaque lettre, sur une grille de 2 × 4.
  const LETTERS = {
    B: [[0, 0, 0, 4], [0, 4, 1.8, 3.6], [1.8, 3.6, 1.8, 2.5], [0, 2.1, 1.8, 2.3], [2, 1.9, 2, 0.4], [0, 0, 2, 0.3]],
    E: [[0, 0, 0, 4], [0, 4, 2, 4], [0, 2, 1.6, 2], [0, 0, 2, 0]],
    L: [[0, 0, 0, 4], [0, 0, 2, 0]],
    A: [[0, 0, 1, 4], [1, 4, 2, 0], [0.4, 1.3, 1.6, 1.3]],
    R: [[0, 0, 0, 4], [0, 4, 2, 3.8], [2, 3.8, 2, 2.2], [0, 2, 2, 2.1], [0.8, 2, 2, 0]],
    O: [[0, 0.5, 0, 3.5], [0, 3.5, 1, 4], [1, 4, 2, 3.5], [2, 3.5, 2, 0.5], [2, 0.5, 1, 0], [1, 0, 0, 0.5]],
    I: [[1, 0, 1, 4]],
  };
  [...'BELAROIA'].forEach((letter, i) => {
    const u = -33.5 + i * 2.18;
    metal.beam(at([u, 0.45], PODIUM[1] - 0.1), at([u, 0.45], 32.1), 0.1, 0.1, WHITE);
    for (const [x0, y0, x1, y1] of LETTERS[letter]) {
      glass.beam(at([u + (x0 - 1) * 0.36, 0.45], 32.1 + y0 * 0.4), at([u + (x1 - 1) * 0.36, 0.45], 32.1 + y1 * 0.4), 0.3, 0.24, '#ffffff');
    }
  });
}

/** Petit volume posé sur un toit, dans le sens de a vers b. */
function box(shape, a, b, deep, low, high, sides, top) {
  const { long, spot } = plane(a, b);
  const corners = [[0, 0], [long, 0], [long, deep], [0, deep]];
  ring(corners).forEach(([p, q]) => shape.quad(spot(p[0], low, p[1]), spot(q[0], low, q[1]), spot(q[0], high, q[1]), spot(p[0], high, p[1]), sides));
  shape.quad(...corners.map(([s, d]) => spot(s, high, d)), top);
}

/** Toit des hôtels : herbe au nord, grande terrasse à piscine au sud-ouest. */
function wingRoof({ shell: metal }) {
  const edge = [EAST, EAST_FOLD, NORTH, NORTH_FOLD, WEST, SOUTH_TIP, LANDING];
  for (let i = 0; i + 1 < edge.length; i += 1) {
    const [a, b] = [edge[i], edge[i + 1]];
    if (a !== SOUTH_TIP) band(metal, a, b, HOTEL[5], WING_TOP, HOTEL[5]);
    else {
      const { long, spot } = plane(a, b);
      metal.quad(spot(0, WING_TOP), spot(long, WING_TOP), spot(long, WING_TOP, 0.3), spot(0, WING_TOP, 0.3), WHITE);
      metal.quad(spot(long, 48, 0.3), spot(0, 48, 0.3), spot(0, WING_TOP, 0.3), spot(long, WING_TOP, 0.3), WHITE);
    }
    const inward = (p) => mix(p, [-28, 17], 0.006);
    railing(metal, inward(a), inward(b), WING_TOP);
  }
  flat(metal, [[0, 16.5], EAST_FOLD, NORTH, NORTH_FOLD, BACK_WEST, BACK_BEND, HOLLOW[2], HOLLOW[3], [-14.1, 16.55]], HOTEL[5], GRASS);
  flat(metal, [BACK_WEST, WEST, SOUTH_TIP, HOLLOW[1], [-22.7, 16.55]], HOTEL[5], DECK);
  box(metal, [-46.6, 18.6], [-52.2, 15], 3.2, 48, 48.75, WOOD, WOOD);
  box(metal, [-47.8, 17.1], [-51.4, 14.8], 1.9, 48.7, 48.8, WOOD, WATER);
  for (const [a, b, deep] of [[[-13, 27], [-19, 31], 1.2], [[-22, 22], [-24, 26.5], 1.6], [[-8, 20], [-9, 26], 1]]) box(metal, b, a, deep, 48, 48.6, GRAVEL, GRAVEL);
  for (const [a, b] of [[[-3.5, 33], [-24, 30.4]], [[-3.8, 34], [-24.4, 31.4]]]) box(metal, b, a, 0.5, 48, 48.06, GRAVEL, GRAVEL);
}

/** Angle ouest du pont : trois terrasses superposées et le dernier niveau ouvert sur son patio. */
function prow(shapes) {
  const west = plane(BACK_WEST, CORNER);
  const south = plane(CORNER, BEND);
  const start = 5.6;
  const [sideDeep, frontDeep] = [2.2, 3];
  const SCREENS = [
    [[], []],
    [[[8.7, 1.1, 'l'], [10.8, 1.8, 'g']], [[4, 1.8, 'g']]],
    [[[14.4, 1.1, 'l'], [15.8, 1.1, 'c']], [[0.8, 1.2, 'g'], [3.3, 0.9, 'l']]],
    [[[15.9, 1, 'l']], [[1.4, 1.2, 'g'], [5.6, 0.9, 'c']]],
  ];
  BRIDGE.slice(0, 4).forEach((low, i) => {
    const high = BRIDGE[i + 1];
    const last = i === 3;
    const [h0, h1] = [low + 0.12, high - (last ? 0.45 : 0.4)];
    const s0 = last ? 6.7 : start;
    storey(shapes, west, low, high, BRIDGE_END[i], { to: s0 });
    storey(shapes, south, low, high, BRIDGE_WEST[i], { from: FREE });
    for (const [face, a, b] of [[west, s0, west.long], [south, 0, FREE]]) {
      if (i > 0) rect(shapes.shell, face, a, b, low - 0.02, h0, WHITE);
      rect(shapes.shell, face, a, b, h1, high, WHITE);
    }
    const [s, f] = last ? [2.4, 3.1] : [sideDeep, frontDeep];
    loggia(shapes, west, [s0, west.long, s, SCREENS[i][0]], h0, h1, { back: last ? null : [s0, west.long - f], right: false, fenced: i > 0 });
    loggia(shapes, south, [0, FREE, f, SCREENS[i][1]], h0, h1, { back: last ? null : [s, FREE], left: false, fenced: i > 0 });
  });
  for (const s of [9.3, 11.8, 14.6]) shapes.shell.beam(west.spot(s, 57, 1.2), west.spot(s, 60, 1.2), 0.28, 0.28, WHITE);
  for (const s of [3, 5.4]) shapes.shell.beam(south.spot(s, 57, 1.2), south.spot(s, 60, 1.2), 0.28, 0.28, WHITE);
}

function bridge(shapes) {
  const { shell: metal } = shapes;
  prow(shapes);
  const front = facade(shapes, BEND, [0, 0], BRIDGE_EAST, BRIDGE);
  facade(shapes, EAST, BACK_BEND, BACK_BLOCK, BRIDGE);
  facade(shapes, BACK_BEND, BACK_WEST, BACK_BRIDGE, BRIDGE);
  // Rive basse, au-dessus du vide.
  const south = plane(CORNER, BEND);
  rect(metal, south, FREE, south.long, SOFFIT, BRIDGE[0], WHITE);
  rect(metal, front, 0, BEND[0] * -1 - 13.92, SOFFIT, BRIDGE[0], WHITE);
  rect(metal, plane([-14, 16.55], [-22.8, 16.55]), 0, 8.8, SOFFIT, BRIDGE[0], WHITE);
  // Toit percé de patios.
  flat(metal, CROWN, BRIDGE[4], GRAVEL, { holes: PATIOS.map(([outline]) => outline) });
  for (const [a, b] of ring(CROWN)) band(metal, a, b, BRIDGE[4], BRIDGE[4] + 0.12, BRIDGE[4], 0.35);
  for (const [outline, open] of PATIOS) {
    flat(metal, outline, PATIO, DECK);
    ring(outline).forEach(([a, b], i) => {
      const face = plane(b, a);
      rect(metal, face, 0, face.long, open.includes(i) ? BRIDGE[4] - 0.45 : PATIO, BRIDGE[4], SHADE);
    });
  }
  for (const [a, b, deep] of [[[-40, 11], [-36, 9.6], 2.4], [[-33.2, 7], [-29.8, 5.9], 1.9], [[-25.8, 13.7], [-23.2, 12.6], 1.2], [[-20.6, 10.4], [-18.2, 10.4], 3.4]]) {
    box(metal, a, b, deep, PATIO, 57.9, WOOD, WATER);
  }
  // Édicules techniques et panneaux solaires.
  for (const [a, b, deep, high, color] of [[[-6.6, 7.8], [-1.8, 7.8], 5.4, 61.1, '#8d9499'], [[-12, 11], [-8, 11], 2.2, 60.9, '#aab0b2'],
    [[-29.6, 16], [-26.8, 15], 2, 60.9, '#566068'], [[-26.6, 9.6], [-24, 8.6], 2, 61, '#566068'], [[-33.4, 17.6], [-30.6, 16.6], 2, 60.9, '#566068']]) {
    box(metal, a, b, deep, BRIDGE[4], high, color, color);
  }
  metal.beam(at([-6.2, 0.6], BRIDGE[4]), at([-6.2, 0.6], BRIDGE[4] + 2.6), 0.07, 0.07, JOINT);
}

export function build() {
  // Le grand vide a sa propre matière : la nuit, il est éclairé d'or quand les façades restent pâles.
  const shapes = { shell: new Facets({ glow: 0.2 }), hollow: new Facets({ glow: 0.7 }), glass: new Facets({ glow: 0.8 }) };
  base(shapes);
  facade(shapes, WEST, SOUTH_TIP, GABLE, HOTEL);
  facade(shapes, NORTH_FOLD, WEST, PAGEZY, HOTEL);
  facade(shapes, NORTH, NORTH_FOLD, LEVAT, HOTEL);
  facade(shapes, EAST_FOLD, NORTH, SQUARE, HOTEL);
  facade(shapes, EAST, EAST_FOLD, TURN, HOTEL);
  facade(shapes, HOLLOW[5], [0, 0], FERRY, HOTEL);
  facade(shapes, [0, 0], EAST, SQUARE_BLOCK, [...HOTEL.slice(0, 5), ...BRIDGE]);
  shell(shapes);
  terraces(shapes);
  wingRoof(shapes);
  bridge(shapes);
  const group = new THREE.Group();
  group.add(...Object.values(shapes).map((shape) => shape.mesh()));
  return group;
}
