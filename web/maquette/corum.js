// Le Corum (Claude Vasconi, 1988-1990). Plan et altitudes mesurés sur le LiDAR HD de l'IGN,
// ouvertures relevées sur des photos à 360° redressées, couleurs d'après photos.
// Repère : u le long du bâtiment, de l'esplanade vers la route de Nîmes ; v vers l'ouest ; h altitude ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets, night, panel } from './monuments.js';

const GRANITE = '#e2c0b1';
const SHADE = '#cba698'; // retours et sous-faces
const JOINT = '#6b544c';
const COPING = '#dcbdae';
const GRAVEL = '#bba796';
const PAVING = '#cdc6b8';
const STEEL = '#4a5157';
const SILVER = '#b9c0c4';
const GLAZING = '#6f96a8';
const PALE = '#93b4be';
const DARK = '#2b3036';
const LETTERS = '#e8e9ea';

const COURSE = 0.9625; // hauteur d'une assise ; tous les joints tombent sur la même grille
const WING = 46; // toit des deux ailes
const SOUTH_ROOF = 49.85; // garde-corps du corps central, côté esplanade
const NORTH_ROOF = 53.7; // garde-corps du corps central, côté route de Nîmes
const DECK = 1.05; // des garde-corps au sol des terrasses
const FOOT = 18.5;
const RAMP = [19, 27.5]; // passage d'une terrasse à l'autre
const [WEST, EAST] = [18.4, -16.9]; // flancs du corps central
const DRUM = { u: 59.6, v: 0.6, radius: 42.4, thick: 2.4 }; // façade courbe du nord
const CANOPY = { u: [66, 131], v: [37, 53], top: 30.9 };

const at = ([u, v], h) => [u, h, -v];
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
/** Altitude du n-ième joint au-dessus (ou au-dessous) du toit des ailes. */
const joint = (n) => WING + n * COURSE;
const flat = (shape, a, b, c, d, h, color) => shape.quad(at(a, h), at(b, h), at(c, h), at(d, h), color);
const slab = (shape, [u0, u1], [v0, v1], h, color) => flat(shape, [u0, v0], [u1, v0], [u1, v1], [u0, v1], h, color);
const wall = (shape, a, b, low, high, color, pattern) => shape.quad(at(a, low), at(b, low), at(b, high), at(a, high), color, pattern);

/** Mur de granit : une bande par assise, séparées par les joints creux. */
function courses(rock, a, b, low, high) {
  const gap = 0.07;
  for (let n = Math.floor((low - WING) / COURSE + 1e-6); joint(n) < high - 0.01; n += 1) {
    const [from, line, to] = [Math.max(low, joint(n)), Math.max(low, joint(n) + gap), Math.min(high, joint(n + 1))];
    if (line > from) wall(rock, a, b, from, Math.min(line, high), JOINT);
    if (to > line) wall(rock, a, b, line, to, GRANITE);
  }
}

/** Vitrage à montants : `step` entre montants, `rows` hauteurs de carreaux. */
const glazed = (step, rows = 1) => ({ glass, metal }, a, b, low, high) => {
  const count = Math.max(1, Math.round(far(a, b) / step));
  for (let i = 0; i < count; i += 1) {
    const [p, q] = [mix(a, b, i / count), mix(a, b, (i + 1) / count)];
    wall(glass, p, q, low, high, i % 3 ? GLAZING : PALE);
    metal.beam(at(p, low), at(p, high), 0.12, 0.12, STEEL);
  }
  for (let r = 0; r <= rows; r += 1) {
    const h = low + ((high - low) * r) / rows;
    metal.beam(at(a, h), at(b, h), 0.12, 0.1, STEEL);
  }
};
const blank = (color = DARK) => ({ metal }, a, b, low, high) => wall(metal, a, b, low, high, color);
const louvres = ({ metal }, a, b, low, high) => {
  wall(metal, a, b, low, high, DARK);
  for (let h = low + 0.1; h < high; h += 0.22) metal.beam(at(a, h), at(b, h), 0.18, 0.06, '#7d8489');
};

/**
 * Façade de a vers b, l'intérieur à gauche. Ouvertures : [début, fin] en mètres depuis a, [bas, haut],
 * profondeur, remplissage, et joues à dessiner au début et à la fin.
 */
