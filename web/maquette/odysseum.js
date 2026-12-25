// Odysseum : la rue commerçante haute, ses auvents blancs et ses rotondes, et le cinéma voisin.
// Plan et altitudes mesurés sur le LiDAR HD et l'orthophoto de l'IGN ; façades et auvents d'après photos.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const PLACE = [360, 730]; // origine du groupe, même repère que les contours
const TURN = (12.5 * Math.PI) / 180;

const WHITE = '#f1ede2';
const ROOF = '#e8e2d2';
const SOFFIT = '#e6e0d2';
const WALL = '#d8d5cc';
const PAVING = '#ded3bd';
const DARK = '#4b4f55';
const GLASS = '#a9c9d8';
const TOWER = '#76a9ae';
const GOLD = '#cdb46a';
const METAL = '#b3bbc2';
const WATER = '#58a9d6';
const RED = '#d9584a';

const BASE = 22; // pieds, sous le terrain (23 à 26 m)
const GROUND = 23.3;
const DECK = 29.6; // la rue haute
const SOFFIT_AT = 35.1;
const ROOF_AT = 36.1;
const RING_AT = 37.6;
const INSET = 2.4; // débord des auvents devant les vitrines
const BAY = 5.5; // travée des vitrines

// Rotondes et auvent sud : centre, rayon extérieur, rayon du vide.
const WEST = { c: [244.5, 742.5], out: 34, in: 16.5 };
const EAST = { c: [470, 792.5], out: 28.5, in: 14 };
const DISC = { c: [425.7, 707], out: 14.5, in: 4 };
const GAP = [155, 241]; // ouverture de la rotonde ouest, côté entrée (degrés depuis l'est)
const CAROUSEL = [-38, 710.8];

