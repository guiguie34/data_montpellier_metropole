// Agora de la danse, ancien couvent des Ursulines : cloître carré, deux tours carrées au nord, théâtre de plein air.
// Contour BD TOPO, altitudes LiDAR HD, façade nord d'après photos de rue (Panoramax). v vers le boulevard.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#ecdfc0', '#c98f70'];
/** Rangées de fenêtres : niveaux [bas, haut, largeur, options], une travée tous les `step` mètres. */
const rows = (levels, step, more = {}) => (long) => ({ floors: levels.map(([low, high, wide, options = '']) => [low, high, wide, Math.max(1, Math.round(long / step)), options]), ...more });

export function build() {
  const a = new Atelier({ glow: 0.3 });
  const face = rows([[1, 3.6, 1.3], [5.4, 8, 1.3], [9.6, 11.8, 1.3]], 3.8, { bands: [4.6, 12.4] });
  const cloister = (long) => ({ shops: Array.from({ length: Math.floor(long / 4) }, (_, i) => ['A', i * 4 + 0.7, i * 4 + 3.7, 4.2]), floors: rows([[6, 8.6, 1.3], [9.8, 11.6, 1.2]], 4)(long).floors, bands: [5] });
  a.range([-25, -34], [28.6, -29.4], 11, 25, 28.9, 42, 44.4, STONE, { tile: TILE, front: face });
  a.facade([-11, -19.4], [18, -18.5], 28.9, 42, STONE, { floors: [] });
  a.range([28.6, -29.4], [28.6, 18.4], 10.6, 25, 28.9, 42, 44.4, STONE, { tile: TILE, front: face, back: cloister });
  a.range([28.6, 18.4], [-25, 18.4], 12, 21, 24.8, 42, 44.4, STONE, { tile: TILE, back: null });
  a.facade([-11, 6.4], [18, 6.4], 28.9, 42, STONE, cloister(29));
  a.range([-25, 18.4], [-25, -34], 13.6, 24, 28.6, 42, 44.4, STONE, { tile: TILE, front: face, back: cloister });
  a.facade([18, -18.4], [-11, -18.4], 28.9, 42, STONE, cloister(29));
  // Façade nord, vue du tram : quatre niveaux depuis le boulevard.
  a.facade([28.6, 18.45], [-25, 18.45], 24.8, 42, STONE, { floors: [[5, 7.4, 1.2, 14], [9, 11.4, 1.2, 14], [13, 15, 1.2, 14]], shops: [['A', 25.4, 28.2, 4.2]], bands: [4.6, 12.2] });
  for (const u of [-10.6, 21]) {
    const t = [[u - 3.6, 13.2], [u + 3.6, 13.2], [u + 3.6, 20.6], [u - 3.6, 20.6]];
    a.volume(t, 21, 48.6, STONE, { roof: false }).hip([u, 16.9], 7.2, 7.4, 48.6, 50.4, TILE);
    a.facades(t, 24.8, 48.6, STONE, () => ({ floors: [[18.6, 22, 1.2, 2, 'a'], [13.2, 15, 1, 1], [9, 11.2, 1.1, 1]], bands: [17.6, 22.8] }));
  }
  // Dépendances sur le boulevard et studios à l'est.
  for (const [u0, v0, u1, v1, top] of [[-27, 22.6, -5.2, 31.8, 35.4], [14.6, 21, 35, 31.8, 34], [36.2, -15.4, 47, 29.2, 36.4]]) {
    const r = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    a.volume(r, 21, top, STONE, { roof: false }).hip([(u0 + u1) / 2, (v0 + v1) / 2], Math.max(u1 - u0, v1 - v0), Math.min(u1 - u0, v1 - v0), top, top + 1.6, TILE, { turn: v1 - v0 > u1 - u0 ? 90 : 0 });
    a.facade(r[2], r[3], 24.8, top, STONE, { floors: [[4.6, 6.8, 1.9, 2, 'a']], bands: [8.4] }).facade(r[1], r[2], 27.6, top, STONE, { floors: [[2.4, 4.4, 1.2, Math.round((v1 - v0) / 4.6)]] });
  }
  a.volume([[28.6, -11], [37, -11], [37, 9.8], [28.6, 9.8]], 25, 44.6, '#cfd6d8', { roof: '#c2ced3' });
  // Théâtre de l'Agora : enceinte en ovale et gradins.
  const oval = (r, q) => [-43 + r * 0.86 * Math.cos(q) - (Math.cos(q) > 0 ? 0 : 0), 3 + r * Math.sin(q)];
  const n = 26;
  for (let i = 0; i < n; i += 1) {
    const [p, q] = [(Math.PI / 2) * (1 + (2 * i) / n), (Math.PI / 2) * (1 + (2 * (i + 1)) / n)];
    a.volume([oval(19.6, p), oval(19.6, q), oval(17.2, q), oval(17.2, p)], 23, 34.2, STONE, { roof: '#cdbf9f' });
    for (let k = 0; k < 9; k += 1) a.volume([oval(16.8 - k * 1, p), oval(16.8 - k * 1, q), oval(15.8 - k * 1, q), oval(15.8 - k * 1, p)], 26, 33 - k * 0.52, '#d8ccb0');
  }
  for (const v of [22.1, -16.1]) a.box([-34, v], 18, 1.4, 23, 34.2, STONE, { part: 'wall' });
  a.box([-33, 3], 13, 24, 26, 29.2, '#6b6257');
  return a.done();
}
