// Château de la Mogère (1715, J. Giral) : corps carré à fronton et communs en deux ailes autour de la cour.
// Contour BD TOPO, altitudes LiDAR HD de l'IGN ; percements restitués, non relevés. −v vers le parc, v vers la cour.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#eadfc4', '#c99073'];

export function build() {
  const a = new Atelier({ glow: 0.32 });
  const G = 23.7;
  const house = [[-10.6, -9.5], [17.8, -9.5], [17.6, 5.3], [-10.8, 5.1]];
  a.volume(house, 21.5, 33.5, STONE, { roof: false }).hip([3.5, -2.1], 28.4, 14.8, 33.5, 35.6, TILE);
  const floors = (n) => [[0.6, 3.7, 1.35, n, 'p'], [5, 7.6, 1.3, n, 'pv']];
  a.facades(house, G, 33.5, STONE, (long, side) => ({
    floors: floors(long > 20 ? (side === 0 ? [1.9, 5.3, 8.7, 19.7, 23.1, 26.5] : 8) : 4),
    shops: side === 2 ? [['D', 13.2, 15.2, 3.7]] : [], bands: [4.4, 8.6],
  }));
  // Avant-corps à fronton, côté parc.
  const [l, r] = [[-1.7, -10.3], [8.9, -10.3]];
  a.volume([l, r, [8.9, -9.3], [-1.7, -9.3]], 21.5, 33.8, STONE);
  a.facade(l, r, G, 33.8, STONE, { floors: [[0.4, 3.8, 1.5, 3, 'a'], [5, 7.9, 1.35, 3, 'Pg']], bands: [4.4, 8.7], columns: { at: [0.4, 3.6, 7, 10.2], low: 0.2, high: 8.6 } });
  a.gable([-1.9, -10.3], [9.1, -10.3], 33.8, 36.6, STONE, { depth: 3 });
  a.box([3.6, -12.6], 32, 5, 21.5, 23.95, '#e4dcc9');
  // Échauguettes basses et mur de cour, puis communs.
  for (const u of [-8.1, 15]) a.round([u, 6.4], [[2, 22], [2, 28.4], [2.2, 28.6], [0, 30.4]], STONE, { sides: 12 });
  for (const u of [-9.6, 16.4]) a.box([u, 11.4], 0.5, 6.6, 22, 27, STONE, { part: 'wall' });
  const wing = (u0, u1, v0, v1, top, ridge) => {
    const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    const [w, d] = [u1 - u0, v1 - v0];
    a.volume(ring, 21.5, top, STONE, { roof: false }).hip([(u0 + u1) / 2, (v0 + v1) / 2], Math.max(w, d), Math.min(w, d), top, ridge, TILE, { turn: d > w ? 90 : 0 });
    a.facades(ring, G, top, STONE, (long) => (long > 5 ? { floors: [[0.6, 2.8, 1.2, Math.max(1, Math.round(long / 4.4)), 'v']], bands: [] } : null));
  };
  wing(-10.6, -2.1, 18.5, 32.9, 30.2, 32.8);
  wing(8.9, 17.4, 18.5, 32.5, 30.2, 32.8);
  wing(-16.4, -8.1, 32.9, 77, 28.4, 30.6);
  wing(14.2, 23.4, 32.4, 60, 28.8, 31);
  wing(-8.1, 14.2, 55.3, 59.8, 27.6, 29);
  for (const u of [-6.3, 13.2]) a.round([u, 17], [[2, 22], [2, 28], [0, 29.6]], STONE, { sides: 12 });
  return a.done();
}
