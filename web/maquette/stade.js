// Stade de la Mosson. Plan et hauteurs mesurés sur le LiDAR HD de l'IGN, couleurs et façades d'après photos.
// Repère du terrain : u le long de la touche, v vers la tribune présidentielle, h altitude ; tout en mètres.
// Sous les toits, que le LiDAR ne traverse pas, les gradins prolongent ceux du virage découvert.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets, panel } from './monuments.js';
import { tifo } from './tifo.js';

const ORANGE = '#f08a62';
const BLUE = '#3565b5';
const SEATS = { blue: '#4a7cc4', yellow: '#ecc25a', orange: '#ec7a58' };
const STONE = '#b9b5ac';
const DARK = '#808287';
const WHITE = '#e4e6e6';
const GREY = '#a7abae';
const ROOF = '#857b78';
const GREEN_ROOF = '#87907f';

const PITCH = 35.4;
const MAST_TOP = 60.8;
const MAST_FOOT = 43.5;
const BACK = 54.3; // toit, côté rue
const FRONT = 55.3; // toit, côté pelouse
const ROW = 0.8; // profondeur d'un rang

const at = ([u, v], h) => [u, h, -v];
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

// Tranches de la partie couverte : [bord côté pelouse, bord côté rue], du sud-ouest au sud-est.
const CORNER = [-52.2, 31.8];
const WEDGE_WEST = [[[-46.5, -62], [-46.5, -80]], [[-48.2, -59], [-58.3, -80]], [[-52.7, -49], [-72.7, -47]], [[-52.5, -37.8], [-72, -37.8]]];
const FAN = [[-78.3, 32], [-76.9, 40.2], [-73, 47.9], [-67, 53.2], [-60, 56.9], [-52.2, 58]];
const BOWL = [[[-52.5, -37.8], [-78.3, -37.8]], ...FAN.map((p) => [CORNER, p]), [[60, 31.8], [60, 58]]];
const WEDGE_EAST = [[[60, 31.8], [60, 52]], [[60.2, 31.8], [66.5, 52]], [[65.8, 22], [84.8, 18.8]], [[66, 14.1], [85.1, 14.1]]];
const EAST = [[[66, 14.1], [92.3, 14.1]], [[66, -49.7], [92.3, -49.7]]];

// Mâts, relevés un à un : [pied, couleur, direction de la pelouse].
const MASTS = [
  ...[[32.2, 1], [25.2, 1], [18.2, 1], [11.2, 0], [4.2, 0], [-2.8, 0], [-9.8, 1], [-16.8, 1], [-23.8, 1], [-30.8, 0], [-37.4, 0]]
    .map(([v, orange]) => [[-78.5, v], orange, [1, 0]]),
  ...[[1, 0], [2, 0], [3, 0], [4, 1]].map(([i, orange]) => {
    const length = far(FAN[i], CORNER);
    return [FAN[i], orange, [(CORNER[0] - FAN[i][0]) / length, (CORNER[1] - FAN[i][1]) / length]];
  }),
  ...[[-52.2, 1], [-45.2, 1], [-38.2, 0], [-31.2, 0], [-24, 0], [-17, 1], [-13.6, 1], [-10, 1], [-3, 0], [4, 0], [11, 0], [18, 0],
    [25, 1], [28.5, 1], [32, 1], [39, 0], [46, 0], [53, 0], [59.7, 0]].map(([u, orange]) => [[u, 58.2], orange, [0, -1]]),
  ...[[13.7, 1], [6.5, 1], [-0.5, 0], [-7.5, 0], [-14.5, 0], [-21.5, 1], [-28.5, 1], [-35.6, 1], [-42.5, 0], [-49.4, 0]]
    .map(([v, orange]) => [[92.5, v], orange, [-1, 0]]),
];

