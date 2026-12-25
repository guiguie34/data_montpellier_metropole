// Arc de triomphe de Montpellier (porte du Peyrou). Emprise, corniches et toit mesurés sur le LiDAR HD de l'IGN,
// dessin des façades relevé sur photos. Repère : u le long de la façade, vers le nord ; h altitude ; en mètres.
// Façade ouest : promenade du Peyrou ; façade est : rue Foch.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets, panel } from './monuments.js';

const PALE = '#ebe1ca';
const PLINTH = '#e2d5b6';
const OCHRE = '#f0d09a';
const GOLDEN = '#f1deb6';
const CARVED = ['#d0a86c', '#f8e4b8'];
const SOOT = '#a99b80';
const MARBLE = '#f3f3f4';
const WHITE = '#f1f1ee';
const BLUE = '#4a80cc';
const GOLD = '#e0a040';
const DARK = '#3a3631';
const TEXT = ['LUDOVICO MAGNO LXXII ANNOS REGNANTE', 'DISSOCIATIS REPRESSIS CONCILIATIS GENTIBUS', 'QUATUOR DECENNALI BELLO CONJURATIS', 'PAX TERRA MARIQUE PARTA 1715'];

// Altitudes.
const FOOT = 48; // sous le terrain, qui est à 51,35
const BASE = 52.9;
const COURSES = 53.47; // premier refend
const IMPOST = [57.8, 58.3];
const ENTABLATURE = 62.5;
const FRIEZE = [63.1, 63.98];
const CORNICE = 64.62;
const TOP = 68.9;
const WELL = 67.85; // creux du toit

// Demi-longueur et demi-épaisseur du mur, au fond des refends ; saillie des bossages.
const LONG = 9.03;
const DEEP = 2.58;
const BOSS = 0.08;
const JOINT = 0.03;

const OPENING = 2.4;
const EXTRADOS = 2.87;
const NICHE = { x: 5.91, r: 1.55, back: -0.28 };
const COURSE = (ENTABLATURE - IMPOST[1]) / 8;
const TROPHY = { low: 4 * COURSE, high: 7 * COURSE, notch: 0.48 };
const FAN = 8.7; // degrés entre deux joints rayonnants du grand arc
const SMALL_FAN = 16.4; // même chose autour des médaillons
const BEAT = 1.49; // pas des triglyphes

const { cos, sin, tan, sqrt, hypot, sign, abs, min, max, PI } = Math;
const rad = THREE.MathUtils.degToRad;
const range = (n) => Array.from({ length: n }, (_, i) => i);

// Chaque face a son repère : s vers la droite du passant, h altitude, d saillie sur le mur.
const west = (s, h, d) => [-s, h, -DEEP - d];
const east = (s, h, d) => [s, h, DEEP + d];
const north = (s, h, d) => [LONG + d, h, -s];
const south = (s, h, d) => [-LONG - d, h, s];

const minus = (a, b) => a.map((x, i) => x - b[i]);
const middle = (points) => [0, 1, 2].map((i) => points.reduce((sum, p) => sum + p[i], 0) / points.length);

/** Quadrilatère tourné vers `out` : les ombres portées se calculent du côté visible. */
function facing(shape, [a, b, c, d], out, color) {
  const [p, q] = [minus(c, a), minus(d, b)];
  const normal = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const turned = normal[0] * out[0] + normal[1] * out[1] + normal[2] * out[2] < 0;
  shape.quad(...(turned ? [a, d, c, b] : [a, b, c, d]), color);
}

/** Boîte adossée à une face. */
function box(shape, face, [s0, s1], [h0, h1], [d0, d1], color) {
  const p = face;
  const heart = p((s0 + s1) / 2, (h0 + h1) / 2, (d0 + d1) / 2);
  const side = (...points) => facing(shape, points, minus(middle(points), heart), color);
  side(p(s0, h0, d1), p(s1, h0, d1), p(s1, h1, d1), p(s0, h1, d1));
  side(p(s0, h1, d0), p(s1, h1, d0), p(s1, h1, d1), p(s0, h1, d1));
  side(p(s0, h0, d0), p(s1, h0, d0), p(s1, h0, d1), p(s0, h0, d1));
  for (const s of [s0, s1]) side(p(s, h0, d0), p(s, h0, d1), p(s, h1, d1), p(s, h1, d0));
}

/** Direction de la saillie, vers le passant. */
const toward = (face) => minus(face(0, 0, 1), face(0, 0, 0));

/** Surface plane de contour quelconque. */
function fill(shape, face, outline, d, color, holes = []) {
  const flat = (ring) => ring.map(([s, h]) => new THREE.Vector2(s, h));
  const all = [outline, ...holes].flat();
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat(outline), holes.map(flat))) {
    const [p, q, r] = [a, b, c].map((i) => face(...all[i], d));
    const [e, f] = [minus(q, p), minus(r, p)];
    const [out, normal] = [toward(face), [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]];
    const turned = out[0] * normal[0] + out[1] * normal[1] + out[2] * normal[2] < 0;
    shape.quad(p, ...(turned ? [r, q, q] : [q, r, r]), color);
  }
}

