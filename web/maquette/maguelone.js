// Cathédrale Saint-Pierre-et-Saint-Paul de Maguelone. Plan et hauteurs relevés sur le LiDAR HD et la BD TOPO
// de l'IGN, façades d'après les photos de Wikimedia Commons.
// Repère du relevé : u vers le chevet, v vers le nord, h altitude ; tout en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#eadfbe';
const PALE = '#efe9d8';
const DARKER = '#dccdaa';
const ROOF = '#cdc2a6';
const TILE = '#cf9f7c';
const MARBLE = '#f2efe6';
const SHADE = '#575044';
const BLUE = '#4f74a8';

const ORIGIN = [-9, -1]; // point `place` dans le repère du relevé
const FOOT = 8.8; // le sol est vers 10,2
const WEST = -31.7;
const EAST = 6.5;
const SOUTH = -8.6;
const NORTH = 8.6;
const EAVE = 25.9;
const RIDGE = 29.3;
const APSE = { u: 6.2, v: -0.3, r: 7, eave: 24.4, top: 27.6 };

const at = (u, v, h) => [u - ORIGIN[0], h, -(v - ORIGIN[1])];

/** Mur de a vers b, dehors à droite ; `ha`, `hb` : hauteur de l'arase à chaque bout. */
const wall = (s, a, b, low, ha, hb = ha, color = STONE) =>
  s.quad(at(...a, low), at(...b, low), at(...b, hb), at(...a, ha), color);

/** Volume droit sur un contour donné dans le sens trigonométrique, coiffé à plat. */
function block(s, ring, low, high, color = STONE, cap = ROOF) {
  ring.forEach((a, i) => wall(s, a, ring[(i + 1) % ring.length], low, high, high, color));
  for (let i = 1; i + 1 < ring.length; i += 1) {
    s.quad(at(...ring[0], high), at(...ring[i], high), at(...ring[i + 1], high), at(...ring[0], high), cap);
  }
}

const box = (s, u0, u1, v0, v1, low, high, color, cap) =>
  block(s, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], low, high, color, cap);

/**
 * Pan de mur percé d'une baie en arc brisé, avec ses ébrasements et son fond.
 * `face(x, h, d)` : point à l'abscisse x (vue de dehors, vers la droite), à la hauteur h, renfoncé de d.
 */
function bay(s, face, [left, right], [low, high], { x0, x1, sill, spring, apex, depth, back, color = STONE }) {
  const flat = (a, b, h0, h1, c = color, d = 0) => s.quad(face(a, h0, d), face(b, h0, d), face(b, h1, d), face(a, h1, d), c);
  const curve = (i) => {
    const k = i / 8;
    const side = 1 - Math.abs(2 * k - 1);
    return [x0 + (x1 - x0) * k, spring + (apex - spring) * Math.sin((side * Math.PI) / 2)];
  };
  flat(left, x0, low, high);
  flat(x1, right, low, high);
  if (sill > low) flat(x0, x1, low, sill);
  for (let i = 0; i < 8; i += 1) {
    const [a, ha] = curve(i);
    const [b, hb] = curve(i + 1);
    s.quad(face(a, ha, 0), face(b, hb, 0), face(b, high, 0), face(a, high, 0), color);
    s.quad(face(a, ha, depth), face(b, hb, depth), face(b, hb, 0), face(a, ha, 0), DARKER);
    if (back) s.quad(face(a, sill, depth), face(b, sill, depth), face(b, hb, depth), face(a, ha, depth), back);
  }
  s.quad(face(x0, sill, 0), face(x0, sill, depth), face(x0, spring, depth), face(x0, spring, 0), DARKER);
  s.quad(face(x1, sill, depth), face(x1, sill, 0), face(x1, spring, 0), face(x1, spring, depth), DARKER);
  s.quad(face(x0, sill, 0), face(x1, sill, 0), face(x1, sill, depth), face(x0, sill, depth), ROOF);
}

/** Petite fenêtre en plein cintre posée sur un mur : cadre clair et vitrail sombre. */
function slit(s, face, x, sill, wide, tall, glass = SHADE) {
  const arch = (w, h0, h1, d, color) => {
    s.quad(face(x - w / 2, h0, d), face(x + w / 2, h0, d), face(x + w / 2, h1, d), face(x - w / 2, h1, d), color);
    for (let i = 0; i < 4; i += 1) {
      const p = (k) => face(x - (Math.cos((k * Math.PI) / 4) * w) / 2, h1 + (Math.sin((k * Math.PI) / 4) * w) / 2, d);
      s.quad(face(x, h1, d), p(i + 1), p(i), face(x, h1, d), color);
    }
  };
  arch(wide + 0.6, sill - 0.3, sill + tall, -0.06, PALE);
  arch(wide, sill, sill + tall, -0.12, glass);
}

