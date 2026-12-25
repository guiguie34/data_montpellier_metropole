// Château de Flaugergues (fin XVIIe s.) : corps long de trois niveaux entre deux pavillons, face au parterre.
// Contour BD TOPO, altitudes LiDAR HD de l'IGN ; percements restitués, non relevés. u vers l'est, v vers le nord.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#e9dcbd', '#c99073'];

export function build() {
  const a = new Atelier({ glow: 0.3 });
  const G = 42.7;
  const levels = (n, options = 'v') => [[1.1, 3.6, 1.2, n, options], [5, 7.7, 1.2, n, options], [9, 11, 1.1, n, options]];
  const body = [[-3, -9.8], [4.6, -9.8], [4.6, 11.4], [-3, 11.4]];
  a.volume(body, 40.5, 55, STONE, { roof: false }).hip([0.8, 0.8], 21.2, 7.6, 55, 56.8, TILE, { turn: 90, gable: true });
  a.facade([-3, 11.4], [-3, -9.8], G, 55, STONE, { floors: levels([2, 5.4, 15.8, 19.2]).concat([[5, 7.9, 1.4, 1, 'Pb'], [9, 11, 1.2, 1, 'g']]), shops: [['D', 9.5, 11.7, 3.4]], bands: [4.3, 11.8] });
  a.facade([4.6, -9.8], [4.6, 11.4], G, 55, STONE, { floors: levels(6), shops: [], bands: [4.3, 11.8] });
  for (const [v0, v1] of [[-16.6, -9.7], [11.3, 18.4]]) {
    const wing = [[-5.7, v0], [5.5, v0], [5.5, v1], [-5.7, v1]];
    a.volume(wing, 40.5, 55.2, STONE, { roof: false }).hip([-0.1, (v0 + v1) / 2], 11.2, 7, 55.2, 57.2, TILE);
    a.facades(wing, G, 55.2, STONE, (long) => ({ floors: levels(long > 9 ? 3 : 2), bands: [4.3, 12] }));
  }
  a.box([-9, 0.8], 6, 30, 42, 42.75, '#e4dcc9'); // terrasse
  for (let k = 0; k < 4; k += 1) a.box([-12.2 - k * 0.35, 0.8], 0.4, 7, 41, 42.6 - k * 0.18, '#d9cfb8');
  return a.done();
}
