// Temple protestant de la rue Maguelone (1867) : néo-roman, porche à trois arcs, triplet de baies, absidioles et tourelle.
// Contour BD TOPO, altitudes LiDAR HD, façade d'après photos de rue (Panoramax). −u vers la rue Maguelone.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#eee4cc', '#c98f70'];

export function build() {
  const a = new Atelier({ glow: 0.38 });
  const G = 28.4;
  const V = -0.9; // axe
  const nave = [[-0.3, V - 8.4], [15, V - 8.4], [15, V + 8.4], [-0.3, V + 8.4]];
  a.volume(nave, 26, 49, STONE, { roof: false }).hip([7.4, V], 16.8, 15.3, 49, 52.4, TILE, { turn: 90, over: 0.5 });
  a.facades(nave, G + 14, 49, STONE, (long, side) => (side === 3 ? { floors: [], bands: [5.6] } : { floors: [[1.2, 4.4, 1.3, 4, 'a']], bands: [5.6] }));
  for (const s of [-1, 1]) { // tribunes latérales
    const [n, f] = [V + s * 8.4, V + s * 14.8];
    const r = [[-0.2, Math.min(n, f)], [15, Math.min(n, f)], [15, Math.max(n, f)], [-0.2, Math.max(n, f)]];
    a.volume(r, 26, 43.4, STONE, { roof: false }).hip([7.4, (n + f) / 2], 15.2, 6.4, 43.4, 45.8, TILE);
    a.facades(r, G, 43.4, STONE, (long) => ({ floors: [[7.4, 11, 1.2, Math.round(long / 3.2), 'a'], [2, 4.6, 1.1, Math.round(long / 3.2), 'a']], bands: [1, 6, 12.6] }));
    const c = [-0.3, V + s * 9.4]; // absidiole
    a.round(c, [[3.4, 26], [3.4, 36.6], [3.7, 37], [0, 39.6]], STONE, { sides: 20 });
    for (let k = 0; k < 5; k += 1) { const q = Math.PI - s * (0.1 + k * 0.32); a.box([c[0] + 3.42 * Math.cos(q), c[1] + 3.42 * Math.sin(q)], 0.16, 0.7, G + 3.4, G + 6.4, '#3a454d', { turn: q * 57.3, part: 'glass' }); }
  }
  // Corps de façade.
  const front = [[-8.6, V - 8.1], [-0.3, V - 8.1], [-0.3, V + 8.1], [-8.6, V + 8.1]];
  a.volume(front, 26, 43.6, STONE, { roof: false }).hip([-4.4, V], 8.6, 16.2, 43.6, 47, TILE, { gable: true, over: 0.2 });
  a.facade([-8.6, V + 8.1], [-8.6, V - 8.1], G, 43.6, STONE, { floors: [[8.6, 12.6, 1.5, [6.4, 9.8], 'a'], [8.6, 13.6, 1.5, [8.1], 'a'], [9, 12, 1.1, [2.4, 13.8], 'a']], shops: [['A', 1.6, 4.6, 6], ['A', 6.3, 9.9, 6.6], ['A', 11.6, 14.6, 6]], bands: [7.4, 8.1], columns: { at: [1.1, 5.4, 10.8, 15.1], low: 0.3, high: 6.6 } });
  a.gable([-8.7, V + 8.4], [-8.7, V - 8.4], 43.6, 47.6, STONE, { depth: 0.8 });
  for (let k = 0; k < 13; k += 1) for (const s of [-1, 1]) if (k || s > 0) a.box([-9.15, V + s * k * 0.62], 0.3, 0.3, 46.2 - k * 0.3, 46.8 - k * 0.3, STONE); // arcature
  for (const [v0, v1] of [[V - 8.1, 'S'], [V + 8.1, 'N']]) a.facade(v1 === 'S' ? [-8.6, v0] : [-0.3, v0], v1 === 'S' ? [-0.3, v0] : [-8.6, v0], G, 43.6, STONE, { floors: [[8.8, 12, 1.2, 2, 'a']], bands: [7.4, 13.4] });
  for (let k = 0; k < 6; k += 1) a.box([-9.4 - k * 0.36, V], 0.4, 13, 26, G + 1 - k * 0.17, '#ddd3bd');
  // Tourelle et sacristie.
  a.round([15.6, V + 12], [[1.7, 26], [1.7, 50.4], [2, 50.8], [1.4, 52.4], [0, 53.6]], STONE, { sides: 12 });
  a.volume([[15, -13.6], [27.8, -13.4], [27.6, 12.4], [15, 12.2]], 26, 33.6, STONE, { roof: false }).hip([21.4, -0.6], 25.8, 12.7, 33.6, 36, TILE, { turn: 90 });
  a.facade([27.8, -13.4], [27.6, 12.4], G, 33.6, STONE, { floors: [[1.2, 3.8, 1.2, 7, 'a']] });
  // Grille sur rue.
  for (let v = -13; v < 12; v += 0.4) a.box([-15.5, v], 0.05, 0.05, 27.6, 29.8, '#3a4a45');
  a.box([-15.5, -0.5], 0.3, 25, 26.4, 27.9, STONE).box([-15.5, -0.5], 0.06, 25, 29.4, 29.5, '#3a4a45');
  return a.done();
}
