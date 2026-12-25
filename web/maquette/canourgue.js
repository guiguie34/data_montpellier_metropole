// Place de la Canourgue : hôtel Richer de Belleval (XVIIe s.) et fontaine des Licornes.
// Contour BD TOPO, altitudes LiDAR HD de l'IGN ; travées et groupe sculpté simplifiés. u vers la rue, v le long de la place.
import { Atelier } from './atelier.js';

const [STONE, TILE, MARBLE] = ['#e6dabd', '#c99073', '#eceae2'];

export function build() {
  const a = new Atelier({ glow: 0.3 });
  const plan = [[10.9, -3.7], [12.7, -5.1], [24.9, -8.6], [35.7, -11.6], [50.9, -11.7], [51, 20.7], [33.1, 25.5]];
  a.volume(plan, 45, 61.4, STONE, { roof: false }).crown(plan, 61.4, 64, TILE, { inset: 0.55 });
  a.box([34, 0], 8, 8, 63.2, 64.4, '#8fa6ae', { part: 'glass', turn: -8 }); // verrière de la cour
  a.facades(plan, 48.6, 61.4, STONE, (long, side) => {
    if (long < 4) return { bands: [4.6, 11.8] };
    const front = side === 6; // façade sur la place
    const n = Math.max(2, Math.round(long / 3.3));
    return {
      floors: [
        [front ? 0.9 : 1.2, 3.6, 1.35, n, front ? 'a' : ''],
        [5.2, 8.2, 1.35, n, front ? 'Pg' : 'pv'],
        [9.2, 11.3, 1.3, n, front ? 'pg' : 'v'],
      ],
      shops: front ? [['D', long / 2 - 1.4, long / 2 + 1.4, 4]] : [],
      bands: [4.5, 8.7, 12.1], balustrade: front,
    };
  });
  // Fontaine des Licornes, au nord du jardin.
  const [u, v, g] = [14.6, 32, 48.7];
  a.round([u, v], [[4.2, g - 0.6], [4.2, g + 0.7], [3.8, g + 0.7], [3.8, g + 0.45]], '#d8cfba', { sides: 28 });
  a.flat(Array.from({ length: 28 }, (_, i) => [u + 3.8 * Math.cos(i * Math.PI / 14), v + 3.8 * Math.sin(i * Math.PI / 14)]), g + 0.5, '#6d9aa0', 'glass');
  a.round([u, v], [[2, g], [1.6, g + 1.2], [1.1, g + 2], [0.9, g + 2.6], [0, g + 2.7]], '#cfc6b2', { sides: 9 });
  for (const side of [-1, 1]) { // deux licornes cabrées, tête-bêche
    const x = u + side * 0.55;
    a.box([x, v], 1.5, 0.5, g + 2.6, g + 3.3, MARBLE, { turn: 90 });
    a.box([x, v + side * 0.75], 0.45, 0.4, g + 3, g + 4, MARBLE);
    a.box([x, v + side * 1], 0.4, 0.75, g + 3.9, g + 4.25, MARBLE);
    a.round([x, v + side * 1.1], [[0.06, g + 4.2], [0, g + 4.95]], MARBLE, { sides: 5 });
    for (const leg of [-0.6, 0.6]) a.box([x, v + leg], 0.16, 0.16, g + 1.7, g + 2.8, MARBLE);
  }
  return a.done();
}
