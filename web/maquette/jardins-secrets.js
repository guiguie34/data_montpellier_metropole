// Jardins Secrets (Vincent Callebaut Architectures, livré en mars 2026) : Théia, en L, et Opale & Sens, percé d'un patio ; coques ondulantes.
// Contours BD TOPO et nombre d'étages publiés par l'architecte ; façades d'après ses photos ; largeur des ailes de Théia,
// hauteur d'étage et place exacte des baies estimées.
import { Atelier } from './atelier.js';
import { rect, shell } from './trame.js';

const [SKIN, BACK, DECK, FLOOR] = ['#f1ece2', '#e9e2d4', '#c9c2b2', 2.85];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.22 });
  const plants = (list, y, size = 1) => list.forEach(([u, v], i) => a.round([u, v], [[0.12, y], [0.1, y + 0.5 * size], [0.7 * size, y + 0.9 * size], [0.85 * size, y + 1.4 * size], [0.6 * size, y + 2 * size], [0.05, y + 2.3 * size]], ['#77885c', '#8a9870', '#697c52'][i % 3], { sides: 6, part: 'trim' }));

  // Théia : R+5 le long de la rue Frida Kahlo (est), R+3 le long de la venelle du cinéma (sud).
  const G = 40.3;
  const [low, tall] = [G + 1, FLOOR];
  const L = [[0.4, -44.6], [44, -43.4], [42.4, -3], [30.4, -3.2], [31.2, -31.4], [0, -32.2]];
  a.volume(L, G - 1.2, low, '#ddd6c8', { roof: false });
  shell(a, L, low, 4, tall, { color: SKIN, back: BACK, seed: 2 });
  a.flat(L, low + 4 * tall + 0.2, DECK);
  const east = [[29.6, -43.8], [44, -43.4], [42.4, -3], [30.4, -3.2]];
  shell(a, east, low + 4 * tall, 2, tall, { color: SKIN, back: BACK, seed: 6 });
  a.flat(east, low + 6 * tall + 0.2, DECK);
  a.box([36.8, -18], 4, 6, low + 6 * tall, low + 6 * tall + 2.2, '#e5dfd2', { turn: 92, part: 'wall' });
  plants([[4, -37], [9, -40], [14, -36.5], [19, -39], [24, -36], [6, -42]], low + 4 * tall + 0.2);
  plants([[33, -8], [40, -10], [35, -28], [41, -33], [33, -38], [40, -40], [38, -24]], low + 6 * tall + 0.2);

  // Opale & Sens : R+3, puis deux niveaux en retrait de 3,5 m, autour d'un patio.
  const H = 41.6;
  const O = [[-25, -23.6], [-4.3, -22.6], [-5.6, 14], [-26.4, 13.4]];
  const inner = [[-21.6, -20], [-7.7, -19.3], [-8.8, 10.6], [-22.8, 10]];
  const patio = rect(-18, -7.5, -12, -0.5);
  a.volume(O, H - 2, H + 1, '#ddd6c8', { roof: false });
  shell(a, O, H + 1, 4, tall, { color: SKIN, back: BACK, seed: 11 });
  a.volume(inner, H + 1 + 4 * tall, H + 1 + 6 * tall, BACK, { roof: false });
  const roofs = (plan, y) => { // toit en quatre morceaux autour du patio
    const [p, q, r, s] = plan;
    const [w, x, z, t] = patio;
    for (const part of [[p, q, x, w], [q, r, z, x], [r, s, t, z], [s, p, w, t]]) a.flat(part, y, DECK);
  };
  roofs(O, H + 1 + 4 * tall + 0.2);
  roofs(inner, H + 1 + 6 * tall);
  a.volume(patio, H, H + 1 + 6 * tall, '#ddd6c8', { roof: false }).flat(patio, H + 0.2, '#8a9270');
  inner.forEach((p, i) => { // attique : grandes baies et débord ondulé
    const q = inner[(i + 1) % 4];
    const n = Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 3.6);
    for (let k = 0; k < 2; k += 1) {
      const y = H + 1 + (4 + k) * tall;
      a.facade(p, q, y, y + tall, BACK, { shops: Array.from({ length: n }, (_, j) => { const w = Math.hypot(q[0] - p[0], q[1] - p[1]) / n; return ['S', j * w + 0.8, (j + 1) * w - 0.8, 2.3, '#4d565c']; }) });
    }
  });
  shell(a, inner, H + 1 + 6 * tall, 0, tall, { color: SKIN, seed: 21, reach: 1, sway: 0.4 });
  plants([[-23.6, -21.8], [-14, -21.6], [-6.4, -12], [-7, 6], [-16, 12], [-24.4, 0]], H + 1 + 4 * tall + 0.2, 0.9);
  plants([[-20, 6], [-10, 5], [-10, -14], [-19, -15]], H + 1 + 6 * tall, 0.9);

  // Cœur d'îlot planté, sur le stationnement.
  a.flat([[-1, -30], [29, -29.4], [28.6, -3], [-1.4, -3.4]], G + 0.35, '#b9aa84');
  a.flat([[4, -26], [12, -28], [20, -24], [24, -14], [18, -7], [8, -8], [2, -16]], G + 0.4, '#8c9468');
  plants([[6, -22], [11, -14], [17, -20], [21, -11], [9, -9], [25, -25], [14, -25], [2, -9]], G + 0.3, 2.1);
  return a.done();
}