function facade(parts, a, b, low, high, openings = [], inward = null) {
  const { rock } = parts;
  const length = far(a, b);
  const spot = (s) => mix(a, b, s / length);
  const normal = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
  const into = inward ?? ((p, d) => [p[0] + normal[0] * d, p[1] + normal[1] * d]);
  const cuts = [...new Set([0, length, ...openings.flatMap((o) => o.s)])].sort((x, y) => x - y);
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    const middle = (cuts[i] + cuts[i + 1]) / 2;
    const holes = openings.filter(({ s }) => s[0] < middle && middle < s[1]).map((o) => o.h).sort((x, y) => x[0] - y[0]);
    let base = low;
    for (const [bottom, top] of [...holes, [high, high]]) {
      if (bottom > base + 0.01) courses(rock, spot(cuts[i]), spot(cuts[i + 1]), base, bottom);
      base = Math.max(base, top);
    }
  }
  for (const { s, h: [bottom, top], deep = 0.35, fill, sides = [true, true] } of openings) {
    const [p, q] = s.map(spot);
    const [p2, q2] = [into(p, deep), into(q, deep)];
    flat(rock, p, q, q2, p2, top, SHADE);
    flat(rock, p, q, q2, p2, bottom, SHADE);
    if (sides[0]) wall(rock, p, p2, bottom, top, SHADE);
    if (sides[1]) wall(rock, q, q2, bottom, top, SHADE);
    fill?.(parts, p2, q2, bottom, top);
  }
}

/** Dessus d'un mur épais, et sa face arrière ; `tuck` la raccourcit aux angles aigus. */
function parapet(rock, a, b, top, thick = 1, drop = DECK, tuck = 0) {
  const length = far(a, b);
  const back = (p) => [p[0] - ((b[1] - a[1]) / length) * thick, p[1] + ((b[0] - a[0]) / length) * thick];
  const [c, d] = [back(mix(a, b, tuck / length)), back(mix(b, a, tuck / length))];
  flat(rock, a, b, d, c, top, COPING);
  wall(rock, c, d, top - drop, top, GRANITE);
}

/** Aile ouest : longs bandeaux de fenêtres, salle vitrée au niveau de la promenade, sous-sol sur la rue. */
function westWing(parts) {
  const { rock, metal } = parts;
  const [north, south] = [[89, 28.8], [-88.5, 29.1]];
  const span = (u0, u1) => [89 - u1, 89 - u0];
  const strip = (u0, u1, n) => ({ s: span(u0, u1), h: [joint(n - 1), joint(n)], fill: glazed(1.9) });
  facade(parts, north, south, FOOT, WING, [
    ...[-2, -5].flatMap((n) => [strip(50, 82, n), strip(-62, 34, n)]),
    ...[-10, -14, -17, -20].map((n) => strip(50, 82, n)),
    strip(30.5, 34, -10),
    { s: span(48, 82), h: [22, joint(-23)], fill: louvres },
    { s: span(48, 82), h: [20.9, 21.95], deep: 1.2, fill: blank() },
    { s: span(-17, 29.5), h: [34.8, joint(-8)], deep: 0.6, fill: glazed(1.9, 4) },
    { s: span(-23, -17.4), h: [34.8, joint(-8)], deep: 4, fill: blank() },
  ]);
  metal.beam(at([-19.6, 28], 34), at([-19.6, 28], joint(-8)), 1.2, 1.2, DARK);
  facade(parts, [89, 20.6], north, FOOT, WING, [-2, -5, -10, -14, -17, -20]
    .map((n) => ({ s: [1.4, 3.6], h: [joint(n - 1), joint(n)], fill: glazed(1.1) })));
  // Proue du sud, en biais sur l'escalier.
  const tip = [-79, 19.6];
  facade(parts, south, tip, 37, WING);
  facade(parts, tip, [-77.5, 18.5], 37, WING);
  slab(rock, [-78, 89], [WEST, 28.8], WING - 0.35, GRAVEL);
  rock.quad(at(south, WING - 0.35), at([-78, 28.9], WING - 0.35), at([-78, WEST], WING - 0.35), at(tip, WING - 0.35), GRAVEL);
  parapet(rock, north, south, WING, 0.5, 0.4, 1.2);
  parapet(rock, south, tip, WING, 0.5, 0.4, 1.2);
  parapet(rock, [89, 20.6], north, WING, 0.5, 0.4, 1.2);
  slab(metal, [-65, 56], [WEST + 0.1, WEST + 2], WING + 0.15, '#6d7f88'); // verrière basse le long du corps central
  bay(parts);
}