const turning = (outline) =>
  sign(outline.reduce((sum, [x, y], i) => sum + x * outline[(i + 1) % outline.length][1] - outline[(i + 1) % outline.length][0] * y, 0));

/** Tranche d'un contour, entre deux saillies ; vue du dehors, ou du dedans si le contour est creusé. */
function rim(shape, face, outline, d0, d1, color, hollow = false) {
  const way = turning(outline) * (hollow ? -1 : 1);
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const out = minus(face(way * (b[1] - a[1]), way * (a[0] - b[0]), 0), face(0, 0, 0));
    facing(shape, [face(...a, d0), face(...b, d0), face(...b, d1), face(...a, d1)], out, color);
  });
}

/** Plaque de contour quelconque. */
function plate(shape, face, outline, d0, d1, color) {
  fill(shape, face, outline, d1, color);
  rim(shape, face, outline, d0, d1, color);
}

const arc = (x, y, r, from, to, steps) =>
  range(steps + 1).map((i) => {
    const angle = rad(from + ((to - from) * i) / steps);
    return [x + r * cos(angle), y + r * sin(angle)];
  });

/** Contour rentré de `by(a, b)` mètres le long de chaque côté. */
function inset(outline, by) {
  const n = outline.length;
  const way = turning(outline);
  const sides = outline.map((a, i) => {
    const b = outline[(i + 1) % n];
    const long = hypot(b[0] - a[0], b[1] - a[1]) * way;
    return { nx: (a[1] - b[1]) / long, ny: (b[0] - a[0]) / long, by: by(a, b) };
  });
  return outline.map(([x, y], i) => {
    const [p, q] = [sides[(i + n - 1) % n], sides[i]];
    const cross = p.nx * q.ny - p.ny * q.nx;
    if (abs(cross) < 0.02) return [x + q.nx * q.by, y + q.ny * q.by];
    return [x + (p.by * q.ny - q.by * p.ny) / cross, y + (q.by * p.nx - p.by * q.nx) / cross];
  });
}

/** Bossage chanfreiné. Aux angles du monument (`edge`), il rejoint celui de la face voisine. */
function boss(shape, face, outline, edge, shade) {
  const corner = (a, b) => abs(abs(a[0]) - edge) < 1e-6 && abs(abs(b[0]) - edge) < 1e-6;
  const low = inset(outline, (a, b) => (corner(a, b) ? 0 : JOINT));
  const high = inset(outline, (a, b) => (corner(a, b) ? -BOSS : JOINT + 0.055));
  const color = new THREE.Color(PALE).multiplyScalar(0.94 + 0.06 * shade);
  low.forEach((a, i) => {
    const j = (i + 1) % low.length;
    facing(shape, [face(...a, 0), face(...low[j], 0), face(...high[j], BOSS), face(...high[i], BOSS)], toward(face), color);
  });
  fill(shape, face, high, BOSS, color);
}

const rect = (s0, s1, h0, h1) => [[s0, h0], [s1, h0], [s1, h1], [s0, h1]];
const speckle = (i) => abs(sin(i * 12.9898) * 43758.5453) % 1;

/** Bossages d'une moitié de façade (`side` = 1 à droite, -1 à gauche). */
function halfCourses(shape, face, side) {
  const spring = IMPOST[1];
  let count = side + 7;
  const lay = (outline) => boss(shape, face, outline.map(([x, h]) => [side * x, h]), LONG, speckle((count += 1)));
  const step = (IMPOST[0] - COURSES) / 8;
  for (const i of range(8)) {
    for (const [a, b] of [[EXTRADOS, NICHE.x - NICHE.r], [NICHE.x + NICHE.r, LONG]]) lay(rect(a, b, COURSES + i * step, COURSES + (i + 1) * step));
  }

  // Au-dessus de l'imposte, chaque assise se plie pour finir en claveau sur les deux arcs.
  const bend = (x, fan, i, way) => (i ? [[x + (way * i * COURSE) / tan(rad(fan * i)), spring + i * COURSE]] : []);
  const big = (i) => arc(0, spring, EXTRADOS, FAN * (i + 1), FAN * i, 3);
  const small = (i, way) => arc(NICHE.x, spring, NICHE.r, way < 0 ? 180 - SMALL_FAN * i : SMALL_FAN * i, way < 0 ? 180 - SMALL_FAN * (i + 1) : SMALL_FAN * (i + 1), 3);
  for (const i of range(8)) {
    const [h0, h1] = [spring + i * COURSE, spring + (i + 1) * COURSE];
    const reach = i === 7 ? TROPHY.notch : NICHE.r;
    const jamb = (way) => (i < 4
      ? [...bend(NICHE.x, SMALL_FAN, i, way), ...small(i, way), ...bend(NICHE.x, SMALL_FAN, i + 1, way)]
      : [[NICHE.x + way * reach, h0], [NICHE.x + way * reach, h1]]);
    lay([...bend(0, FAN, i, 1), ...jamb(-1), ...bend(0, FAN, i + 1, 1), ...big(i)]);
    lay([[LONG, h0], ...jamb(1), [LONG, h1]]);
  }
  for (const way of [-1, 1]) {
    const key = [NICHE.x + (way * 4 * COURSE) / tan(rad(82)), spring + 4 * COURSE];
    const turn = (angle) => (way < 0 ? 180 - angle : angle);
    lay([...bend(NICHE.x, SMALL_FAN, 4, way), key, ...arc(NICHE.x, spring, NICHE.r, turn(82), turn(4 * SMALL_FAN), 2)]);
  }
  for (const [a, b] of [[8 * FAN, 78.2], [78.2, 90]]) {
    const top = (angle) => [(8 * COURSE) / tan(rad(angle)), ENTABLATURE];
    lay([top(a), top(b), ...arc(0, spring, EXTRADOS, b, a, 2)]);
  }
}

