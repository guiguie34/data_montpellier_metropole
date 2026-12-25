// L'Arbre blanc (Sou Fujimoto, Nicolas Laisné, OXO, Dimitri Roussel, 2019).
// Façade, terrasses des niveaux 9 et 16 et ombrières du niveau 17 : plans publiés par les architectes,
// calés sur le LiDAR HD de l'IGN. Grandes ombrières du toit : relevées sur le LiDAR.
// Terrasses des autres niveaux : supposées, au même rythme (seize emplacements par niveau, en quinconce).
// Repère : u vers l'est, v vers le nord, altitude IGN ; tout en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const WHITE = '#fbfbf9';
const SOFFIT = '#f0f1f1';
const DECK = '#d9d1c4';
const GLASS = '#7f93a0';
const LIT = '#dad6cb';
const DARK_GLASS = '#66757f';
const GREEN = ['#a3b884', '#8fa878', '#b3c190'];

const GROUND = 13.7;
const FOOT = 12.2;
const TOP = 17; // niveau de la toiture-terrasse
const SLOTS = 16;

/** Altitude du plancher d'un niveau, d'après les cotes de la coupe. */
const level = (n) => GROUND + (n < 1 ? 0 : n < 2 ? 3.8 : n < 7 ? 6.75 + 2.6 * (n - 2) : 19.75 + 2.9 * (n - 7));

// Façade, dans le sens des aiguilles d'une montre depuis le nord.
const FACADE = [[2.6, 23.6], [8.1, 23.1], [13.2, 19.4], [13.8, 13.6], [10.1, 3.9], [8.6, -2.3], [8.6, -13.1], [5.6, -18.3],
  [-0.2, -19.8], [-5.5, -18.2], [-12.8, 0], [-11, 9.5]];
const PROW = [-12.8, 0]; // arête laissée nue, côté Lez
const PROW_TOP = 13;