/** Avancée vitrée arrondie, au-dessus de l'entrée de la rue souterraine. */
function bay(parts) {
  const { rock, metal } = parts;
  const volume = (line, low, high, rows) => {
    for (let i = 0; i + 1 < line.length; i += 1) {
      const [a, b] = [line[i], line[i + 1]];
      wall(rock, a, b, 26.5, low, GRANITE);
      glazed(1.3, rows)(parts, a, b, low, high - 0.35);
      wall(metal, a, b, high - 0.35, high, STEEL);
      flat(metal, a, b, mix([b[0], 28.6], b, 0), mix([a[0], 28.6], a, 0), high, SILVER);
    }
  };
  volume([[29.5, 28.8], [28.6, 30.6], [26.5, 31.7], [24, 31.2], [21, 30.1], [16, 29.2]], 29.6, joint(-8), 6);
  volume([[38, 28.8], [36.6, 30.3], [34.6, 31.7], [32, 32.4], [29.4, 32.2], [27.4, 31.5]], 29.6, 35, 4);
}

/** Aile est : elle s'évase vers le sud et porte à faux sur le trottoir, devant l'entrée du parking. */
function eastWing(parts) {
  const { rock, metal } = parts;
  const [south, bend, middle, north, inner] = [[-70, -47.6], [-52, -42.4], [49, -28.3], [106, -28.3], [101.4, -19.6]];
  const scale = far(bend, middle) / (middle[0] - bend[0]);
  const flared = (u0, u1) => [(u0 - bend[0]) * scale, (u1 - bend[0]) * scale];
  const straight = (u0, u1) => [u0 - middle[0], u1 - middle[0]];
  const row = (s, top, bottom, fill, deep) => ({ s, h: [joint(bottom), joint(top)], fill, deep });
  facade(parts, [-70, EAST], south, 30, WING);
  facade(parts, south, bend, 28, WING);
  facade(parts, bend, middle, 24, WING, [
    row(flared(-50, -28), -5, -7, glazed(2.2, 2)),
    row(flared(-27.6, -23.8), -5, -8, blank()),
    row(flared(-23.4, 49), -5, -7, glazed(2.2, 2)),
    row(flared(-50, -33), -10, -11, glazed(2.2)),
    { s: flared(-31, 32), h: [26.5, joint(-10)], deep: 5, fill: undercroft },
    row(flared(36, 48), -10, -10.5, blank()),
  ]);
  for (const u of [-30, -21.3, -12.6, -3.9, 4.8]) {
    const v = middle[1] + ((u - middle[0]) * (bend[1] - middle[1])) / (bend[0] - middle[0]) + 0.9;
    column(metal, [u, v], 0.65, 26.5, joint(-10), '#3d444c');
  }
  facade(parts, middle, north, FOOT, WING, [
    row(straight(49, 54.5), -5, -7, glazed(2.2, 2)),
    row(straight(54.5, 61), -5, -6, blank(), 0.9),
    row(straight(61, 82), -5, -7, glazed(2.2, 2)),
    row(straight(82, 91), -5, -6, blank(), 0.9),
    row(straight(91, 105), -5, -7, glazed(2.2, 2)),
    row(straight(61, 75), -9, -10, blank()),
    row(straight(75, 82), -9, -10, glazed(1.2)),
    row(straight(91, 105), -12, -13, glazed(1.6)),
    { s: straight(51.6, 52.6), h: [37.5, 38.3], fill: blank() },
    row(straight(52, 60.3), -17, -17.35, blank()),
    { s: straight(54.2, 60), h: [25, joint(-19.2)], deep: 1, fill: blank() },
  ]);
  facade(parts, north, inner, FOOT, WING);
  rock.quad(at([-70, EAST], WING - 0.35), at(south, WING - 0.35), at(bend, WING - 0.35), at([-52, EAST], WING - 0.35), GRAVEL);
  rock.quad(at([-52, EAST], WING - 0.35), at(bend, WING - 0.35), at(middle, WING - 0.35), at([49, EAST], WING - 0.35), GRAVEL);
  rock.quad(at([49, EAST], WING - 0.35), at(middle, WING - 0.35), at(north, WING - 0.35), at(inner, WING - 0.35), GRAVEL);
  for (const [a, b] of [[[-70, EAST], south], [south, bend], [bend, middle], [middle, north], [north, inner]]) parapet(rock, a, b, WING, 0.45, 0.4, 1);
  slab(metal, [-69.5, 98], [EAST - 2.6, EAST - 0.1], WING + 0.1, '#9fb0b6'); // couverture métallique au pied du corps central
  slab(metal, [-69.5, -60], [-44, -19.6], WING - 0.2, '#6b7f8d');
  for (const v of [-22.6, -32, -38.3]) slab(metal, [-66.2, -60.4], [v - 1.1, v + 1.1], WING, SILVER);
  for (let u = -48; u < 56; u += 7.85) box(rock, [u - 0.9, u + 0.9], [-23.8, -21.8], WING - 0.35, WING + 0.35, COPING);
  bridge(parts);
}

