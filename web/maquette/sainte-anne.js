// Carré Sainte-Anne, ancienne église néogothique : plan et altitudes relevés sur le LiDAR HD de l'IGN, façades d'après photos.
// Repère : origine au point 770623, 6279392 (Lambert 93), u vers la façade (nord-ouest), v à sa gauche, h altitude ; en mètres.
// La trousse gothique (panneaux, arcs, contreforts, pinacles) sert aussi à eglise-saint-roch.js.
import * as THREE from '../vendor/three/three.module.min.js';
import { Facets } from './monuments.js';

export const at = (u, v, h) => [u, h, -v];

/** Plan vertical passant par (u, v), de normale (nu, nv) : x vers la droite vu de dehors, h altitude, d saillie. */
export const frame = (u, v, nu, nv) => (x, h, d = 0) => at(u - nv * x + nu * d, v + nu * x + nv * d, h);

export const rect = (s, f, x0, x1, h0, h1, color, d = 0) =>
  s.quad(f(x0, h0, d), f(x1, h0, d), f(x1, h1, d), f(x0, h1, d), color);

/** Hauteur d'un arc brisé équilatéral de largeur w, à x de son axe, au-dessus des naissances. */
const rise = (x, w) => Math.sqrt(Math.max(0, w * w - (Math.abs(x) + w / 2) ** 2));
const spots = (w, n = 8) => Array.from({ length: n + 1 }, (_, i) => -w / 2 + (w * i) / n);

/** Baie en arc brisé : surface pleine (vitrail, porte). */
export function pane(s, f, cx, w, sill, spring, color, d = 0.06) {
  const xs = spots(w);
  for (let i = 0; i < xs.length - 1; i += 1) {
    const [a, b] = [xs[i], xs[i + 1]];
    s.quad(f(cx + a, sill, d), f(cx + b, sill, d), f(cx + b, spring + rise(b, w), d), f(cx + a, spring + rise(a, w), d), color);
  }
}

/** Voussure en saillie : bandeau d'épaisseur t autour de l'arc, piédroits et intrados. */
export function arch(s, f, cx, w, sill, spring, t, d, color) {
  const xs = spots(w);
  const inner = (x, depth) => f(cx + x, spring + rise(x, w), depth);
  const outer = (x) => f(cx + x * (1 + (2 * t) / w), spring + rise(x, w) * (1 + (2 * t) / w), d);
  for (let i = 0; i < xs.length - 1; i += 1) {
    const [a, b] = [xs[i], xs[i + 1]];
    s.quad(inner(a, d), inner(b, d), outer(b), outer(a), color);
    s.quad(inner(a, 0), inner(b, 0), inner(b, d), inner(a, d), color);
  }
  for (const side of [-1, 1]) {
    const [a, b] = [cx + side * (w / 2), cx + side * (w / 2 + t)];
    rect(s, f, Math.min(a, b), Math.max(a, b), sill, spring, color, d);
    s.quad(f(a, sill, 0), f(a, sill, d), f(a, spring, d), f(a, spring, 0), color);
  }
}

/** Mur percé de baies en arc brisé, [axe, largeur, appui, naissance], rangées de gauche à droite. */
export function holed(s, f, x0, x1, low, high, holes, color) {
  let start = x0;
  for (const [cx, w, sill, spring] of holes) {
    rect(s, f, start, cx - w / 2, low, high, color);
    rect(s, f, cx - w / 2, cx + w / 2, low, sill, color);
    const xs = spots(w);
    for (let i = 0; i < xs.length - 1; i += 1) {
      const [a, b] = [xs[i], xs[i + 1]];
      s.quad(f(cx + a, spring + rise(a, w)), f(cx + b, spring + rise(b, w)), f(cx + b, high), f(cx + a, high), color);
    }
    start = cx + w / 2;
  }
  rect(s, f, start, x1, low, high, color);
}

/** Rosace : vitrail rond, moulure et meneaux rayonnants. */
export function rose(s, glass, f, cx, h, r, color) {
  const n = 16;
  const p = (i, radius, d) => f(cx + radius * Math.cos((i * 2 * Math.PI) / n), h + radius * Math.sin((i * 2 * Math.PI) / n), d);
  for (let i = 0; i < n; i += 1) {
    glass.quad(p(i, 0, 0.08), p(i, r, 0.08), p(i + 1, r, 0.08), p(i + 1, r, 0.08), '#46566e');
    s.quad(p(i, r, 0.3), p(i, r + 0.4, 0.3), p(i + 1, r + 0.4, 0.3), p(i + 1, r, 0.3), color);
    s.quad(p(i, r * 0.42, 0.18), p(i, r * 0.52, 0.18), p(i + 1, r * 0.52, 0.18), p(i + 1, r * 0.42, 0.18), color);
    if (i % 2 === 0) s.beam(p(i, 0, 0.16), p(i, r, 0.16), 0.14, 0.14, color);
  }
}

