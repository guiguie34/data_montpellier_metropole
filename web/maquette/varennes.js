// Hôtel de Varennes et place Pétrarque : deux îlots d'hôtels médiévaux remaniés aux XVIIe et XVIIIe siècles.
// Contours BD TOPO, altitudes LiDAR HD ; percements restitués, non relevés (ruelles sans prise de vue proche).
import { Atelier } from './atelier.js';

const [STONE, PALE, TILE] = ['#e3d6b7', '#ebe1ca', '#c99073'];
/** Rangées de fenêtres : niveaux [bas, haut, largeur, options], une travée tous les `step` mètres. */
const rows = (levels, step, more = {}) => (long) => ({ floors: levels.map(([low, high, wide, options = '']) => [low, high, wide, Math.max(1, Math.round(long / step)), options]), ...more });

export function build() {
  const a = new Atelier({ glow: 0.32 });
  const face = rows([[5, 8.2, 1.35, 'pg'], [9.9, 12.8, 1.3, 'pv'], [14.4, 16.2, 1.1]], 3.5, { bands: [4.3, 9.2] });
  const court = rows([[1, 3.4, 1.2], [5, 8, 1.2, 'p'], [10, 12.6, 1.2]], 3.6);
  // Hôtel de Varennes : façade sur la place, porche et arcs gothiques au rez-de-chaussée.
  const front = (long) => ({ ...face(long), shops: [['A', 1.6, 4.8, 3.9], ['A', 5.8, 9, 3.9], ['D', long / 2 - 1.3, long / 2 + 1.3, 4], ['A', long - 9.2, long - 6, 3.9], ['A', long - 5, long - 1.8, 3.9]] });
  a.range([-12.1, 18.4], [-2.2, -3.2], 9, 39, 42.2, 59.4, 61.8, STONE, { tile: TILE, front, back: court });
  a.range([8.7, 30.1], [-12.1, 18.4], 8, 39, 43.2, 59.4, 61.6, STONE, { tile: TILE, front: face, back: court });
  a.range([23, 14.4], [8.7, 30.1], 7.5, 39, 43, 58.6, 60.8, STONE, { tile: TILE });
  a.range([-2.2, -3.2], [17.7, 9], 6.5, 39, 42.4, 58.8, 60.8, STONE, { tile: TILE });
  // Îlot voisin, le long de la rue.
  a.range([-2.2, -3.2], [10.2, -24.1], 9, 38.5, 41.6, 58, 60.2, PALE, { tile: TILE, front: face, back: court });
  a.range([10.2, -24.1], [16.8, -41.5], 9, 38, 40.8, 58, 60.2, PALE, { tile: TILE, front: face, back: court });
  a.range([16.8, -41.5], [30.1, -42.9], 9, 38, 40.6, 57.6, 59.6, PALE, { tile: TILE, front: face });
  a.range([30.1, -42.9], [32.4, -15.9], 8, 38, 41, 57, 59, PALE, { tile: TILE, back: court });
  a.range([32.4, -15.9], [30.2, 5.6], 9, 38, 41.4, 57, 59, PALE, { tile: TILE, back: court });
  a.range([30.2, 5.6], [17.7, 9.6], 8, 38, 42, 57, 59, PALE, { tile: TILE });
  a.range([12, -17], [28, -13], 6, 38, 41.4, 57, 58.8, PALE, { tile: TILE });
  // Côté ouest de la place.
  a.range([-8.9, -15.9], [-21.6, 12.8], 9, 39, 42.4, 60, 62, PALE, { tile: TILE, front: face });
  a.range([-26.7, -21], [-8.9, -15.9], 8, 39, 42.2, 59, 60.8, PALE, { tile: TILE, front: face });
  a.range([-21.6, 12.8], [-33.3, 6.6], 8, 39, 43, 60, 62, PALE, { tile: TILE, front: face });
  a.range([-33.3, 6.6], [-33.3, -14.4], 7, 39, 43, 59, 61, PALE, { tile: TILE, front: face });
  return a.done();
}
