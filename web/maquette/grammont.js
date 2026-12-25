// Domaine de Grammont : château et chapelle, communs, théâtre des 13 Vents sous sa longue voûte.
// Contours IGN, altitudes LiDAR HD ; façades supposées (bâtiments non visibles des rues relevées).
import { Atelier } from './atelier.js';

const [STONE, TILE, SLATE, G] = ['#e3d3ae', '#c48a69', '#6f7f8c', 44.6];
const house = (n = 4.2, rows = 2) => (long) => (long < 5 ? null : {
  shops: [['D', long / 2 - 0.8, long / 2 + 0.8, 2.7]],
  floors: Array.from({ length: rows }, (_, i) => [(rows > 2 ? 0.9 : 3.4) + i * 3.5, (rows > 2 ? 2.8 : 5) + i * 3.5, 1.05, Math.max(1, Math.round(long / n)), 'v']).filter((_, i) => rows < 3 || i > 0),
});

export function build() {
  const a = new Atelier();
  const barn = { tile: TILE, front: house(5, 1), back: house(5, 1), gable: true };
  // Château : corps ouest, aile sud, cour fermée par la chapelle.
  a.range([-45.5, -52.4], [-45.5, -86], 10.6, 43, G, 57.6, 59.6, STONE, { tile: TILE, front: house(4.2, 3), back: house(4.2, 3) });
  a.range([-35, -85.8], [-12.5, -85.8], 12, 43, G, 52.8, 55.4, STONE, { tile: TILE, front: house(4, 2), back: house(4, 2) });
  a.range([-12.5, -85.8], [-6.8, -85.8], 17.6, 43, G, 50.2, 52.4, STONE, { tile: TILE });
  a.volume([[-25.6, -73.8], [-16.9, -73.8], [-16.9, -52.9], [-25.6, -52.9]], 43, 48.4, STONE, { roof: '#cbbd9d' });
  a.volume([[-35, -57], [-25.6, -57], [-25.6, -52.9], [-35, -52.9]], 43, 49.8, STONE, { roof: '#cbbd9d' });
  a.facade([-16.9, -73.8], [-16.9, -52.9], G, 48.4, STONE, { shops: [['A', 1, 4, 3.2], ['A', 5.4, 8.4, 3.2], ['A', 9.8, 12.8, 3.2], ['A', 14.2, 17.2, 3.2]] });
  // Chapelle : nef sous ardoise, abside à l'est, clocheton.
  a.range([-43, -52.6], [-18.5, -52.6], 9.6, 43, G, 57.6, 62.6, STONE, { tile: SLATE, gable: true });
  a.facade([-18.5, -43], [-43, -43], G, 57.6, STONE, { floors: [[4.5, 10, 1.3, 5, 'a']], bands: [12.2] });
  a.round([-18.5, -47.8], [[4.7, 43], [4.7, 57.6]], STONE, { sides: 20 }).round([-18.5, -47.8], [[5, 57.6], [0.1, 62]], SLATE, { sides: 20, part: 'trim' });
  a.box([-41, -47.8], 2.2, 2.2, 60, 65, STONE, { part: 'wall' }).hip([-41, -47.8], 2.2, 2.2, 65, 68, SLATE);
  a.volume([[-42.3, -43], [-17.4, -43], [-17.4, -36.8], [-42.3, -36.8]], 43, 51, STONE, { roof: TILE });
  a.facade([-17.4, -36.8], [-42.3, -36.8], G, 51, STONE, house(5, 1)(24.9));
  // Communs : quatre granges et le bâtiment courbe.
  a.range([1.3, -43], [38.3, -43], 7.8, 43, 44.2, 50.6, 53, STONE, barn).range([18.9, -75.6], [29.1, -75.6], 32, 43, 44, 49.2, 51.1, STONE, { tile: TILE, back: house(5, 1) });
  a.range([18.7, -91], [38.1, -91], 14, 43, 44, 50.6, 54.2, STONE, barn).range([1.5, -87.4], [18.7, -87.4], 11.8, 43, 44, 49.6, 52, STONE, barn);
  a.range([1.2, -12], [25.8, -12], 7, 43, 45.4, 51.6, 54, STONE, barn).range([25.6, -30.6], [38.4, -30.6], 10, 43, 45.4, 51.8, 53.4, STONE, barn);
  const bend = Array.from({ length: 9 }, (_, i) => (i * Math.PI) / 16);
  const arc = (r) => bend.map((q) => [25.8 + r * Math.sin(q), -17.6 + r * Math.cos(q)]);
  a.volume([...arc(12.6), [38.4, -20.6], [33, -20.6], ...arc(7).reverse()], 43, 49, STONE, { roof: '#cbbd9d' });
  // Théâtre : salle voûtée, bas-côtés, hall.
  const T = 49;
  const [w, e, s, n] = [21.4, 37, 33.4, 95.8];
  const vault = Array.from({ length: 13 }, (_, i) => { const q = Math.PI - (i * Math.PI) / 12; return [29.2 + 7.8 * Math.cos(q), 53.6 + 3.5 * Math.sin(q)]; });
  a.volume([[w, s], [e, s], [e, n], [w, n]], 45.5, 53.6, '#e6dcc4', { roof: false });
  for (let i = 1; i < vault.length; i += 1) {
    const [[u, y], [x, z]] = [vault[i - 1], vault[i]];
    a.parts.trim.quad([x, z, -s], [x, z, -n], [u, y, -n], [u, y, -s], '#c9a183');
    a.parts.wall.quad([u, 53.6, -s], [x, 53.6, -s], [x, z, -s], [u, y, -s], '#e6dcc4');
    a.parts.wall.quad([x, 53.6, -n], [u, 53.6, -n], [u, y, -n], [x, z, -n], '#e6dcc4');
  }
  a.facade([w, s], [e, s], 47.5, 53.6, '#e6dcc4', { shops: [['S', 1, 5, 3.4], ['D', 6.3, 9.3, 3.4], ['S', 10.6, 14.6, 3.4]] });
  for (const [plan, top] of [[[[15.7, 71.3], [21.4, 71.3], [21.4, 95.8], [15.7, 92.7]], 53.4], [[[17.4, 35.6], [21.4, 35.6], [21.4, 54.5], [17.4, 54.5]], 53.4], [[[37, 60.5], [45, 60.5], [45.3, 95.6], [37, 95.8]], 54.4], [[[37, 35.5], [50.4, 35.3], [50, 57.2], [37, 53.2]], 52.6]]) {
    a.volume(plan, 45.5, top, '#dfd2b6', { roof: '#b9aa92' });
    a.facades(plan, T, top, '#dfd2b6', (long, i) => (i === 1 && long > 15 ? { floors: [[0.6, 2.6, 1.6, Math.round(long / 5)]], bands: [] } : null));
  }
  return a.done();
}