/** Pan triangulaire (gable, pignon). */
export const gable = (s, f, cx, w, low, top, color, d = 0) =>
  s.quad(f(cx - w / 2, low, d), f(cx + w / 2, low, d), f(cx, top, d), f(cx, top, d), color);

/** Gable de portail : deux rampants moulurés et un fleuron. */
export function hood(s, f, cx, w, low, top, d, color) {
  for (const side of [-1, 1]) s.beam(f(cx + (side * w) / 2, low, d), f(cx, top, d), 0.3, 0.3, color);
  s.beam(f(cx, top, d), f(cx, top + 0.9, d), 0.22, 0.22, color);
}

/** Contrefort à ressauts : paliers [altitude du haut, saillie], coiffés chacun d'un glacis. */
export function buttress(s, f, cx, w, low, stages, color) {
  let from = low;
  stages.forEach(([to, depth], i) => {
    const next = stages[i + 1]?.[1] ?? 0;
    const [l, r] = [cx - w / 2, cx + w / 2];
    rect(s, f, l, r, from, to, color, depth);
    s.quad(f(l, from, 0), f(l, from, depth), f(l, to, depth), f(l, to, 0), color);
    s.quad(f(r, from, depth), f(r, from, 0), f(r, to, 0), f(r, to, depth), color);
    const lip = to + (depth - next) * 0.9;
    s.quad(f(l, to, depth), f(r, to, depth), f(r, lip, next), f(l, lip, next), color);
    from = to;
  });
}

/** Pinacle : fût carré et flèchette. */
export function pinnacle(s, u, v, low, neck, top, half, color) {
  const ring = [[1, -1], [1, 1], [-1, 1], [-1, -1]];
  ring.forEach(([a, b], i) => {
    const [c, d] = ring[(i + 1) % 4];
    const p = (x, y, h, k = 1) => at(u + x * half * k, v + y * half * k, h);
    s.quad(p(a, b, low), p(c, d, low), p(c, d, neck), p(a, b, neck), color);
    s.quad(p(a, b, neck, 1.3), p(c, d, neck, 1.3), at(u, v, top), at(u, v, top), color);
  });
}

/** Murs verticaux le long d'un contour [u, v] parcouru dans le sens trigonométrique. */
export function walls(s, ring, low, high, color) {
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [a, b] = [ring[i], ring[i + 1]];
    s.quad(at(...a, low), at(...b, low), at(...b, high), at(...a, high), color);
  }
}