// Toitures blanches de la rue, contour relevé sur l'orthophoto : [est − 774000, nord − 6278000].
const ROOFS = [
  [[272, 770.5], [290, 776.2], [315, 785], [340, 793], [365, 798], [390, 802], [415, 805], [439, 807], [441, 792], [415, 790.5], [390, 787.5], [365, 785.5], [340, 782], [315, 774.5], [300, 768], [275, 757.5]],
  [[352, 765], [390, 778.8], [415, 785], [441.2, 787], [443, 774.5], [420, 767.5], [390, 763.8], [355, 756.2]],
  [[357.5, 730.5], [377.5, 733], [390, 738], [407.5, 747.5], [427.5, 761.2], [443.8, 773.8], [451.2, 767], [432.5, 748.8], [415, 735], [390, 723], [358, 716.2]],
  [[270.8, 720], [290, 713.8], [315, 708.8], [340, 706.2], [365, 708.8], [390, 715], [415, 727.5], [440, 746.2], [457.5, 763.8], [479.5, 746.2], [460, 727.5], [440, 711.2], [415, 692.5], [390, 682], [365, 676.2], [340, 675], [315, 678], [290, 683.8], [260.5, 691.2]],
  [[279, 756.2], [301.2, 757], [293, 741.2], [279, 741.2]],
  [[278, 738], [293, 737.5], [290, 723.8], [276.5, 727.5]],
];
// Cinéma en éventail : [contour, altitude du toit].
const CINEMA = [
  [[[-99.6, 802], [-33.2, 821.6], [-45.2, 774.4], [-64.4, 768]], 37.6],
  [[[-122.8, 794], [-102.8, 800.4], [-64.4, 768], [-95.6, 750.4]], 34.9],
  [[[-145.6, 803.2], [-114, 836.4], [-106.8, 811.2], [-126, 792], [-132, 792.8]], 34.7],
  [[[-114, 836.4], [-92.8, 845.2], [-83.2, 820], [-82.8, 808], [-102.8, 800.4], [-106.8, 811.2]], 34.9],
  [[[-88.4, 845.2], [-64.8, 851.2], [-57.6, 826.8], [-81.2, 820.4]], 37.5],
  [[[-60.8, 854.4], [-40.8, 857.6], [-34.4, 832.8], [-50, 826.8], [-50.8, 817.2], [-57.6, 826.8]], 37.5],
  [[[-40.8, 857.6], [-32.8, 857.2], [4.8, 845.2], [-2.4, 826], [-34.4, 832.8]], 36],
  [[[-29.2, 820.4], [-8.8, 815.2], [-8, 775.2], [-13.6, 774], [-43.6, 781.2]], 35.1],
  [[[-83.2, 820], [-57.6, 826.8], [-50.8, 817.2], [-33.2, 821.6], [-99.6, 802], [-82.8, 808]], 35.2],
];
// Dalle haute, entre les deux rotondes.
const DECK_SOUTH = [[257.5, 705], [262.5, 690], [290, 683], [315, 677.5], [340, 674.5], [365, 675.5], [390, 681.2], [415, 691.2], [440, 710], [460, 727.5], [479.5, 746.2]];
const DECK_NORTH = [[441.2, 807.5], [415, 805.5], [365, 798.8], [315, 786.2], [272, 772.5]];
const SQUARE = [[303.8, 723.8], [306.2, 735], [312.5, 747.5], [322.5, 757.5], [336.2, 760], [343.8, 740], [347, 723], [315, 723]];
const POOL = [[342, 725], [348, 726.2], [338, 755], [332, 755]];
const PARASOLS = [[338, 763.8], [341.5, 761.5], [344.5, 758.5], [339.5, 758], [345.5, 753.8], [348, 750], [350.5, 745.5], [351.5, 740.5], [352.5, 735.5], [352.5, 730], [352, 725], [351.2, 720], [345.5, 716], [349, 715], [343, 714]];
const PARKING = [[371.5, 674.5], [391.5, 679], [415, 688.5], [424, 694.5], [432.5, 696], [439.5, 706], [467, 730], [487.5, 710.5], [536.5, 727], [512, 799], [501, 795.5], [498, 806.5], [520, 814], [523.5, 802.5], [520, 801.5], [568.5, 656.5], [547.5, 649], [543.5, 660], [399.5, 612]];
const SLIVER = [[265, 676.5], [283.5, 683], [321, 674.5], [288, 679.5], [265.5, 672.5]];

const local = ([x, y]) => {
  const [dx, dy] = [x - PLACE[0], y - PLACE[1]];
  return [dx * Math.cos(TURN) + dy * Math.sin(TURN), dy * Math.cos(TURN) - dx * Math.sin(TURN)];
};
const at = (p, h) => {
  const [u, v] = local(p);
  return [u, h, -v];
};
const polar = ([x, y], r, deg) => [x + r * Math.cos((deg * Math.PI) / 180), y + r * Math.sin((deg * Math.PI) / 180)];
const arc = (c, r, from, to, step = 7.5) => {
  const n = Math.max(2, Math.ceil(Math.abs(to - from) / step));
  return Array.from({ length: n + 1 }, (_, i) => polar(c, r, from + ((to - from) * i) / n));
};
const far = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const area = (ring) => ring.reduce((s, p, i) => s + p[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * p[1], 0) / 2;
const ccw = (ring) => (area(ring) > 0 ? ring : [...ring].reverse());

/** Triangle seul : le second triangle du quadrilatère est retiré. */
function tri(shape, a, b, c, color) {
  shape.quad(a, b, c, a, color);
  shape.points.length -= 9;
  shape.colors.length -= 9;
  shape.uvs.length -= 6;
}

/** Dalle horizontale, percée de `holes` ; vue de dessous si `under`. */
function slab(shape, ring, h, color, holes = [], under = false) {
  const flat = (r) => r.map(([x, y]) => new THREE.Vector2(x, y));
  const outer = flat(ccw(ring));
  const inner = holes.map((r) => flat(ccw(r).slice().reverse()));
  const all = [...outer, ...inner.flat()];
  for (const face of THREE.ShapeUtils.triangulateShape(outer, inner)) {
    const [a, b, c] = face.map((i) => at([all[i].x, all[i].y], h));
    const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 0;
    if (up === under) tri(shape, a, c, b, color);
    else tri(shape, a, b, c, color);
  }
}

/** Mur entre deux points ; sa face regarde à droite en allant de a vers b. */
const wall = (shape, a, b, low, high, color) => shape.quad(at(a, low), at(b, low), at(b, high), at(a, high), color);

/** Tour d'un contour, tourné vers l'extérieur (vers l'intérieur si `inward`). */
function sides(shape, ring, low, high, color, inward = false) {
  const r = inward ? [...ccw(ring)].reverse() : ccw(ring);
  r.forEach((a, i) => wall(shape, a, r[(i + 1) % r.length], low, high, color));
}

/** Vitrines le long d'une ligne : travées vitrées séparées par des trumeaux, bandeau au-dessus. */
function shopfront(walls, glass, line, low, high) {
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [a, b] = [line[i], line[i + 1]];
    const length = far(a, b);
    const n = Math.max(1, Math.round(length / BAY));
    const pier = Math.min(0.3, 0.35 / (length / n));
    for (let k = 0; k < n; k += 1) {
      const p = (t) => lerp(a, b, (k + t) / n);
      wall(walls, p(0), p(pier), low, high - 1.2, WALL);
      wall(glass, p(pier), p(1), low, high - 1.2, GLASS);
    }
    wall(walls, a, b, high - 1.2, high, DARK);
  }
}