/** Bas-relief : une surface bosselée par des boudins [x0, y0, x1, y1, rayon], en unités de `scale`. */
function relief(shape, face, cells, [x, h], scale, forms, d, depth) {
  const lift = (px, py) => forms.reduce((best, [x0, y0, x1, y1, r]) => {
    const [dx, dy] = [x1 - x0, y1 - y0];
    const t = min(1, max(0, ((px - x0) * dx + (py - y0) * dy) / (dx * dx + dy * dy || 1)));
    const off = hypot(px - x0 - t * dx, py - y0 - t * dy) / r;
    return off < 1 ? max(best, (1 - off * off) * (0.5 + 3 * r)) : best;
  }, 0);
  const [dim, light] = CARVED.map((c) => new THREE.Color(c));
  for (const cell of cells) {
    const lifts = cell.map(([px, py]) => lift(px, py));
    const corners = cell.map(([px, py], i) => face(x + px * scale, h + py * scale, d + depth * lifts[i]));
    facing(shape, corners, toward(face), dim.clone().lerp(light, min(1, 0.35 + lifts.reduce((a, b) => a + b) / 4)));
  }
}

const grid = (x0, x1, y0, y1, nx, ny) => range(nx * ny).map((k) => {
  const [i, j] = [k % nx, Math.floor(k / nx)];
  const at = (a, b) => [x0 + ((x1 - x0) * a) / nx, y0 + ((y1 - y0) * b) / ny];
  return [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
});
const disc = (rings, turns) => range(rings * turns).map((k) => {
  const at = (ring, turn) => [(ring / rings) * cos((2 * PI * turn) / turns), (ring / rings) * sin((2 * PI * turn) / turns)];
  const [r, t] = [Math.floor(k / turns), k % turns];
  return [at(r, t), at(r + 1, t), at(r + 1, t + 1), at(r, t + 1)];
});

// Médaillons, simplifiés d'après photos : à l'ouest les victoires du roi, à l'est le canal des Deux-Mers et la religion.
const VICTOR = [[-0.12, 0.58, -0.12, 0.6, 0.1], [-0.12, 0.38, -0.1, 0.1, 0.16], [-0.17, 0.05, -0.36, -0.62, 0.09], [-0.03, 0.05, 0.02, -0.62, 0.09],
  [-0.24, 0.36, -0.62, 0.02, 0.06], [0.02, 0.38, 0.14, 0.12, 0.06], [0.12, 0.1, 0.2, -0.42, 0.09], [0.36, 0.56, 0.36, 0.58, 0.09],
  [0.36, 0.4, 0.46, -0.02, 0.14], [0.3, 0.44, -0.04, 0.72, 0.05], [0.5, 0.42, 0.76, 0.2, 0.12], [0.18, -0.62, 0.64, -0.5, 0.12],
  [0.36, -0.42, 0.38, -0.42, 0.11], [0.5, -0.2, 0.72, -0.15, 0.1], [-0.62, -0.34, -0.55, -0.55, 0.14]];
const SEATED = [[0.1, 0.64, 0.1, 0.66, 0.1], [0.1, 0.45, 0.14, 0.12, 0.17], [0.15, 0.02, -0.14, -0.08, 0.15], [0.12, -0.05, 0.42, -0.58, 0.17],
  [-0.1, -0.1, 0.05, -0.52, 0.13], [0, 0.36, -0.38, 0.12, 0.06], [-0.5, 0.34, -0.5, 0.36, 0.1], [-0.5, 0.15, -0.56, -0.25, 0.14],
  [-0.52, -0.32, -0.12, -0.5, 0.1], [0.08, -0.72, 0.14, -0.7, 0.16], [0.5, 0.32, 0.52, 0.3, 0.2], [-0.72, -0.5, -0.5, -0.62, 0.1]];
const SEAS = [[-0.3, 0.52, -0.3, 0.54, 0.1], [-0.3, 0.36, -0.28, 0.02, 0.15], [-0.3, -0.02, -0.5, -0.5, 0.12], [-0.22, -0.02, -0.12, -0.55, 0.12],
  [0.28, 0.42, 0.28, 0.44, 0.1], [0.28, 0.26, 0.34, -0.1, 0.15], [0.3, -0.16, 0.08, -0.5, 0.11], [0.38, -0.16, 0.58, -0.48, 0.11],
  [-0.18, 0.3, 0.18, 0.18, 0.06], [0.42, 0.24, 0.68, 0.38, 0.06], [-0.45, 0.3, -0.7, 0.05, 0.06], [-0.6, -0.62, 0.6, -0.64, 0.1], [0, 0.7, 0.3, 0.72, 0.08]];
const FAITH = [[0.12, 0.62, 0.12, 0.64, 0.1], [0.1, 0.45, -0.05, 0.1, 0.16], [-0.05, 0.05, -0.1, -0.42, 0.16], [0.08, 0.05, 0.32, -0.36, 0.12],
  [0.2, 0.44, 0.58, 0.55, 0.06], [0.02, 0.4, -0.42, 0.42, 0.06], [-0.42, 0.2, -0.42, 0.72, 0.05], [-0.56, 0.52, -0.28, 0.52, 0.05],
  [-0.55, -0.4, 0.05, -0.62, 0.14], [0.05, -0.6, 0.56, -0.38, 0.12], [-0.68, -0.2, -0.6, -0.3, 0.1], [0.5, 0.1, 0.66, -0.1, 0.13]];
// Trophée : deux cuirasses, drapeaux et armes autour d'un mât que coiffe un casque ; origine au pied, en mètres.
const ARMS = [[-0.62, 0.35, -0.5, 1, 0.3], [0.5, 0.35, 0.55, 0.98, 0.3], [-0.72, 0.12, -0.4, 0.1, 0.18], [0.35, 0.1, 0.75, 0.12, 0.18],
  [0, 0, 0.02, 1.5, 0.11], [-0.95, 0.7, -1.38, 0.15, 0.12], [0.9, 0.75, 1.3, 0.2, 0.13], [-0.85, 1, -1.35, 1.42, 0.15], [-0.6, 1.1, -0.9, 1.45, 0.14],
  [0.85, 1, 1.35, 1.4, 0.15], [0.6, 1.12, 0.88, 1.45, 0.14], [-1.15, 0.85, -1.42, 0.8, 0.13], [1.15, 0.9, 1.4, 0.85, 0.14], [-1.3, 0.12, -0.9, 0.15, 0.11],
  [0.95, 0.12, 1.4, 0.1, 0.11], [0, 1.72, 0, 1.82, 0.23], [-0.2, 1.62, 0.2, 1.62, 0.1], [-0.3, 1.95, 0.25, 2.02, 0.09]];
const LEAVES = [[0, 0.42, 0, 0.56, 0.17], [-0.6, 0.5, -0.2, 0.3, 0.13], [0.6, 0.5, 0.2, 0.3, 0.13], [-0.4, 0.22, 0, 0.1, 0.13], [0.4, 0.22, 0, 0.1, 0.13], [0, 0.3, 0, 0.1, 0.12]];

/** Niche : médaillon, table de marbre, cul-de-lampe ; trophée au-dessus. */
function niche(stone, shape, face, x, forms) {
  const { r, back } = NICHE;
  const spring = IMPOST[1];
  const outline = [[x - r, BASE], [x + r, BASE], ...arc(x, spring, r, 0, 180, 20)];
  fill(stone, face, outline, back, OCHRE);
  rim(shape, face, outline, back, 0, GOLDEN, true);

  const ring = [[1.38, back], [1.36, -0.02], [1.24, 0.02], [1.18, -0.06], [1.12, -0.06], [1.08, -0.16]];
  ring.slice(1).forEach(([r1, d1], i) => {
    const [r0, d0] = ring[i];
    const [a, b] = [r0, r1].map((q) => arc(x, spring, q, 0, 360, 40));
    for (const k of range(40)) facing(shape, [face(...a[k], d0), face(...a[k + 1], d0), face(...b[k + 1], d1), face(...b[k], d1)], toward(face), GOLDEN);
  });
  relief(shape, face, disc(16, 52), [x, spring], 1.08, forms, -0.16, 0.24);

  box(shape, face, [x - 1.27, x + 1.27], [56.95, 57.15], [back, -0.06], GOLDEN);
  box(shape, face, [x - 1.35, x + 1.35], [56.82, 56.96], [back, 0.04], GOLDEN);
  box(shape, face, [x - 1.19, x + 1.19], [55.12, 56.82], [back, -0.12], OCHRE);
  box(shape, face, [x - 1.0, x + 1.0], [55.39, 56.54], [-0.12, -0.08], GOLDEN);
  box(shape, face, [x - 0.94, x + 0.94], [55.45, 56.48], [-0.08, -0.07], MARBLE);
  relief(shape, face, grid(-0.75, 0.75, 0, 0.75, 20, 10), [x, 54.55], 1, LEAVES, back, 0.34);

  // Champ du trophée, avec l'encoche du casque.
  const [low, high] = [spring + TROPHY.low, spring + TROPHY.high];
  const { notch } = TROPHY;
  rim(shape, face, [[x - r, low], [x + r, low], [x + r, high], [x + notch, high], [x + notch, ENTABLATURE], [x - notch, ENTABLATURE], [x - notch, high], [x - r, high]], back, BOSS, OCHRE, true);
  const cells = [...grid(-r, r, 0, high - low, 44, 22), ...grid(-notch, notch, high - low, ENTABLATURE - low, 14, 8)];
  relief(shape, face, cells, [x, low], 1, ARMS, back, 0.4);
  // Console à la clef du petit arc.
  plate(shape, face, [[x - 0.24, spring + 1.5], [x + 0.24, spring + 1.5], [x + 0.32, low + 0.03], [x - 0.32, low + 0.03]], 0, 0.24, GOLDEN);
}

/** Armes de France sur un cartouche blanc couronné, penché vers le passant. */
function arms(shape, plain) {
  const face = (s, h, d) => plain(s, h, d + 0.1 * (h - 61.2));
  const half = [[0, 61.12], [0.17, 61.16], [0.2, 61.24], [0.5, 61.2], [0.62, 61.75], [0.86, 62.35], [0.88, 63.38], [0.55, 63.45], [0.4, 63.4]];
  plate(shape, face, [...half, ...half.slice(1).reverse().map(([s, h]) => [-s, h])], 0, 0.22, WHITE);
  const oval = (a, b, d0, d1, color) => plate(shape, face, arc(0, 0, 1, 0, 345, 23).map(([s, h]) => [s * a, 62.5 + h * b]), d0, d1, color);
  oval(0.5, 0.74, 0.22, 0.28, WHITE);
  oval(0.37, 0.58, 0.28, 0.31, BLUE);
  for (const [s, h] of [[-0.16, 62.72], [0.16, 62.72], [0, 62.28]]) {
    plate(shape, face, [[s, h - 0.17], [s + 0.05, h - 0.04], [s + 0.14, h - 0.02], [s + 0.12, h + 0.08], [s + 0.05, h + 0.04], [s, h + 0.18], [s - 0.05, h + 0.04], [s - 0.12, h + 0.08], [s - 0.14, h - 0.02], [s - 0.05, h - 0.04]], 0.31, 0.34, GOLD);
  }
  box(shape, face, [-0.09, 0.09], [61.3, 61.62], [0.22, 0.27], WHITE);
  box(shape, face, [-0.18, 0.18], [61.41, 61.51], [0.22, 0.27], WHITE);
  // Couronne : bandeau, puis arceaux.
  box(shape, face, [-0.36, 0.36], [63.42, 63.56], [0, 0.42], WHITE);
  for (const i of range(5)) {
    const s = (i - 2) * 0.17;
    shape.beam(face(s, 63.55, 0.36), face(s * 1.15, 63.8, 0.38), 0.1, 0.1, WHITE);
    shape.beam(face(s * 1.15, 63.8, 0.38), face(0, 63.98, 0.24), 0.1, 0.1, WHITE);
  }
  box(shape, face, [-0.07, 0.07], [63.94, 64.08], [0.12, 0.3], WHITE);
}

/** Petits motifs des métopes : écu, chiffre du roi, soleil, casque. */
function metope(shape, face, s, kind) {
  const h = (FRIEZE[0] + FRIEZE[1]) / 2;
  const d = BOSS;
  if (kind === 'sun') {
    const rays = range(24).map((i) => {
      const [angle, r] = [(i * PI) / 12, i % 2 ? 0.24 : 0.37];
      return [s + r * cos(angle), h + r * sin(angle)];
    });
    plate(shape, face, rays, d, d + 0.05, GOLDEN);
    plate(shape, face, arc(s, h, 0.17, 0, 330, 11), d + 0.05, d + 0.11, GOLDEN);
  } else if (kind === 'cipher') {
    for (const way of [-1, 1]) {
      const path = [[0.34, -0.2], [0.24, -0.32], [0.1, -0.22], [-0.2, 0.2], [-0.28, 0.32], [-0.1, 0.3]].map(([x, y]) => face(s + way * x, h + y, d + 0.03));
      path.slice(1).forEach((p, i) => shape.beam(path[i], p, 0.07, 0.07, GOLDEN));
    }
  } else if (kind === 'helmet') {
    plate(shape, face, [[s - 0.3, h - 0.32], [s + 0.2, h - 0.32], [s + 0.26, h - 0.05], ...arc(s, h, 0.26, 10, 180, 7)], d, d + 0.09, GOLDEN);
    shape.beam(face(s - 0.33, h - 0.05, d + 0.04), face(s + 0.12, h + 0.33, d + 0.04), 0.1, 0.1, GOLDEN);
  } else {
    plate(shape, face, [[s, h - 0.34], [s + 0.27, h - 0.1], [s + 0.24, h + 0.3], [s, h + 0.24], [s - 0.24, h + 0.3], [s - 0.27, h - 0.1]], d, d + 0.08, GOLDEN);
    shape.beam(face(s - 0.34, h - 0.32, d + 0.02), face(s + 0.34, h + 0.32, d + 0.02), 0.05, 0.05, GOLDEN);
  }
}

/** Frise dorique d'une face : `pairs` triglyphes de chaque côté de l'axe. */
function frieze(shape, face, pairs) {
  const kinds = ['shield', 'cipher', 'shield', 'sun', 'helmet'];
  for (const side of [-1, 1]) {
    for (const i of range(pairs)) {
      const s = side * (i + 0.5) * BEAT;
      for (const k of [-1, 0, 1]) box(shape, face, [s + k * 0.215 - 0.075, s + k * 0.215 + 0.075], FRIEZE, [BOSS, BOSS + 0.07], GOLDEN);
      box(shape, face, [s - 0.3, s + 0.3], [FRIEZE[0] - 0.19, FRIEZE[0] - 0.1], [BOSS, BOSS + 0.08], GOLDEN);
      box(shape, face, [s - 0.31, s + 0.31], [64.12, 64.32], [BOSS, BOSS + 0.74], GOLDEN);
      if (i + 1 < pairs) metope(shape, face, side * (i + 1) * BEAT, kinds[i]);
    }
  }
}

/** Tranche horizontale du monument, débordant de `out` mètres en bas et de `over` en haut ; sans dessus ni dessous si `lid` est nul. */
function slab(shape, [long, deep], [h0, h1], out, color, over = out, lid = color) {
  const ring = (e, h) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [a * (long + e), h, b * (deep + e)]);
  const [low, high] = [ring(out, h0), ring(over, h1)];
  for (const i of range(4)) {
    const side = [low[i], low[(i + 1) % 4], high[(i + 1) % 4], high[i]];
    facing(shape, side, minus(middle(side), [0, middle(side)[1], 0]), color);
  }
  if (!lid) return;
  facing(shape, low, [0, -1, 0], color);
  facing(shape, high, [0, 1, 0], lid);
}

