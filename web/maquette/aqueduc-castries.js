// Aqueduc de Castries (P.-P. Riquet, 1676) : 1,1 km d'arcades entre le plateau et le château.
// Tracé BD TOPO ; sol tous les 25 m et niveau du canal lus au LiDAR HD de l'IGN. Rythme des arches estimé à 7 m. u est, v nord.
import { Atelier } from './atelier.js';

const STONE = '#ddcfae';
const LINE = [[-38.3, 420.4], [-38.5, 415.4], [-32.9, 348.1], [-31.5, 342.7], [-19.2, 305.2], [-1.8, 254.3], [21.3, 187.7], [24, 175], [14.5, 120.6], [-1.2, 32.9], [-30, -124.6], [-36.2, -154], [-43.3, -193.4], [4, -220.4], [48, -244.3], [85.5, -265.2], [118, -283.4], [138.5, -294.7], [156.4, -307], [209.1, -342.2], [239, -361.8], [258.6, -375.6], [276.5, -389.5], [292.4, -402.3], [301.3, -431.2], [308.3, -451.3], [321, -468.7]];
const GROUND = [65.2, 65.4, 65.5, 65.5, 65.2, 64.8, 64.7, 64.3, 64.2, 64.0, 63.4, 62.5, 62.4, 62.9, 63.9, 64.7, 65.7, 66.3, 67.3, 67.9, 69.3, 69.8, 70.5, 71.4, 72.1, 73.0, 73.5, 73.4, 73.3, 73.2, 72.9, 72.6, 72.0, 71.1, 69.9, 68.6, 67.7, 67.0, 66.5, 66.1, 65.4, 66.2, 67.7, 69.4, 69.5, 69.8];

const BAY = 7;
const HALF = 1.1; // demi-épaisseur
const PIER = 0.95; // demi-largeur d'une pile

export function build() {
  const a = new Atelier({ glow: 0.22 });
  const wall = a.parts.wall;
  let run = 0;
  for (let k = 1; k < LINE.length; k += 1) {
    const [p, q] = [LINE[k - 1], LINE[k]];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const way = [(q[0] - p[0]) / long, (q[1] - p[1]) / long];
    const at = (s, y, d) => [p[0] + way[0] * s + way[1] * d, y, -(p[1] + way[1] * s - way[0] * d)];
    const bays = Math.max(1, Math.round(long / BAY));
    const step = long / bays;
    for (let i = 0; i < bays; i += 1) {
      const [s0, s1] = [i * step, (i + 1) * step];
      const where = (run + s0 + step / 2) / 25;
      const n = Math.min(GROUND.length - 2, Math.floor(where));
      const ground = GROUND[n] + (GROUND[n + 1] - GROUND[n]) * (where - n);
      const top = 74.9 - (run + s0) * 0.0007;
      const foot = ground - 1.2;
      const radius = step / 2 - PIER;
      const spring = top - 1.3 - radius;
      const open = step > 4 && spring > ground + 0.4;
      for (const side of [-1, 1]) {
        const d = side * HALF;
        const face = (x0, x1, y0, y1, z0 = y0, z1 = y1) => (side > 0
          ? wall.quad(at(x0, y0, d), at(x1, z0, d), at(x1, z1, d), at(x0, y1, d), STONE)
          : wall.quad(at(x1, z0, d), at(x0, y0, d), at(x0, y1, d), at(x1, z1, d), STONE));
        if (!open) { face(s0, s1, foot, top); continue; }
        face(s0, s0 + PIER, foot, top); face(s1 - PIER, s1, foot, top);
        const mid = (s0 + s1) / 2;
        for (let j = 0; j < 8; j += 1) {
          const [x, y] = [mid - radius * Math.cos((j * Math.PI) / 8), spring + radius * Math.sin((j * Math.PI) / 8)];
          const [x2, y2] = [mid - radius * Math.cos(((j + 1) * Math.PI) / 8), spring + radius * Math.sin(((j + 1) * Math.PI) / 8)];
          face(x, x2, y, top, y2, top);
          if (side > 0) wall.quad(at(x, y, HALF), at(x, y, -HALF), at(x2, y2, -HALF), at(x2, y2, HALF), STONE);
        }
        const inner = side > 0 ? s0 + PIER : s1 - PIER;
        const turn = side > 0 ? [HALF, -HALF] : [-HALF, HALF];
        wall.quad(at(inner, foot, turn[0]), at(inner, foot, turn[1]), at(inner, spring, turn[1]), at(inner, spring, turn[0]), STONE);
      }
      a.parts.trim.quad(at(s0, top, HALF), at(s1, top, HALF), at(s1, top, -HALF), at(s0, top, -HALF), '#cbbd9c');
    }
    run += long;
  }
  return a.done();
}
