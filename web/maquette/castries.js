// Château de Castries (XVIe-XVIIe s.) : deux corps de logis en équerre, trois pavillons à hauts toits, perron et terrasse.
// Contour BD TOPO, altitudes LiDAR HD de l'IGN ; percements restitués, non relevés. u le long du grand logis, −v vers la cour.
import { Atelier } from './atelier.js';

const [STONE, TILE, RED] = ['#e8dabb', '#c99073', '#a8604c'];

export function build() {
  const a = new Atelier({ glow: 0.34 });
  const G = 72.9;
  const levels = [[1.2, 4.2, 1.5, 0, 'p'], [6.2, 9.8, 1.5, 0, 'P'], [11.8, 14.2, 1.4, 0, 'p']];
  const floors = (n) => levels.map(([l, h, w, , o]) => [l, h, w, n, o]);
  // Grand logis, puis aile en retour.
  a.volume([[-18, 10.9], [20.9, 10.9], [20.9, 22.6], [-18, 22.6]], 68, 89.2, STONE, { roof: false }).hip([1.5, 16.8], 38.9, 11.7, 89.2, 91, TILE, { gable: true });
  a.facade([-18, 10.9], [20.9, 10.9], G, 89.2, STONE, { floors: floors([2.6, 7, 11.4, 25.4, 30, 34.6]).concat([[6.2, 10.4, 1.9, [19.4], 'Pa'], [11.8, 14.2, 1.4, [19.4], 'p']]), bands: [5.2, 10.9, 15.4] });
  a.facade([20.9, 22.6], [-18, 22.6], G, 89.2, STONE, { floors: floors(9), bands: [5.2, 10.9, 15.4] });
  a.volume([[-27.8, -22], [-17.9, -22], [-17.9, 13], [-27.8, 13]], 68, 89, STONE, { roof: false }).hip([-22.9, -4.5], 35, 9.9, 89, 90.8, TILE, { turn: 90, gable: true });
  a.facade([-17.9, -22], [-17.9, 10.9], G, 89, STONE, { floors: floors(8), shops: [], bands: [5.2, 10.9, 15.2] });
  a.facade([-27.8, 13], [-27.8, -22], G, 89, STONE, { floors: floors(8), bands: [5.2, 10.9, 15.2] });
  // Pavillons d'angle.
  for (const [u0, v0, u1, v1] of [[-31, 12.6, -17.6, 25], [20.7, 13.4, 34.6, 26], [-31.1, -31.6, -17.7, -21.9]]) {
    const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    a.volume(ring, 67, 92, STONE, { roof: false });
    const [w, d] = [u1 - u0, v1 - v0];
    a.hip([(u0 + u1) / 2, (v0 + v1) / 2], w, d, 92, 98.8, RED, { over: 0.5 });
    a.facades(ring, G, 92, STONE, () => ({ floors: floors(3), bands: [5.2, 10.9, 15.6, 18.2] }));
    for (const s of [-1, 1]) a.round([(u0 + u1) / 2 + s * Math.max(0.2, (w - d) / 2), (v0 + v1) / 2], [[0.3, 98.4], [0.12, 100], [0, 100.6]], '#8f8a80', { sides: 6 });
  }
  // Perron à deux volées devant le grand logis.
  a.box([1.4, 9], 6.4, 3.8, 72, 78.6, STONE, { part: 'wall' });
  a.volume([[-1.8, 7.1], [4.6, 7.1], [4.6, 10.9], [-1.8, 10.9]], 78.6, 78.8, STONE);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 14; k += 1) a.box([1.4 + s * (3.4 + k * 0.62), 9.3], 0.64, 2.6, 72, 78.4 - k * 0.44, STONE);
    for (let k = 0; k < 6; k += 1) a.box([1.4 + s * k * 0.55, 7.2], 0.16, 0.16, 78.8, 79.7, STONE);
  }
  a.box([1.4, 7.2], 6.4, 0.3, 79.7, 79.9, STONE);
  a.facade([-1.8, 7.05], [4.6, 7.05], G, 78.6, STONE, { shops: [['A', 1.6, 4.8, 4.6]] });
  // Balustrade de la terrasse, côté jardins.
  for (let v = -26; v < 12; v += 0.7) a.box([33, v], 0.16, 0.16, 72.4, 73.7, STONE);
  a.box([33, -7], 0.4, 38.5, 73.7, 73.95, STONE).box([33, -7], 0.8, 38.5, 68, 72.9, STONE, { part: 'wall' });
  return a.done();
}