// Emprises relevées : [départ, bout, bout, départ].
const TERRACES = {
  9: [[[0.4, 21.4], [-2, 25.4], [1, 27.1], [3.3, 23.4]], [[-5.1, 15.4], [-9.3, 19.5], [-11.7, 17], [-7.4, 12.9]],
    [[-11.3, 7.5], [-17.3, 11], [-15.4, 14], [-9.9, 10.7]], [[-12.5, 0.9], [-18.3, 2.1], [-17.7, 5.4], [-11.8, 4.2]],
    [[-10.6, -5.5], [-17.9, -7.1], [-18.7, -3.2], [-11.9, -1.9]], [[-6.3, -16.4], [-13.2, -19.3], [-14.8, -15.1], [-7.8, -12.4]],
    [[5.3, -18.5], [8.2, -21.7], [11.6, -18.8], [7.6, -14.5]], [[8.5, -7.7], [12.6, -7.8], [12.7, -11.7], [8.5, -11.8]],
    [[10.8, 6.2], [16, 4], [14.7, 0.7], [9.4, 3]], [[13.5, 16.3], [17.9, 16.4], [18, 12.5], [13.4, 12.3]],
    [[9.8, 21.8], [10.9, 24.1], [13.9, 22.6], [12.6, 19.8]]],
  16: [[[0.9, 21.8], [-0.1, 26.3], [3.8, 27.1], [4.5, 23.4]], [[-4.2, 16.4], [-8.4, 20.3], [-5.7, 23.2], [-1.4, 19.1]],
    [[-9.8, 10.6], [-15.3, 15.8], [-12.2, 19], [-6.7, 13.7]], [[-11.5, 6.5], [-18, 8.9], [-16.7, 12.1], [-10.6, 9.7]],
    [[-12.2, -1.8], [-19.5, -2], [-19.7, 2.4], [-12.3, 2.6]], [[-9.6, -7.7], [-15.4, -10.9], [-17.2, -7.3], [-11.1, -4.2]],
    [[0.1, -19.8], [-0.9, -23.1], [-4.9, -22.6], [-3.8, -18.7]], [[6.8, -16.1], [8.6, -20.5], [4.9, -21.9], [3.6, -18.7]],
    [[8.5, -9.5], [12.8, -11.4], [11.2, -15], [8.5, -13.6]], [[9.6, 3.8], [15.3, 2.8], [14.3, -2.1], [8.7, -0.9]],
    [[12.3, 10.9], [17.8, 8.5], [16.4, 4.9], [10.9, 7.2]], [[13.2, 17], [16.7, 17.8], [17.6, 14], [13.6, 13.1]],
    [[11.1, 21.2], [13.5, 22.7], [15.6, 19.5], [13.2, 18]]],
};
const SHADES = {
  9: [[[-0.8, 20.1], [-3.6, 23.1], [-6.2, 20.8], [-3.3, 17.6]], [[-9.8, -7.3], [-14.7, -8.7], [-13.6, -12.6], [-8.5, -11.1]],
    [[-4.3, -18.6], [-5.9, -21.4], [-2.4, -23.3], [-0.6, -19.9]], [[8.9, -0.3], [12.8, -0.9], [12.2, -4.3], [8.5, -3.7]],
    [[13, 11.4], [17.4, 10.8], [17, 7.8], [12, 8.6]]],
  16: [[[6, 23.4], [6.9, 25.5], [10.5, 24], [9.8, 21.7]], [[8.6, -3.7], [12.9, -3.5], [12.9, -7.5], [8.6, -7.5]],
    [[-6.6, -15.6], [-10.8, -19], [-12.9, -16.2], [-7.7, -12.6]]],
  17: [[[3, 23.6], [3, 26.5], [7, 26.5], [7, 23.4]], [[10.4, 21.6], [12.4, 24], [15.1, 21.9], [13.3, 19.7]],
    [[13.5, 17.4], [16.6, 17.2], [16.5, 12.7], [13.7, 12.9]], [[11.8, 8], [15.1, 7.6], [14.4, 3.2], [10, 3.8]],
    [[9.5, 1.5], [13.4, 0.8], [12.6, -2.6], [8.8, -1.9]], [[8.8, -4.1], [12.2, -4.6], [11.4, -9], [8.6, -8.5]],
    [[8.7, -10.1], [12.2, -11], [11.4, -14.4], [8.5, -13.7]], [[6.8, -16.6], [9.1, -19.9], [5.8, -22.1], [3.6, -19]],
    [[1.1, -19.6], [0.7, -23.1], [-3.3, -22.6], [-2.8, -19.2]], [[-3.9, -18.9], [-7.1, -21.9], [-9.4, -19.3], [-6.3, -16.6]],
    [[-6.8, -15.5], [-11.9, -17.5], [-13.6, -13.3], [-8.4, -11.3]], [[-9.6, -8.1], [-15.9, -10.1], [-16.9, -6.8], [-10.9, -5]],
    [[-12.2, -1.6], [-18.1, -2.5], [-18.8, 2], [-12.4, 3]], [[-12, 5.2], [-18.1, 7.2], [-16.7, 11.5], [-11, 9.5]],
    [[-7.9, 12.2], [-13.2, 15.5], [-10.7, 19.3], [-5.3, 15.6]], [[-4.1, 16.8], [-7.1, 20.2], [-3.7, 23.2], [-1, 20]]],
};
// Ombrières du toit : emprise, altitude au départ, altitude au bout.
const CROWN = [
  [[[3.5, 18.2], [3.5, 22.8], [6.8, 22.8], [6.8, 18.2]], 67.6, 67.8], [[[0.5, 17.2], [-1.2, 22], [2, 23], [3.2, 18.5]], 66.9, 67.2],
  [[[0.5, 12], [-3.6, 17.2], [-0.6, 19.2], [2.8, 14]], 67.3, 68.4], [[[-3.5, 10], [-8.8, 15.2], [-5, 17.5], [-0.2, 9.5]], 66.7, 67.9],
  [[[-4, 5.5], [-10.8, 9.8], [-9, 12.6], [-2.5, 9.2]], 68.5, 68.8], [[[-5.8, 6.2], [-13.2, 6.5], [-13.2, 2.5], [-5.8, 2.2]], 67.3, 68.7],
  [[[-6, 1.5], [-11.8, -0.8], [-10, -4], [-4.5, -2.5]], 68.4, 68.8], [[[-4, -3], [-11.6, -6.2], [-9.5, -9.5], [-2.5, -5.8]], 66.4, 68.2],
  [[[-3, -8], [-8, -10], [-6.5, -12.5], [-1.5, -10.5]], 67.4, 68.1], [[[-3.5, -11.5], [-6.2, -14.5], [-3, -17.2], [-1, -13]], 66.9, 68],
  [[[-1, -12.2], [-1.5, -17.2], [2.2, -17.6], [2.6, -12.2]], 67.6, 68.2], [[[2.2, -13], [3.8, -17.2], [6.2, -16], [5.5, -12]], 67.1, 67.6],
  [[[3, -12], [6.8, -14.2], [8, -11.5], [4.5, -9]], 67, 67.1], [[[4.5, -8], [7, -9], [7.8, -4.5], [5, -3.8]], 66.9, 67.4],
  [[[5, -3], [8.2, -4.2], [8.8, 0.8], [5.5, 1]], 67.9, 68.5], [[[5.5, 2.2], [9.2, 2.2], [9, 6.5], [5.2, 6.5]], 68.2, 68.9],
  [[[5.2, 7.8], [10.5, 6.8], [11, 10], [5.8, 10.8]], 66.7, 67.2], [[[7.5, 11.5], [11.2, 11.2], [11.8, 14.2], [7.5, 14.5]], 67, 67.7],
  [[[9, 15.5], [11.1, 17.2], [9, 20], [6.8, 18]], 67.2, 67.9],
];
// Volumes posés sur la terrasse : contour, altitude du dessus, côtés vitrés.
const PENTHOUSES = [
  [[[0.2, 15.8], [8.2, 18.8], [10.4, 12.7], [2.5, 9.8]], 66.9, [0, 2, 3]],
  [[[-4.5, 9], [6.7, 6.8], [4.6, -4], [-6.6, -1.8]], 67.9, []],
  [[[-1, -4.6], [6.6, -11.1], [1.5, -17], [-6.2, -10.6]], 66.9, [1, 2, 3]],
];

