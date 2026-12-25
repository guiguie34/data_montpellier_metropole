// MO.CO. Panacée, ancien collège royal de médecine : îlot autour d'un grand patio planté.
// Contour BD TOPO, altitudes LiDAR HD ; percements restitués, non relevés. −v vers la rue de l'École-de-Pharmacie.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#ebe0c8', '#c98f70'];
/** Rangées de fenêtres : niveaux [bas, haut, largeur, options], une travée tous les `step` mètres. */
const rows = (levels, step, more = {}) => (long) => ({ floors: levels.map(([low, high, wide, options = '']) => [low, high, wide, Math.max(1, Math.round(long / step)), options]), ...more });

export function build() {
  const a = new Atelier({ glow: 0.28 });
  const face = rows([[1.2, 4, 1.35], [6, 8.4, 1.25, 'p']], 3.9, { bands: [5.2] });
  const patio = (long) => { const n = Math.round(long / 4.2); const w = long / n; return { shops: Array.from({ length: n }, (_, i) => ['S', i * w + 0.5, (i + 1) * w - 0.5, 3.8]), floors: [[6, 8.4, 1.3, n]], bands: [4.8] }; };
  a.range([-15.2, -5.4], [42.2, -5], 13, 38, 45.4, 55, 57.6, STONE, { tile: TILE, front: (l) => ({ ...face(l), shops: [['D', 26, 29, 4.4]] }), back: null });
  a.facade([20.6, 8], [-4.8, 8], 45.6, 55, STONE, patio(25.4));
  a.range([-18.8, 46], [-15.2, -5.4], 12, 38, 44.6, 55, 57.6, STONE, { tile: TILE, front: face });
  a.facade([-4.8, 8], [-4.8, 33.6], 45.6, 55, STONE, patio(25.6));
  a.range([30.5, 52.9], [-18.8, 46], 13.5, 36, 42, 55, 57.6, STONE, { tile: TILE, front: face });
  a.facade([-4.8, 33.6], [20.6, 33.6], 45.6, 55, STONE, patio(25.4));
  a.range([44.9, 1.6], [44.8, 21.3], 9, 37, 43.6, 54, 56, STONE, { tile: TILE, front: face });
  a.range([44.8, 21.3], [30.5, 52.9], 9, 36, 42, 54, 56, STONE, { tile: TILE, front: face });
  a.volume([[20.6, 6], [38, 4], [38, 20], [26, 47], [20.6, 40]], 38, 55.2, STONE, { roof: '#c3cacc' });
  a.facade([20.6, 33.6], [20.6, 8], 45.6, 55, STONE, patio(25.6));
  // Patio : pelouse et arbres bas.
  a.box([7.9, 20.8], 25, 25, 44, 45.7, '#8ea06b');
  for (const [u, v, r] of [[0, 14, 2.6], [15, 13, 3], [2, 28, 3.2], [16, 27, 2.8], [8, 21, 2.4]]) a.round([u, v], [[0.2, 45.6], [0.2, 48], [r, 49.2], [r * 1.1, 51], [r * 0.6, 53], [0, 53.8]], '#6f8a4d', { sides: 9, part: 'trim' });
  return a.done();
}
