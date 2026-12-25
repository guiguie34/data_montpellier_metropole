// Station Occitanie : deux verrières sur poteaux de part et d'autre des voies, rotonde habillée de résille, mât et bâtiment rouge.
// Contours et pentes relevés sur l'orthophoto et le LiDAR HD ; matières d'après photos de rue (Panoramax) ; hauteur du mât estimée.
import { Atelier } from './atelier.js';

const [SHEET, STEEL, RED, G] = ['#cbd9dc', '#9aa2a5', '#a8483a', 48.8];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.2 });
  const t = a.parts.trim;
  /** Verrière mince : bords ouest et est donnés rangée par rangée, [u ouest, u est, v], altitude selon u. */
  const roof = (rows, height, posts) => {
    for (let i = 1; i < rows.length; i += 1) {
      const [[w0, e0, v0], [w1, e1, v1]] = [rows[i - 1], rows[i]];
      const p = (u, v, d = 0) => [u, height(u) + d, -v];
      t.quad(p(w0, v0), p(e0, v0), p(e1, v1), p(w1, v1), SHEET);
      t.quad(p(w1, v1, -0.12), p(e1, v1, -0.12), p(e0, v0, -0.12), p(w0, v0, -0.12), '#aebfc4');
      const long = e0 - w0;
      for (let k = 0; long > 0.5 && k < Math.ceil(long / 2.4); k += 1) { // chevrons
        const [x0, x1] = [w0 + (long * k) / Math.ceil(long / 2.4), w0 + (long * (k + 1)) / Math.ceil(long / 2.4)];
        const y = (height(x0) + height(x1)) / 2;
        a.box([(x0 + x1) / 2, v0], x1 - x0, 0.14, y - 0.32, y + 0.06, STEEL);
      }
    }
    for (const [u, v] of posts) a.round([u, v], [[0.14, G - 0.6], [0.11, height(u) - 0.1]], STEEL, { sides: 8 });
  };
  // Verrière ouest, en croissant.
  const west = Array.from({ length: 17 }, (_, i) => { const v = -26.6 + i * 2.525; const s = (v + 6.4) / 20.2; return [10.3 - 5.9 * Math.sqrt(Math.max(0, 1 - s * s)), 10.3, v]; });
  roof(west, (u) => 54.8 + (u - 4) * 0.13, [-20, -14, -8, -2, 4].map((v) => [8.6, v]));
  // Verrière est, plus haute, relevée vers le parvis ; elle contourne la rotonde.
  const edge = [[-35, 29], [-31, 29], [-27, 28.3], [-23, 27.6], [-19, 26.6], [-16, 22.8], [-12, 21.2], [-8, 21.2], [-5, 22.6], [-2, 23.4], [2, 22.6], [4.4, 21.8]];
  roof(edge.map(([v, e], i) => [i ? 15 : 20, e, v]), (u) => 56.7 + (u - 15) * 0.2, [-31, -24, -17, -10, -3, 3].flatMap((v) => [[16.6, v], [v < -18 ? 26 : 20.4, v]]));
  // Poutrelles au-dessus des voies.
  for (const v of [6, 1, -4, -9, -14, -21]) {
    a.box([12.6, v], 5.6, 0.22, 56.1, 56.5, STEEL);
    for (const u of [10, 15.2]) a.box([u, v], 0.22, 0.22, 55.2, 56.5, STEEL);
  }
  // Rotonde ovale, évasée vers le haut : nappe claire, trame de résille, couronne ouverte.
  const M = [24.9, -10.6];
  const oval = (k, n = 28) => Array.from({ length: n }, (_, i) => { const q = (i * 2 * Math.PI) / n; return [M[0] + 3.6 * k * Math.cos(q), M[1] + 6 * k * Math.sin(q)]; });
  const [foot, top, core] = [oval(0.84), oval(1), oval(0.9)];
  foot.forEach((p, i) => {
    const j = (i + 1) % foot.length;
    a.parts.wall.quad([p[0], G - 0.6, -p[1]], [foot[j][0], G - 0.6, -foot[j][1]], [top[j][0], 61.2, -top[j][1]], [top[i][0], 61.2, -top[i][1]], '#c3cbca');
    t.quad([top[j][0], 61.2, -top[j][1]], [top[i][0], 61.2, -top[i][1]], [core[i][0], 59.6, -core[i][1]], [core[j][0], 59.6, -core[j][1]], '#dfe3e2');
    for (let k = 0; k < 8; k += 1) { // carreaux clairs, un sur deux
      const at = (n, s) => { const f = s / 8; const c = [n % foot.length].map((m) => [foot[m][0] + (top[m][0] - foot[m][0]) * f, foot[m][1] + (top[m][1] - foot[m][1]) * f])[0]; const out = 1.012; return [M[0] + (c[0] - M[0]) * out, G + 0.2 + f * 12, -(M[1] + (c[1] - M[1]) * out)]; };
      if ((i + k) % 2) t.quad(at(i, k + 0.08), at(i + 1, k + 0.08), at(i + 1, k + 0.92), at(i, k + 0.92), '#d6dbd8');
    }
  });
  a.flat(core, 59.7, '#8f918e').box([M[0], M[1] - 5.2], 2, 1.2, G - 0.4, G + 2.6, '#54707a', { part: 'glass' });
  a.volume([[23.2, -4.6], [27.6, -4.6], [27.6, 0.8], [23.2, 0.8]], G - 0.8, 54.6, '#c3cbc9', { roof: '#9b9d99' });
  for (const [p, q] of [[[27.6, -4.6], [27.6, 0.8]], [[27.6, 0.8], [23.2, 0.8]]]) a.curtain(p, q, G, 54.4, 4, 5, { glass: '#b4c4c0', frame: '#eef0ec', wide: 0.14 });
  // Mât à haubans, au pied de la rotonde.
  a.round([29.4, -2.2], [[0.42, G - 0.6], [0.4, 60], [0.26, 68], [0.12, 75], [0.03, 79]], '#c9ced0', { sides: 10 });
  for (const y of [55, 58, 61, 64, 67]) a.round([29.4, -2.2], [[0.5, y], [0.5, y + 0.2]], STEEL, { sides: 10 });
  // Bâtiment rouge des locaux et de l'agence.
  const south = [[23.6, 4.3], [31.6, 4.3], [31.6, 10.9], [22, 10.9]];
  const north = [[21.2, 10.9], [31.6, 10.9], [31.6, 25.6], [27.1, 27.4], [18.4, 27.4]];
  for (const [plan, high] of [[south, 52.7], [north, 52.9]]) {
    a.volume(plan, G - 0.8, high, RED, { roof: '#8f8a84' });
    a.facades(plan, G, high, RED, (long, i) => ((plan === south && i === 2) || (plan === north && i === 0) || long < 5 ? null : { shops: Array.from({ length: Math.floor(long / 3.6) }, (_, k) => [k % 3 === 1 ? 'D' : 'S', 0.8 + k * 3.6, 3.2 + k * 3.6, 2.7]), bands: [] }));
  }
  return a.done();
}
