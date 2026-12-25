// Église Saint-Mathieu, ancienne chapelle des Dominicains (XVIIe s.) : nef unique à chapelles, façade sobre sur la rue.
// Contour BD TOPO, altitudes LiDAR HD ; percements restitués, non relevés (ruelles sans prise de vue proche).
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#e3d6b6', '#c99073'];

export function build() {
  const a = new Atelier({ glow: 0.32 });
  const nave = [[-2.8, -16.4], [11, -14.8], [9.1, 18], [-8.6, 16.4], [-5.4, 2]];
  a.volume(nave, 37, 59.4, STONE, { roof: false }).hip([2.4, 0.9], 34, 16.4, 59.4, 63, TILE, { turn: 92, gable: true });
  a.facade([11, -14.8], [9.1, 18], 44, 59.4, STONE, { floors: [[8, 12.2, 1.6, 6, 'a'], [1.6, 3.6, 1, 6]], bands: [5.6, 13.6] });
  for (let k = 0; k < 6; k += 1) a.box([11.3 - k * 0.32, -12.6 + k * 5.6], 1, 0.9, 37, 57.6, STONE, { part: 'wall', turn: 3 });
  a.facade([9.1, 18], [-8.6, 16.4], 42, 59.4, STONE, { floors: [[9, 12.6, 1.8, 1, 'a']], bands: [15.6] });
  a.facade([-2.8, -16.4], [11, -14.8], 44.6, 59.4, STONE, { floors: [[8.4, 11.4, 1.9, 1, 'aP'], [2.6, 5.2, 1.1, [2.6, 11.2], 'a']], shops: [['D', 5.6, 8.2, 4.8]], bands: [1, 6.4, 13.2], columns: { at: [1, 4.4, 9.4, 12.8], low: 1, high: 6.2 } });
  a.gable([-2.9, -16.7], [11.1, -15.1], 59.4, 63.6, STONE, { depth: 1 }).gable([4.6, -16], [9.2, -15.4], 49.6, 51.2, STONE);
  a.volume([[-6.6, 6], [-3, 6], [-3, 9.4], [-6.6, 9.4]], 59, 66, STONE).box([-4.8, 7.7], 1.2, 4, 62.4, 65, '#2d3338');
  return a.done();
}