/** Contour rentré de `d` mètres. */
function inset(ring, d) {
  const r = ccw(ring);
  return r.map((p, i) => {
    const [a, b] = [r[(i + r.length - 1) % r.length], r[(i + 1) % r.length]];
    const normal = (s, t) => [-(t[1] - s[1]) / far(s, t), (t[0] - s[0]) / far(s, t)];
    const [m, n] = [normal(a, p), normal(p, b)];
    const k = d / Math.max(0.5, 1 + m[0] * n[0] + m[1] * n[1]);
    return [p[0] + (m[0] + n[0]) * k, p[1] + (m[1] + n[1]) * k];
  });
}

/** Poteau fin et sombre. */
const post = (walls, p, low, high, wide = 0.35, color = DARK) => walls.beam(at(p, low), at(p, high), wide, wide, color);

/** Aile de boutiques sous son auvent blanc débordant. */
function gallery(walls, glass, ring) {
  const outer = ccw(ring);
  const inner = inset(outer, INSET);
  slab(walls, outer, ROOF_AT, ROOF);
  slab(walls, inset(outer, 1.6), ROOF_AT + 0.25, '#dcd5c3'); // lanterneau plat central
  sides(walls, inset(outer, 1.6), ROOF_AT, ROOF_AT + 0.25, WHITE);
  sides(walls, outer, SOFFIT_AT, ROOF_AT + 0.1, WHITE);
  slab(walls, outer, SOFFIT_AT, SOFFIT, [], true);
  shopfront(walls, glass, [...inner, inner[0]], DECK, SOFFIT_AT);
  let run = 0;
  outer.forEach((a, i) => {
    const b = outer[(i + 1) % outer.length];
    for (run += far(a, b); run > 13; run -= 13) {
      const t = 1 - (run - 13) / far(a, b);
      post(walls, lerp(inner[i], a, 0.7).map((x, j) => x + (lerp(inner[(i + 1) % outer.length], b, 0.7)[j] - x) * t), DECK, SOFFIT_AT);
    }
  });
}

