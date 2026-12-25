// Façades contemporaines, en complément d'atelier.js : baies percées, trames de béton, balcons ondulants.
// Même repère que l'atelier. Un contour est donné dans le sens direct (murs vers l'extérieur) ; à l'envers, il tapisse une cour.
import * as THREE from '../vendor/three/three.module.min.js';

const GLASS = ['#33404a', '#3d4b55', '#2c363e'];
const dice = (...n) => { const s = Math.sin(n.reduce((sum, v, i) => sum + v * (12.9898 + i * 65.233), 0)) * 43758.5453; return s - Math.floor(s); };

/** Repère d'un mur : at(s, y, d), s mètres de gauche à droite vu de dehors, d mètres vers la rue. */
export function side(from, to) {
  const long = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const [x, z] = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
  return { long, at: (s, y, d = 0) => [from[0] + x * s + z * d, y, -(from[1] + z * s - x * d)] };
}

const each = (ring, run) => ring.forEach((p, i) => run(p, ring[(i + 1) % ring.length], i));
export const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
export const spread = (long, n, margin = 0) => Array.from({ length: n }, (_, i) => margin + ((long - 2 * margin) * (i + 0.5)) / n);

/** Pose un groupe bâti dans son propre repère (Lambert 93, degrés) à l'intérieur d'un lieu non tourné. */
export function settle(group, place, [east, north], turn) {
  group.position.set(east - place[0], 0, place[1] - north);
  group.rotation.y = THREE.MathUtils.degToRad(turn);
  return group;
}

/**
 * Mur percé, 30 cm devant le volume. rows : [[bas, haut, largeur, [axes], couleur du verre ?]] en altitudes, de bas en haut,
 * sans recouvrement. Un seul châssis par baie, sans le décor classique d'atelier.facade.
 */
export function punched(a, from, to, low, high, color, rows, { frame = '#e9ebea', mullion = 1, thick = 0.3 } = {}) {
  const { long, at } = side(from, to);
  const { wall, trim, glass, lit } = a.parts;
  const face = (f, x0, x1, y0, y1, d, c) => f.quad(at(x0, y0, d), at(x1, y0, d), at(x1, y1, d), at(x0, y1, d), c);
  let y = low;
  rows.forEach(([y0, y1, wide, axes, tint], k) => {
    if (y0 > y) face(wall, 0, long, y, y0, thick, color);
    let x = 0;
    axes.forEach((c, i) => {
      const [x0, x1] = [c - wide / 2, c + wide / 2];
      if (x0 > x) face(wall, x, x0, y0, y1, thick, color);
      const on = !tint && dice(i + from[0], k + from[1]) > 0.7;
      face(on ? lit : glass, x0, x1, y0, y1, 0.05, tint ?? (on ? '#38342d' : GLASS[(i + k) % 3]));
      for (const e of [x0, x1]) wall.quad(at(e, y0, 0.05), at(e, y0, thick), at(e, y1, thick), at(e, y1, 0.05), color);
      wall.quad(at(x0, y0, 0.05), at(x1, y0, 0.05), at(x1, y0, thick), at(x0, y0, thick), color);
      wall.quad(at(x0, y1, thick), at(x1, y1, thick), at(x1, y1, 0.05), at(x0, y1, 0.05), color);
      for (let m = 1; m <= mullion; m += 1) { const c0 = x0 + (wide * m) / (mullion + 1); face(trim, c0 - 0.04, c0 + 0.04, y0, y1, 0.08, frame); }
      x = x1;
    });
    if (x < long) face(wall, x, long, y0, y1, thick, color);
    y = y1;
  });
  if (y < high) face(wall, 0, long, y, high, thick, color);
  for (const e of [0, long]) wall.quad(at(e, low, 0), at(e, low, thick), at(e, high, thick), at(e, high, 0), color);
}

/** Garde-corps à barreaux entre deux points 3D bas, haut d'un mètre. */
function rail(a, p, q, high = 1) {
  const up = (v) => [v[0], v[1] + high, v[2]];
  const n = Math.hypot(q[0] - p[0], q[2] - p[2]) / 0.9;
  a.parts.iron.points.push(...p, ...q, ...up(q), ...p, ...up(q), ...up(p));
  a.parts.iron.uvs.push(0, 0, n, 0, n, 1, 0, 0, n, 1, 0, 1);
}

/**
 * Trame de béton autour d'un contour : planchers et poteaux en façade, logements en retrait de `deep`.
 * kind(travée, niveau, côté) : 'L' loggia ouverte, sinon panneau plein percé d'une baie. guard : 'glass', 'iron' ou couleur de jardinière.
 */
