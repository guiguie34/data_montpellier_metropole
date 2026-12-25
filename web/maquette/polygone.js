// Le Polygone, centre commercial entre la Comédie et Antigone. Plan et toits mesurés sur le LiDAR HD de l'IGN.
// Repère : u le long de la galerie (vers l'est), v vers le nord, h altitude ; contours parcourus en sens antihoraire.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

export const place = [771445, 6279210];
export const turn = -11;
export const view = [3.88471, 43.60834, 330, 45, 52];
export const outline = [[-103, 15], [-93, 32], [-85, 59.5], [-41, 59.5], [-34, 65.5], [42, 65.5], [42, 64.8], [99, 64.8], [99, -23], [46, -23], [46, -35],
  [15, -35], [12, -46], [-21, -55], [-26, -46], [-74, -29], [-101, -42]];

const CONCRETE = '#e0d5bd';
const BAND = '#efe7d3';
const SHADE = '#b9ad97';
const ROOF = '#b3a490';
const PALE = '#c8b2a0';
const RED = '#b9796a';
const DUCT = '#b59c7c';
const METAL = '#a9adae';
const GLASS = '#41505c';
const LIT = '#a8a796';
const CANOPY = '#b9d0da';
const RIB = '#f2f4f2';

const FOOT = 21; // sous le terrain le plus bas du pourtour
const DECK = 45; // terrasse générale
const EAVES = 50.5;
const RIDGE = 56;

const MAIN = [[-91, 30], [-85, 12], [-76, -24], [-26, -43], [-20, -40], [12, -28], [44, -20], [97, -20], [97, 64], [-34, 64], [-40, 57], [-83, 57]];
const TERRACE = [[-96, -38], [-76, -30], [-76, -24], [-85, 12], [-99, 13]];
// Toits relevés au-dessus de la terrasse : [altitude, contour].
const RAISED = [
  [47, [[-91, 29], [46, 29], [46, 63], [-33.6, 63], [-39.6, 56], [-82, 56]]],
  [47.5, [[-84, 11], [-76, -23], [-48, -34], [-48, 12]]],
  [51, [[-48, -34], [-26, -42], [12, -27], [44, -19.5], [44, 3], [-48, 4]]],
];
const SHEDS = [[47, 82, 52, 61, 49], [44, 76, -19, -9, 49], [54, 66, 39, 50, 49], [22, 40, -19.5, -8, 49]];

const range = (n) => Array.from({ length: n }, (_, i) => i);
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const at = ([u, v], h) => [u, h, -v];

let shell;
let glazing;

const flat = (shape, a, b, c, d, ha, color, hb = ha, hc = ha, hd = ha) =>
  shape.quad(at(a, ha), at(b, hb), at(c, hc), at(d, hd), color);

function cap(points, h, color) {
  const shape = points.map(([u, v]) => new THREE.Vector2(u, v));
  for (const t of THREE.ShapeUtils.triangulateShape(shape, [])) {
    const [a, b, c] = t.map((i) => points[i]);
    flat(shell, a, b, c, c, h, color);
    shell.points.length -= 9; // second triangle vide
    shell.colors.length -= 9;
    shell.uvs.length -= 6;
  }
}

/** Face de a à b : `p(s, d, h)`, d vers l'extérieur. */
function face(a, b) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [x, y] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return { length, p: (s, d, h) => [a[0] + x * s + y * d, h, -(a[1] + y * s - x * d)] };
}

const panel = (shape, f, s0, s1, d, h0, h1, color) =>
  shape.quad(f.p(s0, d, h0), f.p(s1, d, h0), f.p(s1, d, h1), f.p(s0, d, h1), color);

/** Saillie horizontale : face, dessus et dessous. */
function ledge(f, h0, h1, d, color) {
  panel(shell, f, 0, f.length, d, h0, h1, color);
  shell.quad(f.p(0, d, h1), f.p(f.length, d, h1), f.p(f.length, 0, h1), f.p(0, 0, h1), color);
  shell.quad(f.p(0, 0, h0), f.p(f.length, 0, h0), f.p(f.length, d, h0), f.p(0, d, h0), SHADE);
}

const edges = (points) => points.map((a, i) => face(a, points[(i + 1) % points.length]));

function prism(points, low, high, wall, roof, lip = 0.6) {
  for (const f of edges(points)) {
    panel(shell, f, 0, f.length, 0, low, high, wall);
    ledge(f, high - 0.5, high + lip, 0.25, BAND);
  }
  cap(points, high, roof);
}

/** Façade de béton préfabriqué : bandeaux, joints des panneaux et bandes vitrées. */
function facade(f, top, ribbons) {
  for (const h of [29, 34.5, 40]) if (h < top - 2) ledge(f, h, h + 0.9, 0.35, BAND);
  const n = Math.max(1, Math.round(f.length / 4.2));
  for (const i of range(n + 1)) panel(shell, f, Math.max(0, (i * f.length) / n - 0.12), Math.min(f.length, (i * f.length) / n + 0.12), 0.08, FOOT, top - 0.5, SHADE);
  if (!ribbons) return;
  for (const i of range(n)) {
    const [s0, s1] = [(i * f.length) / n + 0.5, ((i + 1) * f.length) / n - 0.5];
    for (const h of [31, 36.5]) panel(glazing, f, s0, s1, 0.12, h, h + 1.7, (i * 7 + h) % 5 < 1 ? LIT : GLASS);
  }
}