/** Fond du porche : granit, bandeau vitré et grilles de l'entrée. */
function undercroft(parts, a, b, low, high) {
  const spot = (u) => mix(a, b, (u + 31) / 63);
  courses(parts.rock, a, b, 34.6, high - 1);
  courses(parts.rock, a, spot(-22), low, 34.6);
  courses(parts.rock, spot(5), b, low, 34.6);
  glazed(2.1)(parts, a, b, high - 1, high);
  glazed(1.5, 3)(parts, spot(-22), spot(5), low, 34.6);
}

function column(shape, [u, v], radius, low, high, color) {
  const ring = Array.from({ length: 13 }, (_, i) => [u + radius * Math.cos((i * Math.PI) / 6), v + radius * Math.sin((i * Math.PI) / 6)]);
  for (let i = 0; i < 12; i += 1) wall(shape, ring[i], ring[i + 1], low, high, color);
}

function box(shape, [u0, u1], [v0, v1], low, high, color) {
  const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  ring.forEach((p, i) => wall(shape, p, ring[(i + 1) % 4], low, high, color));
  flat(shape, ...ring, high, color);
}

/** Passerelle tubulaire au-dessus des voies : coque de métal, voûte vitrée. */
function bridge({ metal, veil }) {
  const [middle, radius, centre] = [-25.7, 1.6, 40.2];
  const [from, to] = [-37.8, -77.5];
  const ring = Array.from({ length: 13 }, (_, i) => {
    const angle = (i * Math.PI) / 6 - Math.PI / 6;
    return [middle + radius * Math.cos(angle), centre + radius * Math.sin(angle)];
  });
  const point = ([u, h], v) => [u, h, -v];
  for (let i = 0; i < 12; i += 1) {
    const [a, b] = [ring[i], ring[i + 1]];
    (i < 8 ? veil : metal).quad(point(a, from), point(b, from), point(b, to), point(a, to), i < 8 ? '#bcd3da' : SILVER);
  }
  for (let v = from; v > to; v -= 2.2) for (let i = 0; i < 8; i += 1) metal.beam(point(ring[i], v), point(ring[i + 1], v), 0.09, 0.09, SILVER);
  slab(metal, [middle - 1.4, middle + 1.4], [to, from], 39.3, '#8a8f92');
}

