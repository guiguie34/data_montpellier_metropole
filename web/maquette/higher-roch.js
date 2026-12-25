// Higher Roch (Brenac & Gonzalez, 2022) : dix-sept niveaux de terrasses ondulantes, résille métallique, socle commercial.
// Contour et orthophoto IGN, altitudes LiDAR HD, façades d'après photos de rue (Panoramax) ; ondulation de chaque étage restituée.
import { Atelier } from './atelier.js';

const [WHITE, WOOD, GLASS] = ['#f4f4f1', '#d3b096', '#9db1ba'];
const FOOT = [[-17, -8], [-13.8, -14], [-4, -18.6], [5, -17.6], [8.7, -10], [9.4, -4], [8, 2.5], [7.6, 6.6], [3.8, 9.3], [-4, 9.3], [-9.1, 6.4], [-11.4, 0]];
const MID = [-2.4, -4.6];
const N = 60;

/** Contour régulier de l'étage `k`, agrandi de `grow`, ondulé de `wave` ; les étages bas descendent en gradins vers le nord. */
function floor(k, y, grow, wave) {
  const reach = Math.max(0, 45 - y) * 0.95;
  return Array.from({ length: N }, (_, i) => {
    const q = (i * 2 * Math.PI) / N;
    const [c, s] = [Math.cos(q), Math.sin(q)];
    let r = 0;
    FOOT.forEach(([u, v], j) => { // distance au contour dans cette direction
      const [x, z] = FOOT[(j + 1) % FOOT.length];
      const [a, b, d, e] = [u - MID[0], v - MID[1], x - u, z - v];
      const det = c * e - s * d;
      const t = (a * e - b * d) / det;
      const w = (a * s - b * c) / det;
      if (t > 0 && w >= -1e-6 && w <= 1 + 1e-6) r = Math.max(r, t);
    });
    r += grow + wave * (Math.sin(4 * q + k * 0.55) + 0.6 * Math.sin(7 * q - k * 0.8));
    const v = MID[1] + r * s;
    return [MID[0] + r * c, v + (v > 2 ? reach * Math.min(1, (v - 2) / 5) : 0)];
  });
}

export function build() {
  const a = new Atelier({ stone: false, glow: 0.1 });
  const { trim, wall } = a.parts;
  // Socle commercial de l'îlot.
  const base = [[11.9, 45.6], [-7.5, 8.6], [-17.2, -8], [-13.8, -14.2], [-4, -19], [5.4, -18], [9, -10], [20.8, 8], [20.8, 14.2], [30.4, 18.7], [41.3, 11.7], [34, 33.3], [22.9, 27.3], [16, 31.2]];
  a.volume(base, 25, 32.6, WHITE, { roof: '#cfc9bd' });
  a.facades(base, 26.8, 32.6, WHITE, (long) => {
    if (long < 5) return null;
    const n = Math.max(1, Math.round(long / 5.6));
    return { shops: Array.from({ length: n }, (_, i) => ['S', (i * long) / n + 0.5, ((i + 1) * long) / n - 0.5, 4.3]), bands: [4.9] };
  });
  const levels = 16;
  let last = null;
  for (let k = 0; k < levels; k += 1) {
    const y = 33 + k * 2.95;
    const edge = floor(k, y, 0.9 - k * 0.05, 0.62);
    const core = floor(k, y, -2.3, 0);
    const lift = edge.map((_, i) => 0.42 * Math.sin((i * 10 * Math.PI) / N + k * 0.9));
    edge.forEach(([u, v], i) => {
      const j = (i + 1) % N;
      const [x, z] = edge[j];
      const [c, d] = [core[i], core[j]];
      const [h, g] = [y + lift[i], y + lift[j]];
      trim.quad([u, h, -v], [x, g, -z], [d[0], y, -d[1]], [c[0], y, -c[1]], '#d8d0c2');
      trim.quad([c[0], y - 0.3, -c[1]], [d[0], y - 0.3, -d[1]], [x, g - 0.3, -z], [u, h - 0.3, -v], WOOD);
      wall.quad([u, h - 0.4, -v], [x, g - 0.4, -z], [x, g + 0.22, -z], [u, h + 0.22, -v], WHITE);
      wall.quad([x, g, -z], [u, h, -v], [u, h + 0.22, -v], [x, g + 0.22, -z], WHITE);
      if (k < levels - 1) wall.quad([c[0], y, -c[1]], [d[0], y, -d[1]], [d[0], y + 2.65, -d[1]], [c[0], y + 2.65, -c[1]], WOOD);
      if (k < levels - 1 && (i + k * 2) % 6 < 4) a.curtain(c, d, y + 0.1, y + 2.45, 1, 1, { glass: GLASS, frame: '#e8e6e0', wide: 0.08 });
      if (i % 2 === 0) a.box([u + (c[0] - u) * 0.04, v + (c[1] - v) * 0.04], 0.05, 0.05, h, h + 1.1, '#aab0b2');
      if (last && i % 5 === 0) { // résille : diagonales d'un rebord à l'autre
        for (const to of [i + 3, i - 3]) {
          const m = (to + N) % N;
          const [p, q] = [last.edge[i], edge[m]];
          const [s, t] = [last.y + last.lift[i], y + lift[m] - 0.4];
          for (const way of [1, -1]) {
            const w = 0.05 * way;
            trim.quad([p[0], s, -p[1]], [p[0], s + w * 2, -p[1]], [q[0], t + w * 2, -q[1]], [q[0], t, -q[1]], '#d5d9da');
            trim.quad([p[0] - w, s, -p[1]], [p[0] + w, s, -p[1]], [q[0] + w, t, -q[1]], [q[0] - w, t, -q[1]], '#d5d9da');
          }
        }
      }
    });
    last = { edge, lift, y };
  }
  // Couronnement : locaux techniques et bassin du dernier niveau.
  a.volume([[-9, -7], [4, -9], [6.5, 1], [1, 5], [-7, 3.6]], 77.2, 81.6, WHITE, { roof: '#c4c2bb' });
  a.box([-1.5, -2], 7, 5, 81.6, 84.2, '#dcdedd').box([-3, -13.6], 11, 2.6, 77.3, 77.7, '#5bb5cd', { part: 'glass', turn: -4 });
  return a.done();
}