/** Grande verrière : deux pans brisés et leur résille de losanges. */
function canopy(top0, top1, low0, low1, bays) {
  const rise = [EAVES, 54.2, RIDGE, 54.2, EAVES];
  const node = (i, k) => mix(mix(low0, low1, i / bays), mix(top0, top1, i / bays), k / 4);
  const lift = (i, k, d = 0) => at(node(i, k), rise[k] + d);
  const rib = (a, b) => shell.quad(a, [a[0] + 0.35, a[1], a[2]], [b[0] + 0.35, b[1], b[2]], b, RIB);
  for (const i of range(bays)) {
    for (const k of range(4)) {
      glazing.quad(lift(i, k), lift(i + 1, k), lift(i + 1, k + 1), lift(i, k + 1), CANOPY);
      rib(lift(i, k, 0.1), lift(i, k + 1, 0.1));
      rib(lift(i + (k % 2), k, 0.1), lift(i + 1 - (k % 2), k + 1, 0.1));
    }
    shell.quad(at(node(i, 0), DECK), at(node(i + 1, 0), DECK), lift(i + 1, 0), lift(i, 0), METAL);
    shell.quad(at(node(i + 1, 4), DECK), at(node(i, 4), DECK), lift(i, 4), lift(i + 1, 4), METAL);
  }
  for (const k of range(4)) {
    for (const [i, a, b] of [[0, k + 1, k], [bays, k, k + 1]]) glazing.quad(at(node(i, a), DECK), at(node(i, b), DECK), lift(i, b), lift(i, a), CANOPY);
  }
  for (const k of range(5)) for (const i of range(bays)) rib(lift(i, k, 0.15), lift(i + 1, k, 0.15));
}

function box(u0, u1, v0, v1, low, high, color) {
  const points = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  for (const f of edges(points)) panel(shell, f, 0, f.length, 0, low, high, color);
  flat(shell, ...points, high, color);
}

/** Gaines et caissons techniques des toits, placés par tirage répétable. */
function clutter() {
  let seed = 7;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const zones = [[-78, 30, 33, 53, 47], [-72, -52, -20, 6, 47.5], [-44, 38, -18, -1, 51], [50, 90, 2, 30, DECK]];
  for (const [u0, u1, v0, v1, h] of zones) {
    for (let i = 0; i < (u1 - u0) / 5; i += 1) {
      const [u, v] = [u0 + chance() * (u1 - u0), v0 + chance() * (v1 - v0)];
      const long = chance() < 0.3;
      box(u, u + (long ? 9 + 8 * chance() : 2 + 2 * chance()), v, v + (long ? 0.9 : 1.5 + 2 * chance()), h, h + 0.8 + chance(), long ? DUCT : METAL);
    }
  }
}

/** Parvis haut côté Comédie : entrée vitrée, auvent, pyramide et lanterneau. */
function entrance() {
  prism(TERRACE, FOOT, 42, CONCRETE, RED, 1);
  const front = face(TERRACE[4], TERRACE[0]); // façade ouest, face à la Comédie
  const sides = edges(TERRACE);
  for (const f of [sides[4], sides[0]]) {
    const n = Math.round((f.length - 4) / 3);
    for (const i of range(n)) panel(glazing, f, 2 + (i * (f.length - 4)) / n + 0.15, 2 + ((i + 1) * (f.length - 4)) / n - 0.15, 0.15, 35.4, 39.4, i % 4 === 1 ? LIT : GLASS);
    ledge(f, 39.6, 40.3, 2.4, BAND);
  }
  for (const s of [3, 13, 23, 33, 43]) if (s < front.length) panel(shell, front, s - 0.5, s + 0.5, 2.2, FOOT + 8, 39.6, CONCRETE);
  const [u, v, r] = [-92, -11, 4.5];
  const base = [[u - r, v - r], [u + r, v - r], [u + r, v + r], [u - r, v + r]];
  base.forEach((a, i) => {
    const b = base[(i + 1) % 4];
    glazing.quad(at(a, 42.6), at(b, 42.6), at([u, v], 46.5), at([u, v], 46.5), CANOPY);
    shell.beam(at(a, 42.7), at([u, v], 46.6), 0.25, 0.25, RIB);
  });
  glazing.quad(at([-95, -5], 42.3), at([-93, -5], 42.3), at([-94, 10], 43.3), at([-96, 10], 43.3), CANOPY);
}

export function build() {
  shell = new Facets({ glow: 0.25 });
  glazing = new Facets({ glow: 0.8 });
  edges(MAIN).forEach((f, i) => {
    panel(shell, f, 0, f.length, 0, FOOT, DECK, CONCRETE);
    ledge(f, DECK - 0.8, DECK + 0.8, 0.45, BAND);
    if (i !== 7) facade(f, DECK, i >= 1 && i <= 5); // l'est touche les Échelles de la Ville
  });
  cap(MAIN, DECK, PALE);
  for (const [h, points] of RAISED) prism(points, DECK, h, SHADE, ROOF);
  for (const [u0, u1, v0, v1, h] of SHEDS) box(u0, u1, v0, v1, DECK, h, CONCRETE);
  canopy([-91, 29], [-48, 29], [-94, 13], [-48, 12], 9);
  canopy([-48, 29], [57, 29], [-48, 4], [49, 3], 20);
  clutter();
  // Saillie sud : local technique et tambour de la rampe du parking.
  box(-22, 12, -44, -30, FOOT, 43, CONCRETE);
  prism(range(10).map((i) => [-17 + 6 * Math.cos((Math.PI * i) / 5), -46 + 6 * Math.sin((Math.PI * i) / 5)]), FOOT, 41, CONCRETE, ROOF);
  entrance();
  const group = new THREE.Group();
  group.add(shell.mesh(), glazing.mesh());
  return group;
}