/** Corps central : murs hauts, terrasses, rampes et grande verrière. */
function centre(parts) {
  const { rock, metal } = parts;
  for (const [v, side] of [[EAST, 1], [WEST, -1]]) {
    const run = (u0, u1) => (side > 0 ? [[u0, v], [u1, v]] : [[u1, v], [u0, v]]);
    courses(rock, ...run(-65.4, 98), WING - 0.4, SOUTH_ROOF);
    courses(rock, ...run(RAMP[1], 98), SOUTH_ROOF, NORTH_ROOF);
    const slope = [at([RAMP[0], v], SOUTH_ROOF), at([RAMP[1], v], SOUTH_ROOF), at([RAMP[1], v], NORTH_ROOF)];
    rock.quad(...slope, slope[2], GRANITE);
    parapet(rock, ...run(-65.4, RAMP[0]), SOUTH_ROOF);
    parapet(rock, ...run(RAMP[1], 97), NORTH_ROOF);
    const back = v + side;
    rock.quad(slope[0], slope[2], at([RAMP[1], back], NORTH_ROOF), at([RAMP[0], back], SOUTH_ROOF), COPING);
    rock.quad(at([RAMP[0], back], 48.8), at([RAMP[1], back], 52), at([RAMP[1], back], NORTH_ROOF), at([RAMP[0], back], SOUTH_ROOF), GRANITE);
  }
  // Allées latérales, de l'esplanade au belvédère : marches, puis deux terrasses reliées par des degrés.
  for (const lane of [[12.4, WEST - 1], [EAST + 1, -10.8]]) {
    slab(rock, [-65.4, -60], lane, 45, PAVING);
    steps(rock, [-60, -56], lane, 45, 47, 12);
    slab(rock, [-56, -54.5], lane, 47, PAVING);
    steps(rock, [-54.5, -51.4], lane, 47, 48.8, 11);
    slab(rock, [-51.4, 18], lane, 48.8, PAVING);
    steps(rock, [18, 21.8], lane, 48.8, 50.9, 13);
    slab(rock, [21.8, 24.8], lane, 50.9, PAVING);
    steps(rock, [24.8, 28.4], lane, 50.9, 52.8, 12);
    slab(rock, [28.4, 86], lane, 52.8, PAVING);
    steps(rock, [86, 93], lane, 52.8, 49.3, 21);
  }
  // Pavillon du toit, dont l'angle ouest déborde sur l'aile.
  facade(parts, [81, 20.3], [56.5, 20.3], WING - 0.4, NORTH_ROOF);
  facade(parts, [81, WEST], [81, 20.3], WING - 0.4, NORTH_ROOF);
  facade(parts, [56.5, 20.3], [56.5, WEST], WING - 0.4, NORTH_ROOF);
  slab(rock, [56.5, 81], [WEST - 1, 20.3], NORTH_ROOF, COPING);
  glassRoof(parts);
  // Terrasse haute : fosse, estrade, pavillon au toit de gravier, place du belvédère.
  slab(rock, [12.6, 17.4], [-10.8, 12.4], 48.8, PAVING);
  facade(parts, [17.4, 12.4], [17.4, -10.8], 48.8, NORTH_ROOF);
  for (const v of [-10.8, 12.4]) {
    wall(rock, [17.4, v], [94, v], 48.5, 53, GRANITE);
    for (const [from, to] of [[17.4, 28.4], [86, 94]]) box(rock, [from, to], [v - 0.3, v + 0.3], 52, NORTH_ROOF, COPING);
  }
  slab(rock, [17.4, 34], [-10.8, 12.4], 53, PAVING);
  slab(metal, [20, 25.8], [-9, -1.2], 53.05, '#3f5a49');
  slab(rock, [17.4, 18.2], [-10.8, 12.4], NORTH_ROOF, COPING);
  box(rock, [34, 57.5], [-10.8, 12.4], 52.8, 53.35, PAVING);
  slab(rock, [57.5, 80.6], [-10.8, 12.4], 53.2, GRAVEL);
  for (const v of [-10.8, 12]) box(rock, [57.5, 80.6], [v, v + 0.4], 52.8, NORTH_ROOF, COPING);
  for (const u of [57.5, 80.2]) box(rock, [u, u + 0.4], [-10.8, 12.4], 52.8, NORTH_ROOF, COPING);
  box(metal, [61, 77.6], [-4, 4.6], 53, 53.9, STEEL);
  for (const u of [61.4, 64.2, 72.4, 75.2]) for (const v of [-3.6, -0.8, 2]) slab(metal, [u, u + 2.3], [v, v + 2.3], 54, SILVER);
  slab(rock, [80.6, 94], [-10.8, 12.4], 52.8, PAVING);
  wall(rock, [94, -10.8], [94, 12.4], 48.5, NORTH_ROOF, GRANITE);
}

/** Volée de marches entre deux altitudes, dans la largeur `lane`. */
function steps(rock, [u0, u1], [v0, v1], from, to, count) {
  const [run, rise] = [(u1 - u0) / count, (to - from) / count];
  for (let i = 0; i < count; i += 1) {
    const [a, b, h] = [u0 + i * run, u0 + (i + 1) * run, from + (rise > 0 ? i + 1 : i) * rise];
    slab(rock, [a, b], [v0, v1], h, PAVING);
    wall(rock, [rise > 0 ? a : b, v0], [rise > 0 ? a : b, v1], Math.min(h, h - Math.abs(rise)), h, '#a79f92');
  }
}

