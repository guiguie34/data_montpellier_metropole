// Aqueduc Saint-Clément, « les Arceaux ». Tracé, altitudes et sol mesurés sur le LiDAR HD de l'IGN ;
// pas des arches lu sur l'orthophoto et sur des photos à 360° redressées ; ouvertures d'après les relevés publiés.
// Repère : s le long de l'ouvrage depuis le coude (est positif), v à gauche, h altitude ; tout en mètres.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

const STONE = '#e6dabb';
const VAULT = '#d9ccac';
const RING = '#d8ccb0';
const WORN = '#c9bfa8'; // contreforts et corniches, noircis par la pluie
const GOLDEN = '#ecd8a6'; // pont du Peyrou, plus blond
const DOOR = '#6d6a62';

// Tracé, dans le repère du groupe.
const BEND = [-246.64, 0];
const WEST_TURN = 26.727; // degrés
const [WEST_END, EAST_END, BRIDGE_END] = [-279.4, 502.8, 49.7];
const FALL = 0.0004; // pente du canal, vers l'est

// Pied de l'ouvrage : [s, altitude du terrain le plus bas].
const GROUND = [[-280, 55.5], [-218, 52.8], [-184, 48.6], [-144, 46.7], [-114, 42.7], [-96, 42], [4, 39.5],
  [298, 35.5], [358, 34.8], [474, 36.4], [488, 37.2], [492, 42.7], [503, 43.1]];
const BURIED = 1.5;
const TERRACE = 48; // terrasse basse du Peyrou

// Rang du bas.
const BAY = 12.237;
const EAST_PIER = 0.95; // axe de la pile du coude, côté est
const WEST_PIER = -12; // première pile à l'ouest du coude
const [EAST_BAYS, WEST_BAYS, WALL_ARCHES] = [41, 10, 24];
const LOW = { half: 4.05, spring: 44.4, face: 1.7, top: 49.7, steps: 12, ring: 0.62 };
const BUTTRESS = { top: 2.1, foot: 2.35, spread: 0.16 };
const GALLERY = 50.2;
// Rang du haut : trois arches par grande arche.
const HIGH = { half: 1.39, spring: 53.66, face: 1.28, top: 56.35, steps: 8, ring: 0.4 };
const PASSAGE = { half: 0.33, spring: 51.45 };
const CORNICE = [[1.7, 49.7], [1.95, 49.88], [1.95, GALLERY], [0, GALLERY]];
const CANAL = [[1.28, 56.35], [1.48, 56.6], [1.48, 56.95], [0.8, 57.25], [0.74, 58.22], [0.82, 58.22], [0.82, 58.42], [0, 58.42]];

