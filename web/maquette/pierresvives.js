// Pierresvives (Zaha Hadid, 2012) : archives et médiathèque du département de l'Hérault.
// Volumes, pentes et toiture mesurés sur le LiDAR HD de l'IGN ; dessin des façades relevé sur les élévations
// publiées par l'agence, recalées sur ce relevé ; couleurs d'après photos.
// Repère du bâtiment : u le long de l'axe vers le nord-est, v vers le parvis nord-ouest, h altitude ; en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets, panel } from './monuments.js';

const CONCRETE = '#e4e2da';
const JOINT = '#bab7ae';
const DECK = '#c3c0b8';
const DUCT = '#d3d5d4';
const PIT = '#55585a';
const DOOR = '#5b6064';
const TEAL = '#62a8a2';
const WINDOW = '#54808a';
const FIN = '#20302f';
const GOLD = '#cda45a';
const GOLD_TOP = '#e2cd9c'; // dessus des lames, délavé vu du ciel

const TOP = 73.5; // acrotère
const ROOF = 72.2;
const NORTH = 14.3; // façade du parvis
const SOUTH = -21.2; // façade du parking
const SOUTH_WEST = -23.5; // la même, au bout sud-ouest
const LOW = -31.7; // volumes bas, côté parking
const BOX = 21.7; // porte-à-faux de l'auditorium
const EAST = 93.5;
const RECESS = 2.6; // des bandeaux vitrés
const NICHE = 1; // des fenêtres à lames
const BAY = 2.7; // largeur d'un panneau de béton

const at = (u, v, h) => [u, h, -v];

// Élévations. Une façade convertit un point du dessin (x vers la droite, y vers le bas) et une profondeur en point 3D.
const PARVIS = (front) => (x, y, d) => at(EAST - (x - 23) / 19.2, front - d, TOP - (y - 61) / 19.2);
const PARKING = (front) => (x, y, d) => at(EAST - (3854 - x) / 19.36, front + d, TOP - (y - 52) / 19.3);
/** Bout nord-est : x est v, y est l'altitude changée de signe. */
const GABLE = (front) => (x, y, d) => at(front - d, x, -y);
/** Bout sud-ouest, en pente : u vaut `foot` à l'altitude `level` ; `flat` : profondeur comptée à l'horizontale, pour les lames. */
const SLOPE = (foot, level, lean, scale) => {
  const long = Math.hypot(1, lean);
  return (x, y, d, flat = false) => {
    const h = TOP - (y - 320) / 14.6;
    const [inward, down] = flat ? [d * 1.2, 0] : [d / long, (d * lean) / long];
    return at(foot - (level - h) * lean + inward, NORTH - 0.01 - (x - 321) / scale, h - down);
  };
};

/** Arrondit les angles. Point : [x, y, rayon, 1 si le côté qui en part n'a pas de tranche]. */
function smooth(points, closed = true) {
  const out = [];
  points.forEach((p, i) => {
    const [x, y, radius = 0, open = 0] = p;
    if (!radius || (!closed && (i === 0 || i === points.length - 1))) {
      out.push([x, y, open]);
      return;
    }
    const near = [points.at(i - 1), points[(i + 1) % points.length]].map(([a, b, r]) => {
      const length = Math.hypot(a - x, b - y);
      const k = Math.min(radius, length * (r ? 0.5 : 1)) / length;
      return [x + (a - x) * k, y + (b - y) * k];
    });
    for (let n = 0; n <= 6; n += 1) {
      const t = n / 6;
      const mix = (k) => (1 - t) ** 2 * near[0][k] + 2 * t * (1 - t) * p[k] + t * t * near[1][k];
      out.push([mix(0), mix(1), n === 6 ? open : points.at(i - 1)[3] ?? 0]);
    }
  });
  return out;
}

const area = (ring) => ring.reduce((sum, [x, y], i) => {
  const [a, b] = ring[(i + 1) % ring.length];
  return sum + x * b - a * y;
}, 0);

/** Côtés de l'anneau coupés par la droite x = `cut`, triés. */
function crossings(rings, cut, value) {
  const found = [];
  for (const ring of rings) {
    ring.forEach(([x0, y0], i) => {
      const [x1, y1] = ring[(i + 1) % ring.length];
      if ((x0 <= cut) !== (x1 <= cut)) found.push((x) => y0 + ((y1 - y0) * (x - x0)) / (x1 - x0));
    });
  }
  return found.sort((a, b) => a(value) - b(value));
}

