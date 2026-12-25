// Antigone est (Ricardo Bofill) : hémicycle de l'esplanade de l'Europe et Hôtel de Région, face à face sur le Lez.
// Plan et hauteurs mesurés sur le LiDAR HD de l'IGN, façades relevées sur photos.
// Repère : origine au centre du demi-cercle, u vers la Région, v vers le nord, h altitude ; tout en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets, panel } from './monuments.js';
import { breathe } from './air.js';

const CREAM = '#efe1c5';
const LIGHT = '#f6ebd4'; // corniches, colonnes et menuiseries
const SHADE = '#ddcdab';
const ROOF = '#b3a48c';
const DARK = '#56636e';
const GLASS = ['#8593a0', '#94a3af', '#a3b0ba', '#76848f'];
const CURTAIN = ['#b9bdbd', '#c6c4bc', '#aab2b8'];
const MIRROR = [new THREE.Color('#6d7f8e'), new THREE.Color('#a4c3e0')]; // reflets : rue en bas, ciel en haut
const WARM = '#d2cdc0'; // rideaux ; éclairés la nuit

const at = (u, v, h) => [u, h, -v];
const between = (x, a, b) => x > a + 1e-6 && x < b - 1e-6;
/** Tirage fixe entre 0 et 1 : la maquette est la même à chaque ouverture. */
const chance = (...seed) => {
  const x = Math.sin(seed.reduce((sum, s, i) => sum + s * (12.9898 + 65.35 * i), 1.7)) * 43758.5453;
  return x - Math.floor(x);
};
const pick = (list, x) => list[Math.floor(x * list.length)];

/** Quadrilatère tourné vers le point `toward` : les ombres se décalent selon ce sens. */
function plate(shape, points, toward, color) {
  const [a, b, c, d] = points;
  const [x, y, z] = [0, 1, 2].map((i) => c[i] - a[i]);
  const [p, q, r] = [0, 1, 2].map((i) => d[i] - b[i]);
  const normal = [y * r - z * q, z * p - x * r, x * q - y * p];
  const facing = normal.reduce((sum, n, i) => sum + n * (toward[i] - (a[i] + c[i]) / 2), 0);
  shape.quad(...(facing < 0 ? [d, c, b, a] : points), color);
}

// ---------- Façades : `face(a, h, d)` donne le point à l'abscisse a, à l'altitude h, en saillie de d ----------

/** Rectangle parallèle à la façade. */
const rect = (shape, face, [a0, a1, h0, h1], d, color) =>
  plate(shape, [face(a0, h0, d), face(a1, h0, d), face(a1, h1, d), face(a0, h1, d)], face((a0 + a1) / 2, (h0 + h1) / 2, d + 1), color);

/** Mur percé de trous [a0, a1, h0, h1] ; `cuts` : abscisses où un mur courbe change de pan. */
function pierced(shape, face, [a0, a1, h0, h1], holes, color, cuts = []) {
  const levels = [...new Set([h0, h1, ...holes.flatMap(([, , b, t]) => [b, t])])].filter((h) => h >= h0 && h <= h1).sort((x, y) => x - y);
  for (let i = 0; i + 1 < levels.length; i += 1) {
    const [low, high] = [levels[i], levels[i + 1]];
    const open = holes.filter(([, , b, t]) => b < high - 1e-6 && t > low + 1e-6).sort((x, y) => x[0] - y[0]);
    let start = a0;
    for (const [from, to] of [...open, [a1, a1]]) {
      const stops = [start, ...cuts.filter((c) => between(c, start, from)), from];
      for (let k = 0; k + 1 < stops.length; k += 1) {
        if (stops[k + 1] - stops[k] < 1e-6) continue;
        rect(shape, face, [stops[k], stops[k + 1], low, high], 0, color);
      }
      start = Math.max(start, to);
    }
  }
}

/** Bandeau en saillie de `d` sur `back`. */
function ledge(shape, face, [a0, a1, h0, h1], d, color = LIGHT, back = 0) {
  const [a, h, m] = [(a0 + a1) / 2, (h0 + h1) / 2, (d + back) / 2];
  rect(shape, face, [a0, a1, h0, h1], d, color);
  for (const [level, way] of [[h1, 1], [h0, -1]]) plate(shape, [face(a0, level, back), face(a1, level, back), face(a1, level, d), face(a0, level, d)], face(a, level + way, m), color);
  for (const [end, other] of [[a0, a1], [a1, a0]]) plate(shape, [face(end, h0, back), face(end, h0, d), face(end, h1, d), face(end, h1, back)], face(2 * end - other, h, m), color);
}

/** Tableau d'une baie : les quatre joues entre le mur et le fond. */
function jambs(shape, face, [a0, a1, h0, h1], deep, color = CREAM) {
  const middle = face((a0 + a1) / 2, (h0 + h1) / 2, -deep / 2);
  for (const [p, q] of [[[a0, h0], [a0, h1]], [[a1, h0], [a1, h1]], [[a0, h0], [a1, h0]], [[a0, h1], [a1, h1]]]) {
    plate(shape, [face(...p, 0), face(...q, 0), face(...q, -deep), face(...p, -deep)], middle, color);
  }
}

/** Flancs d'un panneau en avant-corps, de `back` jusqu'au nu de `face`. */
function flanks(shape, face, [a0, a1, h0, h1], back) {
  const [a, h] = [(a0 + a1) / 2, (h0 + h1) / 2];
  for (const [p, q, out] of [[[a0, h0], [a0, h1], [2 * a0 - a, h]], [[a1, h0], [a1, h1], [2 * a1 - a, h]], [[a0, h0], [a1, h0], [a, 2 * h0 - h]], [[a0, h1], [a1, h1], [a, 2 * h1 - h]]]) {
    plate(shape, [face(...p, 0), face(...q, 0), face(...q, back), face(...p, back)], face(...out, 0), CREAM);
  }
}

