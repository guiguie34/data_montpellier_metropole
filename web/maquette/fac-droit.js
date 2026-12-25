// Faculté de droit, ancien couvent de la Visitation : cloître à arcades, ailes sur la rue de l'Université, grande aile couverte de zinc.
// Contour BD TOPO, altitudes LiDAR HD ; percements restitués, non relevés. u vers la rue de l'Université.
import { Atelier } from './atelier.js';

const [STONE, TILE, ZINC] = ['#e7dbbf', '#c99073', '#bcc2c3'];
/** Rangées de fenêtres : niveaux [bas, haut, largeur, options], une travée tous les `step` mètres. */
const rows = (levels, step, more = {}) => (long) => ({ floors: levels.map(([low, high, wide, options = '']) => [low, high, wide, Math.max(1, Math.round(long / step)), options]), ...more });

export function build() {
  const a = new Atelier({ glow: 0.3 });
  const G = 27.4;
  const face = rows([[1.2, 3.8, 1.3], [5.6, 8.4, 1.3, 'p'], [10, 12, 1.2]], 3.7, { bands: [4.7, 9.2] });
  const cloister = (long) => { const n = Math.floor(long / 3.6); const w = long / n; return { shops: Array.from({ length: n }, (_, i) => ['A', i * w + 0.5, (i + 1) * w - 0.5, 4]), floors: [[5.8, 8.2, 1.2, n], [9.8, 11.8, 1.1, n]], bands: [4.7] }; };
  a.range([-32, 29.6], [-31.4, -5.2], 10.8, 23.5, G, 41, 44, STONE, { tile: TILE, front: face, back: cloister });
  a.range([31, 21.4], [-32, 29.6].map((x, i) => (i ? 22 + 7.6 : x)), 10.5, 23.5, G - 1, 41, 44, STONE, { tile: TILE, front: face });
  a.range([5, 20], [5, -5.4], 8.2, 23.5, G, 41, 43.6, STONE, { tile: TILE });
  a.facade([-3.2, 18], [-3.2, -5], G + 0.4, 41, STONE, cloister(23));
  a.facade([-21, 18.4], [-3.2, 18.4], G + 0.4, 41, STONE, cloister(17.8));
  a.range([31.6, -4.4], [30.5, 21.3], 9.5, 23.5, G - 1, 42, 44.4, STONE, { tile: TILE, front: (l) => ({ ...face(l), shops: [['D', l / 2 - 1.5, l / 2 + 1.5, 4.4]] }), back: face });
  a.range([5, -5.4], [31.6, -4.4], 8, 23.5, G, 41, 43, STONE, { tile: TILE, front: face });
  a.range([-61, -36], [2.2, -36], 22, 23, 26.4, 40.6, 42.4, STONE, { tile: ZINC, front: rows([[1.4, 4.4, 1.8], [6, 8.8, 1.8], [10.2, 12.6, 1.8]], 4.2, { bands: [5.1, 9.4] }), back: face });
  a.volume([[-33, -14], [-3, -14], [-3, -5], [-33, -5]], 23.5, 33, STONE, { roof: ZINC });
  return a.done();
}