const shade = (color, k) => `#${new THREE.Color(color).multiplyScalar(k).getHexString()}`;
const chance = (n) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;

/** Face pleine, découpée en travées verticales : teinte propre à chaque panneau, et joint. */
function sheet(shape, place, rings, depth, color, { bay, joint, back = false }) {
  const xs = rings.flat().map(([x]) => x);
  const [first, last] = [Math.min(...xs), Math.max(...xs)];
  const unit = Math.hypot(...[0, 1, 2].map((k) => place(1, 0, 0)[k] - place(0, 0, 0)[k]));
  const step = bay / unit;
  const gap = joint ? 0.035 / unit : 0;
  const cuts = [...xs];
  for (let x = first + step; x < last - step / 3; x += step) cuts.push(...(gap ? [x - gap, x + gap] : [x]));
  cuts.sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i += 1) {
    const [l, r] = [cuts[i], cuts[i + 1]];
    if (r - l < 1e-6) continue;
    const middle = (l + r) / 2;
    const phase = (middle - first) / step;
    const seam = joint && Math.abs(phase - Math.round(phase)) * step < gap && Math.round(phase) > 0;
    const tint = seam ? joint : shade(color, (joint ? 0.95 : 0.8) + (joint ? 0.07 : 0.4) * chance(Math.floor(phase) + 1));
    const edges = crossings(rings, middle, middle);
    for (let k = 0; k + 1 < edges.length; k += 2) {
      const [high, low] = [edges[k], edges[k + 1]];
      const corners = [[l, low(l)], [r, low(r)], [r, high(r)], [l, high(l)]].map(([x, y]) => place(x, y, depth));
      shape.quad(...(back ? corners.reverse() : corners), tint);
    }
  }
}

const slabs = { bay: BAY, joint: JOINT };

/** Panneau de béton : face avant et tranches. `through` : dessine aussi la face arrière. */
function slab(shape, place, outline, depth, { holes = [], from = 0, through = false, color = CONCRETE, look = slabs } = {}) {
  const rings = [outline, ...holes].map((ring) => smooth(ring));
  sheet(shape, place, rings, from, color, look);
  if (through) sheet(shape, place, rings, depth, color, { ...look, back: true });
  rings.forEach((ring, n) => {
    const turned = (area(ring) > 0) === (n === 0);
    ring.forEach(([x, y, open], i) => {
      if (open) return;
      const [x1, y1] = ring[(i + 1) % ring.length];
      const side = [place(x, y, from), place(x1, y1, from), place(x1, y1, depth), place(x, y, depth)];
      shape.quad(...(turned ? side : side.reverse()), color);
    });
  });
}

/** Fenêtre au fond de sa niche, derrière des lames dorées horizontales. */
function louvred({ solid, glass }, place, outline, pitch = 12) {
  const ring = smooth(outline);
  sheet(glass, place, [ring], NICHE, WINDOW, { bay: BAY / 2 });
  const ys = ring.map(([, y]) => y);
  const [high, low] = [Math.min(...ys), Math.max(...ys)];
  const flipped = [ring.map(([x, y]) => [y, x])];
  const count = Math.max(1, Math.round((low - high) / pitch) - 1);
  for (let n = 1; n <= count; n += 1) {
    const y = high + ((low - high) * n) / (count + 1);
    const ends = crossings(flipped, y, y).map((edge) => edge(y));
    const thick = pitch * 0.09;
    for (let k = 0; k + 1 < ends.length; k += 2) {
      const [l, r] = [ends[k], ends[k + 1]];
      const blade = (d, s) => [place(l, y + s * thick, d, true), place(r, y + s * thick, d, true)];
      const [a, b] = blade(-0.25, 1);
      const [e, f] = blade(-0.25, -1);
      const [g, h] = blade(0.45, 0);
      solid.quad(a, b, f, e, GOLD);
      solid.quad(e, f, h, g, GOLD_TOP);
      solid.quad(g, h, b, a, GOLD);
    }
  }
}

/** Vitrage en volume derrière une fenêtre qui tourne l'angle, un peu en retrait des bords. */
function core(glass, place, outline, middle, depth) {
  const inset = outline.map(([x, y, r]) => [middle + (x - middle) * 0.93, y, r]);
  slab(glass, place, inset, depth, { from: NICHE + 0.05, color: WINDOW, look: { bay: BAY / 2 } });
}

