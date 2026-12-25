// Cour d'appel, rue Foch : le temple à fronton et son emmarchement. Les ailes viennent des données,
// habillées par facades.js. Plan et hauteurs : données 3D de la Métropole et LiDAR HD ;
// colonnes, marches et porte : photos de rue de 2023 et 2024. Sculptures du fronton simplifiées.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const COURT = 51.1; // m ; altitude de la cour
const FLOOR = 55.4; // sol du portique
const HALF = 8.45; // demi-largeur
const DEEP = 8.7; // du front des colonnes au mur de la salle
const SHAFT = 65.3; // haut des chapiteaux
const EAVE = 68.5;
const RIDGE = 71.9;
const STONE = '#ebe2cd';
const SHADE = '#d8cdb5';
const STAIRS = 9; // m ; avancée de l'emmarchement

/** Boîte alignée ; v vers le nord, donc -z. */
function box(f, u0, u1, y0, y1, v0, v1, color) {
  const p = (u, y, v) => [u, y, -v];
  f.quad(p(u0, y0, v0), p(u1, y0, v0), p(u1, y1, v0), p(u0, y1, v0), color);
  f.quad(p(u1, y0, v1), p(u0, y0, v1), p(u0, y1, v1), p(u1, y1, v1), color);
  f.quad(p(u0, y0, v1), p(u0, y0, v0), p(u0, y1, v0), p(u0, y1, v1), color);
  f.quad(p(u1, y0, v0), p(u1, y0, v1), p(u1, y1, v1), p(u1, y1, v0), color);
  f.quad(p(u0, y1, v0), p(u1, y1, v0), p(u1, y1, v1), p(u0, y1, v1), color);
  f.quad(p(u0, y0, v1), p(u1, y0, v1), p(u1, y0, v0), p(u0, y0, v0), color);
}

/** Colonne corinthienne : fût cannelé (pans alternés), base et chapiteau évasé. */
function column(f, u, v) {
  const sides = 20;
  const ring = (y, radius, flute) => Array.from({ length: sides }, (_, i) => {
    const a = (i / sides) * Math.PI * 2;
    const r = radius * (flute && i % 2 ? 0.93 : 1);
    return [u + Math.cos(a) * r, y, -v + Math.sin(a) * r];
  });
  const levels = [[FLOOR + 0.45, 0.5, 1], [FLOOR + 4, 0.49, 1], [SHAFT - 1.15, 0.42, 1], [SHAFT - 1.1, 0.44, 0], [SHAFT - 0.6, 0.52, 0], [SHAFT - 0.15, 0.68, 0]].map((l) => ring(...l));
  for (let k = 1; k < levels.length; k += 1) {
    for (let i = 0; i < sides; i += 1) {
      const j = (i + 1) % sides;
      f.quad(levels[k - 1][j], levels[k - 1][i], levels[k][i], levels[k][j], i % 2 ? STONE : '#e2d8c2');
    }
  }
  box(f, u - 0.68, u + 0.68, FLOOR, FLOOR + 0.22, v - 0.68, v + 0.68, STONE);
  box(f, u - 0.6, u + 0.6, FLOOR + 0.22, FLOOR + 0.45, v - 0.6, v + 0.6, STONE);
  box(f, u - 0.66, u + 0.66, SHAFT - 0.15, SHAFT, v - 0.66, v + 0.66, STONE);
}

function figure(f, u, y, v, tall) {
  box(f, u - 0.55, u + 0.55, y, y + 1.1, v - 0.55, v + 0.55, STONE);
  const rings = [[0, 0.5], [0.45, 0.4], [0.72, 0.42], [0.82, 0.16], [0.88, 0.2], [1, 0.12]].map(([h, r]) => Array.from({ length: 8 }, (_, i) => [
    u + Math.cos((i / 4) * Math.PI) * r, y + 1.1 + h * tall, -v + Math.sin((i / 4) * Math.PI) * r]));
  for (let k = 1; k < rings.length; k += 1) for (let i = 0; i < 8; i += 1) f.quad(rings[k - 1][(i + 1) % 8], rings[k - 1][i], rings[k][i], rings[k][(i + 1) % 8], '#f1ead9');
}

