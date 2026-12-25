// Cambacérès, première tranche : immeuble-peigne de bureaux le long de l'autoroute (FlexO et ses voisins) et Halle de l'innovation.
// Contours et hauteur BD TOPO (le relevé LiDAR du peigne date d'avant sa construction), toits orthophoto 2025, façades photos de rue (Panoramax).
import { Atelier } from './atelier.js';

const [WHITE, GLASS, TOP] = ['#eceae4', '#a5c0ca', 49.6];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.12 });
  const band = (from, to, low, high, step, draw) => {
    const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const [x, y] = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
    const turn = Math.atan2(y, x) * 57.29578;
    const n = Math.max(1, Math.round(long / step));
    for (let j = 0, h = low; h < high - 1; h += 3.6, j += 1) for (let i = 0; i < n; i += 1) draw((d, out) => [from[0] + x * d + y * out, from[1] + y * d - x * out], (i + 0.5) * (long / n), long / n, h, turn, i, j);
  };
  // Quatre écritures de façade, relevées d'ouest en est.
  const skins = {
    fins: (from, to, low, top) => { a.curtain(from, to, low, top, Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / 2), 8, { glass: '#8b979d', frame: '#5d5552', wide: 0.5 }); },
    gold: (from, to, low, top) => band(from, to, low, top, 2.4, (at, d, w, h, turn, i, j) => { a.box(at(d, 0.2), w, 0.4, h, h + 1.5, '#ece8dc', { turn }); a.box(at(d, 0.15), w * 0.92, 0.2, h + 1.5, h + 3.6, (i * 5 + j * 3) % 4 ? GLASS : '#c9a544', { turn, part: (i * 5 + j * 3) % 4 ? 'glass' : 'trim' }); }),
    grid: (from, to, low, top) => a.curtain(from, to, low, top, Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / 3), 8, { glass: GLASS, frame: WHITE, wide: 0.75 }),
    check: (from, to, low, top) => band(from, to, low, top, 3, (at, d, w, h, turn, i, j) => { a.box(at(d, 0.1), w, 0.2, h, h + 3.6, GLASS, { turn, part: 'glass' }); a.box(at(d + ((j % 2) - 0.5) * w * 0.5, 0.3), w * 0.5, 0.25, h + 0.3, h + 3.4, '#dfe8e4', { turn }); }),
  };
  const block = (plan, top, skin, street = 20.6) => {
    a.volume(plan, 15.5, top, WHITE, { roof: '#d5d0c5' });
    const ring = [...plan];
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 6) return;
      a.curtain(p, q, street, street + 4.4, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 3.6), 1, { glass: '#9fb9c2', frame: '#d6d3cb', wide: 0.35 });
      skins[skin](p, q, street + 4.8, top - 0.5);
    });
  };
  // Barre sur l'autoroute, dents vers la rue ; du sens direct vu du ciel.
  block([[-262.7, -77.2], [-212, -77.2], [-212, -61.1], [-228.1, -61.1], [-228.5, -27.8], [-247.6, -27.9], [-247.1, -56.9], [-258.6, -56.6]], TOP, 'fins');
  block([[-212, -78.8], [-157.9, -78.8], [-157.9, -63.2], [-175.4, -61], [-175.7, -28.5], [-194, -28.5], [-192.6, -61.1], [-212, -61.1]], TOP, 'gold');
  block([[-157.9, -80], [-103.8, -80], [-103.9, -65.2], [-122, -65.2], [-122, -28.3], [-139.8, -28.3], [-137.8, -63.1], [-157.9, -63.2]], TOP, 'grid');
  block([[-103.9, -83.2], [-50.2, -83.4], [-50, -65.5], [-69.9, -65.3], [-67.8, -28.9], [-85.8, -28.7], [-83.9, -65.1], [-103.9, -65.2]], TOP, 'check');
  for (let k = 0; k < 17; k += 1) if (k !== 8) a.box([-198 + k * 8.8, -74], 7.2, 8.4, TOP + 0.3, TOP + 0.6, '#34465e');
  for (const [u, v] of [[-238, -44], [-184, -44], [-131, -44], [-77, -44]]) a.box([u, v], 8, 9, TOP, TOP + 2.6, '#c4c2ba', { part: 'wall' });
  // Halle de l'innovation : plan en trapèze, patios, verrière ; 35 m d'altitude.
  const [G, H] = [23.8, 35.1];
  const hall = [[142.2, -5.5], [176, -5.2], [180.1, 18.3], [189.4, 48.5], [201.1, 73.6], [141, 72.7]];
  const inside = [[[153, 51.5], [164, 51.5], [164, 62], [153, 62]], [[176, 51.5], [186, 51.5], [186, 62], [176, 62]]];
  a.volume(hall, 22.5, H, '#b9bab6', { roof: false });
  for (const plan of [
    [[142.2, -5.5], [176, -5.2], [180.1, 18.3], [189.4, 48.5], [190.8, 51.5], [141.2, 51.5]], [[141.1, 62], [195.7, 62], [201.1, 73.6], [141, 72.7]],
    [[141.2, 51.5], [153, 51.5], [153, 62], [141.1, 62]], [[164, 51.5], [176, 51.5], [176, 62], [164, 62]], [[186, 51.5], [190.8, 51.5], [195.7, 62], [186, 62]],
  ]) a.flat(plan, H, '#cfcac0');
  for (const p of inside) { a.volume([...p].reverse(), 23.5, H, '#b9bab6', { roof: false }); p.forEach((q, i) => a.curtain(p[(i + 1) % 4], q, 24, 34.4, 5, 3, { glass: GLASS })); a.flat(p, 23.9, '#8ea27a'); }
  hall.forEach((p, i) => { // trois niveaux de grille grise, vitrages décalés
    const q = hall[(i + 1) % hall.length];
    band(p, q, G + 0.4, H, 3.4, (at, d, w, h, turn, k, j) => { a.box(at(d, 0.12), w * 0.62, 0.24, h + 0.6, h + 2.9, (k + j) % 3 ? GLASS : '#8f938f', { turn, part: (k + j) % 3 ? 'glass' : 'trim' }); a.box(at(d, 0.22), w, 0.44, h + 3.1, h + 3.6, '#a5a7a3', { turn }); });
  });
  a.hip([169, 45], 12, 11, H, 39, '#a9ccd8', { over: 0 });
  for (const [u, v] of [[158, 34], [158, 12]]) { a.box([u, v], 12, 11, H, 36.4, '#c4c2ba', { part: 'wall' }); for (let k = 0; k < 3; k += 1) a.box([u - 4 + k * 4, v], 3.2, 9.6, 36.5, 36.8, '#34465e'); }
  for (let k = 0; k < 4; k += 1) a.box([170, 4 + k * 8], 5, 5.6, H + 0.2, H + 0.5, '#34465e');
  return a.done();
}
