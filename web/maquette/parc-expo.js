// Parc des expositions : halls de part et d'autre de l'allée centrale, au sud de l'Arena.
// Contours et orthophoto IGN, altitudes LiDAR HD ; portes et bardages supposés (halls non visibles des rues). u et v suivent les halls.
import { Atelier } from './atelier.js';

const [METAL, ROOF, WHITE] = ['#d3d7d8', '#b7b8b4', '#f0f1f0'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.16 });
  const G = 3.8;
  const hall = (plan, top, roof = ROOF, tint = METAL) => {
    a.volume(plan, 2, top, tint, { roof });
    a.facades(plan, G, top, tint, (long) => {
      if (long < 14) return null;
      const n = Math.floor(long / 13);
      const gap = long / n;
      return { shops: Array.from({ length: n }, (_, i) => [i % 3 === 1 ? 'S' : 'K', gap * i + gap / 2 - 2.6, gap * i + gap / 2 + 2.6, 4.2]), bands: [top - G - 1.2] };
    });
  };
  // Hall voûté à chevet arrondi, bas-côtés plats.
  const rise = (v) => 15.2 - 0.0058 * v * v;
  const end = (v) => 8.5 + Math.sqrt(Math.max(0, 23 ** 2 - v * v)) * 0.72;
  for (let k = 0; k < 14; k += 1) {
    const [v, w] = [-23 + (k * 23) / 7, -23 + ((k + 1) * 23) / 7];
    a.parts.trim.quad([-60.3, rise(v), -v], [end(v), rise(v), -v], [end(w), rise(w), -w], [-60.3, rise(w), -w], k % 7 === 3 ? '#dfe3e3' : '#a4aaa9');
    a.parts.wall.quad([end(v), 2, -v], [end(w), 2, -w], [end(w), rise(w), -w], [end(v), rise(v), -v], METAL);
    a.parts.wall.quad([-60.3, 2, -w], [-60.3, 2, -v], [-60.3, rise(v), -v], [-60.3, rise(w), -w], METAL);
    a.curtain([end(v), v], [end(w), w], G, 9.4, 2, 2, { glass: '#a9c0ca', frame: WHITE });
  }
  hall([[-60.4, 22.4], [-5.9, 22.4], [-5.9, 25.8], [-60.4, 25.8]], 11.8);
  hall([[-60.3, -26.8], [8.6, -26.8], [8.6, -22.6], [-60.3, -22.6]], 11.8);
  a.curtain([-60.4, 12], [-60.4, -12], G, 10.6, 10, 3, { glass: '#a9c0ca', frame: WHITE });
  // Hall aux toiles tendues : nef haute au centre, chapiteaux sur les côtés.
  hall([[-46, -125.9], [19.9, -126.4], [20.7, -36.6], [-45.4, -36.1]], 8.6, '#dfe1df');
  hall([[-22, -114], [-4, -114], [-4, -60], [-22, -60]], 13.7, '#a9adab');
  for (const u of [-34, 8]) for (let k = 0; k < 6; k += 1) a.hip([u, -118.5 + k * 14.8], 14.4, 14.4, 8.6, 13, WHITE, { over: 0 });
  // Hall ouest et grande halle sud-est.
  hall([[-119.6, -115.8], [-57.9, -116.2], [-57, -36.6], [-119.3, -36.4]], 11);
  hall([[53.6, -178.6], [94.6, -178.4], [95.6, -51.8], [98.7, -21.2], [136.1, -20], [136, 8.5], [55.2, 8.9]], 11.4);
  a.hip([75, -82], 116, 24, 11.4, 13.6, '#c6cbca', { turn: 90, gable: true });
  for (let v = -170; v < 0; v += 14) a.box([62, v], 3, 2, 11.4, 12, '#cfe0e6', { part: 'glass' });
  for (let k = 0; k < 6; k += 1) for (let j = 0; j < 4; j += 1) a.box([-112 + k * 10, -106 + j * 20], 2, 2, 11, 11.6, '#cfe0e6', { part: 'glass' });
  return a.done();
}