/** Gradins entre deux tranches. `from` et `to` : pour chaque tranche, [distance au bord, altitude] en bas et en haut. */
function tier(shape, [a, b], from, to, tint, aisles = []) {
  const place = ([inner, outer], d) => mix(inner, outer, d / far(inner, outer));
  const depth = Math.max(to[0][0] - from[0][0], to[1][0] - from[1][0]);
  const rows = Math.max(1, Math.round(depth / ROW));
  const spot = (row, h) => [0, 1].map((i) => {
    const [d0, h0] = from[i];
    const [d1, h1] = to[i];
    return { p: place([a, b][i], d0 + ((d1 - d0) * row) / rows), h: h0 + ((h1 - h0) * h) / rows };
  });
  for (let row = 0; row < rows; row += 1) {
    const [l, r] = spot(row, row);
    const [l2, r2] = spot(row + 1, row);
    const [l3, r3] = spot(row + 1, row + 1);
    shape.quad(at(l.p, l.h), at(r.p, r.h), at(r2.p, r2.h), at(l2.p, l2.h), STONE);
    shape.quad(at(l2.p, l2.h), at(r2.p, r2.h), at(r3.p, r3.h), at(l3.p, l3.h), STONE);
    const color = tint(row, rows);
    if (!color) continue;
    // Assise et dossier d'un seul tenant ; le motif sépare les sièges.
    const [s, t] = [spot(row + 0.35, row), spot(row + 0.85, row)];
    const length = far(l.p, r.p);
    const cuts = aisles.map(([middle, wide]) => [(middle - wide / 2) / length, (middle + wide / 2) / length]).sort((x, y) => x[0] - y[0]);
    let start = 0;
    for (const [out, back] of [...cuts, [1, 1]]) {
      const end = Math.min(1, Math.max(start, out));
      if ((end - start) * length > 0.6) {
        const p = (pair, k, lift) => at(mix(pair[0].p, pair[1].p, k), pair[0].h + (pair[1].h - pair[0].h) * k + lift);
        const pattern = ['seats', 0.5];
        shape.quad(p(s, start, 0.42), p(s, end, 0.42), p(t, end, 0.4), p(t, start, 0.4), color, pattern);
        shape.quad(p(t, start, 0.4), p(t, end, 0.4), p(t, end, 0.82), p(t, start, 0.82), color, pattern);
      }
      start = Math.max(start, back);
    }
  }
}

/** Mur entre deux points au sol. */
const wall = (shape, a, b, low, high, color, pattern) =>
  shape.quad(at(a, low), at(b, low), at(b, high), at(a, high), color, pattern);

const every = (length, first, step, wide) =>
  Array.from({ length: Math.max(0, Math.floor((length - first) / step) + 1) }, (_, i) => [first + i * step, wide]);

const upperTint = (row, rows) => (row < 3 ? SEATS.blue : row < rows * 0.45 ? SEATS.yellow : SEATS.orange);

/** Tribunes couvertes : gradins, toit et façade de chaque tranche. */
function covered(shape, sections, { masted }) {
  for (let i = 0; i + 1 < sections.length; i += 1) {
    const pair = [sections[i], sections[i + 1]];
    const [[in0, out0], [in1, out1]] = pair;
    const deep = pair.map(([inner, outer]) => far(inner, outer) / 26);
    const scaled = (d, h) => deep.map((k) => [d * k, h]);
    const long = far(out0, out1);
    const aisles = long > 20 ? every(long, 7, 14, 1.3) : [];
    tier(shape, pair, scaled(0.5, 35.9), scaled(8, 38.9), () => SEATS.blue, aisles);
    const lip = pair.map(([inner, outer], k) => mix(inner, outer, (8 * deep[k]) / far(inner, outer)));
    if (far(lip[0], lip[1]) > 0.1) {
      wall(shape, ...lip, 38.9, 40.2, DARK);
      wall(shape, ...lip, 40.2, 41.9, WHITE);
    }
    tier(shape, pair, scaled(8, 41.1), scaled(24.8, 51.6), upperTint, aisles);

    // Toit : une plaque mince, vert-de-gris au milieu de la tribune présidentielle.
    const straightNorth = in0[1] === in1[1] && long > 100;
    const cuts = straightNorth ? [-52.2, -37, -25, -12, 60].map((u) => (u + 52.2) / 112.2) : [0, 1];
    for (let c = 0; c + 1 < cuts.length; c += 1) {
      const [a, b] = [mix(in0, in1, cuts[c]), mix(in0, in1, cuts[c + 1])];
      const [d, e] = [mix(out0, out1, cuts[c]), mix(out0, out1, cuts[c + 1])];
      const color = straightNorth && c % 2 ? GREEN_ROOF : ROOF;
      shape.quad(at(d, BACK), at(e, BACK), at(b, FRONT), at(a, FRONT), color, ['ribs', 1]);
      shape.quad(at(d, BACK - 0.5), at(e, BACK - 0.5), at(b, FRONT - 0.5), at(a, FRONT - 0.5), WHITE, ['ribs', 1]);
    }
    if (far(in0, in1) > 0.1) wall(shape, in0, in1, FRONT - 0.9, FRONT + 0.15, GREY);

    if (masted) {
      wall(shape, out0, out1, 53, 55.4, GREY);
      wall(shape, out0, out1, 47, 53, WHITE, ['ribs', 0.5]);
    } else lattice(shape, out0, out1);
    // Soubassement en retrait, sous les gradins.
    const foot = pair.map(([inner, outer], k) => mix(inner, outer, (masted ? 21 : 25.6) * deep[k] / far(inner, outer)));
    wall(shape, ...foot, 34.5, masted ? 43.4 : 43, DARK);
  }
  for (const [inner, outer] of [sections[0], sections.at(-1)]) {
    shape.beam(at(outer, BACK - 0.3), at(inner, FRONT - 0.3), 0.5, 1, GREY);
    rakers(shape, inner, outer);
  }
}