export function build() {
  const f = new Facets({ stone: true, glow: 0.34 });
  const g = new Facets({ glow: 0.2 });
  // Socle du portique et emmarchement, entre deux murs d'échiffre.
  box(f, -HALF, HALF, COURT - 2, FLOOR, 0, DEEP, SHADE);
  const steps = 24;
  for (let i = 0; i < steps; i += 1) {
    const [y0, y1] = [COURT + ((FLOOR - COURT) * i) / steps, COURT + ((FLOOR - COURT) * (i + 1)) / steps];
    const [a, b] = [-STAIRS * (1 - i / steps), -STAIRS * (1 - (i + 1) / steps)];
    const u = HALF - 1.6;
    f.quad([-u, y0, -a], [u, y0, -a], [u, y1, -a], [-u, y1, -a], '#d3c9b3');
    f.quad([-u, y1, -a], [u, y1, -a], [u, y1, -b], [-u, y1, -b], '#ded5c1');
  }
  for (const side of [-1, 1]) {
    const [a, b] = side < 0 ? [-HALF, -HALF + 1.6] : [HALF - 1.6, HALF];
    box(f, a, b, COURT - 2, FLOOR - 0.3, -6.4, 0, SHADE);
    box(f, a - 0.12, b + 0.12, FLOOR - 0.3, FLOOR, -6.5, 0, STONE);
    // Candélabre de fonte sur chaque mur d'échiffre.
    const u = (a + b) / 2;
    g.beam([u, FLOOR, 5.6], [u, FLOOR + 2.5, 5.6], 0.14, 0.14, '#2c3a34');
    box(g, u - 0.2, u + 0.2, FLOOR + 2.5, FLOOR + 3, -5.8, -5.4, '#f3e6c8');
  }

  // Six colonnes de front, deux rangs en retour.
  for (let i = 0; i < 6; i += 1) column(f, -7.35 + i * 2.94, 1);
  for (const v of [3.9, 6.6]) for (const u of [-7.35, 7.35]) column(f, u, v);

  // Mur de la salle, porte et statues.
  box(f, -HALF, HALF, FLOOR, SHAFT, DEEP - 0.4, DEEP, SHADE);
  box(f, -2.3, 2.3, FLOOR, FLOOR + 7.4, DEEP - 0.62, DEEP - 0.4, STONE);
  box(g, -1.6, 1.6, FLOOR, FLOOR + 6.6, DEEP - 0.7, DEEP - 0.6, '#3a2f27');
  for (const u of [-0.8, 0.8]) for (const y of [0.4, 2.5, 4.6]) box(g, u - 0.6, u + 0.6, FLOOR + y, FLOOR + y + 1.7, DEEP - 0.76, DEEP - 0.7, '#4a3c31');
  figure(f, -4.4, FLOOR, DEEP - 1.4, 2.4);
  figure(f, 4.4, FLOOR, DEEP - 1.4, 2.4);

  // Entablement, corniche et fronton.
  box(f, -HALF + 0.3, HALF - 0.3, SHAFT, SHAFT + 1, 0.3, DEEP, STONE);
  box(f, -HALF + 0.38, HALF - 0.38, SHAFT + 1, EAVE - 0.6, 0.38, DEEP, '#e4dac4');
  box(f, -HALF - 0.1, HALF + 0.1, EAVE - 0.6, EAVE - 0.35, -0.1, DEEP, STONE);
  box(f, -HALF - 0.4, HALF + 0.4, EAVE - 0.35, EAVE, -0.4, DEEP, STONE);
  for (let u = -HALF + 0.1; u < HALF; u += 0.62) box(f, u - 0.14, u + 0.14, EAVE - 0.85, EAVE - 0.6, 0, 0.38, STONE); // denticules
  const top = RIDGE + 0.35;
  const w = HALF + 0.4;
  const p = (u, y, v) => [u, y, -v];
  f.quad(p(-w, EAVE, 0.5), p(w, EAVE, 0.5), p(0, top - 0.4, 0.5), p(0, top - 0.4, 0.5), SHADE); // tympan
  for (const side of [-1, 1]) { // rampants
    const [a, b] = [side * w, 0];
    f.quad(p(a, EAVE, -0.4), p(b, top - 0.45, -0.4), p(b, top, -0.4), p(a, EAVE + 0.42, -0.4), STONE);
    f.quad(p(a, EAVE, -0.4), p(b, top - 0.45, -0.4), p(b, top - 0.45, 0.5), p(a, EAVE, 0.5), STONE);
    f.quad(p(a, EAVE + 0.42, -0.4), p(b, top, -0.4), p(b, top, DEEP + 0.4), p(a, EAVE + 0.42, DEEP + 0.4), '#b9bec2');
    f.quad(p(a, EAVE, -0.4), p(a, EAVE + 0.42, -0.4), p(a, EAVE + 0.42, DEEP), p(a, EAVE, DEEP), STONE);
  }
  // Relief sculpté : silhouettes simplifiées, plus hautes au centre.
  for (let i = -5; i <= 5; i += 1) {
    const u = i * 1.05;
    const tall = (top - 0.9 - EAVE) * (1 - Math.abs(u) / w) * (0.72 + 0.12 * ((i * i) % 3));
    box(f, u - 0.32, u + 0.32, EAVE + 0.05, EAVE + tall * 0.75, 0.18, 0.5, '#efe7d6');
    box(f, u - 0.15, u + 0.15, EAVE + tall * 0.75, EAVE + tall, 0.22, 0.5, '#efe7d6');
  }

  const group = new THREE.Group();
  group.add(f.mesh(), g.mesh());
  return group;
}
