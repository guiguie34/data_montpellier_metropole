// Citadelle de Montpellier (lycée Joffre) : remparts du XVIIe siècle, bastions du sud et trois casernes.
// Tracé d'après OpenStreetMap (city_wall), altitudes d'après le LiDAR HD de l'IGN, teintes d'après photos.
// Repère local : x vers l'est, y altitude IGN, v vers le nord ; positions notées en Lambert 93 moins (771000, 6279000).
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const X0 = 460;
const Y0 = 560;

const WALL = '#cdbf9f';
const CORDON = '#e3d7b9';
const COPING = '#d8cbab';
const RENDER = '#e4d5b2';
const TRIM = '#f0e6ce';
const TILE = '#c99073';
const SLATE = '#8a929e';
const TERRACE = '#b3aca0';
const GLASS = '#56636f';

/** Le rempart, dehors à droite : [x, y, sommet, sol dehors, sol dedans]. */
const RAMPART = [
  [373, 541, 40, 35, 36], [379, 505, 39.5, 31, 33], [348, 501, 39.5, 31, 32], [335, 401, 40.5, 28, 29],
  [361, 412, 40.5, 28, 30], [376, 419, 40.8, 28, 31], [425, 440, 42, 29, 30], [421, 470, 42, 30, 34],
  [452, 474, 41.5, 30, 33], [481, 478, 39.8, 30, 32], [523, 483, 39.5, 29, 30.5], [544, 486, 39.5, 29, 30],
  [547, 456, 39.5, 28, 30], [633, 442, 39.8, 27, 30], [599, 522, 39.8, 30, 30], [573, 520, 39.8, 30, 30],
];
/** Toit-terrasse du bastion sud-ouest, autour de sa cour ronde. */
const TERRACE_EDGE = [[422, 469], [409, 468], [401, 481], [391, 486], [373, 489], [371, 504], [348, 501], [338, 428], [356, 420], [361, 413], [424, 439]];
const COURT = { x: 377, y: 452, r: 20, low: 32, high: 39.2 };
/** Casernes : angles [SO, SE, NE, NO], pied, égout, faîtage, couverture. */
const BARRACKS = [
  { corners: [[406, 613], [504, 625], [502, 642], [404, 629]], foot: 33.5, eave: 48.8, ridge: 52.6, roof: TILE },
  { corners: [[422, 496], [519, 509], [517, 525], [419, 512]], foot: 29.5, eave: 48.8, ridge: 52.8, roof: TILE },
  { corners: [[387, 508], [402, 510], [388, 610], [373, 608]], foot: 33.5, eave: 49.6, ridge: 54, roof: SLATE },
];

const at = (x, y, h) => [x - X0, h, -(y - Y0)];

/** Décalage d'un sommet du rempart, à l'onglet ; `d` positif vers l'extérieur. */
function offset(i, d) {
  const normal = (j) => {
    const [a, b] = [RAMPART[j], RAMPART[j + 1]];
    if (!a || !b) return null;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[1] - a[1]) / length, -(b[0] - a[0]) / length];
  };
  const [p, n] = [normal(i - 1) || normal(i), normal(i) || normal(i - 1)];
  const k = d / Math.max(0.35, 1 + p[0] * n[0] + p[1] * n[1]);
  return [RAMPART[i][0] + (p[0] + n[0]) * k, RAMPART[i][1] + (p[1] + n[1]) * k];
}

/** Courtines et bastions : escarpe talutée, cordon, parapet, face intérieure. */
function rampart(shape) {
  const profile = (i) => {
    const [, , top, out, inside] = RAMPART[i];
    const foot = out - 1.8;
    const cordon = top - 1.8;
    const point = (d, h) => at(...offset(i, d), h);
    return [
      point((cordon - foot) * 0.18, foot), point(0, cordon), point(0.4, cordon), point(0.4, cordon + 0.4),
      point(0, cordon + 0.4), point(0, top), point(-1.6, top), point(-1.6, inside - 1.5),
    ];
  };
  const colors = [WALL, CORDON, CORDON, CORDON, WALL, COPING, WALL];
  for (let i = 0; i < RAMPART.length - 1; i += 1) {
    const [a, b] = [profile(i), profile(i + 1)];
    colors.forEach((color, k) => shape.quad(a[k], b[k], b[k + 1], a[k + 1], color));
  }
  const [first, last] = [profile(0), profile(RAMPART.length - 1)];
  shape.quad(first[7], first[0], first[5], first[6], WALL);
  shape.quad(last[0], last[7], last[6], last[5], WALL);
}