/** Mur-rideau : vitrage au fond, montants verticaux. */
function curtain({ solid, glass }, place, outline, depth, step) {
  const ring = smooth(outline);
  sheet(glass, place, [ring], depth, TEAL, { bay: BAY / 2 });
  const xs = ring.map(([x]) => x);
  for (let x = Math.min(...xs) + step; x < Math.max(...xs); x += step) {
    const ends = crossings([ring], x, x).map((edge) => edge(x));
    for (let k = 0; k + 1 < ends.length; k += 2) {
      const post = (s, y) => place(x + s, y, depth - 0.12);
      const wide = step * 0.03;
      solid.quad(post(-wide, ends[k + 1]), post(wide, ends[k + 1]), post(wide, ends[k]), post(-wide, ends[k]), FIN);
    }
  }
}

/** Lames sombres qui coulent dans un bandeau, réparties entre deux lignes de même nombre de points. */
function stream(shape, place, [from, to], count, depth) {
  for (let n = 0; n < count; n += 1) {
    const t = count > 1 ? n / (count - 1) : 0.5;
    const line = smooth(from.map((p, i) => [0, 1].map((k) => p[k] + (to[i][k] - p[k]) * t).concat(45)), false);
    for (let i = 0; i + 1 < line.length; i += 1) {
      const [[x0, y0], [x1, y1]] = [line[i], line[i + 1]];
      const length = Math.hypot(x1 - x0, y1 - y0);
      if (length < 0.5) continue;
      const [dx, dy] = [(-(y1 - y0) / length) * 1.3, ((x1 - x0) / length) * 1.3];
      const corner = (x, y, s, d) => place(x + dx * s, y + dy * s, d);
      const [near, far] = [depth - 0.6, depth];
      shape.quad(corner(x0, y0, 1, near), corner(x1, y1, 1, near), corner(x1, y1, -1, near), corner(x0, y0, -1, near), FIN);
      shape.quad(corner(x0, y0, -1, near), corner(x1, y1, -1, near), corner(x1, y1, -1, far), corner(x0, y0, -1, far), FIN);
      shape.quad(corner(x0, y0, 1, far), corner(x1, y1, 1, far), corner(x1, y1, 1, near), corner(x0, y0, 1, near), FIN);
    }
  }
}

/** Boîte entre deux coins ; sans fond. */
function box(shape, [u0, v0, u1, v1], low, high, color) {
  const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % 4];
    shape.quad(at(...p, low), at(...q, low), at(...q, high), at(...p, high), color);
  });
  shape.quad(...ring.map((p) => at(...p, high)), color);
}

const deck = (shape, [u0, v0, u1, v1], h, color = DECK) => shape.quad(at(u0, v0, h), at(u1, v0, h), at(u1, v1, h), at(u0, v1, h), color);

