// La Folie Divine (F. Moussavi, 2017) : neuf étages de balcons blancs ondulants, tournés d'un étage à l'autre.
// Contour et orthophoto IGN, altitudes LiDAR HD, façades d'après photos de rue (Panoramax) ; ondulation de chaque étage restituée.
import { Atelier } from './atelier.js';

const [WHITE, RIB, GLASS] = ['#f3f3f0', '#e6e7e5', '#8fa5b2'];
const [CU, CV, G] = [4.2, 6, 17.3];
const N = 40;

export function build() {
  const a = new Atelier({ stone: false, glow: 0.12 });
  const { trim, wall } = a.parts;
  const blob = (r, wave = 0, phase = 0) => Array.from({ length: N }, (_, i) => {
    const q = (i * 2 * Math.PI) / N;
    const R = r * (1 + 0.13 * Math.sin(q) ** 2) + wave * Math.sin(3 * q + phase) + wave * 0.6 * Math.sin(5 * q - phase * 1.4);
    return [CU + R * Math.cos(q), CV + R * Math.sin(q)];
  });
  const core = blob(8.6);
  a.volume(core, 14, 48, RIB, { roof: '#cfccc4' });
  const every = (f) => core.forEach((p, i) => f(p, core[(i + 1) % N], i));
  every((p, q) => a.curtain(p, q, G, 20.6, 1, 2, { glass: '#7f929c', frame: '#d9dcdc' }));
  for (let k = 0; k < 10; k += 1) {
    const y = 20.8 + k * 2.98;
    const edge = blob(10.9 - 0.05 * k, 1.05, k * 1.35 + 0.4);
    // Dalle, garde-corps plein par vagues, vide ailleurs.
    edge.forEach(([u, v], i) => {
      const j = (i + 1) % N;
      const [x, z] = edge[j];
      const [c, d] = [core[i], core[j]];
      trim.quad([u, y, -v], [x, y, -z], [d[0], y, -d[1]], [c[0], y, -c[1]], '#d9d6cd');
      trim.quad([c[0], y - 0.35, -c[1]], [d[0], y - 0.35, -d[1]], [x, y - 0.35, -z], [u, y - 0.35, -v], WHITE);
      const high = (e) => y + 0.12 + 0.5 * (1 + Math.sin((e * 6 * Math.PI) / N + k * 1.35 + 0.4)) * 0.95;
      wall.quad([u, y - 0.35, -v], [x, y - 0.35, -z], [x, high(j), -z], [u, high(i), -v], WHITE);
      wall.quad([x, y, -z], [u, y, -v], [u, high(i), -v], [x, high(j), -z], WHITE);
      if (k < 9 && (i * 3 + k * 5) % 8 < 3) a.curtain(c, d, y + 0.1, y + 2.5, 2, 1, { glass: GLASS, frame: '#f2f2f0', wide: 0.08 });
      if (i % 2 === 0) a.box([u * 0.995 + CU * 0.005, v * 0.995 + CV * 0.005], 0.05, 0.05, y, y + 1.15, '#8d9396');
    });
  }
  a.round([CU + 2.6, CV - 2.6], [[4.6, 47.6], [4.6, 50.6], [4.3, 50.9], [0, 50.95]], WHITE, { sides: 20 });
  return a.done();
}