/** Angles : coursive, garde-corps et treillis bleu entre le mur et le toit. */
function lattice(shape, a, b) {
  const long = far(a, b);
  if (long < 0.5) return;
  const steps = Math.max(1, Math.round(long / 6));
  shape.beam(at(a, 45), at(b, 45), 0.6, 1.3, DARK);
  shape.beam(at(a, 46.8), at(b, 46.8), 0.1, 0.1, WHITE);
  shape.beam(at(a, 46.2), at(b, 46.2), 0.06, 0.06, WHITE);
  shape.beam(at(a, 48.4), at(b, 48.4), 0.4, 0.4, BLUE);
  wall(shape, a, b, BACK - 0.8, BACK + 0.3, GREY);
  for (let i = 0; i < steps; i += 1) {
    const [p, q] = [mix(a, b, i / steps), mix(a, b, (i + 1) / steps)];
    const middle = mix(p, q, 0.5);
    shape.beam(at(p, 35), at(p, 44.5), 0.8, 0.8, DARK);
    shape.beam(at(p, 45.5), at(p, BACK - 0.5), 0.35, 0.35, BLUE);
    shape.beam(at(p, 48.4), at(middle, BACK - 0.7), 0.3, 0.3, BLUE);
    shape.beam(at(middle, BACK - 0.7), at(q, 48.4), 0.3, 0.3, BLUE);
  }
}

/** Portique en béton qui porte les gradins. */
function rakers(shape, inner, outer) {
  const length = far(inner, outer);
  const spot = (d) => mix(inner, outer, (d * length) / 26);
  shape.beam(at(spot(9), 40.6), at(spot(25), 50.6), 0.6, 1.3, STONE);
  shape.beam(at(spot(21), 34.5), at(spot(21), 48), 0.7, 0.9, STONE);
  shape.beam(at(spot(9), 34.5), at(spot(9), 40.6), 0.6, 0.8, STONE);
}

function masts(shape) {
  for (const [foot, orange, [du, dv]] of MASTS) {
    const color = orange ? ORANGE : BLUE;
    const inward = (d) => [foot[0] + du * d, foot[1] + dv * d];
    // Profilé en I : deux ailes et une âme, dans le plan du portique.
    for (const d of [-0.75, 0.35]) {
      const [p, side] = [inward(d), [-dv * 0.35, du * 0.35]];
      shape.beam(at([p[0] - side[0], p[1] - side[1]], (MAST_TOP + MAST_FOOT) / 2), at([p[0] + side[0], p[1] + side[1]], (MAST_TOP + MAST_FOOT) / 2), 0.1, MAST_TOP - MAST_FOOT, color);
    }
    const [a, b] = [inward(-0.75), inward(0.35)];
    wall(shape, a, b, MAST_FOOT, MAST_TOP, color);
    shape.beam(at(inward(0.2), 60.3), at(inward(16.5), 55.1), 0.36, 0.36, color); // tirant posé sur le toit
    shape.beam(at(inward(0), MAST_FOOT + 0.6), at(inward(5), 44.4), 0.3, 0.3, color);
    const length = 26;
    rakers(shape, inward(length), foot);
  }
}

