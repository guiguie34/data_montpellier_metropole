// Halle Tropisme, ancienne halle mécanique de l'École d'infanterie : quatre nefs à toits clairs.
// Contour et orthophoto IGN, altitudes LiDAR HD ; percements supposés (halle non visible des rues). u en travers des nefs, v le long.
import { Atelier } from './atelier.js';

const [WALL, ROOF] = ['#e2dccf', '#dcdedc'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.22 });
  const [w, e, s, n, G] = [-27.3, 31.5, -32.1, 34.9, 43.5];
  a.volume([[w, s], [e, s], [e, n], [w, n]], 41.5, 48.2, WALL, { roof: false });
  const bay = (e - w) / 4;
  for (let k = 0; k < 4; k += 1) {
    const u = w + (k + 0.5) * bay;
    a.hip([u, (s + n) / 2], n - s, bay, 48.2, 51.8, ROOF, { turn: 90, gable: true, over: 0.02 });
    for (const [p, q] of [[[u - bay / 2, s], [u + bay / 2, s]], [[u + bay / 2, n], [u - bay / 2, n]]]) {
      a.facade(p, q, G, 48.2, WALL, { shops: [['S', 0.8, 3.8, 3.6], [k % 2 ? 'S' : 'D', 5.2, 9.4, 4], ['S', 10.8, 13.8, 3.6]], bands: [] });
    }
    for (let v = -27; v < 33; v += 5) for (const side of [-1, 1]) a.box([u + side * 3.4, v], 0.9, 2.2, 49.6, 50.6, '#b9cfd6', { part: 'glass' });
  }
  a.facade([w, n], [w, s], G, 48.2, WALL, { floors: [[1.2, 3.6, 2.2, 14]], bands: [] });
  a.facade([e, s], [e, n], G, 48.2, WALL, { floors: [[1.2, 3.6, 2.2, 14]], bands: [] });
  for (const [v0, v1] of [[3.3, 15], [-12, -3.4]]) a.volume([[-29.8, v0], [w, v0], [w, v1], [-29.8, v1]], 41.5, 48.2, '#cfc8b8', { roof: ROOF });
  a.volume([[0.9, -41.6], [7.7, -41.6], [7.7, s], [0.9, s]], 41.5, 46, '#c0a78f', { roof: '#c9c6bd' }); // terrasse du bar
  for (let k = 0; k < 6; k += 1) a.box([12 + k * 3.2, -38], 2.2, 2.2, 45.6, 45.75, ['#d9a441', '#c96f4a', '#e6dcc4'][k % 3]).box([12 + k * 3.2, -38], 0.1, 0.1, 42.5, 45.6, '#666');
  return a.done();
}
