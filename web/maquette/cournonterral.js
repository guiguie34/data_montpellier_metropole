// Cournonterral : tour carrée et vieux château, église Saint-Pierre et son clocher.
// Contours IGN, altitudes LiDAR HD, tours, maisons et porche d'après photos de rue (Panoramax).
import { Atelier } from './atelier.js';

const [STONE, OLD, TILE] = ['#e6d8b8', '#c4b594', '#c08d6d'];

export function build() {
  const a = new Atelier();
  const crenels = (u0, v0, u1, v1, top, tint) => {
    for (let u = u0 + 0.6; u < u1; u += 1.8) for (const v of [v0 + 0.25, v1 - 0.25]) a.box([u, v], 0.95, 0.5, top, top + 0.9, tint, { part: 'wall' });
    for (let v = v0 + 0.6; v < v1; v += 1.8) for (const u of [u0 + 0.25, u1 - 0.25]) a.box([u, v], 0.5, 0.95, top, top + 0.9, tint, { part: 'wall' });
  };
  // Tour nord, crénelée.
  a.volume([[-7.4, 13.4], [0.4, 13.4], [0.4, 22.4], [-7.4, 22.4]], 50, 75.2, OLD, { roof: '#a89c82' });
  crenels(-7.4, 13.4, 0.4, 22.4, 75.2, OLD);
  a.facade([-7.4, 13.4], [0.4, 13.4], 52.5, 75.2, OLD, { floors: [[12, 13.4, 0.5, [3.9]], [18, 19.2, 0.7, [5]]], bands: [] });
  a.facade([0.4, 13.4], [0.4, 22.4], 52, 75.2, OLD, { floors: [[13, 14.4, 0.5, [4.5]]], bands: [] });
  a.volume([[-17.4, 14.4], [-7.4, 13], [-7.4, 22.6], [-16, 23.7]], 51, 60, OLD, { roof: TILE });
  // Vieux château : deux corps hauts.
  a.volume([[-31.6, -2], [-17.8, -2.6], [-17.8, 6.2], [-31.6, 6.9]], 52, 73.2, STONE, { roof: '#b5a487' });
  a.facade([-31.6, -2], [-17.8, -2.6], 54.5, 73.2, STONE, { floors: [[8.6, 10.2, 0.9, [4, 9.6]], [13.8, 15.2, 0.9, [4, 9.6]]], bands: [] });
  a.volume([[-14.6, -0.6], [-9.6, -0.6], [-8.8, 4.4], [-14.6, 4.6]], 52, 72.8, STONE, { roof: '#b5a487' });
  a.facade([-14.6, -0.6], [-9.6, -0.6], 54, 72.8, STONE, { floors: [[9, 10.2, 0.8, [2.5]], [15, 16.4, 0.8, [2.5]]], bands: [] });
  a.volume([[-17.8, -2.4], [-14.6, -2], [-14.6, 5.8], [-17.8, 6.2]], 52, 68, OLD, { roof: TILE });
  // Maisons courbes sur la place.
  const row = [[-15.2, -13.9], [-11.1, -19.5], [-1.3, -11.5], [4.8, -3.7], [8.4, 0.9], [6, 4.4], [-1.5, 9.3], [-8.4, -0.7]];
  a.volume(row, 50, 60.4, STONE, { roof: false }).crown(row, 60.4, 62.4, TILE);
  a.facades(row, 52, 60.4, STONE, (long, i) => (i < 1 || i > 3 ? null : { shops: [['D', long * 0.3, long * 0.3 + 1.3, 2.5], ['A', long * 0.68, long * 0.68 + 1.8, 2.6]], floors: [[3.6, 5.8, 1.05, Math.max(1, Math.round(long / 4)), 'vb']], bands: [] }));
  // Église : nef haute, bas-côtés, chevet au nord, façade classique au sud.
  a.volume([[9.2, 4.6], [27.1, 4.6], [28.2, 30.5], [9.2, 30.6]], 45.5, 61, STONE, { roof: TILE });
  a.range([12, 3.2], [25, 3.2], 28, 45.5, 52, 66.6, 70, STONE, { tile: TILE });
  a.round([18.4, 30.4], [[6.2, 45.5], [6.2, 66]], STONE, { sides: 16 }).round([18.4, 30.4], [[6.6, 66], [0.1, 69.4]], TILE, { sides: 16, part: 'trim' });
  a.facade([9.2, 30.6], [9.2, 4.6], 52, 61, STONE, { floors: [[4, 7, 1.3, 4, 'a']], bands: [] });
  a.volume([[10.6, 2.6], [26, 2.6], [26, 3.4], [10.6, 3.4]], 50, 63.4, STONE);
  a.facade([10.6, 2.6], [26, 2.6], 52, 63.4, STONE, { shops: [['A', 6.4, 9, 4.6]], floors: [[6.6, 8.6, 1.4, [7.7], 'a']], bands: [10] });
  for (const u of [11.7, 14.6, 22, 24.9]) a.column([u, 1.8], 52, 62, 0.45, STONE);
  a.box([18.3, 1.9], 15.6, 1.4, 62, 63.4, STONE, { part: 'wall' }).gable([10.4, 1.6], [26.2, 1.6], 63.4, 67.2, STONE, { depth: 1.8 });
  // Clocher.
  a.volume([[23.8, 11], [28.8, 11], [28.8, 17.6], [23.8, 17.6]], 48, 80.6, STONE, { roof: '#c9bb9a' });
  a.facades([[23.8, 11], [28.8, 11], [28.8, 17.6], [23.8, 17.6]], 52, 80.6, STONE, (long) => ({ floors: [[21.4, 26, 1.7, [long / 2], 'a']], bands: [19.8, 27.2], balustrade: true }));
  // Statue sur sa colonne.
  a.box([4.4, -14.4], 2.2, 2.2, 51.4, 53.8, STONE, { part: 'wall' }).column([4.4, -14.4], 53.8, 57.6, 0.42, '#f1ece0');
  a.round([4.4, -14.4], [[0.42, 57.6], [0.34, 58.6], [0.38, 59.2], [0.12, 59.4], [0.19, 59.6], [0.05, 59.9]], '#f1ece0', { sides: 10 });
  return a.done();
}