/** Petits bois : montants aux abscisses `posts`, traverses aux altitudes `rails`. */
function bars(shape, face, [a0, a1, h0, h1], posts, rails, thin, d, color = LIGHT) {
  const [w, t] = thin; // demi-largeurs, dans l'unité de a puis en mètres
  for (const a of posts) rect(shape, face, [a - w, a + w, h0, h1], d, color);
  for (const h of rails) rect(shape, face, [a0, a1, h - t, h + t], d, color);
}

const spread = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);

/** Fenêtre en retrait, divisée en `cols` × `rows`. */
function window_({ shape, lit }, face, hole, { deep = 0.25, cols = 2, rows = 2, unit = 1, tone, seed = 0 } = {}) {
  const [a0, a1, h0, h1] = hole;
  const draw = chance(a0, h0, seed);
  jambs(shape, face, hole, deep);
  const [target, color] = tone ? [shape, tone] : draw < 0.14 ? [lit, WARM] : [shape, pick(draw < 0.4 ? CURTAIN : GLASS, chance(h0, a0, seed))];
  rect(target, face, hole, -deep, color);
  bars(shape, face, hole, spread(a0, a1, cols), spread(h0, h1, rows), [0.05 / unit, 0.05], -deep + 0.06);
}

// ---------- Hémicycle ----------

const BAYS = 36; // travées de chaque côté du passage
const PITCH = 5.4; // m, côté esplanade
const GAP = 4.9; // demi-passage, au nu du mur
const TIP = 16.5; // les deux bouts s'arrêtent à la même abscisse
const EDGE = 1.05; // de l'axe des colonnes extrêmes au nu du pignon
const COURT = 118; // rayons : mur de l'esplanade, attique, mur de la rue
const ATTIC = 117.1;
const STREET = 129.35;
const LAWN = 18.2; // altitudes
const FOOT = 14;
const PEDESTAL = 21.7;
const ARCHITRAVE = 33.8;
const TOP = 38.7;
const SILL = 19.1;
const STOREY = 2.94;
// Corniche et moulures de l'attique : [bas, haut, saillie].
const CROWN = [[ARCHITRAVE, 34.15, 0.08], [34.85, 35.1, 0.16], [37.15, 37.45, 0.14], [37.95, 38.2, 0.26], [38.2, TOP, 0.42]];

const span = (r) => [Math.asin((GAP + EDGE) / r), Math.PI / 2 + Math.asin((TIP - EDGE) / r)];
/** Point de l'anneau : `f` compte les travées depuis le passage, `side` vaut 1 au nord et −1 au sud. */
function ring(side, r, f, h) {
  const [from, to] = span(r);
  const angle = from + ((to - from) * f) / BAYS;
  return at(-r * Math.cos(angle), side * r * Math.sin(angle), h);
}
/** Abscisses des pignons sur l'anneau, avancés de `out`. */
function tips(r, out = 0) {
  const [from, to] = span(r);
  const place = (angle) => ((angle - from) / (to - from)) * BAYS;
  return [place(Math.asin((GAP - out) / r)), place(Math.PI / 2 + Math.asin((TIP + out) / r))];
}
const WHOLE = Array.from({ length: BAYS + 1 }, (_, i) => i);

/** Répète un bandeau sur toute la courbe, travée par travée. */
function around(shape, side, r, sign, [h0, h1, d], color = LIGHT) {
  const outer = r + sign * d;
  const [start, end] = tips(outer, d);
  const [start0, end0] = tips(r);
  const stops = [start, ...WHOLE, end];
  const inner = [start0, ...WHOLE, end0];
  for (let i = 0; i + 1 < stops.length; i += 1) {
    const [a, b, c, e] = [stops[i], stops[i + 1], inner[i], inner[i + 1]];
    plate(shape, [ring(side, outer, a, h0), ring(side, outer, b, h0), ring(side, outer, b, h1), ring(side, outer, a, h1)], ring(side, outer + sign, a, h0), color);
    for (const [h, way] of [[h0, -1], [h1, 1]]) plate(shape, [ring(side, r, c, h), ring(side, r, e, h), ring(side, outer, b, h), ring(side, outer, a, h)], ring(side, r, c, h + way), color);
  }
}

/** Colonne engagée sur son piédestal. */
function column(shape, side, f) {
  const wide = (r) => (m) => m / (r * ((span(r)[1] - span(r)[0]) / BAYS));
  const k = wide(ATTIC)(1);
  const block = (front, half, h0, h1) => ledge(shape, (a, h, d) => ring(side, COURT - d, a, h), [f - half * k, f + half * k, h0, h1], COURT - front, CREAM);
  block(116.65, 1.1, 16.6, 19);
  block(116.75, 1.02, 19, 21.2);
  block(116.6, 1.14, 21.2, PEDESTAL);
  block(116.85, 0.98, 33.4, ARCHITRAVE);
  const centre = 117.75;
  const rings = [[PEDESTAL, 0.98], [21.95, 0.98], [22.05, 0.82], [27, 0.8], [32.85, 0.7], [33.05, 0.76], [33.4, 0.95]];
  const facets = 8;
  const spot = (i, [h, radius]) => {
    const angle = ((i / facets - 0.5) * 200 * Math.PI) / 180;
    return ring(side, centre - radius * Math.cos(angle), f + radius * Math.sin(angle) * k, h);
  };
  for (let j = 0; j + 1 < rings.length; j += 1) {
    for (let i = 0; i < facets; i += 1) plate(shape, [spot(i, rings[j]), spot(i + 1, rings[j]), spot(i + 1, rings[j + 1]), spot(i, rings[j + 1])], spot(i + 0.5, [(rings[j][0] + rings[j + 1][0]) / 2, 4]), LIGHT);
  }
}

