// Hôtel des Trésoriers de France, Musée languedocien : ailes autour d'une cour à colonnades superposées.
// Contour BD TOPO, altitudes LiDAR HD ; façades restituées, non relevées (cour invisible de la rue). +u vers la rue Jacques-Cœur.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#e5d9bc', '#c99073'];
/** Rangées de fenêtres : niveaux [bas, haut, largeur, options], une travée tous les `step` mètres. */
const rows = (levels, step, more = {}) => (long) => ({ floors: levels.map(([low, high, wide, options = '']) => [low, high, wide, Math.max(1, Math.round(long / step)), options]), ...more });

export function build() {
  const a = new Atelier({ glow: 0.3 });
  const G = 38.4;
  const street = rows([[5, 8.2, 1.3, 'pb'], [9.8, 12.8, 1.3, 'pg'], [14.4, 16.4, 1.1]], 3.6, { bands: [4.3, 9, 13.8] });
  const court = rows([[1, 3.6, 1.4, 'a'], [5.4, 8.4, 1.3, 'P'], [10, 12.8, 1.2, 'p']], 3.6, { bands: [4.4, 9.2] });
  // Rue Jacques-Cœur : corps nord élevé, puis aile basse en terrasse.
  a.range([12, 3], [9.8, 23.2], 10.4, 35, G, 56.4, 58.6, STONE, { tile: TILE, front: street });
  a.volume([[0.6, -15.2], [11.7, -16.4], [12, 3], [0.6, 3]], 35, 46.6, STONE, { roof: '#c4c2ba' });
  a.facade([11.7, -16.4], [12, 3], G, 46.6, STONE, { floors: [[5, 7.6, 1.3, 5, 'pg']], shops: [['A', 1.2, 4.2, 3.8], ['A', 5, 8, 3.8], ['D', 8.6, 11, 4.2], ['A', 11.8, 14.8, 3.8], ['A', 15.6, 18.6, 3.8]], bands: [4.4] });
  // Ailes de la cour.
  a.range([-6.2, 19.2], [-6.2, -9.8], 7, 35, G + 0.6, 57, 59.2, STONE, { tile: TILE });
  a.range([-6.3, 18.6], [-24.8, 17.8], 10.6, 35, G, 56.4, 58.4, STONE, { tile: TILE, front: street, back: court });
  a.range([-24.8, 17.8], [-25, -4], 9, 35, G, 56.4, 58.4, STONE, { tile: TILE, front: street, back: court });
  a.volume([[-16, -4], [-6.2, -4], [-6.2, -3.4], [-16, -3.4]], 35, 45, STONE);
  // Escalier d'honneur ouvert : trois arcs et deux ordres de colonnes.
  a.facade([-6.2, 7.2], [-6.2, -3.4], G + 0.6, 57, STONE, { shops: [['A', 0.8, 3.4, 4.6], ['A', 4, 6.6, 4.8], ['A', 7.2, 9.8, 4.6]], floors: [[6.2, 10.6, 2, 3, 'ag'], [13, 15.6, 1.5, 3, 'p']], bands: [5.4, 11.8], columns: { at: [0.4, 3.7, 6.9, 10.2], low: 0.2, high: 5.3 } });
  for (const v of [6.8, 3.5, 0.3, -3]) a.column([-6.9, v], G + 6.1, G + 12.2, 0.32, STONE);
  a.box([-6.9, 1.9], 1, 11, G + 12.2, G + 12.8, STONE);
  a.range([-24.8, -4], [-18, -12.6], 7, 35, G + 1, 56, 58, STONE, { tile: TILE });
  return a.done();
}
