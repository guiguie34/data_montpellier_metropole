// Place de Thessalie, à Antigone (Ricardo Bofill) : deux croissants, deux ailes à l'est, trois pavillons, la fontaine.
// Plan et toits mesurés sur le LiDAR HD de l'IGN ; portiques et travées relevés sur photos à 360°.
// Repère : u vers le Lez, v vers le nord, h altitude ; contours parcourus en sens antihoraire.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

export const place = [772014, 6279199];
export const turn = -4.85;
export const view = [3.89157, 43.60812, 300, 90, 50];
export const outline = [[-89, 62], [60, 62], [60, -123], [34, -123], [34, -113], [-54, -113], [-54, 36], [-89, 36]];

const STONE = '#eadcbf';
const LIGHT = '#f2e8d2';
const SHADE = '#cdbd9c';
const GRAVEL = '#bcae97';
const ZINC = '#8c9095';
const GLASS = '#3d4750';
const CURTAIN = '#a9a595';
const WATER = '#7fa3ad';

const FOOT = 16.5; // sous le sol, à 18 m
const PORCH = 22.8; // dessous du premier étage
const CORNICE = 33;
const TOP = 39;
const STOREY = 3.3;

const range = (n) => Array.from({ length: n }, (_, i) => i);
const at = ([u, v], h) => [u, h, -v];
const south = (points) => points.map(([u, v]) => [u, -59 - v]).reverse(); // symétrique par rapport à l'axe de la place

// Croissant nord : jambes, hémicycle côté cour (centre ARC, rayon R), dos à redans côté boulevard.
const ARC = [-12.5, 12];
const R = 20.8;
const CRESCENT = [[-50.6, 6], [ARC[0] - R, 6],
  ...range(11).map((i) => [ARC[0] - R * Math.cos((Math.PI * i) / 10), ARC[1] + R * Math.sin((Math.PI * i) / 10)]),
  [ARC[0] + R, 6], [23, 6], [23, 31], [15, 38], [9, 44], [2, 47], [2, 52], [-25, 52], [-25, 47], [-31, 44], [-36, 38], [-50.6, 31]];
const WING = [[28, -25], [42, -25], [42, -6], [56, -6], [56, 31], [41, 31], [41, 9], [28, 9]];
// Édicules des toits : ascenseurs et locaux techniques.
const ROOFTOPS = [[-42, 22], [-30, 40], [-13, 45], [5, 40], [15, 22], [-42, -81], [-30, -99], [-13, -104], [5, -99], [15, -81],
  [49, 20], [35, -10], [35, -49], [49, -79]];
const PAVILIONS = [[-86, -65, 38, 59, 33.5], [36, 57, 40, 61, 32.5], [36, 57, -120, -99, 32.5]];

let shell;
let glazing;
let panes; // compte les vitres pour en éclairer quelques-unes

function face(a, b) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [x, y] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return { length, p: (s, d, h) => [a[0] + x * s + y * d, h, -(a[1] + y * s - x * d)] };
}

const panel = (f, s0, s1, d, h0, h1, color) =>
  shell.quad(f.p(s0, d, h0), f.p(s1, d, h0), f.p(s1, d, h1), f.p(s0, d, h1), color);

const glass = (f, s0, s1, h0, h1) =>
  glazing.quad(f.p(s0, 0.06, h0), f.p(s1, 0.06, h0), f.p(s1, 0.06, h1), f.p(s0, 0.06, h1), (panes += 7) % 29 < 6 ? CURTAIN : GLASS);

function cornice(f, h0, h1, d) {
  const [s0, s1] = [-d / 2, f.length + d / 2];
  panel(f, s0, s1, d, h0, h1, LIGHT);
  shell.quad(f.p(s0, d, h1), f.p(s1, d, h1), f.p(s1, 0, h1), f.p(s0, 0, h1), LIGHT);
  shell.quad(f.p(s0, 0, h0), f.p(s1, 0, h0), f.p(s1, d, h0), f.p(s0, d, h0), SHADE);
}

/** Portique sur piliers carrés : fond vitré en retrait. */
function porch(f, n) {
  const pitch = f.length / n;
  const deep = -1.6;
  glazing.quad(f.p(0, deep, FOOT), f.p(f.length, deep, FOOT), f.p(f.length, deep, PORCH), f.p(0, deep, PORCH), GLASS);
  shell.quad(f.p(0, deep, PORCH), f.p(f.length, deep, PORCH), f.p(f.length, 0, PORCH), f.p(0, 0, PORCH), SHADE);
  for (const i of range(n + 1)) {
    const [s0, s1] = [Math.max(0, i * pitch - 0.55), Math.min(f.length, i * pitch + 0.55)];
    panel(f, s0, s1, 0, FOOT, PORCH, STONE);
    for (const [s, d0, d1] of [[s0, -0.9, 0], [s1, 0, -0.9]]) shell.quad(f.p(s, d0, FOOT), f.p(s, d1, FOOT), f.p(s, d1, PORCH), f.p(s, d0, PORCH), SHADE);
  }
  cornice(f, PORCH, PORCH + 0.5, 0.3);
}