/** Rotonde : couronne blanche entre les angles `from` et `to`, vitrines dehors et dedans. */
function rotunda(walls, glass, { c, out, in: hole }, from, to) {
  const rim = arc(c, out, from, to);
  const eye = arc(c, hole, from, to);
  const mid = arc(c, (out + hole) / 2, from, to);
  for (let i = 0; i + 1 < rim.length; i += 1) {
    const band = (a, b, h0, h1, color) => walls.quad(at(a[i], h0), at(a[i + 1], h0), at(b[i + 1], h1), at(b[i], h1), color);
    band(rim, mid, RING_AT - 0.5, RING_AT, ROOF);
    band(mid, eye, RING_AT, RING_AT - 0.5, ROOF);
    band(rim, rim, SOFFIT_AT, RING_AT - 0.5, WHITE);
    band(rim, rim, SOFFIT_AT - 0.5, SOFFIT_AT, METAL);
    wall(walls, eye[i + 1], eye[i], SOFFIT_AT, RING_AT - 0.5, WHITE);
    band(mid, rim, SOFFIT_AT - 0.5, SOFFIT_AT - 0.5, SOFFIT);
    band(eye, mid, SOFFIT_AT - 0.5, SOFFIT_AT - 0.5, SOFFIT);
  }
  shopfront(walls, glass, arc(c, out - INSET, from, to, 15), DECK, SOFFIT_AT - 0.5);
  shopfront(walls, glass, arc(c, hole + INSET, to, from, 15), DECK, SOFFIT_AT - 0.5);
  if (to - from < 360) {
    for (const [a, way] of [[from, 1], [to, -1]]) {
      const ends = [polar(c, hole, a), polar(c, out, a)];
      const [p, q] = way > 0 ? ends : ends.reverse();
      wall(walls, p, q, SOFFIT_AT - 0.5, RING_AT - 0.5, WHITE);
      wall(walls, ...(way > 0 ? [polar(c, hole + INSET, a), polar(c, out - INSET, a)] : [polar(c, out - INSET, a), polar(c, hole + INSET, a)]), DECK, SOFFIT_AT - 0.5, WALL);
    }
  }
  for (let a = from + 5; a < to; a += 24) {
    post(walls, polar(c, out - 0.8, a), DECK, SOFFIT_AT);
    post(walls, polar(c, hole + 0.8, a), DECK, SOFFIT_AT);
  }
}

/** La dalle haute, son rez-de-chaussée et la place creusée avec son bassin. */
function deck(walls, glass) {
  const ring = [
    ...arc(WEST.c, WEST.out - 1, GAP[1], 285), ...DECK_SOUTH,
    ...arc(EAST.c, EAST.out - 1, -50, 130), ...DECK_NORTH,
    ...arc(WEST.c, WEST.out - 1, 75, GAP[0]),
  ];
  const court = arc(WEST.c, 12, 0, 345, 15);
  const well = arc(EAST.c, EAST.in, 0, 345, 15);
  slab(walls, ring, DECK, PAVING, [SQUARE, court, well]);
  sides(walls, ring, BASE, DECK - 1.4, WALL);
  sides(walls, ring, DECK - 1.4, DECK, WHITE);
  for (const [hole, floor] of [[SQUARE, GROUND + 0.1], [court, 27.3], [well, GROUND + 0.1]]) {
    slab(walls, hole, floor, PAVING);
    sides(walls, hole, DECK - 0.6, DECK, WHITE, true);
    const line = [...ccw(hole)].reverse();
    shopfront(walls, glass, [...line, line[0]], floor, DECK - 0.6);
    sides(glass, hole, DECK, DECK + 1, '#a9c4cc', true); // garde-corps vitré
  }
  slab(walls, PARKING, 29.3, '#a7a9aa'); // parking sur dalle, à la suite de la rue haute
  slab(walls, SLIVER, 29.3, PAVING);
  slab(walls, POOL, 26.5, WATER);
  sides(walls, POOL, GROUND, 26.5, WALL);
  PARASOLS.forEach((p, i) => parasol(walls, p, i % 3 ? WHITE : '#d8c3a0'));
  // Arbre du patio ouest et palmiers de la place.
  for (const p of [WEST.c, [318, 758], [320, 752], [321, 745]]) palm(walls, p, p === WEST.c ? 27.3 : GROUND);
}

