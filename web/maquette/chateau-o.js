// Château d'O (XVIIIe s.) : long logis bas entre deux ailes, ouvert sur les parterres.
// Contour BD TOPO, altitudes LiDAR HD de l'IGN ; percements restitués, non relevés. −u vers les parterres, v le long du logis.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#eadfc6', '#c99073'];

export function build() {
  const a = new Atelier({ glow: 0.32 });
  const G = 58.1;
  const levels = (n) => [[0.5, 3.6, 1.35, n, 'a'], [5, 7.4, 1.25, n, 'pv']];
  const body = [[-5.6, -13], [2.4, -13], [2.4, 22.8], [-5.6, 22.8]];
  a.volume(body, 55, 66.4, STONE, { roof: false }).hip([-1.6, 4.9], 35.8, 8, 66.4, 68, TILE, { turn: 90, gable: true });
  a.facade([-5.6, 22.8], [-5.6, -13], G, 66.4, STONE, { floors: levels([2, 5.2, 8.4, 11.6, 24.2, 27.4, 30.6, 33.8]), bands: [4.3, 7.9] });
  a.facade([2.4, -13], [2.4, 22.8], G - 0.3, 66.4, STONE, { floors: levels(10), shops: [['D', 17, 18.8, 3.6]], bands: [4.3, 7.9] });
  // Avant-corps central côté parterres, sous un fronton.
  a.volume([[-6.4, -1], [-5.4, -1], [-5.4, 10.8], [-6.4, 10.8]], 55, 66.9, STONE);
  a.facade([-6.4, 10.8], [-6.4, -1], G, 66.9, STONE, { floors: [[0.4, 3.8, 1.6, 3, 'a'], [5, 7.6, 1.35, 3, 'Pg']], bands: [4.3, 8.1], columns: { at: [0.5, 4, 7.8, 11.3], low: 0.2, high: 8 } });
  a.gable([-6.4, 10.9], [-6.4, -1.1], 66.9, 69.3, STONE, { depth: 1.6 });
  for (const [v0, v1, top] of [[-27.6, -13, 67.4], [22.8, 30.3, 67]]) {
    const wing = [[-5.7, v0], [6.1, v0], [6.1, v1], [-5.7, v1]];
    a.volume(wing, 55, top, STONE, { roof: false });
    const deep = v1 - v0;
    a.hip([0.2, (v0 + v1) / 2], Math.max(11.8, deep), Math.min(11.8, deep), top, top + 1.8, TILE, { turn: deep > 11.8 ? 90 : 0 });
    a.facades(wing, G - 0.2, top, STONE, (long) => ({ floors: levels(Math.round(long / 3.4)), bands: [4.3, 8.4] }));
  }
  a.box([-8.4, 4.9], 5, 36, 56, 58.25, '#e4dcc9');
  return a.done();
}
