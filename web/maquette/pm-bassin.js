// Immeubles du premier rang autour du bassin Jacques Cœur (Port Marianne).
// Contours de la BD TOPO, hauteurs et retraits du LiDAR HD (2021), façades d'après les vues de rue Panoramax (2022).
// Chaque immeuble a son repère (u, v), tourné de `turn` degrés autour de l'origine du groupe ;
// les hauteurs des volumes sont comptées depuis `ground`, altitude IGN du trottoir.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const WHITE = '#f4f2ec';
const CREAM = '#efe5cc';
const DARK = '#7d838b';
const GLASS = '#b4c4cb';
const LATTICE = '#c2c0ba';
const BLUEGREY = '#e4eef1';
const BRICK = '#bd8262';
const RUST = '#b5907a';
const ROOF = '#c9c6bd';
const ORANGE = '#dd7048';
const TEAL = '#4f9db4';
const PANEL = '#55606e';
const ACCENTS = ['#dd9a55', '#6f9fc0'];

const FLOOR = 3;
const SHOP = 3.8; // hauteur du rez-de-chaussée
const FOOT = 3; // pieds enterrés
const BASIN = [-15, -15]; // centre du bassin, dans le repère du groupe

const BUILDINGS = [
  // Angle ouest du front nord : terrasses filantes, stores orange.
  { turn: 16.7, ground: 12.7, style: 'terraces', awning: ORANGE, volumes: [
    { plan: [[-89, 72], [-72, 71], [-75, 85], [-86, 85]], top: 22.5 },
    { plan: [[-86.5, 74], [-76, 74], [-78, 84], [-85, 84]], base: 22.5, top: 27, plain: true },
    { plan: [[-86, 85], [-75, 85], [-66, 114], [-80, 113]], top: 20.5 },
  ] },
  { turn: 16.4, ground: 12.7, style: 'terraces', awning: ORANGE, volumes: [
    { plan: [[-72, 71], [-48, 70], [-47, 85], [-73, 85]], top: 21.5 },
    { plan: [[-68, 74], [-55, 74], [-55, 83], [-68, 83]], base: 21.5, top: 27, plain: true },
    { plan: [[-73, 85], [-47, 85], [-47, 91], [-65, 91]], top: 5, plain: true },
  ] },
  { turn: 1.9, ground: 13.2, style: 'terraces', awning: ORANGE, brick: true, volumes: [
    { plan: [[-64, 56], [-34, 63], [-25, 109], [-45, 109], [-50, 78], [-60, 78], [-68, 76]], top: 22 },
    { plan: [[-56, 63], [-38, 66], [-36, 90], [-48, 90], [-50, 73], [-57, 71]], base: 22, top: 27, plain: true },
    { plan: [[-53, 100], [-47, 101], [-45, 109], [-52, 108]], top: 9, plain: true },
  ] },
  // Grand îlot à volets ajourés, à l'est du front nord.
  { turn: 9.5, ground: 13.3, style: 'loggias', parasols: true, volumes: [
    { plan: [[3, 70], [57, 74], [59, 77], [73, 79], [73, 90], [10, 89]], top: 22 },
    { plan: [[57, 90], [73, 90], [68, 122], [51, 115], [53, 98], [57, 92]], top: 24 },
    { plan: [[23, 132], [51, 115], [68, 122], [29, 149]], top: 21.5 },
    { plan: [[29, 133], [49, 121], [56, 125], [33, 141]], base: 21.5, top: 26.5, plain: true },
    { plan: [[59, 77], [67, 48], [81, 50], [73, 79]], top: 25 },
    { plan: [[65, 72], [70, 53], [78, 54], [72, 73]], base: 25, top: 29, plain: true },
    { plan: [[10, 89], [57, 92], [51, 115], [23, 132]], top: 5, plain: true },
    { plan: [[10, 89], [16, 89], [27, 130], [23, 132]], base: 5, top: 11.5, plain: true },
  ] },
  // Front est : bandeaux de balcons blancs.
  { turn: 32.7, ground: 13, style: 'bands', volumes: [
    { plan: [[21, -107], [32, -107], [49, -106], [57, -104], [58, -86], [32, -87], [23, -89]], top: 18 },
    { plan: [[22, -103], [57, -101], [58, -87], [23, -89]], base: 18, top: 23 },
    { plan: [[24, -102], [51, -102], [51, -92], [25, -93]], base: 23, top: 27.5, plain: true },
  ] },
  { turn: 26.2, ground: 13, style: 'bands', all: true, screenBase: true, volumes: [
    { plan: [[74, -169], [91, -169], [91, -130], [72, -130]], top: 27.5 },
    { plan: [[76, -163], [88, -163], [88, -134], [76, -134]], base: 27.5, top: 31, plain: true },
    { plan: [[75, -177], [91, -177], [91, -169], [75, -169]], top: 12, plain: true },
    { plan: [[72, -130], [91, -130], [91, -120], [72, -120]], top: 12, plain: true },
    { plan: [[72, -120], [91, -120], [91, -96], [76, -96]], top: 29.5 },
    { plan: [[76, -116], [88, -116], [88, -99], [78, -99]], base: 29.5, top: 33, plain: true },
    { plan: [[76, -96], [91, -96], [91, -88], [76, -88]], top: 17, plain: true },
    { plan: [[75, -88], [91, -88], [91, -48], [76, -51]], top: 30 },
    { plan: [[78, -83], [88, -83], [88, -55], [78, -55]], base: 30, top: 33.5, plain: true },
  ] },
  // Front sud : trame vitrée gris-bleu sous des pavillons couleur rouille.
  { turn: 33.3, ground: 13.3, style: 'screen', awning: BLUEGREY, volumes: [
    { plan: [[-86, -108], [-70, -109], [-49, -108], [5, -106], [7, -90], [-86, -95]], top: 22.5 },
    { plan: [[-86, -143], [-74, -143], [-68, -142], [-70, -108], [-86, -108]], top: 22.5 },
    { plan: [[-16, -146], [0, -142], [3, -106], [-4, -115], [-12, -114]], top: 22.5 },
    ...[[-78, -68], [-62, -52], [-40, -28], [-23, -11], [-7, 3]].map(([a, b]) => (
      { plan: [[a, -104], [b, -104], [b, -95], [a, -95]], base: 22.5, top: 28.5, plain: true, color: RUST })),
    { plan: [[-84, -132], [-73, -132], [-73, -116], [-84, -116]], base: 22.5, top: 28.5, plain: true, color: RUST },
  ] },
  { turn: 37.4, ground: 13.2, style: 'bands', volumes: [
    { plan: [[-156, -88], [-147, -94], [-135, -109], [-125, -119], [-120, -122], [-118, -91]], top: 22 },
    { plan: [[-140, -92], [-125, -92], [-125, -110], [-134, -104]], base: 22, top: 27.5, plain: true },
    { plan: [[-151, -94], [-147, -94], [-135, -109], [-125, -119], [-120, -122], [-120, -126], [-128, -121], [-140, -109]], top: 4.5, plain: true },
  ] },
];