/** Verrière de la grande allée intérieure, et son pignon vitré qui sert d'entrée. */
function glassRoof(parts) {
  const { rock, glass, metal } = parts;
  const [south, north] = [-55, 11];
  for (const v of [-10.8, 11]) box(rock, [-59.5, 12.6], [v, v + 1.4], 43, SOUTH_ROOF, COPING);
  box(rock, [north, 12.6], [-9.4, 11], 48.8, SOUTH_ROOF, COPING);
  const line = [[-9.4, 49.4], [-6, 49.85], [-3.7, 50.2], [0.6, 50.35], [5, 50.2], [7.6, 49.85], [11, 49.4]];
  const bays = 33;
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [[v0, h0], [v1, h1]] = [line[i], line[i + 1]];
    for (let k = 0; k < bays; k += 1) {
      const [a, b] = [0, 1].map((n) => south + ((north - south) * (k + n)) / bays);
      glass.quad([a, h0, -v0], [b, h0, -v0], [b, h1, -v1], [a, h1, -v1], (k + i) % 4 ? '#6d9ab8' : '#82aac2');
      metal.beam([a, h0 + 0.03, -v0], [a, h1 + 0.03, -v1], 0.1, 0.1, SILVER);
    }
    metal.beam([south, h0 + 0.05, -v0], [north, h0 + 0.05, -v0], 0.16, 0.12, SILVER);
    glazed(1.7)(parts, [south, v0], [south, v1], 43.6, 45.8);
    glazed(1.7)(parts, [south, v0], [south, v1], 45.8, 47.6);
    glazed(1.7)(parts, [south, v0], [south, v1], 47.6, Math.min(h0, h1));
  }
  // Lanterneau, au milieu.
  box(glass, [-37, -5], [-3.6, 4.9], 50.3, 50.9, '#7ba4bf');
  for (let u = -37; u <= -5; u += 4) metal.beam([u, 50.95, 3.6], [u, 50.95, -4.9], 0.12, 0.1, SILVER);
}

/** Façade courbe : terrasse du belvédère ouverte sur le vide, grande baie, portail de scène. */
function drum(parts) {
  const { rock, metal } = parts;
  const on = (v, inset = 0) => {
    const angle = Math.asin((v - DRUM.v) / DRUM.radius);
    return [DRUM.u + (DRUM.radius - inset) * Math.cos(angle), DRUM.v + (DRUM.radius - inset) * Math.sin(angle)];
  };
  const inward = (p, d) => {
    const reach = far([DRUM.u, DRUM.v], p);
    return [p[0] + ((DRUM.u - p[0]) * d) / reach, p[1] + ((DRUM.v - p[1]) * d) / reach];
  };
  const edges = [EAST - 0.4, -14, -10.8, -7.4, -4, 0.5, 5, 8.4, 11.8, 15, WEST + 0.1];
  for (let i = 0; i + 1 < edges.length; i += 1) {
    const [a, b] = [on(edges[i]), on(edges[i + 1])];
    const s = [0, far(a, b)];
    const pierced = i > 1 && i < 8;
    const start = pierced ? 94 : 93;
    const sides = [i === 2, i === 7];
    const balcony = i === 4 || i === 5;
    facade(parts, a, b, FOOT, NORTH_ROOF, pierced ? [
      { s, h: [joint(3), joint(5)], deep: DRUM.thick, sides },
      { s, h: [joint(balcony ? -7 : -6), WING], deep: 1.5, sides, fill: glazed(1.7, balcony ? 7 : 6) },
      { s, h: [FOOT + 0.4, 24.35], deep: 0.9, sides, fill: blank('#20242b') },
    ] : [], inward);
    const [c, d] = [on(edges[i], DRUM.thick), on(edges[i + 1], DRUM.thick)];
    flat(rock, a, b, d, c, NORTH_ROOF, COPING);
    flat(rock, [start, c[1]], c, d, [start, d[1]], pierced ? 48.6 : 49.3, PAVING);
    if (pierced) courses(rock, d, c, joint(5), NORTH_ROOF);
    else courses(rock, d, c, 48.5, NORTH_ROOF);
    if (balcony) for (const h of [40.1, 40.45, 40.8]) metal.beam(at(inward(a, 0.2), h), at(inward(b, 0.2), h), 0.06, 0.06, STEEL);
  }
  // Retours vers les ailes, et fentes vitrées qui les séparent de la courbe.
  const [left, right] = [on(WEST + 0.1), on(EAST - 0.4)];
  facade(parts, left, [88, left[1]], FOOT, WING);
  courses(rock, left, [81, WEST], WING, NORTH_ROOF);
  facade(parts, [92, right[1]], right, FOOT, WING);
  courses(rock, [92, EAST], right, WING - 0.4, NORTH_ROOF);
  glazed(2, 27)(parts, [88.2, WEST], [88.2, 20.6], FOOT, WING - 0.5);
  glazed(2, 22)(parts, [97.4, right[1]], [100.6, -19.8], 25, WING - 0.4);
  wall(metal, [97.4, right[1]], [100.6, -19.8], FOOT, 25, DARK);
  return on;
}

