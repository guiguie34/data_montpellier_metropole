// Koh-I-Noor (B. Bühler, 2014) : immeuble plié en V, façade nord de verre bleu à lames, terrasses blanches facettées au sud.
// Contour BD TOPO, altitudes LiDAR HD, face nord d'après photos de rue (Panoramax), face sud supposée d'après l'orthophoto.
import { Atelier } from './atelier.js';

const [WHITE, BASE, GLASS] = ['#eef0ef', '#a5a6a8', '#a9c6dc'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.12 });
  const plan = [[-31.5, -17.4], [12.6, -17.4], [27, 5.4], [30.4, 12.1], [15.1, 17.3], [4.4, -0.9], [-23.7, -2.1], [-34.2, -1]];
  const G = 13.2;
  a.volume(plan, 11, 34.4, WHITE, { roof: '#c9c7c0' });
  const floors = 7;
  const level = (k) => G + 3.2 + k * 2.94;
  plan.forEach((p, i) => {
    const q = plan[(i + 1) % plan.length];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const south = i < 3;
    a.curtain(p, q, G - 1.5, level(0), 1, 1, { glass: BASE, frame: BASE, part: 'trim' });
    if (!south) {
      a.curtain(p, q, level(0), 34.4, Math.round(long / 1.2), floors - 1, { glass: GLASS, frame: '#e8ebec', wide: 0.13 });
      const way = [(q[0] - p[0]) / long, (q[1] - p[1]) / long];
      for (let s = 0.6, n = 0; s < long; s += 1.2, n += 1) for (let k = 0; k < floors - 1; k += 1) { // lames verticales irrégulières
        if ((n * 7 + k * 3) % 5 > 2) continue;
        a.box([p[0] + way[0] * s + way[1] * 0.55, p[1] + way[1] * s - way[0] * 0.55], 0.4, 0.08, level(k) + 0.3, level(k + 1) - 0.1, (n + k) % 3 ? '#8d8f90' : '#c9ccce', { turn: Math.atan2(way[1], way[0]) * 57.3 + 50 });
      }
      return;
    }
    // Sud : balcons en dents de scie.
    for (let k = 0; k < floors - 1; k += 1) {
      const y = level(k);
      const teeth = Math.max(2, Math.round(long / 7));
      const way = [(q[0] - p[0]) / long, (q[1] - p[1]) / long];
      const at = (s, d) => [p[0] + way[0] * s + way[1] * d, p[1] + way[1] * s - way[0] * d];
      a.curtain(p, q, y, y + 2.7, teeth * 3, 1, { glass: '#a4b9c6', frame: WHITE });
      for (let t = 0; t < teeth; t += 1) {
        const [s0, s1] = [(t * long) / teeth, ((t + 1) * long) / teeth];
        const peak = s0 + (s1 - s0) * (k % 2 ? 0.3 : 0.7);
        const [A, B, C] = [at(s0, 0.6), at(peak, 3.4), at(s1, 0.6)];
        a.volume([at(s0, 0), A, B, C, at(s1, 0)], y - 0.3, y, WHITE);
        for (const [m, n] of [[A, B], [B, C]]) a.box([(m[0] + n[0]) / 2, (m[1] + n[1]) / 2], Math.hypot(n[0] - m[0], n[1] - m[1]), 0.08, y, y + 1.05, '#dfe9ec', { turn: Math.atan2(n[1] - m[1], n[0] - m[0]) * 57.29578, part: (t + k) % 3 ? 'trim' : 'glass' });
      }
    }
  });
  // Attique et garde-corps vitré.
  a.volume([[-18, -14], [11, -14], [23, 5], [15, 9], [6, -5], [-18, -6]], 34.4, 37.4, WHITE, { roof: '#d5d3cc' });
  a.box([8, -9.6], 9, 3, 34.5, 34.56, '#58b2cc', { part: 'glass', turn: 0 });
  plan.forEach((p, i) => { const q = plan[(i + 1) % plan.length]; a.box([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], Math.hypot(q[0] - p[0], q[1] - p[1]), 0.06, 34.4, 35.6, '#bcd7e4', { turn: Math.atan2(q[1] - p[1], q[0] - p[0]) * 57.29578, part: 'glass' }); });
  return a.done();
}