const WIN = [0.21, 0.79]; // vitrage d'une travée
const isDoor = (bay) => bay % 3 === 1;

/** Travée côté esplanade : verrière sur cinq étages, porte de hall toutes les trois travées. */
function courtBay({ shape, lit }, side, bay) {
  const face = (a, h, d) => ring(side, COURT - d, bay + a, h);
  const door = isDoor(bay);
  const [w0, w1] = WIN;
  const deep = 0.28;
  const low = door ? 24.15 : SILL;
  const glazing = [w0, w1, low, ARCHITRAVE];
  const entry = [0.27, 0.73, LAWN, 23.4];
  pierced(shape, face, [0, 1, 16.6, ARCHITRAVE], door ? [glazing, entry] : [glazing], CREAM);
  jambs(shape, face, glazing, deep);
  const rails = [];
  for (let storey = 0; storey < 5; storey += 1) {
    const base = SILL + storey * STOREY;
    for (const [part, [from, to]] of [[0, 1.62], [1.62, STOREY]].entries()) {
      const [b, t] = [Math.max(low, base + from), base + to];
      if (t <= b) continue;
      rails.push(b, ...(part ? [(base + from + t) / 2] : []));
      const draw = chance(bay, storey, side, part);
      const [target, color] = !part && draw < 0.12 ? [lit, WARM] : [shape, pick(part ? GLASS : draw < 0.5 ? CURTAIN : GLASS, chance(storey, bay, side))];
      rect(target, face, [w0, w1, b, t], -deep, color);
    }
  }
  const thin = [0.055 / PITCH, 0.055];
  bars(shape, face, glazing, spread(w0 + 0.012, w1 - 0.012, 4), rails.filter((h) => h >= low), thin, -deep + 0.08);
  if (door) {
    jambs(shape, face, entry, deep);
    rect(shape, face, entry, -deep, DARK);
    bars(shape, face, entry, spread(entry[0] + 0.01, entry[1] - 0.01, 4), [LAWN + 0.1, 19.2, 20.45, 21.05, 21.7, 23.3], [0.07 / PITCH, 0.06], -deep + 0.08);
    ledge(shape, face, [0.235, 0.765, 23.4, 23.65], 0.14);
  }
}

/** Attique au-dessus des colonnes, et toit. */
function crown(sets, side) {
  const { shape } = sets;
  const front = (a, h, d) => ring(side, ATTIC - d, a, h);
  const back = (a, h, d) => ring(side, STREET + d, a, h);
  const holes = [];
  const small = [];
  for (let bay = 0; bay < BAYS; bay += 1) {
    holes.push([bay + WIN[0], bay + WIN[1], 35.55, 36.95]);
    small.push([bay + 0.33, bay + 0.67, 35.4, 36.95]);
  }
  pierced(shape, front, [...tips(ATTIC), ARCHITRAVE, TOP], holes, CREAM, WHOLE);
  for (const hole of holes) window_(sets, front, hole, { cols: 4, rows: 1, unit: PITCH, seed: side });
  for (const hole of small) window_(sets, back, hole, { cols: 2, rows: 1, unit: 6, seed: side });
  for (const band of CROWN) {
    around(shape, side, ATTIC, -1, band);
    if (band[0] > 34.2) around(shape, side, STREET, 1, band);
  }
  const strip = (r0, h0, r1, h1, color, toward) => {
    const [a, b] = [[tips(r0)[0], ...WHOLE, tips(r0)[1]], [tips(r1)[0], ...WHOLE, tips(r1)[1]]];
    for (let i = 0; i + 1 < a.length; i += 1) plate(shape, [ring(side, r0, a[i], h0), ring(side, r0, a[i + 1], h0), ring(side, r1, b[i + 1], h1), ring(side, r1, b[i], h1)], ring(side, ...toward(a[i])), color);
  };
  strip(ATTIC, ARCHITRAVE, COURT + 0.3, ARCHITRAVE, SHADE, (f) => [ATTIC, f, 0]); // plafond entre les colonnes
  strip(ATTIC, TOP, 117.55, TOP, LIGHT, (f) => [123, f, 99]);
  strip(117.55, TOP, 117.55, 37.5, SHADE, (f) => [123, f, 38]);
  strip(117.55, 37.5, 128.9, 37.5, ROOF, (f) => [123, f, 99]);
  strip(128.9, 37.5, 128.9, TOP, SHADE, (f) => [123, f, 38]);
  strip(128.9, TOP, STREET, TOP, LIGHT, (f) => [123, f, 99]);
  // Édicules des escaliers, par paires, à l'aplomb des halls.
  for (let hall = 0; hall < BAYS / 3; hall += 1) {
    const from = hall * 3 + (hall % 2 ? 1.05 : 1.3);
    ledge(shape, (a, h, d) => ring(side, 129 - d, a, h), [from, from + 1, 37.5, 39.2], 3.1, SHADE);
  }
}