/** Repère du milieu d'un pan de contour, et sa longueur. */
export function facet(a, b) {
  const [du, dv] = [b[0] - a[0], b[1] - a[1]];
  const long = Math.hypot(du, dv);
  return [frame((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, dv / long, -du / long), long];
}

const STONE = '#e8dbb8';
const TRIM = '#f2e8cc';
const SHADE = '#c9bb98';
const SLATE = '#737d8e';
const GLASS = '#46566e';
const DOOR = '#4d4038';

const FOOT = 43.5;
const GROUND = 46.6;
const EAVE = 64.8;
const RIDGE = 70.7;
const AXIS = -0.3;
const HALF = 9.8; // demi-largeur de la nef
const BACK = -13.5; // départ du chevet
const FRONT = 25; // façade, de part et d'autre du clocher
const TOWER = { u: 25.4, half: 4.4, top: 81.5 };
const SPIRE = 113;

function nave(s, glass) {
  const bay = (20.6 - BACK) / 6;
  for (const side of [-1, 1]) {
    const v = AXIS + side * HALF;
    const f = frame((BACK + FRONT) / 2, v, 0, side);
    const x = (u) => -side * (u - (BACK + FRONT) / 2);
    rect(s, f, ...[x(BACK), x(FRONT)].sort((a, b) => a - b), FOOT, EAVE, STONE);
    for (let i = 0; i < 6; i += 1) {
      const mid = x(BACK + bay * (i + 0.5));
      for (const dx of [-0.85, 0.85]) {
        pane(glass, f, mid + dx, 1.15, 51, 58.6, GLASS);
        arch(s, f, mid + dx, 1.15, 51, 58.6, 0.22, 0.25, TRIM);
      }
      rose(s, glass, f, mid, 62, 0.75, TRIM);
    }
    for (let i = 0; i <= 6; i += 1) {
      const u = BACK + bay * i;
      buttress(s, f, x(u), 1, FOOT, [[52, 1.5], [60, 1.1], [65.6, 0.7]], STONE);
      pinnacle(s, u, v + side * 0.3, 65.6, 66.8, 69, 0.32, TRIM);
    }
    s.beam(at(BACK, v + side * 0.2, EAVE), at(FRONT - 0.4, v + side * 0.2, EAVE), 0.45, 0.5, TRIM);
    // Toit d'ardoise : un seul pan par côté.
    const [a, b] = side < 0 ? [BACK, 23] : [23, BACK];
    glass.quad(at(a, v, EAVE), at(b, v, EAVE), at(b, AXIS, RIDGE), at(a, AXIS, RIDGE), SLATE);
  }
  gable(s, frame(BACK, AXIS, -1, 0), 0, 2 * HALF, EAVE, RIDGE, STONE);
  rect(s, frame(BACK, AXIS, -1, 0), -HALF, HALF, FOOT, EAVE, STONE);
}

function chevet(s, glass) {
  const ring = [[BACK, 5], [-18.5, 3.9], [-21.6, 1.4], [-21.6, -2.2], [-18.5, -4.9], [BACK, -5.8]];
  const eave = 63.2;
  walls(s, ring, FOOT, eave, STONE);
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [f, long] = facet(ring[i], ring[i + 1]);
    pane(glass, f, 0, Math.min(1.4, long * 0.45), 51, 59.5, GLASS);
    arch(s, f, 0, Math.min(1.4, long * 0.45), 51, 59.5, 0.25, 0.25, TRIM);
    glass.quad(at(...ring[i], eave), at(...ring[i + 1], eave), at(BACK, AXIS, 67.6), at(BACK, AXIS, 67.6), SLATE);
  }
  for (const [u, v] of ring.slice(1, -1)) {
    s.beam(at(u, v, FOOT), at(u, v, eave), 0.9, 0.9, STONE);
    pinnacle(s, u, v, eave, 64.4, 66.4, 0.3, TRIM);
  }
  // Chapelles basses de part et d'autre.
  for (const [v0, v1] of [[4.6, 9.3], [-9.8, -5.3]]) {
    walls(s, [[BACK, v1], [-19.8, v1], [-19.8, v0], [BACK, v0]], FOOT, 56.5, STONE);
    glass.quad(at(-19.8, v1, 56.5), at(-19.8, v0, 56.5), at(BACK, v0, 59), at(BACK, v1, 59), SLATE);
    for (const v of [v0, v1]) s.quad(at(-19.8, v, 56.5), at(BACK, v, 56.5), at(BACK, v, 59), at(BACK, v, 59), STONE);
  }
}

/** Travées latérales de la façade, épaulant le clocher, et leurs tourelles d'angle. */
function front(s, glass) {
  const f = frame(FRONT, AXIS, 1, 0);
  for (const side of [-1, 1]) {
    const [inner, outer] = [side * TOWER.half, side * HALF];
    const [l, r] = [Math.min(inner, outer), Math.max(inner, outer)];
    const [hl, hr] = side < 0 ? [65.4, 69] : [69, 65.4];
    s.quad(f(l, FOOT), f(r, FOOT), f(r, hr), f(l, hl), STONE);
    s.beam(f(l, hl, 0.15), f(r, hr, 0.15), 0.4, 0.45, TRIM);
    const mid = (l + r) / 2;
    pane(glass, f, mid, 1.6, 52.5, 59.5, GLASS);
    arch(s, f, mid, 1.6, 52.5, 59.5, 0.3, 0.3, TRIM);
    rect(s, f, l, r, 50.6, 51.1, TRIM, 0.2);
    buttress(s, f, outer - side * 0.5, 1.1, FOOT, [[53, 1.4], [61, 1], [66, 0.6]], STONE);
    pinnacle(s, FRONT - 0.5, AXIS + outer - side * 0.4, 65, 69, 73, 0.6, TRIM);
  }
}

