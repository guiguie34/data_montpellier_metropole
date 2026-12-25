// Église Saint-Roch, néogothique inachevée : plan et altitudes relevés sur le LiDAR HD de l'IGN, façades d'après photos.
// Repère : origine au point 770732, 6279254 (Lambert 93), u vers la façade (sud), v vers l'est, h altitude ; en mètres.
// Clochers arrêtés sans flèche, et grand mur d'attente côté chevet.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';
import { arch, at, buttress, facet, frame, gable, holed, hood, pane, pinnacle, rect, rose, walls } from './sainte-anne.js';

const STONE = '#e2d9c2';
const TRIM = '#eee7d3';
const SHADE = '#c6bca4';
const RUBBLE = '#c9b794';
const ZINC = '#bfc3c8';
const TILE = '#d09476';
const GLASS = '#465066';
const DOOR = '#3f6a62';
const DARK = '#56524c';

const FOOT = 34;
const GROUND = 36;
const AXIS = -1.1;
const NAVE = 5; // demi-largeur
const AISLE = 10.2;
const EAVE = 57.8;
const RIDGE = 62;
const FRONT = 27.8;
const WALL = 2.6; // mur d'attente
const PIERS = [3.3, 7.7, 12.2, 16.7, 21];
const TOWERS = [[-11.8, -5.2, 59], [3, 9.6, 58]]; // ouest, est : [v0, v1, sommet]

function nave(s, roof) {
  for (const side of [-1, 1]) {
    const v = AXIS + side * NAVE;
    const out = AXIS + side * AISLE;
    const [high, low] = [frame(0, v, 0, side), frame(0, out, 0, side)];
    const x = (u) => -side * u;
    const span = (a, b) => [x(a), x(b)].sort((p, q) => p - q);
    rect(s, high, ...span(WALL, 21), 45, EAVE, STONE);
    rect(s, low, ...span(WALL, 21), FOOT, 47.6, STONE);
    for (let i = 0; i < PIERS.length - 1; i += 1) {
      const mid = x((PIERS[i] + PIERS[i + 1]) / 2);
      for (const [f, w, sill, spring] of [[high, 2.2, 49.5, 54.6], [low, 1.8, 40, 44.6]]) {
        pane(roof, f, mid, w, sill, spring, GLASS);
        arch(s, f, mid, w, sill, spring, 0.3, 0.3, TRIM);
      }
    }
    for (const u of PIERS) {
      // Arc-boutant plein, des bas-côtés à la nef.
      const [a, b] = [v, out + side * 1.4];
      for (const du of [-0.4, 0.4]) s.quad(at(u + du, a, 47), at(u + du, b, 47), at(u + du, b, 51), at(u + du, a, 55.5), STONE);
      s.quad(at(u - 0.4, b, 51), at(u + 0.4, b, 51), at(u + 0.4, a, 55.5), at(u - 0.4, a, 55.5), TRIM);
      buttress(s, low, x(u), 1, FOOT, [[43, 2], [51, 1.4]], STONE);
      pinnacle(s, u, out + side, 51, 52.2, 54.2, 0.35, TRIM);
    }
    s.beam(at(WALL, v + side * 0.15, EAVE), at(21, v + side * 0.15, EAVE), 0.4, 0.45, TRIM);
    const [a, b] = side < 0 ? [WALL, FRONT - 0.6] : [FRONT - 0.6, WALL];
    roof.quad(at(a, v, EAVE), at(b, v, EAVE), at(b, AXIS, RIDGE), at(a, AXIS, RIDGE), ZINC);
    const [c, d] = side < 0 ? [WALL, 21] : [21, WALL];
    roof.quad(at(c, out, 47.6), at(d, out, 47.6), at(d, v, 48.6), at(c, v, 48.6), ZINC);
  }
}

