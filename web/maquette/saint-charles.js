// Site Saint-Charles, ancien hôpital général (XVIIe s.) : deux cours, longues ailes à trois niveaux et chapelle.
// Contour BD TOPO, altitudes LiDAR HD ; percements restitués (façades cachées par les arbres). +u vers la place Albert-Ier.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#ece1c8', '#c99073'];
/** Rangées de fenêtres : niveaux [bas, haut, largeur, options], une travée tous les `step` mètres. */
const rows = (levels, step, more = {}) => (long) => ({ floors: levels.map(([low, high, wide, options = '']) => [low, high, wide, Math.max(1, Math.round(long / step)), options]), ...more });

export function build() {
  const a = new Atelier({ glow: 0.28 });
  const G = 26;
  const face = rows([[1.2, 4, 1.4, 'a'], [5.8, 8.6, 1.35, 'p'], [10.2, 12.4, 1.3]], 5, { bands: [4.9] });
  const wing = (from, to, deep, front = face, back = face) => a.range(from, to, deep, 23.5, G, 40, 43.6, STONE, { tile: TILE, front, back });
  wing([-24.6, 58], [-24.6, -29], 14.4);
  wing([-28, -29], [35.8, -29.2], 13);
  wing([35.8, 58.8], [-28, 58.8], 12);
  wing([-10.4, 5.4], [20.8, 5.4], 17);
  wing([33.6, -16.4], [33.6, 5], 9.6);
  wing([34, 23], [34, 47], 10.6);
  // Chapelle.
  const chapel = [[20.8, 5.6], [51, 5.6], [51, 22.6], [20.8, 22.6]];
  a.volume(chapel, 23.5, 44.6, STONE, { roof: false }).hip([35.9, 14.1], 30.2, 17, 44.6, 49.6, TILE, { gable: true });
  a.facades(chapel, G, 44.6, STONE, (long) => (long > 20 ? { floors: [[8.4, 13.4, 1.9, 5, 'a']], bands: [16.4] } : null));
  a.volume([[51, 8], [53, 8], [53, 20.4], [51, 20.4]], 23.5, 45.6, STONE);
  a.facade([53, 8], [53, 20.4], G, 45.6, STONE, { floors: [[10, 14.6, 2, 1, 'aP'], [3.4, 6.4, 1.2, [2, 10.4], 'a']], shops: [['D', 4.8, 7.6, 5.6]], bands: [1, 8.4, 17.6], columns: { at: [0.7, 3.6, 8.8, 11.7], low: 1, high: 8.2 } });
  a.gable([53.1, 7.8], [53.1, 20.6], 45.6, 49.8, STONE, { depth: 2 });
  a.volume([[26, 12.4], [29.4, 12.4], [29.4, 15.8], [26, 15.8]], 48, 54.4, STONE, { roof: false }).hip([27.7, 14.1], 3.4, 3.4, 54.4, 57, '#8d9396');
  a.facades([[26, 12.4], [29.4, 12.4], [29.4, 15.8], [26, 15.8]], 49, 54.4, STONE, () => ({ floors: [[1.4, 4, 1.2, 1, 'a']] }));
  // Second ensemble, au sud-ouest.
  wing([-16.4, -29.4], [-95.6, -28], -0.001 + 11);
  wing([-36.2, -63.4], [-16.6, -63.4], 34);
  wing([-96, -28], [-96, -76], 17.6);
  return a.done();
}