function parasol(walls, p, color) {
  const rim = arc(p, 2, 0, 360, 60);
  for (let i = 0; i < 6; i += 1) tri(walls, at(rim[i], DECK + 2.3), at(rim[i + 1], DECK + 2.3), at(p, DECK + 3), color);
  post(walls, p, DECK, DECK + 2.6, 0.12);
}

function palm(walls, p, floor) {
  post(walls, p, floor, floor + 6, 0.4, '#8a7258');
  for (let a = 0; a < 360; a += 51) {
    tri(walls, at(p, floor + 6), at(polar(p, 2.8, a - 14), floor + 5.6), at(polar(p, 2.8, a + 14), floor + 5.6), '#6f9a4e');
    tri(walls, at(p, floor + 7), at(polar(p, 2.8, a - 14), floor + 5.6), at(polar(p, 2.8, a + 14), floor + 5.6), '#7fa85a');
  }
}

/** Trois faisceaux obliques dans le vide de la rotonde est. */
function braces(walls) {
  for (const a of [20, 140, 260]) walls.beam(at(polar(EAST.c, 2, a + 90), GROUND), at(polar(EAST.c, EAST.in - 0.5, a), SOFFIT_AT), 1.4, 0.5, METAL);
  for (const a of arc(EAST.c, EAST.in + 0.3, 0, 330, 30)) post(walls, a, GROUND, SOFFIT_AT, 0.45, METAL);
}

/** Auvent sud : grand disque en soucoupe, percé, sur poteaux sombres. */
function disc(walls) {
  const { c, out, in: hole } = DISC;
  const rings = [[hole, 36.7], [8, 38], [out, 37]].map(([r, h]) => arc(c, r, 0, 360, 10).map((p) => at(p, h)));
  const low = [[hole, 36.4], [8, 36.4], [out, 36.6]].map(([r, h]) => arc(c, r, 0, 360, 10).map((p) => at(p, h)));
  for (let i = 0; i < 36; i += 1) {
    const band = (a, b, color) => walls.quad(a[i], a[i + 1], b[i + 1], b[i], color);
    band(rings[1], rings[0], ROOF);
    band(rings[2], rings[1], ROOF);
    band(low[2], rings[2], WHITE);
    band(low[1], low[2], SOFFIT);
    band(low[0], low[1], SOFFIT);
    band(rings[0], low[0], DARK);
  }
  for (let a = 15; a < 360; a += 45) post(walls, polar(c, 10, a), DECK, 36.5);
}

