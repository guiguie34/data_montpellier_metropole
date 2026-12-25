// Halles Laissac (2018) : halle ronde à seize pans, rez-de-chaussée vitré, brise-soleil, couronne de panneaux solaires et dôme bas.
// Contour BD TOPO, hauteurs LiDAR HD de l'IGN, façades d'après photos de rue. u vers l'est, v vers le nord, h altitude.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STEEL = '#8b8a89';
const SLAT = '#77767a';
const SHADE = '#3d3e42';
const GLASS = '#728794';
const AWNING = '#a86a58';
const SOLAR = '#53627c';
const RIB = '#c4c7ca';
const ROOF = '#cfd0cd';

const SIDES = 16;
const RADIUS = 20.2;
const DRUM = 9.6;
const FOOT = 27;
const STREET = 28.3;
const CANOPY = 31.3;
const TOP = 35.5;
const HUB = 37.2; // haut de la couronne
const EAVES = 39;
const APEX = 41;

const at = (k, r, h) => {
  const a = (2 * Math.PI * k) / SIDES;
  return [r * Math.cos(a), h, -r * Math.sin(a)];
};
/** Bande tout autour, entre deux cercles. */
const ring = (shape, k, r0, h0, r1, h1, color, pattern) =>
  shape.quad(at(k, r0, h0), at(k + 1, r0, h0), at(k + 1, r1, h1), at(k, r1, h1), color, pattern);

/** Un pan : vitrine et montants, auvent, brise-soleil à lames horizontales entre poteaux. */
function side(shape, k) {
  const wide = 2 * RADIUS * Math.sin(Math.PI / SIDES);
  const chord = RADIUS * Math.cos(Math.PI / SIDES);
  const a = (2 * Math.PI * (k + 0.5)) / SIDES;
  // s de 0 à 1 vers la droite vu de dehors, d en saillie.
  const p = (s, h, d = 0) => {
    const along = (s - 0.5) * wide;
    return [(chord + d) * Math.cos(a) - along * Math.sin(a), h, -((chord + d) * Math.sin(a) + along * Math.cos(a))];
  };
  const panel = (s0, s1, h0, h1, d, color) => shape.quad(p(s0, h0, d), p(s1, h0, d), p(s1, h1, d), p(s0, h1, d), color);
  const entry = k % 4 === 1;
  panel(0, 1, FOOT, CANOPY, -0.4, GLASS);
  for (let i = 1; i < 6; i += 1) panel(i / 6 - 0.006, i / 6 + 0.006, FOOT, CANOPY, -0.36, STEEL);
  panel(0, 1, STREET + 2.3, STREET + 2.4, -0.35, STEEL);
  if (entry) panel(0.34, 0.66, STREET, STREET + 2.3, -0.34, SHADE);
  // Auvent : devant, dessus, dessous.
  const out = entry ? 1.5 : 0.7;
  panel(0, 1, CANOPY, CANOPY + 0.45, out, AWNING);
  shape.quad(p(0, CANOPY + 0.45, out), p(1, CANOPY + 0.45, out), p(1, CANOPY + 0.6, -0.4), p(0, CANOPY + 0.6, -0.4), SHADE);
  shape.quad(p(0, CANOPY, -0.4), p(1, CANOPY, -0.4), p(1, CANOPY, out), p(0, CANOPY, out), SHADE);
  panel(0, 1, CANOPY + 0.6, TOP, -0.25, SHADE);
  for (const [s0, s1] of [[0.03, 0.485], [0.515, 0.97]]) {
    for (let h = CANOPY + 0.8; h < TOP - 0.35; h += 0.27) {
      shape.quad(p(s0, h, 0), p(s1, h, 0), p(s1, h + 0.15, -0.14), p(s0, h + 0.15, -0.14), SLAT);
    }
  }
  for (const s of [0, 0.5]) shape.beam(p(s, s ? CANOPY + 0.5 : FOOT, 0.02), p(s, TOP + 0.15, 0.02), 0.22, 0.3, STEEL);
  shape.beam(p(0, TOP, 0.05), p(1, TOP, 0.05), 0.45, 0.3, STEEL);
}

/** Couronne de panneaux, tambour vitré et dôme. */
function roof(shape, k) {
  ring(shape, k, RADIUS, TOP + 0.15, DRUM, HUB, SOLAR, ['seats', 1.1]);
  shape.beam(at(k, RADIUS, TOP + 0.2), at(k, DRUM, HUB + 0.05), 0.35, 0.15, RIB);
  for (const t of [0.36, 0.68]) {
    const [r, h] = [RADIUS + (DRUM - RADIUS) * t, TOP + 0.2 + (HUB - TOP - 0.15) * t];
    shape.beam(at(k, r, h), at(k + 1, r, h), 0.14, 0.08, RIB);
  }
  ring(shape, k, DRUM, HUB, DRUM, EAVES - 0.25, GLASS);
  shape.beam(at(k, DRUM, HUB), at(k, DRUM, EAVES), 0.2, 0.2, STEEL);
  ring(shape, k, DRUM, EAVES - 0.25, DRUM + 0.3, EAVES - 0.25, STEEL);
  ring(shape, k, DRUM + 0.3, EAVES - 0.25, DRUM + 0.3, EAVES, ROOF);
  ring(shape, k, DRUM + 0.3, EAVES, DRUM * 0.55, APEX - 0.6, ROOF);
  ring(shape, k, DRUM * 0.55, APEX - 0.6, 0, APEX, ROOF);
  shape.beam(at(k, DRUM + 0.3, EAVES + 0.03), at(k, DRUM * 0.55, APEX - 0.55), 0.14, 0.08, RIB);
}

export function build() {
  const shape = new Facets({ glow: 0.25 });
  for (let k = 0; k < SIDES; k += 1) {
    side(shape, k);
    roof(shape, k);
  }
  const group = new THREE.Group();
  group.add(shape.mesh());
  return group;
}