function entablature(stone, shape) {
  const size = [LONG + BOSS, DEEP + BOSS];
  slab(shape, size, [ENTABLATURE, 62.76], 0, GOLDEN);
  slab(shape, size, [62.76, 63.0], 0.03, GOLDEN);
  slab(shape, size, [63.0, FRIEZE[0]], 0.08, GOLDEN);
  slab(shape, size, FRIEZE, 0, GOLDEN);
  slab(shape, size, [FRIEZE[1], 64.12], 0.08, GOLDEN, 0.18);
  slab(shape, size, [64.12, 64.32], 0.2, GOLDEN);
  slab(shape, size, [64.32, 64.47], 0.82, GOLDEN);
  slab(shape, size, [64.47, CORNICE], 0.84, GOLDEN, 0.95, SOOT);
  for (const face of [west, east]) frieze(shape, face, 6);
  for (const face of [north, south]) frieze(shape, face, 2);

  // Attique : socle noirci, dé, table de l'inscription entre deux piédroits, corniche.
  const attic = [8.7, 2.2];
  slab(stone, attic, [CORNICE, 65.15], 0.16, SOOT);
  slab(stone, attic, [65.15, 65.6], 0.13, GOLDEN, 0.08);
  slab(stone, attic, [65.6, 68.35], 0, GOLDEN, 0, null);
  for (const plain of [west, east]) {
    const face = (s, h, d) => plain(s, h, d + attic[1] - DEEP);
    for (const side of [-1, 1]) box(shape, face, [side * 7.5, side * 8.72], [65.6, 68.35], [0, 0.07], GOLDEN);
    for (const h of [65.72, 68.02]) box(shape, face, [-7.38, 7.38], [h, h + 0.1], [0, 0.06], GOLDEN);
    for (const s of [-7.33, 7.33]) box(shape, face, [s - 0.05, s + 0.05], [65.72, 68.12], [0, 0.06], GOLDEN);
  }
  slab(shape, attic, [68.35, 68.55], 0, GOLDEN, 0.2, null);
  roof(shape, attic);
}