/** Mur d'attente au fond de la nef : arrachements en escalier et grande arcade aveugle. */
function stub(s) {
  for (const [u, n] of [[WALL - 0.9, -1], [WALL + 0.1, 1]]) {
    const f = frame(u, AXIS, n, 0);
    rect(s, f, -NAVE - 1, NAVE + 1, 46, 61.4, RUBBLE);
    for (const side of [-1, 1]) {
      [[6, 7.6, 58], [7.6, 9.2, 55.5], [9.2, AISLE + 0.6, 52.5]].forEach(([a, b, top]) =>
        rect(s, f, ...[side * a, side * b].sort((p, q) => p - q), FOOT, top, RUBBLE));
    }
  }
  const back = frame(WALL - 0.9, AXIS, -1, 0);
  pane(s, back, 0, 4.4, 51.5, 55.5, '#8d8069');
  arch(s, back, 0, 4.4, 51.5, 55.5, 0.5, 0.4, TRIM);
  s.beam(back(0, 51.5, 0.2), back(0, 59.3, 0.2), 0.3, 0.3, TRIM);
  s.beam(at(WALL - 0.4, AXIS - NAVE - 1, 61.4), at(WALL - 0.4, AXIS + NAVE + 1, 61.4), 1.2, 0.35, SHADE);
}

function chevet(s, roof) {
  const ring = [[WALL, 3.9], [-3, 3.4], [-6, 1], [-6, -3.2], [-3, -5.6], [WALL, -6.1]];
  walls(s, ring, FOOT, 48.4, RUBBLE);
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [f, long] = facet(ring[i], ring[i + 1]);
    pane(roof, f, 0, Math.min(1.3, long * 0.4), 41.5, 45.2, GLASS);
    arch(s, f, 0, Math.min(1.3, long * 0.4), 41.5, 45.2, 0.22, 0.2, TRIM);
    roof.quad(at(...ring[i], 48.4), at(...ring[i + 1], 48.4), at(WALL - 0.9, AXIS, 51), at(WALL - 0.9, AXIS, 51), TILE);
  }
  for (const [v0, v1] of [[3.6, 8.6], [-11, -5.8]]) {
    walls(s, [[WALL, v1], [-3, v1], [-3, v0], [WALL, v0]], FOOT, 46.2, RUBBLE);
    roof.quad(at(-3, v1, 46.2), at(-3, v0, 46.2), at(WALL, v0, 48), at(WALL, v1, 48), TILE);
    for (const v of [v0, v1]) s.quad(at(-3, v, 46.2), at(WALL, v, 46.2), at(WALL, v, 48), at(WALL, v, 48), RUBBLE);
  }
}

/** Les deux souches de clochers : arcature aveugle à l'étage, arrêt net au sommet. */
function towers(s, roof) {
  TOWERS.forEach(([v0, v1, top]) => {
    const [mid, half] = [(v0 + v1) / 2, (v1 - v0) / 2];
    const out = mid < AXIS ? -1 : 1;
    const faces = [frame(FRONT, mid, 1, 0), frame(24.4, mid + out * half, 0, out), frame(21, mid, -1, 0), frame(24.4, mid - out * half, 0, -out)];
    faces.forEach((f, i) => {
      const wide = i % 2 ? (FRONT - 21) / 2 : half;
      rect(s, f, -wide, wide, i === 2 ? 45 : i === 3 ? 56 : FOOT, top, STONE);
      rect(s, f, -wide - 0.15, wide + 0.15, top - 0.5, top + 0.1, TRIM, 0.3);
      if (i > 1) return;
      rect(s, f, -wide, wide, 51, 51.7, TRIM, 0.3);
      pane(s, f, 0, 2.5, 52.3, 55.6, SHADE);
      arch(s, f, 0, 2.5, 52.3, 55.6, 0.3, 0.35, TRIM);
      s.beam(f(0, 52.3, 0.2), f(0, 57.2, 0.2), 0.18, 0.18, TRIM);
      if (i === 1) {
        pane(roof, f, 0, 1.4, 41, 46, GLASS);
        arch(s, f, 0, 1.4, 41, 46, 0.3, 0.3, TRIM);
      }
    });
    roof.quad(at(21, v0, top), at(FRONT, v0, top), at(FRONT, v1, top), at(21, v1, top), ZINC);
    for (const u of [21.4, FRONT - 0.3]) {
      for (const v of [v0 + 0.3, v1 - 0.3]) pinnacle(s, u, v, top - 1.5, top + 0.4, top + 1.3, 0.35, TRIM);
    }
  });
  // Cage métallique posée sur la souche ouest.
  for (const v of [-10.8, -8.5, -6.2]) {
    for (const u of [22.5, 26.5]) s.beam(at(u, v, 59), at(u, v, 60.5), 0.18, 0.18, DARK);
    s.beam(at(22.5, v, 60.4), at(26.5, v, 60.4), 0.18, 0.3, DARK);
  }
  for (const u of [22.5, 26.5]) s.beam(at(u, -10.8, 60.4), at(u, -6.2, 60.4), 0.18, 0.3, DARK);
}

