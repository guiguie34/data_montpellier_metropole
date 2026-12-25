// Jardin des Plantes : orangerie de Delagardette, serre Martins et bassin aux lotus.
// Emprises (BD TOPO) et hauteurs (LiDAR HD de l'IGN) mesurées, façades d'après photos et ortho.
// Arbres et sol viennent des données. Repère : u vers l'est, v vers le nord, h altitude ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#e2d4b2';
const LIGHT = '#ece2c6';
const TILE = '#d49a78';
const GLASS = '#a9c4c4';
const PANE = '#4d5a5e';
const IRON = '#c3d2c4';
const WATER = '#6f8f7a';
const LILY = '#7ea35a';

// Orangerie : angle sud-ouest, direction de la façade, dimensions, sol devant et corniche.
const ORANGERY = { origin: [19.5, -81.1], angle: 14.6, long: 41.4, deep: 6.3, ground: 33.3, eave: 39.8, ridge: 41.2 };
// Serre Martins, adossée à son mur nord.
const SERRE = { origin: [-65.8, 69.2], angle: 0, long: 48, deep: 7.8, ground: 30.9, ridge: 39.2 };
const SHED = [[-52.5, 77.6], [-30.4, 77.8], [-30.4, 83.7], [-52.5, 83.1]];
// Bassin aux lotus, relevé sur l'ortho (mètres depuis `place`).
const POND = [[-39, 13], [-35.5, 15.5], [-30, 15], [-25, 12.2], [-19, 12.6], [-12.5, 11.5], [-9, 8], [-10, 4], [-15, 2], [-22, 2.8], [-28, 4], [-34, 5], [-38.5, 8.5]];
const POND_LEVEL = 31.1;

const at = (u, v, h) => [u, h, -v];

/** Repère d'un bâtiment : s le long de la façade sud, d vers le nord. */
function frame({ origin: [u, v], angle }) {
  const [c, s] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  return (x, d, h) => at(u + x * c - d * s, v + x * s + d * c, h);
}

/** Façade d'un rectangle : 0 sud, 1 est, 2 nord, 3 ouest ; `k` court de gauche à droite vu de dehors. */
function faces({ long, deep }, p) {
  return [
    { length: long, point: (k, h, out = 0) => p(k, -out, h) },
    { length: deep, point: (k, h, out = 0) => p(long + out, k, h) },
    { length: long, point: (k, h, out = 0) => p(long - k, deep + out, h) },
    { length: deep, point: (k, h, out = 0) => p(-out, deep - k, h) },
  ];
}

const rectangle = (shape, face, k0, k1, low, high, color, out = 0) =>
  shape.quad(face.point(k0, low, out), face.point(k1, low, out), face.point(k1, high, out), face.point(k0, high, out), color);

/** Grande baie en plein cintre : encadrement clair, vitrage sombre, petits bois. */
function arch(shape, face, k, low, wide, spring) {
  const half = wide / 2;
  const curve = (i, r) => [k - r * Math.cos((Math.PI * i) / 8), spring + r * Math.sin((Math.PI * i) / 8)];
  rectangle(shape, face, k - half, k + half, low, spring, PANE, 0.06);
  for (let i = 0; i < 8; i += 1) {
    const [a, b] = [curve(i, half), curve(i + 1, half)];
    shape.quad(face.point(k, spring, 0.06), face.point(...b, 0.06), face.point(...a, 0.06), face.point(...a, 0.06), PANE);
    shape.beam(face.point(...curve(i, half + 0.15), 0.1), face.point(...curve(i + 1, half + 0.15), 0.1), 0.2, 0.3, LIGHT);
  }
  for (const s of [-1, 1]) shape.beam(face.point(k + s * (half + 0.15), low, 0.1), face.point(k + s * (half + 0.15), spring, 0.1), 0.3, 0.2, LIGHT);
  for (const [a, b] of [[[k, low], [k, spring + half]], [[k - half, spring], [k + half, spring]], [[k - half, (low + spring) / 2], [k + half, (low + spring) / 2]]]) {
    shape.beam(face.point(...a, 0.09), face.point(...b, 0.09), 0.08, 0.08, IRON);
  }
}

function orangery(shape) {
  const { long, deep, ground, eave, ridge } = ORANGERY;
  const p = frame(ORANGERY);
  const sides = faces(ORANGERY, p);
  for (const face of sides) {
    rectangle(shape, face, 0, face.length, 30, eave, STONE);
    for (const [low, high, out] of [[ground, ground + 0.6, 0.12], [eave - 0.7, eave - 0.35, 0.15], [eave - 0.05, eave + 0.3, 0.35]]) {
      shape.beam(face.point(0, (low + high) / 2, out / 2), face.point(face.length, (low + high) / 2, out / 2), out, high - low, LIGHT);
    }
  }
  const bays = 11;
  for (let i = 0; i < bays; i += 1) arch(shape, sides[0], ((i + 0.5) * long) / bays, ground + 0.6, 2.4, ground + 3.8);
  for (const face of [sides[1], sides[3]]) arch(shape, face, deep / 2, ground + 0.6, 2.2, ground + 3.6);
  // Toit de tuiles à quatre pans.
  const [a, b, c, d] = [p(-0.3, -0.3, eave + 0.3), p(long + 0.3, -0.3, eave + 0.3), p(long + 0.3, deep + 0.3, eave + 0.3), p(-0.3, deep + 0.3, eave + 0.3)];
  const [w, e] = [p(deep / 2, deep / 2, ridge), p(long - deep / 2, deep / 2, ridge)];
  shape.quad(a, b, e, w, TILE);
  shape.quad(c, d, w, e, TILE);
  shape.quad(b, c, e, e, TILE);
  shape.quad(d, a, w, w, TILE);
}

