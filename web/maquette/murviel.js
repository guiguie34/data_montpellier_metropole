// Altimurium, l'oppidum de Murviel : esplanade du forum, mur à niches, bases des édifices et blocs rangés.
// Tracés relevés sur l'orthophoto IGN, altitudes LiDAR HD ; hauteur des arases supposée (0,4 à 0,9 m). Rien n'est reconstitué.
import { Atelier } from './atelier.js';

const [STONE, PALE] = ['#cfc3a6', '#e9e1cd'];

export function build() {
  const a = new Atelier({ glow: 0.05 });
  const wall = (points, y, high = 0.6, thick = 0.7) => points.slice(1).forEach((q, i) => {
    const p = points[i];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    a.box([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], long + thick * 0.6, thick, y - 1.6, y + high, STONE, { turn: Math.atan2(q[1] - p[1], q[0] - p[0]) * 57.29578, part: 'wall' });
  });
  // Bande claire au pied du mur nord-ouest, talus et niches en demi-cercle.
  const [a0, a1, b1, b0] = [[-27, 50.5], [32.7, 54.7], [31.8, 46.7], [-32, 41.9]];
  a.parts.trim.quad([b0[0], 151, -b0[1]], [b1[0], 151.7, -b1[1]], [a1[0], 155.6, -a1[1]], [a0[0], 155.6, -a0[1]], PALE);
  const n = 13;
  for (let i = 0; i < n; i += 1) {
    const at = (t) => [a0[0] + (a1[0] - a0[0]) * t, a0[1] + (a1[1] - a0[1]) * t];
    const [p, q] = [at(i / n), at((i + 1) / n)];
    const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    wall(Array.from({ length: 7 }, (_, k) => { const s = Math.PI - (k * Math.PI) / 6; return [mid[0] + 2.3 * Math.cos(s), mid[1] + 1.9 * Math.sin(s) + Math.cos(s) * 0.16]; }), 155.6, 2.6, 0.6);
  }
  // Limite est de l'esplanade, et bases des édifices du côté sud.
  wall([[32.9, 46], [33.4, 37.9], [33.8, 24.8], [32.6, 13]], 150.4, 0.5);
  wall([[-9.3, 26.5], [-6.6, 14.5], [-7.5, 7.4]], 149, 0.6);
  wall([[-7.5, 7.4], [5.2, 6], [15.4, 6.7]], 149.2, 0.8);
  wall([[-7.5, 7.4], [-6.5, -1.4], [-4.7, -12.5], [4.6, -11.8], [9.2, -11.5], [8.7, -4.1], [2.8, 0.2]], 148.4, 0.9);
  wall([[-6.5, -1.4], [2.8, 0.2], [4.6, -11.8]], 148.6, 0.7);
  wall([[-14.1, 7], [-7.5, 7.4]], 149, 0.6);
  wall([[-33, 4.2], [-24.2, 4.4], [-23.8, -1.2]], 148.8, 0.5);
  wall([[-36.3, 24.6], [-32, 3.4]], 149, 0.45);
  wall([[-12.3, -5.1], [-5.2, -12.1]], 147.6, 0.7);
  wall([[32.3, 13], [25.9, 4.6], [22.6, 4.9], [23.7, 2.1]], 149.4, 0.9);
  wall([[33.3, 6.1], [33.8, -1.4], [25.5, -2.9], [25.9, 4.6]], 149.6, 0.6);
  wall([[43.1, -26.9], [53.2, -31.4], [57.7, -36.2]], 149, 0.5);
  // Blocs d'architecture alignés dans l'herbe, le long du chemin.
  const lot = ([p, q, r, s], rows, each, y) => {
    for (let i = 0; i < rows; i += 1) for (let k = 0; k < each; k += 1) {
      const [t, w] = [(i + 0.5) / rows, (k + 0.5) / each];
      const [x, z] = [0, 1].map((c) => (p[c] * (1 - t) + s[c] * t) * (1 - w) + (q[c] * (1 - t) + r[c] * t) * w);
      const h = ((i * 7 + k * 13) % 10) / 10;
      if (h < 0.85) a.box([x, z], 0.7 + h * 0.5, 0.55 + h * 0.3, y - 0.8, y + 0.3 + h * 0.35, h > 0.5 ? PALE : STONE, { turn: 40 + h * 14, part: 'wall' });
    }
  };
  lot([[33.3, -8], [21.4, -11.6], [16.7, -18], [32.8, -20.6]], 6, 15, 149.8);
  lot([[45.3, -6.2], [55.9, -10.1], [54.6, -24.7], [42.8, -23.2]], 11, 6, 149.5);
  return a.done();
}