/** Corniche de l'attique et creux du toit, relevés sur le LiDAR. */
function roof(shape, [long, deep]) {
  const [u, v] = [long + 0.36, deep + 0.36];
  const [u0, u1, v0, v1] = [-7.9, 8, -1.15, 1.35];
  const p = (a, h, b) => [a, h, -b];
  const ring = (h) => [p(-u, h, -v), p(u, h, -v), p(u, h, v), p(-u, h, v)];
  const well = (h) => [p(u0, h, v0), p(u1, h, v0), p(u1, h, v1), p(u0, h, v1)];
  const [low, high, rimTop, floor] = [ring(68.55), ring(TOP - 0.05), well(TOP), well(WELL)];
  const eave = well(68.55);
  facing(shape, floor, [0, 1, 0], GOLDEN);
  for (const i of range(4)) {
    const j = (i + 1) % 4;
    const [edge, wall] = [[low[i], low[j], high[j], high[i]], [rimTop[i], rimTop[j], floor[j], floor[i]]];
    facing(shape, edge, minus(middle(edge), middle(low)), GOLDEN);
    facing(shape, [low[i], low[j], eave[j], eave[i]], [0, -1, 0], GOLDEN);
    facing(shape, [high[i], high[j], rimTop[j], rimTop[i]], [0, 1, 0], SOOT);
    facing(shape, wall, minus(middle(floor), middle(wall)), PLINTH);
  }
  // Tambour rond de la sortie d'escalier, à fleur du toit.
  const drum = (h) => arc(6.45, 0.1, 1.2, 0, 345, 23).map(([a, b]) => p(a, h, b));
  const [foot, lid] = [drum(WELL), drum(TOP + 0.08)];
  const hub = p(6.45, TOP + 0.12, 0.1);
  for (const i of range(24)) {
    const j = (i + 1) % 24;
    const side = [foot[i], foot[j], lid[j], lid[i]];
    facing(shape, side, minus(middle(side), p(6.45, middle(side)[1], 0.1)), PALE);
    facing(shape, [lid[i], lid[j], hub, hub], [0, 1, 0], PALE);
  }
}

