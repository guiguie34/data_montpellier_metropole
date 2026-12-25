// Le Triangle (1978) : immeuble-lame en gradins, d'environ 34 m d'altitude à l'ouest à 97 m à l'est.
// Contour IGN dent par dent, altitudes LiDAR HD, façades d'après photos de rue (Panoramax) ; nombre de travées simplifié.
import { Atelier } from './atelier.js';

const [BEIGE, BROWN, GLASS, DARK] = ['#cdb98c', '#6e4a3c', '#9fc2cf', '#8d8a82'];
// [sud gauche, sud droite, nord droite, nord gauche, sommet]
const TEETH = [
  [[-36.5, -15.3], [-29.6, -17.8], [-29.8, 2], [-36.5, 2.1], 49.6], [[-29.6, -14.1], [-21.7, -17.1], [-22.2, 1.5], [-29.6, 2], 55.2],
  [[-21.7, -15.8], [-14, -18.4], [-14, 1.6], [-21.7, 2.6], 61], [[-14, -15.8], [-6, -18.2], [-6, 3.1], [-14, 5.4], 66],
  [[-6, -15.6], [2, -18.2], [1.2, 4.1], [-6, 5.8], 70.2], [[2, -15.9], [10, -18.5], [9.8, 4], [1.2, 5.8], 75.4],
  [[10, -15.7], [17.8, -18.3], [17.5, 3.9], [9.8, 5.9], 79.8], [[17.8, -15.5], [25.6, -18.1], [25.6, 3.4], [17.5, 5.9], 84.2],
  [[25.6, -14.4], [34, -17.3], [36.8, 2.4], [25.6, 5.1], 88.4], [[34, -13.9], [41.6, -16.8], [44.8, 2], [36.8, 5], 93],
  [[41.6, -13.6], [51.7, -19.2], [57.5, -0.6], [44.8, 5.2], 97],
];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.12 });
  // Un pan : bandes de béton verticales, et entre elles vitres et allèges brunes empilées ; caissons en saillie en haut.
  const face = (from, to, low, top, k) => {
    const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const [x, y] = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
    const turn = Math.atan2(y, x) * 57.29578;
    const at = (s, out) => [from[0] + x * s + y * out, from[1] + y * s - x * out];
    a.box(at(1.5, 0.3), 2.6, 0.7, low, top + 0.6, BEIGE, { turn, part: 'wall' });
    a.box(at(long - 0.4, 0.3), 0.7, 0.7, low, top + 0.6, '#e2ddd0', { turn, part: 'wall' });
    const [s0, s1] = [2.9, long - 0.8];
    a.curtain(at(s0, -0.1), at(s1, -0.1), low, top - 0.5, 2, 1, { glass: GLASS, frame: '#d8d4c6', wide: 0.1 });
    for (let h = low; h < top - 1.5; h += 2.85) a.box(at((s0 + s1) / 2, 0.2), s1 - s0, 0.5, h, h + 1.25, BROWN, { turn });
    if (k > 2) a.box(at(long * 0.52, 0.9), 2.7, 1.6, top - 9 - (k % 2) * 4, top - 2 - (k % 2) * 4, BEIGE, { turn, part: 'wall' });
  };
  // Aile basse de l'ouest, en escalier.
  [[-59.7, -55.5, 34], [-55.5, -51.6, 38], [-51.6, -47.6, 40], [-47.6, -44.2, 42.6], [-44.2, -40.4, 44.6], [-40.4, -36.5, 47.4]].forEach(([u, w, top]) => {
    a.volume([[u, -11.9], [w, -11.9], [w, 1.9], [u, 1.9]], 26, top, BEIGE, { roof: DARK });
    if (top > 39) for (const [p, q] of [[[u, -11.9], [w, -11.9]], [[w, 1.9], [u, 1.9]]]) a.facade(p, q, 35.5, top, BEIGE, { floors: [[0.7, 2.4, 1.6, 1]].concat(top > 42 ? [[3.6, 5.3, 1.6, 1]] : []), bands: [] });
  });
  TEETH.forEach(([s0, s1, n1, n0, top], k) => {
    a.volume([s0, s1, n1, n0], 26, top, BEIGE, { roof: DARK });
    a.box([(s0[0] + s1[0]) / 2, -6], 3.6, 5, top, top + 1.8, '#a39f95');
    face(s0, s1, 43.4, top, k);
    face(n1, n0, 37, top, k + 1);
  });
  // Pignon est, presque aveugle.
  a.facade([51.7, -19.2], [57.5, -0.6], 34, 97, BEIGE, { floors: Array.from({ length: 19 }, (_, i) => [6 + i * 2.85, 7.6 + i * 2.85, 1.1, 2]), bands: [] });
  // Socle vitré côté esplanade.
  const base = [[-36.5, -19.4], [52, -20.4], [52, -13], [-36.5, -13]];
  a.volume(base, 33, 43, '#7a5444', { roof: '#9a958a' });
  a.curtain([-36.5, -19.4], [52, -20.4], 35.2, 42.4, 44, 3, { glass: '#8fb0bd', frame: '#6b4638', wide: 0.16 });
  return a.done();
}