function tower(s, glass) {
  const { u, half, top } = TOWER;
  const faces = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([nu, nv]) => frame(u + nu * half, AXIS + nv * half, nu, nv));
  faces.forEach((f, i) => {
    // Trois faces descendent au sol ; l'arrière ne se voit qu'au-dessus du toit.
    const low = i === 2 ? RIDGE - 2 : FOOT;
    holed(s, f, -half, half, low, top, [-1.45, 1.45].map((cx) => [cx, 2, 71, 77]), STONE);
    for (const cx of [-1.45, 1.45]) {
      arch(s, f, cx, 2, 71, 77, 0.4, 0.35, TRIM);
      for (let h = 71.4; h < 78; h += 0.9) {
        const w = h < 77 ? 1 : 0.6;
        s.quad(f(cx - w, h, 0), f(cx + w, h, 0), f(cx + w, h + 0.55, -0.6), f(cx - w, h + 0.55, -0.6), '#6d685f');
      }
    }
    for (const h of [69.3, top - 0.5]) rect(s, f, -half - 0.2, half + 0.2, h, h + 0.6, TRIM, 0.3);
    gable(s, f, 0, 4.6, top, 87.5, STONE, 0.1);
    hood(s, f, 0, 4.8, top, 87.5, 0.25, TRIM);
  });
  const [f, left, , right] = faces;
  // Portail : trois voussures emboîtées, vantaux et gable.
  pane(glass, f, 0, 3.6, GROUND - 0.2, 52.6, DOOR);
  [[3.6, 0.35], [4.3, 0.7], [5, 1.05]].forEach(([w, d]) => arch(s, f, 0, w, FOOT, 52.6, 0.32, d, d === 0.7 ? SHADE : TRIM));
  hood(s, f, 0, 6.8, 54.5, 61.2, 1.15, TRIM);
  gable(s, f, 0, 6.4, 55, 60.9, STONE, 0.12);
  rect(s, f, -half, half, 61.3, 61.9, TRIM, 0.3);
  rose(s, glass, f, 0, 65.4, 2.3, TRIM);
  for (const [side, face] of [[-1, left], [1, right]]) {
    pane(glass, face, 0, 1.4, 54, 61.5, GLASS);
    arch(s, face, 0, 1.4, 54, 61.5, 0.3, 0.3, TRIM);
    // Contreforts d'angle de la façade et des flancs.
    buttress(s, f, side * (half - 0.45), 0.9, FOOT, [[55, 1.3], [64, 0.95], [72, 0.6]], STONE);
    buttress(s, face, -side * (half - 0.45), 0.9, FOOT, [[55, 1.3], [64, 0.95], [72, 0.6]], STONE);
  }
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      pinnacle(s, u + a * half, AXIS + b * half, 76, 88, 96, 0.75, TRIM);
      pinnacle(s, u + a * (half - 1.3), AXIS + b * (half + 0.1), top, 85, 89, 0.3, TRIM);
    }
  }
}

/** Flèche octogonale ajourée : montants, ceintures et jours entre les deux. */
function spire(s) {
  const { u, top } = TOWER;
  const levels = [0, 0.2, 0.39, 0.56, 0.71, 0.84, 1];
  const p = (i, k) => {
    const a = ((i + 0.5) * Math.PI) / 4;
    const r = 4.1 * (1 - k) + 0.12;
    return at(u + r * Math.cos(a), AXIS + r * Math.sin(a), top + (SPIRE - top) * k);
  };
  const lerp = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
  for (let i = 0; i < 8; i += 1) {
    s.beam(p(i, 0), p(i, 1), 0.34, 0.34, TRIM);
    for (let j = 0; j < levels.length - 1; j += 1) {
      const [k0, k1] = [levels[j], levels[j + 1]];
      const q = (t, k) => lerp(p(i, k), p(i + 1, k), t);
      if (k0 >= 0.7) {
        s.quad(q(0, k0), q(1, k0), q(1, k1), q(0, k1), STONE);
        continue;
      }
      const [a, b] = [k0 + (k1 - k0) * 0.2, k0 + (k1 - k0) * 0.62];
      s.quad(q(0, k0), q(1, k0), q(1, a), q(0, a), STONE);
      s.quad(q(0, a), q(0.24, a), q(0.24, b), q(0, b), STONE);
      s.quad(q(0.76, a), q(1, a), q(1, b), q(0.76, b), STONE);
      // Tête de jour en pointe.
      s.quad(q(0, b), q(0.24, b), q(0.5, k1), q(0, k1), STONE);
      s.quad(q(0.76, b), q(1, b), q(1, k1), q(0.5, k1), STONE);
    }
  }
  s.beam(at(u, AXIS, SPIRE - 0.5), at(u, AXIS, 115.3), 0.2, 0.2, SHADE);
  s.beam(at(u, AXIS - 0.6, 114.4), at(u, AXIS + 0.6, 114.4), 0.16, 0.16, SHADE);
}

export function build() {
  const stone = new Facets({ stone: true, glow: 0.3 });
  const glass = new Facets({ stone: false });
  for (const part of [nave, chevet, front, tower]) part(stone, glass);
  spire(stone);
  return new THREE.Group().add(stone.mesh(), glass.mesh());
}