/** Façade sur la rue : soubassement, pilastres, fenêtres ; loggias à l'aplomb des escaliers. */
function streetSide(sets, side) {
  const { shape } = sets;
  const face = (a, h, d) => ring(side, STREET + d, a, h);
  const holes = [];
  for (let bay = 0; bay < BAYS; bay += 1) {
    holes.push([bay + 0.33, bay + 0.67, 35.4, 36.95]);
    if (isDoor(bay)) {
      const slot = [bay + 0.3, bay + 0.7, 22.3, ARCHITRAVE];
      holes.push(slot);
      jambs(shape, face, slot, 1.3, SHADE);
      rect(shape, face, slot, -1.3, DARK);
      for (let storey = 0; storey < 4; storey += 1) ledge(shape, face, [slot[0], slot[1], 22.3 + storey * STOREY, 23.35 + storey * STOREY], -0.1, CREAM, -1.3);
    } else {
      const base = [[19.9, 21.4], [22.4, 24.9], [25.5, 27.9], [28.4, 30.9], [31.4, 33.5]];
      for (const [low, high] of base) {
        const hole = [bay + 0.34, bay + 0.66, low, high];
        holes.push(hole);
        window_(sets, face, hole, { cols: 2, rows: high - low > 2 ? 3 : 2, unit: 6, seed: side });
      }
    }
  }
  pierced(shape, face, [...tips(STREET), FOOT, TOP], holes, CREAM, WHOLE);
  around(shape, side, STREET, 1, [FOOT, 19, 0.3], CREAM);
  around(shape, side, STREET, 1, [19, 19.25, 0.42]);
  around(shape, side, STREET, 1, [21.5, 21.8, 0.18]);
  for (const f of WHOLE) {
    ledge(shape, face, [f - 0.13, f + 0.13, 19.25, 21.8], 0.34, CREAM);
    ledge(shape, face, [f - 0.1, f + 0.1, 21.8, ARCHITRAVE], 0.22, CREAM);
  }
}

/** Pignon : `face` part de l'angle de l'esplanade et va vers la rue, sur `long` mètres. */
function gable(sets, face, long) {
  const { shape } = sets;
  const holes = [[2.2, 3.1, 22.6, 33.2], [2.2, 3.1, 19.9, 21.2], [4.9, 6.7, 22.6, 33.2], [4.9, 6.7, 19.7, 21.2]];
  const attic = [[4.9, 6.7, 35.5, 36.95]];
  pierced(shape, face, [0, long, FOOT, ARCHITRAVE], holes, CREAM);
  pierced(shape, face, [-0.9, long, ARCHITRAVE, TOP], attic, CREAM);
  for (const hole of [...holes, ...attic]) {
    const tall = hole[3] - hole[2] > 5;
    window_(sets, face, hole, { cols: hole[1] - hole[0] > 1 ? 2 : 1, rows: tall ? 12 : 2 });
  }
  for (const [low, high, d] of CROWN) ledge(shape, face, [-0.9 - d, long + d, low, high], d);
  ledge(shape, face, [0, long, FOOT, 18.9], 0.22, CREAM);
  ledge(shape, face, [0, long, 18.9, 19.2], 0.32);
  for (const [from, to] of [[0, 1.6], [3.5, 4.5], [7.3, long - 0.1]]) { // pilastres et leurs piédestaux
    ledge(shape, face, [from, to, 19.2, 21.3], 0.28, CREAM);
    ledge(shape, face, [from, to, 21.3, PEDESTAL], 0.36);
    ledge(shape, face, [from, to, PEDESTAL, ARCHITRAVE], 0.16, CREAM);
  }
}

/** Marches, mur d'échiffre et lampadaires de pierre à l'entrée du passage. */
function threshold(shape, side) {
  const steps = 14;
  for (let i = 0; i < steps; i += 1) {
    const [v0, v1] = [5 + (i * 6) / steps, 5 + ((i + 1) * 6) / steps];
    const [h0, h1] = [15.8 + (i * 2.4) / steps, 15.8 + ((i + 1) * 2.4) / steps];
    plate(shape, [at(-112.4, side * v0, h0), at(-109.4, side * v0, h0), at(-109.4, side * v0, h1), at(-112.4, side * v0, h1)], at(-111, 0, h0), SHADE);
    plate(shape, [at(-112.4, side * v0, h1), at(-109.4, side * v0, h1), at(-109.4, side * v1, h1), at(-112.4, side * v1, h1)], at(-111, side * v0, 99), CREAM);
  }
  for (const [u, rise] of [[-112.7, 1], [-109.2, 0.35]]) shape.beam(at(u, side * 4.9, 15.4 + rise / 2), at(u, side * 11.2, 17.8 + rise / 2), 0.35, rise + 1, CREAM);
  for (const [u0, u1, v0, v1] of [[-117, -112.5, GAP, GAP], [-112.5, -112.5, GAP, 11.2]]) { // terrasse au pied des colonnes
    plate(shape, [at(u0, side * v0, 15), at(u1, side * v1, 15), at(u1, side * v1, LAWN + 0.1), at(u0, side * v0, LAWN + 0.1)], at(-90, 0, 17), CREAM);
  }
  for (const u of [-113.6, -108.6]) {
    const v = side * (GAP + 0.15);
    shape.beam(at(u, v, 15), at(u, v, 17.3), 1.15, 1.15, CREAM);
    shape.beam(at(u, v, 17.3), at(u, v, 17.5), 1.3, 1.3, LIGHT);
    for (const [du, dv] of [[-0.25, -0.25], [0.25, -0.25], [0.25, 0.25], [-0.25, 0.25]]) shape.beam(at(u + du, v + dv, 17.5), at(u + du, v + dv, 21.2), 0.36, 0.36, LIGHT);
    shape.beam(at(u, v, 21.2), at(u, v, 21.9), 1.25, 1.25, SHADE);
  }
}

function crescent(sets) {
  for (const side of [1, -1]) {
    for (let bay = 0; bay < BAYS; bay += 1) courtBay(sets, side, bay);
    for (const f of WHOLE) column(sets.shape, side, f);
    const [start, end] = tips(COURT);
    for (const [a, b] of [[start, 0], [BAYS, end]]) pierced(sets.shape, (f, h, d) => ring(side, COURT - d, f, h), [a, b, FOOT, ARCHITRAVE], [], CREAM);
    crown(sets, side);
    streetSide(sets, side);
    const [near, far] = [COURT, STREET].map((r) => Math.sqrt(r * r - GAP * GAP));
    gable(sets, (a, h, d) => at(-near - a, side * (GAP - d), h), far - near);
    const [low, high] = [COURT, STREET].map((r) => Math.sqrt(r * r - TIP * TIP));
    gable(sets, (a, h, d) => at(TIP + d, side * (low + a), h), high - low);
    threshold(sets.shape, side);
  }
}

