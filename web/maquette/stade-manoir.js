// Stade Yves-du-Manoir (rugby) : anneau de tribunes, tribune d'honneur droite à l'est, toitures blanches en porte-à-faux.
// Contour et orthophoto IGN, altitudes LiDAR HD ; gradins et charpente simplifiés. u vers l'est de la pelouse, v le long du terrain.
import { Atelier } from './atelier.js';

// Bord extérieur, bord intérieur du toit : tour dans le sens direct depuis le sud de la tribune est.
const RING = [
  [64.4, -107, 33, -109], [64.4, -84, 33, -84], [64.4, -60, 33, -60], [64.4, -30, 33, -30], [64.4, 0, 33, 0], [65.5, 26, 33, 26], [66, 50, 33, 50], [58.6, 71, 30, 64], [45, 87, 21, 74],
  [22, 98, 8, 79], [-5, 101, -7, 79.5], [-32, 95, -23, 77], [-52, 80, -37, 69], [-64, 58, -46, 53], [-71, 36, -50, 34], [-75, 2, -52, 0], [-72, -36, -49, -32],
  [-66, -55, -44, -50], [-55, -72, -34, -62], [-39, -86, -20, -68.5], [-10, -95.4, -4, -70.5], [14, -91.6, 13, -70], [32.5, -80, 32.5, -62],
];
const [WHITE, SEAT, SEAT2, GREY] = ['#f2f3f3', '#5b86b8', '#dfe4e8', '#c3c5c5'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.16 });
  const t = a.parts.trim;
  const G = 53.2;
  const mix = (r, k) => [r[0] + (r[2] - r[0]) * k, r[1] + (r[3] - r[1]) * k];
  const p = ([u, v], y) => [u, y, -v];
  for (let i = 0; i + 1 < RING.length; i += 1) {
    const [r, s] = [RING[i], RING[i + 1]];
    const main = i < 6; // tribune d'honneur
    const [out, inn] = main ? [78.3, 79.7] : [76.8, 77.5];
    const quad = (k0, y0, k1, y1, color, f = t) => { // bande d'un secteur, vue de dessus
      f.quad(p(mix(r, k0), y0), p(mix(s, k0), y0), p(mix(s, k1), y1), p(mix(r, k1), y1), color);
    };
    quad(0, out, 1, inn, WHITE);
    quad(1, inn - 0.9, 0, out - 1.6, '#e2e5e6');
    quad(1, inn, 1, inn - 0.9, WHITE);
    // Façade : socle, vitrage, bardage clair ajouré sous la rive.
    quad(0, 50, 0, 57.4, GREY, a.parts.wall);
    quad(0.02, 57.4, 0.02, 61, '#a9bcc6', a.parts.glass);
    quad(0, 61, 0, 73.2, '#e7e9ea', a.parts.wall);
    quad(0.02, 73.2, 0.02, out, '#8d979d');
    for (let b = 1; b < 7; b += 1) quad(-0.006, 61 + b * 1.74, -0.006, 61.14 + b * 1.74, '#c9cdd0');
    // Gradins, deux volées et une coursive vitrée côté honneur.
    const rows = 15;
    for (let n = 0; n < rows; n += 1) {
      const [k, k2] = [1.06 - n * 0.056, 1.06 - (n + 1) * 0.056];
      const y = G + 1 + n * 1.02 + (n > 7 ? 1.6 : 0);
      quad(k, n ? y - 1.02 : G - 1, k, y, n === 8 && main ? '#5c6c76' : GREY);
      quad(k2, y, k, y, (i + (n >> 2)) % 5 ? SEAT : SEAT2);
    }
    quad(0.22, 71, 0.22, out, '#b4babd');
    // Consoles de charpente.
    const from = p(mix(r, 0.1), out - 2.6);
    const to = p(mix(r, 0.9), inn - 1);
    t.quad(from, to, [to[0], to[1] + 0.3, to[2]], [from[0], from[1] + 2.2, from[2]], '#cfd3d5');
    t.quad(to, from, [from[0], from[1] + 2.2, from[2]], [to[0], to[1] + 0.3, to[2]], '#cfd3d5');
  }
  for (const [r, flip] of [[RING[0], true], [RING[RING.length - 1], false]]) { // pignons
    const [o, n] = [p(mix(r, 0), 50), p(mix(r, 0.95), 50)];
    const [ot, nt] = [p(mix(r, 0), 77), p(mix(r, 0.95), 55)];
    if (flip) a.parts.wall.quad(n, o, ot, nt, GREY); else a.parts.wall.quad(o, n, nt, ot, GREY);
  }
  for (const [u, v, x, y] of [[-79, 60, -54, 46], [-55, -84, -31, -68]]) { // mâts d'éclairage inclinés
    a.round([u, v], [[0.9, 50], [0.7, 88], [0.5, 96]], '#d5d8da', { sides: 8, part: 'trim' });
    a.box([u, v], 7, 1, 92, 97, '#eef0f1', { turn: Math.atan2(y - v, x - u) * 57.3 + 90 }).box([u + 0.02 * (x - u), v + 0.02 * (y - v)], 6.4, 0.9, 92.4, 96.6, '#fff6e0', { turn: Math.atan2(y - v, x - u) * 57.3 + 90, part: 'lit' });
  }
  for (const v of [-58, 58]) for (const u of [-11.8, -6.2]) a.round([u, v], [[0.09, 53], [0.07, 66]], '#ffffff', { sides: 6, part: 'trim' }); // poteaux
  for (const v of [-58, 58]) a.box([-9, v], 5.6, 0.12, 56, 56.14, '#ffffff');
  return a.done();
}
