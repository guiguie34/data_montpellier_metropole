// Château de Lavérune : long corps de logis sur le parc, retour au sud et ailes sur la cour.
// Contours IGN, altitudes LiDAR HD ; façades supposées (seules les ruelles arrière sont photographiées).
import { Atelier } from './atelier.js';

const [STONE, TILE, G] = ['#dcc9a2', '#c68f6e', 31];

export function build() {
  const a = new Atelier();
  const front = (rows, n = 3.6) => (long) => (long < 5 ? null : {
    shops: [['A', long / 2 - 1.2, long / 2 + 1.2, 3.4]],
    floors: [[1, 3, 1.15, Array.from({ length: Math.round(long / n) }, (_, i) => ((i + 0.5) * long) / Math.round(long / n)).filter((x) => Math.abs(x - long / 2) > 2.2)], ...Array.from({ length: rows }, (_, i) => [5 + i * 4.1, 7.6 + i * 4.1, 1.15, Math.round(long / n), i ? 'v' : 'vp'])],
    bands: [4.3],
  });
  // Corps principal : partie sud haute, partie nord plus basse.
  a.range([-14.4, -4.2], [-14.4, -54.7], 11.6, 30, G, 43.2, 45.9, STONE, { tile: TILE, front: front(2), back: front(2) });
  a.range([-12.4, 54], [-12.4, -4.2], 9.2, 30, G, 39, 41.4, STONE, { tile: TILE, front: front(1), back: front(1) });
  // Retour sud et ailes de la cour.
  a.range([-3, -55.6], [21.4, -58.4], 11.6, 30, G, 41.2, 44, STONE, { tile: TILE, front: front(2), back: front(2) });
  a.range([-2.8, -30.8], [13.9, -30.8], 8.8, 30, G, 40.4, 42.6, STONE, { tile: TILE, front: front(1), back: front(1) });
  a.range([-2.8, -17.6], [8.6, -17.4], 9.4, 30, G, 42.4, 44.4, STONE, { tile: TILE, front: front(1), back: front(1) });
  a.range([-3.4, 9], [20.4, 4.4], 8, 30, G, 39, 41.6, STONE, { tile: TILE, front: front(1), back: front(1) });
  a.volume([[-3, 38], [2.9, 37.7], [8.1, 45.3], [6, 52.7], [-3, 53.4]], 30, 39.4, STONE, { roof: TILE });
  // Portail d'honneur de la cour, entre les deux ailes.
  a.box([12.6, -26.4], 0.8, 0.8, 30, 34.6, STONE, { part: 'wall' });
  // Longue dépendance à l'est.
  a.range([21.6, -14.6], [33.5, -54.2], 9, 30, G, 38.6, 40.8, '#d6c7a9', { tile: TILE });
  a.facade([33.5, -54.2], [43, -53.7], G, 38.6, '#d6c7a9', { shops: [['A', 3, 6, 3.4]], floors: [[4.6, 6, 1, 2, 'v']] });
  return a.done();
}
