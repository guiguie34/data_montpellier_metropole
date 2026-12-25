// MO.CO., hôtel des collections : ancien hôtel Montcalm en U, avec son aile est surélevée d'un volume clair.
// Contour BD TOPO, altitudes LiDAR HD, façades d'après photos de rue (Panoramax). u vers l'est, v vers la rue de la République.
import { Atelier } from './atelier.js';

const [WALL, WHITE, TILE] = ['#ece4d2', '#eff0ee', '#c98f70'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.3 });
  const main = [[-18.6, -23.4], [8.8, -23.4], [8.8, -9.8], [-18.6, -9.8]];
  a.volume(main, 26, 40.6, WALL, { roof: false }).hip([-4.9, -16.6], 27.4, 13.6, 40.6, 43, TILE);
  a.facades(main, 28.5, 40.6, WALL, (long) => {
    const n = long > 20 ? 9 : 4;
    return {
      floors: [[1, 3.7, 1.3, n, long > 20 ? 'a' : ''], [5.2, 8, 1.25, n, 'pg'], [9.1, 11, 1.2, n, 'v']],
      shops: long > 20 ? [['D', long / 2 - 1, long / 2 + 1, 3.8]] : [], bands: [4.4, 8.6, 11.7],
    };
  });
  const west = [[-30.4, -23.6], [-18.6, -23.6], [-18.6, 19.6], [-22.3, 19.6], [-22.3, 9], [-31.6, 9]];
  a.volume(west, 24.5, 34.6, WALL, { roof: TILE });
  a.facades(west, 28.3, 34.6, WALL, (long) => (long > 5 ? { floors: [[1, 4.2, 1.3, Math.round(long / 3.8), 'p']], bands: [5.3] } : null));
  // Aile est : socle à bossages, caisson clair en retrait.
  const base = [[8.6, -9.4], [31.1, -9.4], [31, 20.1], [8.6, 20.1]];
  a.volume(base, 25.5, 34.3, WALL, { roof: '#b9b9b5' });
  a.facades(base, 28.4, 34.3, WALL, (long) => ({ floors: [[0.9, 4, 1.4, Math.round(long / 4.6), 'p']], bands: [0.7, 1.7, 2.7, 3.7, 4.8] }));
  a.volume([[11.6, -8.8], [29, -8.8], [29, 17.6], [11.6, 17.6]], 34.3, 40, WHITE, { roof: '#a9acad' });
  for (let k = 1; k < 5; k += 1) a.box([20.3, 4.4], 17.6, 26.6, 34.3 + k * 1.14, 34.36 + k * 1.14, '#d3d6d6');
  a.volume([[8.8, -23.3], [30, -23.3], [30, -9.4], [8.8, -9.4]], 26, 32.3, WALL, { roof: '#b9b9b5' });
  // Grille de la cour, côté rue.
  for (let u = -18; u < 8.5; u += 0.5) a.box([u, 20], 0.05, 0.05, 28.2, 30.6, '#2f3234');
  for (const y of [28.7, 30.3]) a.box([-4.9, 20], 26.8, 0.06, y, y + 0.06, '#2f3234');
  a.box([-4.9, 20], 26.8, 0.5, 27.5, 28.7, WALL);
  return a.done();
}
