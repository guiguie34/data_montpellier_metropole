// Tour de la Babotte : tour médiévale à porte traversante, surmontée de l'observatoire du XVIIIe siècle.
// Emprise et hauteurs mesurées sur le LiDAR HD de l'IGN, façades d'après photos.
// Repère : u le long de la façade de la porte (vers l'est), v vers l'intérieur de la ville, h altitude ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#dccda9';
const LIGHT = '#eadfc2';
const DARK = '#4f4a43';
const ROOF = '#b9ad94';

const FOOT = 26;
const GROUND = 27.7;
const DECK = 44.6; // terrasse de la tour médiévale
const TOP = 53.7; // toit de l'observatoire
const BODY = { u: [-6, 4.8], v: [-3.1, 2.8] };
const PAVILION = { u: [-4.8, 3.6], v: [-2.3, 2.4] };
const GATE = { u: -0.6, half: 1.7, spring: GROUND + 3.7 };

const at = (u, v, h) => [u, h, -v];

/** Mur d'un point au sol à l'autre, vu de dehors quand le contour tourne dans le sens direct. */
const wall = (shape, [au, av], [bu, bv], low, high, color) =>
  shape.quad(at(au, av, low), at(bu, bv, low), at(bu, bv, high), at(au, av, high), color);

/** Prisme d'un contour : murs et dessus. */
function prism(shape, points, low, high, color, top = color) {
  points.forEach((p, i) => wall(shape, p, points[(i + 1) % points.length], low, high, color));
  for (let i = 1; i < points.length - 1; i += 2) {
    const [a, b, c, d = c] = [points[0], points[i], points[i + 1], points[i + 2]];
    shape.quad(at(...a, high), at(...b, high), at(...c, high), at(...d, high), top);
  }
}

const rect = ([u0, u1], [v0, v1]) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const grow = ({ u, v }, by) => rect([u[0] - by, u[1] + by], [v[0] - by, v[1] + by]);

/** Façade percée de la porte : deux jambages et l'arc ; `side` vaut -1 au sud, 1 au nord. */
function gateFace(shape, v, side) {
  const { u, half, spring } = GATE;
  const face = (a, b, c, d) => {
    const points = [a, b, c, d].map(([x, h]) => at(x, v, h));
    shape.quad(...(side < 0 ? points : points.reverse()), STONE);
  };
  face([BODY.u[0], FOOT], [u - half, FOOT], [u - half, DECK], [BODY.u[0], DECK]);
  face([u + half, FOOT], [BODY.u[1], FOOT], [BODY.u[1], DECK], [u + half, DECK]);
  for (let i = 0; i < 8; i += 1) {
    const [a, b] = [i, i + 1].map((k) => [u - half * Math.cos((Math.PI * k) / 8), spring + half * Math.sin((Math.PI * k) / 8)]);
    face(a, b, [b[0], DECK], [a[0], DECK]);
    // Intrados du passage, et claveaux clairs.
    if (side < 0) shape.quad(at(a[0], BODY.v[0], a[1]), at(a[0], BODY.v[1], a[1]), at(b[0], BODY.v[1], b[1]), at(b[0], BODY.v[0], b[1]), LIGHT);
    shape.beam(at(a[0], v + side * 0.06, a[1]), at(b[0], v + side * 0.06, b[1]), 0.2, 0.55, LIGHT);
  }
}

/** Baie sombre et son appui, sur une façade ; `out` : sens de la normale en u ou en v. */
function bay(shape, axis, fixed, out, along, low, wide, tall, arched) {
  const p = (s, h, d = 0.05) => (axis === 'u' ? at(along + s * -out, fixed + out * d, h) : at(fixed + out * d, along + s * out, h));
  const half = wide / 2;
  shape.quad(p(-half, low), p(half, low), p(half, low + tall), p(-half, low + tall), DARK);
  if (arched) {
    for (let i = 0; i < 4; i += 1) {
      const [a, b] = [i, i + 1].map((k) => [half * Math.cos((Math.PI * k) / 4), low + tall + half * Math.sin((Math.PI * k) / 4)]);
      shape.quad(p(0, low + tall), p(...a), p(...b), p(...b), DARK);
    }
  }
  shape.beam(p(-half - 0.15, low - 0.1, 0.12), p(half + 0.15, low - 0.1, 0.12), 0.24, 0.18, LIGHT);
}