// ---------- Hôtel de Région ----------

const REGION = [146.9, 0.1]; // centre, au droit de l'axe d'Antigone
const PLAZA = 14.3;
const BED = 7; // sous l'eau du Lez
const ROOF_TOP = 55.7;
const WEST = -11; // nus des murs
const EAST = 12.4;
const HALF = 19.6;
const BLOCK = { front: 15.5, half: 11.3, top: 59 };
const HALL = { half: 5.6, top: 38.35, neck: 4, narrow: 3.42, low: 37.4 }; // grand passage, puis goulot côté parvis
const HEAD = 47.5; // haut du mur-rideau

const region = (u, v, h) => at(REGION[0] + u, REGION[1] + v, h);
const reflect = (h, x) => `#${MIRROR[0].clone().lerp(MIRROR[1], Math.min(1, Math.max(0, (h - 18) / 34 + (x - 0.5) * 0.45))).getHexString()}`;

/** Mur-rideau en verre miroir : deux rangs de vitres par étage. */
function curtain({ shape, lit }, face, [a0, a1, h0, h1], cols, { floors = 10, seed = 0 } = {}) {
  const posts = spread(a0, a1, cols);
  const tall = (h1 - h0) / floors;
  const rails = [];
  for (let floor = 0; floor < floors; floor += 1) {
    const base = h0 + floor * tall;
    for (const [low, high] of [[base, base + tall * 0.6], [base + tall * 0.6, base + tall]]) {
      rails.push(low);
      for (let i = 0; i < cols; i += 1) {
        const x = chance(i, low, seed);
        const glows = high - low > tall / 2 && x > 0.93;
        rect(glows ? lit : shape, face, [posts[i], posts[i + 1], low, high], 0, glows ? '#c9cfcd' : reflect(low, x));
      }
    }
  }
  bars(shape, face, [a0, a1, h0, h1], posts, [...rails, h1], [0.045, 0.045], 0.05);
}

/** Baie vitrée encadrée d'une moulure. */
function bay(sets, face, hole, cols, rows, frame = 0.35) {
  const [a0, a1, h0, h1] = hole;
  const tone = reflect((h0 + h1) / 2 + 6, chance(a0, h1));
  window_(sets, face, hole, { deep: 0.4, cols, rows, tone });
  if (!frame) return;
  ledge(sets.shape, face, [a0 - frame, a1 + frame, h1, h1 + frame], 0.16);
  for (const [from, to] of [[a0 - frame, a0], [a1, a1 + frame]]) ledge(sets.shape, face, [from, to, h0, h1], 0.16);
}

const TIERS = { attic: [51.4, 53.1], upper: [45.2, 50], small: [41.8, 43.4], middle: [35.4, 40.4], tall: [19.2, 34], ground: [PLAZA, 17.7] };
/** Façades latérales et ailes du parvis : même composition, `mains` donne les grandes baies. */
function ordered(sets, face, [a0, a1], mains, smalls, doors) {
  const { shape } = sets;
  const holes = [];
  const add = ([from, to], tier, cols, rows, frame) => {
    const hole = [from, to, ...TIERS[tier]];
    holes.push(hole);
    bay(sets, face, hole, cols, rows, frame);
  };
  for (const s of smalls) for (const tier of ['attic', 'small']) add([s - 0.5, s + 0.5], tier, 1, 2, 0);
  for (const m of mains) {
    const cols = Math.max(1, Math.round((m[1] - m[0]) / 1.05));
    const frame = cols > 2 ? 0.35 : 0;
    add(m, 'upper', cols, 5, frame);
    add(m, 'middle', cols, 5, frame);
    add(m, 'tall', cols, 14, 0);
  }
  for (const d of doors) add([d - 0.95, d + 0.95], 'ground', 2, 3, 0);
  pierced(shape, face, [a0, a1, BED, ROOF_TOP], holes, CREAM);
  for (const [low, high, d] of [[17.9, 18.4, 0.3], [18.4, 18.9, 0.5], [43.7, 44.4, 0.22], [44.4, 45, 0.42], [34.6, 34.9, 0.15]]) ledge(shape, face, [a0, a1, low, high], d);
  for (const d of doors) for (const s of [-1.35, 1.35]) ledge(shape, face, [d + s - 0.3, d + s + 0.3, PLAZA, 17.9], 0.3);
}

const CORNICE = [[53.5, 54, 0.12], [54, 54.8, 0.24], [54.8, ROOF_TOP, 0.42]];
const cornice = (shape, face, [a0, a1]) => CORNICE.forEach(([low, high, d]) => ledge(shape, face, [a0 - d, a1 + d, low, high], d));