/** Façade ouest : travée du portail entre deux pilastres, sous un pignon bas. */
function front(s) {
  // Abscisse vue de dehors : du nord (-v) vers le sud.
  const face = (x, h, d = 0) => at(WEST + d, -x, h);
  bay(s, face, [-NORTH, -1.2], [FOOT, EAVE], { x0: -8, x1: -7.9, sill: FOOT, spring: FOOT, apex: FOOT, depth: 0, color: PALE });
  bay(s, face, [-1.2, 4.8], [FOOT, EAVE], { x0: -0.6, x1: 4.2, sill: FOOT, spring: 23.2, apex: 25.6, depth: 0.9, back: PALE, color: PALE });
  bay(s, face, [4.8, -SOUTH], [FOOT, EAVE], { x0: 6, x1: 7.4, sill: 17.4, spring: 19.3, apex: 20.1, depth: 0.7, back: SHADE });
  s.quad(face(-NORTH, EAVE), face(-SOUTH, EAVE), face(0, RIDGE + 0.3), face(0, RIDGE + 0.3), PALE);
  for (const [x, wide] of [[-1.3, 1.3], [4.9, 1.6]]) {
    box(s, WEST - 0.8, WEST, -x - wide / 2, -x + wide / 2, FOOT, 26.6, PALE);
  }
  // Portail de marbre : porte, linteau et tympan en plein cintre, au fond de la niche.
  const door = (x, h, d = 0) => face(x, h, 0.9 + d);
  slit(s, door, 1.8, 21.3, 0.8, 1.3, BLUE);
  const flat = (a, b, h0, h1, color, d) => s.quad(door(a, h0, d), door(b, h0, d), door(b, h1, d), door(a, h1, d), color);
  flat(-0.5, 4.1, FOOT, 14.3, MARBLE, -0.15);
  flat(0.65, 2.95, FOOT, 13.1, SHADE, -0.25);
  flat(-0.55, 4.15, 13.3, 14.1, MARBLE, -0.3);
  for (const [r, d, color] of [[2.3, -0.2, MARBLE], [1.6, -0.3, DARKER], [0.9, -0.4, MARBLE]]) {
    for (let i = 0; i < 8; i += 1) {
      const p = (k) => door(1.8 - Math.cos((k * Math.PI) / 8) * r, 14.3 + Math.sin((k * Math.PI) / 8) * r, d);
      s.quad(door(1.8, 14.3, d), p(i + 1), p(i), door(1.8, 14.3, d), color);
    }
  }
  box(s, WEST - 0.1, WEST + 0.7, -0.5, 0.5, RIDGE, RIDGE + 1.1, DARKER);
}

/** Nef : murs gouttereaux à contreforts plats et arase, toit de dalles à deux pentes. */
function nave(s) {
  wall(s, [WEST, SOUTH], [EAST, SOUTH], FOOT, EAVE);
  wall(s, [EAST, NORTH], [WEST, NORTH], FOOT, EAVE);
  s.quad(at(EAST, SOUTH, EAVE), at(EAST, NORTH, EAVE), at(EAST, 0, RIDGE), at(EAST, 0, RIDGE), STONE);
  s.quad(at(WEST, SOUTH, EAVE), at(EAST, SOUTH, EAVE), at(EAST, 0, RIDGE), at(WEST, 0, RIDGE), ROOF);
  s.quad(at(EAST, NORTH, EAVE), at(WEST, NORTH, EAVE), at(WEST, 0, RIDGE), at(EAST, 0, RIDGE), ROOF);
  // Parapet de la fortification, un peu en saillie.
  for (const v of [SOUTH, NORTH]) s.beam(at(WEST, v, EAVE), at(EAST, v, EAVE), 0.7, 0.55, DARKER);
  for (const u of [-31, -23, -14.6]) box(s, u, u + 1.6, SOUTH - 0.8, SOUTH, FOOT, 24.2, STONE);
  for (const u of [-31, -23, -15, -7.6]) box(s, u, u + 1.6, NORTH, NORTH + 0.8, FOOT, 24.2, STONE);
  const south = (x, h, d = 0) => at(x, SOUTH + d, h);
  const north = (x, h, d = 0) => at(-x, NORTH - d, h);
  for (const [x, sill] of [[-26.6, 20.6], [-18.5, 20.6], [2.5, 23.2]]) slit(s, south, x, sill, 0.9, 1.7, BLUE);
  for (const x of [26.6, 18.5, 10.5]) slit(s, north, x, 20.6, 0.9, 1.7);
}

