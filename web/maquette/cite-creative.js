// Cité Créative : trois casernes blanches réhabilitées, îlot en U sous les platanes, immeuble à patio et immeuble étagé au sud.
// Contours BD TOPO. Hauteurs : LiDAR HD pour deux casernes et l'immeuble du sud (complété d'un étage d'après photo), BD TOPO ailleurs.
// Façades d'après photos de rue (Panoramax, 2022 et 2025) ; côtés non photographiés supposés semblables, comme l'état final de la caserne Lorraine.
import * as THREE from '../vendor/three/three.module.min.js';
import { Atelier } from './atelier.js';
import { lattice, punched, rect, settle, spread } from './trame.js';

const PLACE = [769540, 6278425];

/** Caserne : quatre rangs de baies, bandeaux, toit à deux pans ; `dormers` : lucarnes en bandes [[centre, longueur]]. */
function barracks([u0, v0, u1, v1], G, eave, ridge, bays, roof, dormers) {
  const a = new Atelier({ stone: false, glow: 0.28 });
  const plan = rect(u0, v0, u1, v1);
  const WHITE = '#efece4';
  a.volume(plan, G - 1, eave, WHITE, { roof: false });
  const long = u1 - u0 > v1 - v0;
  plan.forEach((p, i) => {
    const q = plan[(i + 1) % 4];
    const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = length > 20 ? bays : 4;
    const x = spread(length, n, 0.9);
    const h = eave - G;
    const row = (from, to, wide) => [G + h * from, G + h * to, wide, x];
    punched(a, p, q, G - 1, eave, WHITE, [row(0.05, 0.215, 1.35), row(0.32, 0.47, 1.3), row(0.53, 0.68, 1.3), row(0.82, 0.92, 1.15)], { mullion: 1 });
    const middle = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    for (const [y, tall] of [[0.255, 0.28], [0.755, 0.28], [0.98, 0.45]]) a.box(middle, i % 2 ? 0.95 : length + 0.9, i % 2 ? length + 0.9 : 0.95, G + h * y, G + h * y + tall, '#f6f3ec');
  });
  const mid = [(u0 + u1) / 2, (v0 + v1) / 2];
  const [l, d] = long ? [u1 - u0, v1 - v0] : [v1 - v0, u1 - u0];
  a.hip(mid, l, d, eave + 0.3, ridge, roof, { turn: long ? 0 : 90, gable: true, over: 0.55 });
  for (const [s, wide] of dormers) {
    for (const face of [-1, 1]) {
      const at = (along, across) => (long ? [mid[0] + along, mid[1] + across * face] : [mid[0] + across * face, mid[1] + along]);
      const [c, e] = [at(s, d / 4 - 0.35), at(s, d / 2 - 1.1)];
      a.box(c, long ? wide : d / 2 - 1.5, long ? d / 2 - 1.5 : wide, eave + 0.2, ridge - 0.5, '#505c65', { part: 'trim' });
      const n = Math.round(wide / 1.7);
      for (let k = 0; k < n; k += 1) {
        const [u, v] = at(s - wide / 2 + ((k + 0.5) * wide) / n, d / 2 - 1.08);
        a.box([u, v], long ? 1.2 : 0.14, long ? 0.14 : 1.2, eave + 1.3, ridge - 1.2, '#8fa3ae', { part: 'glass' });
      }
      a.box(e, long ? wide + 0.5 : 0.7, long ? 0.7 : wide + 0.5, ridge - 0.62, ridge - 0.4, '#434e56');
    }
  }
  return a.done();
}

const terrace = (a, plan, y, seed) => { // jardinières et édicules de toit
  const [[u0, v0], , [u1, v1]] = plan;
  for (let i = 0; i < 9; i += 1) {
    const s = (i + 0.5) / 9;
    for (const [u, v, l, d] of [[u0 + (u1 - u0) * s, v0 + 2.4, (u1 - u0) / 14, 0.7], [u0 + (u1 - u0) * s, v1 - 2.4, (u1 - u0) / 14, 0.7]]) if ((i * 7 + seed) % 4) a.box([u, v], l, d, y, y + 0.9, (i + seed) % 2 ? '#6f8054' : '#80906a');
  }
};