/** Façade sur le Lez : deux murs-rideaux, le portique et la grande fenêtre. */
function riverFront(sets) {
  const { shape } = sets;
  const face = (v, h, d) => region(WEST - d, v, h);
  for (const side of [1, -1]) {
    const mirrored = (a, h, d) => face(side * a, h, d);
    curtain(sets, mirrored, [7, 16.2, 14.5, 42.5], 7, { floors: 9, seed: side });
    curtain(sets, mirrored, [5, 16.2, 42.5, HEAD], 8, { floors: 2, seed: side });
    ledge(shape, mirrored, [16.2, 17, 14.5, HEAD], 0.12);
    ledge(shape, mirrored, [5.2, 16.6, HEAD, 48.6], 0.35);
  }
  const attic = [];
  for (let i = -5; i <= 5; i += 1) {
    const [a, half] = [i * 3.16, Math.abs(i) === 5 ? 0.45 : 0.95];
    const hole = [a - half, a + half, Math.abs(i) < 2 ? 51.5 : 48.8, 53.2];
    attic.push(hole);
    bay(sets, face, hole, half > 0.5 ? 2 : 1, hole[2] > 50 ? 2 : 3, 0);
    ledge(shape, face, [a + 1.2, a + 1.96, hole[2], 53.3], 0.15);
  }
  pierced(shape, face, [-17, 17, HEAD, ROOF_TOP], attic, CREAM);
  cornice(shape, face, [-16.4, 16.4]);
  pierced(shape, face, [-HALF, HALF, BED, 14.5], [], CREAM);
  ledge(shape, face, [-17, 17, 14, 14.5], 0.3);

  // Fenêtre carrée au-dessus du portique.
  const eye = [-3.6, 3.6, 43.3, 49.9];
  const high = (v, h, d) => face(v, h, d + 0.55);
  pierced(shape, high, [-5.2, 5.2, 42.4, 51.1], [eye], CREAM);
  bay(sets, high, eye, 3, 3, 0.7);
  flanks(shape, high, [-5.2, 5.2, 42.4, 51.1], -0.55);
  ledge(shape, high, [-5.35, 5.35, 50.9, 51.3], 0.2);

  // Portique, du Lez à 42 m : le trou est traversant.
  const front = (v, h, d) => face(v, h, d + 1.3);
  const gate = [-HALL.half, HALL.half, PLAZA, HALL.top];
  const eyes = [[-5.4, -4.5, 39.8, 41.3], [-2.05, 2.05, 39.8, 41.3], [4.5, 5.4, 39.8, 41.3]];
  pierced(shape, front, [-7.5, 7.5, BED, 42.5], [gate, ...eyes], CREAM);
  for (const [i, hole] of eyes.entries()) bay(sets, front, hole, i === 1 ? 4 : 1, 1, 0);
  jambs(shape, front, gate, 1.3);
  flanks(shape, front, [-7.5, 7.5, BED, 42.5], -1.3);
  ledge(shape, front, [-7.75, 7.75, 41.6, 42.5], 0.3);
  for (const [wide, d] of [[0.9, 0.12], [0.45, 0.24]]) { // moulures du cadre
    for (const side of [-1, 1]) ledge(shape, front, [side * HALL.half, side * (HALL.half + wide), PLAZA, HALL.top + wide], d);
    ledge(shape, front, [-HALL.half - wide, HALL.half + wide, HALL.top, HALL.top + wide], d);
  }
  for (const side of [-1, 1]) ledge(shape, front, [side * 3, side * 5.4, PLAZA, 15.3], 0, LIGHT, -0.4); // garde-corps
}

/** Tour d'angle : tambour de verre entre un socle et un cube de pierre. */
function turret(sets, side) {
  const { shape } = sets;
  const [cu, cv] = [-10.7, side * 19.2];
  const drum = (radius, low, high, tint) => {
    const facets = 12;
    const spot = (i, h) => region(cu - radius * Math.cos((i / facets) * 2 * Math.PI), cv + radius * Math.sin((i / facets) * 2 * Math.PI), h);
    for (let i = 0; i < facets; i += 1) {
      const [a, b, middle] = [spot(i, low), spot(i + 1, low), region(cu, cv, low)];
      plate(shape, [a, b, spot(i + 1, high), spot(i, high)], a.map((x, k) => x + b[k] - middle[k]), tint(i));
      if (tint(i) !== LIGHT) shape.beam(spot(i, low), spot(i, high), 0.09, 0.09, LIGHT);
      else if (high - low > 0.2) for (const [h, way] of [[low, -1], [high, 1]]) plate(shape, [spot(i, h), spot(i + 1, h), spot(i + 6, h), spot(i + 7, h)], region(cu, cv, h + way), LIGHT);
    }
  };
  const solid = () => LIGHT;
  const floors = 10;
  const tall = (44.7 - 14.7) / floors;
  for (let floor = 0; floor < floors; floor += 1) {
    const base = 14.7 + floor * tall;
    drum(2.6, base, base + tall * 0.6, (i) => reflect(base + 4, chance(i, floor, side)));
    drum(2.6, base + tall * 0.6, base + tall - 0.08, (i) => reflect(base - 4, chance(i, floor, side) * 0.5));
    drum(2.63, base + tall * 0.6 - 0.05, base + tall * 0.6 + 0.05, solid);
    drum(2.63, base + tall - 0.1, base + tall, solid);
  }
  drum(2.9, 44.7, 45.5, solid);
  drum(2.7, 45.5, 46.1, solid);
  drum(2.45, 46.1, 47.6, (i) => reflect(50, chance(i, side)));
  drum(2.95, 47.6, 48.3, solid);
  drum(2.95, 14.2, 14.7, solid);

  // Cube du haut, à deux fenêtres par face, et socle dans l'eau.
  const [u0, u1, v0, v1] = [-13.5, -7.3, 16, 21.8];
  const walls = [
    [(a, h, d) => region(u0 - d, side * a, h), v0, v1],
    [(a, h, d) => region(a, side * (v1 + d), h), u0, u1],
    [(a, h, d) => region(a, side * (v0 - d), h), u0, WEST],
    [(a, h, d) => region(u1 + d, side * a, h), HALF, v1],
  ];
  for (const [face, from, to] of walls) {
    const middle = (from + to) / 2;
    const holes = to - from > 4 ? [-1.1, 1.1].map((s) => [middle + s - 0.45, middle + s + 0.45, 49.5, 53.3]) : [];
    pierced(shape, face, [from, to, 48.3, ROOF_TOP + 0.1], holes, CREAM);
    for (const hole of holes) bay(sets, face, hole, 1, 3, 0);
    ledge(shape, face, [from - 0.3, to + 0.3, 48.3, 49], 0.3);
    for (const [low, high, d] of CORNICE) ledge(shape, face, [from - d, to + d, low, high + 0.1], d);
  }
  const slab = (h, [a, b, c, d], way, color) => plate(shape, [region(a, side * c, h), region(b, side * c, h), region(b, side * d, h), region(a, side * d, h)], region(a, side * c, h + way), color);
  slab(48.3, [u0, u1, v0, v1], -1, SHADE);
  slab(ROOF_TOP, [u0, u1, v0, v1], 1, ROOF);
  shape.beam(region(-10.7, side * 19.2, BED), region(-10.7, side * 19.2, 13.8), 7, 7, CREAM);
  shape.beam(region(-10.7, side * 19.2, 13.8), region(-10.7, side * 19.2, 14.2), 7.3, 7.3, LIGHT);
}