// Pergolas de panneaux sur l'îlot à volets : [u, v, largeur, profondeur, hauteur].
const PERGOLAS = [[15, 79, 9, 7, 28], [31, 80, 9, 7, 28.5], [50, 81, 9, 7, 28], [65, 104, 8, 9, 28], [40, 130, 9, 7, 28.5]];

/** Repère d'un immeuble : (u, v, altitude) → point three.js. */
function frame(turn) {
  const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
  const world = ([u, v]) => [u * c - v * s, u * s + v * c];
  return { world, at: (p, y) => { const [x, n] = world(p); return [x, y, -n]; } };
}

const inside = (plan, [u, v]) => plan.reduce((odd, [au, av], i) => {
  const [bu, bv] = plan[(i + 1) % plan.length];
  return (av > v) !== (bv > v) && u < ((bu - au) * (v - av)) / (bv - av) + au ? !odd : odd;
}, false);

/** Façade d'une arête : `point(d, avancée, y)`, d mètres depuis a, vers l'extérieur. */
function facade(shape, at, a, b) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const [tu, tv] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
  const point = (d, out, y) => at([a[0] + tu * d + tv * out, a[1] + tv * d - tu * out], y);
  /** Panneau vertical parallèle au mur. */
  const panel = (from, to, low, high, color, out = 0.05) =>
    shape.quad(point(from, out, low), point(to, out, low), point(to, out, high), point(from, out, high), color);
  /** Dalle saillante avec son nez, ou garde-corps plein si `rail` est haut. */
  const balcony = (from, to, y, deep, rail, color, edge = color) => {
    panel(from, to, y - 0.2, y + 0.1, edge, deep);
    if (rail) panel(from, to, y + 0.1, y + rail, color, deep);
    shape.quad(point(from, deep, y + 0.1), point(to, deep, y + 0.1), point(to, 0, y + 0.1), point(from, 0, y + 0.1), edge);
    shape.quad(point(from, 0, y - 0.2), point(to, 0, y - 0.2), point(to, deep, y - 0.2), point(from, deep, y - 0.2), LATTICE);
    shape.quad(point(from, 0, y - 0.2), point(from, deep, y - 0.2), point(from, deep, y + rail), point(from, 0, y + rail), color);
    shape.quad(point(to, deep, y - 0.2), point(to, 0, y - 0.2), point(to, 0, y + rail), point(to, deep, y + rail), color);
  };
  /** Découpe l'arête en travées d'environ `wide` mètres. */
  const bays = (wide, draw) => {
    const n = Math.max(1, Math.round(length / wide));
    for (let i = 0; i < n; i += 1) draw((i * length) / n, ((i + 1) * length) / n, i);
  };
  return { length, point, panel, balcony, bays };
}

