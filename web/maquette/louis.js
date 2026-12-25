// Statue équestre de Louis XIV, promenade du Peyrou (bronze de 1838, d'après celui de 1718).
// Socle, hauteurs et longueur du cheval mesurés sur le LiDAR HD de l'IGN ; postures d'après photo.
// Repère : +x vers l'arc de triomphe (le regard du roi), +z vers sa droite, y = altitude.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets, night, panel } from './monuments.js';

const TOP = 58.9; // dessus du piédestal
const MARBLE = '#e3ded4';
const BRONZE = '#66605a';
const DARK = '#514c47';

// Du sol au sommet : [altitude, demi-longueur, demi-largeur]
const PLINTH = [
  [51.6, 4.05, 3.25], [53.1, 4.05, 3.25], [53.1, 3.65, 2.85], [53.5, 3.65, 2.85], [53.5, 3.25, 2.45], [53.9, 3.25, 2.45],
  [53.9, 2.75, 1.95], [55.05, 2.75, 1.95], [55.2, 2.7, 1.9], [55.55, 2.42, 1.62],
  [57.75, 2.32, 1.52], [57.95, 2.42, 1.62], [58.2, 2.72, 1.92], [58.38, 2.72, 1.92], [58.5, 2.45, 1.65], [TOP, 2.4, 1.6], [TOP, 0, 0],
];

export function build() {
  const group = new THREE.Group();
  const marble = new Facets({ glow: 0.3 });
  const bronze = new Facets({ glow: 0.2 });
  pedestal(marble);
  horse(bronze);
  rider(bronze);
  group.add(marble.mesh(), bronze.mesh(), dedication());
  return group;
}

function pedestal(out) {
  const ring = ([y, l, w]) => [[l, y, w], [l, y, -w], [-l, y, -w], [-l, y, w]];
  for (let i = 1; i < PLINTH.length; i += 1) {
    const [low, high] = [ring(PLINTH[i - 1]), ring(PLINTH[i])];
    for (let k = 0; k < 4; k += 1) out.quad(low[k], low[(k + 1) % 4], high[(k + 1) % 4], high[k], MARBLE);
  }
}

/** Volume courbe le long d'une ligne ; chaque point : [x, y, z, demi-largeur (z), demi-épaisseur]. */
function flesh(out, line, color, { sides = 12, steps = 4, across = [0, 0, 1] } = {}) {
  const path = new THREE.CatmullRomCurve3(line.map((p) => new THREE.Vector3(p[0], p[1], p[2])), false, 'centripetal');
  const last = line.length - 1;
  const rings = Array.from({ length: last * steps + 1 }, (_, n) => {
    const t = n / (last * steps);
    const i = Math.min(last - 1, Math.floor(t * last));
    const f = THREE.MathUtils.smoothstep(t * last - i, 0, 1);
    const way = path.getTangent(t);
    const wide = new THREE.Vector3(...across).addScaledVector(way, -way.dot(new THREE.Vector3(...across))).normalize();
    const tall = way.clone().cross(wide);
    const size = (k) => line[i][k] + (line[i + 1][k] - line[i][k]) * f;
    return Array.from({ length: sides }, (__, k) => {
      const a = (k / sides) * 2 * Math.PI;
      return path.getPoint(t).addScaledVector(wide, Math.cos(a) * size(3)).addScaledVector(tall, Math.sin(a) * size(4)).toArray();
    });
  });
  for (let n = 1; n < rings.length; n += 1) {
    for (let k = 0; k < sides; k += 1) {
      const j = (k + 1) % sides;
      out.quad(rings[n - 1][k], rings[n - 1][j], rings[n][j], rings[n][k], color);
    }
  }
  for (const [end, way] of [[rings[0], -1], [rings.at(-1), 1]]) {
    for (let k = 1; k < sides - 1; k += 2) {
      const face = [end[0], end[k], end[k + 1], end[(k + 2) % sides]];
      out.quad(...(way > 0 ? face : face.reverse()), color);
    }
  }
}

