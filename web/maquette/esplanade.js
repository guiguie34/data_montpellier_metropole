// Esplanade Charles-de-Gaulle : kiosque Bosc (années 1920) et Pavillon populaire (1891).
// Contours BD TOPO, altitudes LiDAR HD de l'IGN ; le détail des colonnes et des baies est simplifié. Origine : le kiosque.
import { Atelier } from './atelier.js';

const [STONE, PALE, ZINC] = ['#e6dcc4', '#ece5d5', '#a9b4bb'];

export function build() {
  const a = new Atelier({ glow: 0.3 });
  // Kiosque : terrasse carrée, quatre bouquets de colonnes, dalle épaisse.
  const deck = [[-9.2, -9.2], [9, -9.2], [9, 9.2], [-9.2, 9.2]];
  a.volume(deck, 34.8, 37.8, PALE);
  a.volume([[9, -3], [18, -3.4], [16.6, 8], [9, 9.2]], 34.8, 37.6, PALE);
  for (const [x, y] of [[-6.4, -6.4], [6.2, -6.4], [6.2, 6.4], [-6.4, 6.4]]) {
    const [i, j] = [Math.sign(x), Math.sign(y)];
    a.box([x, y], 1.3, 1.3, 37.8, 44.8, PALE, { part: 'wall' });
    a.column([x - i * 1.9, y], 37.8, 44.8, 0.36, PALE).column([x, y - j * 1.9], 37.8, 44.8, 0.36, PALE);
  }
  a.box([-0.1, 0], 14.4, 14.4, 44.8, 45.7, PALE, { part: 'wall' }).box([-0.1, 0], 16, 16, 45.7, 46.4, PALE);
  a.hip([-0.1, 0], 13, 13, 46.4, 46.9, '#9aa3a6');
  a.box([-0.1, 0], 6, 6, 44.6, 44.75, '#fff0cc', { part: 'lit' });
  for (let k = 0; k < 4; k += 1) for (let s = -8.6; s <= 8.7; s += 0.6) {
    const [u, v] = [[s, -9], [8.8, s], [s, 9], [-9, s]][k];
    if (Math.abs(s) > 1.6 || k !== 2) a.box([u, v], 0.14, 0.14, 37.8, 38.6, PALE);
  }
  for (const [c, l, d] of [[[-0.1, -9], 18, 0.3], [[8.8, 0], 0.3, 18], [[-9, 0], 0.3, 18]]) a.box(c, l, d, 38.6, 38.8, PALE);
  for (let k = 0; k < 7; k += 1) a.box([0, 9.4 + k * 0.32], 4.4, 0.34, 34.8, 37.6 - k * 0.24, PALE);

  // Pavillon populaire, 69 m au sud-est.
  const [X, Y] = [56.5, -40.1]; // écart entre les deux centres, dans ce repère
  const at = (u, v) => [X + u, Y + v];
  const ring = [at(-12.4, -11.3), at(16.3, -11.1), at(16.3, 11.7), at(-12.4, 11.5)];
  a.volume(ring, 34, 43, STONE, { roof: false });
  a.hip(at(2, 0.2), 28.7, 22.9, 43, 46.5, ZINC, { over: 0.7 });
  const tall = [1.1, 5.4, 1.9];
  a.facades(ring, 35.8, 43, STONE, (long) => ({ floors: [[...tall, long > 25 ? 7 : 5, 'ap']], bands: [0.8, 6.1], balustrade: false }));
  for (const [v0, v1, side] of [[-13.6, -11.1, -1], [11.6, 13.9, 1]]) { // avant-corps nord et sud
    const low = at(-3, v0); const far = at(6.2, v1);
    const body = [low, [far[0], low[1]], far, [low[0], far[1]]];
    a.volume(body, 34, 43.4, STONE, { roof: ZINC });
    const [p, q] = side < 0 ? [body[0], body[1]] : [body[2], body[3]];
    a.facade(p, q, 35.8, 43.4, STONE, { floors: [[1.1, 5.6, 1.8, 3, 'a']], bands: [0.8, 6.3] }).gable(p, q, 43.4, 45.2, STONE);
  }
  // Porche d'entrée, côté Esplanade.
  const porch = [at(-15.5, -4.9), at(-12.4, -4.9), at(-12.4, 4.9), at(-15.5, 4.9)];
  a.volume(porch, 35, 42, STONE, { roof: ZINC });
  a.facade(porch[3], porch[0], 36.9, 42, STONE, { shops: [['A', 0.8, 3.1, 3.7], ['A', 3.7, 6.1, 4], ['A', 6.7, 9, 3.7]], bands: [4.4], balustrade: true, columns: { at: [0.4, 3.4, 6.4, 9.4], low: 0, high: 4.3 } });
  a.volume([at(-12.6, -5.5), at(-11.8, -5.5), at(-11.8, 5.5), at(-12.6, 5.5)], 42, 45, STONE).gable(at(-12.6, 5.5), at(-12.6, -5.5), 45, 47.6, STONE);
  for (let k = 0; k < 4; k += 1) a.box(at(-15.9 - k * 0.35, 0), 0.4, 8, 35, 36.9 - k * 0.2, PALE);
  return a.done();
}
