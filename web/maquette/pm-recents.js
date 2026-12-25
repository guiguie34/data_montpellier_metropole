// Port Marianne, îlots récents autour de l'avenue du tram : So Wood, îlot du rond-point (bloc doré et
// immeubles crème), tour résidence à bardage, Odyssée Rive Gauche et son pavillon bas.
// Contours : BD TOPO et orthophoto IGN ; niveaux, teintes et balcons d'après photos (arrières supposés).
// Repère : u est-nord-est (27°), v vers le nord-nord-ouest, y altitude IGN ; tout en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const WHITE = '#fffcf4';
const CREAM = '#f8f0de';
const TAUPE = '#dccab0';
const GREY = '#bfc2c6';
const MUSTARD = '#f7cc62';
const GOLD = '#eccb8c';
const METAL = '#dde7f2';
const WOOD = '#cf9a70';
const GLASS = '#6a7682';
const SHOP = '#47515c';
const ZINC = '#aaaeb4';
const GRAVEL = '#cfc8bb';
const RAIL = '#e2e4e4';
const LEAF = '#7f9a5c';

const FLOOR = 3;
const BASE = 4; // hauteur du rez-de-chaussée

const box = (u0, u1, v0, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const at = ([u, v], h) => [u, h, -v];

/** Côtés d'un contour antihoraire : `point(s, sortie)` à s mètres du début, `sortie` mètres dehors. */
const sides = (ring) => ring.map((a, i) => {
  const b = ring[(i + 1) % ring.length];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [tu, tv] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  return { length, point: (s, out = 0) => [a[0] + tu * s + tv * out, a[1] + tv * s - tu * out] };
});

function inside([u, v], ring) {
  let odd = false;
  ring.forEach(([au, av], i) => {
    const [bu, bv] = ring[(i + 1) % ring.length];
    if ((av > v) !== (bv > v) && u < ((bu - au) * (v - av)) / (bv - av) + au) odd = !odd;
  });
  return odd;
}

/** Pan vertical le long d'un côté, de s0 à s1 et de low à high. */
const pane = (shape, side, [s0, s1], low, high, color, out = 0, pattern) =>
  shape.quad(at(side.point(s0, out), low), at(side.point(s1, out), low),
    at(side.point(s1, out), high), at(side.point(s0, out), high), color, pattern);

function flat(shape, ring, h, color) {
  for (const corners of THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(...p)), [])) {
    const [a, b, c] = corners.map((i) => at(ring[i], h));
    shape.quad(a, b, c, c, color);
  }
}

/** Dalle saillante avec son garde-corps : dessus, chant, dessous et bande de garde-corps. */
function balcony(shape, side, span, h, deep, color = WHITE) {
  const [s0, s1] = span;
  const p = (s, out) => at(side.point(s, out), h);
  shape.quad(p(s0, deep), p(s1, deep), p(s1, 0), p(s0, 0), color);
  shape.quad(p(s0, 0), p(s1, 0), p(s1, deep), p(s0, deep), color);
  pane(shape, side, span, h - 0.3, h, color, deep);
  pane(shape, side, span, h + 0.45, h + 1.05, RAIL, deep);
}

/** Toit à deux pans sur un rectangle ; `axis` : sens du faîtage. */
function gable(shape, ring, h, axis, color) {
  const s = sides(ring);
  const [first, second] = axis === 'v' ? [s[0], s[2]] : [s[1], s[3]];
  const rise = Math.min(2.6, first.length * 0.24);
  const eave = (side, end) => at(side.point(end * side.length), h);
  const ridge = (side) => at(side.point(side.length / 2), h + rise);
  for (const end of [first, second]) shape.quad(eave(end, 0), eave(end, 1), ridge(end), ridge(end), color);
  shape.quad(eave(first, 1), eave(second, 0), ridge(second), ridge(first), ZINC);
  shape.quad(eave(second, 1), eave(first, 0), ridge(first), ridge(second), ZINC);
}

/** Vrai si le point, juste devant une façade, est pris dans un volume voisin. */
const hidden = (volumes, self, point, h) => volumes.some((o) => o !== self && h < o.top && inside(point, o.ring));

/**
 * Immeuble : murs, toit et fenêtres. `step` : largeur d'une travée ; `loggia` : une travée sur n en creux
 * avec balcon ; `axis` : toit à pignons ; `from` : hauteur du pied au-dessus du sol (porte-à-faux).
 */