/** Façade du parvis : bloc central en avant, fronton brisé, deux ailes vitrées. */
function plazaFront(sets) {
  const { shape } = sets;
  for (const side of [1, -1]) {
    ordered(sets, (a, h, d) => region(EAST + d, side * a, h), [BLOCK.half, HALF], [[12.4, 17.5]], [12.95, 15, 17.05], [13.6, 17]);
    cornice(shape, (a, h, d) => region(EAST + d, side * a, h), [BLOCK.half, HALF]);
  }
  const face = (v, h, d) => region(BLOCK.front + d, v, h);
  const gate = [-HALL.narrow, HALL.narrow, PLAZA, HALL.low];
  const holes = [[-1.5, 1.5, 51.6, 53.3], [-2.5, 2.5, 45.3, 50.2], [-1.5, 1.5, 39.3, 43.6]];
  pierced(shape, face, [-BLOCK.half, BLOCK.half, BED, ROOF_TOP], [gate, ...holes], CREAM);
  bay(sets, face, holes[0], 4, 2, 0);
  bay(sets, face, holes[1], 5, 5, 0.6);
  bay(sets, face, holes[2], 3, 5, 0.25);
  const full = [-BLOCK.half, BLOCK.half];
  cornice(shape, face, full);
  for (const [low, high, d] of [[50.9, 51.3, 0.14], [43.9, 44.4, 0.25], [44.4, 45.1, 0.5]]) {
    const inner = low > 50 ? 3.4 : 0;
    for (const side of [1, -1]) ledge(shape, face, [side * inner, side * (BLOCK.half + d), low, high], d);
  }
  for (const side of [1, -1]) {
    const own = (a, h, d) => face(side * a, h, d);
    ledge(shape, own, [HALL.narrow, BLOCK.half + 0.5, BED, 18.1], 0.55, CREAM);
    ledge(shape, own, [HALL.narrow, BLOCK.half + 0.6, 18.1, 18.6], 0.7);
    for (const [from, to] of [[5.3, 8.05], [8.5, 11.25]]) { // pilastres colossaux
      ledge(shape, own, [from, to, 18.6, 19.5], 0.52, LIGHT);
      ledge(shape, own, [from + 0.1, to - 0.1, 19.5, 40.8], 0.38, CREAM);
      ledge(shape, own, [from + 0.05, to - 0.05, 38.8, 39], 0.46);
      ledge(shape, own, [from - 0.05, to + 0.05, 40.8, 41.3], 0.6);
      ledge(shape, own, [from - 0.15, to + 0.15, 41.3, 41.9], 0.85);
      ledge(shape, own, [from + 0.2, to - 0.2, 41.9, 43.9], 0.12, CREAM);
      ledge(shape, own, [from + 0.2, to - 0.2, 45.1, 53.5], 0.12, CREAM);
    }
    // Rampants du fronton, interrompus par la fenêtre.
    for (const [drop, thick, d] of [[0, 0.45, 0.75], [0.45, 0.4, 0.5]]) {
      const [p, q] = [[4.95, 40.2 - drop], [1.6, 41.6 - drop]];
      const spots = [[...p], [...q], [q[0], q[1] - thick], [p[0], p[1] - thick]];
      plate(shape, spots.map(([a, h]) => own(a, h, d)), own(3, 40, 9), LIGHT);
      for (const [i, j, way] of [[0, 1, 9], [2, 3, -9]]) plate(shape, [own(...spots[i], 0), own(...spots[j], 0), own(...spots[j], d), own(...spots[i], d)], own(3, 40 + way, d), LIGHT);
    }
    ledge(shape, own, [HALL.narrow, 4.3, 18.6, HALL.low + 1.3], 0.2, CREAM);
  }
  ledge(shape, face, [-4.3, 4.3, HALL.low, 38.7], 0.3);
  ledge(shape, face, [-4.6, 4.6, 38.7, 39.2], 0.5);
  for (const side of [1, -1]) { // retours du bloc central
    const flank = (a, h, d) => region(a, side * (BLOCK.half + d), h);
    pierced(shape, flank, [EAST, BLOCK.front, BED, ROOF_TOP], [], CREAM);
    cornice(shape, flank, [EAST, BLOCK.front]);
    for (const [low, high, d] of [[18.1, 18.6, 0.4], [41.3, 41.9, 0.3], [44.4, 45.1, 0.4]]) ledge(shape, flank, [EAST, BLOCK.front + 0.3, low, high], d);
  }
}