/** Façade du parvis, vue du nord-ouest : l'extrémité nord-est est à gauche. */
function parvis(parts) {
  const { solid, glass } = parts;
  const wall = PARVIS(NORTH);
  const pieces = [
    // Haut du long volume, d'un seul tenant autour de ses deux rangées de lames.
    [[23, 61, 0, 1], [2700, 61, 0, 0], [2780, 61, 16], [2724, 126], [2240, 126, 30], [2182, 162, 5], [2670, 162], [2592, 217, 50],
      [2020, 217, 60], [1892, 304, 60], [800, 304, 40], [755, 333, 35], [23, 333, 0, 1], [23, 262], [1290, 262, 60], [1435, 162, 60],
      [2062, 162, 50], [2108, 126, 6], [1040, 126, 60], [880, 239, 60], [23, 239, 0, 1]],
    // Socle, jusqu'au biais de l'entrée.
    [[75, 386], [1880, 386, 60], [1958, 439], [1450, 439, 30], [1397, 474, 5], [2008, 474], [2130, 560], [75, 560, 0, 1], [75, 499],
      [970, 499, 60], [1062, 439, 6], [75, 439, 0, 1]],
    // Bout sud-ouest : bandeau du deuxième étage, bandeau du premier, pied en biais.
    [[2812, 162], [3320, 162, 60], [3478, 274, 60], [3652, 274, 0, 1], [3692, 306], [3665, 320], [3450, 320, 60], [3305, 217, 60], [2738, 217, 22]],
    [[2730, 274, 22], [3010, 274, 50], [3172, 386, 60], [3640, 386, 33, 1], [3716, 439], [3205, 439, 60], [3048, 329, 60], [2788, 329]],
    [[2835, 363], [2890, 363, 40], [3080, 499, 40], [3802, 499, 0, 1], [3890, 560], [3110, 560]],
  ];
  for (const piece of pieces) slab(solid, wall, piece, RECESS);
  for (const hole of [
    [[23, 239], [880, 239, 60], [1040, 126, 60], [2108, 126, 6], [2062, 162, 50], [1435, 162, 60], [1290, 262, 60], [23, 262]],
    [[2240, 126, 30], [2724, 126], [2670, 162], [2182, 162, 5]],
    [[2864, 126], [3454, 126], [3652, 274], [3478, 274, 60], [3320, 162, 60], [2812, 162]],
    [[75, 439], [1062, 439, 6], [970, 499, 60], [75, 499]],
    [[1450, 439, 30], [1958, 439], [2008, 474], [1397, 474, 5]],
    [[2788, 329], [3048, 329, 60], [3205, 439, 60], [3716, 439], [3802, 499], [3080, 499, 40], [2890, 363, 40], [2835, 363]],
  ]) louvred(parts, wall, hole);
  curtain(parts, wall, [[115, 110], [2775, 110], [2960, 110], [3410, 110], [3605, 262], [3605, 550], [115, 550]], RECESS, 26.1);
  for (const [lines, count] of [
    [[[[115, 337], [755, 337], [800, 308], [1890, 308], [2020, 221], [2595, 221], [2752, 112]], [[115, 382], [755, 382], [800, 360], [1890, 345], [2030, 262], [2690, 262], [2900, 112]]], 5],
    [[[[1400, 366], [2060, 345], [2275, 510]], [[1400, 383], [1890, 388], [2095, 528]]], 8],
    [[[[2170, 370], [2245, 432], [2310, 432], [2475, 480], [2520, 480]], [[2170, 410], [2235, 470], [2310, 470], [2455, 515], [2520, 515]]], 3],
    [[[[2300, 250], [2700, 250], [3065, 522]], [[2300, 270], [2560, 270], [2905, 522]]], 8],
    // Autour de la baie en losange : trois lames le long de chaque bord, quatre boucles au milieu.
    [[[[2760, 222], [3300, 222], [3448, 325], [3605, 325]], [[2760, 246], [3292, 246], [3440, 349], [3605, 349]]], 3],
    [[[[2760, 258], [3022, 258], [3184, 370], [3605, 370]], [[2760, 270], [3014, 270], [3176, 382], [3605, 382]]], 2],
    [[[[3065, 268], [3285, 268], [3420, 358], [3195, 358], [3065, 268]], [[3180, 303], [3260, 303], [3310, 324], [3230, 324], [3180, 303]]], 4],
  ]) stream(solid, wall, lines, count, RECESS);

  // Boîte de l'auditorium, en porte-à-faux sur l'entrée.
  const jut = PARVIS(BOX);
  const deep = BOX - NORTH + RECESS;
  slab(solid, jut, [[2052, 275, 22], [2570, 275, 50], [2732, 390], [2640, 390, 50], [2550, 329, 50], [2118, 329]], deep);
  slab(solid, jut, [[2165, 363], [2270, 363, 50], [2470, 426, 40], [2783, 426], [2830, 475, 24], [2485, 475, 40], [2310, 425, 40], [2250, 425, 40]], deep);
  const slot = [[2118, 329], [2550, 329, 50], [2640, 390, 50], [2732, 390], [2783, 426], [2470, 426, 40], [2270, 363, 50], [2165, 363]];
  louvred(parts, jut, slot);
  core(glass, jut, slot, 2450, deep);
}