/** Portail en retrait : voussures emboîtées, vantaux, tympan et gable. */
function portal(s, roof, f, cx, w, spring, tip, color) {
  const sill = GROUND + 1;
  pane(roof, f, cx, w * 0.66, sill, spring - 1, color);
  rect(s, f, cx - w * 0.33, cx + w * 0.33, spring - 1.2, spring - 0.7, TRIM, 0.2);
  [[0.68, 0.35], [0.84, 0.65], [1, 0.95]].forEach(([k, d]) => arch(s, f, cx, w * k, FOOT, spring, 0.28, d, d === 0.65 ? SHADE : TRIM));
  gable(s, f, cx, w + 0.8, spring + w * 0.45, tip - 0.4, STONE, 0.15);
  hood(s, f, cx, w + 1.2, spring + w * 0.35, tip, 1, TRIM);
}

function facade(s, roof) {
  const f = frame(FRONT, AXIS, 1, 0);
  rect(s, f, -4.1, 4.1, FOOT, 60.4, STONE);
  rect(s, frame(FRONT - 0.6, AXIS, -1, 0), -NAVE, NAVE, EAVE - 0.2, 60.4, STONE);
  s.quad(f(-4.1, 60.4, 0), f(4.1, 60.4, 0), f(4.1, 60.4, -0.6), f(-4.1, 60.4, -0.6), TRIM);
  gable(s, f, 0, 6.2, 60.4, 63, STONE, 0.05);
  gable(s, frame(FRONT - 0.6, AXIS, -1, 0), 0, 6.2, 60.4, 63, STONE);
  hood(s, f, 0, 6.2, 60.4, 62.9, 0.1, TRIM);
  portal(s, roof, f, 0, 5.4, 42.8, 52, DARK);
  s.beam(f(0, GROUND + 1, 0.2), f(0, 41.8, 0.2), 0.35, 0.3, TRIM); // trumeau
  portal(s, roof, f, -7.4, 3.8, 41.8, 49, DOOR);
  portal(s, roof, f, 7.4, 3.8, 41.8, 49, DOOR);
  rose(s, roof, f, 0, 55.6, 2.3, TRIM);
  for (const h of [51.2, 59.9]) rect(s, f, -4.1, 4.1, h, h + 0.55, TRIM, 0.3);
  for (let x = -3.6; x <= 3.6; x += 0.9) s.beam(f(x, 51.7, 0.2), f(x, 52.6, 0.2), 0.16, 0.16, TRIM);
  // Quatre contreforts à ressauts encadrent les trois portails.
  for (const [x, top] of [[-10.3, 58], [-4.3, 59.6], [4.3, 59.6], [10.3, 57]]) {
    buttress(s, f, x, 1.1, FOOT, [[44, 1.6], [51.5, 1.2], [top, 0.6]], STONE);
    pinnacle(s, FRONT + 1, AXIS + x, 46.5, 48.5, 51, 0.32, TRIM);
  }
  for (let i = 0; i < 4; i += 1) {
    const [d, h] = [1.3 + (3 - i) * 0.4, GROUND + 0.25 * (i + 1)];
    rect(s, f, -10, 10, FOOT, h, SHADE, d);
    s.quad(f(-10, h, d), f(10, h, d), f(10, h, d - 0.4), f(-10, h, d - 0.4), SHADE);
  }
}

export function build() {
  const stone = new Facets({ stone: true, glow: 0.3 });
  const roof = new Facets({ stone: false });
  for (const part of [nave, chevet, towers, facade]) part(stone, roof);
  stub(stone);
  return new THREE.Group().add(stone.mesh(), roof.mesh());
}