/** Passage : murs percés de hautes verrières, plafond, verrière du parvis portée par des tubes. */
function hall(sets) {
  const { shape } = sets;
  const { half, top, neck, narrow, low } = HALL;
  const start = WEST - 1.3;
  for (const side of [1, -1]) {
    const face = (a, h, d) => region(a, side * (half - d), h);
    const holes = [-7, -0.8].flatMap((a) => [[a - 2, a + 2, 19.5, 35], [a - 1.6, a - 0.3, 15.6, 17.8], [a + 0.3, a + 1.6, 15.6, 17.8]]);
    pierced(shape, face, [start, neck, 13.5, top], holes, CREAM);
    for (const hole of holes) window_(sets, face, hole, { deep: 0.4, cols: hole[1] - hole[0] > 2 ? 4 : 1, rows: hole[3] > 20 ? 14 : 2, tone: DARK });
    ledge(shape, face, [start, neck, 18.2, 18.7], 0.25);
    pierced(shape, (a, h, d) => region(a, side * (narrow - d), h), [neck, BLOCK.front, 13.5, low], [], CREAM);
    pierced(shape, (a, h, d) => region(neck - d, side * a, h), [narrow, half, 13.5, top], [], CREAM);
  }
  pierced(shape, (a, h, d) => region(neck - d, a, h), [-narrow, narrow, low, top], [], CREAM);
  const flat = (u0, u1, wide, h, color) => plate(shape, [region(u0, -wide, h), region(u1, -wide, h), region(u1, wide, h), region(u0, wide, h)], region(0, 0, 25), color);
  flat(start, neck, half, top, SHADE);
  flat(neck, BLOCK.front, narrow, low, SHADE);
  flat(start, BLOCK.front + 0.5, half, PLAZA + 0.06, SHADE);
  for (let h = 16.4; h < low - 3; h += 1.95) shape.beam(region(14, -narrow, h), region(14, narrow, h), 0.16, 0.16, '#8fa3ad');
  for (const v of [-1.15, 1.15]) shape.beam(region(14.2, v, PLAZA), region(14.2, v, low), 0.05, 0.05, '#a9b8bf');
}

function roofs(sets) {
  const { shape } = sets;
  const well = [-9, -2, -3.6, 3.6]; // terrasse en creux
  const top = (u, v, d) => region(u, v, 55.5 + d);
  pierced(shape, top, [WEST, EAST, -HALF, HALF], [well], ROOF);
  jambs(shape, top, well, 3.8);
  rect(shape, top, well, -3.8, ROOF);
  // Étage technique, au-dessus du bloc central.
  const { half, front, top: high } = BLOCK;
  const louvres = [[-3.6, -1.6], [-1.2, 1.2], [1.6, 3.6]].map(([a, b]) => [a, b, 56.3, 58.4]);
  const face = (v, h, d) => region(front - 0.1 + d, v, h);
  pierced(shape, face, [-half + 0.3, half - 0.3, ROOF_TOP, high], louvres, CREAM);
  for (const hole of louvres) {
    window_(sets, face, hole, { deep: 0.4, cols: 1, rows: 1, tone: DARK });
    for (const h of [56.8, 57.35, 57.9]) ledge(shape, face, [hole[0], hole[1], h - 0.12, h + 0.12], 0, CREAM, -0.3);
  }
  for (const h of [56.5, 57.3, 58.1]) for (const side of [1, -1]) ledge(shape, face, [side * 3.9, side * (half - 0.3), h - 0.03, h + 0.03], 0.05, SHADE);
  for (const side of [1, -1]) pierced(shape, (a, h, d) => region(a, side * (half - 0.3 + d), h), [0.5, front - 0.1, 55.5, high], [], CREAM);
  pierced(shape, (a, h, d) => region(0.5 - d, a, h), [-half + 0.3, half - 0.3, 55.5, high], [], CREAM);
  rect(shape, (u, v, d) => region(u, v, high + d), [0.5, front - 0.1, -half + 0.3, half - 0.3], 0, ROOF);
  const flags = [[-8, ['#d9b23c', '#c43a35']], [-4, ['#c8383a']], [0, ['#34508f', '#eeeeee', '#c8383a']], [4, ['#c8383a']], [8, ['#2f4a9a']]];
  for (const [v, colors] of flags) {
    const tip = v ? 65 : 66.2;
    shape.beam(region(13, v, high), region(13, v, tip), 0.12, 0.12, '#f2f2f0');
    colors.forEach((color, i) => {
      const [a, b] = [(i * 2.3) / colors.length, ((i + 1) * 2.3) / colors.length];
      shape.quad(region(13, v - a, tip - 1.7 - a * 0.3), region(13, v - b, tip - 1.7 - b * 0.3), region(13, v - b, tip - 0.1 - b * 0.3), region(13, v - a, tip - 0.1 - a * 0.3), color);
    });
  }
}

/** Verrière du passage : transparente, pour voir la ville au travers. */
function pane() {
  const material = breathe(new THREE.MeshLambertMaterial({ color: '#a9cbd8', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }), 'verriere');
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(HALL.narrow * 2, HALL.low - PLAZA), material);
  mesh.rotation.y = Math.PI / 2;
  mesh.position.set(...region(14.3, 0, (HALL.low + PLAZA) / 2));
  return mesh;
}

function inscription() {
  const mesh = panel(['HÔTEL DE RÉGION'], 4.2, 0.6, { ground: CREAM, ink: '#9c8660' });
  mesh.rotation.y = Math.PI / 2;
  mesh.position.set(...region(BLOCK.front + 0.32, 0, 38.05));
  return mesh;
}

function townhall(sets) {
  riverFront(sets);
  for (const side of [1, -1]) {
    turret(sets, side);
    const flank = (a, h, d) => region(a, side * (HALF + d), h);
    ordered(sets, flank, [-8.4, EAST], [[-6.9, -5.8], [-4.6, 0.6], [1.9, 7.1], [8.3, 9.4]], [-6.3, -3.3, -0.4, 2.8, 5.8, 8.8], [-5.2, -1.6, 2, 5.6, 9.4]);
    cornice(sets.shape, flank, [-7, EAST]);
  }
  plazaFront(sets);
  hall(sets);
  roofs(sets);
}

export function build() {
  const sets = { shape: new Facets({ glow: 0.22 }), lit: new Facets({ glow: 0.8 }) };
  crescent(sets);
  townhall(sets);
  const group = new THREE.Group();
  group.add(sets.shape.mesh(), sets.lit.mesh(), pane(), inscription());
  return group;
}