/** Façade du parking, vue du sud-est : l'extrémité sud-ouest est à gauche. */
function parking(parts) {
  const { solid, glass } = parts;
  const [wall, west, low] = [SOUTH, SOUTH_WEST, LOW].map(PARKING);
  const main = [
    [[1068, 52, 16], [1130, 52], [3854, 52, 0, 1], [3854, 118], [2912, 118, 6], [2965, 154, 50], [3854, 154, 0, 1], [3854, 220], [2785, 220, 60], [2640, 118, 60], [1148, 118]],
    [[1200, 154], [2265, 154, 60], [2410, 255, 60], [3854, 255, 0, 1], [3854, 326], [3130, 326, 40], [3070, 297, 40], [1975, 297, 60], [1850, 210, 60], [1280, 210, 60]],
    // Bloc suspendu au-dessus de l'entrée du personnel et du jardin.
    [[1290, 268, 60], [1812, 268, 22], [1752, 311], [1560, 311, 50], [1490, 349, 50], [1182, 349]],
    [[1130, 384], [1665, 384], [1622, 416, 40], [1080, 416, 16]],
  ];
  for (const piece of main) slab(solid, wall, piece, RECESS);
  slab(solid, west, [[349, 154], [1032, 154], [1118, 210, 25], [545, 210, 60], [400, 313, 60], [172, 313], [150, 300, 0, 1], [192, 267], [340, 267, 50], [420, 207, 6], [275, 207, 0, 1]], RECESS + 2);
  const deep = SOUTH - LOW + RECESS;
  const garage = { west: [[290, 416, 60], [728, 416, 18], [625, 505], [200, 505], [186, 490, 12]], east: [[2660, 417, 18], [3240, 417, 60], [3318, 468, 12], [3300, 505], [2760, 505]] };
  slab(solid, low, [[205, 379, 33], [660, 379, 60], [830, 268, 60], [1130, 268, 22], [1034, 349], [925, 349, 30], [860, 380, 5], [990, 383], [800, 530], [-6, 530, 0, 1]], deep, { holes: [garage.west] });
  slab(solid, low, [[1980, 380, 60], [3801, 380, 0, 1], [3801, 434], [3385, 434, 6], [3478, 494, 60], [3801, 494, 0, 1], [3801, 530], [2480, 530], [2425, 494], [2320, 434, 60], [1901, 434]], deep, { holes: [garage.east] });
  slab(solid, low, [[1856, 466], [2060, 466, 50], [2150, 530], [1762, 530]], deep);
  for (const door of Object.values(garage)) sheet(solid, low, [smooth(door)], 3, DOOR, { bay: BAY / 2, joint: FIN });
  const notch = [[860, 380, 5], [925, 349, 30], [1034, 349], [990, 383]];
  const corner = [[1901, 434], [2320, 434, 60], [2425, 494], [2480, 530], [2150, 530], [2060, 466, 50], [1856, 466]];
  core(glass, low, notch, 900, deep);
  core(glass, low, corner, 2400, deep);
  for (const [place, hole] of [
    [wall, [[1148, 118], [2640, 118, 60], [2785, 220, 60], [3854, 220], [3854, 255], [2410, 255, 60], [2265, 154, 60], [1200, 154]]],
    [wall, [[2912, 118, 6], [3854, 118], [3854, 154], [2965, 154, 50]]],
    [wall, [[1490, 349, 50], [1560, 311, 50], [1752, 311], [1665, 384], [1130, 384], [1182, 349]]],
    [west, [[398, 118], [990, 118], [1032, 154], [349, 154]]],
    [west, [[275, 207], [420, 207, 6], [340, 267, 50], [192, 267]]],
    [low, notch],
    [low, corner],
    [low, [[3385, 434, 6], [3801, 434], [3801, 494], [3478, 494, 60]]],
  ]) louvred(parts, place, hole);
  curtain(parts, wall, [[960, 100], [3765, 100], [3765, 530], [820, 530], [820, 250]], RECESS, 26.3);
  for (const [lines, count] of [
    [[[[1100, 100], [1272, 214], [1850, 214], [1972, 301], [3070, 301], [3130, 330], [3765, 330]], [[975, 100], [1150, 262], [1810, 262], [1960, 345], [3070, 345], [3130, 352], [3765, 352]]], 4],
    [[[[1070, 425], [1286, 264], [1500, 264]], [[880, 470], [1150, 246], [1500, 246]]], 7],
    [[[[1640, 500], [1860, 320], [2100, 345]], [[1770, 520], [1975, 376], [2100, 376]]], 7],
    [[[[2000, 360], [3765, 360]], [[2000, 376], [3765, 376]]], 2],
    [[[[1070, 428], [1625, 428], [1800, 290]], [[1050, 470], [1640, 470], [1840, 320]]], 4],
  ]) stream(solid, wall, lines, count, RECESS);
  // La baie en losange suit le plan plus avancé du bout sud-ouest.
  const bay = [[245, 305], [390, 305], [535, 205], [1105, 205], [1105, 385], [245, 385]];
  curtain(parts, west, bay, 1.4, 26.3);
  for (const [lines, count] of [
    [[[[245, 317], [396, 317], [545, 214], [1105, 214]], [[245, 341], [404, 341], [553, 238], [1105, 238]]], 3],
    [[[[245, 362], [647, 362], [817, 252], [1105, 252]], [[245, 374], [655, 374], [825, 264], [1105, 264]]], 2],
    [[[[790, 264], [575, 264], [435, 350], [660, 350], [790, 264]], [[680, 297], [595, 297], [545, 317], [630, 317], [680, 297]]], 4],
  ]) stream(solid, west, lines, count, 1.4);
  glass.quad(west(1105, 385, 1.4), west(1105, 385, 5), west(1105, 200, 5), west(1105, 200, 1.4), TEAL);
}

