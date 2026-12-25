// Zénith Sud (1986) : salle sous une toile claire, trame de six pointes sur six.
// Contour IGN, altitudes LiDAR HD, trame relevée sur l'orthophoto ; murs sous la toile supposés.
import { Atelier } from './atelier.js';

const [CREAM, STEEL, G] = ['#efe8d6', '#c9ced1', 47.6];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.3 });
  const f = a.parts.wall;
  const [w, e, s, n] = [-23.4, 46.9, -51.6, 18.2];
  const [w1, e1, s1, n1] = [w + 1.6, e - 1.6, s + 1.6, n - 1.6];
  a.volume([[w + 0.6, s + 0.6], [e - 0.6, s + 0.6], [e - 0.6, n - 0.6], [w + 0.6, n - 0.6]], 46, 55, '#a9aeb0', { roof: false });
  const [du, dv] = [(e1 - w1) / 6, (n1 - s1) / 6];
  for (let i = 0; i < 6; i += 1) for (let j = 0; j < 6; j += 1) {
    const [u, v] = [w1 + (i + 0.5) * du, s1 + (j + 0.5) * dv];
    // Pointe à double pente : la toile se redresse vers son mât.
    const ring = (r, y) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [u + p * r * du / 2, y, -(v + q * r * dv / 2)]);
    const [low, mid, top] = [ring(1, 62.9), ring(0.42, 64), ring(0.05, 65.6)];
    for (let k = 0; k < 4; k += 1) { const m = (k + 1) % 4; f.quad(low[k], low[m], mid[m], mid[k], CREAM); f.quad(mid[k], mid[m], top[m], top[k], CREAM); }
    a.round([u, v], [[0.35, 65.3], [0.35, 66]], STEEL, { sides: 8 });
  }
  const [inner, outer] = [[[w1, s1], [e1, s1], [e1, n1], [w1, n1]], [[w, s], [e, s], [e, n], [w, n]]];
  inner.forEach((p, k) => { // retombée festonnée de la toile
    const m = (k + 1) % 4;
    for (let i = 0; i < 6; i += 1) {
      const at = (r, t) => [r[k][0] + (r[m][0] - r[k][0]) * t, r[k][1] + (r[m][1] - r[k][1]) * t];
      const [t0, t1, t2] = [i / 6, (i + 0.5) / 6, (i + 1) / 6];
      for (const [x, y, hx, hy] of [[t0, t1, 53, 56.4], [t1, t2, 56.4, 53]]) {
        const [p0, p1, q0, q1] = [at(outer, x), at(outer, y), at(inner, x), at(inner, y)];
        f.quad([p0[0], hx, -p0[1]], [p1[0], hy, -p1[1]], [q1[0], 62.9, -q1[1]], [q0[0], 62.9, -q0[1]], CREAM);
      }
      const post = at(outer, t0);
      a.box(post, 0.35, 0.35, 46, 53.2, STEEL);
    }
  });
  // Hall d'accueil au sud, et locaux techniques à l'est.
  a.volume([[-22.6, -57.8], [42.5, -57.8], [42.5, -51.2], [-22.6, -51.2]], 46, 51.4, '#d9d5ca', { roof: '#b9b7af' });
  a.curtain([-22.6, -57.8], [42.5, -57.8], G + 0.2, G + 3.4, 26, 1, { glass: '#a9c3cc' });
  a.box([10, -58.6], 66, 2.4, G + 3.5, G + 3.8, '#dcd8ce');
  for (const [v, d, h] of [[5.6, 6.5, 53.8], [-17.8, 9, 50.7], [27, 25, 51], [-30.9, 6.4, 53.8], [-43.2, 6.2, 53.8]]) a.box([56, v], 3, d, 46, h, '#c3c6c4', { part: 'wall' });
  for (const v of [5.6, -30.9, -43.2]) a.box([50.6, v], 8, 1.6, 51.4, 53, STEEL);
  return a.done();
}