const mix = (a, b, t) => a + (b - a) * t;
const heading = (degrees) => [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
const range = (count, at) => Array.from({ length: count }, (_, i) => at(i));

function ground(s) {
  const i = Math.max(1, GROUND.findIndex(([x]) => x >= s));
  const [[a, low], [b, high]] = [GROUND[i - 1], GROUND[i]];
  return mix(low, high, (s - a) / (b - a)) - BURIED;
}

/** Les arches, de part et d'autre du coude ; sur le coude même, la coupe suit la bissectrice. */
function alongArches(s, v, h) {
  const [c, n] = heading(WEST_TURN);
  let [forward, side] = s < 0 ? [[c, n], [-n, c]] : [[1, 0], [0, 1]];
  if (s === 0) side = [-n / (1 + c), 1];
  return [BEND[0] + s * forward[0] + v * side[0], h - s * FALL, -(BEND[1] + s * forward[1] + v * side[1])];
}

/** Le pont du Peyrou, dans le même axe ; s part de la terrasse et finit dans le mur du château d'eau. */
function alongBridge(s, v, h) {
  return [BEND[0] + EAST_END + s, h, -(BEND[1] + v)];
}

/** Outils de maçonnerie le long d'un tracé ; tout ce qui passe le coude y est coupé. */
class Masonry {
  constructor(shape, at) {
    Object.assign(this, { shape, at });
  }

  quad(points, color) {
    this.shape.quad(...points.map((p) => this.at(...p)), color);
  }

  /** Profil [[v, h], …] tiré de a à b, sur les deux flancs. */
  skin(a, b, profile, color) {
    const cuts = a < 0 && b > 0 ? [a, 0, b] : [a, b];
    for (let c = 0; c + 1 < cuts.length; c += 1) {
      for (let i = 0; i + 1 < profile.length; i += 1) {
        const [[v, h], [w, k]] = [profile[i], profile[i + 1]];
        for (const side of [1, -1]) this.quad([[cuts[c], side * v, h], [cuts[c + 1], side * v, h], [cuts[c + 1], side * w, k], [cuts[c], side * w, k]], color);
      }
    }
  }

  /** Mur en travers, au droit de s. */
  across(s, half, low, high, color) {
    this.quad([[s, -half, low], [s, half, low], [s, half, high], [s, -half, high]], color);
  }

  /** Bloc droit, à cheval sur l'axe. */
  block(a, b, half, low, high, color) {
    this.skin(a, b, [[0, low], [half, low], [half, high], [0, high]], color);
    this.across(a, half, low, high, color);
    this.across(b, half, low, high, color);
  }

  /** Arche percée : tympans, voûte et archivolte. `rise` : flèche, si l'arc est surbaissé. */
  arch(middle, { half, rise = half, spring, face, top, steps, ring, relief = 0.06, joint = 0 }, colors) {
    const spot = (angle, more = 0) => [middle - (half + more) * Math.cos(angle), spring + (rise + more) * Math.sin(angle)];
    for (let i = 0; i < steps; i += 1) {
      const [from, to] = [(i * Math.PI) / steps, ((i + 1) * Math.PI) / steps];
      const [[a, h], [b, k]] = [spot(from), spot(to)];
      this.quad([[a, -face, h], [a, face, h], [b, face, k], [b, -face, k]], colors.vault);
      const gap = ((to - from) * joint) / 2;
      const [p, q, r, s] = [spot(from + gap), spot(to - gap), spot(to - gap, ring), spot(from + gap, ring)];
      const out = face + relief;
      for (const side of [1, -1]) {
        this.quad([[a, side * face, h], [b, side * face, k], [b, side * face, top], [a, side * face, top]], colors.wall);
        const edges = joint ? [[p, q], [q, r], [r, s], [s, p]] : [[p, q], [r, s]];
        this.quad([p, q, r, s].map(([x, y]) => [x, side * out, y]), colors.ring);
        for (const [e, f] of edges) this.quad([[...e], [...f]].flatMap(([x, y], j) => (j ? [[x, side * face, y], [x, side * out, y]] : [[x, side * out, y], [x, side * face, y]])), colors.ring);
      }
    }
  }
}

/** Pile du bas : contrefort en léger fruit, plus large que l'arcade, avec son glacis. */
function pier(work, a, b) {
  const { spring, face, top } = LOW;
  work.skin(a, b, [[face, spring], [face, top]], STONE);
  const foot = Math.min(ground(Math.max(a, GROUND[0][0])), ground(b));
  if (foot > spring) return;
  const flare = (s, h) => (s === a ? -1 : 1) * (0.07 + (BUTTRESS.spread * (spring - h)) / 8);
  const wide = (h) => mix(BUTTRESS.top, BUTTRESS.foot, (spring - h) / 8);
  const corner = (s, side, h) => [s + flare(s, h), side * wide(h), h];
  for (const side of [1, -1]) {
    const [p, q, r, t] = [corner(a, side, foot), corner(b, side, foot), corner(b, side, spring), corner(a, side, spring)];
    const [e, f] = [[b, side * face, spring + 0.22], [a, side * face, spring + 0.22]];
    if (a < 0 && b > 0) {
      const [m, n, o] = [[0, side * wide(foot), foot], [0, side * wide(spring), spring], [0, side * face, spring + 0.22]];
      work.quad([p, m, n, t], WORN);
      work.quad([m, q, r, n], WORN);
      work.quad([t, n, o, f], WORN);
      work.quad([n, r, e, o], WORN);
    } else {
      work.quad([p, q, r, t], WORN);
      work.quad([t, r, e, f], WORN);
    }
  }
  for (const s of [a, b]) {
    work.quad([corner(s, 1, foot), corner(s, -1, foot), corner(s, -1, spring), corner(s, 1, spring)], STONE);
    work.quad([[s, face, spring], [s, -face, spring], corner(s, -1, spring), corner(s, 1, spring)], WORN);
  }
}

/** Pilier du haut, avec son imposte et le petit passage voûté qui file dans l'axe. */
function pillar(work, a, b) {
  const { spring, face, top } = HIGH;
  work.skin(a, b, [[face, GALLERY], [face, top]], STONE);
  const { half } = PASSAGE;
  const vault = range(5, (i) => [-half * Math.cos((i * Math.PI) / 4), PASSAGE.spring + half * Math.sin((i * Math.PI) / 4)]);
  for (const s of [a, b]) {
    for (const side of [1, -1]) work.quad([[s, side * half, GALLERY], [s, side * face, GALLERY], [s, side * face, spring], [s, side * half, spring]], STONE);
    for (let i = 0; i < 4; i += 1) work.quad([[s, ...vault[i]], [s, ...vault[i + 1]], [s, vault[i + 1][0], spring], [s, vault[i][0], spring]], STONE);
  }
  work.skin(a, b, [[half, GALLERY], [half, PASSAGE.spring]], VAULT);
  for (let i = 0; i < 4; i += 1) work.quad([[a, ...vault[i]], [b, ...vault[i]], [b, ...vault[i + 1]], [a, ...vault[i + 1]]], VAULT);
  work.block(a - 0.08, b + 0.08, face + 0.1, spring - 0.2, spring, WORN);
}

/** Piles entre les ouvertures successives. */
function between(openings, half, first, last, build) {
  const edges = [first, ...openings.flatMap((c) => [c - half, c + half]), last];
  for (let i = 0; i < edges.length; i += 2) build(edges[i], edges[i + 1]);
}

function arches(shape) {
  const work = new Masonry(shape, alongArches);
  const colors = { wall: STONE, vault: VAULT, ring: RING };
  const low = [
    ...range(WEST_BAYS, (i) => WEST_PIER - BAY * (WEST_BAYS - 1.5 - i)),
    ...range(EAST_BAYS, (i) => EAST_PIER + BAY * (i + 0.5)),
  ];
  const wallEnd = WEST_PIER - BAY * (WEST_BAYS - 1);
  const high = [
    ...range(WALL_ARCHES, (i) => wallEnd - (BAY / 3) * (WALL_ARCHES - 0.5 - i)),
    ...low.flatMap((c) => [c - BAY / 3, c, c + BAY / 3]),
  ];
  for (const c of low) work.arch(c, LOW, colors);
  for (const c of high) work.arch(c, HIGH, colors);

  // À l'ouest, le terrain monte : les petites arches portent sur un mur plein, puis le canal sur le mur seul.
  const lastPier = low[0] - LOW.half;
  between(low, LOW.half, lastPier - 4.1, EAST_END, (a, b) => pier(work, a, b));
  const stops = [WEST_END, ...GROUND.map(([s]) => s).filter((s) => s > WEST_END && s < lastPier), lastPier];
  for (let i = 0; i + 1 < stops.length; i += 1) {
    const [a, b] = [stops[i], stops[i + 1]];
    for (const v of [LOW.face, -LOW.face]) work.quad([[a, v, Math.min(LOW.top, ground(a))], [b, v, Math.min(LOW.top, ground(b))], [b, v, LOW.top], [a, v, LOW.top]], STONE);
  }
  work.across(lastPier, LOW.face, ground(lastPier), LOW.spring, STONE);
  const plain = high[0] - HIGH.half;
  between(high.slice(1), HIGH.half, high[0] + HIGH.half, EAST_END, (a, b) => pillar(work, a, b));
  work.skin(WEST_END, plain, [[HIGH.face, GALLERY], [HIGH.face, HIGH.top]], STONE);
  work.across(plain, HIGH.face, GALLERY, HIGH.spring, STONE);
  work.across(WEST_END, HIGH.face, GALLERY, HIGH.top, STONE);
  work.across(WEST_END, 0.8, HIGH.top, 58.42, WORN);

  work.skin(WEST_END, EAST_END, CORNICE, WORN);
  work.skin(WEST_END, EAST_END, CANAL.slice(0, 4), WORN);
  work.skin(WEST_END, EAST_END, CANAL.slice(3), RING);
  // Massif qui ferme la galerie contre la terrasse.
  work.block(EAST_END - 2, EAST_END, 2.3, 41, 51.2, STONE);
  work.block(EAST_END - 2.15, EAST_END, 2.45, 51.2, 51.5, WORN);
}

// Pont de trois arches sur la terrasse basse du Peyrou.
const SIDE_ARCH = { half: 4.5, spring: 50.6, face: 1.95, top: 56.2, steps: 15, ring: 1.05, relief: 0.12, joint: 0.14 };
const MAIN_ARCH = { half: 9, rise: 3.7, spring: 51.8, face: 1.95, top: 56.2, steps: 20, ring: 0.75 };
const [NICHE, MAIN, PASSING] = [8.7, 25, 41.3];
const PILASTERS = [[13.75, 15.6], [34.4, 36.25]]; // à bossages, de part et d'autre de la grande arche
const COPING = [[1.95, 56.2], [2.08, 56.3], [2.08, 56.5], [1.95, 56.55], [1.95, 57], [2.2, 57.18], [2.2, 57.42], [1.85, 57.5], [1.85, 58.45], [1.3, 58.45], [1.3, 58.24], [0, 58.24]];

function bridge(shape) {
  const work = new Masonry(shape, alongBridge);
  const colors = { wall: GOLDEN, vault: '#dcc896', ring: '#e6d09c' };
  const foot = TERRACE - BURIED;
  const { face } = SIDE_ARCH;
  work.arch(NICHE, SIDE_ARCH, colors);
  work.arch(MAIN, MAIN_ARCH, colors);
  work.arch(PASSING, SIDE_ARCH, colors);
  const edges = [0, NICHE - 4.5, NICHE + 4.5, MAIN - 9, MAIN + 9, PASSING - 4.5, PASSING + 4.5, BRIDGE_END];
  for (let i = 0; i < edges.length; i += 2) {
    const [a, b] = [edges[i], edges[i + 1]];
    work.block(a, b, face, foot, 50.6, GOLDEN);
    work.skin(a, b, [[face, 50.6], [face, 56.2]], GOLDEN);
    if (i) work.across(a, face, 50.6, 51.8, GOLDEN);
    if (i < 6) work.across(b, face, 50.6, 51.8, GOLDEN);
    work.block(a - (i ? 0.15 : 0), b + (i < 6 ? 0.15 : 0), face + 0.3, foot, 49.5, GOLDEN);
  }
  for (const s of [MAIN - 9, MAIN + 9]) work.block(s - 0.12, s + 0.12, face + 0.12, 51.5, 51.8, WORN); // impostes

  // L'arche de l'ouest est murée en retrait, avec une porte sur chaque face.
  const steps = 12;
  const head = (i) => [NICHE - 4.5 * Math.cos((i * Math.PI) / steps), 50.6 + 4.5 * Math.sin((i * Math.PI) / steps)];
  for (const v of [1.1, -1.1]) {
    for (let i = 0; i < steps; i += 1) {
      const [[a, h], [b, k]] = [head(i), head(i + 1)];
      work.quad([[a, v, foot], [b, v, foot], [b, v, k], [a, v, h]], '#d8c79c');
    }
    const w = v * 1.05;
    work.quad([[NICHE - 0.75, w, foot], [NICHE + 0.75, w, foot], [NICHE + 0.75, w, 50.7], [NICHE - 0.75, w, 50.7]], DOOR);
  }

  // Bossages, et ressaut de la corniche au-dessus.
  for (const [a, b] of PILASTERS) {
    for (let h = 49.5; h < 56; h += 0.56) work.block(a, b, face + 0.24, h, h + 0.47, GOLDEN);
    work.skin(a, b, [[face, 49.5], [face + 0.14, 49.5], [face + 0.14, 56.2]], WORN);
  }
  for (const [a, b] of [...PILASTERS, [0, 2.4], [47.6, BRIDGE_END]]) {
    work.block(a - 0.05, b + 0.05, 2.22, 56.2, 57.05, WORN);
    work.block(a - 0.05, b + 0.05, 2.38, 57.05, 57.44, WORN);
  }
  for (const [a, b] of [[0, 2.4], [47.6, BRIDGE_END]]) work.block(a, b, face + 0.16, foot, 56.2, GOLDEN);

  work.skin(0, BRIDGE_END, COPING.slice(0, 8), WORN);
  work.skin(0, BRIDGE_END, COPING.slice(7), RING);
  work.across(0, face, 50.6, 57.4, GOLDEN);
  work.across(0, 1.85, 57.4, 58.45, RING);
  for (const side of [1, -1]) trophy(shape, side);
}

/** Cartouche sculpté à la clef de la grande arche : écu ovale entre deux palmes, simplifié. */
function trophy(shape, side) {
  const at = (s, h, out) => alongBridge(MAIN + s, side * (MAIN_ARCH.face + out), h);
  const oval = (i, wide, tall, out) => at(wide * Math.cos((i * Math.PI) / 6), 56.1 + tall * Math.sin((i * Math.PI) / 6), out);
  for (let i = 0; i < 12; i += 1) {
    shape.quad(oval(i, 0.85, 1.2, 0), oval(i + 1, 0.85, 1.2, 0), oval(i + 1, 0.75, 1.1, 0.45), oval(i, 0.75, 1.1, 0.45), GOLDEN);
    shape.quad(oval(i, 0.75, 1.1, 0.45), oval(i + 1, 0.75, 1.1, 0.45), oval(i + 1, 0.5, 0.8, 0.38), oval(i, 0.5, 0.8, 0.38), WORN);
    shape.quad(oval(i, 0.5, 0.8, 0.38), oval(i + 1, 0.5, 0.8, 0.38), at(0, 56.1, 0.55), at(0, 56.1, 0.55), GOLDEN);
  }
  // Feuillage : des brins qui s'écartent de la clef et remontent le long de l'écu.
  for (const way of [1, -1]) {
    for (const [s, h, ds, dh] of [[0.1, 54.95, 0.2, -0.75], [0.1, 54.65, 0.95, 0.15], [0.35, 54.95, 0.75, 0.4], [0.85, 55.05, 0.45, 0.85], [1, 55.75, 0.15, 0.95], [0.95, 56.5, -0.3, 0.75]]) {
      shape.beam(at(way * s, h, 0.12), at(way * (s + ds), h + dh, 0.3), 0.34, 0.3, GOLDEN);
    }
  }
}

export function build() {
  const shape = new Facets({ stone: true, glow: 0.3 });
  arches(shape);
  bridge(shape);
  const group = new THREE.Group();
  group.add(shape.mesh());
  return group;
}