/** Parvis de l'esplanade : emmarchements et proues de granit. */
function forecourt(parts) {
  const { rock, metal } = parts;
  // Chaque volée : de [u, altitude] à [u, altitude].
  for (const [u0, u1, from, to] of [[-78, -75.6, 40.2, 41.35], [-74.6, -71.4, 41.35, 42.5], [-70.6, -68.6, 42.5, 43.7]]) {
    const width = [Math.max(-16.4, -7.5 - (-u0 - 67.6) * 0.92), Math.min(18.2, 9.8 + (-u0 - 67.6) * 0.88)];
    steps(rock, [u0, u1], width, from, to, 8);
    for (const v of [-4, 1, 6]) {
      metal.beam(at([u0, v], from + 0.95), at([u1, v], to + 0.95), 0.07, 0.07, STEEL);
      for (const [u, h] of [[u0, from], [u1, to]]) metal.beam(at([u, v], h), at([u, v], h + 0.95), 0.07, 0.07, STEEL);
    }
  }
  slab(rock, [-75.6, -74.6], [-14.4, 16.4], 41.35, PAVING);
  slab(rock, [-71.4, -70.6], [-10.4, 13], 42.5, PAVING);
  slab(rock, [-68.6, -55], [-9.4, 11], 43.7, PAVING);
  for (const lane of [[11, WEST], [EAST, -9.4]]) {
    const h = 43.7 + 1.3;
    slab(rock, [-65.4, -60], lane, h, PAVING);
    const v = lane[0] === 11 ? 11 : -9.4;
    wall(rock, [-65.4, v], [-59.5, v], 43, h, GRANITE);
  }
  const prow = (corners) => {
    const middle = mix(mix(corners[0], corners[2], 0.5), mix(corners[1], corners[3], 0.5), 0.5);
    corners.forEach((p, i) => {
      const q = corners[(i + 1) % corners.length];
      const [p2, q2] = [mix(p, middle, 0.12), mix(q, middle, 0.12)];
      courses(rock, p, q, 38.5, SOUTH_ROOF);
      flat(rock, p, q, q2, p2, SOUTH_ROOF, COPING);
      wall(rock, p2, q2, SOUTH_ROOF - DECK, SOUTH_ROOF, GRANITE);
    });
    flat(rock, ...corners, SOUTH_ROOF - DECK, GRAVEL);
  };
  prow([[-77.5, WEST + 0.1], [-67.8, 9.8], [-65.4, 9.8], [-65.4, WEST + 0.1]]);
  prow([[-77.5, EAST], [-65.4, EAST], [-65.4, -7.5], [-67.8, -7.5]]);
}