function building(shape, volumes, v) {
  const { ring, ground, color, step = 3.6, loggia = 0, axis, from = 0, roof = GRAVEL, shop = true } = v;
  const top = v.top;
  const foot = from ? ground + from : ground - 1.5;
  sides(ring).forEach((side, k) => {
    pane(shape, side, [0, side.length], foot, top, color);
    const bays = Math.floor((side.length - 0.8) / step);
    if (bays < 1) return;
    const margin = (side.length - bays * step) / 2;
    for (let i = 0; i < bays; i += 1) {
      const s = margin + i * step;
      const front = side.point(s + step / 2, 0.6);
      if (!from && shop && !hidden(volumes, v, front, ground + 2)) pane(shape, side, [s + 0.3, s + step - 0.3], ground, ground + 3.1, SHOP, 0.07);
      for (let n = 0, h = from ? foot + 0.2 : ground + BASE; h + 2.4 < top; n += 1, h += FLOOR) {
        if (hidden(volumes, v, front, h + 1)) continue;
        if (loggia && (i + k) % loggia === 0) {
          pane(shape, side, [s + 0.25, s + step - 0.25], h, h + 2.5, SHOP, 0.07);
          balcony(shape, side, [s + 0.15, s + step - 0.15], h, 0.7, color);
        } else {
          const shift = (n + i) % 2 ? 0.25 : -0.25; // fenêtres en quinconce
          pane(shape, side, [s + step / 2 - 0.6 + shift, s + step / 2 + 0.6 + shift], h + 0.5, h + 2.3, GLASS, 0.07);
        }
      }
    }
  });
  if (axis) gable(shape, ring, top, axis, color);
  else {
    flat(shape, ring, top, roof);
    for (const side of sides(ring)) pane(shape, side, [0, side.length], top, top + 0.5, color);
  }
}

// So Wood : [u0, u1, v0, v1, niveaux au-dessus du rez, teinte, faîtage]. Pignons blancs, taupe et moutarde.
const SO_WOOD = [
  [27, 40, 40, 62, 9, WHITE, 'v'], [40, 52, 48, 62, 6, GREY], [52, 68, 46, 61, 8, WHITE, 'v'], [68, 74, 48, 60, 6, TAUPE],
  [74, 84, 47, 61, 8, WHITE, 'v'], [84, 90, 49, 59, 5, MUSTARD], [90, 102, 45, 61, 7, WHITE, 'v'], [102, 113, 48, 60, 5, TAUPE],
  [113, 126, 47, 62, 8, WHITE, 'v'], [113, 125, 30, 46, 7, WHITE, 'u'], [113, 124, 19, 29, 5, CREAM], [104, 113, 17, 28, 4, WHITE, 'u'],
  [113, 124, 4, 16, 4, WHITE, 'u'], [112, 124, -12, 4, 6, TAUPE, 'v'], [100, 112, -9, 5, 3, CREAM],
  [72, 84, 20, 41, 6, WHITE, 'v'],
  [27, 40, 26, 40, 7, WHITE], [27, 40, 15, 26, 8, WHITE, 'u'], [27, 41, 2, 15, 6, CREAM, 'u'], [27, 40, -12, 2, 8, GREY, 'v'],
  [27, 40, -33, -12, 5, TAUPE], [27, 41, -44, -33, 6, GREY, 'v'],
  [40, 47, -3, 9, 3, MUSTARD, 'v'], [47, 54, -3, 9, 3, WHITE, 'v'], [54, 66, -2, 8, 2, CREAM],
  [41, 56, -41, -33, 2, CREAM], [56, 72, -44, -33, 6, GREY, 'u'], [58, 70, -33, -12, 7, WHITE, 'v'], [72, 82, -41, -32, 2, MUSTARD],
  [82, 95, -42, -24, 7, GREY, 'v'], [84, 95, -24, -12, 6, TAUPE, 'v'], [95, 106, -40, -30, 3, MUSTARD],
  [40, 68, 17, 46, 1, WHITE], // socle des bureaux et commerces
  [108, 124, -36, -22, 0, WHITE], // pavillon bas de l'angle sud-est
];

// Îlot du rond-point, côté immeubles crème : [u0, u1, v0, v1, hauteur, loggias].
const NORTH = [
  [62, 72, 141, 158, 31, 2], [72, 83, 143, 156, 28], [83, 100, 141, 153, 31, 2], [100, 118, 140, 152, 29, 3],
  [118, 130, 137, 151, 19], [119, 129, 122, 137, 15],
  [27, 43, 103, 117, 28, 3], [27, 43, 93, 103, 22], [27, 43, 79, 93, 26, 2],
  [55, 73, 79, 96, 24.6, 3], [85, 104, 79, 95, 14.9, 3], [103, 112, 107, 120, 8], [116, 128, 99, 119, 10], [119, 127, 91, 98, 6],
  [56, 66, 100, 116, 4.5], [75, 87, 112, 124, 4.5],
];