const STYLES = {
  // Terrasses à garde-corps vitré, murs crème, quelques travées de brique.
  terraces({ length, panel, balcony, bays }, y, level, brick) {
    bays(4, (from, to, i) => {
      if (brick && i % 4 === 1) panel(from, to, y + 0.1, y + FLOOR - 0.2, BRICK);
      panel(from + 0.6, to - 0.6, y + 0.1, y + 2.4, DARK, 0.08);
    });
    balcony(level % 2 ? 0 : 1.5, level % 2 ? length - 1.5 : length, y, 1.2, 1.05, GLASS, CREAM);
  },
  // Volets coulissants ajourés devant des loggias sombres.
  loggias({ length, panel, balcony, bays }, y, level) {
    balcony(0, length, y, 0.55, 0.1, WHITE);
    bays(3.4, (from, to, i) => {
      const middle = (from + to) / 2;
      const draw = (i * 7 + level * 3) % 11;
      panel(from + 0.25, to - 0.1, y + 0.1, y + 2.75, DARK);
      const left = (i + level) % 2 === 0;
      const color = draw === 4 ? ACCENTS[level % 2] : LATTICE;
      panel(left ? from + 0.25 : middle, left ? middle : to - 0.1, y + 0.1, y + 2.75, color, 0.45);
    });
  },
  // Bandeaux blancs : garde-corps pleins, décrochés d'une travée à l'autre.
  bands({ panel, balcony, bays }, y, level) {
    bays(11, (from, to, i) => {
      panel(from + 0.8, to - 0.8, y + 0.9, y + 2.6, DARK);
      balcony(from, to - 0.3, y, (i + level) % 2 ? 1.5 : 0.8, 1.1, WHITE);
    });
  },
  // Trame de panneaux vitrés gris-bleu.
  screen({ length, panel, balcony, bays }, y, level) {
    bays(3.2, (from, to, i) => {
      panel(from + 0.12, to - 0.12, y + 0.2, y + 2.8, (i + level * 2) % 5 === 0 ? DARK : BLUEGREY);
    });
    balcony(0, length, y, 0.4, 0, WHITE);
  },
};

function parasol(shape, [x, y, z]) {
  const rim = (i) => [x + 1.6 * Math.cos((i * Math.PI) / 3), y + 2.3, z - 1.6 * Math.sin((i * Math.PI) / 3)];
  for (let i = 0; i < 6; i += 1) shape.quad(rim(i), rim(i + 1), [x, y + 3.2, z], [x, y + 3.2, z], TEAL);
  shape.beam([x, y, z], [x, y + 3.1, z], 0.12, 0.12, DARK);
}