/** Grande verrière de la station de tram : on circule dessous, les appuis évitent les voies. */
function canopy({ rock, glass, metal, veil }) {
  const { u: [u0, u1], v: [v0, v1], top } = CANOPY;
  const [across, along] = [8, 30];
  const step = (u1 - u0) / along;
  for (let i = 0; i < along; i += 1) {
    slab(veil, [u0 + i * step, u0 + (i + 1) * step], [v0, v1], top, i % 5 ? '#a9cfcf' : '#c3dedd');
  }
  for (let i = 0; i <= along; i += 1) {
    const u = u0 + i * step;
    metal.beam([u, top + 0.02, -v0], [u, top + 0.02, -v1], 0.1, 0.12, SILVER);
    if (i % 3) continue;
    // Ferme : membrure basse cintrée et montants.
    for (let k = 0; k < across; k += 1) {
      const [p, q] = [k, k + 1].map((n) => [v0 + ((v1 - v0) * n) / across, top - 0.25 - 1.3 * Math.sin((Math.PI * n) / across)]);
      metal.beam([u, p[1], -p[0]], [u, q[1], -q[0]], 0.16, 0.16, SILVER);
      metal.beam([u, q[1], -q[0]], [u, top, -(k % 2 ? p : q)[0]], 0.08, 0.08, SILVER);
    }
  }
  for (let k = 0; k <= across; k += 1) {
    const v = v0 + ((v1 - v0) * k) / across;
    metal.beam([u0, top, -v], [u1, top, -v], k % across ? 0.1 : 0.3, k % across ? 0.12 : 0.35, SILVER);
  }
  for (const [u, v] of [[72, 39], [72, 51], [88, 39], [88, 51], [104, 39], [125, 50.6]]) {
    box(rock, [u - 0.9, u + 0.9], [v - 0.6, v + 0.6], 19.5, 26.5, '#dccfae');
    for (const s of [-0.6, 0.6]) metal.beam(at([u + s, v], 26.5), at([u + s, v], top - 0.2), 0.16, 0.16, SILVER);
  }
  // Ascenseur vers la promenade haute.
  const lift = [[73.8, 44], [76.2, 44], [76.2, 46.4], [73.8, 46.4]];
  lift.forEach((p, i) => glazed(1.2, 6)({ glass, metal }, p, lift[(i + 1) % 4], 20, top - 0.1));
}

/** Lettres découpées, posées devant un mur ; `place` donne le point du mur à un écart donné du milieu. */
function sign(text, width, height, middle, place) {
  const mesh = panel([text], width, height, { ground: 'rgba(0, 0, 0, 0)', ink: LETTERS });
  mesh.geometry = new THREE.PlaneGeometry(width, height, 12, 1);
  const position = mesh.geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    const [u, v] = place(position.getX(i));
    position.setXYZ(i, u, middle + position.getY(i), -v);
  }
  mesh.geometry.computeVertexNormals();
  const { material } = mesh;
  Object.assign(material, { transparent: true, alphaTest: 0.35, emissive: new THREE.Color('#fff'), emissiveMap: material.map });
  mesh.onBeforeRender = () => { material.emissiveIntensity = 0.8 * night.value; }; // enseignes éclairées
  return mesh;
}

export function build() {
  const parts = {
    rock: new Facets({ stone: true, glow: 0.12 }),
    metal: new Facets({ glow: 0.05 }),
    glass: new Facets({ glow: 0.8 }),
    veil: new Facets({ glow: 0.35 }), // verre qu'on voit au travers
  };
  westWing(parts);
  eastWing(parts);
  centre(parts);
  const on = drum(parts);
  forecourt(parts);
  canopy(parts);

  const north = (shift) => (x) => on(shift + x, -0.15);
  const east = (x) => [98 + x, -28.45];
  const entrance = (x) => mix([-77.5, WEST + 0.1], [-67.8, 9.8], 0.5 + x / 13).map((c, i) => c + [-0.1, -0.11][i]);
  const veil = parts.veil.mesh();
  veil.castShadow = false;
  Object.assign(veil.material, { transparent: true, opacity: 0.5, depthWrite: false });
  const group = new THREE.Group();
  group.add(
    parts.rock.mesh(), parts.metal.mesh(), parts.glass.mesh(), veil,
    sign('Montpellier Méditerranée Métropole', 25, 2.1, 47.5, north(0.5)),
    sign('LE CORUM', 16, 3.6, 37.4, north(0.3)),
    sign('PALAIS DES CONGRÈS - OPÉRA BERLIOZ', 16, 1.3, 33.9, north(0.3)),
    sign('LE CORUM', 13, 3, 37.7, east),
    sign('PALAIS DES CONGRÈS - OPÉRA BERLIOZ', 13, 1, 35.3, east),
    sign('LE CORUM', 10, 2.3, 47.1, entrance),
    sign('PALAIS DES CONGRÈS - OPÉRA BERLIOZ', 10, 0.8, 45.4, entrance),
  );
  return group;
}