/** Bloc de bureaux à lames dorées sur rez vitré, coiffé de deux volumes blancs décalés (43 m). */
function corner(shape, volumes, ground) {
  const ring = [[22, 117], [41, 117], [41, 136], [47, 144], [62, 147], [62, 158], [39, 160], [30, 148], [22, 141]];
  const foot = [[24, 119], [40, 119], [40, 137], [46, 146], [62, 149], [62, 156], [40, 157], [31, 146], [24, 140]];
  for (const side of sides(foot)) {
    pane(shape, side, [0, side.length], ground - 1.5, ground + 8, SHOP);
    for (let s = 0.2; s < side.length; s += 4) pane(shape, side, [s, s + 0.5], ground - 1.5, ground + 8, CREAM, 0.25);
  }
  const low = ground + 8;
  const high = ground + 27;
  for (const side of sides(ring)) {
    pane(shape, side, [0, side.length], low, high, GOLD);
    const p = (s, out) => at(side.point(s, out), low);
    shape.quad(p(0, -2), p(side.length, -2), p(side.length, 0), p(0, 0), CREAM); // sous-face
    for (let h = low; h + 2.5 < high; h += 3.1) {
      pane(shape, side, [0.3, side.length - 0.3], h + 0.5, h + 2.6, GLASS, 0.06);
      // Lames verticales devant une travée sur deux.
      for (let s = 0.5; s + 1.8 < side.length; s += 3.6) pane(shape, side, [s, s + 1.8], h + 0.3, h + 2.9, GOLD, 0.3, ['ribs', 0.6]);
    }
  }
  flat(shape, ring, high, GRAVEL);
  const towers = [
    [[[24, 118], [42, 120], [42, 137], [33, 147], [24, 140]], 43],
    [[[45, 147], [61, 149], [61, 157], [43, 159]], 38],
  ];
  for (const [plan, height] of towers) {
    building(shape, volumes, { ring: plan, ground, top: ground + height, color: WHITE, step: 3.2, from: 28.2 });
    sides(plan).forEach((side) => {
      for (let h = ground + 31.3; h < ground + height; h += FLOOR) balcony(shape, side, [-0.4, side.length + 0.4], h, 1.1);
    });
    for (const side of sides(plan)) pane(shape, side, [1, side.length - 1], high, ground + 28.2, SHOP, -0.8);
  }
}

/** Résidence de 35 m : socle de pierre claire, étages en porte-à-faux à bardage nervuré, balcons au sud. */
function residence(shape, ground) {
  const ring = box(-58, -35, -38, 7);
  const base = box(-57, -36, -36, 6);
  sides(base).forEach((side, k) => {
    pane(shape, side, [0, side.length], ground - 1.5, ground + 7.5, CREAM);
    if (k < 2) pane(shape, side, [0.6, k ? side.length * 0.35 : side.length - 0.6], ground, ground + 7, SHOP, 0.07);
    for (let s = 1.5; s + 2 < side.length; s += 4) pane(shape, side, [s, s + 2.2], ground + 4.4, ground + 5.8, GLASS, 0.1);
  });
  sides(ring).forEach((side, k) => {
    pane(shape, side, [0, side.length], ground + 7.5, ground + 35, METAL, 0, ['ribs', 1.4]);
    for (let h = ground + 8.2; h < ground + 33; h += 2.95) {
      pane(shape, side, [0, side.length], h - 0.35, h, WHITE, 0.12);
      for (let s = 1; s + 1.8 < side.length; s += 3.1) pane(shape, side, [s, s + 1.6], h + 0.7, h + 2.1, GLASS, 0.08);
      // Balcons empilés à l'angle sud-est, en alternance d'un étage à l'autre.
      const odd = Math.round((h - ground) / 2.95) % 2;
      if (k === 0) balcony(shape, side, [side.length - 9 - odd * 2, side.length], h, 1.5);
      if (k === 1) balcony(shape, side, [0, 8 + odd * 3], h, 1.5);
    }
  });
  flat(shape, ring, ground + 35, GRAVEL);
  flat(shape, ring.toReversed(), ground + 7.5, CREAM);
  building(shape, [], { ring: box(-54, -45, -28, 0), ground, top: ground + 37.5, color: GREY, from: 35, step: 40 });
}

// Odyssée Rive Gauche : [contour, hauteur]. Hauteurs estimées d'après photos (absentes de la BD TOPO).
const ODYSSEE = [
  [box(-97, -72, -86, -60), 30],
  [box(-56, -35, -94, -58), 33],
  [[[-97, -119], [-83, -126], [-72, -131], [-72, -101], [-97, -101]], 27],
  [[[-55, -136], [-41, -150], [-37, -150], [-36, -102], [-55, -102]], 30],
];

