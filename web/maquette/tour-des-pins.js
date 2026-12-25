// Tour des Pins : tour de l'enceinte médiévale, couronnée de mâchicoulis sur arcs, des cyprès à son sommet.
// Emprise (BD TOPO) et hauteur (LiDAR HD de l'IGN) mesurées, façades d'après photos.
// Repère : u le long du boulevard Henri-IV (vers le nord-est), v vers le boulevard, h altitude ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#d9c9a5';
const LIGHT = '#e8dcbd';
const DARK = '#5a5349';
const ROOF = '#b5a88c';
const LEAF = '#6f8f5a';

const FOOT = 28.5;
const SPRING = 50.4; // naissance des arcs
const CROWN = 52.1; // sommet des arcs
const DECK = 53.6;
const TOP = 54.6;
const OUT = 0.5; // saillie de la couronne
const PLAN = [[-6.7, -3.5], [7.4, -3.5], [7.4, 4.4], [-6.7, 4.4]];

const at = (u, v, h) => [u, h, -v];
const wall = (shape, a, b, low, high, color) =>
  shape.quad(at(...a, low), at(...b, low), at(...b, high), at(...a, high), color);

/** Point d'un côté : `k` mètres depuis a, `d` mètres vers l'extérieur. */
function side(a, b) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [x, y] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return { length, point: (k, d = 0) => [a[0] + x * k + y * d, a[1] + y * k - x * d] };
}

/** Rangée d'arcs brisés sur consoles, puis parapet crénelé. */
function crown(shape, a, b) {
  const { length, point } = side(a, b);
  const bays = Math.round((length + 2 * OUT) / 2.1);
  const wide = (length + 2 * OUT) / bays;
  const pier = 0.45;
  for (let i = 0; i <= bays; i += 1) {
    const k = -OUT + i * wide;
    const x = Math.min(length - 0.2, Math.max(0.2, k));
    shape.beam(at(...point(x, 0), SPRING - 1.3), at(...point(x, OUT - 0.1), SPRING - 0.1), 0.4, 0.55, STONE);
    const [l, r] = [Math.max(-OUT, k - pier / 2), Math.min(length + OUT, k + pier / 2)];
    wall(shape, point(l, OUT), point(r, OUT), SPRING - 0.25, DECK, LIGHT);
  }
  for (let i = 0; i < bays; i += 1) {
    const l = -OUT + i * wide + pier / 2;
    const span = wide - pier;
    const curve = [0, 1, 2, 3, 4, 5, 6].map((j) => {
      const t = 1 - Math.abs(j / 3 - 1);
      return [l + (span * j) / 6, SPRING + (CROWN - SPRING) * Math.sin((t * Math.PI) / 2.3) / Math.sin(Math.PI / 2.3)];
    });
    for (let j = 0; j < 6; j += 1) {
      const [p, q] = [curve[j], curve[j + 1]];
      shape.quad(at(...point(p[0], OUT), p[1]), at(...point(q[0], OUT), q[1]), at(...point(q[0], OUT), DECK), at(...point(p[0], OUT), DECK), LIGHT);
      shape.quad(at(...point(p[0]), p[1]), at(...point(q[0]), q[1]), at(...point(q[0], OUT), q[1]), at(...point(p[0], OUT), p[1]), STONE);
    }
  }
  wall(shape, point(-OUT, OUT), point(length + OUT, OUT), DECK, DECK + 0.5, LIGHT);
  for (let k = -OUT; k < length; k += 2.2) {
    const end = Math.min(length + OUT, k + 1.5);
    wall(shape, point(k, OUT), point(end, OUT), DECK + 0.5, TOP, LIGHT);
    wall(shape, point(end, OUT - 0.35), point(k, OUT - 0.35), DECK + 0.5, TOP, STONE);
    shape.quad(at(...point(k, OUT), TOP), at(...point(end, OUT), TOP), at(...point(end, OUT - 0.35), TOP), at(...point(k, OUT - 0.35), TOP), LIGHT);
  }
}

/** Fente ou plaque posée sur un côté. */
function panel(shape, a, b, k, low, wide, tall, color, out = 0.06) {
  const { point } = side(a, b);
  wall(shape, point(k - wide / 2, out), point(k + wide / 2, out), low, low + tall, color);
}

function tower(shape) {
  PLAN.forEach((a, i) => {
    const b = PLAN[(i + 1) % 4];
    wall(shape, a, b, FOOT, DECK, STONE);
    crown(shape, a, b);
  });
  shape.quad(...PLAN.map((p) => at(...p, DECK)), ROOF);
  // Face du boulevard : plaque de Jacques d'Aragon et archères ; côté jardin : deux baies.
  const [west, east] = [[PLAN[2], PLAN[3]], [PLAN[0], PLAN[1]]];
  panel(shape, ...west, 7, 38.3, 3, 1.9, LIGHT);
  panel(shape, ...west, 7, 38.5, 2.5, 1.5, '#f4f2ec', 0.1);
  for (const [k, h] of [[4, 43.5], [10, 43.5], [7, 46.5]]) panel(shape, ...west, k, h, 0.25, 1.3, DARK);
  for (const [k, h] of [[5, 39], [9, 45]]) panel(shape, ...east, k, h, 0.8, 1.3, DARK);
}

/** Cyprès : fuseau à six pans. */
function cypress(shape, u, v, tall, radius) {
  const rings = [[0.5, 0.5], [0.25 * tall, 1], [0.6 * tall, 0.75], [tall, 0.05]];
  const corner = (i, [h, r]) => at(u + Math.cos((i * Math.PI) / 3) * r * radius, v + Math.sin((i * Math.PI) / 3) * r * radius, DECK + h);
  for (let j = 0; j + 1 < rings.length; j += 1) {
    for (let i = 0; i < 6; i += 1) shape.quad(corner(i, rings[j]), corner(i + 1, rings[j]), corner(i + 1, rings[j + 1]), corner(i, rings[j + 1]), LEAF);
  }
  shape.beam(at(u, v, DECK), at(u, v, DECK + 0.8), 0.25, 0.25, DARK);
}

export function build() {
  const shape = new Facets({ stone: true, glow: 0.3 });
  tower(shape);
  const trees = new Facets();
  for (const [u, v, tall, radius] of [[-3.6, 0.8, 6.2, 1], [-0.8, -0.6, 4.6, 0.85], [4.6, 1, 5.2, 0.9], [2.2, 2.2, 3.4, 0.8]]) {
    cypress(trees, u, v, tall, radius);
  }
  const group = new THREE.Group();
  group.add(shape.mesh(), trees.mesh());
  return group;
}