/** Terrasse du bastion sud-ouest : anneau entre la cour ronde et le bord, puis les murs. */
function terrace(shape) {
  const { x, y, r, low, high } = COURT;
  const reach = (angle) => {
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    let best = Infinity;
    TERRACE_EDGE.forEach((a, i) => {
      const b = TERRACE_EDGE[(i + 1) % TERRACE_EDGE.length];
      const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
      const cross = dx * ey - dy * ex;
      if (!cross) return;
      const t = ((a[0] - x) * ey - (a[1] - y) * ex) / cross;
      const k = ((a[0] - x) * dy - (a[1] - y) * dx) / cross;
      if (t > 0 && k >= 0 && k <= 1) best = Math.min(best, t);
    });
    return Math.max(best, r + 0.5);
  };
  const steps = 48;
  const spot = (i, d, h) => at(x + d * Math.cos((i * 2 * Math.PI) / steps), y + d * Math.sin((i * 2 * Math.PI) / steps), h);
  for (let i = 0; i < steps; i += 1) {
    const [d0, d1] = [reach((i * 2 * Math.PI) / steps), reach(((i + 1) * 2 * Math.PI) / steps)];
    shape.quad(spot(i, r, high), spot(i, d0, high), spot(i + 1, d1, high), spot(i + 1, r, high), TERRACE);
    shape.quad(spot(i, r, low), spot(i, r, high), spot(i + 1, r, high), spot(i + 1, r, low), i % 2 ? GLASS : RENDER);
    shape.quad(spot(i, r, high - 0.6), spot(i, r, high + 0.5), spot(i + 1, r, high + 0.5), spot(i + 1, r, high - 0.6), TRIM);
  }
  // Retombées au bord de la terrasse, côté cour de la citadelle et vers les fossés intérieurs.
  TERRACE_EDGE.forEach((a, i) => {
    const b = TERRACE_EDGE[(i + 1) % TERRACE_EDGE.length];
    shape.quad(at(...a, 30), at(...b, 30), at(...b, high), at(...a, high), RENDER);
  });
}

/** Caserne : trois niveaux de fenêtres, chaînes d'angle, toit à quatre pans et souches. */
function barracks(shape, { corners, foot, eave, ridge, roof }) {
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % 4];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [dx, dy] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
    const p = (s, h, off = 0) => at(a[0] + dx * s + dy * off, a[1] + dy * s - dx * off, h);
    const rect = (s0, s1, h0, h1, color, off = 0) => shape.quad(p(s0, h0, off), p(s1, h0, off), p(s1, h1, off), p(s0, h1, off), color);
    rect(0, length, foot, eave, RENDER);
    for (const s of [0.35, length - 0.35]) rect(s - 0.35, s + 0.35, foot, eave, TRIM, 0.1);
    for (const h of [eave - 8.6, eave - 0.5]) rect(-0.2, length + 0.2, h, h + 0.5, TRIM, 0.2);
    const count = Math.floor((length - 2) / 3.6);
    for (let n = 0; n < count; n += 1) {
      const s = length / 2 + (n - (count - 1) / 2) * 3.6;
      for (const [down, tall] of [[3.5, 2.1], [7.5, 2.4], [12, 2.6]]) {
        rect(s - 0.85, s + 0.85, eave - down - 0.2, eave - down + tall + 0.2, TRIM, 0.08);
        rect(s - 0.62, s + 0.62, eave - down, eave - down + tall, GLASS, 0.12);
      }
    }
  });
  // Le grand sens va de 0 à 1 ou de 1 à 2.
  const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [a, b, c, d] = far(corners[0], corners[1]) < far(corners[1], corners[2]) ? [1, 2, 3, 0].map((i) => corners[i]) : corners;
  const middle = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const [w, e] = [middle(a, d), middle(b, c)];
  const inset = far(a, d) / 2 / far(w, e);
  const along = (t, h) => at(w[0] + (e[0] - w[0]) * t, w[1] + (e[1] - w[1]) * t, h);
  const [r0, r1] = [along(inset, ridge), along(1 - inset, ridge)];
  const [A, B, C, D] = [a, b, c, d].map(([x, y]) => at(x, y, eave));
  shape.quad(A, B, r1, r0, roof);
  shape.quad(C, D, r0, r1, roof);
  shape.quad(B, C, r1, r1, roof);
  shape.quad(D, A, r0, r0, roof);
  for (const t of [0.14, 0.32, 0.5, 0.68, 0.86]) shape.beam(along(t, ridge - 0.8), along(t, ridge + 1.2), 1.4, 0.8, TRIM);
}

export function build() {
  const shape = new Facets({ stone: true, glow: 0.3 });
  rampart(shape);
  terrace(shape);
  for (const block of BARRACKS) barracks(shape, block);
  const group = new THREE.Group();
  group.add(shape.mesh());
  return group;
}