/** Serre adossée : mur au nord, verrière courbe descendant vers le sud sur un muret. */
function greenhouse(stone, glass) {
  const { long, deep, ground, ridge } = SERRE;
  const p = frame(SERRE);
  const sill = ground + 0.9;
  const knee = ground + 2.4;
  // Profil de la verrière, du pied sud au faîte : [profondeur, altitude].
  const profile = [[0, sill], ...[0, 1, 2, 3, 4, 5, 6].map((i) => {
    const a = (i / 6) * (Math.PI / 2);
    return [(deep - 0.6) * (1 - Math.cos(a)), knee + (ridge - knee) * Math.sin(a)];
  })];
  const sides = faces(SERRE, p);
  rectangle(stone, sides[0], 0, long, 29.5, sill, STONE);
  rectangle(stone, sides[2], 0, long, 29.5, ridge + 0.2, STONE);
  stone.quad(p(0, deep - 0.6, ridge), p(long, deep - 0.6, ridge), p(long, deep, ridge + 0.2), p(0, deep, ridge + 0.2), LIGHT);
  const bays = 24;
  for (let i = 0; i + 1 < profile.length; i += 1) {
    const [[d0, h0], [d1, h1]] = [profile[i], profile[i + 1]];
    glass.quad(p(0, d0, h0), p(long, d0, h0), p(long, d1, h1), p(0, d1, h1), GLASS);
    for (let k = 0; k <= bays; k += 1) {
      const x = (k * long) / bays;
      glass.beam(p(x, d0 - 0.03, h0 + 0.04), p(x, d1 - 0.03, h1 + 0.04), 0.12, 0.12, IRON);
    }
    // Pignons vitrés, au-dessus du muret.
    glass.quad(p(long, d0, sill), p(long, d1, sill), p(long, d1, h1), p(long, d0, h0), GLASS);
    glass.quad(p(0, d1, sill), p(0, d0, sill), p(0, d0, h0), p(0, d1, h1), GLASS);
  }
  for (const i of [1, 4]) {
    const [d, h] = profile[i];
    glass.beam(p(0, d - 0.03, h + 0.05), p(long, d - 0.03, h + 0.05), 0.14, 0.14, IRON);
  }
  glass.beam(p(0, deep - 0.6, ridge + 0.1), p(long, deep - 0.6, ridge + 0.1), 0.3, 0.3, IRON);
  const [a, b, c, d] = [p(long, deep - 0.6, sill), p(long, deep, sill), p(long, deep, ridge), p(long, deep - 0.6, ridge)];
  glass.quad(a, b, c, d, GLASS);
  glass.quad(p(0, deep, sill), p(0, deep - 0.6, sill), p(0, deep - 0.6, ridge), p(0, deep, ridge), GLASS);
  for (const x of [0, long]) {
    const face = x ? sides[1] : sides[3];
    rectangle(stone, face, 0, deep, 29.5, sill, STONE);
  }
  // Remise au nord, toit plat brun.
  SHED.forEach((q, i) => {
    const r = SHED[(i + 1) % 4];
    stone.quad(at(...q, 29.5), at(...r, 29.5), at(...r, 35.6), at(...q, 35.6), STONE);
  });
  stone.quad(...SHED.map((q) => at(...q, 35.6)), '#9a7563');
}

/** Bassin aux lotus : margelle, plan d'eau et quelques touffes. */
function pond(stone, glass) {
  const middle = POND.reduce(([x, y], [u, v]) => [x + u / POND.length, y + v / POND.length], [0, 0]);
  const inset = ([u, v], k) => [middle[0] + (u - middle[0]) * k, middle[1] + (v - middle[1]) * k];
  POND.forEach((a, i) => {
    const b = POND[(i + 1) % POND.length];
    stone.beam(at(...a, POND_LEVEL - 0.3), at(...b, POND_LEVEL - 0.3), 0.6, 1, STONE);
    // Le contour tourne dans le sens horaire : sommets pris à rebours pour regarder le ciel.
    const centre = at(...middle, POND_LEVEL);
    glass.quad(centre, at(...b, POND_LEVEL), at(...a, POND_LEVEL), at(...a, POND_LEVEL), WATER);
  });
  for (let i = 0; i < POND.length; i += 1) {
    const [u, v] = inset(POND[i], i % 3 ? 0.66 : 0.4);
    const leaf = (k) => at(u + Math.cos(-k * 1.05) * 1.3, v + Math.sin(-k * 1.05) * 1.1, POND_LEVEL + 0.06);
    glass.quad(leaf(3), leaf(2), leaf(1), leaf(0), LILY);
    glass.quad(leaf(0), leaf(5), leaf(4), leaf(3), LILY);
  }
}

export function build() {
  const stone = new Facets({ stone: true, glow: 0.3 });
  const glass = new Facets({ glow: 0.1 });
  orangery(stone);
  greenhouse(stone, glass);
  pond(stone, glass);
  const group = new THREE.Group();
  group.add(stone.mesh(), glass.mesh());
  return group;
}
