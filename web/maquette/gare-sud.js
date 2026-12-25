// Gare Montpellier Sud de France (Marc Mimram, 2018) : un pont habité au-dessus des voies, sous 115 palmes de béton.
// Toit et dalle mesurés sur le LiDAR HD de l'IGN ; murs, piles et escaliers d'après les plans de l'architecte.
// Repère : u vers le parvis (sud-est), en travers des voies ; v vers le nord-est, le long des voies ; h altitude.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets, panel } from './monuments.js';

const SHELL = '#f2f1ec';
const SOFFIT = '#e3e2dc';
const CONCRETE = '#c6c4bd';
const PAVING = '#e4ddcf';
const ASPHALT = '#8b8c8f';
const STEEL = '#a9afb3';
const DARK = '#5c6268';
const CLADDING = '#d3d5d2';
const RAIL_GLASS = '#d9e4e2';
const GLASS = ['#b3c8cb', '#c1d2d2', '#a8bfc4'];

// Couverture : cinq travées de voûtes, vingt-trois palmes chacune.
const BAY = 19.5;
const PALM = 2.46;
const PALMS = 23;
const AXIS = -0.5; // v de l'axe du toit
const SIDE = (PALMS * PALM) / 2;
const END = 2.5 * BAY;
const SPRING = 0.95; // naissance de la voûte, en part de la demi-travée
const EAVE = { u: 56, w: 34.1 };
const FOLD = 0.55; // demi-hauteur des plis
// Altitude moyenne de la voûte centrale à la clé, de l'axe vers la rive : [distance, altitude].
const CROWN = [[0, 41.35], [8, 41.05], [13.5, 40.65], [17.5, 40.2], [19.5, 39.75], [21.5, 39.1], [23.5, 38.2], [25.5, 37.5], [27.5, 36.4], [SIDE, 35.7]];
const HOLES = [[0.11, 0.2], [0.29, 0.38], [0.62, 0.71], [0.8, 0.89]]; // rangs de jours, en part de palme
const SOLID = [[0, 0.11], [0.2, 0.29], [0.38, 0.5], [0.5, 0.62], [0.71, 0.8], [0.89, 1]];
const PLAIN = [[0, 0.25], [0.25, 0.5], [0.5, 0.75], [0.75, 1]];
const STEPS = 11; // facettes d'une palme, dans la portée

const FLOOR = 28.55;
const PORTICOES = [-2.5, -1.5, -0.5, 0.5, 1.5].map((i) => i * BAY);
const COLUMNS = [-27.6, 8.4, 26.4];
const FRONT_COLUMNS = [-27.6, -18.6, -9.6, -0.6, 8.4, 17.4, 26.4];
const PILE_ROWS = [-48.3, -27.8, -9.5, 8.8, 29.3];
const PILES = [-52.6, -27.6, -9.6, 8.4, 26.4];

// Dalle : [u, u, v, v, revêtement], autour des trois trémies et du vide des escaliers.
const SLAB = [
  [-61.3, -16, -54.2, -47.4, PAVING], [-61.3, -16, -47.4, -40.6, ASPHALT], [-61.3, -16, -40.6, -19, PAVING],
  [-16, 31, -54.2, -34, ASPHALT], [-16, 31, -34, -19, PAVING], [31, 37.1, -54.2, -19, PAVING],
  [-61.3, 37.1, -19, 14.4, PAVING], [-61.3, 37.1, 24, 32.1, PAVING],
  [-61.3, -43.7, 14.4, 24, PAVING], [-29.6, -19.3, 14.4, 24, PAVING], [-0.1, 10.2, 14.4, 24, PAVING], [24.3, 37.1, 14.4, 24, PAVING],
  [37.1, 51.6, -19, -9.6, PAVING], [48.2, 51.6, -9.6, 32.1, PAVING], [37.1, 48.2, 24.3, 32.1, PAVING],
];
const WELLS = [[-43.7, -29.6], [-19.3, -0.1], [10.2, 24.3]];
const PLATFORMS = [[-42.6, -32.8], [-15.2, -3], [14.8, 24.2]];
const TRACKS = [-30.9, -23.7, -17.1, -1.1, 5.4, 12.8];
const PLATFORM = 20.68;
const RAILHEAD = 20.2;

const at = (u, v, h) => [u, h, -v];
const lerp = (a, b, t) => a + (b - a) * t;

function table(list, x) {
  const i = Math.max(1, list.findIndex(([d]) => d >= x));
  const [[x0, y0], [x1, y1]] = [list[i - 1], list[i]];
  return lerp(y0, y1, Math.min(1, (x - x0) / (x1 - x0)));
}