/** Entrée ouest : auvent arrondi à colonnes dorées, deux tambours vitrés et les escaliers. */
function entrance(walls, glass) {
  const { c, out } = WEST;
  const middle = (GAP[0] + GAP[1]) / 2;
  const front = arc(c, out - 2, GAP[0] + 14, GAP[1] - 14, 6);
  const back = arc(c, out - 9, GAP[0] + 14, GAP[1] - 14, 6);
  for (let i = 0; i + 1 < front.length; i += 1) {
    wall(walls, front[i], front[i + 1], 28, 30.2, WHITE);
    wall(glass, front[i], front[i + 1], 30.2, 31.2, '#a9c4cc');
    walls.quad(at(back[i], 30.2), at(front[i], 30.2), at(front[i + 1], 30.2), at(back[i + 1], 30.2), PAVING);
    walls.quad(at(front[i], 28), at(back[i], 28), at(back[i + 1], 28), at(front[i + 1], 28), SOFFIT);
  }
  wall(walls, back[0], front[0], 28, 30.2, WHITE);
  wall(walls, front.at(-1), back.at(-1), 28, 30.2, WHITE);
  shopfront(walls, glass, arc(c, out - 10, GAP[0], GAP[1], 17), BASE + 1.3, DECK);
  for (let a = GAP[0] + 18; a < GAP[1] - 16; a += 10) post(walls, polar(c, out - 3.5, a), BASE, 28, 0.8, GOLD);
  for (const side of [-1, 1]) {
    const a = middle + side * 33;
    const drum = (r) => arc(polar(c, out - 4, a), r, 0, 360, 30).slice(0, -1);
    sides(glass, drum(4), BASE, 38, TOWER);
    sides(walls, drum(4.3), 38, 39.2, WHITE);
    slab(walls, drum(4.3), 39.2, ROOF);
    for (const h of [28.5, 33]) sides(walls, drum(4.1), h, h + 0.25, METAL);
    // Volée de marches, du parvis à la rue haute.
    const foot = polar(c, out + 8, a + side * 13);
    const head = polar(c, out - 3, a + side * 17);
    const way = [(head[0] - foot[0]) / far(foot, head), (head[1] - foot[1]) / far(foot, head)];
    const step = (k, s) => {
      const p = lerp(foot, head, k / 14);
      return [p[0] - way[1] * s, p[1] + way[0] * s];
    };
    for (let k = 0; k < 14; k += 1) {
      const [low, high] = [GROUND + ((DECK - GROUND) * k) / 14, GROUND + ((DECK - GROUND) * (k + 1)) / 14];
      wall(walls, step(k, 2.2), step(k, -2.2), low, high, WALL);
      walls.quad(at(step(k, 2.2), high), at(step(k, -2.2), high), at(step(k + 1, -2.2), high), at(step(k + 1, 2.2), high), PAVING);
      wall(walls, step(k, -2.2), step(k + 1, -2.2), BASE, high, WHITE);
      wall(walls, step(k + 1, 2.2), step(k, 2.2), BASE, high, WHITE);
    }
  }
}

/** Cinéma : volumes en éventail autour du hall triangulaire à liseré blanc. */
function cinema(walls, glass) {
  CINEMA.forEach(([ring, top], i) => {
    const r = ccw(ring);
    slab(walls, r, top, i ? '#a9adb0' : '#989ca0');
    sides(walls, r, BASE + 2, top - 0.8, i % 2 ? '#cfd2d4' : '#dfddd6');
    sides(walls, r, top - 0.8, top + (i ? 0.2 : 0.7), i ? METAL : WHITE);
    r.forEach((a, k) => {
      const b = r[(k + 1) % r.length];
      const south = (b[0] - a[0]) / far(a, b);
      if (south < 0.35 || (i !== 0 && i !== 1 && i !== 7)) return;
      const out = [((b[1] - a[1]) / far(a, b)) * 0.15, (-(b[0] - a[0]) / far(a, b)) * 0.15];
      const [p, q] = [a, b].map(([x, y]) => [x + out[0], y + out[1]]);
      shopfront(walls, glass, [p, q], 25.9, i ? 31 : 34);
    });
  });
}

/** Manège du parvis : toit conique à fuseaux rouges et blancs. */
function carousel(walls) {
  const rim = arc(CAROUSEL, 6, 0, 360, 22.5);
  for (let i = 0; i < 16; i += 1) {
    const color = i % 2 ? WHITE : RED;
    tri(walls, at(rim[i], 30.2), at(rim[i + 1], 30.2), at(CAROUSEL, 33.6), color);
    wall(walls, rim[i], rim[i + 1], 29.5, 30.2, i % 2 ? RED : WHITE);
    if (i % 2 === 0) post(walls, rim[i], 25, 29.6, 0.18, GOLD);
  }
}

export function build() {
  const walls = new Facets({ glow: 0.3 });
  const glass = new Facets({ glow: 0.8 });
  deck(walls, glass);
  for (const ring of ROOFS) gallery(walls, glass, ring);
  rotunda(walls, glass, WEST, GAP[1] - 360, GAP[0]);
  rotunda(walls, glass, EAST, 0, 360);
  braces(walls);
  disc(walls);
  entrance(walls, glass);
  cinema(walls, glass);
  carousel(walls);
  const group = new THREE.Group();
  group.add(walls.mesh(), glass.mesh());
  return group;
}