/** Murs des deux façades et des deux bouts, au fond des refends. */
function walls(stone, shape) {
  const spring = IMPOST[1];
  const vault = arc(0, spring, OPENING, 180, 0, 32);
  const { x, r } = NICHE;
  const { notch } = TROPHY;
  const [low, high] = [spring + TROPHY.low, spring + TROPHY.high];
  const hole = (c) => [[c - r, BASE + 0.001], [c + r, BASE + 0.001], ...arc(c, spring, r, 0, 180, 20)];
  const field = (c) => [[c - r, low], [c + r, low], [c + r, high], [c + notch, high], [c + notch, ENTABLATURE - 0.001], [c - notch, ENTABLATURE - 0.001], [c - notch, high], [c - r, high]];
  const outline = [[-LONG, BASE], [-OPENING, BASE], ...vault, [OPENING, BASE], [LONG, BASE], [LONG, ENTABLATURE], [-LONG, ENTABLATURE]];
  for (const [face, medals] of [[west, [VICTOR, SEATED]], [east, [SEAS, FAITH]]]) {
    fill(shape, face, outline, 0, PALE, [-x, x].flatMap((c) => [hole(c), field(c)]));
    // Archivolte : un filet en saillie au bord des claveaux.
    const [a, b] = [2.7, EXTRADOS].map((q) => arc(0, spring, q, 0, 180, 32));
    plate(shape, face, [...a, ...b.reverse()], 0, 0.05, PALE);
    for (const side of [-1, 1]) {
      const span = (from, to) => [side * from, side * to];
      halfCourses(shape, face, side);
      niche(stone, shape, face, side * x, medals[(side + 1) / 2]);
      box(stone, face, span(OPENING, LONG + 0.32), [FOOT, BASE], [-0.1, 0.32], PLINTH);
      for (const [from, to, end] of [[EXTRADOS, x - r, 0], [x + r, LONG, 1]]) {
        box(stone, face, span(from, to + end * BOSS), [BASE, COURSES - JOINT], [0, BOSS], PALE);
        box(shape, face, span(end ? from : OPENING - 0.13, to + end * 0.12), [IMPOST[0], IMPOST[0] + 0.18], [0, 0.12], PALE);
        box(shape, face, span(end ? from : OPENING - 0.2, to + end * 0.2), [IMPOST[0] + 0.18, spring], [0, 0.2], PALE);
      }
    }
    arms(shape, face);
  }
  const quoin = 1.1;
  for (const face of [north, south]) {
    fill(stone, face, rect(-DEEP, DEEP, BASE, ENTABLATURE), 0, PALE);
    box(stone, face, [-DEEP - 0.32, DEEP + 0.32], [FOOT, BASE], [-0.1, 0.32], PLINTH);
    box(stone, face, [-DEEP - BOSS, DEEP + BOSS], [BASE, COURSES - JOINT], [0, BOSS], PALE);
    box(shape, face, [-DEEP - 0.12, DEEP + 0.12], [IMPOST[0], IMPOST[0] + 0.18], [0, 0.12], PALE);
    box(shape, face, [-DEEP - 0.2, DEEP + 0.2], [IMPOST[0] + 0.18, spring], [0, 0.2], PALE);
    for (const side of [-1, 1]) {
      for (const [from, step] of [[COURSES, (IMPOST[0] - COURSES) / 8], [spring, COURSE]]) {
        for (const i of range(8)) boss(shape, face, rect(side * quoin, side * DEEP, from + i * step, from + (i + 1) * step), DEEP, speckle(i + from));
      }
    }
    for (const h of [56.2, 61.4]) fill(shape, face, rect(-0.13, 0.13, h, h + 0.95), 0.01, DARK);
  }
}

