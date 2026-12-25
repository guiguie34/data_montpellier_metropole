// Stade Philippidès : tribune couverte de 1935 remaniée, auvent blanc sur jambes d'acier bleu.
// Contour IGN, altitudes LiDAR HD, façade arrière d'après photos de rue (Panoramax) ; gradins restitués.
import { Atelier } from './atelier.js';

const [WALL, WHITE, BLUE, G] = ['#cfc6b4', '#eef0ef', '#2f6fb0', 29.4];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.18 });
  const [w, e] = [-26, 29.6];
  // Corps arrière, puis gradins descendant vers la piste (+v).
  a.volume([[w, -59], [e, -59], [e, -56.6], [w, -56.6]], 28, 37.6, WALL).volume([[-24.9, -62.7], [7.9, -62.7], [7.9, -59], [-24.9, -59]], 28, 34, WALL, { roof: '#b7ae9e' });
  a.facade([-24.9, -62.7], [7.9, -62.7], 31, 34, WALL, { floors: [[1, 2.1, 1.6, 7]], shops: [], bands: [] });
  a.facade([7.9, -59], [e, -59], 30.6, 37.6, WALL, { shops: [['D', 3, 5.4, 2.6], ['D', 14, 16.4, 2.6]], floors: [[4, 5.2, 1.4, 5]], bands: [] });
  for (let i = 0; i < 12; i += 1) {
    const v = -56.6 + i * 0.86;
    a.volume([[w + 0.4, v], [e - 0.4, v], [e - 0.4, v + 0.88], [w + 0.4, v + 0.88]], 28, 36.4 - i * 0.44, '#d6d2c8');
    for (let k = 0; k < 4; k += 1) a.box([-19 + k * 13.6 + 0.3, v + 0.5], 11.4, 0.42, 36.4 - i * 0.44, 36.8 - i * 0.44, i % 2 ? '#3c7fc0' : '#5b97cf');
  }
  a.volume([[w, -46.6], [e, -46.6], [e, -46.3], [w, -46.3]], 28, 32, WALL);
  a.facade([e, -46.3], [w, -46.3], G, 31.6, WALL, { shops: Array.from({ length: 6 }, (_, i) => ['D', 3 + i * 9.2, 5 + i * 9.2, 1.9]), bands: [] });
  // Auvent : tôle blanche légèrement relevée vers la piste, bandeau ondulé, consoles bleues.
  const t = a.parts.trim;
  t.quad([w - 0.5, 40.8, 46.8], [e + 0.5, 40.8, 46.8], [e + 0.5, 39.7, 61.6], [w - 0.5, 39.7, 61.6], WHITE);
  t.quad([w - 0.5, 39.4, 61.6], [e + 0.5, 39.4, 61.6], [e + 0.5, 40.5, 46.8], [w - 0.5, 40.5, 46.8], '#dfe3e3');
  a.box([1.8, -46.7], 56.6, 0.3, 40.2, 41, WHITE).box([1.8, -61.6], 56.6, 0.3, 37.6, 40, WHITE);
  for (let u = w; u < e; u += 0.6) a.box([u, -61.8], 0.12, 0.1, 37.6, 39.9, '#c9d0d2');
  for (let i = 0; i < 9; i += 1) {
    const u = w + 1.5 + i * 6.6;
    a.box([u, -56.4], 0.3, 0.3, 36, 39.9, BLUE).box([u, -61.2], 0.3, 0.3, 31, 39.6, BLUE).box([u, -54.2], 0.24, 14.6, 39.3, 39.6, BLUE);
    t.quad([u, 37.2, 56.3], [u + 0.25, 37.2, 56.3], [u + 0.25, 39.5, 50], [u, 39.5, 50], BLUE);
    t.quad([u + 0.25, 37.2, 56.3], [u, 37.2, 56.3], [u, 39.5, 50], [u + 0.25, 39.5, 50], BLUE);
  }
  a.box([38.2, -53.4], 8.2, 5, 28, 37.2, WALL, { part: 'wall' });
  return a.done();
}
