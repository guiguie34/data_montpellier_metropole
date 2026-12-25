// Médiathèque Émile-Zola (P. Chemetov et B. Huidobro, 2000) : grande nef de verre au nord, mur clair percé de fentes au sud.
// Contour et orthophoto IGN, altitudes LiDAR HD, façades d'après photos de rue (Panoramax). u vers l'est, v vers l'avenue.
import { Atelier } from './atelier.js';

const [WALL, GLASS, STEEL, RUST] = ['#e6e2d8', '#b4c9d8', '#e6eaec', '#a58474'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.14 });
  const [w, e, s, n] = [-48.5, 50.8, -18.4, 19.4];
  a.volume([[w, s], [e, s], [e, n - 2.4], [w, n - 2.4]], 14.5, 42.4, WALL, { roof: false });
  a.box([1.15, 0.2], 101.6, 40, 42.4, 43, '#8f979b');
  a.box([1.15, 0.2], 99.4, 37.8, 43, 43.15, '#7b8488');
  a.box([1, -2.2], 62, 4, 43.1, 44.4, '#dfe5e6'); // lanterneau
  for (const u of [-30, 4, 27]) a.box([u, 14], 7.4, 5, 43.1, 44, '#5c7d86', { part: 'glass' });
  for (const u of [-35, 38]) a.box([u, -7.5], 5, 5, 43.1, 45.8, WALL);
  // Nord : rez-de-chaussée vitré en retrait, étages en encorbellement portés par des bras.
  a.curtain([e, n - 2.4], [w, n - 2.4], 16.6, 22.4, 26, 3, { glass: '#a9bfcb', frame: '#cfd5d8' });
  a.volume([[w, n - 2.4], [e, n - 2.4], [e, n], [w, n]], 22.8, 42.2, '#54707f', { roof: false, part: 'glass' });
  a.flat([[w, n - 2.4], [e, n - 2.4], [e, n], [w, n]], 22.8, '#b9bec0');
  a.curtain([e, n], [w, n], 22.8, 42.2, 40, 8, { glass: GLASS, frame: STEEL });
  a.curtain([e, n], [w, n], 24, 24.4, 40, 1, { glass: STEEL, frame: STEEL });
  for (let u = w + 4; u < e; u += 7.6) a.round([u, n - 1.2], [[0.38, 15.6], [0.38, 22.8]], '#c4c7c6', { sides: 8 });
  a.box([w + 6, n - 0.9], 12, 2.8, 16, 21.6, RUST).box([e - 5, n - 0.9], 10, 2.8, 16, 21.6, RUST);
  for (let k = 0; k < 6; k += 1) a.box([1, n + 0.4 + k * 0.4], 98, 0.42, 14.5, 17 - k * 0.17, '#cfc9bc');
  // Sud, est et ouest : panneaux clairs et fentes horizontales décalées.
  const slots = (long, row) => Array.from({ length: Math.floor(long / 5.2) }, (_, i) => 2.6 + i * 5.2 + ((row * 1.7) % 2.6)).filter((x) => x < long - 1.4);
  for (const [p, q] of [[[w, s], [e, s]], [[e, s], [e, n - 2.4]], [[w, n - 2.4], [w, s]]]) {
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    a.facade(p, q, 17, 42.4, WALL, {
      floors: [0, 1, 2, 3, 4, 5].map((k) => [5 + k * 3.4, 5.9 + k * 3.4, 1.9, slots(long, k), '']),
      shops: Array.from({ length: Math.floor(long / 6) }, (_, i) => ['S', i * 6 + 0.6, i * 6 + 5.6, 3.4]), bands: [4.2, 11.4, 18.2],
    });
  }
  a.box([2, s - 1.6], 24, 3, 20.6, 21, '#7fa7a4', { part: 'glass' }); // auvent du parvis
  return a.done();
}
