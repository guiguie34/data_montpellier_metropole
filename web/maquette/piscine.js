// Piscine olympique Angelotti (R. Bofill, 1996) : grande coque blanche en débord, parois de verre, toit ouvrant sur le bassin.
// Contour BD TOPO, altitudes LiDAR HD, façades d'après photos de rue (Panoramax). u vers l'est, v vers la médiathèque.
import { Atelier } from './atelier.js';

const [WHITE, GLASS, FRAME] = ['#eceeed', '#c2d6d8', '#eef0ef'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.12 });
  const roof = [[-55.5, -40], [-26.4, -40], [-15.8, -41.6], [-4, -41.4], [4, -40.4], [9, -37], [13, -33], [53, -32.4], [52.7, -14.5], [54.3, -1.1], [52.8, 21.5], [53.6, 38], [-55.4, 40.2]];
  const wall = [[-49, -31], [-14, -33.4], [4, -31.4], [48, -30], [48, 33], [-49, 34.6]];
  a.volume(wall, 13.5, 26.4, '#5f7a7d', { roof: false, part: 'glass' });
  wall.forEach((p, i) => {
    const q = wall[(i + 1) % wall.length];
    const n = Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2.4);
    a.curtain(p, q, 17.6, 26.4, n, 5, { glass: GLASS, frame: FRAME, wide: 0.1 });
    a.curtain(p, q, 14.5, 17.6, n, 1, { glass: '#dbe6e6', frame: FRAME });
  });
  // Coque : tranche épaisse, sous-face remontant vers le bord.
  const inner = roof.map(([u, v]) => [u * 0.93, v * 0.93]);
  roof.forEach((p, i) => {
    const j = (i + 1) % roof.length;
    const t = a.parts.trim;
    t.quad([p[0], 27, -p[1]], [roof[j][0], 27, -roof[j][1]], [roof[j][0], 27.7, -roof[j][1]], [p[0], 27.7, -p[1]], WHITE);
    t.quad([inner[i][0], 25.9, -inner[i][1]], [inner[j][0], 25.9, -inner[j][1]], [roof[j][0], 27, -roof[j][1]], [p[0], 27, -p[1]], '#f4f5f4');
  });
  a.flat(roof, 27.7, '#d3d1ca');
  // Pergola de poutres au sud-est.
  for (let u = 13; u <= 51; u += 5.4) a.box([u, -36], 0.7, 7.4, 26.9, 27.7, WHITE);
  a.box([32, -39.6], 40, 0.9, 26.8, 27.7, WHITE);
  // Bassin découvert et panneaux coulissants.
  a.box([30.8, -2.6], 15.2, 22.6, 27.7, 28.1, WHITE).box([30.8, -2.6], 13.4, 20.8, 28.1, 28.14, '#4fb3cf', { part: 'glass' });
  for (const v of [16.5, -21.5]) a.box([30.8, v], 17, 15.4, 27.7, 28.6, '#e3e1da');
  // Mâts et bandeau d'entrée.
  for (const u of [-42, -21, -12, 10, 19, 42]) a.round([u, 28], [[0.55, 27.7], [0.3, 36], [0.12, 42]], WHITE, { sides: 8, part: 'trim' });
  a.box([-26, -35.4], 14, 4.6, 20.3, 20.7, WHITE);
  for (const u of [-30, -26, -22]) a.box([u, -33.2], 2.4, 0.3, 17, 19.6, '#39474a', { part: 'glass' });
  a.box([-26, -35.2], 9, 0.1, 20.2, 20.3, '#fff3d6', { part: 'lit' });
  return a.done();
}