export function lattice(a, ring, low, levels, tall, { bay = 4, deep = 1.6, band = 0.6, pier = 0.6, color, back = color, guard = 'glass', kind = () => 'L' }) {
  const { wall, trim, glass, lit } = a.parts;
  each(ring, (p, q, edge) => {
    const { long, at } = side(p, q);
    const n = Math.max(1, Math.round(long / bay));
    const w = long / n;
    const face = (f, x0, x1, y0, y1, d, c) => f.quad(at(x0, y0, d), at(x1, y0, d), at(x1, y1, d), at(x0, y1, d), c);
    const top = low + levels * tall;
    for (let i = 0; i <= n; i += 1) { // poteaux
      const [x0, x1] = [Math.max(0, i * w - pier / 2), Math.min(long, i * w + pier / 2)];
      face(wall, x0, x1, low, top, 0.02, color);
      for (const x of [x0, x1]) wall.quad(at(x, low, 0.02), at(x, low, -deep), at(x, top, -deep), at(x, top, 0.02), color);
    }
    for (let k = 0; k <= levels; k += 1) { // planchers
      const y = low + k * tall;
      const [y0, y1] = [y - band / 2, y + band / 2];
      face(wall, 0, long, y0, y1, 0.08, color);
      if (k) wall.quad(at(0, y0, 0.08), at(long, y0, 0.08), at(long, y0, -deep), at(0, y0, -deep), color);
      trim.quad(at(0, y1, 0.08), at(long, y1, 0.08), at(long, y1, -deep), at(0, y1, -deep), '#cfcac0');
    }
    for (let k = 0; k < levels; k += 1) {
      const [y0, y1] = [low + k * tall + band / 2, low + (k + 1) * tall - band / 2];
      for (let i = 0; i < n; i += 1) {
        const [x0, x1] = [i * w + pier / 2, (i + 1) * w - pier / 2];
        const open = kind(i, k, edge, n) === 'L';
        const d = open ? -deep : -0.3;
        const on = dice(i + edge * 31, k + p[0]) > 0.7;
        const [g0, g1] = open ? [x0 + 0.3, x1 - (x1 - x0) * 0.25] : [x0 + (x1 - x0) * 0.32, x0 + (x1 - x0) * 0.72];
        face(wall, x0, x1, y0, y1, d, back);
        face(on ? lit : glass, g0, g1, y0, y1 - 0.15, d + 0.05, on ? '#38342d' : GLASS[(i + k) % 3]);
        face(trim, (g0 + g1) / 2 - 0.04, (g0 + g1) / 2 + 0.04, y0, y1 - 0.15, d + 0.08, '#d9dcdc');
        if (!open) continue;
        if (guard === 'glass') face(glass, x0, x1, y0, y0 + 0.75, -0.05, '#9fb6bb');
        else if (guard === 'iron') rail(a, at(x0, y0, -0.05), at(x1, y0, -0.05), 0.8);
        else face(trim, x0, x1, y0, y0 + 0.55, 0, dice(i, k, edge) > 0.4 ? guard : color);
      }
    }
  });
}

/**
 * Coque ondulante (Jardins Secrets) : balcons et voiles dont la profondeur alterne d'une travée et d'un étage à l'autre.
 * Le contour est celui des logements ; la coque avance de 0,75 à 1,95 m, sans jour aux angles.
 */
