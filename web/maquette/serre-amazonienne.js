// Serre amazonienne du zoo de Lunaret : grande nef arrondie habillée de lames, rotonde de verre, volière.
// Contour et orthophoto IGN, altitudes LiDAR HD, façades d'après photos de rue (Panoramax). u le long de la serre, v vers le nord.
import { Atelier } from './atelier.js';

const [WALL, LOUVRE, FIN] = ['#ddd8ca', '#d9e0df', '#8f9a98'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.2 });
  const arc = (cu, cv, r, from, to, n) => Array.from({ length: n + 1 }, (_, i) => { const q = ((from + ((to - from) * i) / n) * Math.PI) / 180; return [cu + r * Math.cos(q), cv + r * Math.sin(q)]; });
  const plan = [[24, -17.4], ...arc(24.3, -12, 5.3, -80, 0, 4), [29.5, 14.6], [11, 14.4], [-29, 13.3], ...arc(-28.8, -2.1, 15.4, 95, 265, 14)];
  a.volume(plan, 74, 93.9, WALL, { roof: '#cfcdc5' });
  plan.forEach((p, i) => {
    const q = plan[(i + 1) % plan.length];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (long < 0.5) return;
    a.curtain(p, q, 82, 94.6, Math.max(1, Math.round(long / 3)), 20, { glass: '#b9c9c8', frame: LOUVRE, wide: 0.26 });
    a.curtain(p, q, 79.4, 82, Math.max(1, Math.round(long / 3)), 1, { glass: WALL, frame: FIN, part: 'trim' });
  });
  // Verrières de toit.
  for (const [u, v, l] of [[-26, 4.6, 5], [-26, -0.6, 5], [-26, -5.6, 5], [-26, -11.4, 6], [-15, 4.6, 5], [-15, -0.6, 6], [-15, -5.6, 6], [-15, -10.6, 5], [2, 0, 11], [2, -5, 11], [2, -10, 11], [16.4, 9.6, 11], [16.4, 5, 11], [16.4, 0, 6], [16.4, -5, 6], [16.4, -10, 6]]) {
    a.box([u, v], l + 0.6, 3.6, 93.9, 94.7, '#e9ebea').box([u, v], l, 3, 94.7, 95.1, '#a8c3cc', { part: 'glass' });
  }
  // Rotonde.
  const [cu, cv] = [0.4, 12.4];
  a.round([cu, cv], [[10.2, 76], [10.2, 94.6], [9.2, 96.2], [1.2, 97]], '#a9c0c4', { sides: 32, part: 'glass' });
  const round = arc(cu, cv, 10.2, 10, 170, 16);
  for (let i = 0; i < 16; i += 1) a.curtain(round[i + 1], round[i], 80, 94.8, 1, 9, { glass: '#a9c0c4', frame: '#7f8c8b', wide: 0.14 }).curtain(round[i], round[i + 1], 80, 94.8, 1, 9, { glass: '#b3cbd0', frame: '#8b9997', wide: 0.16 });
  for (let i = 0; i < 16; i += 1) { const q = (i * Math.PI) / 8; a.box([cu + 5.2 * Math.cos(q), cv + 5.2 * Math.sin(q)], 8.6, 0.2, 96.1, 96.7, '#7f8c8b', { turn: i * 22.5 }); }
  // Volière métallique à l'est.
  for (let i = 0; i <= 4; i += 1) for (let j = 0; j <= 5; j += 1) a.box([29.8 + i * 3, -2.2 + j * 3.5], 0.18, 0.18, 77, 92, FIN);
  for (const y of [82, 87, 92]) { for (let i = 0; i <= 4; i += 1) a.box([29.8 + i * 3, 6.5], 0.16, 17.6, y, y + 0.16, FIN); for (let j = 0; j <= 5; j += 1) a.box([35.8, -2.2 + j * 3.5], 12.2, 0.16, y, y + 0.16, FIN); }
  return a.done();
}
