// Hôtel Saint-Côme (J.-A. Giral, 1757) : amphithéâtre d'anatomie octogonal sous dôme et portique de la Grand-Rue.
// Contour BD TOPO, altitudes LiDAR HD, portique d'après photos de rue (Panoramax). +u vers la Grand-Rue.
import { Atelier } from './atelier.js';

const [STONE, TILE, ZINC] = ['#e4d8bb', '#c99073', '#dfe2e2'];

export function build() {
  const a = new Atelier({ glow: 0.32 });
  const G = 33.4;
  // Amphithéâtre.
  const [cu, cv] = [-9.4, 2];
  const ring = (r) => Array.from({ length: 8 }, (_, i) => { const q = ((i + 0.5) * Math.PI) / 4; return [cu + r * Math.cos(q), cv + r * Math.sin(q)]; });
  a.volume(ring(9.6), 30, 50.6, STONE, { roof: false });
  a.facades(ring(9.6), G, 50.6, STONE, () => ({ floors: [[9.6, 13.4, 2, 1, 'aP'], [2.4, 5.6, 1.5, 1, 'p']], bands: [1, 7.8, 14.8], columns: { at: [0.6, 6.7], low: 8, high: 14.6 } }));
  a.round([cu, cv], [[9.9, 50.6], [9.4, 52.4], [8.2, 54.8], [6, 56.8], [3, 58], [1.6, 58.3]], ZINC, { sides: 8, part: 'trim' });
  for (const [u, v] of ring(8.3)) a.box([u, v], 1.3, 1.3, 53, 55.2, ZINC, { turn: 45 });
  a.round([cu, cv], [[1.6, 58], [1.6, 61], [1.9, 61.2], [1.2, 62.4], [0, 63.4]], STONE, { sides: 8 });
  for (let i = 0; i < 8; i += 1) a.box([cu + 1.62 * Math.cos((i * Math.PI) / 4), cv + 1.62 * Math.sin((i * Math.PI) / 4)], 0.1, 0.6, 58.8, 60.6, '#34424a', { turn: i * 45, part: 'glass' });
  a.volume([[-17, -0.5], [-16, -9], [-10, -8.8], [-8, -7.5]], 30, 42.6, STONE, { roof: TILE });
  // Corps de rue : portique de colonnes doriques jumelées, étage en retrait.
  a.volume([[6.7, 5.6], [14.6, 5.6], [14.6, 10.5], [6.7, 10.5]], 30, 47.4, STONE, { roof: TILE }).volume([[6.6, -9.4], [12.8, -9.4], [14.6, -4.6], [6.6, -4.6]], 30, 47.4, STONE, { roof: TILE });
  a.volume([[6.7, -4.6], [14.6, -4.6], [14.6, 5.6], [6.7, 5.6]], 41.6, 43.4, STONE);
  a.facade([14.6, 5.6], [14.6, 10.5], G, 47.4, STONE, { floors: [[3.4, 6.4, 1.6, 1, 'a'], [9.8, 12.4, 1.2, 1, 'b']], bands: [2.2, 8.3] });
  a.facade([12.8, -9.4], [14.6, -4.6], G, 47.4, STONE, { floors: [[3.4, 6.4, 1.6, 1, 'a'], [9.8, 12.4, 1.2, 1, 'b']], bands: [2.2, 8.3] });
  for (const u of [14, 7.4]) for (const v of [-3.9, -3, -0.7, 0.2, 2.2, 3.1, 4.9]) a.column([u, v], G, 41.6, 0.4, STONE);
  for (let v = -4.4; v < 5.5; v += 0.22) if (Math.min(...[-3.9, -3, -0.7, 0.2, 2.2, 3.1, 4.9].map((x) => Math.abs(x - v))) > 0.45) a.box([13.2, v], 0.05, 0.05, G, 39.6, '#34383b');
  for (const y of [34.2, 39.2]) a.box([13.2, 0.5], 0.07, 10, y, y + 0.08, '#34383b');
  for (let v = -4.2; v < 5.4; v += 0.45) a.box([14.4, v], 0.16, 0.16, 43.4, 44.3, STONE);
  a.box([14.4, 0.5], 0.4, 10.2, 44.3, 44.5, STONE).volume([[6.8, -4.6], [11, -4.6], [11, 5.6], [6.8, 5.6]], 43.4, 47.4, STONE, { roof: TILE });
  a.facade([11, -4.6], [11, 5.6], 43.4, 47.4, STONE, { floors: [[0.4, 2.8, 1.1, 3]] });
  a.range([-1.2, -13.1], [9.6, -14.2], 5.6, 30, G, 46.6, 48.4, STONE, { front: { floors: [[4.6, 7, 1.1, 3, 'v'], [8.6, 11, 1.1, 3, 'v']] } });
  return a.done();
}
