// Église Saint-Denis (A.-C. Daviler, 1702 ; agrandie au XIXe s.) : façade à fronton, transept, chevet arrondi.
// Contour BD TOPO, altitudes LiDAR HD, chevet et façade d'après photos de rue (Panoramax) ; décor simplifié. +v vers la place.
import { Atelier } from './atelier.js';

const [STONE, TILE] = ['#e8dcc0', '#c99073'];

export function build() {
  const a = new Atelier({ glow: 0.34 });
  const G = 28.6;
  const box = (u0, v0, u1, v1, top, ridge, along, sides) => {
    const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    a.volume(ring, 26, top, STONE, { roof: false }).hip([(u0 + u1) / 2, (v0 + v1) / 2], along ? v1 - v0 : u1 - u0, along ? u1 - u0 : v1 - v0, top, ridge, TILE, { turn: along ? 90 : 0, gable: true, over: 0.2 });
    if (sides) a.facades(ring, G, top, STONE, sides);
  };
  const lunette = (n) => (long, side) => (side % 2 ? { floors: [[7.4, 10.4, 2.6, n, 'a']], bands: [11.4] } : null);
  box(-13, -11, 0.4, 13.4, 41.2, 44.6, true, lunette(3));
  box(-17.4, -12.6, -13, 11, 35.6, 36.8, true, (l, s) => (s === 3 ? { floors: [[2.6, 5.4, 1.4, 4, 'a']], bands: [6.2] } : null));
  box(0.4, -4, 4.6, 13, 35.6, 36.8, true, null);
  box(-10.6, -11.5, 12.6, 1, 41.6, 45.2, false, (l, s) => (s === 1 ? { floors: [[7.6, 11.2, 4.6, 1, 'a']], bands: [12] } : null));
  a.round([8.6, 4.4], [[5.6, 26], [5.6, 38.6], [5.9, 38.9], [0, 41.4]], STONE, { sides: 20 }); // chapelle ronde
  box(-3.8, -32, 11.4, -11.5, 40.4, 43.8, true, (l, s) => (s % 2 ? { floors: [[6.6, 9.8, 1.8, 4, 'a']], bands: [10.8] } : null));
  // Façade : pilastres d'ordre colossal, portail, fronton triangulaire.
  const [p, q] = [[2.6, 13.6], [-15.4, 13.6]];
  a.volume([[-15.4, 12], [2.6, 12], [2.6, 13.6], [-15.4, 13.6]], 26, 42.4, STONE);
  a.facade(p, q, G, 42.4, STONE, { floors: [[8, 11, 1.7, 1, 'aP'], [3.4, 6.4, 1.3, [3.2, 14.8], 'a']], shops: [['D', 7.6, 10.4, 5.4]], bands: [1, 7.2, 12.6], columns: { at: [1, 5.2, 6.6, 11.4, 12.8, 17], low: 1, high: 12.4 } });
  a.gable([2.8, 13.8], [-15.6, 13.8], 42.4, 46.6, STONE, { depth: 1.6 }).gable([-4.4, 14.1], [-8.4, 14.1], G + 5.8, G + 7.2, STONE);
  a.round([-6.4, 13.2], [[0.1, 46.4], [0.1, 48.6]], '#4b4b4b', { sides: 6 }).box([-6.4, 13.2], 1.2, 0.14, 47.8, 48, '#4b4b4b');
  return a.done();
}