// Grande tribune : profil relevé tous les 50 cm. [distance derrière v = −59, altitude]
const SOUTH = 59;
const [WEST_END, EAST_END] = [-45.5, 66.5];
const DOORS = [-40, -20, 0, 20.5, 40.5, 60.5]; // accès, au bas des deux étages
const CURVE = [ // virage découvert : [angle, rayon et altitude en bas, puis en haut]
  [0, 9, 40.9, 25.6, 51.9], [-18, 9.4, 41.2, 27.5, 52.1], [-36, 11, 41.8, 31.4, 52.6],
  [-54, 14.6, 42.3, 35, 53.4], [-72, 18.4, 42.4, 39, 54.2], [-90, 22.4, 42.4, 40.2, 53.2],
];

function open(shape) {
  const slice = (u) => [[u, -SOUTH], [u, -SOUTH - 60]];
  const whole = [slice(WEST_END), slice(EAST_END)];
  const both = (d, h) => [[d, h], [d, h]];
  const from = (list, wide) => list.map((u) => [u - WEST_END, wide]);
  const doors = from(DOORS, 2.6);
  const stairs = from([-29.3, -9.5, 9.6, 29.8, 50], 2.6);
  // Le bas s'arrête en biais devant le virage.
  tier(shape, [slice(WEST_END), [[53, -SOUTH], [83, -SOUTH - 20]]], [[0, 35.5], [0, 35.5]], [[11.6, 39.1], [11.6, 39.1]], () => SEATS.blue, from([-40.3, -20.2, -0.2, 20.2, 40.4], 1.4));
  wall(shape, [WEST_END, -70.6], [EAST_END, -70.6], 39.1, 40.8, DARK);
  wall(shape, [WEST_END, -70.6], [EAST_END, -70.6], 40.8, 42.6, WHITE);
  tier(shape, whole, both(11.6, 41.9), both(16.8, 44.1), () => SEATS.blue, from([-40.3, -20.2, -0.2, 20.2, 40.4, 60.5], 1.4));
  // Le bas de chaque étage s'interrompt aux accès ; plus haut, seuls les escaliers coupent les rangs.
  tier(shape, whole, both(16.8, 44.1), both(20.8, 46.8), () => SEATS.yellow, [...doors, ...stairs]);
  tier(shape, whole, both(20.8, 46.8), both(31.3, 53.2), (row) => (row < 2 ? SEATS.yellow : SEATS.orange), stairs);
  wall(shape, [WEST_END, -90.3], [EAST_END, -90.3], 53.2, 57.9, STONE);
  wall(shape, [WEST_END, -90.3], [EAST_END, -90.3], 57.9, 58.8, WHITE);
  tier(shape, whole, both(32, 57.4), both(37, 61), () => SEATS.orange, [...doors, ...stairs]);
  tier(shape, whole, both(37, 61), both(51.6, 70.4), () => SEATS.orange, stairs);
  for (const u of DOORS) {
    for (const [v, h] of [[-78, 45], [-94.3, 58.6]]) { // cage d'accès et son garde-corps
      for (const side of [-1.3, 1.3]) wall(shape, [u + side, v + 1.4], [u + side, v - 2.2], h - 1.2, h + 1.6, WHITE);
      wall(shape, [u - 1.3, v - 2.2], [u + 1.3, v - 2.2], h - 1.4, h + 2, DARK);
    }
  }

  // Arrière : poteaux jumelés, coursives et mur de tête.
  const back = -110.8;
  wall(shape, [WEST_END, back], [EAST_END, back], 66.4, 71.2, STONE);
  for (const level of [44, 50.5, 57.5]) {
    const reach = level > 55 ? -96 : level > 48 ? -90 : -80;
    shape.quad(at([WEST_END, reach], level), at([EAST_END, reach], level), at([EAST_END, back], level), at([WEST_END, back], level), STONE);
    wall(shape, [WEST_END, back], [EAST_END, back], level - 0.7, level + 1.1, GREY);
  }
  for (const u of [WEST_END + 0.4, ...DOORS.flatMap((d) => [d - 2.4, d + 2.4]), EAST_END - 0.4]) {
    shape.beam(at([u, back], 34.5), at([u, back], 69.5), 0.8, 1, STONE);
    shape.beam(at([u, -91.5], 34.5), at([u, -91.5], 56.5), 0.7, 0.9, STONE);
    shape.beam(at([u, -76], 34.5), at([u, -76], 43.2), 0.7, 0.8, STONE);
    shape.beam(at([u, -76], 42.8), at([u, -90.3], 51.9), 0.6, 1.3, STONE);
    shape.beam(at([u, -91], 56.2), at([u, back], 69.2), 0.6, 1.4, STONE);
  }
  wall(shape, [WEST_END, -91.5], [EAST_END, -91.5], 34.5, 39.5, DARK);

  // Virage découvert, en facettes comme le vrai.
  const centre = [66.3, -49.8];
  const spoke = (angle) => {
    const turn = (angle * Math.PI) / 180;
    return [centre, [centre[0] + 60 * Math.cos(turn), centre[1] + 60 * Math.sin(turn)]];
  };
  for (let i = 0; i + 1 < CURVE.length; i += 1) {
    const [a, b] = [CURVE[i], CURVE[i + 1]];
    const pair = [spoke(a[0]), spoke(b[0])];
    const on = (section, d) => mix(section[0], section[1], d / 60);
    tier(shape, pair, [a, b].map(([, r, h]) => [r, h]), [a, b].map(([, , , r, h]) => [r, h]),
      (row) => (row < 4 ? SEATS.blue : row < 10 ? SEATS.yellow : '#c9c2b2'), i % 2 ? [[3.4, 1.4]] : []);
    wall(shape, on(pair[0], a[1]), on(pair[1], b[1]), 35, 42.9, STONE);
    wall(shape, on(pair[0], a[3]), on(pair[1], b[3]), 48.6, 54.6, STONE);
    wall(shape, on(pair[0], a[3] - 3), on(pair[1], b[3] - 3), 35, 43.5, DARK);
    rakers(shape, on(pair[0], a[1] - 9), on(pair[0], a[3] + 1));
  }

  // Les deux pylônes d'éclairage ; hauteur déduite de leur ombre sur la photo aérienne.
  for (const [u, toward] of [[-50, 0.5], [70, -0.5]]) {
    const foot = [u, -95];
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) shape.beam(at([u + i, -95 + j], 35), at([u + i * 0.5, -95 + j * 0.5], 84), 0.22, 0.22, GREY);
    for (let h = 38; h < 84; h += 4) {
      const k = 1 - (0.5 * (h - 35)) / 49;
      const s = h % 8 < 4 ? 1 : -1;
      shape.beam(at([u - k * s, -95 - k], h), at([u + k * s, -95 - k], h + 4), 0.12, 0.12, GREY);
      shape.beam(at([u - k * s, -95 + k], h), at([u + k * s, -95 + k], h + 4), 0.12, 0.12, GREY);
    }
    for (let line = 0; line < 4; line += 1) {
      shape.beam(at([foot[0] - 3.4, foot[1] + 0.8 + toward], 83 + line * 1.3), at([foot[0] + 3.4, foot[1] + 0.8 - toward], 83 + line * 1.3), 0.5, 0.8, WHITE);
    }
  }
}