/** Plot blanc à balcons filants décalés d'un étage à l'autre, les deux derniers niveaux en retrait. */
function plot(shape, [ring, height], ground) {
  const centre = [0, 1].map((i) => ring.reduce((sum, p) => sum + p[i], 0) / ring.length);
  const inset = (by) => ring.map((p) => p.map((x, i) => x - Math.sign(x - centre[i]) * by));
  const body = inset(1.6);
  const attic = ground + height - 6;
  for (const [plan, low, high] of [[body, ground - 1.5, attic], [inset(3.8), attic, ground + height]]) {
    sides(plan).forEach((side) => {
      pane(shape, side, [0, side.length], low, high, WHITE);
      for (let h = Math.max(low, ground + 0.2); h + 2.5 < high; h += FLOOR) {
        for (let s = 0.8; s + 3 < side.length; s += 4) pane(shape, side, [s, s + 2.8], h + 0.2, h + 2.4, GLASS, 0.07);
      }
    });
    flat(shape, plan, high, GRAVEL);
  }
  sides(body).forEach((side, k) => {
    for (let n = 0, h = ground + BASE; h <= attic + 0.1; n += 1, h += FLOOR) {
      const cut = side.length * ((n + k) % 3) * 0.12;
      balcony(shape, side, [cut - 1, side.length * 0.76 + cut + 1], Math.min(h, attic), (n + k) % 2 ? 2.2 : 1.5);
    }
  });
  // Arbres en terrasse, aux angles des retraits.
  for (const [u, v] of inset(3)) tree(shape, [u, v], attic);
  for (const [u, v] of inset(5.5).slice(1, 3)) tree(shape, [u, v], ground + height);
}

/** Petit arbre en pot : quatre pans en pointe. */
function tree(shape, [u, v], h) {
  const ring = box(u - 1, u + 1, v - 1, v + 1);
  const tip = at([u, v], h + 3);
  ring.forEach((p, i) => shape.quad(at(p, h + 0.6), at(ring[(i + 1) % 4], h + 0.6), tip, tip, LEAF));
}

/** Pavillon bas aux bandeaux blancs courbes et parement de bois (14,5 m). */
function pavilion(shape, ground) {
  const ring = [[-114, -94], [-113, -83], [-113, -61], [-114, -58], [-118, -55], [-144, -41], [-149, -39], [-152, -40],
    [-152, -56], [-133, -70], [-131, -77], [-129, -91], [-128, -93], [-120, -96], [-116, -98]];
  if (THREE.ShapeUtils.isClockWise(ring.map((p) => new THREE.Vector2(...p)))) ring.reverse();
  for (const side of sides(ring)) {
    const span = [0, side.length];
    pane(shape, side, span, ground - 1.5, ground + 4.5, WHITE);
    pane(shape, side, span, ground + 0.3, ground + 3.4, SHOP, 0.07);
    pane(shape, side, span, ground + 4.5, ground + 11, WOOD, 0, ['ribs', 0.9]);
    balcony(shape, side, span, ground + 4.8, 1.3);
    pane(shape, side, span, ground + 11, ground + 12.4, WHITE, 0.5);
  }
  flat(shape, ring, ground + 11.6, '#9a7a72');
  const up = [[-148, -44], [-148, -54], [-131, -67], [-126, -90], [-117, -93], [-117, -62], [-124, -56]];
  building(shape, [], { ring: up, ground, top: ground + 14.5, color: WHITE, from: 11.6, step: 4, roof: '#9a7a72' });
}

export function build() {
  const shape = new Facets({ glow: 0.12 });
  const volumes = [];
  for (const [u0, u1, v0, v1, floors, color, axis] of SO_WOOD) {
    volumes.push({ ring: box(u0, u1, v0, v1), ground: 11.4, top: 11.4 + BASE + floors * FLOOR, color, axis,
      step: 3.8, loggia: floors > 3 ? 4 : 0, shop: v1 > 55 || u0 < 30 });
  }
  for (const [u0, u1, v0, v1, height, loggia] of NORTH) {
    volumes.push({ ring: box(u0, u1, v0, v1), ground: 11.5, top: 11.5 + height, color: CREAM, loggia });
  }
  for (const v of volumes) building(shape, volumes, v);
  corner(shape, volumes, 11.8);
  residence(shape, 12);
  for (const one of ODYSSEE) plot(shape, one, 12.3);
  // Socle bas reliant les deux plots côté avenue (8,9 m).
  building(shape, [], { ring: box(-55, -39, -102, -94), ground: 12.5, top: 21.4, color: CREAM });
  pavilion(shape, 12);
  const group = new THREE.Group();
  group.add(shape.mesh());
  return group;
}