/** Passage : piédroits à table creuse, voûte à caissons. */
function passage(stone, shape) {
  const spring = IMPOST[1];
  const end = DEEP + 0.32;
  for (const side of [-1, 1]) {
    // Ici s court le long du passage.
    const face = (s, h, d) => [side * (OPENING - d), h, s];
    const table = rect(-1.95, 1.95, FOOT, 57.35);
    for (const way of [-1, 1]) {
      fill(stone, face, rect(way * 1.95, way * DEEP, FOOT, spring), 0, PALE);
      fill(stone, face, rect(way * DEEP, way * end, FOOT, BASE), 0, PLINTH);
    }
    fill(stone, face, rect(-1.95, 1.95, 57.35, spring), 0, PALE);
    fill(stone, face, table, -0.14, PLINTH);
    rim(shape, face, table, -0.14, 0, PALE, true);
    box(shape, face, [-DEEP, DEEP], [IMPOST[0], IMPOST[0] + 0.18], [0, 0.13], PALE);
    box(shape, face, [-DEEP, DEEP], [IMPOST[0] + 0.18, spring], [0, 0.2], PALE);
    if (side > 0) fill(shape, face, [[-0.48, FOOT], [0.48, FOOT], [0.48, 53.1], [0.25, 53.22], [-0.25, 53.22], [-0.48, 53.1]], -0.13, DARK);
  }

  const vault = (s, angle, d) => [(OPENING + d) * cos(rad(angle)), spring + (OPENING + d) * sin(rad(angle)), s];
  const patch = (s0, s1, a0, a1, d, color) => {
    const inward = minus([0, spring, 0], vault(0, (a0 + a1) / 2, 0));
    facing(shape, [vault(s0, a0, d), vault(s1, a0, d), vault(s1, a1, d), vault(s0, a1, d)], inward, color);
  };
  const border = 0.72;
  const bay = 180 / 9;
  const lane = (2 * (DEEP - border)) / 3;
  for (const i of range(36)) {
    for (const way of [-1, 1]) patch(way * (DEEP - border), way * DEEP, i * 5, (i + 1) * 5, 0, PALE);
  }
  for (const i of range(9)) {
    for (const j of range(3)) {
      const [s0, a0] = [border - DEEP + j * lane, i * bay];
      const [s1, a1] = [s0 + lane, a0 + bay];
      const [t0, t1, b0, b1] = [s0 + 0.17, s1 - 0.17, a0 + 3.4, a1 - 3.4];
      for (const [p, q] of [[s0, t0], [t1, s1]]) for (const k of range(4)) patch(p, q, a0 + k * 5, a0 + (k + 1) * 5, 0, OCHRE);
      for (const [p, q] of [[a0, b0], [b1, a1]]) patch(t0, t1, p, q, 0, OCHRE);
      patch(t0, t1, b0, b1, 0.12, CARVED[0]);
      const heart = vault((t0 + t1) / 2, (b0 + b1) / 2, 0.06);
      const cheek = (...points) => facing(shape, points, minus(heart, middle(points)), OCHRE);
      for (const t of [t0, t1]) cheek(vault(t, b0, 0), vault(t, b1, 0), vault(t, b1, 0.12), vault(t, b0, 0.12));
      for (const b of [b0, b1]) cheek(vault(t0, b, 0), vault(t1, b, 0), vault(t1, b, 0.12), vault(t0, b, 0.12));
      // Rosace : une pointe à huit pans au fond du caisson.
      const [s, a] = [(s0 + s1) / 2, (a0 + a1) / 2];
      const petal = (k) => vault(s + 0.3 * cos((k * PI) / 4), a + 5 * sin((k * PI) / 4), 0.11);
      for (const k of range(8)) shape.quad(petal(k), petal(k + 1), vault(s, a, 0.01), vault(s, a, 0.01), GOLDEN);
    }
  }
}

