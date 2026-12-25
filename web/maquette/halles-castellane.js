// Halles Castellane : marché couvert entre pavillons d'angle en pierre, claustras métalliques et toit à quatre pans.
// Contour BD TOPO, hauteurs LiDAR HD de l'IGN, façades d'après photos de rue. u le long de la halle, v en travers, h altitude.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#e3d7bc';
const STONE_DARK = '#c9bb9d';
const METAL = '#6d625a';
const SLAT = '#8a7a6b';
const GLASS = '#4a4f55';
const DARK = '#3a3837';
const ROOF = '#b9bbbc';
const EDGE = '#55524f';

const FOOT = 43.8;
const STREET = 45.6;
const TOP = 54.4; // haut des murs
const EAVES = 55.4;
const RIDGE = 61.3;
const U = 27.6; // demi-longueur
const V = 11.5; // demi-largeur
const PAVILION = 5.2;

const at = ([u, v], h) => [u, h, -v];

/** Repère d'un côté : s vers la droite vu de dehors, h altitude, d en saillie. */
function face(a, b) {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const way = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
  const p = (s, h, d = 0) => at([a[0] + way[0] * s + way[1] * d, a[1] + way[1] * s - way[0] * d], h);
  return { long, p };
}

const panel = (shape, f, s0, s1, h0, h1, d, color) =>
  shape.quad(f.p(s0, h0, d), f.p(s1, h0, d), f.p(s1, h1, d), f.p(s0, h1, d), color);

/** Pavillon d'angle : un de ses deux pans, à refends, baie cintrée et corniche. */
function pavilion(shape, f, s0) {
  const [s1, c] = [s0 + PAVILION, s0 + PAVILION / 2];
  panel(shape, f, s0 ? s0 : -0.35, s0 ? s1 + 0.35 : s1, FOOT, TOP, 0.35, STONE);
  for (let h = STREET + 0.5; h < TOP - 1; h += 0.62) panel(shape, f, s0, s1, h, h + 0.07, 0.37, STONE_DARK);
  panel(shape, f, c - 1.25, c + 1.25, STREET, STREET + 3.6, 0.4, STONE_DARK);
  panel(shape, f, c - 0.95, c + 0.95, STREET, STREET + 3.3, 0.42, DARK);
  for (let k = 0; k < 6; k += 1) {
    const p = (r, i) => f.p(c - r * Math.cos((i * Math.PI) / 6), STREET + 3.3 + r * Math.sin((i * Math.PI) / 6), 0.43);
    shape.quad(f.p(c, STREET + 3.3, 0.43), p(0.95, k + 1), p(0.95, k), f.p(c, STREET + 3.3, 0.43), DARK);
    shape.quad(p(0.95, k), p(1.35, k), p(1.35, k + 1), p(0.95, k + 1), STONE);
  }
  panel(shape, f, c - 0.8, c + 0.8, STREET + 5.3, STREET + 7, 0.4, STONE_DARK);
  panel(shape, f, c - 0.6, c + 0.6, STREET + 5.5, STREET + 6.8, 0.43, GLASS);
  shape.beam(f.p(s0, STREET + 4.9, 0.4), f.p(s1, STREET + 4.9, 0.4), 0.3, 0.25, STONE);
  shape.beam(f.p(s0 - 0.2, TOP, 0.35), f.p(s1 + 0.2, TOP, 0.35), 0.8, 0.5, STONE);
}

/** Entre les pavillons : socle, vitrage en retrait, poteaux, traverses et lames verticales ; porte au milieu. */
function screen(shape, f, s0, s1) {
  const bays = Math.round((s1 - s0) / 4.2);
  const step = (s1 - s0) / bays;
  panel(shape, f, s0, s1, FOOT, TOP, -0.6, GLASS);
  for (let i = 0; i < bays; i += 1) {
    const [a, b] = [s0 + i * step, s0 + (i + 1) * step];
    const door = i === Math.floor(bays / 2);
    if (door) {
      panel(shape, f, a + 0.3, b - 0.3, STREET, STREET + 3.4, -0.55, DARK);
      shape.beam(f.p(a, STREET + 3.6, 0.5), f.p(b, STREET + 3.6, 0.5), 1.4, 0.25, EDGE);
    } else {
      panel(shape, f, a, b, FOOT, STREET + 0.9, 0.05, STONE_DARK);
    }
    for (let s = a + 0.3; s < b - 0.15; s += 0.36) panel(shape, f, s, s + 0.14, door ? STREET + 4 : STREET + 0.9, TOP - 0.5, 0, SLAT);
  }
  for (let i = 0; i <= bays; i += 1) shape.beam(f.p(s0 + i * step, FOOT, 0.08), f.p(s0 + i * step, TOP, 0.08), 0.25, 0.25, METAL);
  for (const h of [STREET + 4.2, TOP - 0.45]) shape.beam(f.p(s0, h, 0.05), f.p(s1, h, 0.05), 0.16, 0.22, METAL);
}

/** Débord de toit, toit à quatre pans et lanterneau de faîtage. */
function roof(shape) {
  const corners = (du, dv, h) => [[-du, -dv], [du, -dv], [du, dv], [-du, dv]].map((p) => at(p, h));
  const [low, high] = [corners(U + 0.9, V + 0.9, TOP + 0.2), corners(U + 0.9, V + 0.9, EAVES - 0.3)];
  const under = corners(U - 0.8, V - 0.8, TOP);
  const hip = corners(U - 0.3, V - 0.3, EAVES);
  const ridge = [at([-U + V, 0], RIDGE), at([U - V, 0], RIDGE)];
  for (let i = 0; i < 4; i += 1) {
    const j = (i + 1) % 4;
    shape.quad(under[i], under[j], low[j], low[i], METAL); // sous-face
    shape.quad(low[i], low[j], high[j], high[i], EDGE);
    shape.quad(high[i], high[j], hip[j], hip[i], METAL);
  }
  shape.quad(hip[0], hip[1], ridge[1], ridge[0], ROOF, ['seats', 1.2]);
  shape.quad(hip[2], hip[3], ridge[0], ridge[1], ROOF, ['seats', 1.2]);
  shape.quad(hip[1], hip[2], ridge[1], ridge[1], ROOF);
  shape.quad(hip[3], hip[0], ridge[0], ridge[0], ROOF);
  shape.beam(ridge[0], ridge[1], 0.5, 0.35, EDGE);
  for (const [i, k] of [[0, 0], [1, 1], [2, 1], [3, 0]]) shape.beam(hip[i], ridge[k], 0.3, 0.25, EDGE);
}

export function build() {
  const shape = new Facets({ stone: true, glow: 0.3 });
  const plan = [[-U, -V], [U, -V], [U, V], [-U, V]];
  plan.forEach((a, i) => {
    const f = face(a, plan[(i + 1) % 4]);
    pavilion(shape, f, 0);
    pavilion(shape, f, f.long - PAVILION);
    screen(shape, f, PAVILION, f.long - PAVILION);
    // Joues des pavillons sur la claustra.
    shape.quad(f.p(PAVILION, FOOT, 0.35), f.p(PAVILION, FOOT, -0.6), f.p(PAVILION, TOP, -0.6), f.p(PAVILION, TOP, 0.35), STONE_DARK);
    const s = f.long - PAVILION;
    shape.quad(f.p(s, FOOT, -0.6), f.p(s, FOOT, 0.35), f.p(s, TOP, 0.35), f.p(s, TOP, -0.6), STONE_DARK);
  });
  roof(shape);
  const group = new THREE.Group();
  group.add(shape.mesh());
  return group;
}