/** Chevet : abside polygonale à pilastres sous un demi-cône de dalles. */
function apse(s) {
  const { u, v, r, eave, top } = APSE;
  const point = (i, more = 0) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 10;
    return [u + Math.cos(a) * (r + more), v + Math.sin(a) * (r + more)];
  };
  for (let i = 0; i < 10; i += 1) {
    const [a, b] = [point(i), point(i + 1)];
    wall(s, a, b, FOOT, eave);
    s.quad(at(...point(i, 0.35), eave), at(...point(i + 1, 0.35), eave), at(u, v, top), at(u, v, top), ROOF);
    s.beam(at(...point(i, 0.1), eave - 0.35), at(...point(i + 1, 0.1), eave - 0.35), 0.5, 0.6, DARKER);
  }
  for (const i of [1, 3, 5, 7, 9]) s.beam(at(...point(i, 0.1), FOOT), at(...point(i, 0.1), eave - 0.5), 0.9, 0.7, PALE);
  for (const i of [2, 5, 7]) {
    const [a, b] = [point(i), point(i + 1)];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const face = (x, h, d = 0) => {
      const k = x / long + 0.5;
      const mid = (i + 0.5) * (Math.PI / 10) - Math.PI / 2;
      return at(a[0] + (b[0] - a[0]) * k - Math.cos(mid) * d, a[1] + (b[1] - a[1]) * k - Math.sin(mid) * d, h);
    };
    slit(s, face, 0, 18.2, 0.8, 1.9, BLUE);
  }
}

/** Tour du bras nord et chapelles du bras sud. */
function arms(s) {
  box(s, -5.6, 6.2, 7.4, 13.4, FOOT, 30.2, STONE, TILE);
  const peak = at(0.3, 10.4, 32);
  const rim = [[-6, 7], [6.6, 7], [6.6, 13.8], [-6, 13.8]];
  rim.forEach((a, i) => s.quad(at(...a, 30.2), at(...rim[(i + 1) % 4], 30.2), peak, peak, TILE));
  const north = (x, h, d = 0) => at(-x, 13.4 - d, h);
  for (const x of [-3, 2.5]) slit(s, north, x, 26.6, 1, 1.5);
  box(s, -29.4, -12, NORTH + 0.8, 11.6, FOOT, 16.3, DARKER); // appentis bas du côté nord
  box(s, -14.2, -2.2, -15.2, SOUTH, FOOT, 19.2);
  box(s, -2.2, 6.8, -15.3, SOUTH, FOOT, 22.2);
  for (const u of [-14.4, -8.6, -2.8, 2, 5.8]) box(s, u, u + 1.2, -16, -15.2, FOOT, u < -3 ? 18.4 : 21.2);
  const south = (x, h, d = 0) => at(x, -15.3 + d, h);
  for (const [x, sill] of [[-11, 14.5], [-5, 14.5], [0.3, 17], [4, 17]]) slit(s, south, x, sill, 0.8, 1.4);
}

/** Ruine de la tour occidentale : pans de murs percés, arases inégales. */
function ruin(s) {
  const west = (x, h, d = 0) => at(-42.4 + d, -x, h);
  const south = (x, h, d = 0) => at(x, 1 + d, h);
  const hole = (face, span, x, sill, top) =>
    bay(s, face, span, [FOOT, top], { x0: x - 0.6, x1: x + 0.6, sill, spring: sill + 1.6, apex: sill + 2.2, depth: 1.6 });
  hole(west, [-13.6, -7], -10, 17.5, 23.6);
  hole(west, [-7, -1], -4, 20, 25.2);
  hole(south, [-42.4, -37], -39.6, 15.5, 25.2);
  hole(south, [-37, -32.4], -34.8, 19, 23.4);
  // Revers des deux murs et leurs arases.
  for (const [u0, u1, v0, v1, top] of [[-42.4, -40.8, 1, 7, 25.2], [-42.4, -40.8, 7, 13.6, 23.6], [-40.8, -37, 1, 2.2, 25.2], [-37, -32.4, 1, 2.2, 23.4]]) {
    s.quad(at(u0, v0, top), at(u1, v0, top), at(u1, v1, top), at(u0, v1, top), ROOF);
    if (u0 < -41) wall(s, [u1, v0], [u1, v1], FOOT, top);
    else wall(s, [u1, v1], [u0, v1], FOOT, top);
  }
  box(s, -40.8, -34, 12.2, 13.8, FOOT, 19, DARKER);
  for (const [u, v, top] of [[-43.2, 0.2, 24], [-43.2, 12.8, 22.4], [-33.6, 0.2, 21]]) box(s, u, u + 2, v, v + 2, FOOT, top, STONE);
}

export function build() {
  const s = new Facets({ stone: true, glow: 0.3 });
  nave(s);
  front(s);
  apse(s);
  arms(s);
  ruin(s);
  const group = new THREE.Group();
  group.add(s.mesh());
  return group;
}
