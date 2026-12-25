// Faculté de médecine, campus Arnaud-de-Villeneuve (F. Fontès, 2017) : dalle claire sur une forêt de poteaux, volumes hauts en retrait.
// Contour et orthophoto IGN, altitudes LiDAR HD, façades d'après photos de rue lointaines (Panoramax). u vers le tram, v vers le nord.
import { Atelier } from './atelier.js';

const [WHITE, PALE] = ['#efece4', '#e3ddcf'];
const EDGE = [[-16.1,82.6],[12.8,65.8],[13.2,53.6],[15.5,44.0],[19.3,35.5],[27.4,24.6],[36.0,17.5],[42.6,14.1],[42.6,-52.1],[7.0,-62.0],[-2.4,-62.2],[-2.6,-60.6],[-4.5,-60.7],[-4.1,-54.6],[-6.9,-54.5],[-7.0,8.2],[-16.9,25.8],[-36.8,37.5],[-35.7,39.2],[-40.1,41.0]];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.16 });
  const area = EDGE.reduce((s, [u, v], i) => { const [x, y] = EDGE[(i + 1) % EDGE.length]; return s + u * y - x * v; }, 0);
  const edge = area > 0 ? EDGE : [...EDGE].reverse();
  a.volume(edge, 60.1, 61.2, WHITE, { roof: '#d8d4c9' });
  a.flat([...edge], 60.1, '#d9d5ca');
  // Parois de verre en retrait et poteaux inclinés.
  edge.forEach((p, i) => {
    const q = edge[(i + 1) % edge.length];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (long < 2) return;
    const way = [(q[0] - p[0]) / long, (q[1] - p[1]) / long];
    const at = (s, d) => [p[0] + way[0] * s + way[1] * d, p[1] + way[1] * s - way[0] * d];
    a.volume([at(0, -5), at(0, -3), at(long, -3), at(long, -5)], 46.5, 60.1, '#8b9ba1', { roof: false, part: 'glass' });
    a.curtain(at(0, -3), at(long, -3), 48.8, 60.1, Math.max(1, Math.round(long / 2.2)), 4, { glass: '#aebfc4', frame: PALE });
    for (let s = 1; s < long; s += 2.6) {
      const n = Math.round(s * 7 + i * 3);
      const [b, t] = [at(s, -0.7), at(Math.min(long, Math.max(0, s + ((n % 5) - 2) * 0.5)), -0.5 - (n % 3) * 0.5)];
      const w = 0.11;
      for (const [x, z] of [[w, 0], [0, w], [-w, 0], [0, -w]]) a.parts.trim.quad([b[0] + x - z, 47.5, -(b[1] + z + x)], [b[0] + x + z, 47.5, -(b[1] + z - x)], [t[0] + x + z, 60.2, -(t[1] + z - x)], [t[0] + x - z, 60.2, -(t[1] + z + x)], WHITE);
    }
  });
  const block = (plan, top) => {
    a.volume(plan, 61, top, WHITE, { roof: '#d3cfc4' });
    a.facades(plan, 61.2, top, WHITE, (long) => (long > 5 ? { floors: Array.from({ length: Math.floor((top - 62) / 3.4) }, (_, k) => [1 + k * 3.4, 3 + k * 3.4, 1.7, Math.round(long / 2.8)]), bands: [] } : null));
  };
  block([[-6.4, -58], [9, -58], [9, 8], [-6.4, 8]], 66.6);
  block([[-6, -37], [22, -37], [22, -23], [-6, -23]], 70.6);
  block([[-6.4, 8], [9, 8], [6, 27], [-18, 43], [-34, 42], [-36, 38], [-17, 26]], 69.8);
  block([[-16, 44], [-4, 38], [4, 54], [-8, 61]], 70.8);
  // Jardins suspendus.
  for (const [u, v, l, d] of [[27, -10, 14, 12], [28, -46, 16, 10], [18, 8, 10, 8], [0, 66, 12, 9]]) a.box([u, v], l, d, 61.2, 61.7, '#8ba06a').box([u + 1, v], l * 0.4, d * 0.5, 61.7, 62.8, '#6f8a55');
  return a.done();
}
