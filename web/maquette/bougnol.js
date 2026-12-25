// Palais des sports René-Bougnol : grande salle ronde sous une voûte métallique, annexes basses, bardage de bois à l'entrée.
// Contour et orthophoto IGN, altitudes LiDAR HD ; façades d'après photos de rue lointaines (Panoramax). u vers l'est, v vers le nord.
import { Atelier } from './atelier.js';

const [ROOF, METAL, WOOD] = ['#b9c6cc', '#c8d0d3', '#c3a78d'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.16 });
  const [cu, cv, R] = [-10.5, -5.5, 33];
  const top = (v) => 77.8 - 0.0098 * (v + 11) ** 2;
  const N = 48;
  const ring = Array.from({ length: N }, (_, i) => [cu + R * Math.cos((i * 2 * Math.PI) / N), cv + R * Math.sin((i * 2 * Math.PI) / N)]);
  ring.forEach(([u, v], i) => {
    const [x, y] = ring[(i + 1) % N];
    a.parts.wall.quad([u, 60, -v], [x, 60, -y], [x, top(y), -y], [u, top(v), -v], METAL);
    a.curtain([u, v], [x, y], 63, Math.min(top(v), top(y)) - 1.2, 2, 4, { glass: '#a9bcc4', frame: '#dfe4e6', wide: 0.09 });
  });
  for (let k = 0; k < 24; k += 1) { // voûte, bandes successives
    const [v, w] = [cv - R + (k * R) / 12, cv - R + ((k + 1) * R) / 12];
    const [h, j] = [v, w].map((x) => Math.sqrt(Math.max(0, (R + 0.7) ** 2 - (x - cv) ** 2)));
    a.parts.trim.quad([cu - h, top(v), -v], [cu + h, top(v), -v], [cu + j, top(w), -w], [cu - j, top(w), -w], k % 6 === 2 ? '#d3dde1' : ROOF);
  }
  const flat = (plan, y, color, wall) => a.volume(plan, 60.5, y, wall, { roof: color });
  flat([[-63.2, -15], [-41, -15], [-41, 6.5], [-63.2, 6.5]], 69, '#a7a9a7', '#d9d3c6');
  a.facades([[-63.2, -15], [-41, -15], [-41, 6.5], [-63.2, 6.5]], 62.6, 69, '#d9d3c6', () => ({ floors: [[2.6, 4.4, 2.2, 5]], bands: [5.6] }));
  flat([[15, -14.6], [36, -14.6], [36, 7], [15, 7]], 71.4, '#a7a9a7', '#cfd3d2');
  flat([[36, -14.6], [65.2, -14.6], [65, 4.6], [36, 4.6]], 68.7, '#a7a9a7', '#cfd3d2');
  a.curtain([36, -14.7], [65.2, -14.7], 63, 67.4, 14, 2, { glass: '#a9bcc4', frame: '#e9ecec' });
  a.volume([[29, -24.6], [36, -27], [69.8, -16.1], [69.6, -14.6], [29, -14.6]], 66.9, 67.6, '#f1f2f1');
  for (let k = 0; k < 7; k += 1) a.round([37 + k * 5, -25.4 + k * 1.62], [[0.14, 61], [0.14, 66.9]], '#e4e6e6', { sides: 6, part: 'trim' });
  // Galerie d'entrée en arc, bardée de bois.
  for (let k = 13; k < 23; k += 1) {
    const at = (i, r) => { const q = (i * 2 * Math.PI) / N; return [cu + r * Math.cos(q), cv + r * Math.sin(q)]; };
    a.volume([at(k, R + 0.5), at(k, R + 6), at(k + 1, R + 6), at(k + 1, R + 0.5)], 61, 68.4, WOOD, { roof: '#b7b1a5' });
  }
  return a.done();
}
