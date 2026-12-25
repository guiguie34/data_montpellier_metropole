// Préfecture de l'Hérault : l'attique, l'horloge et le lanternon du pavillon central, la grille du jardin.
// Murs et toits viennent des données, habillés par facades.js ; ce module ajoute ce qui les couronne.
// Hauteurs : LiDAR HD ; ornements : photos de rue de 2024, figures sculptées simplifiées.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STREET = 47.5;
const EDGE = 61.9; // haut du mur du corps central
const ATTIC = 66.4; // haut de l'attique
const HALF = 7.9;
const STONE = '#dfd1b0';
const PALE = '#e8dcc0';

function box(f, u0, u1, y0, y1, v0, v1, color) {
  const p = (u, y, v) => [u, y, -v];
  f.quad(p(u0, y0, v0), p(u1, y0, v0), p(u1, y1, v0), p(u0, y1, v0), color);
  f.quad(p(u1, y0, v1), p(u0, y0, v1), p(u0, y1, v1), p(u1, y1, v1), color);
  f.quad(p(u0, y0, v1), p(u0, y0, v0), p(u0, y1, v0), p(u0, y1, v1), color);
  f.quad(p(u1, y0, v0), p(u1, y0, v1), p(u1, y1, v1), p(u1, y1, v0), color);
  f.quad(p(u0, y1, v0), p(u1, y1, v0), p(u1, y1, v1), p(u0, y1, v1), color);
}

/** Disque face à la place. */
function disc(f, u, y, v, radius, color, from = 0) {
  const n = 24;
  const at = (i, r) => [u + Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r, -v];
  for (let i = 0; i < n; i += 1) f.quad(at(i, from), at(i, radius), at(i + 1, radius), at(i + 1, from), color);
}