function body(shape) {
  const [u0, u1] = BODY.u;
  const [v0, v1] = BODY.v;
  gateFace(shape, v0, -1);
  gateFace(shape, v1, 1);
  wall(shape, [u1, v0], [u1, v1], FOOT, DECK, STONE);
  wall(shape, [u0, v1], [u0, v0], FOOT, DECK, STONE);
  // Joues du passage.
  const [left, right] = [GATE.u - GATE.half, GATE.u + GATE.half];
  wall(shape, [left, v0], [left, v1], FOOT, GATE.spring, STONE);
  wall(shape, [right, v1], [right, v0], FOOT, GATE.spring, STONE);
  // Encorbellement, consoles et balustrade.
  prism(shape, grow(BODY, 0.55), DECK - 0.5, DECK + 0.25, LIGHT, ROOF);
  for (let u = u0 + 0.5; u < u1; u += 1.4) {
    for (const [v, out] of [[v0, -1], [v1, 1]]) shape.beam(at(u, v, DECK - 1.2), at(u, v + out * 0.55, DECK - 0.6), 0.35, 0.45, STONE);
  }
  for (let v = v0 + 0.5; v < v1; v += 1.5) {
    for (const [u, out] of [[u0, -1], [u1, 1]]) shape.beam(at(u, v, DECK - 1.2), at(u + out * 0.55, v, DECK - 0.6), 0.35, 0.45, STONE);
  }
  const rail = grow(BODY, 0.4);
  rail.forEach((a, i) => {
    const b = rail[(i + 1) % 4];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.round(length / 0.6);
    shape.beam(at(...a, DECK + 1.25), at(...b, DECK + 1.25), 0.3, 0.2, LIGHT);
    for (let k = 0; k < n; k += 1) {
      const p = [0, 1].map((j) => a[j] + ((b[j] - a[j]) * k) / n);
      shape.beam(at(...p, DECK + 0.25), at(...p, DECK + 1.15), k % 6 ? 0.16 : 0.36, k % 6 ? 0.16 : 0.36, LIGHT);
    }
  });
  // Archères et trous de la face sud.
  for (const [u, h] of [[-3.6, 40.3], [2.6, 40.3], [-0.6, 42], [-4, 35]]) bay(shape, 'u', v0, -1, u, h, 0.25, 0.9, false);
}

function observatory(shape) {
  const { u: [u0, u1], v: [v0, v1] } = PAVILION;
  prism(shape, rect(PAVILION.u, PAVILION.v), DECK, TOP, LIGHT, ROOF);
  for (const h of [49.4, TOP - 0.3]) prism(shape, grow(PAVILION, 0.25), h, h + 0.35, LIGHT);
  for (const [v, out] of [[v0, -1], [v1, 1]]) {
    for (const u of [-2.5, 1.3]) {
      bay(shape, 'u', v, out, u, 45.9, 1.2, 1.9, true);
      bay(shape, 'u', v, out, u, 50.6, 1, 1.6, false);
    }
  }
  for (const [u, out] of [[u0, -1], [u1, 1]]) {
    bay(shape, 'v', u, out, 0, 45.9, 1.2, 1.9, true);
    bay(shape, 'v', u, out, 0, 50.6, 1, 1.6, false);
  }
  // Petit lanterneau hexagonal.
  const lantern = Array.from({ length: 6 }, (_, i) => [Math.cos((i * Math.PI) / 3) * 0.9, Math.sin((i * Math.PI) / 3) * 0.9]);
  prism(shape, lantern, TOP, TOP + 1.3, STONE, ROOF);
}

/** Tourelles arrière ; celle de l'ouest rejoint l'observatoire par une arche. */
function turrets(shape) {
  const west = rect([-10.4, -7.6], [3.4, 6.6]);
  prism(shape, rect([-11, -7.2], [3, 7]), FOOT, 40, STONE);
  prism(shape, west, 40, 52.8, LIGHT, ROOF);
  for (const h of [40, 49.4, 52.5]) prism(shape, rect([-10.6, -7.4], [3.2, 6.8]), h, h + 0.3, LIGHT);
  for (const h of [42.5, 46, 50.4]) bay(shape, 'u', 3.4, -1, -9, h, 0.6, 1.1, false);
  prism(shape, rect([-7.4, -5.6], [2.2, 3.6]), FOOT, 40, STONE);
  // Courtine basse entre la tourelle et la tour, puis l'arche haute.
  prism(shape, rect([-7.4, -6], [0.4, 3.4]), FOOT, 38, STONE);
  const [from, to] = [[-7.6, 4], [-4.8, 1.6]];
  const point = (k) => [0, 1].map((j) => from[j] + (to[j] - from[j]) * k);
  for (let i = 0; i < 8; i += 1) {
    const [a, b] = [i / 8, (i + 1) / 8].map((k) => [point(k), 49 + 2 * Math.sqrt(Math.max(0, 1 - (2 * k - 1) ** 2))]);
    shape.beam(at(...a[0], a[1]), at(...b[0], b[1]), 1.1, 0.4, LIGHT);
    shape.beam(at(...point((i + 0.5) / 8), (a[1] + b[1]) / 2), at(...point((i + 0.5) / 8), 52.2), 1, 0.4, LIGHT);
  }
  shape.beam(at(...from, 52.3), at(...to, 52.3), 1.2, 0.6, LIGHT);
  prism(shape, rect([6, 9], [3.6, 6.8]), FOOT, 46, STONE, ROOF);
  prism(shape, rect([4.8, 6.6], [1.4, 4.4]), FOOT, 49, STONE, ROOF);
  for (const h of [36, 43]) bay(shape, 'u', 3.6, -1, 7.5, h, 0.6, 1.1, false);
}

export function build() {
  const shape = new Facets({ stone: true, glow: 0.3 });
  body(shape);
  observatory(shape);
  turrets(shape);
  const group = new THREE.Group();
  group.add(shape.mesh());
  return group;
}