/** Le toit entier est bombé dans sa longueur. */
const sag = (u) => 0.00055 * u * u;
const valley = (u, v) => 38.2 - 3 * ((v - AXIS) / SIDE) ** 2 - sag(u);

/** Voûte sans ses plis ; `s` va de −1 à 1 d'une noue à l'autre. */
function vault(bay, s, v) {
  const u = bay * BAY + (s * BAY) / 2;
  const low = valley(0, v);
  return low + (table(CROWN, Math.min(SIDE, Math.abs(v - AXIS))) - low) * (1 - s * s) - sag(u);
}

function palm(shape, bay, index) {
  const plain = index === 0 || index === PALMS - 1;
  const start = AXIS - SIDE + index * PALM;
  const spot = (i, k) => {
    const s = lerp(-SPRING, SPRING, i / STEPS);
    const v = start + k * PALM;
    const calm = Math.min(1, (SIDE - Math.abs(v - AXIS)) / PALM); // les plis meurent en rive
    const fold = -Math.cos(2 * Math.PI * k) * FOLD * calm * (1 - 0.7 * s * s);
    return at(bay * BAY + (s * BAY) / 2, v, vault(bay, s, v) + fold);
  };
  const strip = (i, j, [a, b]) => shape.quad(spot(i, a), spot(j, a), spot(j, b), spot(i, b), SHELL);
  for (let i = 0; i < STEPS; i += 1) {
    for (const band of plain ? PLAIN : SOLID) strip(i, i + 1, band);
    if (plain) continue;
    HOLES.forEach((band, row) => {
      if (i === 0 || i === STEPS - 1) strip(i, i + 1, band);
      else strip(i + (row % 2) * 0.5, i + (row % 2) * 0.5 + 0.48, band);
    });
  }
}

/** Profil constant [décalage, hauteur], tiré le long d'une ligne de points [u, v, h]. */
function extrude(shape, line, profile, color) {
  for (let i = 0; i + 1 < line.length; i += 1) {
    const [a, b] = [line[i], line[i + 1]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [du, dv] = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];
    const on = (p, [d, h]) => at(p[0] + du * d, p[1] + dv * d, p[2] + h);
    profile.forEach((p, k) => {
      const q = profile[(k + 1) % profile.length];
      shape.quad(on(a, p), on(b, p), on(b, q), on(a, q), color);
    });
  }
}

const spread = (from, to, count) => Array.from({ length: count + 1 }, (_, i) => lerp(from, to, i / count));

/** Altitude de l'auvent : il suit la rive sur les longs pans, l'arc des pignons aux bouts. */
const eave = (u, w) => (Math.abs(u) >= END ? 36.4 - 2.3 * (w / EAVE.w) ** 2 : 35.55 - 0.0005 * u * u);

function canopy(shape) {
  const tray = (inner, outer) => { // panneau : dessus et sous-face, qui se rejoignent au bord
    const top = [...inner, ...outer].map(([u, v, h]) => at(u, v, h));
    const low = inner.map(([u, v, h]) => at(u, v, h - 0.55));
    // Faces tournées vers le haut puis vers le bas, sans quoi ces plaques minces s'ombrent elles-mêmes.
    const way = ([a, b, c, d]) => ((c[2] - a[2]) * (d[0] - b[0]) - (c[0] - a[0]) * (d[2] - b[2]) > 0 ? [a, b, c, d] : [d, c, b, a]);
    shape.quad(...way(top), SHELL);
    shape.quad(...way([low[0], low[1], top[2], top[3]]).reverse(), SOFFIT);
  };
  const joint = 0.06;
  const bays = Math.round((2 * END) / PALM);
  for (const side of [-1, 1]) {
    const v = (w) => AXIS + side * w;
    for (let i = 0; i < bays; i += 1) {
      const [a, b] = [i, i + 1].map((k, n) => lerp(-END, END, k / bays) + (n ? -joint : joint));
      const [ha, hb] = [eave(a * 0.999, 0), eave(b * 0.999, 0)];
      tray([[a, v(SIDE + 1.1), ha], [b, v(SIDE + 1.1), hb]], [[b, v(EAVE.w), hb - 0.1], [a, v(EAVE.w), ha - 0.1]]);
      shape.beam(at(a, v(SIDE), ha - 0.25), at(a, v(SIDE + 1.6), ha - 0.25), 0.12, 0.4, SHELL);
    }
    for (let i = 0; i < PALMS; i += 1) {
      const [a, b] = [i, i + 1].map((k, n) => lerp(-SIDE, SIDE, k / PALMS) + (n ? -joint : joint));
      const [ha, hb] = [eave(END, a), eave(END, b)];
      tray([[side * (END + 1.3), AXIS + a, ha], [side * (END + 1.3), AXIS + b, hb]], [[side * EAVE.u, AXIS + b, hb - 0.1], [side * EAVE.u, AXIS + a, ha - 0.1]]);
      shape.beam(at(side * END, AXIS + a, ha - 0.25), at(side * (END + 1.8), AXIS + a, ha - 0.25), 0.12, 0.4, SHELL);
    }
    for (const other of [-1, 1]) { // angle, plié sur sa diagonale
      const corner = eave(END, EAVE.w);
      const root = [side * END, AXIS + other * SIDE, eave(END * 0.999, 0) + 0.02];
      const tip = [side * EAVE.u, AXIS + other * EAVE.w, corner - 0.1];
      tray([root, root], [[side * END, AXIS + other * EAVE.w, eave(END * 0.999, 0) - 0.1], tip]);
      tray([root, root], [[side * EAVE.u, AXIS + other * SIDE, eave(END, SIDE) - 0.1], tip]);
    }
  }
}