function horse(out) {
  // Corps, encolure, tête
  flesh(out, [[-2.62, 61.45, 0, 0.2, 0.25], [-2.35, 61.5, 0, 0.52, 0.58], [-1.7, 61.55, 0, 0.64, 0.68], [-0.8, 61.42, 0, 0.62, 0.64],
    [0, 61.42, 0, 0.63, 0.7], [0.7, 61.55, 0, 0.58, 0.76], [1.12, 61.7, 0, 0.42, 0.55], [1.32, 61.75, 0, 0.16, 0.22]], BRONZE, { sides: 16 });
  flesh(out, [[0.45, 61.75, 0, 0.42, 0.62], [0.88, 62.35, 0, 0.32, 0.55], [1.12, 62.9, 0, 0.23, 0.42], [1.3, 63.3, 0, 0.19, 0.3], [1.5, 63.5, 0, 0.14, 0.16]], BRONZE);
  flesh(out, [[1.25, 63.42, 0, 0.12, 0.14], [1.45, 63.3, 0, 0.21, 0.29], [1.75, 62.98, 0, 0.17, 0.23], [2.0, 62.65, 0, 0.12, 0.15], [2.14, 62.48, 0, 0.13, 0.14], [2.2, 62.38, 0, 0.07, 0.07]], BRONZE);
  for (const s of [-1, 1]) flesh(out, [[1.33, 63.5, s * 0.1, 0.06, 0.05], [1.36, 63.68, s * 0.13, 0.06, 0.04], [1.42, 63.86, s * 0.12, 0.01, 0.01]], BRONZE, { sides: 6, steps: 2 });
  // Crinière et queue
  flesh(out, [[1.4, 63.62, 0, 0.07, 0.07], [0.98, 63.38, 0, 0.11, 0.13], [0.62, 62.88, 0.02, 0.13, 0.15], [0.3, 62.3, 0.02, 0.08, 0.08]], DARK, { sides: 8 });
  flesh(out, [[-2.45, 61.85, 0, 0.1, 0.1], [-2.85, 61.6, 0, 0.14, 0.13], [-3.02, 60.8, 0, 0.2, 0.18], [-3.05, 59.8, 0, 0.21, 0.17], [-3.18, 58.8, 0, 0.12, 0.1], [-3.28, 58.35, 0, 0.03, 0.03]], DARK, { sides: 10 });
  // Postérieurs, antérieur droit à l'appui, antérieur gauche levé
  const leg = (z, points) => flesh(out, points.map(([x, y, r, d = r]) => [x, y, z, r, d]), BRONZE, { sides: 10, steps: 3 });
  leg(0.34, [[-2.0, 61.6, 0.26, 0.45], [-1.95, 61.0, 0.25, 0.4], [-2.05, 60.45, 0.16, 0.22], [-2.28, 60.02, 0.11, 0.14], [-2.16, 59.4, 0.08], [-2.08, 59.12, 0.1], [-1.95, 58.98, 0.14, 0.12], [-1.93, 58.88, 0.15, 0.15]]);
  leg(-0.34, [[-1.9, 61.6, 0.26, 0.45], [-1.6, 61.0, 0.25, 0.4], [-1.5, 60.45, 0.16, 0.22], [-1.62, 60.02, 0.11, 0.14], [-1.38, 59.4, 0.08], [-1.28, 59.12, 0.1], [-1.15, 58.98, 0.14, 0.12], [-1.13, 58.88, 0.15, 0.15]]);
  leg(0.32, [[0.7, 61.5, 0.24, 0.36], [0.78, 60.9, 0.19, 0.25], [0.8, 60.3, 0.12, 0.13], [0.8, 60.1, 0.12, 0.13], [0.77, 59.45, 0.075], [0.8, 59.15, 0.1], [0.92, 58.98, 0.13, 0.12], [0.94, 58.88, 0.14, 0.15]]);
  leg(-0.32, [[0.75, 61.45, 0.24, 0.34], [1.25, 61.2, 0.18, 0.22], [1.75, 61.18, 0.13, 0.13], [1.93, 61.0, 0.12, 0.12], [1.9, 60.45, 0.075], [1.82, 60.15, 0.1], [1.66, 59.98, 0.12, 0.11], [1.56, 59.9, 0.13, 0.14]]);
  // Rênes
  for (const s of [-1, 1]) out.beam([1.98, 62.58, s * 0.14], [0.72, 62.62, s * 0.14 - 0.14], 0.03, 0.05, DARK);
}

