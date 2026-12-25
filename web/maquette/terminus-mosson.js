// Terminus de la Mosson : grande toiture blanche, creusée en travers, au-dessus des quais.
// Contour, courbure et panneaux solaires relevés (LiDAR HD, orthophoto) ; poteaux et poutres supposés, aucune photo de rue disponible.
import { Atelier } from './atelier.js';

const [WHITE, STEEL, G] = ['#f0eee6', '#a9b0b3', 39.3];
const [W, E] = [-8.8, 15.9];
// Altitude du dessus du toit, du sud au nord.
const LINE = [[-19.7, 49.1], [-14, 48.8], [-7, 48.6], [-1, 49], [5, 49.35], [11, 49.8], [17, 50.2], [23.1, 50.6]];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.3 });
  const t = a.parts.trim;
  const height = (v) => { const i = Math.max(1, LINE.findIndex(([x]) => x >= v)); const [[p, y], [q, z]] = [LINE[i - 1], LINE[i]]; return y + ((z - y) * (v - p)) / (q - p); };
  for (let i = 1; i < LINE.length; i += 1) {
    const [[s, y], [n, z]] = [LINE[i - 1], LINE[i]];
    const slab = (w, e, up, color) => t.quad([w, y + up, -s], [e, y + up, -s], [e, z + up, -n], [w, z + up, -n], color);
    slab(W, E, 0, WHITE);
    t.quad([W, z - 0.7, -n], [E, z - 0.7, -n], [E, y - 0.7, -s], [W, y - 0.7, -s], '#d9d6cb');
    t.quad([E, y - 0.7, -s], [E, z - 0.7, -n], [E, z, -n], [E, y, -s], WHITE);
    t.quad([W, z - 0.7, -n], [W, y - 0.7, -s], [W, y, -s], [W, z, -n], WHITE);
  }
  for (const [v, d] of [[-19.7, 1], [23.1, -1]]) {
    const [p, q] = d > 0 ? [W, E] : [E, W];
    t.quad([p, height(v) - 0.7, -v], [q, height(v) - 0.7, -v], [q, height(v), -v], [p, height(v), -v], WHITE);
  }
  for (const v of [-7.3, 1.2, 9.8]) a.box([(W + E) / 2, v], E - W - 2, 0.3, height(v), height(v) + 0.12, '#b98d62');
  for (let v = -12.6; v < 15.5; v += 1.7) for (const u of [-2.3, 0]) a.box([u, v + 0.8], 2.1, 1.55, height(v + 0.8) + 0.06, height(v + 0.8) + 0.2, '#3a4a60');
  for (const v of [-17.5, -9, -0.5, 8, 16.5, 21.6]) {
    a.box([(W + E) / 2, v], E - W - 1, 0.35, height(v) - 1.3, height(v) - 0.7, STEEL);
    for (const u of [W + 0.9, E - 0.9]) a.round([u, v], [[0.24, G - 0.8], [0.2, height(v) - 1.2]], STEEL, { sides: 10 });
  }
  return a.done();
}