function roof(shape) {
  for (let bay = -2; bay <= 2; bay += 1) for (let i = 0; i < PALMS; i += 1) palm(shape, bay, i);
  const along = spread(AXIS - SIDE, AXIS + SIDE, 14);
  const half = ((1 - SPRING) * BAY) / 2 + 0.06;
  for (const u of PORTICOES.slice(1).filter((p) => p < END)) {
    // Noue : capot au-dessus, ventre arrondi au-dessous.
    const line = along.map((v) => [u, v, valley(u, v)]);
    extrude(shape, line, [[-half, 0.25], [-0.22, 0.95], [0.22, 0.95], [half, 0.25], [half, -0.1], [0.3, -0.75], [-0.3, -0.75], [-half, -0.1]], SHELL);
  }
  for (const side of [-1, 1]) {
    const ring = [[-0.55, 0.2], [0.55, 0.2], [0.55, -0.5], [0.25, -0.95], [-0.25, -0.95], [-0.55, -0.5]];
    extrude(shape, along.map((v) => [side * END, v, valley(END, v) + 0.1]), ring, SHELL);
    extrude(shape, spread(-END - 0.5, END + 0.5, 16).map((u) => [u, AXIS + side * SIDE, 35.45 - 0.0005 * u * u]), ring, SHELL);
  }
  canopy(shape);
}

/** Poteau : deux profilés jumeaux et leurs entretoises. */
function column(shape, u, v, low, high) {
  for (const side of [-0.42, 0.42]) shape.beam(at(u, v + side, low), at(u, v + side, high), 0.55, 0.26, STEEL);
  for (let h = low + 2.4; h < high - 1; h += 3.2) shape.beam(at(u, v - 0.4, h), at(u, v + 0.4, h), 0.4, 0.3, STEEL);
}

function columns(shape) {
  const top = (u, v) => Math.min(valley(u, v), 35.45 - 0.0005 * u * u + (Math.abs(v - AXIS) < SIDE - 2 ? 9 : 0)) - 0.7;
  for (const u of PORTICOES) for (const v of COLUMNS) column(shape, u, v, FLOOR, top(u, v));
  for (const v of FRONT_COLUMNS) column(shape, END, v, 19.8, top(END, v));
}

/** Mur vitré entre deux points : un panneau par trame, meneaux et lisses. `high` donne le haut en chaque point. */
function glazing(frame, glass, [u0, v0], [u1, v1], low, high, rails = []) {
  const count = Math.max(1, Math.round(Math.hypot(u1 - u0, v1 - v0) / 2.44));
  const on = (i) => [lerp(u0, u1, i / count), lerp(v0, v1, i / count)];
  for (let i = 0; i < count; i += 1) {
    const [a, b] = [on(i), on(i + 1)];
    glass.quad(at(...a, low), at(...b, low), at(...b, high(...b)), at(...a, high(...a)), GLASS[(i * 7) % 3]);
  }
  for (let i = 0; i <= count; i += 1) frame.beam(at(...on(i), low), at(...on(i), high(...on(i))), 0.16, 0.3, DARK);
  for (const h of rails) frame.beam(at(u0, v0, h), at(u1, v1, h), 0.34, 0.12, DARK);
}