/** Pelouse tondue en bandes, lignes et buts. Centre et côtés lus sur la photo aérienne. */
function pitch(shape) {
  const [cu, cv, half, side] = [7.5, -13.4, 52.5, 34];
  const [west, east, south, north] = [cu - 55, cu + 55, cv - 35.4, cv + 35.4];
  for (let i = 0; i < 18; i += 1) {
    const [a, b] = [0, 1].map((k) => west + ((i + k) * (east - west)) / 18);
    shape.quad(at([a, south], PITCH + 0.12), at([b, south], PITCH + 0.12), at([b, north], PITCH + 0.12), at([a, north], PITCH + 0.12), i % 2 ? '#5f8a55' : '#6b965f');
  }
  const paint = (a, b) => {
    const [du, dv] = [b[0] - a[0], b[1] - a[1]].map((d) => (d / far(a, b)) * 0.07);
    const p = ([u, v], s) => at([cu + u - dv * s, cv + v + du * s], PITCH + 0.17);
    shape.quad(p(a, 1), p(b, 1), p(b, -1), p(a, -1), '#f2f4f0');
  };
  const box = (u0, u1, v) => {
    paint([u0, -v], [u1, -v]);
    paint([u1, -v], [u1, v]);
    paint([u1, v], [u0, v]);
  };
  const arc = (u, radius, from, to) => {
    const steps = Math.ceil((to - from) * 7);
    const p = (i) => [u + radius * Math.cos(from + ((to - from) * i) / steps), radius * Math.sin(from + ((to - from) * i) / steps)];
    for (let i = 0; i < steps; i += 1) paint(p(i), p(i + 1));
  };
  for (const v of [-side, side]) paint([-half, v], [half, v]);
  for (const u of [-half, 0, half]) paint([u, -side], [u, side]);
  arc(0, 9.15, 0, 2 * Math.PI);
  for (const s of [-1, 1]) {
    box(s * half, s * (half - 16.5), 20.16);
    box(s * half, s * (half - 5.5), 9.16);
    const open_ = Math.acos(5.5 / 9.15);
    arc(s * (half - 11), 9.15, (s > 0 ? Math.PI : 0) - open_, (s > 0 ? Math.PI : 0) + open_);
    const goal = (v, h) => at([cu + s * half, cv + v], PITCH + 0.12 + h);
    for (const v of [-3.72, 3.72]) shape.beam(goal(v, 0), goal(v, 2.5), 0.12, 0.12, '#ffffff');
    shape.beam(goal(-3.72, 2.5), goal(3.72, 2.5), 0.12, 0.12, '#ffffff');
  }
}

