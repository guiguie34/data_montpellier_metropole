// Lycée Georges-Frêche (M. et D. Fuksas, 2012) : volumes courbes gainés de triangles d'aluminium, crête blanche sur les toits.
// Contours BD TOPO, altitudes LiDAR HD, façades d'après photos de rue (Panoramax) ; place des vitrages supposée. u est, v nord.
import { Atelier } from './atelier.js';

const PLANS = [[[[10.5,51.1],[12.3,47.9],[9.5,31.8],[8.9,8.3],[16.6,-19.7],[17.6,-37.5],[14.3,-57.0],[1.8,-55.1],[-3.3,-50.8],[-13.6,-18.0],[-19.5,-7.6],[-48.0,4.7],[-48.0,33.5],[-26.2,25.2],[-20.0,25.6],[-15.7,29.3],[-5.7,54.3]], 25, 37.4], [[[-27.8,-13.3],[-30.1,-10.1],[-44.4,-6.6],[-47.1,-31.6],[-43.1,-77.8],[-43.0,-102.8],[-40.2,-105.1],[-19.4,-97.2],[12.1,-77.7],[15.4,-67.2],[11.2,-62.2],[-0.6,-59.4],[-7.0,-54.4],[-18.5,-40.4],[-23.9,-27.9]], 26, 45], [[[-16.6,49.9],[-39.0,59.4],[-44.9,44.9],[-31.0,35.0],[-25.4,32.2],[-20.2,31.3],[-18.1,33.7]], 26.5, 42.8], [[[35.5,58.2],[38.6,67.8],[39.3,78.4],[25.8,79.5],[23.3,72.8],[20.8,61.1],[31.0,58.1]], 26, 49.4]];
const SIDE = 2.5; // côté des triangles
const TALL = 2.1;

export function build() {
  const a = new Atelier({ stone: false, glow: 0.14 });
  const { trim, glass } = a.parts;
  for (const [raw, low, top] of PLANS) {
    const area = raw.reduce((s, [u, v], i) => { const [x, y] = raw[(i + 1) % raw.length]; return s + u * y - x * v; }, 0);
    const plan = area > 0 ? raw : [...raw].reverse();
    a.volume(plan, low, top, '#5f666b', { roof: '#cfcbc3' });
    plan.forEach((p, i) => a.box([(p[0] + plan[(i + 1) % plan.length][0]) / 2, (p[1] + plan[(i + 1) % plan.length][1]) / 2], Math.hypot(plan[(i + 1) % plan.length][0] - p[0], plan[(i + 1) % plan.length][1] - p[1]), 0.5, top, top + 0.7, '#eceeef', { turn: Math.atan2(plan[(i + 1) % plan.length][1] - p[1], plan[(i + 1) % plan.length][0] - p[0]) * 57.29578 }));
    // Peau : grille triangulée continue le long du contour.
    const run = [0];
    plan.forEach((p, i) => { const q = plan[(i + 1) % plan.length]; run.push(run[i] + Math.hypot(q[0] - p[0], q[1] - p[1])); });
    const long = run[plan.length];
    const n = Math.round(long / SIDE);
    const step = long / n;
    const at = (s, y) => {
      const x = ((s % long) + long) % long;
      let i = 0;
      while (run[i + 1] < x) i += 1;
      const [p, q] = [plan[i], plan[(i + 1) % plan.length]];
      const l = run[i + 1] - run[i];
      const k = (x - run[i]) / l;
      return [p[0] + (q[0] - p[0]) * k + ((q[1] - p[1]) / l) * 0.16, y, -(p[1] + (q[1] - p[1]) * k - ((q[0] - p[0]) / l) * 0.16)];
    };
    for (let y = low + 1, row = 0; y < top; y += TALL, row += 1) {
      const h = Math.min(TALL, top - y);
      const shift = (row % 2) * 0.5;
      for (let c = 0; c < n; c += 1) {
        for (const up of [0, 1]) {
          const s = (c + shift + up * 0.5) * step;
          const g = 0.07;
          const tri = up ? [[s + step / 2, y + g], [s + step - g, y + h - g], [s + g, y + h - g]] : [[s + g, y + g], [s + step - g, y + g], [s + step / 2, y + h - g]];
          const wave = Math.sin(s * 0.21 + row * 1.7) + Math.sin(s * 0.083 - row * 0.9 + top) + 0.5 * Math.sin(s * 0.47 + row * 2.3);
          const window = row > 0 && y + h < top - 1 && wave > 1.25;
          const [A, B, C] = tri.map(([x, z]) => at(x, z));
          (window ? glass : trim).quad(A, B, C, C, window ? '#7f97a6' : ['#dfe2e4', '#d6dadc', '#e6e8e9'][(c + row + up) % 3]);
        }
      }
    }
  }
  // Crête blanche : coque souple qui se dresse au sud et se divise en deux branches.
  const shell = (line) => {
    for (let k = 1; k < line.length; k += 1) {
      const end = (i) => {
        const [u, v, y, w] = line[i];
        const [p, q] = [line[Math.max(0, i - 1)], line[Math.min(line.length - 1, i + 1)]];
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const side = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
        return Array.from({ length: 9 }, (_, j) => { const x = j / 4 - 1; return [u + side[0] * w * x, 37.3 + (y - 37.3) * Math.sqrt(Math.max(0, 1 - x ** 4)), -(v + side[1] * w * x)]; });
      };
      const [P, Q] = [end(k - 1), end(k)];
      for (let j = 0; j < 8; j += 1) trim.quad(P[j], Q[j], Q[j + 1], P[j + 1], '#f3f4f5');
    }
  };
  shell([[4, -54, 38, 6], [4, -50, 43.2, 8], [2, -44, 45, 8.6], [0, -32, 44.6, 8.6], [-2, -20, 42.4, 9], [-4, -8, 40.6, 9.5], [-12, 2, 39.8, 9], [-28, 10, 39.2, 7.5], [-46, 15, 38.6, 7]]);
  shell([[-3, -10, 40.4, 9], [2, 4, 40.2, 8], [4, 20, 39.2, 6], [4, 36, 38, 5], [3, 50, 37.6, 4.5]]);
  for (const v of [-19, -30]) a.box([-19, v], 13, 2.4, 33, 36, '#dfe2e4', { turn: 8 }); // passerelles
  a.volume([[-26, -60], [-19, -69], [-27, -78], [-31, -76]], 45, 45.05, '#4b555b').volume([[-28, -98], [10, -76], [-16, -70], [-28, -80]], 45, 47.2, '#e3e5e6', { roof: '#cfcbc3' });
  return a.done();
}
