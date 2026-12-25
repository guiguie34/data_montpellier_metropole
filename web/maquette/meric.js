// Domaine de Méric, maison de la famille Bazille : pavillon à quatre pans, mas et dépendances autour de la cour, orangerie.
// Contours BD TOPO, altitudes LiDAR HD de l'IGN ; percements restitués, non relevés. u vers le Lez, v vers le nord.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#e6d9bc', '#c99073'];

export function build() {
  const a = new Atelier({ glow: 0.28 });
  const block = (ring, foot, top, ridge, levels, step = 3.4, gable = false) => {
    const [[u0, v0], , [u1, v1]] = ring;
    const [w, d] = [u1 - u0, v1 - v0];
    a.volume(ring, foot - 2.5, top, STONE, { roof: false }).hip([(u0 + u1) / 2, (v0 + v1) / 2], Math.max(w, d), Math.min(w, d), top, ridge, TILE, { turn: d > w ? 90 : 0, gable });
    a.facades(ring, foot, top, STONE, (long) => ({ floors: levels.map(([low, high, wide]) => [low, high, wide, Math.max(1, Math.round(long / step)), 'v']), bands: [] }));
  };
  const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  block(rect(-29.1, -30.8, -16.8, -12.6), 47.9, 56.8, 59.4, [[0.7, 3.2, 1.2], [4.8, 7, 1.15]]);
  block(rect(-21.4, -14.4, -0.3, -2.1), 48.2, 55, 57.6, [[0.6, 2.9, 1.2], [4, 5.9, 1.1]], 3.6, true);
  block(rect(-22.4, 14.6, -0.3, 26.4), 47.8, 53.6, 56, [[0.6, 2.8, 1.3]], 4.6, true);
  block(rect(-30, 3.4, -23.3, 13.3), 49.2, 52.8, 54.4, [[0.6, 2.4, 1]], 4, true);
  a.box([-0.6, 6.3], 0.5, 16.6, 46, 50.6, STONE, { part: 'wall' }); // mur de la cour
  // Petite orangerie en hémicycle.
  const orangery = [[14.1, 9.4], [14.6, 7.6], [16.4, 6.6], [18.8, 6.2], [21.4, 6.5], [23.1, 7.4], [23.8, 10.3], [21.1, 11.4], [20.2, 12.7], [18.1, 12.5], [15.2, 13.4]];
  a.volume(orangery, 43.5, 50.6, STONE, { roof: false }).crown(orangery, 50.6, 51.8, TILE, { inset: 0.4 });
  a.facades(orangery, 46.2, 50.6, STONE, (long, i) => (i > 0 && i < 6 && long > 1.8 ? { floors: [[0.2, 3.2, 1.3, 1, 'a']], bands: [3.7] } : { bands: [3.7] }));
  return a.done();
}