function rider(out) {
  // Tapis de selle, tunique, buste cuirassé, cou, tête, couronne de laurier
  flesh(out, [[-0.95, 61.48, 0, 0.67, 0.7], [-0.4, 61.46, 0, 0.69, 0.74], [0.3, 61.5, 0, 0.69, 0.77]], DARK, { sides: 16, steps: 2 });
  flesh(out, [[-0.02, 62.05, 0, 0.5, 0.42], [-0.04, 62.35, 0, 0.4, 0.36], [-0.04, 62.65, 0, 0.32, 0.25], [0, 63.1, 0, 0.4, 0.3], [-0.02, 63.42, 0, 0.42, 0.24], [0, 63.58, 0, 0.18, 0.15], [0.02, 63.72, 0, 0.12, 0.12]], BRONZE);
  flesh(out, [[0.03, 63.68, 0, 0.1, 0.11], [0.05, 63.85, 0, 0.17, 0.19], [0.03, 64.05, 0, 0.19, 0.22], [0.02, 64.24, 0, 0.13, 0.15], [0.02, 64.3, 0, 0.04, 0.04]], BRONZE, { sides: 10 });
  flesh(out, [[-0.1, 63.55, 0, 0.22, 0.12], [-0.13, 63.85, 0, 0.25, 0.15], [-0.05, 64.08, 0, 0.23, 0.23], [0, 64.2, 0, 0.19, 0.22]], DARK, { sides: 10 });
  // Bras droit levé avec le bâton de commandement, bras gauche aux rênes
  const up = { sides: 8, across: [1, 0, 0] };
  flesh(out, [[-0.02, 63.38, 0.32, 0.17, 0.17], [0.12, 63.48, 0.62, 0.14, 0.14], [0.3, 63.68, 0.92, 0.11, 0.11], [0.52, 64.0, 1.16, 0.08, 0.08], [0.6, 64.14, 1.24, 0.09, 0.09], [0.64, 64.24, 1.28, 0.05, 0.05]], BRONZE, up);
  out.beam([0.52, 63.86, 1.2], [0.76, 64.66, 1.34], 0.07, 0.07, DARK);
  flesh(out, [[-0.02, 63.38, -0.32, 0.17, 0.17], [-0.02, 63.1, -0.56, 0.14, 0.14], [0.1, 62.75, -0.62, 0.11, 0.11], [0.45, 62.62, -0.42, 0.08, 0.08], [0.72, 62.62, -0.2, 0.08, 0.08]], BRONZE, up);
  // Jambes, sandales sans étriers
  for (const s of [-1, 1]) {
    flesh(out, [[0, 62.2, s * 0.35, 0.22, 0.24], [0.42, 62.02, s * 0.66, 0.18, 0.2], [0.68, 61.75, s * 0.76, 0.14, 0.15], [0.6, 61.3, s * 0.78, 0.13, 0.14], [0.52, 60.85, s * 0.78, 0.08, 0.09], [0.58, 60.7, s * 0.8, 0.09, 0.09], [0.88, 60.6, s * 0.84, 0.07, 0.05]], BRONZE, { sides: 8 });
  }
  // Manteau rejeté sur la croupe
  flesh(out, [[-0.05, 63.52, 0.02, 0.4, 0.14], [-0.3, 63.15, 0.05, 0.46, 0.12], [-0.5, 62.6, 0.1, 0.5, 0.13], [-0.85, 62.25, 0.14, 0.54, 0.1], [-1.35, 62.12, 0.16, 0.5, 0.06]], DARK);
}

/** Dédicace, sur la face tournée vers la ville. */
function dedication() {
  const plaque = panel(['LUDOVICO MAGNO', 'COMITIA OCCITANIÆ', 'INCOLUMI VOVERE', 'EX OCULIS SUBLATO', 'POSUERE', 'ANNO CIƆ IƆ CC XVIII'], 1.9, 1.5, { ground: '#ebe7df', ink: '#6f675a', detail: 200 });
  plaque.position.set(2.41, 56.7, 0);
  plaque.rotation.set(0, Math.PI / 2, 0);
  plaque.rotateX(-0.045); // le fût s'amincit vers le haut
  Object.assign(plaque.material, { emissiveMap: plaque.material.map, emissive: new THREE.Color('#ffd9a0') });
  plaque.onBeforeRender = () => { plaque.material.emissiveIntensity = night.value * 0.3; };
  return plaque;
}