/** Extrémités : pignon droit au nord-est, faces inclinées au sud-ouest. */
function ends(parts) {
  const { solid, glass } = parts;
  const gable = GABLE(EAST);
  slab(solid, gable, [[SOUTH, -TOP, 0, 1], [NORTH, -TOP, 0, 1], [NORTH, -64.2], [6.3, -64.2, 3], [-2.5, -70.1, 3], [SOUTH, -70.1, 0, 1]], RECESS + 2.2);
  slab(solid, gable, [[SOUTH, -68.2], [-10.3, -68.2, 3], [-2.5, -63, 3], [NORTH, -63, 0, 1], [NORTH, -59.3], [SOUTH, -59.3, 0, 1], [SOUTH, -63], [-13, -63, 2], [-11.6, -63.7, 0.3], [-14.3, -64.7, 2], [SOUTH, -64.7, 0, 1]], RECESS + 2.2);
  louvred(parts, gable, [[SOUTH, -70.1], [-2.5, -70.1, 3], [6.3, -64.2, 3], [NORTH, -64.2], [NORTH, -63], [-2.5, -63, 3], [-10.3, -68.2, 3], [SOUTH, -68.2]], 0.62);
  louvred(parts, gable, [[SOUTH, -64.7], [-14.3, -64.7, 2], [-11.6, -63.7, 0.3], [-13, -63, 2], [SOUTH, -63]], 0.62);
  curtain(parts, gable, [[SOUTH + RECESS, -60], [NORTH - RECESS, -60], [NORTH - RECESS, -56], [SOUTH + RECESS, -56]], 4.8, 1.36);
  const foot = GABLE(90.8);
  slab(solid, foot, [[LOW, -56.6], [NORTH, -56.6, 0, 1], [NORTH, -53.8], [LOW, -53.8, 0, 1]], 2.4);
  slab(solid, foot, [[LOW, -50.7], [NORTH, -50.7, 0, 1], [NORTH, -47.5], [LOW, -47.5, 0, 1]], 2.4);
  louvred(parts, foot, [[LOW, -53.8], [NORTH, -53.8], [NORTH, -50.7], [LOW, -50.7]], 0.62);

  // Pente sud-ouest : la grande ouverture et la petite continuent celles des façades.
  const slope = SLOPE(-80.2, TOP, 1.378, 14.83);
  slab(solid, slope, [[881, 397, 0, 1], [881, 438], [790, 438, 40], [705, 485, 5], [881, 485, 0, 1], [881, 490, 0, 1], [321, 490, 0, 1], [321, 485], [600, 485, 60], [750, 397, 60]], 1.6);
  louvred(parts, slope, [[321, 371], [881, 371], [881, 397], [750, 397, 60], [600, 485, 60], [321, 485]], 9);
  louvred(parts, slope, [[790, 438, 40], [881, 438], [881, 485], [705, 485, 5]], 9);
  const through = NORTH - SOUTH_WEST;
  slab(solid, PARVIS(NORTH), [[3600, 274, 0, 1], [3652, 274], [3692, 306], [3665, 320], [3450, 320, 0, 1]], through - 0.02, { from: 0.02 });
  glass.quad(at(-93, NORTH - RECESS, 56), at(-93, SOUTH_WEST + 1.4, 56), at(-93, SOUTH_WEST + 1.4, 60.2), at(-93, NORTH - RECESS, 60.2), TEAL);
  for (let v = SOUTH_WEST + 2; v < NORTH - RECESS; v += 1.36) solid.beam(at(-93.05, v, 56), at(-93.05, v, 60), 0.09, 0.09, FIN);
  for (let h = 57; h < 60; h += 0.6) solid.beam(at(-93.2, NORTH - RECESS, h), at(-93.2, SOUTH_WEST + 1.4, h), 0.5, 0.1, FIN);
  // Pied en pente, de toute la largeur.
  slab(solid, PARVIS(NORTH), [[3560, 386], [3640, 386, 33], [3667, 405, 0, 1], [3560, 405, 0, 1]], NORTH - LOW - 0.02, { from: 0.02 });
  const base = SLOPE(-94.9, 56.57, 1.404, 14.79);
  slab(solid, base, [[321, 581.5, 0, 1], [1001, 581.5, 0, 1], [1001, 700, 0, 1], [321, 700, 0, 1], [321, 658], [450, 658, 50], [536, 612, 5], [321, 612, 0, 1]], NICHE + 0.3,
    { holes: [[[655, 612, 40], [968, 612, 5], [890, 648, 50], [585, 648, 5]]] });
  louvred(parts, base, [[321, 612], [536, 612, 5], [450, 658, 50], [321, 658]], 9);
  louvred(parts, base, [[655, 612, 40], [968, 612, 5], [890, 648, 50], [585, 648, 5]], 9);
}

