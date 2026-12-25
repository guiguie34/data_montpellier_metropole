// Notre-Dame des Tables, ancienne chapelle des Jésuites : façade baroque à deux ordres, chapelles latérales, clocher carré.
// Contour BD TOPO, altitudes LiDAR HD de l'IGN ; décor de façade restitué dans l'esprit, non relevé. u vers l'est, v vers le nord.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#e4d6b6', '#c99073'];

export function build() {
  const a = new Atelier({ glow: 0.34 });
  const G = 42.8;
  const nave = [[-20.3, -7.4], [20, -7.4], [20, 7.4], [-20.3, 7.4]];
  a.volume(nave, 41, 63.1, STONE, { roof: false }).hip([-0.1, 0], 40.3, 14.8, 63.1, 65.4, TILE, { gable: true });
  a.hip([4, 0], 14.8, 9, 63.1, 68, TILE, { turn: 90, gable: true }); // croisée
  for (const side of [-1, 1]) {
    const [n, f] = [side * 7.4, side * 11.9];
    const right = side < 0 ? 13.2 : 20;
    const ring = [[-20.4, Math.min(n, f)], [right, Math.min(n, f)], [right, Math.max(n, f)], [-20.4, Math.max(n, f)]];
    a.volume(ring, 41, 56.6, STONE, { roof: TILE });
    const [p, q] = side < 0 ? [[-20.4, f], [right, f]] : [[right, f], [-20.4, f]];
    const many = side < 0 ? 5 : 6;
    a.facade(p, q, G, 56.6, STONE, { floors: [[7.5, 11.6, 2, many, 'a']], bands: [1.2, 13] });
    const [r, s] = side < 0 ? [[-20.3, n], [20, n]] : [[20, n], [-20.3, n]];
    a.facade(r, s, G + 14, 63.1, STONE, { floors: [[1.4, 4.6, 1.7, 7, 'a']], bands: [5.4] });
  }
  a.facade([20, -4.2], [20, 11.8], G, 56.6, STONE, { floors: [[2, 4.2, 1.2, 4], [6, 8.4, 1.2, 4]], bands: [5, 13] });
  // Façade ouest : ordre bas sur toute la largeur, ordre haut au droit de la nef, fronton et volutes.
  a.box([-20.6, 0], 0.7, 24, 41, 57.2, STONE, { part: 'wall' }).box([-20.7, 0], 0.7, 15, 57.2, 64, STONE, { part: 'wall' });
  a.facade([-20.95, 12], [-20.95, -12], G, 57.2, STONE, {
    floors: [[7.6, 11.2, 1.7, [3.4, 20.6], 'aP'], [2.2, 5, 1.5, [3.4, 20.6], 'p']], shops: [['D', 10.3, 13.7, 6.2]], bands: [1.3, 12.8, 13.6],
    columns: { at: [1, 6, 8.6, 15.4, 18, 23], low: 1.3, high: 12.6 },
  });
  a.gable([-21.4, 3], [-21.4, -3], G + 7.4, G + 9.3, STONE);
  a.facade([-21.05, 7.5], [-21.05, -7.5], 57.2, 64, STONE, { floors: [[1.2, 5, 2.4, 1, 'aP']], bands: [5.9], columns: { at: [0.9, 3.8, 11.2, 14.1], low: 0.4, high: 5.8 } });
  a.gable([-21.05, 7.8], [-21.05, -7.8], 64, 67.4, STONE);
  a.round([-20.8, 0], [[0.12, 67.2], [0.12, 69.4]], '#4b4b4b', { sides: 6 }).box([-20.8, 0], 0.16, 1.2, 68.5, 68.7, '#4b4b4b');
  for (const side of [-1, 1]) for (let k = 0; k < 6; k += 1) a.box([-20.7, side * (7.9 + k * 0.62)], 0.6, 0.64, 57.2, 57.4 + 4.6 * (1 - k / 6) ** 2, STONE, { part: 'wall' });
  // Clocher.
  const tower = [[13.1, -12.1], [20.2, -12.1], [20.2, -4.2], [13.1, -4.2]];
  a.volume(tower, 41, 72, STONE, { roof: '#c2b596' });
  a.facades(tower, G, 72, STONE, () => ({ floors: [[22.6, 27, 1.6, 2, 'a'], [8, 10, 0.9, 1]], bands: [13.8, 21.4, 28.2], balustrade: true }));
  a.round([16.6, -8.1], [[1.3, 72], [1.3, 73.2], [0, 74.2]], '#8c8f8e', { sides: 8 });
  return a.done();
}