export function build() {
  const f = new Facets({ stone: true, glow: 0.3 });
  const g = new Facets({ glow: 0.12 });
  const clock = new Facets({ glow: 0.8 });

  // Attique devant celui des données : piédestaux, deux petites fenêtres, corniche.
  box(f, -HALF, HALF, EDGE, ATTIC, 0.35, 0.9, STONE);
  box(f, -HALF - 0.25, HALF + 0.25, ATTIC - 0.35, ATTIC, 0, 0.9, PALE);
  for (const u of [-7.4, -4.3, 4.3, 7.4]) box(f, u - 0.42, u + 0.42, EDGE, ATTIC - 0.35, 0.1, 0.4, PALE);
  for (const u of [-5.85, 5.85]) {
    box(f, u - 0.85, u + 0.85, EDGE + 1, ATTIC - 0.7, 0.22, 0.4, PALE);
    box(g, u - 0.55, u + 0.55, EDGE + 1.3, ATTIC - 1, 0.18, 0.24, '#343b41');
  }

  // Horloge, encadrée de deux figures assises.
  const dial = EDGE + 2.5;
  box(f, -2.9, 2.9, EDGE, EDGE + 0.7, -0.25, 0.4, PALE);
  disc(f, 0, dial, -0.02, 1.5, PALE, 1.12);
  for (let i = 0; i < 24; i += 1) {
    const [a, b] = [i, i + 1].map((k) => (k / 24) * Math.PI * 2);
    f.quad([Math.cos(a) * 1.5, dial + Math.sin(a) * 1.5, 0.02], [Math.cos(b) * 1.5, dial + Math.sin(b) * 1.5, 0.02], [Math.cos(b) * 1.5, dial + Math.sin(b) * 1.5, -0.4], [Math.cos(a) * 1.5, dial + Math.sin(a) * 1.5, -0.4], STONE);
  }
  disc(clock, 0, dial, 0, 1.12, '#f4f1e6');
  for (let i = 0; i < 12; i += 1) {
    const a = (i / 6) * Math.PI;
    g.beam([Math.cos(a) * 0.82, dial + Math.sin(a) * 0.82, 0.04], [Math.cos(a) * 1.02, dial + Math.sin(a) * 1.02, 0.04], 0.07, 0.03, '#23262a');
  }
  g.beam([0, dial, 0.06], [0.42, dial + 0.42, 0.06], 0.09, 0.03, '#23262a');
  g.beam([0, dial, 0.07], [-0.1, dial + 0.88, 0.07], 0.06, 0.03, '#23262a');
  for (const side of [-1, 1]) {
    box(f, side * 2.3 - 0.45, side * 2.3 + 0.45, EDGE + 0.7, EDGE + 1.7, -0.2, 0.4, PALE);
    box(f, side * 2.15 - 0.3, side * 2.15 + 0.3, EDGE + 1.7, EDGE + 2.7, -0.1, 0.4, PALE);
    box(f, side * 2.1 - 0.17, side * 2.1 + 0.17, EDGE + 2.7, EDGE + 3.15, -0.05, 0.3, PALE);
  }

  // Lucarne de pierre au-dessus de l'horloge, épaulée de volutes, sous un fronton cintré.
  box(f, -2, 2, ATTIC, ATTIC + 3.4, 0.2, 1.5, STONE);
  box(g, -0.7, 0.7, ATTIC + 0.5, ATTIC + 2.7, 0.14, 0.2, '#343b41');
  for (const u of [-1.55, 1.55]) box(f, u - 0.28, u + 0.28, ATTIC, ATTIC + 3.1, 0, 0.3, PALE);
  box(f, -2.25, 2.25, ATTIC + 3.1, ATTIC + 3.4, -0.1, 1.5, PALE);
  const bow = (i, r) => [Math.cos((i / 10) * Math.PI) * 2.2 * r, ATTIC + 3.4 + Math.sin((i / 10) * Math.PI) * 1.3 * r];
  for (let i = 0; i < 10; i += 1) {
    const [[xa, ya], [xb, yb]] = [bow(i, 1), bow(i + 1, 1)];
    f.quad([xa, ATTIC + 3.4, 0.05], [xa, ya, 0.05], [xb, yb, 0.05], [xb, ATTIC + 3.4, 0.05], PALE);
    f.quad([xa, ya, 0.05], [xb, yb, 0.05], [xb, yb, -1.5], [xa, ya, -1.5], STONE);
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 5; i += 1) box(f, side * (2.2 + i * 0.36) - 0.2, side * (2.2 + i * 0.36) + 0.2, ATTIC, ATTIC + 2.4 * (1 - i / 5) ** 1.6 + 0.25, 0.25, 0.9, PALE);
  }

  // Balcon d'honneur et drapeau.
  box(f, -2.9, 2.9, STREET + 7.1, STREET + 7.4, -1.5, 0, PALE);
  for (const u of [-2.4, 2.4]) box(f, u - 0.3, u + 0.3, STREET + 5.8, STREET + 7.1, -1.1, 0, PALE);
  box(f, -2.9, 2.9, STREET + 8.2, STREET + 8.4, -1.5, -1.2, PALE);
  for (let u = -2.75; u < 2.9; u += 0.36) box(f, u - 0.08, u + 0.08, STREET + 7.4, STREET + 8.2, -1.45, -1.27, PALE);
  g.beam([0.6, STREET + 8.4, 1.4], [0.9, STREET + 12.4, 3], 0.07, 0.07, '#e8e4da');
  ['#2a3f8f', '#f2f2f0', '#c8323a'].forEach((color, i) => {
    const [a, b] = [0.88 + i * 0.12, 0.88 + (i + 1) * 0.12].map((u) => u);
    g.quad([a, STREET + 9.9, 2.95 - i * 0.16], [b, STREET + 9.8, 2.79 - i * 0.16], [b, STREET + 12.1, 2.79 - i * 0.16], [a, STREET + 12.2, 2.95 - i * 0.16], color);
  });

  // Grille du jardin sur son muret, entre deux piles au portail.
  const line = -11.6;
  for (const [a, b] of [[-26, -2.6], [2.6, 25]]) {
    box(f, a, b, STREET - 1.5, STREET + 0.75, line - 0.25, line + 0.25, PALE);
    for (const y of [1, 2.5]) box(g, a, b, STREET + y, STREET + y + 0.06, line - 0.03, line + 0.03, '#51665a');
    for (let u = a + 0.2; u < b; u += 0.42) g.quad([u - 0.03, STREET + 0.75, -line], [u + 0.03, STREET + 0.75, -line], [u + 0.03, STREET + 2.85, -line], [u - 0.03, STREET + 2.85, -line], '#51665a');
  }
  for (const u of [-2.6, 2.6]) {
    box(g, u - 0.22, u + 0.22, STREET - 1, STREET + 3.1, line - 0.22, line + 0.22, '#51665a');
    box(g, u - 0.3, u + 0.3, STREET + 3.1, STREET + 3.3, line - 0.3, line + 0.3, '#64796c');
  }

  const group = new THREE.Group();
  group.add(f.mesh(), g.mesh(), clock.mesh());
  return group;
}