// Gaines et locaux techniques relevés sur le LiDAR : [u0, v0, u1, v1, altitude].
const DUCTS = [
  [5.5, 4.5, 48, 6.5, 74.2], [-10.5, 10.5, 39.5, 12, 73.5], [-1.5, -3.5, 6, 2.5, 73.6], [28, -16.5, 71, -15.5, 73.4], [-38, -9.5, -23, -7, 73.8],
  [-23.5, 9, -13, 12.5, 73.5], [45.5, -2.5, 55.5, 1, 74.4], [70, -6.5, 79.5, -3, 74.2], [-24.5, -19, -3, -17.5, 73.5], [-73.5, -2, -61, 0.5, 73.7],
  [-1.5, -16.5, 27.5, -15.5, 73.6], [-25, -16.5, -11, -14.5, 73.1], [3.5, -12, 20.5, -10.5, 73.6], [14.5, -10, 17, -1, 74], [-36, 3.5, -22, 5, 73.5],
  [-14, -3.5, -1.5, -2, 73.4], [-1.5, -12.5, 0.5, -3.5, 73.1], [2.5, -6.5, 8, -3.5, 73.8], [-14.5, -2, -13, 9, 73.4], [-29.5, -1.5, -22, 0.5, 73.4],
  [-4.5, 5, 5.5, 6.5, 74.1], [6, -1.5, 9.5, 2.5, 73.6], [-18, -10.5, -5, -9.5, 73.1], [-73, 3.5, -71, 10, 73.7], [-67, 0.5, -64.5, 5.5, 73.8],
  [-40, -6, -34, -4, 73.4], [38.5, 6.5, 43, 9, 74], [46.5, 1, 49, 4.5, 74.1], [-29, -12.5, -21.5, -11, 73.5], [-69.5, -15.5, -61, -14.5, 73.4],
  [68, -15.5, 74, -14, 73.4], [74.5, -14, 76.5, 1, 73.4], [77.5, -3, 83.5, -2, 73.9], [-71, 4.5, -67, 6, 73.7],
];
// Cours techniques à ciel ouvert, sous des poutres : [u0, v0, u1, v1].
const PITS = [[71, 2, 90, 11.5], [-74, -12.5, -64, -5]];