const at = ([u, v], h) => [u, h, -v];
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const shift = (p, way, d) => [p[0] + way[0] * d, p[1] + way[1] * d];
const unit = (a, b) => { const l = far(a, b); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
/** Tirage fixe entre 0 et 1 : le même bâtiment à chaque affichage. */
const draw = (...seed) => {
  const x = Math.sin(seed.reduce((sum, s, i) => sum + s * [12.9898, 78.233, 37.719][i], 1.7)) * 43758.5453;
  return x - Math.floor(x);
};

/** Même emprise, tournée dans le sens trigonométrique ; le départ et le bout gardent leur rôle. */
const upright = (plan) => {
  const area = plan.reduce((sum, [u, v], i) => { const [s, t] = plan[(i + 1) % plan.length]; return sum + u * t - s * v; }, 0);
  return area < 0 ? [...plan].reverse() : plan;
};

const FACES = FACADE.map((a, i) => [a, FACADE[(i + 1) % FACADE.length]]);
const ROUND = FACES.reduce((sum, [a, b]) => sum + far(a, b), 0);

/** Point de la façade à la distance `s` du premier angle. */
function along(s) {
  let left = ((s % ROUND) + ROUND) % ROUND;
  for (const [a, b] of FACES) {
    const long = far(a, b);
    if (left <= long) return mix(a, b, left / long);
    left -= long;
  }
  return FACADE[0];
}

/** Direction qui sort de la façade, adoucie aux angles. */
function outward(s) {
  const [u, v] = unit(along(s - 1.8), along(s + 1.8));
  return [-v, u];
}

/** Premier point de la façade rencontré depuis `from`. */
function hit(from, way, limit) {
  let best = limit;
  for (const [a, b] of FACES) {
    const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
    const cross = way[0] * ey - way[1] * ex;
    if (Math.abs(cross) < 1e-6) continue;
    const [px, py] = [a[0] - from[0], a[1] - from[1]];
    const t = (px * ey - py * ex) / cross;
    const k = (px * way[1] - py * way[0]) / cross;
    if (t > 0 && t < best && k >= 0 && k <= 1) best = t;
  }
  return shift(from, way, best);
}

/** Terrasses et ombrières supposées d'un niveau courant. */
function guess(n) {
  const pitch = ROUND / SLOTS;
  const prow = FACES.slice(0, FACADE.findIndex((p) => p[0] === PROW[0])).reduce((sum, [a, b]) => sum + far(a, b), 0);
  const plots = [];
  for (let k = 0; k < SLOTS; k += 1) {
    if (n === 1 && k % 2) continue;
    const wide = 3.6 + 1 * draw(n, k, 1);
    let s = ((k + n / 2 + 0.28 * (draw(n, k, 2) - 0.5)) * pitch) % ROUND;
    const gap = s - prow;
    const clear = wide / 2 + 0.9;
    if (n <= PROW_TOP && Math.abs(gap) < clear) s = prow + (gap < 0 ? -clear : clear);
    plots.push({ s, wide, k });
  }
  plots.sort((a, b) => a.s - b.s);
  const found = { terraces: [], shades: [] };
  let last = plots.at(-1).s + plots.at(-1).wide / 2 - ROUND;
  for (const { s, wide, k } of plots) {
    if (s - wide / 2 < last + 0.3) continue;
    last = s + wide / 2;
    const out = outward(s);
    const turn = (draw(n, k, 3) - 0.5) * 0.42;
    const way = [out[0] * Math.cos(turn) - out[1] * Math.sin(turn), out[0] * Math.sin(turn) + out[1] * Math.cos(turn)];
    // Porte-à-faux plus long à l'ouest, plus court près du sol, comme sur les plans et la coupe.
    const deep = (3.6 + 3.1 * Math.max(0, -out[0]) + draw(n, k, 4)) * Math.min(1, 0.6 + 0.05 * n);
    const tip = shift(along(s), way, deep);
    const side = [way[1], -way[0]];
    const ends = [shift(tip, side, wide / 2), shift(tip, side, -wide / 2)];
    const feet = ends.map((p) => hit(p, [-way[0], -way[1]], deep + 1.5));
    const shade = draw(n, k, 5) < 0.26;
    found[shade ? 'shades' : 'terraces'].push([feet[0], ends[0], ends[1], feet[1]]);
  }
  return found;
}

/** Barre à quatre faces, sans bouts : moitié moins de triangles qu'une poutre fermée. */
function bar(shape, from, to, wide, tall, color) {
  const [u, v] = unit([from[0], from[2]], [to[0], to[2]]);
  const [x, z] = [(-v * wide) / 2, (u * wide) / 2];
  const ring = ([a, b, c]) => [[a + x, b + tall / 2, c + z], [a - x, b + tall / 2, c - z], [a - x, b - tall / 2, c - z], [a + x, b - tall / 2, c + z]];
  const [p, q] = [ring(from), ring(to)];
  for (let i = 0; i < 4; i += 1) shape.quad(p[i], q[i], q[(i + 1) % 4], p[(i + 1) % 4], color);
}

/** Dessous, vu d'en bas : `bounce` lui rendra la lumière renvoyée par le blanc des façades. */
function under(shape, a, b, c, d) {
  (shape.unders ??= []).push(shape.points.length / 3);
  shape.quad(d, c, b, a, SOFFIT);
}

/** Les dessous reçoivent la lumière d'une façade ; tournés vers le sol, ils seraient presque noirs. */
function bounce(mesh, unders) {
  const { normal, position } = mesh.geometry.attributes;
  for (const first of unders) {
    const way = new THREE.Vector3(position.getX(first), 0, position.getZ(first)).normalize().setY(2).normalize();
    for (let i = first; i < first + 6; i += 1) normal.setXYZ(i, ...way);
  }
  return mesh;
}

/** Montant fin : deux lames croisées. */
function post(shape, p, low, high, wide = 0.06) {
  for (const [u, v] of [[wide / 2, 0], [0, wide / 2]]) {
    const [a, b] = [[p[0] - u, p[1] - v], [p[0] + u, p[1] + v]];
    shape.quad(at(a, low), at(b, low), at(b, high), at(a, high), WHITE);
  }
}

/** Mur ; les lignes horizontales du bardage suivent la hauteur. */
const wall = (shape, a, b, low, high, color = WHITE, clad = true) =>
  shape.quad(at(a, low), at(a, high), at(b, high), at(b, low), color, clad ? ['ribs', 0.16] : undefined);

/** Garde-corps : lisse, montants, deux câbles pour le filet. */
function railing(shape, line, h, high = 1.1, step = 1.7) {
  line.slice(1).forEach((b, i) => {
    const a = line[i];
    bar(shape, at(a, h + high), at(b, h + high), 0.07, 0.07, WHITE);
    for (const t of [0.36, 0.7]) shape.quad(at(a, h + high * t), at(b, h + high * t), at(b, h + high * t + 0.02), at(a, h + high * t + 0.02), WHITE);
    const count = Math.max(1, Math.round(far(a, b) / step));
    for (let k = i ? 0 : 1; k < count; k += 1) post(shape, mix(a, b, k / count), h, h + high);
  });
}

function bush(shape, [u, v], h, size, seed) {
  const color = GREEN[Math.floor(draw(seed, u, v) * GREEN.length)];
  const [top, low] = [[u, h + size * 2, -v], [u, h, -v]];
  const ring = [0, 1, 2, 3].map((i) => at([u + size * Math.cos(i * 1.57 + seed), v + size * Math.sin(i * 1.57 + seed)], h + size * 0.9));
  ring.forEach((p, i) => { for (const tip of [top, low]) shape.quad(p, ring[(i + 1) % 4], tip, tip, color); });
}

function terrace(shape, plan, h, seed) {
  const [a, b, c, d] = upright(plan);
  const [inner, outer] = [h - 0.42, h - 0.24];
  shape.quad(at(a, h), at(b, h), at(c, h), at(d, h), DECK);
  under(shape, at(a, inner), at(b, outer), at(c, outer), at(d, inner));
  shape.quad(at(b, outer), at(c, outer), at(c, h), at(b, h), WHITE);
  shape.quad(at(a, inner), at(b, outer), at(b, h), at(a, h), WHITE);
  shape.quad(at(d, inner), at(c, outer), at(c, h), at(d, h), WHITE);
  railing(shape, [a, b, c, d].map((p, i) => mix(p, [d, c, b, a][i], 0.02)), h);
  // Jardinière le long d'un côté, près de la façade.
  if (draw(seed, 6) < 0.25) return;
  const left = draw(seed, 7) < 0.5;
  const [foot, tip, over] = left ? [a, b, d] : [d, c, a];
  const [go, across] = [unit(foot, tip), unit(foot, over)];
  const start = shift(shift(foot, go, 0.5), across, 0.12);
  const end = shift(start, go, Math.min(2.6, far(foot, tip) - 1));
  const box = [start, end, shift(end, across, 0.5), shift(start, across, 0.5)];
  box.slice(0, 3).forEach((p, i) => wall(shape, p, box[i + 1], h, h + 0.5, WHITE, false));
  shape.quad(...upright(box).map((p) => at(p, h + 0.46)), GREEN[1]);
  for (const t of [0.25, 0.75]) bush(shape, shift(mix(start, end, t), across, 0.25), h + 0.4, 0.3 + 0.2 * draw(seed, t, 8), seed + t);
}

/** Ombrière : cadre et lames parallèles au bout. */
function shade(shape, plan, low, high) {
  const [a, b, c, d] = upright(plan);
  const [p, q, r, s] = [at(a, low), at(b, high), at(c, high), at(d, low)];
  for (const [from, to] of [[p, q], [q, r], [r, s], [s, p]]) bar(shape, from, to, 0.14, 0.26, WHITE);
  const count = Math.round(far(a, b) / 0.42);
  for (let i = 1; i < count; i += 1) {
    const [l, m] = [mix(p, q, i / count), mix(s, r, i / count)];
    const [l2, m2] = [mix(p, q, (i + 0.42) / count), mix(s, r, (i + 0.42) / count)];
    const blade = (y) => [[l, -0.025], [l2, 0.025], [m2, 0.025], [m, -0.025]].map(([[u, v, w], tilt]) => [u, v + tilt + y, w]);
    shape.quad(...blade(0.02), WHITE);
    under(shape, ...blade(-0.02));
  }
}

/** Escalier entre deux terrasses de niveaux voisins qui se chevauchent presque. */
function stairs(shape, upper, lower, h, drop) {
  const middle = (q) => mix(mix(q[0], q[1], 0.6), mix(q[3], q[2], 0.6), 0.5);
  const [from, to] = [middle(upper), middle(lower)];
  const span = far(from, to);
  if (span < 3.4 || span > 5.4) return false;
  const way = unit(from, to);
  const side = [-way[1] * 0.42, way[0] * 0.42];
  const start = shift(from, way, far(upper[1], upper[2]) / 2);
  const end = shift(start, way, 3);
  for (const k of [-1, 1]) {
    const [s, e] = [shift(start, side, k), shift(end, side, k)];
    bar(shape, at(s, h - 0.1), at(e, h - drop + 0.05), 0.06, 0.28, WHITE);
    bar(shape, at(s, h + 0.95), at(e, h - drop + 1), 0.06, 0.06, WHITE);
    for (const t of [0.3, 0.65, 1]) post(shape, mix(s, e, t), h - drop * t, h - drop * t + 1);
  }
  for (let i = 0; i < 13; i += 1) {
    const [p, q] = [mix(start, end, i / 13), mix(start, end, (i + 1) / 13)];
    const y = h - (drop * (i + 0.5)) / 13;
    shape.quad(at(shift(p, side, 1), y), at(shift(q, side, 1), y), at(shift(q, side, -1), y), at(shift(p, side, -1), y), WHITE);
  }
  return true;
}

/** Façade d'un niveau courant : bardage percé de portes-fenêtres, larges derrière les terrasses. */
function storey(shape, lit, n, terraces) {
  const [low, high] = [level(n), level(n + 1)];
  const head = low + (n < 2 ? 2.5 : 2.2);
  const doors = terraces.map(([a, , , d]) => mix(a, d, 0.5));
  FACES.forEach(([a, b], f) => {
    const long = far(a, b);
    const way = unit(a, b);
    const out = [-way[1], way[0]];
    const bays = Math.max(1, Math.round(long / 2.5));
    wall(shape, a, b, head, high);
    let done = a;
    for (let i = 0; i < bays; i += 1) {
      const chance = draw(n, f, i);
      const middle = mix(a, b, (i + 0.5 + 0.2 * (chance - 0.5)) / bays);
      const door = doors.some((p) => far(p, middle) < 1.5);
      if (!door && chance < 0.2) continue;
      const wide = door || n < 2 ? Math.min(2, long / bays - 0.35) : 1.05;
      const [l, r] = [shift(middle, way, -wide / 2), shift(middle, way, wide / 2)];
      wall(shape, done, l, low, head);
      done = r;
      const [l2, r2] = [shift(l, out, -0.28), shift(r, out, -0.28)];
      const glowing = draw(n + 3, f, i) < 0.24;
      wall(glowing ? lit : shape, l2, r2, low, head, glowing ? LIT : chance < 0.6 ? GLASS : DARK_GLASS, false);
      wall(shape, l, l2, low, head, WHITE, false);
      wall(shape, r, r2, low, head, WHITE, false);
      shape.quad(at(l, head), at(r, head), at(r2, head), at(l2, head), SOFFIT);
      // Montant central, et volet replié d'équerre.
      const stile = mix(l2, r2, 0.5);
      wall(shape, shift(shift(stile, way, -0.05), out, 0.03), shift(shift(stile, way, 0.05), out, 0.03), low, head, WHITE, false);
      if (chance > 0.45) wall(shape, r, shift(r, out, 0.5), low + 0.05, head, WHITE, false);
    }
    wall(shape, done, b, low, head);
  });
}

/** Rez-de-chaussée vitré, en retrait derrière les poteaux. */
function groundFloor(shape, lit) {
  const high = level(1);
  FACES.forEach(([a, b], f) => {
    const way = unit(a, b);
    const back = [way[1] * 0.6, -way[0] * 0.6];
    const [p, q] = [shift(a, back, 1), shift(b, back, 1)];
    const panes = Math.max(2, Math.round(far(a, b) / 1.6));
    for (let i = 0; i < panes; i += 1) {
      const [l, r] = [mix(p, q, i / panes), mix(p, q, (i + 1) / panes)];
      const glowing = draw(f, i, 9) < 0.5;
      wall(glowing ? lit : shape, l, r, FOOT, high - 0.5, glowing ? '#b9b4a6' : GLASS, false);
      post(shape, shift(l, back, -0.1), FOOT, high - 0.5, 0.12);
    }
    wall(shape, a, b, high - 0.5, high);
    shape.quad(at(a, high - 0.5), at(b, high - 0.5), at(q, high - 0.5), at(p, high - 0.5), SOFFIT);
    const columns = Math.max(1, Math.round(far(a, b) / 5.5));
    for (let i = 0; i < columns; i += 1) {
      const p0 = shift(mix(a, b, i / columns), back, 0.5);
      shape.beam(at(p0, FOOT), at(p0, high - 0.4), 0.55, 0.55, WHITE);
    }
  });
}

const fan = (shape, line, h, color) => {
  for (let i = 1; i + 2 < line.length; i += 2) shape.quad(at(line[0], h), at(line[i], h), at(line[i + 1], h), at(line[i + 2], h), color);
  if (line.length % 2) shape.quad(at(line[0], h), at(line.at(-2), h), at(line.at(-1), h), at(line.at(-1), h), color);
};

/** Toiture-terrasse, plantée au bord, et ses trois volumes. */
function roof(shape, lit) {
  const h = level(TOP);
  fan(shape, upright(FACADE), h, DECK);
  railing(shape, [...FACADE, FACADE[0]], h, 2.3, 2.6);
  const heart = [0, 1.5];
  FACES.forEach(([a, b], f) => {
    wall(shape, a, b, h - 0.05, h + 0.4, WHITE, false);
    const bed = [mix(a, heart, 0.03), mix(b, heart, 0.03), mix(b, heart, 0.12), mix(a, heart, 0.12)];
    shape.quad(...upright(bed).map((p) => at(p, h + 0.35)), GREEN[f % 3]);
    wall(shape, bed[2], bed[3], h, h + 0.35, WHITE, false);
    const count = Math.round(far(a, b) / 1.8);
    for (let i = 0; i < count; i += 1) bush(shape, mix(mix(a, b, (i + 0.5) / count), heart, 0.075), h + 0.2, 0.3 + 0.4 * draw(f, i, 5), f + i);
  });
  for (const [plan, top, glazed] of PENTHOUSES) {
    fan(shape, upright(plan), top, '#d6d5d1');
    plan.forEach((a, i) => {
      const b = plan[(i + 1) % plan.length];
      const glass = glazed.includes(i);
      wall(shape, a, b, glass ? top - 0.7 : h, top + 0.12);
      if (!glass) return;
      wall(lit, a, b, h, top - 0.7, '#b9c0c0', false);
      const count = Math.round(far(a, b) / 1.5);
      for (let k = 0; k <= count; k += 1) post(shape, mix(a, b, k / count), h, top - 0.7, 0.16);
    });
  }
  for (const [plan, low, high] of CROWN) shade(shape, plan, low, high);
}

export function build() {
  const shape = new Facets({ glow: 0.1 });
  const lit = new Facets({ glow: 0.9 });
  groundFloor(shape, lit);
  let below = [];
  for (let n = 1; n < TOP; n += 1) {
    const { terraces, shades } = TERRACES[n] ? { terraces: TERRACES[n], shades: SHADES[n] } : guess(n);
    const h = level(n);
    storey(shape, lit, n, terraces);
    terraces.forEach((plan, i) => terrace(shape, plan, h, n * 20 + i));
    shades.forEach((plan) => shade(shape, plan, h - 0.15, h - 0.05));
    // Un escalier de duplex tous les deux niveaux, côté Lez, là où deux terrasses s'y prêtent.
    if (n > 2 && n % 2) terraces.some((upper) => upper[1][0] < -9 && below.some((lower) => lower[1][0] < -9 && stairs(shape, upper, lower, h, h - level(n - 1))));
    below = terraces;
  }
  SHADES[TOP].forEach((plan) => shade(shape, plan, level(TOP) - 0.1, level(TOP)));
  roof(shape, lit);
  const group = new THREE.Group();
  group.add(bounce(shape.mesh(), shape.unders), lit.mesh());
  return group;
}