/** Façade d'immeuble ; `tall` : travées vitrées d'un seul jet sur trois étages, entre colonnettes. */
function facade(f, tall) {
  if (f.length < 2.5) {
    panel(f, 0, f.length, 0, FOOT, TOP, STONE);
    cornice(f, CORNICE, CORNICE + 0.7, 0.55);
    cornice(f, TOP - 0.6, TOP, 0.35);
    return;
  }
  const n = Math.max(1, Math.round(f.length / 3.5));
  const pitch = f.length / n;
  porch(f, n);
  panel(f, 0, f.length, 0, PORCH, TOP, STONE);
  cornice(f, CORNICE, CORNICE + 0.7, 0.55);
  cornice(f, TOP - 0.6, TOP, 0.35);
  for (const i of range(n)) {
    const s = (i + 0.5) * pitch;
    if (tall) {
      glass(f, s - 1, s + 1, PORCH + 1.2, CORNICE - 0.6);
      for (const k of [1, 2]) panel(f, s - 1, s + 1, 0.1, PORCH + 0.6 + k * STOREY, PORCH + 1.2 + k * STOREY, LIGHT);
      panel(f, s - 0.1, s + 0.1, 0.2, PORCH + 0.5, CORNICE, LIGHT);
    } else {
      for (const k of range(3)) {
        const h = PORCH + 1.2 + k * STOREY;
        glass(f, s - 0.7, s + 0.7, h, h + 1.9);
        panel(f, s - 0.05, s + 0.05, 0.09, h, h + 1.9, LIGHT);
        panel(f, s - 0.95, s + 0.95, 0.12, h + 1.9, h + 2.2, LIGHT);
      }
    }
    glass(f, s - 0.7, s + 0.7, CORNICE + 1.6, TOP - 1.8);
  }
  for (let i = 0; i <= n; i += 2) {
    const s = Math.min(f.length - 0.3, Math.max(0.3, i * pitch));
    panel(f, s - 0.3, s + 0.3, 0.14, PORCH + 0.5, CORNICE, LIGHT);
  }
}

function cap(points, h, color) {
  const shape = points.map(([u, v]) => new THREE.Vector2(u, v));
  for (const t of THREE.ShapeUtils.triangulateShape(shape, [])) {
    const [a, b, c] = t.map((i) => at(points[i], h));
    shell.quad(a, b, c, c, color);
    shell.points.length -= 9; // second triangle vide
    shell.colors.length -= 9;
    shell.uvs.length -= 6;
  }
}

/** Immeuble ; `tall(a, b)` choisit les façades à grandes verrières. */
function block(points, tall = () => false) {
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length];
    facade(face(a, b), tall(a, b));
  });
  cap(points, TOP - 0.5, GRAVEL);
}

/** Pavillon carré à toit en pyramide. */
function pavilion([u0, u1, v0, v1, eaves]) {
  const points = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  const tip = at([(u0 + u1) / 2, (v0 + v1) / 2], eaves + 2.6);
  points.forEach((a, i) => {
    const b = points[(i + 1) % 4];
    const f = face(a, b);
    panel(f, 0, f.length, 0, FOOT, eaves, STONE);
    cornice(f, 22.6, 23.2, 0.3);
    cornice(f, eaves - 0.7, eaves, 0.7);
    for (const k of range(5)) {
      const s = ((k + 0.5) * f.length) / 5;
      glass(f, s - 1.1, s + 1.1, 18, 21.6);
      glass(f, s - 0.7, s + 0.7, 24.4, eaves - 2);
      panel(f, s - 1, s + 1, 0.12, eaves - 2, eaves - 1.6, LIGHT);
      panel(f, s + f.length / 10 - 0.25, s + f.length / 10 + 0.25, 0.14, 23.2, eaves - 0.7, LIGHT);
    }
    shell.quad(at(a, eaves), at(b, eaves), tip, tip, ZINC);
  });
}

/** Piliers d'entrée des cours, coiffés d'un tailloir. */
function gate(u, v) {
  for (const x of [u - 3, u + 3]) {
    shell.beam(at([x, v], FOOT), at([x, v], 24), 1.1, 1.1, STONE);
    shell.beam(at([x, v], 24), at([x, v], 24.6), 1.7, 1.7, LIGHT);
  }
}

function fountain([u, v]) {
  const ring = (r, h) => range(17).map((i) => at([u + r * Math.cos((Math.PI * i) / 8), v + r * Math.sin((Math.PI * i) / 8)], h));
  for (const [r, low, high] of [[5.6, FOOT, 18.7], [1.6, 18.5, 19.6]]) {
    const [foot, rim, inner] = [ring(r, low), ring(r, high), ring(r - 0.5, high)];
    for (const i of range(16)) {
      shell.quad(foot[i], foot[i + 1], rim[i + 1], rim[i], STONE);
      shell.quad(rim[i], rim[i + 1], inner[i + 1], inner[i], LIGHT);
      shell.quad(inner[i], inner[i + 1], at([u, v], high), at([u, v], high), WATER);
    }
  }
}

export function build() {
  shell = new Facets({ glow: 0.25 });
  glazing = new Facets({ glow: 0.8 });
  panes = 0;
  block(CRESCENT);
  block(south(CRESCENT));
  const front = (a, b) => a[0] === b[0] && a[0] < 45; // façades des ailes tournées vers la place
  block(WING, front);
  block(south(WING), front);
  PAVILIONS.forEach(pavilion);
  for (const [u, v] of ROOFTOPS) shell.beam(at([u - 1.8, v], TOP - 0.1), at([u + 1.8, v], TOP - 0.1), 2.4, 1.6, SHADE);
  gate(ARC[0], 6);
  gate(ARC[0], -65);
  fountain([-15.4, -29.5]);
  const group = new THREE.Group();
  group.add(shell.mesh(), glazing.mesh());
  return group;
}