/** Drapeau de l'attique, au bord ouest du toit. */
function flag(shape) {
  const [u, z] = [0.2, -1.9];
  shape.beam([u, TOP - 0.3, z], [u, 73.1, z], 0.08, 0.08, WHITE);
  const wave = (i) => [u + i * 0.225, z + 0.16 * sin(i * 0.95) * min(1, i / 3)];
  for (const i of range(9)) {
    const [[a, za], [b, zb]] = [wave(i), wave(i + 1)];
    const drop = (k) => 0.012 * k * k;
    shape.quad([a, 71.6 - drop(i), za], [b, 71.6 - drop(i + 1), zb], [b, 73 - drop(i + 1), zb], [a, 73 - drop(i), za], ['#2b4a9c', '#f4f4f2', '#d8383f'][Math.floor(i / 3)]);
  }
}

/** Inscription, la même sur les deux façades ; seules les lettres sont peintes. */
function inscription(way) {
  const text = panel(TEXT.map((line) => [...line].join('\u200a')), 10.4, 1.68, { ground: 'rgba(0, 0, 0, 0)', ink: '#5d4726' });
  text.material.transparent = true;
  text.scale.x = 1.35;
  text.position.set(0, 66.88, way * 2.215);
  if (way < 0) text.rotation.y = PI;
  return text;
}

export function build() {
  const stone = new Facets({ stone: true, glow: 0.3 });
  const shape = new Facets({ glow: 0.3 });
  walls(stone, shape);
  passage(stone, shape);
  entablature(stone, shape);
  flag(shape);
  const group = new THREE.Group();
  group.add(stone.mesh(), shape.mesh(), inscription(-1), inscription(1));
  return group;
}