/** Îlot en U : trois corps à trame de béton clair, reliés par des ailes plus basses. */
function court() {
  const a = new Atelier({ stone: false, glow: 0.16 });
  const [G, BEIGE, BACK] = [38.6, '#ddd6ca', '#cfc6b8'];
  const [first, tall] = [G + 4.5, 3.02];
  const block = (plan, seed, levels = 6) => {
    const [[u0, v0], , [u1, v1]] = plan;
    a.volume(rect(u0 + 1.7, v0 + 1.7, u1 - 1.7, v1 - 1.7), G - 1.8, first + levels * tall, BACK, { roof: false });
    lattice(a, plan, G - 0.3, 1, 4.8, { bay: 6.4, deep: 1.7, pier: 1, color: BEIGE, back: '#4c5459', guard: '#4c5459' });
    lattice(a, plan, first, levels, tall, { bay: 3.3, deep: 1.7, band: 0.75, pier: 0.7, color: BEIGE, back: BACK, guard: 'glass',
      kind: (i, k, edge, n) => (i === 0 || i === n - 1 || Math.floor((i + seed) / 2) % 2 ? 'L' : 'P') });
    const top = first + levels * tall;
    a.flat(plan, top + 0.38, '#b7b5ae');
    return top + 0.4;
  };
  for (const [plan, seed] of [[rect(-41, -30.3, 16.4, -7.5), 1], [rect(-41, -1.7, -18.2, 24.3), 2], [rect(22, -30.3, 44.6, 24.3), 0]]) {
    const y = block(plan, seed);
    terrace(a, plan, y, seed);
    const [[u0, v0], , [u1, v1]] = plan;
    const [mu, mv] = [(u0 + u1) / 2, (v0 + v1) / 2];
    a.volume(rect(mu - 3, mv - 3, mu + 3, mv + 3), y, y + 1.4, '#c4c3bd', { roof: '#4a4d4e' });
  }
  for (const plan of [rect(-37, -7.5, -21, -1.7), rect(16.4, -27, 22, -12)]) a.volume(plan, G - 1, first + 3 * tall, BACK, { roof: '#b7b5ae' });
  for (const [p, q, n] of [[[-21, -7.5], [-21, -1.7], 1], [[-37, -1.7], [-37, -7.5], 1], [[16.4, -27], [22, -27], 1], [[22, -12], [16.4, -12], 1]]) {
    punched(a, p, q, G - 1, first + 3 * tall, BACK, Array.from({ length: 3 }, (_, k) => [first + k * tall + 0.5, first + k * tall + 2.5, 3.2, spread(5.7, n)]), { mullion: 2 });
  }
  return a.done();
}

/** Immeuble à patio : trame blanche, jardinières sombres, attique en retrait sous un toit débordant. */
function patio() {
  const a = new Atelier({ stone: false, glow: 0.16 });
  const [G, WHITE] = [40.6, '#f1f0eb'];
  const plan = rect(-20.2, -31.3, 29.9, 20.6);
  const hole = rect(0.5, -17, 14, 1.5);
  const [tall, top] = [2.98, G + 6 * 2.98];
  const around = (outer, y, color) => outer.forEach((p, i) => a.flat([p, outer[(i + 1) % 4], hole[(i + 1) % 4], hole[i]], y, color));
  a.volume(plan, 35.5, G, WHITE, { roof: false });
  lattice(a, plan, G, 6, tall, { bay: 4.2, deep: 1.8, band: 0.62, pier: 0.55, color: WHITE, back: '#bdb8ae', guard: '#5b4a3e' });
  around(plan, top + 0.32, '#d9d6cd');
  a.volume(hole, G, top + 0.3, WHITE, { roof: false }).flat(hole, G + 0.4, '#66764e');
  hole.forEach((p, i) => { // sur la cour, contour parcouru à l'envers
    const q = hole[(i + 3) % 4];
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    punched(a, p, q, G, top + 0.3, WHITE, Array.from({ length: 6 }, (_, k) => [G + k * tall + 0.4, G + k * tall + 2.4, 1.8, spread(long, Math.round(long / 3.4))]));
  });
  // Attique au nord, à l'ouest et au sud ; panneaux solaires à l'est.
  const attic = [rect(-15.6, -26.8, 0, 16), rect(0, -26.8, 15, -18), rect(0, 2.5, 15, 16)];
  attic.forEach((part) => a.volume(part, top, top + 2.9, WHITE, { roof: false }));
  attic.forEach(([[u0, v0], , [u1, v1]]) => a.volume(rect(u0 - (u0 < -1 ? 1.4 : 0), v0 - (v0 < -20 ? 1.4 : 0), u1, v1 + (v1 > 3 ? 1.4 : 0)), top + 2.9, top + 3.25, '#e3e1da', { part: 'trim' }));
  for (const [p, q] of [[[-15.6, 16], [-15.6, -26.8]], [[-15.6, -26.8], [15, -26.8]], [[15, 16], [-15.6, 16]]]) {
    const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
    punched(a, p, q, top + 0.3, top + 2.9, WHITE, [[top + 0.5, top + 2.6, 2.6, spread(long, Math.round(long / 5))]], { mullion: 2 });
  }
  for (let i = 0; i < 13; i += 1) {
    const v = -28 + i * 3.6;
    a.box([-18.6, v], 0.9, 2.6, top + 0.3, top + 1.3 + (i % 3) * 0.3, i % 2 ? '#5f7248' : '#74855a');
    a.parts.trim.quad([17.5, top + 0.6, -v], [27.5, top + 0.6, -v], [27.5, top + 1.1, -v - 1.7], [17.5, top + 1.1, -v - 1.7], '#29384c');
    if (i < 11) a.box([-17 + i * 3, -29.6], 2.2, 0.9, top + 0.3, top + 1.3, i % 2 ? '#74855a' : '#5f7248');
  }
  return a.done();
}