function roof({ solid, glass }) {
  // Bout sud-ouest : prisme arrondi, avec sa terrasse en creux.
  slab(solid, PARVIS(NORTH), [[2948, 61, 50], [2995, 61, 0, 1], [3295, 61], [3358, 61, 60], [3454, 126], [2864, 126]], NORTH - SOUTH_WEST, { through: true });
  const terraces = [[-61.2, SOUTH_WEST + 0.6, -76.8, NORTH - 0.6], [-49, SOUTH + 0.6, EAST - 0.6, NORTH - 0.6]].map(([a, b, c, d]) => [Math.min(a, c), b, Math.max(a, c), d]);
  terraces.forEach((terrace, i) => {
    const [u0, v0, u1, v1] = terrace;
    const [p0, q0, p1, q1] = PITS[1 - i];
    for (const part of [[u0, v0, p0, v1], [p1, v0, u1, v1], [p0, v0, p1, q0], [p0, q1, p1, v1]]) deck(solid, part, ROOF);
    // Acrotère, vu de la terrasse, et son dessus.
    const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % 4];
      solid.quad(at(...q, ROOF), at(...p, ROOF), at(...p, TOP), at(...q, TOP), CONCRETE);
    });
    for (const [v, w] of [[v0 - 0.6, v0], [v1, v1 + 0.6]]) deck(solid, [u0, v, u1, w], TOP, CONCRETE);
  });
  deck(solid, [EAST - 0.6, SOUTH, EAST, NORTH], TOP, CONCRETE);
  for (const [u0, v0, u1, v1] of PITS) {
    deck(solid, [u0, v0, u1, v1], ROOF - 3.5, PIT);
    const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % 4];
      solid.quad(at(...q, ROOF - 3.5), at(...p, ROOF - 3.5), at(...p, ROOF), at(...q, ROOF), DECK);
    });
    for (let u = u0 + 2.4; u < u1 - 1; u += 2.4) solid.beam(at(u, v0, ROOF - 0.1), at(u, v1, ROOF - 0.1), 0.45, 0.7, CONCRETE);
    for (let v = v0 + 2.4; v < v1 - 1; v += 2.4) solid.beam(at(u0, v, ROOF - 0.1), at(u1, v, ROOF - 0.1), 0.45, 0.7, CONCRETE);
  }
  for (const [u0, v0, u1, v1, top] of DUCTS) box(solid, [u0, v0, u1, v1], ROOF, top, DUCT);

  // Faille entre les deux volumes : verrières aux deux bouts, creux en béton au milieu.
  slab(solid, PARVIS(NORTH), [[2700, 61], [2780, 61, 16], [2724, 126], [2640, 126, 0, 1]], NORTH - SOUTH - RECESS, { from: RECESS });
  const [left, right] = [-60.5, -47.5];
  for (const [v0, v1] of [[2, NORTH - RECESS], [SOUTH + RECESS, -12]]) {
    deck(glass, [left, v0, right, v1], 71, TEAL);
    for (let u = left + 1.3; u < right; u += 1.3) solid.beam(at(u, v0, 71.05), at(u, v1, 71.05), 0.09, 0.12, FIN);
    for (let v = v0 + 1.4; v < v1; v += 1.4) solid.beam(at(left, v, 71.05), at(right, v, 71.05), 0.09, 0.12, FIN);
  }
  deck(solid, [left, -12, right, 2], 67.7, CONCRETE);
  for (const v of [-12, 2]) glass.quad(at(left, v, 67.7), at(right, v, 67.7), at(right, v, 71), at(left, v, 71), TEAL);
  for (const u of [-57, -49]) solid.quad(at(u, -12, 67.7), at(u, 2, 67.7), at(u, 2, 71), at(u, -12, 71), CONCRETE);
}

/** Emmarchement devant l'entrée sud-ouest du parvis. */
function steps(shape) {
  for (let i = 0; i < 7; i += 1) box(shape, [-88, NORTH - RECESS, -64 + 0.55 * i, NORTH + 1.6 + 0.6 * i], 48, 50.95 - 0.2 * i, CONCRETE);
}

/** Enseigne à l'angle nord-est, sur chaque grande façade ; `side` : 1 côté parvis, −1 côté parking. */
function sign(side) {
  const front = side > 0 ? NORTH : SOUTH;
  return [['DOMAINE DÉPARTEMENTAL', 8, 0.75, 73], ['pierresvives', 11, 2.1, 71.5]].map(([text, width, height, h]) => {
    const board = panel([text], width, height, { ground: CONCRETE, ink: '#d6336f' });
    board.position.set(EAST - 1 - (side > 0 ? width / 2 : 12 - width / 2), h, -front - side * 0.1);
    board.rotation.y = side > 0 ? Math.PI : 0;
    return board;
  });
}

export function build() {
  const parts = { solid: new Facets(), glass: new Facets({ glow: 0.8 }) };
  parvis(parts);
  parking(parts);
  ends(parts);
  roof(parts);
  steps(parts.solid);
  const group = new THREE.Group();
  group.add(parts.solid.mesh(), parts.glass.mesh(), ...sign(1), ...sign(-1));
  return group;
}
