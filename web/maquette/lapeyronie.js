// Hôpital Lapeyronie : hall en arc de cercle, longues ailes d'hospitalisation au-dessus d'un socle.
// Contours et hauteurs relevés sur le LiDAR HD ; fenêtres d'après des vues lointaines, rythme supposé.
import { Atelier } from './atelier.js';

const [WHITE, ROOF, BASE] = ['#efebe2', '#c8bda9', '#ddd5c6'];

export function build() {
  const a = new Atelier({ stone: false, glow: 0.16 });
  const wards = (street, top) => (long) => (long < 6 ? null : {
    floors: Array.from({ length: Math.floor((top - street) / 3.2) }, (_, i) => [i * 3.2 + 0.9, i * 3.2 + 2.6, 2.7, Math.max(1, Math.round(long / 4.8))]), bands: [],
  });
  const wing = (plan, low, top, street = low) => { a.volume(plan, low, top, WHITE, { roof: ROOF }); a.facades(plan, street, top, WHITE, wards(street, top)); };
  // Hall en arc, centre (-45, 1) ; pilotis et longue bande vitrée.
  const arc = (r, from, to, n) => Array.from({ length: n + 1 }, (_, i) => { const q = ((from + ((to - from) * i) / n) * Math.PI) / 180; return [-45 + r * Math.cos(q), 1 + r * Math.sin(q)]; });
  const [outer, inner] = [arc(32.5, 6, 174, 28), arc(12.8, 12, 168, 14)];
  a.volume([...outer, ...[...inner].reverse()], 43, 61.6, WHITE, { roof: ROOF });
  for (let i = 1; i < outer.length; i += 1) for (const [low, high] of [[45.4, 48], [49.6, 51.6], [53.2, 55.2], [56.8, 58.8]]) a.curtain(outer[i - 1], outer[i], low, high, 2, 1, { glass: '#a9c3cf', frame: '#f4f2ec', wide: 0.12 });
  for (let i = 1; i < inner.length; i += 1) a.curtain(inner[i], inner[i - 1], 45.2, 60, 2, 5, { glass: '#a9c3cf', frame: '#f4f2ec', wide: 0.3 });
  a.box([-45, 7], 9, 15, 48.4, 49, '#e9e5da'); // auvent d'entrée
  // Socles.
  for (const [plan, top] of [
    [[[-107, 25.2], [-84, 25.2], [-84, 95], [-68, 95], [-68, 117], [-107, 117]], 52.5], [[[-84, 36], [-72, 36], [-72, 95], [-84, 95]], 48.8],
    [[[-82, 26], [-66, 26], [-66, 37], [-82, 37]], 51.5], [[[-68, 30], [-22, 31.4], [-26, 23], [-68, 23]], 51.8], [[[-52, 100], [-47, 104], [-24, 125], [-41, 152], [-68, 152], [-68, 122]], 51.8],
    [[[-112, 123], [-68, 123], [-68, 153], [-112, 153]], 55], [[[-110, 153], [-41, 153], [-41, 202], [-59, 202], [-96, 204], [-110, 202]], 52.4], [[[-25, 153], [-5, 162], [-5, 173], [-25, 180]], 50.4], [[[-14, 162], [7, 138.5], [7.7, 173.5], [-5, 173.6]], 50.4],
  ]) { a.volume(plan, 41, top, BASE, { roof: ROOF }); a.facades(plan, 45, top, BASE, (long) => (long < 9 ? null : { floors: [[0.9, 2.8, 2.6, Math.round(long / 4.6)]], bands: [] })); }
  // Ailes hautes.
  wing([[-70, 39], [-53, 39], [-52, 62], [-51, 100], [-52, 112], [-57, 121], [-68, 122.5], [-70, 104]], 45, 61.7, 48.5);
  a.volume([[-62, 30], [-50, 30], [-41, 40], [-62, 40]], 43, 65.8, WHITE, { roof: ROOF }).box([-61, 101], 15, 9, 61.7, 65.4, WHITE, { part: 'wall' });
  wing([[-41, 128], [-25, 128], [-15, 137], [-15, 152.5], [-25, 152.5], [-25, 180.5], [-17.6, 181], [-17.6, 213], [-33.5, 213], [-33.5, 189.5], [-41, 189.5]], 45, 61.7, 52);
  wing([[-23, 126], [17.5, 84.5], [20, 101], [20, 106], [-13.6, 138], [-20, 138]], 43, 61.9, 45.2);
  a.round([-33, 134], [[9, 44], [9, 61.8]], WHITE, { sides: 24 }).flat(arc(9, 0, 345, 23).map(([u, v]) => [u + 12, v + 133]), 61.8, ROOF);
  for (const [u, v, r] of [[-33, 133, 7], [-26, 140, 6], [-31, 145, 5]]) a.round([u, v], [[r, 61.7], [r, 65.8], [0.05, 65.9]], WHITE, { sides: 24 });
  for (const [u, v, l, d, h, y] of [[-102, 140, 9, 25, 55, 58], [-69, 139, 10, 8, 52, 58], [-69, 198, 15, 11, 52.4, 56.4], [12, 98, 8, 8, 61.9, 64.4], [-102, 92, 8, 7, 52.5, 55.2], [-102, 63, 9, 8, 52.5, 55.2], [-102, 43, 9, 8, 52.5, 55.2]]) a.box([u, v], l, d, h, y, WHITE, { part: 'wall' });
  return a.done();
}