/** Immeuble du sud : corps gris clair étagés sur un socle blanc, baies hautes décalées d'un étage à l'autre. */
function steps() {
  const a = new Atelier({ stone: false, glow: 0.16 });
  const [GREY, WHITE] = ['#d5d4cf', '#eceae4'];
  const body = (plan, low, high, floors) => {
    a.volume(plan, low - 0.5, high, GREY, { roof: '#bcbab3' });
    const tall = (high - 0.9 - low) / floors;
    plan.forEach((p, i) => {
      const q = plan[(i + 1) % plan.length];
      const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const n = Math.max(1, Math.round(long / 2.9));
      punched(a, p, q, low, high, GREY, Array.from({ length: floors }, (_, k) => {
        const w = long / n;
        const axes = spread(long, n).map((x, j) => x + (((j * 3 + k * 5 + i) % 3) - 1) * w * 0.14).filter((_x, j) => (j * 5 + k * 3 + i) % 7 !== 0 && w > 1.6);
        return [low + k * tall + 0.55, low + k * tall + 2.45, 1.05, axes];
      }), { mullion: 0 });
      for (let k = 1; k <= floors; k += 1) { // joints de béton
        const c = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        a.box(c, Math.abs(q[0] - p[0]) + 0.68, Math.abs(q[1] - p[1]) + 0.68, low + k * tall - 0.04, low + k * tall + 0.04, '#b9b8b2');
      }
    });
  };
  const [base, tower, wing, east] = [rect(-34, -4.5, 25.2, 19.6), rect(-34, 8, -3, 19.6), rect(-34, -21, -20.6, 3.4), rect(-3, 4.4, 9.5, 19.6)];
  a.volume(rect(-33.6, -29.4, -20.2, -4.5), 35.8, 44.6, WHITE, { roof: '#cfccc3' }).volume(base, 38, 47.4, WHITE, { roof: '#c4c1b8' });
  punched(a, [-33.6, 19.6], [-33.6, -21], 38.5, 46.6, WHITE, [[39.8, 42.2, 1.3, spread(40.6, 13)], [43.4, 45.8, 1.3, spread(40.6, 13)]]);
  punched(a, [25.2, 19.6], [-34, 19.6], 38.5, 46.6, WHITE, [[40.6, 43, 3.4, spread(59.2, 11)], [44, 46, 2.2, spread(59.2, 16)]], { mullion: 2 });
  punched(a, [-20.2, -4.5], [25.2, -4.5], 39.5, 46.6, WHITE, [[40.4, 43, 3.4, spread(45.4, 8)], [44, 46, 2.2, spread(45.4, 12)]], { mullion: 2 });
  body(tower, 47.4, 62.4, 5);
  body(wing, 47.4, 58.9, 4);
  body(east, 47.4, 56, 3);
  // Loggias d'angle au sud de l'aile, et garde-corps du socle.
  for (let k = 1; k < 4; k += 1) a.box([-32.4, -20.6], 2.6, 1.6, 48 + k * 2.65, 50 + k * 2.65, '#4a4e50', { part: 'glass' });
  for (let u = -33.4; u < -20.2; u += 0.45) a.box([u, -29.2], 0.06, 0.06, 44.6, 45.7, '#e6e6e2');
  for (let v = -29.2; v < -21; v += 0.45) a.box([-33.4, v], 0.06, 0.06, 44.6, 45.7, '#e6e6e2');
  return a.done();
}

export function build() {
  const all = new THREE.Group();
  const put = (group, place, turn) => all.add(settle(group, PLACE, place, turn));
  const [SLATE, ZINC] = ['#565b60', '#66727b'];
  put(barracks([-9, -33.7, 6.3, 23.3], 39.3, 57.9, 62, 14, SLATE, []), [769543, 6278550], -25.6); // Lorraine
  put(barracks([-9.3, -34.7, 5.6, 22.9], 40.4, 58, 62.5, 14, ZINC, [[-22, 9.5], [-7.5, 11], [7.5, 11], [22, 9.5]]), [769498, 6278455], -25.7);
  put(barracks([-25.6, -9.8, 17.4, 6], 40.2, 57.9, 63, 11, ZINC, [[-14.5, 11], [0, 11], [14.5, 11]]), [769587, 6278349], -24.8);
  put(court(), [769578, 6278430], -25.1);
  put(patio(), [769511, 6278368], -25);
  put(steps(), [769492, 6278300], -25);
  return all;
}