/** Volume bas : bardage nervuré, coupé de bandes vitrées, et toit-terrasse. */
function block(shape, glass, [u0, u1, v0, v1], low, high, windows) {
  const corners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  corners.forEach((a, side) => {
    const b = corners[(side + 1) % 4];
    const count = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3.6));
    for (let i = 0; i < count; i += 1) {
      const [p, q] = [i, i + 1].map((k) => [lerp(a[0], b[0], k / count), lerp(a[1], b[1], k / count)]);
      const lit = windows && (i * 5 + side) % 7 < windows;
      const face = lit ? glass : shape;
      face.quad(at(...p, low), at(...q, low), at(...q, high), at(...p, high), lit ? GLASS[i % 3] : CLADDING, lit ? undefined : ['ribs', 0.6]);
    }
  });
  shape.quad(...corners.map((p) => at(...p, high)), PAVING);
}

function hall(shape, glass) {
  const under = (u, v) => {
    const bay = Math.max(-2, Math.min(2, Math.round(u / BAY)));
    return vault(bay, Math.max(-SPRING, Math.min(SPRING, ((u - bay * BAY) * 2) / BAY)), v) - 0.3;
  };
  const [north, south] = [-END + 0.6, 1.5 * BAY];
  glazing(shape, glass, [north, 11.4], [south, 11.4], FLOOR, under, [31.2, 32, 34.6]);
  glazing(shape, glass, [north, -26.2], [south, -26.2], 32.3, under, [34.4]);
  for (const u of [north, south]) glazing(shape, glass, [u, -26.2], [u, 11.4], u === south ? FLOOR : 32.3, (a, v) => valley(a, v) - 0.6, [32.4, 34.8]);

  block(shape, glass, [-62, -47.4, -32.1, 24.2], FLOOR, 32.6, 2);
  block(shape, glass, [-42.2, -8, -32.1, -18.5], FLOOR, 32.3, 5);
  block(shape, glass, [-8, 0.4, -31, -18.5], FLOOR, 32.3, 7); // les deux entrées vitrées, en retrait
  block(shape, glass, [-47.4, -42.2, -31, -18.5], FLOOR, 32.3, 7);
  block(shape, glass, [0.4, 37.1, -32.1, -18.5], FLOOR, 32.3, 4);
  block(shape, glass, [27.9, 37.1, -9.6, 24.2], FLOOR, 32.3, 3);
  // Rez-de-chaussée, de part et d'autre des voies.
  block(shape, glass, [30.6, 37.1, -53.9, 24.2], 19.6, FLOOR - 0.45, 2);
  block(shape, glass, [-61.2, -55, -53.9, 24.2], 17.5, FLOOR - 0.45, 0);
}

function deck(shape) {
  for (const [u0, u1, v0, v1, color] of SLAB) {
    const corners = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    shape.quad(...corners.map((p) => at(...p, FLOOR)), color);
    shape.quad(...corners.map((p) => at(...p, FLOOR - 0.6)), CONCRETE);
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % 4];
      shape.quad(at(...a, FLOOR), at(...b, FLOOR), at(...b, FLOOR - 0.6), at(...a, FLOOR - 0.6), CONCRETE);
    });
  }
  for (const u of PILE_ROWS) {
    shape.beam(at(u, -53.6, 27.2), at(u, 31.4, 27.2), 2.8, 1.5, CONCRETE);
    for (const v of PILES) { // pile en V, sur un fût bas
      const legs = u === PILE_ROWS[0] ? [1] : u === PILE_ROWS.at(-1) ? [-1] : [-1, 1];
      for (const side of legs) shape.beam(at(u + side * 0.2, v, 22.6), at(u + side * 1.25, v, 26.8), 2, 0.55, CONCRETE);
      shape.beam(at(u, v, 18.8), at(u, v, 23), 0.9, 2, CONCRETE);
    }
  }
  for (let v = -52; v < 32; v += 4.5) {
    const cuts = v > 14 && v < 24.5 ? [[-55, WELLS[0][0]], [WELLS[0][1], WELLS[1][0]], [WELLS[1][1], WELLS[2][0]], [WELLS[2][1], 37]] : [[-55, 37]];
    for (const [a, b] of cuts) shape.beam(at(a, v, 27.55), at(b, v, 27.55), 0.5, 0.9, CONCRETE);
  }
}

