// L'Atrium, bibliothèque de l'université Paul-Valéry (SCAU et Coste, 2024) : quatre plateaux ceints de larges visières claires.
// Contour IGN, altitudes et patios LiDAR HD, façade sur la route de Mende d'après photos de rue (Panoramax).
import { Atelier } from './atelier.js';

const [VISOR, PANEL, GLASS] = ['#e4e2dc', '#a9a7aa', '#a3bcc4'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.12 });
  // Quatre corps autour de deux patios ouverts sur le ciel.
  const [w, e, s, n] = [-31.1, 16.4, -71.4, 14.2];
  const slab = (grow) => [
    [[w - grow, s - grow], [-6, s - grow], [-6, n + grow], [w - grow, n + grow]], [[9.6, s - grow], [e + grow, s - grow], [e + grow, n + grow], [9.6, n + grow]],
    [[-6, -61.5], [9.6, -61.5], [9.6, -34], [-6, -34]], [[-6, -9.5], [9.6, -9.5], [9.6, 1], [-6, 1]],
  ];
  slab(0).forEach((plan) => a.volume(plan, 46, 69.4, '#c9c8c8', { roof: '#d8d6cf' }));
  a.volume([[-6, s], [9.6, s], [9.6, -61.5], [-6, -61.5]], 46, 55.8, '#c9c8c8', { roof: '#c4c0b4' });
  const G = 48.6;
  const levels = [[G, 54.6], [55.9, 59.2], [60.5, 63.8], [65.1, 68.2]];
  const sides = [[[w, n], [w, s]], [[w, s], [-6, s]], [[9.6, s], [e, s]], [[e, s], [e, n]], [[e, n], [9.6, n]], [[-6, n], [w, n]]];
  for (const [from, to] of sides) {
    const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const [x, y] = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
    const turn = Math.atan2(y, x) * 57.29578;
    const at = (d, out) => [from[0] + x * d + y * out, from[1] + y * d - x * out];
    levels.forEach(([low, high], k) => {
      a.curtain(from, to, low, high, Math.round(long / 1.5), k ? 1 : 3, { glass: GLASS, frame: '#8d8f92', wide: 0.08 });
      for (let d = 1.2 + k; d < long - 1; d += 2.6 + ((d * 7 + k * 3) % 5) * 0.7) a.box(at(d, 0.3), 0.75, 0.2, low, high, PANEL, { turn });
      a.box(at(long / 2, 0.85), long + 2.6, 1.8, high, high + 1.3, VISOR, { turn, part: 'wall' }); // visière
    });
  }
  // Rampe d'accès blanche le long de la route.
  for (let i = 0; i < 18; i += 1) a.box([w - 3.2, -30 - i * 1.5], 0.3, 1.55, 47.5, 49 + Math.min(1, i / 12) ** 2 * 3.6, '#f2f1ec', { part: 'wall' });
  a.volume([[w - 3.4, -57], [w, -57], [w, -48], [w - 3.4, -48]], 46, 52.6, '#d9d8d4');
  for (const [u, v, l, d] of [[-21, -15, 7, 11], [-22, -52, 6, 14], [13, -45, 4, 12]]) a.box([u, v], l, d, 69.4, 70.9, '#b7b9b9');
  for (let i = 0; i < 6; i += 1) a.box([-14, -64 + i * 12], 5, 7, 69.45, 69.9, '#4b6076');
  return a.done();
}