export function shell(a, ring, low, levels, tall, { bay = 3.7, color = '#f1ece2', back = '#e9e2d4', seed = 1, reach = 1.35, sway = 0.6 } = {}) {
  const { wall, trim, glass, lit } = a.parts;
  const PARTS = 4;
  const sides = ring.map((p, i) => side(p, ring[(i + 1) % ring.length]));
  const counts = sides.map(({ long }) => Math.max(1, Math.round(long / bay)));
  if (counts.reduce((x, y) => x + y) % 2) counts[counts.indexOf(Math.max(...counts))] += 1; // l'alternance se referme
  const out = ring.map((p, i) => { const q = ring[(i + 1) % ring.length]; const l = sides[i].long; return [(q[1] - p[1]) / l, -(q[0] - p[0]) / l]; });
  const nodes = []; // point du mur, direction de la saillie, rang de travée
  let rank = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    for (let j = 0; j < counts[i] * PARTS; j += 1) {
      const t = j / (counts[i] * PARTS);
      const before = out[(i + out.length - 1) % out.length];
      nodes.push({ p: [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], n: j ? out[i] : [before[0] + out[i][0], before[1] + out[i][1]], r: rank + j / PARTS });
    }
    rank += counts[i];
  });
  const N = nodes.length;
  const at = ({ p, n }, y, d) => [p[0] + n[0] * d, y, -(p[1] + n[1] * d)];
  const depth = (r, k) => reach + sway * Math.cos(Math.PI * (r + k));
  for (let k = 0; k <= levels; k += 1) {
    const y = low + k * tall;
    for (let i = 0; i < N; i += 1) {
      const [m, o] = [nodes[i], nodes[(i + 1) % N]];
      const [e, f] = [depth(m.r, k), depth(m.r + 1 / PARTS, k)];
      const lift = (r) => 0.16 * Math.cos(Math.PI * (r + k));
      const garden = k === levels || dice(Math.floor(m.r), k, seed) > 0.55;
      const up = k === levels ? 0.95 : garden ? 0.62 : 0.1;
      const [b0, b1] = [y - 0.24 + lift(m.r), y - 0.24 + lift(m.r + 1 / PARTS)];
      wall.quad(at(m, b0, e), at(o, b1, f), at(o, y + up, f), at(m, y + up, e), color);
      trim.quad(at(m, b0, e), at(o, b1, f), at(o, y - 0.2, 0), at(m, y - 0.2, 0), color);
      trim.quad(at(m, y + (garden ? up - 0.1 : 0.1), e), at(o, y + (garden ? up - 0.1 : 0.1), f), at(o, y + 0.1, 0), at(m, y + 0.1, 0), garden ? '#a9a48c' : '#d5cfc2');
      if (!garden) rail(a, at(m, y + 0.1, e - 0.06), at(o, y + 0.1, f - 0.06), 0.85);
      else if (dice(i, k, seed + 3) > (k === levels ? 0.5 : 0.6)) { // plantes retombantes et arbustes
        const c = at(m, 0, e - 0.35);
        const s = 0.3 + 0.35 * dice(i, k, 5);
        a.round([c[0], -c[2]], [[s * 0.7, y + up - 0.35], [s, y + up], [s * 0.75, y + up + s * 0.8], [0.05, y + up + s * (k === levels ? 1.5 : 1.1)]], ['#7a8a5e', '#8c9870', '#6b7d54'][i % 3], { sides: 5, part: 'trim' });
      }
    }
  }
  for (let k = 0; k < levels; k += 1) {
    const [y0, y1] = [low + k * tall, low + (k + 1) * tall];
    for (let i = 0; i < N; i += PARTS) {
      const [m, o] = [nodes[i], nodes[(i + PARTS) % N]];
      wall.quad(at(m, y0, 0), at(o, y0, 0), at(o, y1, 0), at(m, y1, 0), back);
      // Voile de refend, en S d'un plancher à l'autre.
      const curve = (s) => reach + sway * Math.cos(Math.PI * (m.r + k + (1 - Math.cos(Math.PI * s)) / 2));
      for (let s = 0; s < 5; s += 1) {
        const [q0, q1] = [s / 5, (s + 1) / 5];
        const [h0, h1, d0, d1] = [y0 + tall * q0, y0 + tall * q1, curve(q0), curve(q1)];
        const [nx, nz] = [o.p[0] - m.p[0], o.p[1] - m.p[1]].map((v) => (v / Math.hypot(o.p[0] - m.p[0], o.p[1] - m.p[1])) * 0.13);
        const t = (h, d, g) => { const c = at(m, h, d); return [c[0] + nx * g, c[1], c[2] - nz * g]; };
        for (const g of [-1, 1]) wall.quad(t(h0, 0, g), t(h0, d0, g), t(h1, d1, g), t(h1, 0, g), color);
        wall.quad(t(h0, d0, -1), t(h0, d0, 1), t(h1, d1, 1), t(h1, d1, -1), color);
      }
      const { long, at: on } = side(m.p, o.p);
      const wide = dice(m.r, k, seed + 9) > 0.5 ? 2.3 : 1.2;
      const [x0, x1] = [long / 2 - wide / 2, long / 2 + wide / 2];
      const lamp = dice(m.r, k, seed + 1) > 0.68;
      (lamp ? lit : glass).quad(on(x0, y0 + 0.12, 0.05), on(x1, y0 + 0.12, 0.05), on(x1, y0 + 2.3, 0.05), on(x0, y0 + 2.3, 0.05), lamp ? '#38342d' : '#2d353b');
      trim.quad(on(long / 2 - 0.04, y0 + 0.12, 0.08), on(long / 2 + 0.04, y0 + 0.12, 0.08), on(long / 2 + 0.04, y0 + 2.3, 0.08), on(long / 2 - 0.04, y0 + 2.3, 0.08), '#53595d');
    }
  }
}