/** Grilles orange au pied des tribunes et hall vitré de l'entrée. */
function doors(shape) {
  for (const v of [-46, -32, -18, -4, 10]) {
    wall(shape, [87.3, v - 2.6], [87.3, v + 2.6], 39.5, 43.4, ORANGE);
    for (const s of [-1.2, 1.2]) wall(shape, [87.4, v + s - 1], [87.4, v + s + 1], 39.5, 42, '#7d3a26', ['ribs', 0.35]);
  }
  const [a, b, c, d] = [[-3, 53], [-3, 62], [18, 62], [18, 53]];
  for (const [p, q] of [[a, b], [b, c], [c, d]]) wall(shape, p, q, 35, 45.3, '#3d5152', ['ribs', 1.5]);
  shape.quad(at(a, 45.3), at(b, 45.3), at(c, 45.3), at(d, 45.3), GREY);
}

export function build() {
  const shape = new Facets();
  covered(shape, WEDGE_WEST, { masted: false });
  covered(shape, BOWL, { masted: true });
  covered(shape, WEDGE_EAST, { masted: false });
  covered(shape, EAST, { masted: true });
  masts(shape);
  open(shape);
  pitch(shape);
  doors(shape);
  const group = new THREE.Group();
  const street = panel(['STADE DE LA MOSSON'], 28, 2.2, { ground: '#9a4192' });
  street.position.set(93.4, 54.2, 21.6);
  street.rotation.y = Math.PI / 2;
  const entrance = panel(['STADE DE LA MOSSON', 'MONDIAL 98'], 9, 1.8, { ground: '#24302f' });
  entrance.position.set(7.5, 43.8, -62.1);
  entrance.rotation.y = Math.PI;
  // La Butte Paillade, derrière le but est ; la toile pend du bord du toit.
  const banner = tifo(19.5);
  banner.position.set(65.6, 54.4, 13.4);
  banner.rotation.set(0, -Math.PI / 2, 0);
  group.add(shape.mesh(), street, entrance, banner);
  return group;
}