function volume(shape, building, { plan, base = -FOOT, top, plain, color }) {
  const { world, at } = frame(building.turn);
  const { ground, style, awning, brick } = building;
  const wall = color ?? (style === 'bands' || style === 'screen' ? WHITE : CREAM);
  const roof = ground + top;
  const shape2d = plan.map(([u, v]) => new THREE.Vector2(u, v));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(shape2d, [])) {
    const [a, b, c] = [at(plan[i], roof), at(plan[j], roof), at(plan[k], roof)];
    shape.quad(a, b, c, c, color ? '#98786a' : ROOF);
  }
  plan.forEach((a, i) => {
    const b = plan[(i + 1) % plan.length];
    const side = facade(shape, at, a, b);
    side.panel(0, side.length, ground + base, roof + (plain ? 0.3 : 0.9), wall, 0);
    if (side.length < 4.5) return;
    const middle = side.point(side.length / 2, 1.5, 0);
    const out = [(a[0] + b[0]) / 2 + ((b[1] - a[1]) / side.length) * 1.5, (a[1] + b[1]) / 2 - ((b[0] - a[0]) / side.length) * 1.5];
    // Arête collée à un volume voisin aussi haut : rien à montrer.
    if (building.volumes.some((o) => o.plan !== plan && o.top >= top && (o.base ?? 0) <= 0 && inside(o.plan, out))) return;
    // Seules les façades tournées vers le bassin ou de flanc sont détaillées.
    const mid = world([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    const toward = [BASIN[0] - mid[0], BASIN[1] - mid[1]];
    const facing = ((middle[0] - mid[0]) * toward[0] + (-middle[2] - mid[1]) * toward[1]) / (1.5 * Math.hypot(...toward));
    const seen = building.all || facing > -0.3;
    if (plain) {
      if (base > 0 && seen) side.panel(0.8, side.length - 0.8, ground + base + 0.8, roof - 1, DARK);
      return;
    }
    if (!seen) {
      for (let y = SHOP + 1; y + 2 < top; y += FLOOR) side.panel(1, side.length - 1, ground + y, ground + y + 1.3, DARK);
      return;
    }
    let from = base > 0 ? base : SHOP;
    if (building.screenBase && base <= 0) {
      from = SHOP + 2 * FLOOR;
      side.panel(0, side.length, ground + SHOP, ground + from - 0.2, WHITE, 0.4);
      side.bays(1.8, (p, q, i) => {
        for (let k = i % 2; k < 4; k += 2) side.panel(p + 0.35, q - 0.35, ground + SHOP + 0.3 + k * 1.4, ground + SHOP + 1.3 + k * 1.4, DARK, 0.45);
      });
    }
    const floors = Math.max(1, Math.round((top - from) / FLOOR));
    for (let level = 0; level < floors; level += 1) {
      STYLES[style](side, ground + from + (level * (top - from)) / floors, level, brick);
    }
    if (base > 0) return;
    side.bays(4.5, (p, q) => side.panel(p + 0.3, q - 0.3, ground, ground + SHOP - 0.7, DARK));
    if (awning && facing > 0.3) {
      side.bays(5, (p, q) => shape.quad(side.point(p + 0.3, 2.6, ground + 2.7), side.point(q - 0.3, 2.6, ground + 2.7),
        side.point(q - 0.3, 0.1, ground + 3.4), side.point(p + 0.3, 0.1, ground + 3.4), awning));
    }
    if (building.parasols && facing > 0.6) side.bays(7, (p, q) => parasol(shape, side.point((p + q) / 2, 4.5, ground)));
  });
}

function pergolas(shape, { turn, ground }) {
  const { at } = frame(turn);
  for (const [u, v, wide, deep, height] of PERGOLAS) {
    const y = ground + height;
    const corners = [[u - wide / 2, v - deep / 2], [u + wide / 2, v - deep / 2], [u + wide / 2, v + deep / 2], [u - wide / 2, v + deep / 2]];
    const plate = corners.map((p, i) => at(p, y + (i < 2 ? 0 : 1.6)));
    shape.quad(...plate, PANEL);
    shape.quad(...[...plate].reverse(), LATTICE);
    corners.forEach((p, i) => shape.beam(at(p, ground + 21), plate[i], 0.25, 0.25, DARK));
  }
}

export function build() {
  const shape = new Facets({ glow: 0.12 });
  for (const building of BUILDINGS) for (const part of building.volumes) volume(shape, building, part);
  pergolas(shape, BUILDINGS[3]);
  const group = new THREE.Group();
  group.add(shape.mesh());
  return group;
}