function parapets(shape) {
  const fence = (list, high = 1.1) => {
    for (let i = 0; i + 1 < list.length; i += 1) {
      const [a, b] = [list[i], list[i + 1]];
      shape.quad(at(...a, FLOOR), at(...b, FLOOR), at(...b, FLOOR + high), at(...a, FLOOR + high), RAIL_GLASS);
    }
  };
  fence([[-61.3, -54.1], [37, -54.1], [37, -32.2]], 1.8);
  fence([[-61.2, 24.4], [-61.2, 32], [-41.4, 32]]);
  fence([[-35.2, 32], [-13.2, 32]]);
  fence([[-6.4, 32], [15.7, 32]]);
  fence([[21.8, 32], [41.4, 32]]);
  fence([[47.6, 32], [51.5, 32], [51.5, -18.9], [37.2, -18.9]]);
  fence([[41.2, -9.5], [37.2, -9.5]]);
  fence([[47.6, -9.5], [48.3, -9.5], [48.3, 24.2], [37.2, 24.2]]);
  for (const [a, b] of WELLS) fence([[a, 14.5], [b, 14.5], [b, 23.9], [a, 23.9], [a, 14.5]]);
}

/** Volée droite qui descend vers le nord-est, entre deux limons. */
function flight(shape, [u0, u1], [v0, v1], foot, color = CONCRETE) {
  const count = 26;
  for (let i = 0; i < count; i += 1) {
    const [a, b] = [lerp(v0, v1, i / count), lerp(v0, v1, (i + 1) / count)];
    const [h, g] = [lerp(FLOOR, foot, i / count), lerp(FLOOR, foot, (i + 1) / count)];
    shape.quad(at(u0, a, g), at(u1, a, g), at(u1, b, g), at(u0, b, g), color);
    shape.quad(at(u0, a, h), at(u1, a, h), at(u1, a, g), at(u0, a, g), color);
  }
  for (const u of [u0, u1]) shape.quad(at(u, v0, FLOOR + 1), at(u, v1, foot + 1), at(u, v1, foot - 0.1), at(u, v0, FLOOR - 1), SOFFIT);
  shape.quad(at(u0, v0, FLOOR - 1), at(u1, v0, FLOOR - 1), at(u1, v1, foot - 0.1), at(u0, v1, foot - 0.1), SOFFIT);
}

function stairs(shape) {
  for (const [stair, lift] of [[[-41.2, -39.2], [-37, -35.4]], [[-13.1, -11.2], [-8.1, -6.6]], [[15.9, 17.8], [20.2, 21.6]]]) {
    flight(shape, stair, [32.1, 49], PLATFORM);
    flight(shape, lift, [32.1, 51], PLATFORM, DARK);
  }
  for (const v of [-9.6, 32.1]) {
    flight(shape, [41.6, 45.9], [v, v + 15], 21.3);
    flight(shape, [46, 47.4], [v, v + 17], 21.3, DARK);
  }
}

/** Quais et voies sous la dalle, là où la photo aérienne ne montre que le toit. */
function tracks(shape) {
  const [v0, v1] = [-54.5, 32.5];
  const slab = (u0, u1, h, color) => {
    shape.quad(at(u0, v0, h), at(u1, v0, h), at(u1, v1, h), at(u0, v1, h), color);
    for (const u of [u0, u1]) shape.quad(at(u, v0, h), at(u, v1, h), at(u, v1, 18.5), at(u, v0, 18.5), CONCRETE);
  };
  for (const [a, b] of PLATFORMS) {
    slab(a, a + 1.2, PLATFORM, PAVING);
    slab(a + 1.2, b - 1.2, PLATFORM, ASPHALT);
    slab(b - 1.2, b, PLATFORM, PAVING);
  }
  slab(PLATFORMS[0][1], PLATFORMS[1][0], RAILHEAD - 0.15, DARK);
  slab(PLATFORMS[1][1], PLATFORMS[2][0], RAILHEAD - 0.15, DARK);
  for (const u of TRACKS) for (const side of [-0.75, 0.75]) shape.beam(at(u + side, v0, RAILHEAD - 0.07), at(u + side, v1, RAILHEAD - 0.07), 0.09, 0.15, '#b7a798');
}

export function build() {
  const shape = new Facets({ glow: 0.12 });
  const glass = new Facets({ glow: 0.8 });
  roof(shape);
  columns(shape);
  hall(shape, glass);
  deck(shape);
  parapets(shape);
  stairs(shape);
  tracks(shape);

  const sign = panel(['GARE DE MONTPELLIER SUD DE FRANCE'], 21, 1.25, { ground: '#6d7379' });
  sign.rotation.y = Math.PI / 2;
  sign.position.set(51.75, 27.4, -6.6);
  const group = new THREE.Group();
  group.add(shape.mesh(), glass.mesh(), sign);
  return group;
}
